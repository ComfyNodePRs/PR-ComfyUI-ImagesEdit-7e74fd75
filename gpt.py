import asyncio
from io import BytesIO
import logging
import re
from urllib.parse import urlsplit
from uuid import uuid4

from aiohttp import ClientError, ClientSession, ClientTimeout, FormData, web
from PIL import Image, ImageOps
from yarl import URL


API_URL = "https://api.lumuyi.online/v1"
BASE_URL = f"{API_URL}/images"
IMAGE_HOST = "img.lumuyi.com"
MODELSCOPE_IMAGE_HOST = "modelscope.cn"
MODELSCOPE_CDN_HOST = "cdn-lfs-cn-1.modelscope.cn"
FORMATS = {"PNG": "image/png", "JPEG": "image/jpeg", "WEBP": "image/webp"}
MAX_IMAGE_BYTES = 25 * 1024 * 1024
MAX_EDIT_PART_BYTES = 20 * 1024 * 1024
MAX_EDIT_BYTES = 100 * 1024 * 1024
MAX_EDIT_IMAGES = 16
# Keep large edit uploads within the gateway timeout on slow uplinks.
EDIT_UPLOAD_TARGET = 768 * 1024
MAX_IMAGE_REDIRECTS = 3
logger = logging.getLogger(__name__)
SIZES = {
    "auto": "",
    "1280x720": "16:9", "1024x768": "4:3", "1024x1024": "1:1", "720x1280": "9:16", "768x1024": "3:4",
    "1536x1024": "3:2", "1024x1536": "2:3",
    "2048x1152": "16:9", "2048x1536": "4:3", "2048x2048": "1:1", "1152x2048": "9:16", "1536x2048": "3:4",
    "3840x2160": "16:9", "3264x2448": "4:3", "2880x2880": "1:1", "2160x3840": "9:16", "2448x3264": "3:4",
}
QUALITIES = {"auto", "low", "medium", "high"}
TASK_ID = re.compile(r"[A-Za-z0-9_-]{1,128}\Z")
IMAGE_FAMILY = re.compile(
    r"(?:^|[/_\s-])(?:gpt-(?:4o-)?image|dall[ _-]?e|imagen|flux|"
    r"seedream|seededit|stable[ _-]?diffusion|sdxl|midjourney|recraft|ideogram|kolors|cogview|"
    r"(?:hunyuan|qwen|wan|z)[ _-]?image|nano[ _-]?banana|gemini-[\w.-]+-image|grok-imagine-image)"
    r"(?=$|[./_\s-]|\d)|文生图|生图|绘图",
    re.IGNORECASE,
)


def error(message, status=400):
    return web.json_response({"error": message}, status=status)


def _prepare_image(data):
    try:
        with Image.open(BytesIO(data), formats=tuple(FORMATS)) as image:
            if image.format in FORMATS:
                return data, FORMATS[image.format], image.size
            if image.format == "MPO":
                # The JPEG decoder can identify a multi-picture JPEG as MPO.
                frame = ImageOps.exif_transpose(image).convert("RGB")
                output = BytesIO()
                frame.save(output, "JPEG", quality=95)
                return output.getvalue(), FORMATS["JPEG"], frame.size
    except (OSError, Image.DecompressionBombError, SyntaxError):
        pass
    raise ValueError("请选择有效的 PNG、JPEG 或 WebP 图片")


def validate_mask(data, source_size):
    message = "蒙版必须是与原图尺寸一致、含透明选区的 PNG"
    try:
        with Image.open(BytesIO(data), formats=("PNG",)) as mask:
            if mask.size != source_size or ("A" not in mask.getbands() and "transparency" not in mask.info):
                raise ValueError(message)
            alpha = mask.getchannel("A") if "A" in mask.getbands() else mask.convert("RGBA").getchannel("A")
            if alpha.getextrema()[0] != 0:
                raise ValueError(message)
    except (OSError, Image.DecompressionBombError, SyntaxError):
        raise ValueError(message) from None


def fit_edit_image(data, budget, mask=None):
    try:
        with Image.open(BytesIO(data), formats=tuple(FORMATS)) as source:
            has_alpha = "A" in source.getbands() or "transparency" in source.info
            image = (source if mask else ImageOps.exif_transpose(source)).convert("RGBA" if has_alpha else "RGB")
        if mask:
            with Image.open(BytesIO(mask), formats=("PNG",)) as source:
                alpha = source.convert("RGBA").getchannel("A")
    except (OSError, SyntaxError, Image.DecompressionBombError):
        raise ValueError("无法读取修图素材，请重新导出图片后重试") from None

    format = "PNG" if mask else "WEBP" if has_alpha else "JPEG"
    options = {} if mask else {"quality": 85}
    size = image.size
    while True:
        output = BytesIO()
        (image if size == image.size else image.resize(size, Image.Resampling.LANCZOS)).save(output, format, **options)
        mask_output = None
        if mask:
            if size == image.size:
                mask_output = mask
            else:
                resized = alpha.resize(size, Image.Resampling.BOX).point([0] * 255 + [255])
                if resized.getextrema()[0] != 0:
                    raise ValueError("缩小上传副本后蒙版选区过小，请扩大选区后重试")
                encoded = BytesIO()
                layer = Image.new("LA", size)
                layer.putalpha(resized)
                layer.save(encoded, "PNG")
                mask_output = encoded.getvalue()
        length = output.tell() + len(mask_output or b"")
        if length <= budget:
            return (output.getvalue(), FORMATS[format]), mask_output
        if size == (1, 1):
            raise ValueError("修图素材无法压缩到上传预算，请减少参考图后重试")
        scale = min(0.85, (budget / length) ** 0.5)
        size = tuple(max(1, int(edge * scale)) for edge in size)


def fit_edit_upload(images, mask):
    sizes = [len(data) for data, _ in images]
    sizes[0] += len(mask or b"")
    if sum(sizes) <= EDIT_UPLOAD_TARGET:
        return images, mask
    remaining, count = EDIT_UPLOAD_TARGET, len(images)
    for length in sorted(sizes):
        if length > remaining // count:
            break
        remaining -= length
        count -= 1
    budget = remaining // count
    for index, length in enumerate(sizes):
        if length > budget:
            images[index], resized_mask = fit_edit_image(images[index][0], budget, mask if index == 0 else None)
            if index == 0:
                mask = resized_mask
    return images, mask


def gateway_error(payload, key, default):
    detail = payload.get("error") or payload.get("error_message") or payload.get("message")
    if isinstance(detail, dict):
        detail = detail.get("message")
    return detail.replace(key, "[已隐藏]")[:240] if isinstance(detail, str) and detail.strip() else default


async def gateway_json(session, method, url, key, *, request_id=None, **kwargs):
    headers = {"Authorization": f"Bearer {key}"}
    if request_id:
        headers["X-Request-ID"] = request_id
    async with session.request(method, url, headers=headers, allow_redirects=False, **kwargs) as response:
        try:
            payload = await response.json(content_type=None)
        except ValueError:
            payload = None
        if response.status in {401, 403}:
            raise PermissionError("网关拒绝了请求，请检查 API Key 和模型权限")
        if not isinstance(payload, dict):
            payload = {}
        if not 200 <= response.status < 300:
            raise RuntimeError(gateway_error(payload, key, f"图像网关请求失败（HTTP {response.status}）"))
        return payload


def image_model_modes(entry):
    generate = {"image-generation", "text-to-image", "images/generations"}
    edit = {"image-edit", "image-editing", "image-to-image", "images/edits"}
    tags = set()
    for field in ("type", "task", "pipeline_tag", "capabilities", "supported_endpoint_types", "supported_endpoints"):
        values = entry.get(field)
        if isinstance(values, dict):
            values = [name for name, enabled in values.items() if enabled is True]
        elif isinstance(values, str):
            values = [values]
        if isinstance(values, list):
            tags.update(
                value.lower().strip().replace("_", "-").removeprefix("/v1/").removeprefix("/").removesuffix("/async")
                for value in values if isinstance(value, str)
            )
    modes = [mode for mode, matching in (("generate", generate), ("edit", edit)) if tags & matching]
    if modes:
        return modes
    if tags & {"image", "openai-image", "openai-images"}:
        return ["generate", "edit"]
    modalities = entry.get("modalities")
    outputs = modalities.get("output") if isinstance(modalities, dict) else None
    if outputs is None:
        outputs = entry.get("output_modalities")
    if isinstance(outputs, str):
        outputs = [outputs]
    if isinstance(outputs, list) and outputs:
        return ["generate", "edit"] if any(isinstance(item, str) and item.lower() == "image" for item in outputs) else []
    if IMAGE_FAMILY.search(entry["id"]) or IMAGE_FAMILY.search(str(entry.get("name") or "")):
        return ["edit"] if re.search(r"seededit|(?:^|[-_])edit(?:$|[-_])", entry["id"], re.IGNORECASE) else ["generate", "edit"]
    return []


async def image_models(session, key):
    payload = await gateway_json(session, "GET", f"{API_URL}/models", key)
    entries = payload.get("data")
    if not isinstance(entries, list):
        raise RuntimeError("网关没有返回有效的模型列表")
    models = {}
    for entry in entries:
        if not isinstance(entry, dict) or not isinstance(entry.get("id"), str) or not entry["id"].strip():
            continue
        modes = image_model_modes(entry)
        if modes:
            models.setdefault(entry["id"], set()).update(modes)
    return [{"id": model, "modes": sorted(modes)} for model, modes in models.items()]


async def task_result(session, payload):
    result = payload.get("result")
    result = result if isinstance(result, dict) else {}
    url = None
    if isinstance(result.get("data"), list):
        url = next((item["url"] for item in result["data"] if isinstance(item, dict) and isinstance(item.get("url"), str) and item["url"].strip()), None)
    url = url or payload.get("image_url") or result.get("image_url")
    if not isinstance(url, str):
        raise RuntimeError("任务已完成，但网关没有返回图片")
    url = URL(url.strip(), encoded=True)
    async with asyncio.timeout(120):
        for hop in range(MAX_IMAGE_REDIRECTS + 1):
            host = url.raw_authority.lower()
            if url.scheme != "https" or not (
                host == MODELSCOPE_IMAGE_HOST
                or (host == IMAGE_HOST and url.raw_path.startswith("/images/"))
                or (hop > 0 and host == MODELSCOPE_CDN_HOST)
            ):
                raise RuntimeError("结果链接不是允许的网关或魔搭 HTTPS 图片地址，已停止下载")
            async with session.get(url, allow_redirects=False, timeout=ClientTimeout()) as response:
                if response.status in {301, 302, 303, 307, 308}:
                    location = response.headers.get("Location")
                    if not location:
                        raise RuntimeError("结果图片响应缺少跳转地址")
                    url = url.join(URL(location, encoded=True))
                    continue
                if response.status != 200:
                    raise RuntimeError(f"任务已完成，但结果图片下载失败（HTTP {response.status}）")
                data = bytearray()
                async for chunk in response.content.iter_chunked(128 * 1024):
                    data.extend(chunk)
                    if len(data) > MAX_IMAGE_BYTES:
                        raise RuntimeError("结果图片超过 25 MB")
                data, mime, _ = await asyncio.to_thread(_prepare_image, bytes(data))
                if len(data) > MAX_IMAGE_BYTES:
                    raise RuntimeError("结果图片超过 25 MB")
                return web.Response(body=data, content_type=mime, headers={"Cache-Control": "no-store"})
    raise RuntimeError("结果图片跳转次数过多，已停止下载")


def register_routes(routes):
    @routes.post("/images-edit/gpt/{action:models|generate|edit|status}")
    async def gpt_image(request):
        origin = request.headers.get("Origin")
        if request.headers.get("Sec-Fetch-Site") == "cross-site" or (origin and urlsplit(origin).netloc.lower() != request.host.lower()):
            return error("不允许跨站请求", 403)
        key = request.headers.get("X-ImagesEdit-Key", "").strip()
        if not re.fullmatch(r"[!-~]{1,512}", key):
            return error("请在工作台设置里填写有效的 API Key")
        action = request.match_info["action"]
        request_id = uuid4().hex if action in {"edit", "generate"} else None
        stage = "读取模型列表" if action == "models" else "查询任务状态"
        try:
            async with ClientSession(timeout=ClientTimeout(total=90)) as session:
                if action == "models":
                    return web.json_response({"models": await image_models(session, key)}, headers={"Cache-Control": "no-store"})
                if action == "status":
                    body = await request.json()
                    task_id = body.get("task_id") if isinstance(body, dict) else None
                    if not isinstance(task_id, str) or not TASK_ID.fullmatch(task_id):
                        return error("无效的图像任务 ID")
                    payload = await gateway_json(session, "GET", f"{BASE_URL}/tasks/{task_id}", key)
                    status = str(payload.get("status") or "").strip().lower()
                    if status in {"completed", "succeeded", "success"}:
                        stage = "下载结果图片"
                        return await task_result(session, payload)
                    if status in {"failed", "error", "cancelled", "canceled"}:
                        return error(gateway_error(payload, key, "图像任务失败或已取消"), 422)
                    if status not in {"pending", "queued", "processing", "running", "in_progress"}:
                        return error("网关返回了未知的任务状态", 502)
                    return web.json_response({"status": status})

                stage = "读取和校验提交内容"
                logger.info("[ImagesEdit] %s %s: 开始读取本地请求 (%s bytes)", request_id, action, request.content_length)
                form = await request.post()
                model = form.get("model")
                prompt = form.get("prompt", "")
                size = form.get("size", "auto")
                quality = form.get("quality", "auto")
                if not isinstance(prompt, str) or not prompt.strip():
                    return error("请输入提示词")
                if not isinstance(size, str) or size not in SIZES or not isinstance(quality, str) or quality not in QUALITIES:
                    return error("无效的图片尺寸或质量")
                if not isinstance(model, str) or not model.strip():
                    return error("请先选择图片模型")
                prompt = f"{prompt.strip()}\n\n{SIZES[size]}" if SIZES[size] else prompt.strip()
                fields = {"model": model, "prompt": prompt, "size": size, "quality": quality, "output_format": "png"}
                if action == "edit":
                    image = form.get("image")
                    if not isinstance(image, web.FileField):
                        return error("请先选择要修改的图片")
                    references = form.getall("reference", [])
                    masks = form.getall("mask", [])
                    if len(references) >= MAX_EDIT_IMAGES:
                        return error("原图和参考图合计最多 16 张")
                    if len(masks) > 1 or not all(isinstance(file, web.FileField) for file in references + masks):
                        return error("请上传有效的参考图或蒙版文件")
                    background = form.get("background")
                    if background == "transparent":
                        fields.update(background="transparent", output_format="png")
                    elif background not in (None, "auto"):
                        return error("无效的背景设置")
                    images, mask = [], None
                    total = 0
                    source_size = None
                    for index, file in enumerate([image, *references, *masks]):
                        data = await asyncio.to_thread(file.file.read, MAX_EDIT_PART_BYTES + 1)
                        total += len(data)
                        if len(data) > MAX_EDIT_PART_BYTES or total > MAX_EDIT_BYTES:
                            return error("每个修图文件不能超过 20 MB，合计不能超过 100 MB", 413)
                        if index > len(references):
                            await asyncio.to_thread(validate_mask, data, source_size)
                            mask = data
                        else:
                            data, mime, dimensions = await asyncio.to_thread(_prepare_image, data)
                            if index == 0:
                                source_size = dimensions
                            images.append((data, mime))
                    images, mask = await asyncio.to_thread(fit_edit_upload, images, mask)
                    multipart = FormData(fields)
                    for index, (data, mime) in enumerate(images, 1):
                        multipart.add_field("image[]", data, filename=f"image-{index}.{mime.split('/')[1]}", content_type=mime)
                    if mask:
                        multipart.add_field("mask", mask, filename="mask.png", content_type="image/png")
                stage = "提交前校验模型"
                if not any(item["id"] == model and action in item["modes"] for item in await image_models(session, key)):
                    return error("当前 Key 下该图片模型不可用，请刷新模型列表")
                stage = "向网关提交任务"
                if action == "edit":
                    upload_size = sum(len(data) for data, _ in images) + len(mask or b"")
                    logger.info("[ImagesEdit] %s edit: 开始上传素材 (%d -> %d bytes)", request_id, total, upload_size)
                    payload = await gateway_json(session, "POST", f"{BASE_URL}/edits/async", key, request_id=request_id, data=multipart)
                else:
                    logger.info("[ImagesEdit] %s generate: 开始提交任务", request_id)
                    payload = await gateway_json(session, "POST", f"{BASE_URL}/generations/async", key, request_id=request_id, json=fields)
                task_id = payload.get("task_id") or payload.get("id")
                if not isinstance(task_id, str) or not TASK_ID.fullmatch(task_id):
                    raise RuntimeError("网关没有返回有效任务 ID，请先在网关确认任务状态")
                logger.info("[ImagesEdit] %s %s: 网关已受理 (%s)", request_id, action, task_id)
                return web.json_response({"task_id": task_id})
        except ValueError as exc:
            return error(str(exc))
        except PermissionError as exc:
            return error(str(exc), 403)
        except RuntimeError as exc:
            if request_id:
                logger.warning("[ImagesEdit] %s %s: %s失败", request_id, action, stage)
                return error(f"{stage}失败：{exc}（请求编号 {request_id}）", 502)
            return error(str(exc), 502)
        except (ClientError, TimeoutError) as exc:
            if request_id:
                logger.warning("[ImagesEdit] %s %s: %s中断 (%s)", request_id, action, stage, type(exc).__name__)
                hint = "未提交修图或生图任务" if stage != "向网关提交任务" else "网关未确认受理，请按请求编号查日志后再提交"
                return error(f"{stage}超时或连接中断，{hint}（请求编号 {request_id}）", 504)
            return error(f"{stage}超时或连接中断", 504)
