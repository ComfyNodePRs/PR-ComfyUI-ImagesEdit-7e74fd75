from contextlib import asynccontextmanager
from io import BytesIO
from random import Random
from types import SimpleNamespace
import unittest
from unittest.mock import patch

from aiohttp import FormData, web
from aiohttp.test_utils import TestClient, TestServer
from PIL import Image

import gpt


IMAGE_MODELS = {"data": [
    {"id": "gpt-image-future"},
    {"id": "gpt-5.5"},
    {"id": "vision-chat", "modalities": {"input": ["text", "image"], "output": ["text"]}},
    {"id": "some-image-service", "supported_endpoints": ["/v1/images/generations/async"]},
    {"id": "some-image-service", "capabilities": {"image_edit": True}},
    {"id": "output-image", "output_modalities": ["image"]},
    {"id": "edit-only", "pipeline_tag": "image_to_image"},
    {"id": "generate-only", "task": "text-to-image"},
    {"id": "flux-text-only", "output_modalities": ["text"]},
]}


def png(size=(32, 32), color=(0, 0, 0, 0), mode="RGBA"):
    data = BytesIO()
    Image.new(mode, size, color).save(data, "PNG")
    return data.getvalue()


def mpo():
    data = BytesIO()
    primary = Image.new("RGB", (60, 40), (230, 20, 10))
    exif = primary.getexif()
    exif[274] = 6
    primary.save(data, "MPO", save_all=True, exif=exif, append_images=[Image.new("RGB", primary.size, (10, 20, 230))])
    return data.getvalue()


def noisy_png(mode="RGB"):
    image = Image.frombytes("RGB", (600, 480), Random(42).randbytes(600 * 480 * 3))
    if mode == "RGBA":
        image.putalpha(alpha_half(image.size))
    data = BytesIO()
    image.save(data, "PNG")
    return data.getvalue()


def alpha_half(size):
    alpha = Image.new("L", size)
    alpha.paste(255, (size[0] // 2, 0, *size))
    return alpha


class GatewayTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        routes = web.RouteTableDef()
        gpt.register_routes(routes)
        app = web.Application()
        app.add_routes(routes)
        self.client = await self.enterAsyncContext(TestClient(TestServer(app)))
        self.headers = {"X-ImagesEdit-Key": "test-key"}
        image = BytesIO()
        Image.new("RGB", (32, 32)).save(image, "JPEG")
        self.image = image.getvalue()
        self.calls = []
        self.payloads = []

        @asynccontextmanager
        async def request(method, url, **kwargs):
            self.calls.append((method, str(url), kwargs))
            reply = self.payloads.pop(0)
            if isinstance(reply, Exception):
                raise reply
            status, payload, *response_headers = reply

            async def json(**kwargs):
                return payload

            async def iter_chunked(size):
                yield payload

            yield SimpleNamespace(status=status, headers=response_headers[0] if response_headers else {}, json=json, content=SimpleNamespace(iter_chunked=iter_chunked))

        @asynccontextmanager
        async def session(**kwargs):
            yield SimpleNamespace(request=request, get=lambda url, **kwargs: request("GET", url, **kwargs))

        self.enterContext(patch.object(gpt, "ClientSession", session))

    async def submit(self, action, **kwargs):
        return await self.client.post(f"/images-edit/gpt/{action}", headers=self.headers, **kwargs)

    async def test_lists_only_image_models_for_current_key(self):
        self.payloads.extend([(200, IMAGE_MODELS), (200, {"data": [{"id": "gpt-5.6"}]}), (200, {})])
        response = await self.submit("models")
        self.assertEqual(response.headers["Cache-Control"], "no-store")
        self.assertEqual((await response.json())["models"], [
            {"id": "gpt-image-future", "modes": ["edit", "generate"]},
            {"id": "some-image-service", "modes": ["edit", "generate"]},
            {"id": "output-image", "modes": ["edit", "generate"]},
            {"id": "edit-only", "modes": ["edit"]},
            {"id": "generate-only", "modes": ["generate"]},
        ])
        self.assertEqual(self.calls[0][:2], ("GET", gpt.API_URL + "/models"))
        self.assertEqual(self.calls[0][2]["headers"], {"Authorization": "Bearer test-key"})
        self.assertEqual(await (await self.submit("models")).json(), {"models": []})
        self.assertEqual((await self.submit("models")).status, 502)

    async def test_generation_and_result(self):
        url = "https://img.lumuyi.com/images/fixture.jpg"
        self.payloads.extend([
            (200, IMAGE_MODELS),
            (200, {"task_id": "imgtask_fixture"}),
            (200, {"status": "processing"}),
            (200, {"status": "completed", "result": {"data": [{"url": url}]}}),
            (200, self.image),
        ])
        response = await self.submit("generate", data={"model": "gpt-image-future", "prompt": "a garden", "size": "1536x1024"})
        task = await response.json()
        self.assertEqual(task, {"task_id": "imgtask_fixture"})
        self.assertEqual(await (await self.submit("status", json=task)).json(), {"status": "processing"})
        result = await self.submit("status", json=task)
        self.assertEqual(result.content_type, "image/jpeg")
        self.assertEqual(await result.read(), self.image)
        method, endpoint, kwargs = self.calls[1]
        self.assertEqual((method, endpoint), ("POST", gpt.BASE_URL + "/generations/async"))
        self.assertEqual(kwargs["json"]["model"], "gpt-image-future")
        self.assertEqual(kwargs["json"]["prompt"], "a garden\n\n3:2")
        self.assertEqual(kwargs["json"]["output_format"], "png")
        self.assertEqual(kwargs["headers"]["Authorization"], "Bearer test-key")
        self.assertRegex(kwargs["headers"]["X-Request-ID"], r"^[0-9a-f]{32}$")
        self.assertEqual(self.calls[-1][:2], ("GET", url))
        self.assertNotIn("headers", self.calls[-1][2])
        self.assertFalse(self.calls[-1][2]["allow_redirects"])

    async def test_downloads_modelscope_task_result(self):
        url = "https://modelscope.cn/api/v1/files/fixture.jpg"
        self.payloads.extend([
            (200, {"status": "succeeded", "result": {"data": [{"url": url}]}}),
            (200, self.image),
        ])
        result = await self.submit("status", json={"task_id": "fixture"})
        self.assertEqual(result.status, 200)
        self.assertEqual(result.content_type, "image/jpeg")
        self.assertEqual(await result.read(), self.image)
        self.assertEqual(self.calls[-1][:2], ("GET", url))
        self.assertNotIn("headers", self.calls[-1][2])
        self.assertFalse(self.calls[-1][2]["allow_redirects"])

    async def test_follows_modelscope_cdn_redirect_without_key(self):
        url = "https://modelscope.cn/datasets/fixtures/generated/resolve/master/images/fixture.jpg"
        cdn = "https://cdn-lfs-cn-1.modelscope.cn/fixtures/fixture.jpg?Signature=a%2Fb%2Bc%3D"
        self.payloads.extend([
            (200, {"status": "completed", "result": {"data": [{"url": url}]}}),
            (302, b"", {"Location": "?view=false"}),
            (302, b"", {"Location": cdn}),
            (200, self.image),
        ])
        result = await self.submit("status", json={"task_id": "fixture"})
        self.assertEqual(result.status, 200)
        self.assertEqual(await result.read(), self.image)
        downloads = self.calls[1:]
        self.assertEqual([call[:2] for call in downloads], [("GET", target) for target in (url, f"{url}?view=false", cdn)])
        for _, _, kwargs in downloads:
            self.assertNotIn("headers", kwargs)
            self.assertFalse(kwargs["allow_redirects"])

    async def test_blocks_invalid_redirects_before_downloading(self):
        url = "https://modelscope.cn/datasets/fixtures/generated/resolve/master/fixture.jpg?view=false"
        for location in (
            "http://cdn-lfs-cn-1.modelscope.cn/fixture.jpg",
            "https://cdn-lfs-cn-1.modelscope.cn.example.test/fixture.jpg",
            "https://127.0.0.1/fixture.jpg",
            "",
        ):
            with self.subTest(location=location):
                self.calls.clear()
                self.payloads.extend([(200, {"status": "completed", "image_url": url}), (302, b"", {"Location": location})])
                result = await self.submit("status", json={"task_id": "fixture"})
                self.assertEqual(result.status, 502)
                self.assertEqual(len(self.calls), 2)

    async def test_limits_result_redirects(self):
        url = "https://modelscope.cn/datasets/fixtures/generated/resolve/master/fixture.jpg?view=false"
        self.payloads.append((200, {"status": "completed", "image_url": url}))
        self.payloads.extend([(302, b"", {"Location": url})] * 4)
        result = await self.submit("status", json={"task_id": "fixture"})
        self.assertEqual(result.status, 502)
        self.assertIn("跳转次数过多", (await result.json())["error"])
        self.assertEqual(len(self.calls), 5)

    async def test_rejects_result_urls_outside_allowlist(self):
        for url in (
            "http://modelscope.cn/fixture.jpg",
            "https://modelscope.cn.example.test/fixture.jpg",
            "https://modelscope.cn@example.test/fixture.jpg",
            "https://img.lumuyi.com/fixture.jpg",
        ):
            with self.subTest(url=url):
                self.payloads.append((200, {"status": "completed", "image_url": url}))
                result = await self.submit("status", json={"task_id": "fixture"})
                self.assertEqual(result.status, 502)
        self.assertEqual([call[:2] for call in self.calls], [("GET", gpt.BASE_URL + "/tasks/fixture")] * 4)

    async def test_edit_submits_detected_image_type(self):
        self.payloads.extend([(200, IMAGE_MODELS), (200, {"task_id": "imgtask_fixture"})])
        form = FormData({"model": "edit-only", "prompt": "change the sky", "size": "2160x3840"})
        form.add_field("image", self.image, filename="source.png", content_type="image/png")
        response = await self.submit("edit", data=form)
        self.assertEqual(response.status, 200)
        method, endpoint, kwargs = self.calls[1]
        self.assertEqual((method, endpoint), ("POST", gpt.BASE_URL + "/edits/async"))
        fields = {options["name"]: (headers, value) for options, headers, value in kwargs["data"]._fields}
        self.assertEqual(fields["image[]"], ({"Content-Type": "image/jpeg"}, self.image))
        self.assertEqual(fields["model"][1], "edit-only")
        self.assertEqual(fields["size"][1], "2160x3840")
        self.assertEqual(fields["prompt"][1], "change the sky\n\n9:16")
        self.assertEqual(fields["output_format"][1], "png")
        self.assertNotIn("background", fields)

    async def test_edit_sends_ordered_images_mask_and_transparent_output(self):
        self.payloads.extend([(200, IMAGE_MODELS), (200, {"task_id": "fixture"})])
        source = png(color=(10, 20, 30, 255))
        mask = png()
        form = FormData({"model": "gpt-image-future", "prompt": "edit", "background": "transparent"})
        for name, data in (("image", source), ("reference", self.image), ("reference", png()), ("mask", mask)):
            form.add_field(name, data, filename="input", content_type="application/octet-stream")
        response = await self.submit("edit", data=form)
        self.assertEqual(response.status, 200)
        _, endpoint, kwargs = self.calls[1]
        self.assertEqual(endpoint, gpt.BASE_URL + "/edits/async")
        parts = [(options["name"], headers.get("Content-Type"), value) for options, headers, value in kwargs["data"]._fields]
        self.assertEqual([part for part in parts if part[0] in {"image[]", "mask"}], [
            ("image[]", "image/png", source), ("image[]", "image/jpeg", self.image),
            ("image[]", "image/png", png()), ("mask", "image/png", mask),
        ])
        self.assertIn(("background", None, "transparent"), parts)
        self.assertIn(("output_format", None, "png"), parts)

    async def test_edit_normalizes_mpo_source_or_reference_named_jpg(self):
        multi_picture = mpo()
        for index in (0, 1):
            with self.subTest(mpo_index=index):
                self.payloads.extend([(200, IMAGE_MODELS), (200, {"task_id": "fixture"})])
                form = FormData({"model": "edit-only", "prompt": "Replace the background using image 2"})
                for position, name in enumerate(("image", "reference")):
                    data = multi_picture if position == index else self.image
                    form.add_field(name, data, filename=f"{name}.jpg", content_type="image/jpeg")
                response = await self.submit("edit", data=form)
                self.assertEqual(response.status, 200, await response.text())
                parts = [(headers["Content-Type"], data) for options, headers, data in self.calls[-1][2]["data"]._fields if options["name"] == "image[]"]
                self.assertEqual(len(parts), 2)
                self.assertEqual(parts[1 - index], ("image/jpeg", self.image))
                mime, data = parts[index]
                self.assertEqual(mime, "image/jpeg")
                with Image.open(BytesIO(data)) as image:
                    self.assertEqual(image.format, "JPEG")
                    self.assertEqual(image.size, (40, 60))
                    red, _, blue = image.getpixel((0, 0))
                    self.assertGreater(red, blue)

    async def test_rejects_invalid_masks_before_submitting(self):
        for mask in (self.image, png((30, 32)), png(color=(0, 0, 0, 255)), png(color=(0, 0, 0), mode="RGB"), png()[:45]):
            with self.subTest(mask=mask[:32]):
                form = FormData({"model": "gpt-image-future", "prompt": "edit"})
                form.add_field("image", png(), filename="source.png")
                form.add_field("mask", mask, filename="mask.png")
                response = await self.submit("edit", data=form)
                self.assertEqual(response.status, 400)
                self.assertIn("蒙版", (await response.json())["error"])
        self.assertEqual(self.calls, [])

    async def test_large_edit_keeps_output_settings_and_small_reference(self):
        self.payloads.extend([(200, IMAGE_MODELS), (202, {"task_id": "fixture"})])
        source = noisy_png("RGBA")
        self.assertGreater(len(source), gpt.EDIT_UPLOAD_TARGET)
        form = FormData({"model": "gpt-image-future", "prompt": "edit", "size": "3840x2160", "quality": "high"})
        form.add_field("image", source, filename="source.png")
        form.add_field("reference", self.image, filename="reference.jpg")
        response = await self.submit("edit", data=form)
        self.assertEqual(response.status, 200)
        parts = self.calls[1][2]["data"]._fields
        images = [(headers["Content-Type"], data) for options, headers, data in parts if options["name"] == "image[]"]
        self.assertEqual(images[1], ("image/jpeg", self.image))
        self.assertEqual(images[0][0], "image/webp")
        self.assertLessEqual(sum(len(data) for _, data in images), gpt.EDIT_UPLOAD_TARGET)
        with Image.open(BytesIO(images[0][1])) as compressed:
            self.assertEqual(compressed.size, (600, 480))
            self.assertEqual(compressed.getchannel("A").getpixel((10, 10)), 0)
            self.assertEqual(compressed.getchannel("A").getpixel((590, 10)), 255)
        fields = {options["name"]: value for options, _, value in parts}
        self.assertEqual((fields["size"], fields["quality"]), ("3840x2160", "high"))

    async def test_large_mask_and_source_fit_together(self):
        self.payloads.extend([(200, IMAGE_MODELS), (202, {"task_id": "fixture"})])
        source = noisy_png()
        mask = Image.new("LA", (600, 480))
        mask.putalpha(alpha_half(mask.size))
        buffer = BytesIO()
        mask.save(buffer, "PNG")
        form = FormData({"model": "gpt-image-future", "prompt": "edit"})
        form.add_field("image", source, filename="source.png")
        form.add_field("mask", buffer.getvalue(), filename="mask.png")
        with patch.object(gpt, "EDIT_UPLOAD_TARGET", 64 * 1024):
            response = await self.submit("edit", data=form)
        self.assertEqual(response.status, 200)
        files = {options["name"]: data for options, _, data in self.calls[1][2]["data"]._fields}
        self.assertLessEqual(len(files["image[]"]) + len(files["mask"]), 64 * 1024)
        with Image.open(BytesIO(files["image[]"])) as source, Image.open(BytesIO(files["mask"])) as mask:
            self.assertEqual(source.format, "PNG")
            self.assertEqual(source.size, mask.size)
            self.assertLess(source.width, 600)
            self.assertEqual(mask.getchannel("A").getpixel((2, 2)), 0)
            self.assertEqual(mask.getchannel("A").getpixel((mask.width - 3, 2)), 255)

    async def test_submit_timeout_reports_stage_without_resubmitting(self):
        for during_model_check, stage in ((True, "提交前校验模型"), (False, "向网关提交任务")):
            with self.subTest(stage=stage):
                self.calls.clear()
                if not during_model_check:
                    self.payloads.append((200, IMAGE_MODELS))
                self.payloads.append(TimeoutError())
                form = FormData({"model": "gpt-image-future", "prompt": "private prompt"})
                form.add_field("image", self.image, filename="private-name.jpg")
                with self.assertLogs(gpt.logger, "INFO") as logs:
                    response = await self.submit("edit", data=form)
                self.assertEqual(response.status, 504)
                message = (await response.json())["error"]
                self.assertIn(stage, message)
                self.assertIn("请求编号", message)
                self.assertIn("未提交" if during_model_check else "网关未确认", message)
                self.assertEqual([method for method, _, _ in self.calls], ["GET"] if during_model_check else ["GET", "POST"])
                self.assertNotRegex("\n".join(logs.output), "test-key|private prompt|private-name")
                if not during_model_check:
                    request_id = self.calls[1][2]["headers"]["X-Request-ID"]
                    self.assertIn(request_id, message)
                    self.assertIn(request_id, "\n".join(logs.output))

    async def test_rejects_oversized_edit_part(self):
        form = FormData({"model": "gpt-image-future", "prompt": "edit"})
        form.add_field("image", self.image, filename="source.jpg")
        form.add_field("reference", b"x" * (len(self.image) + 1), filename="large.png")
        with patch.object(gpt, "MAX_EDIT_PART_BYTES", len(self.image)):
            self.assertEqual((await self.submit("edit", data=form)).status, 413)
        self.assertEqual(self.calls, [])

    async def test_delivers_transparent_png_by_actual_format(self):
        result = png()
        self.payloads.extend([
            (200, {"status": "completed", "image_url": "https://modelscope.cn/api/v1/files/fixture.jpg"}),
            (200, result, {"Content-Type": "application/octet-stream"}),
        ])
        response = await self.submit("status", json={"task_id": "fixture"})
        self.assertEqual(response.content_type, "image/png")
        self.assertEqual(await response.read(), result)

    async def test_delivers_mpo_result_as_jpeg(self):
        self.payloads.extend([
            (200, {"status": "completed", "image_url": "https://modelscope.cn/api/v1/files/fixture.jpg"}),
            (200, mpo()),
        ])
        response = await self.submit("status", json={"task_id": "fixture"})
        self.assertEqual(response.status, 200)
        self.assertEqual(response.content_type, "image/jpeg")
        with Image.open(BytesIO(await response.read())) as image:
            self.assertEqual(image.format, "JPEG")
            self.assertEqual(image.size, (40, 60))

    async def test_rejects_invalid_request_and_result(self):
        self.assertEqual((await self.submit("status", json={"task_id": "../bad"})).status, 400)
        self.assertEqual((await self.submit("edit", data={"model": "edit-only", "prompt": "edit"})).status, 400)
        self.assertEqual(self.calls, [])
        self.payloads.extend([
            (200, {"status": "completed", "image_url": "https://example.test/images/fixture.jpg"}),
            (200, {"status": "failed", "error": {"message": "invalid test-key"}}),
        ])
        self.assertEqual((await self.submit("status", json={"task_id": "fixture"})).status, 502)
        result = await self.submit("status", json={"task_id": "fixture"})
        self.assertEqual(result.status, 422)
        self.assertEqual((await result.json())["error"], "invalid [已隐藏]")
        self.assertEqual(len(self.calls), 2)

    async def test_rejects_text_model_and_unsupported_mode(self):
        self.payloads.extend([(200, IMAGE_MODELS), (200, IMAGE_MODELS)])
        for model in ("gpt-5.5", "edit-only"):
            response = await self.submit("generate", data={"model": model, "prompt": "a garden"})
            self.assertEqual(response.status, 400)
        self.assertEqual([call[:2] for call in self.calls], [("GET", gpt.API_URL + "/models")] * 2)
