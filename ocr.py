import asyncio
from base64 import b64encode
from io import BytesIO
import json
import os
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory

from aiohttp import web
from PIL import Image, ImageOps


WINDOWS_OCR = r"""
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Console]::OutputEncoding = New-Object Text.UTF8Encoding($false)
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$fileType = [Windows.Storage.StorageFile,Windows.Storage,ContentType=WindowsRuntime]
$streamType = [Windows.Storage.Streams.IRandomAccessStreamWithContentType,Windows.Storage.Streams,ContentType=WindowsRuntime]
$decoderType = [Windows.Graphics.Imaging.BitmapDecoder,Windows.Graphics.Imaging,ContentType=WindowsRuntime]
$bitmapType = [Windows.Graphics.Imaging.SoftwareBitmap,Windows.Graphics.Imaging,ContentType=WindowsRuntime]
$engineType = [Windows.Media.Ocr.OcrEngine,Windows.Foundation,ContentType=WindowsRuntime]
$resultType = [Windows.Media.Ocr.OcrResult,Windows.Foundation,ContentType=WindowsRuntime]
$asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.IsGenericMethod -and $_.GetParameters().Length -eq 1 -and
        $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
} | Select-Object -First 1
function Await-Result($operation, $type) {
    $task = $asTask.MakeGenericMethod($type).Invoke($null, @($operation))
    $task.GetAwaiter().GetResult()
}
$engine = $engineType::TryCreateFromUserProfileLanguages()
if (!$engine) {
    $language = $engineType::AvailableRecognizerLanguages | Select-Object -First 1
    if (!$language) { exit 2 }
    $engine = $engineType::TryCreateFromLanguage($language)
}
$file = Await-Result ($fileType::GetFileFromPathAsync($env:IMAGESEDIT_OCR_FILE)) $fileType
$stream = Await-Result ($file.OpenReadAsync()) $streamType
$decoder = Await-Result ($decoderType::CreateAsync($stream)) $decoderType
$bitmap = Await-Result ($decoder.GetSoftwareBitmapAsync()) $bitmapType
$result = Await-Result ($engine.RecognizeAsync($bitmap)) $resultType
$lines = @(foreach ($line in $result.Lines) {
    if (!$line.Words.Count) { continue }
    $left = $bitmap.PixelWidth
    $top = $bitmap.PixelHeight
    $right = 0
    $bottom = 0
    foreach ($word in $line.Words) {
        $box = $word.BoundingRect
        $left = [Math]::Min([double]$left, $box.X)
        $top = [Math]::Min([double]$top, $box.Y)
        $right = [Math]::Max([double]$right, $box.X + $box.Width)
        $bottom = [Math]::Max([double]$bottom, $box.Y + $box.Height)
    }
    @{ text = $line.Text; box = @(
        ($left / $bitmap.PixelWidth), ($top / $bitmap.PixelHeight),
        (($right - $left) / $bitmap.PixelWidth), (($bottom - $top) / $bitmap.PixelHeight)
    ) }
})
ConvertTo-Json -InputObject $lines -Compress -Depth 4
$bitmap.Dispose()
$stream.Dispose()
"""


def recognize_text(data):
    powershell = Path(os.environ["SystemRoot"]) / "System32" / "WindowsPowerShell" / "v1.0" / "powershell.exe"
    with TemporaryDirectory(prefix="imagesedit-ocr-") as temp:
        image_path = Path(temp) / "input.png"
        with Image.open(BytesIO(data), formats=("PNG", "JPEG", "WEBP")) as source:
            image = ImageOps.exif_transpose(source).convert("RGBA")
        image.thumbnail((4096, 4096), Image.Resampling.LANCZOS)
        background = Image.new("RGB", image.size, "white")
        background.paste(image, mask=image.getchannel("A"))
        background.save(image_path)
        command = b64encode(WINDOWS_OCR.encode("utf-16-le")).decode("ascii")
        result = subprocess.run(
            [str(powershell), "-NoProfile", "-NonInteractive", "-EncodedCommand", command],
            env={**os.environ, "IMAGESEDIT_OCR_FILE": str(image_path)},
            capture_output=True, encoding="utf-8", errors="replace", timeout=25, creationflags=subprocess.CREATE_NO_WINDOW,
        )
        if result.returncode == 2:
            raise RuntimeError("请在 Windows 设置中安装相应的 OCR 语言包，然后重试。")
        if result.returncode:
            raise RuntimeError("Windows 文字识别失败，可以切换到手动选区。")
        return json.loads(result.stdout)


def register_ocr_route(routes):
    lock = asyncio.Lock()

    @routes.post("/images-edit/ocr")
    async def ocr(request):
        if os.name != "nt":
            return web.json_response({"error": "本机文字识别需要 Windows，可以使用手动选区。"}, status=503)
        if request.content_type not in {"image/png", "image/jpeg", "image/webp"}:
            return web.json_response({"error": "请选择有效的 PNG、JPEG 或 WebP 图片。"}, status=415)
        if lock.locked():
            return web.json_response({"error": "正在识别另一张图片，请稍后重试。"}, status=429)
        async with lock:
            limit = 25 * 1024 * 1024
            if request.content_length is not None and request.content_length > limit:
                return web.json_response({"error": "文字识别图片不能超过 25 MB。"}, status=413)
            data = bytearray()
            async for chunk in request.content.iter_chunked(65536):
                data.extend(chunk)
                if len(data) > limit:
                    return web.json_response({"error": "文字识别图片不能超过 25 MB。"}, status=413)
            try:
                return web.json_response({"lines": await asyncio.to_thread(recognize_text, data)})
            except RuntimeError as exc:
                return web.json_response({"error": str(exc)}, status=503)
            except subprocess.TimeoutExpired:
                return web.json_response({"error": "文字识别超时，请重试或使用手动选区。"}, status=504)
            except (OSError, SyntaxError, Image.DecompressionBombError, json.JSONDecodeError):
                return web.json_response({"error": "无法读取图片或启动 Windows 文字识别。"}, status=400)
