export function canvasFor(width, height) {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    return canvas;
}

export function png(canvas) {
    return new Promise((resolve, reject) => canvas.toBlob(blob => {
        if (blob) resolve(blob);
        else reject(new Error("无法导出修图素材"));
    }, "image/png"));
}

function correctPerspective(ctx, width, height, [horizontal, vertical, radial]) {
    const horizontalTilt = horizontal * 0.0022;
    const verticalTilt = vertical * 0.0022;
    const curvature = radial * 0.0025;
    const inset = 1 - Math.abs(horizontalTilt) - Math.abs(verticalTilt);
    const radialScale = 1 + Math.max(0, curvature);
    const source = ctx.getImageData(0, 0, width, height).data;
    const strip = ctx.createImageData(width, Math.min(height, 128));
    const result = strip.data;
    // Map output pixels back to the source, keeping the corrected image inside its bounds.
    for (let top = 0; top < height; top += strip.height) {
        const rows = Math.min(strip.height, height - top);
        let offset = 0;
        for (let row = 0; row < rows; row++) {
            const v = (top + row + 0.5) * 2 / height - 1;
            for (let column = 0; column < width; column++, offset += 4) {
                const u = (column + 0.5) * 2 / width - 1;
                const radialFactor = (1 + curvature * (u * u + v * v) / 2) / radialScale;
                const factor = radialFactor * inset / (1 + radialFactor * (horizontalTilt * u + verticalTilt * v));
                const x = Math.min(width - 1, Math.max(0, (1 + u * factor) * width / 2 - 0.5));
                const y = Math.min(height - 1, Math.max(0, (1 + v * factor) * height / 2 - 0.5));
                const left = Math.floor(x), upper = Math.floor(y);
                const fx = x - left, fy = y - upper;
                const tl = 4 * (upper * width + left);
                const tr = tl + (left < width - 1 ? 4 : 0);
                const bl = tl + (upper < height - 1 ? 4 * width : 0);
                const br = bl + tr - tl;
                // Interpolate in premultiplied alpha to avoid fringes on transparent PNGs.
                const a = source[tl + 3] * (1 - fx) * (1 - fy);
                const b = source[tr + 3] * fx * (1 - fy);
                const c = source[bl + 3] * (1 - fx) * fy;
                const d = source[br + 3] * fx * fy;
                const alpha = a + b + c + d;
                result[offset + 3] = alpha;
                for (let channel = 0; channel < 3; channel++) {
                    result[offset + channel] = alpha ? (a * source[tl + channel] + b * source[tr + channel]
                        + c * source[bl + channel] + d * source[br + channel]) / alpha : 0;
                }
            }
        }
        ctx.putImageData(strip, 0, top, 0, 0, width, rows);
    }
}

export function adjustmentEditor($) {
    const dialog = $("adjust-editor"), stage = $("adjust-stage"), preview = $("adjust-preview");
    const apply = $("adjust-apply"), cancel = $("adjust-close"), reset = $("adjust-reset");
    const cropRatio = $("crop-ratio"), resizeRatio = $("resize-ratio");
    const widthInput = $("adjust-width"), heightInput = $("adjust-height"), lock = $("adjust-lock");
    const angle = $("adjust-angle"), flipX = $("flip-x"), flipY = $("flip-y");
    const rotateFit = $("rotate-fit"), correctionMode = $("correction-mode"), correction = $("adjust-correction");
    const resizeFit = $("resize-fit"), resizeColor = $("resize-color");
    const originalOutline = $("resize-original-outline");
    const angleNumber = $("angle-value"), correctionNumber = $("correction-value");
    preview.getContext("2d", { willReadFrequently: true });
    const message = $("adjust-message");
    const ratios = ["1:1", "4:3", "3:4", "3:2", "2:3", "16:9", "9:16"];
    for (const [select, label] of [[cropRatio, "自由"], [resizeRatio, "自定义"]]) {
        select.append(new Option(label, ""), ...ratios.map(ratio => new Option(ratio, ratio)));
    }
    const ratioOf = value => {
        const [w, h] = value.split(":").map(Number);
        return w / h;
    };
    const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
    const validPixels = value => Number.isSafeInteger(value) && value > 0;

    function bindNumber(slider, field, update) {
        slider.oninput = () => {
            field.value = slider.value;
            update();
        };
        field.oninput = () => {
            if (!Number.isFinite(field.valueAsNumber) || !field.validity.valid) return;
            slider.value = field.value;
            update();
        };
        field.onblur = () => {
            if (Number.isFinite(field.valueAsNumber)) slider.value = field.value;
            slider.oninput();
        };
        field.onkeydown = event => {
            if (event.key !== "Enter") return;
            event.preventDefault();
            field.blur();
        };
    }

    return async (blob, tool, label, isCurrent, onApply) => {
        if (dialog.open) return;
        const image = await createImageBitmap(blob);
        if (dialog.open || !isCurrent()) { image.close(); return; }
        const { width, height } = image;
        const cropping = tool === "crop", rotating = tool === "rotate", resizing = tool === "resize";
        let crop, quarter, mirrorX, mirrorY, lockedRatio, drag, saving = false;
        const corrections = { horizontal: 0, vertical: 0, radial: 0 };
        const fineAngle = () => angle.valueAsNumber * Math.PI / 180;
        const rotatedSize = () => quarter % 2 ? [height, width] : [width, height];

        function outputSize() {
            if (cropping) return [Math.round(crop.w), Math.round(crop.h)];
            if (rotating) {
                const [w, h] = rotatedSize();
                if (rotateFit.value === "crop") return [w, h];
                const sin = Math.abs(Math.sin(fineAngle())), cos = Math.cos(fineAngle());
                return [Math.ceil(w * cos + h * sin), Math.ceil(h * cos + w * sin)];
            }
            return [widthInput.valueAsNumber, heightInput.valueAsNumber];
        }

        function paint(canvas, w, h, isPreview = false) {
            const amounts = Object.values(corrections);
            const correcting = rotating && amounts.some(Boolean);
            const ctx = canvas.getContext("2d", { willReadFrequently: correcting });
            ctx.imageSmoothingQuality = "high";
            if (cropping && !isPreview) {
                const x = clamp(Math.round(crop.x), 0, width - w);
                const y = clamp(Math.round(crop.y), 0, height - h);
                ctx.drawImage(image, x, y, w, h, 0, 0, w, h);
            } else if (rotating) {
                const fine = fineAngle();
                const [rw, rh] = rotatedSize();
                const zoom = rotateFit.value === "crop"
                    ? Math.cos(fine) + Math.abs(Math.sin(fine)) * Math.max(rw / rh, rh / rw)
                    : 1;
                ctx.save();
                ctx.scale(canvas.width / w, canvas.height / h);
                ctx.translate(w / 2, h / 2);
                ctx.scale(zoom, zoom);
                ctx.rotate(fine);
                ctx.scale(mirrorX ? -1 : 1, mirrorY ? -1 : 1);
                ctx.rotate(quarter * Math.PI / 2);
                ctx.drawImage(image, -width / 2, -height / 2);
                ctx.restore();
                if (correcting) correctPerspective(ctx, canvas.width, canvas.height, amounts);
            } else if (!cropping && resizeFit.value !== "stretch") {
                const fill = resizeFit.value === "fill";
                const scale = fill ? Math.min(w / width, h / height) : Math.max(w / width, h / height);
                const drawWidth = width * scale, drawHeight = height * scale;
                ctx.scale(canvas.width / w, canvas.height / h);
                if (fill) {
                    ctx.fillStyle = resizeColor.value;
                    ctx.fillRect(0, 0, w, h);
                }
                ctx.drawImage(image, (w - drawWidth) / 2, (h - drawHeight) / 2, drawWidth, drawHeight);
            } else {
                ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
            }
            if (isPreview && cropping) {
                const sx = canvas.width / width, sy = canvas.height / height;
                const x = crop.x * sx, y = crop.y * sy, cw = crop.w * sx, ch = crop.h * sy;
                ctx.fillStyle = "rgb(0 0 0 / 48%)";
                ctx.beginPath();
                ctx.rect(0, 0, canvas.width, canvas.height);
                ctx.rect(x, y, cw, ch);
                ctx.fill("evenodd");
                ctx.strokeStyle = "white";
                ctx.strokeRect(x + 0.5, y + 0.5, cw - 1, ch - 1);
                ctx.beginPath();
                for (const fraction of [1 / 3, 2 / 3]) {
                    ctx.moveTo(x + cw * fraction, y);
                    ctx.lineTo(x + cw * fraction, y + ch);
                    ctx.moveTo(x, y + ch * fraction);
                    ctx.lineTo(x + cw, y + ch * fraction);
                }
                ctx.strokeStyle = "rgb(255 255 255 / 55%)";
                ctx.stroke();
                ctx.fillStyle = "white";
                for (const px of [x, x + cw]) for (const py of [y, y + ch]) {
                    ctx.fillRect(clamp(px - 4, 0, canvas.width - 8), clamp(py - 4, 0, canvas.height - 8), 8, 8);
                }
            }
        }

        function render() {
            if (!dialog.open || saving) return;
            const [w, h] = outputSize();
            const valid = validPixels(w) && validPixels(h);
            const fitsCanvas = valid && w <= 16384 && h <= 16384 && w * h <= 64 * 1024 * 1024;
            const changed = w !== width || h !== height || (cropping && (crop.x || crop.y))
                || (rotating && (quarter || angle.valueAsNumber || mirrorX || mirrorY || Object.values(corrections).some(Boolean)))
                || (resizing && resizeFit.value === "fill");
            apply.disabled = !fitsCanvas || !changed;
            $("adjust-dimensions").textContent = valid ? `${w} × ${h} px` : "请输入有效的像素尺寸";
            message.textContent = valid && !fitsCanvas ? "尺寸超出浏览器画布的处理范围" : "";
            $("resize-color-field").hidden = resizeFit.value !== "fill";
            flipX.setAttribute("aria-pressed", String(mirrorX));
            flipY.setAttribute("aria-pressed", String(mirrorY));
            if (!valid) return;
            const viewWidth = cropping ? width : w, viewHeight = cropping ? height : h;
            const availableWidth = stage.clientWidth - 24, availableHeight = stage.clientHeight - 24;
            let scale = Math.min(availableWidth / viewWidth, availableHeight / viewHeight);
            if (resizing) {
                // Keep the preview scale steady for ordinary size changes, with room to grow.
                scale = Math.min(scale, 0.8 * Math.min(availableWidth / width, availableHeight / height));
            }
            if (scale <= 0) return;
            preview.width = Math.max(1, Math.round(viewWidth * scale));
            preview.height = Math.max(1, Math.round(viewHeight * scale));
            originalOutline.hidden = !resizing || (w === width && h === height);
            if (!originalOutline.hidden) {
                originalOutline.style.width = `${Math.max(1, Math.round(width * scale))}px`;
                originalOutline.style.height = `${Math.max(1, Math.round(height * scale))}px`;
            }
            paint(preview, w, h, true);
        }

        function pickCropRatio() {
            const ratio = ratioOf(cropRatio.value);
            const w = ratio ? Math.min(width, height * ratio) : width;
            const h = ratio ? w / ratio : height;
            crop = { x: (width - w) / 2, y: (height - h) / 2, w, h };
            render();
        }

        function currentResizeRatio() {
            const w = widthInput.valueAsNumber, h = heightInput.valueAsNumber;
            return validPixels(w) && validPixels(h) ? w / h : width / height;
        }

        function pickResizeRatio() {
            const ratio = ratioOf(resizeRatio.value);
            lockedRatio = ratio || currentResizeRatio();
            if (ratio) {
                lock.checked = true;
                const w = widthInput.valueAsNumber;
                if (validPixels(w)) heightInput.value = Math.max(1, Math.round(w / ratio));
            }
            render();
        }

        function resizeFrom(input, other, factor) {
            const value = input.valueAsNumber;
            if (lock.checked && validPixels(value)) {
                other.value = Math.max(1, Math.round(value * factor));
            }
            render();
        }

        reset.onclick = () => {
            cropRatio.value = resizeRatio.value = "";
            quarter = 0;
            angle.value = angleNumber.value = correction.value = correctionNumber.value = 0;
            rotateFit.value = "crop";
            correctionMode.value = "horizontal";
            corrections.horizontal = corrections.vertical = corrections.radial = 0;
            resizeFit.value = "stretch";
            resizeColor.value = "#ffffff";
            mirrorX = mirrorY = false;
            widthInput.value = width;
            heightInput.value = height;
            lock.checked = true;
            lockedRatio = width / height;
            pickCropRatio();
        };
        cropRatio.onchange = pickCropRatio;
        resizeRatio.onchange = pickResizeRatio;
        widthInput.oninput = () => resizeFrom(widthInput, heightInput, 1 / lockedRatio);
        heightInput.oninput = () => resizeFrom(heightInput, widthInput, lockedRatio);
        lock.onchange = () => {
            if (lock.checked) lockedRatio = currentResizeRatio();
            else resizeRatio.value = "";
            render();
        };
        $("rotate-left").onclick = () => { quarter = (quarter + 3) % 4; render(); };
        $("rotate-right").onclick = () => { quarter = (quarter + 1) % 4; render(); };
        rotateFit.onchange = resizeFit.onchange = resizeColor.oninput = render;
        correctionMode.onchange = () => {
            correction.value = correctionNumber.value = corrections[correctionMode.value];
            render();
        };
        bindNumber(angle, angleNumber, render);
        bindNumber(correction, correctionNumber, () => {
            corrections[correctionMode.value] = correction.valueAsNumber;
            render();
        });
        flipX.onclick = () => { mirrorX = !mirrorX; render(); };
        flipY.onclick = () => { mirrorY = !mirrorY; render(); };

        preview.onpointerdown = event => {
            if (!cropping || saving || event.button !== 0 || drag) return;
            const bounds = preview.getBoundingClientRect();
            const x = (event.clientX - bounds.left) * width / bounds.width;
            const y = (event.clientY - bounds.top) * height / bounds.height;
            const nearX = Math.min(crop.w / 3, 14 * width / bounds.width);
            const nearY = Math.min(crop.h / 3, 14 * height / bounds.height);
            const side = Math.abs(x - crop.x) < nearX ? -1 : Math.abs(x - crop.x - crop.w) < nearX ? 1 : 0;
            const edge = Math.abs(y - crop.y) < nearY ? -1 : Math.abs(y - crop.y - crop.h) < nearY ? 1 : 0;
            const corner = side && edge;
            if (!corner && (x < crop.x || x > crop.x + crop.w || y < crop.y || y > crop.y + crop.h)) return;
            preview.setPointerCapture(event.pointerId);
            drag = { crop, id: event.pointerId, x, y, side: corner ? side : 0, edge };
        };
        preview.onpointermove = event => {
            if (!drag || drag.id !== event.pointerId || saving) return;
            const bounds = preview.getBoundingClientRect(), start = drag.crop;
            const dx = (event.clientX - bounds.left) * width / bounds.width - drag.x;
            const dy = (event.clientY - bounds.top) * height / bounds.height - drag.y;
            if (!drag.side) {
                crop = { ...start, x: clamp(start.x + dx, 0, width - start.w), y: clamp(start.y + dy, 0, height - start.h) };
            } else {
                const x = drag.side < 0 ? start.x + start.w : start.x;
                const y = drag.edge < 0 ? start.y + start.h : start.y;
                const maxW = drag.side < 0 ? x : width - x;
                const maxH = drag.edge < 0 ? y : height - y;
                const ratio = ratioOf(cropRatio.value);
                let w = clamp(start.w + dx * drag.side, 1, maxW);
                let h = clamp(start.h + dy * drag.edge, 1, maxH);
                if (ratio) {
                    const desiredW = Math.abs(dx) >= Math.abs(dy) * ratio ? w : h * ratio;
                    w = clamp(desiredW, Math.min(Math.max(1, ratio), maxW, maxH * ratio), Math.min(maxW, maxH * ratio));
                    h = w / ratio;
                }
                crop = { x: drag.side < 0 ? x - w : x, y: drag.edge < 0 ? y - h : y, w, h };
            }
            render();
        };
        preview.onlostpointercapture = () => { drag = null; };

        $("adjust-title").textContent = label;
        for (const name of ["crop", "rotate", "resize"]) $(`adjust-${name}`).hidden = name !== tool;
        preview.classList.toggle("crop-preview", cropping);
        reset.onclick();
        const observer = new ResizeObserver(render);
        dialog.onclose = () => {
            observer.disconnect();
            image.close();
            preview.width = preview.height = 1;
            preview.onpointerdown = preview.onpointermove = preview.onlostpointercapture = null;
        };
        cancel.onclick = () => dialog.close();
        dialog.oncancel = event => { if (saving) event.preventDefault(); };
        apply.onclick = async () => {
            if (saving || apply.disabled || !isCurrent()) return;
            const [w, h] = outputSize();
            const canvas = canvasFor(w, h);
            saving = apply.disabled = reset.disabled = cancel.disabled = true;
            try {
                paint(canvas, w, h);
                const result = await png(canvas);
                if (isCurrent()) onApply(result);
                dialog.close();
            } catch {
                message.textContent = "无法导出调整后的图片";
                apply.disabled = false;
            } finally {
                canvas.width = canvas.height = 1;
                saving = reset.disabled = cancel.disabled = false;
            }
        };
        dialog.showModal();
        observer.observe(stage);
        render();
    };
}

export async function prepareEdit(image, prompt, edit) {
    const { tool, drawing, note, placement, references, transparent } = edit;
    const result = { image, prompt, references: references.map(({ file }) => file), transparent };
    if (tool === "prompt") return result;

    const original = await createImageBitmap(image);
    try {
        const { width, height } = placement ?? original;
        const canvas = canvasFor(width, height);
        const ctx = canvas.getContext("2d");
        if (tool === "expand") {
            const { x, y, imageWidth, imageHeight } = placement;
            ctx.drawImage(original, x, y, imageWidth, imageHeight);
            result.image = await png(canvas);
            ctx.clearRect(0, 0, width, height);
            ctx.fillRect(x, y, imageWidth, imageHeight);
            result.mask = await png(canvas);
            result.prompt = `补画蒙版指定的透明区域，延续场景、透视和光线，尽量保持原图区域不变。\n${prompt}`;
        } else {
            const layer = await createImageBitmap(drawing);
            try {
                ctx.drawImage(original, 0, 0);
                if (tool === "markup") {
                    ctx.drawImage(layer, 0, 0);
                    result.references.unshift(await png(canvas));
                    result.prompt = "编辑第1张输入图。参照第2张输入图上的红圈定位修改区域，成图中省略参考圈线和标注文字。";
                    if (note) result.prompt += `\n圈内修改要求\n${note}`;
                    if (prompt) result.prompt += note ? `\n补充要求\n${prompt}` : `\n${prompt}`;
                } else if (tool === "erase") {
                    ctx.globalAlpha = 0.65;
                    ctx.drawImage(layer, 0, 0);
                    result.image = await png(canvas);
                } else {
                    result.image = await png(canvas);
                    ctx.clearRect(0, 0, width, height);
                    ctx.fillRect(0, 0, width, height);
                    ctx.globalCompositeOperation = "destination-out";
                    ctx.drawImage(layer, 0, 0);
                    result.mask = await png(canvas);
                }
            } finally {
                layer.close();
            }
        }
        return result;
    } finally {
        original.close();
    }
}

export async function applyRegionResult(image, drawing, result) {
    const selection = await createImageBitmap(drawing);
    const { width, height } = selection;
    const canvas = canvasFor(width, height);
    const ctx = canvas.getContext("2d");
    ctx.drawImage(selection, 0, 0);
    selection.close();

    const edited = await createImageBitmap(result);
    ctx.globalCompositeOperation = "source-in";
    ctx.drawImage(edited, 0, 0, width, height);
    edited.close();

    const original = await createImageBitmap(image);
    ctx.globalCompositeOperation = "destination-over";
    ctx.drawImage(original, 0, 0);
    original.close();
    return png(canvas);
}

export function expandEditor($) {
    const dialog = $("expand-editor"), stage = $("expand-stage"), frame = $("expand-frame"), image = $("expand-image");
    const size = $("expand-size"), zoom = $("expand-zoom"), generate = $("expand-generate");
    size.replaceChildren(...Array.from($("size").children, option => option.cloneNode(true)));
    size.options[0].textContent = "自动 · 按原图比例";
    const customSize = new Option("自定义画布", "custom");
    customSize.hidden = true;
    size.add(customSize);
    let placement, drag, opening = false;

    function fit() {
        const { width, height } = placement;
        const scale = Math.max(0, Math.min((stage.clientWidth - 64) / width, (stage.clientHeight - 64) / height));
        frame.style.width = `${width * scale}px`;
        frame.style.height = `${height * scale}px`;
    }
    const observer = new ResizeObserver(fit);

    function move(x, y) {
        const { width, height, imageWidth, imageHeight } = placement;
        placement.x = Math.round(Math.max(0, Math.min(width - imageWidth, x)));
        placement.y = Math.round(Math.max(0, Math.min(height - imageHeight, y)));
        image.style.left = `${placement.x / width * 100}%`;
        image.style.top = `${placement.y / height * 100}%`;
    }

    function renderPlacement() {
        const { width, height, x, y, imageWidth, imageHeight } = placement;
        image.style.width = `${imageWidth / width * 100}%`;
        image.style.height = `${imageHeight / height * 100}%`;
        move(x, y);
        $("expand-dimensions").textContent = `${width} × ${height}`;
        $("expand-percent").textContent = `${zoom.value}%`;
        generate.disabled = imageWidth === width && imageHeight === height;
        $("expand-hint").textContent = generate.disabled ? "向外拖动任意一边，留出要补画的区域。" : "拖动边缘调整扩图范围，灰色区域将补画。";
        fit();
    }

    function resizeImage(centerX, centerY) {
        const { width, height } = placement;
        const scale = Math.min(width / image.naturalWidth, height / image.naturalHeight) * zoom.valueAsNumber / 100;
        const imageWidth = Math.max(1, Math.round(image.naturalWidth * scale));
        const imageHeight = Math.max(1, Math.round(image.naturalHeight * scale));
        Object.assign(placement, { imageWidth, imageHeight, x: centerX - imageWidth / 2, y: centerY - imageHeight / 2 });
        renderPlacement();
    }

    function resizeCanvas() {
        const { naturalWidth, naturalHeight } = image;
        const scale = Math.min(1.25, 3840 / Math.max(naturalWidth, naturalHeight));
        const [width, height] = size.value === "auto"
            ? [Math.max(3, Math.round(naturalWidth * scale)), Math.max(3, Math.round(naturalHeight * scale))]
            : size.value.split("x").map(Number);
        placement = { width, height };
        resizeImage(width / 2, height / 2);
    }

    size.onchange = resizeCanvas;
    zoom.oninput = () => resizeImage(placement.x + placement.imageWidth / 2, placement.y + placement.imageHeight / 2);
    $("expand-fit").onclick = () => {
        const scale = Math.min(1, 3840 / Math.max(image.naturalWidth, image.naturalHeight));
        const width = Math.max(1, Math.round(image.naturalWidth * scale));
        const height = Math.max(1, Math.round(image.naturalHeight * scale));
        placement = { width, height, x: 0, y: 0, imageWidth: width, imageHeight: height };
        size.value = "custom";
        zoom.value = "100";
        renderPlacement();
    };
    $("expand-reset").onclick = () => {
        zoom.value = "80";
        resizeImage(placement.width / 2, placement.height / 2);
    };
    image.onpointerdown = event => {
        if (drag || event.button !== 0) return;
        const bounds = frame.getBoundingClientRect();
        drag = { id: event.pointerId, clientX: event.clientX, clientY: event.clientY, x: placement.x, y: placement.y, bounds };
        image.setPointerCapture(event.pointerId);
    };
    image.onpointermove = event => {
        if (drag?.id !== event.pointerId) return;
        move(drag.x + (event.clientX - drag.clientX) * placement.width / drag.bounds.width,
            drag.y + (event.clientY - drag.clientY) * placement.height / drag.bounds.height);
    };
    image.onlostpointercapture = () => { drag = null; };
    image.onkeydown = event => {
        const offsets = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
        if (!Object.hasOwn(offsets, event.key)) return;
        event.preventDefault();
        const [x, y] = offsets[event.key];
        const step = event.shiftKey ? 10 : 1;
        move(placement.x + x * step, placement.y + y * step);
    };

    for (const handle of frame.querySelectorAll(".expand-edge")) {
        const edge = handle.dataset.edge;
        const horizontal = edge === "left" || edge === "right";
        const near = edge === "left" || edge === "top";
        const extent = horizontal ? "width" : "height";
        const offset = horizontal ? "x" : "y";
        const imageExtent = horizontal ? "imageWidth" : "imageHeight";

        function resizeEdge(start, delta) {
            const padding = near ? start[offset] : start[extent] - start[offset] - start[imageExtent];
            const change = Math.max(-padding, Math.min(4096 - start[extent], Math.round(delta)));
            const length = start[extent] + change;
            if (length === placement[extent]) return;
            placement[extent] = length;
            if (near) placement[offset] = start[offset] + change;
            size.value = "custom";
            const fitScale = Math.min(placement.width / image.naturalWidth, placement.height / image.naturalHeight);
            const widthIsLonger = image.naturalWidth >= image.naturalHeight;
            const scale = widthIsLonger ? placement.imageWidth / image.naturalWidth : placement.imageHeight / image.naturalHeight;
            zoom.value = Math.round(100 * scale / fitScale);
            renderPlacement();
        }

        handle.onpointerdown = event => {
            if (drag || event.button !== 0) return;
            const pixels = frame.getBoundingClientRect()[extent];
            drag = { id: event.pointerId, at: horizontal ? event.clientX : event.clientY, start: { ...placement }, pixels };
            handle.setPointerCapture(event.pointerId);
        };
        handle.onpointermove = event => {
            if (drag?.id !== event.pointerId) return;
            const at = horizontal ? event.clientX : event.clientY;
            resizeEdge(drag.start, (at - drag.at) * drag.start[extent] / drag.pixels * (near ? -1 : 1));
        };
        handle.onlostpointercapture = () => { drag = null; };
        handle.onkeydown = event => {
            const backward = horizontal ? "ArrowLeft" : "ArrowUp";
            const forward = horizontal ? "ArrowRight" : "ArrowDown";
            if (drag || (event.key !== backward && event.key !== forward)) return;
            event.preventDefault();
            const direction = (event.key === backward) === near ? 1 : -1;
            resizeEdge(placement, direction * (event.shiftKey ? 10 : 1));
        };
    }
    $("expand-cancel").onclick = () => dialog.close();
    generate.onclick = () => dialog.close("generate");

    return async (source, initialSize, draft, stillSelected) => {
        if (opening) return;
        opening = true;
        try {
            image.src = source.url;
            await image.decode();
            if (!stillSelected()) return;
            const previous = draft?.size === "custom" || draft?.size === initialSize ? draft : null;
            size.value = previous?.size ?? initialSize;
            zoom.value = previous?.zoom ?? "80";
            dialog.returnValue = "";
            if (previous) {
                placement = { ...previous.placement };
                renderPlacement();
            } else {
                resizeCanvas();
            }
            return await new Promise(resolve => {
                dialog.onclose = () => resolve(dialog.returnValue === "generate" ? { size: size.value, zoom: zoom.value, placement } : null);
                dialog.showModal();
                fit();
                observer.observe(stage);
            });
        } finally {
            observer.disconnect();
            drag = null;
            image.removeAttribute("src");
            opening = false;
        }
    };
}

export function regionEditor($, onApply) {
    const dialog = $("region-editor"), stage = $("region-stage"), canvas = $("region-canvas");
    const original = $("region-image"), outline = $("region-outline");
    const brushCursor = $("region-brush-cursor");
    const outlineCtx = outline.getContext("2d");
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    const brush = $("region-brush"), eraser = $("region-eraser"), apply = $("region-apply");
    const note = $("region-note"), status = $("region-status"), cancel = $("region-cancel"), clear = $("region-clear");
    const options = $("erase-options"), erasePrompt = $("erase-prompt");
    const modeButtons = options.querySelectorAll("[data-erase-mode]");
    const shapeButtons = options.querySelectorAll("[data-erase-shape]");
    const operationButtons = options.querySelectorAll("[data-erase-operation]");
    const categoryButtons = options.querySelectorAll("[data-erase-category]");
    let tool, stroke, runErase, opening = false;
    let eraseMode, shape, operation;

    function fit() {
        const scale = Math.min(stage.clientWidth / canvas.width, stage.clientHeight / canvas.height);
        for (const layer of [original, canvas, outline]) {
            layer.style.width = `${canvas.width * scale}px`;
            layer.style.height = `${canvas.height * scale}px`;
        }
        outline.width = Math.max(1, Math.round(canvas.width * scale));
        outline.height = Math.max(1, Math.round(canvas.height * scale));
        updateBrushCursorSize();
    }
    const observer = new ResizeObserver(fit);

    function brushMode() {
        return tool !== "erase" || shape === "brush";
    }

    function updateBrushCursorSize() {
        const size = brush.valueAsNumber * canvas.getBoundingClientRect().width / canvas.width;
        brushCursor.style.width = `${size}px`;
        brushCursor.style.height = `${size}px`;
    }

    function updateBrushCursor(event) {
        if (!brushMode() || apply.disabled) {
            brushCursor.hidden = true;
            return;
        }
        const canvasRect = canvas.getBoundingClientRect();
        if (event.clientX < canvasRect.left || event.clientX > canvasRect.right
            || event.clientY < canvasRect.top || event.clientY > canvasRect.bottom) {
            brushCursor.hidden = true;
            return;
        }
        const stageRect = stage.getBoundingClientRect();
        brushCursor.style.left = `${event.clientX - stageRect.left}px`;
        brushCursor.style.top = `${event.clientY - stageRect.top}px`;
        brushCursor.hidden = false;
    }

    function renderEraseOptions() {
        const removing = tool === "erase", manual = eraseMode === "manual";
        const drawing = manual && shape !== "prompt";
        options.hidden = !removing;
        $("erase-manual").hidden = !manual;
        $("erase-auto").hidden = manual;
        $("erase-prompt-field").hidden = !manual || shape !== "prompt";
        $("erase-area-actions").hidden = !drawing;
        $("region-brush-field").hidden = removing && (!drawing || shape !== "brush");
        $("region-eraser-field").hidden = removing;
        clear.hidden = removing && !drawing;
        const showSelection = !removing || drawing;
        canvas.classList.toggle("region-selection-hidden", !showSelection);
        $("erase-help").textContent = drawing ? "仅在红色选区内应用结果。开始后会把带选区标记的图片发送到网关。"
            : "开始后会发送图片，由网关模型定位并消除目标。";
        for (const button of modeButtons) button.setAttribute("aria-pressed", String(button.dataset.eraseMode === eraseMode));
        for (const button of shapeButtons) button.setAttribute("aria-pressed", String(button.dataset.eraseShape === shape));
        for (const button of operationButtons) button.setAttribute("aria-pressed", String(button.dataset.eraseOperation === operation));
        status.textContent = "";
    }

    for (const button of modeButtons) button.onclick = () => { eraseMode = button.dataset.eraseMode; renderEraseOptions(); };
    for (const button of shapeButtons) button.onclick = () => { shape = button.dataset.eraseShape; renderEraseOptions(); };
    for (const button of operationButtons) button.onclick = () => { operation = button.dataset.eraseOperation; renderEraseOptions(); };
    for (const button of categoryButtons) button.onclick = () => {
        button.setAttribute("aria-pressed", String(button.getAttribute("aria-pressed") !== "true"));
        status.textContent = "";
    };
    erasePrompt.oninput = note.oninput = () => { status.textContent = ""; };
    brush.oninput = updateBrushCursorSize;

    function point(event) {
        const rect = canvas.getBoundingClientRect();
        return {
            x: Math.max(0, Math.min(canvas.width, (event.clientX - rect.left) * canvas.width / rect.width)),
            y: Math.max(0, Math.min(canvas.height, (event.clientY - rect.top) * canvas.height / rect.height)),
        };
    }

    function paint({ x, y }) {
        const radius = brush.valueAsNumber * canvas.width / canvas.clientWidth / 2;
        ctx.lineWidth = 2 * radius;
        ctx.lineCap = "round";
        ctx.beginPath();
        if (!stroke.last) {
            ctx.arc(x, y, radius, 0, 2 * Math.PI);
            ctx.fill();
        } else {
            ctx.moveTo(stroke.last.x, stroke.last.y);
            ctx.lineTo(x, y);
            ctx.stroke();
        }
        stroke.last = { x, y };
    }

    function extendSelection({ x, y }) {
        const { start, kind } = stroke;
        if (kind === "brush") {
            paint({ x, y });
            return;
        }
        if (kind === "box") {
            stroke.path = `M ${start.x} ${start.y} H ${x} V ${y} H ${start.x} Z`;
        } else {
            stroke.path += ` L ${x} ${y}`;
        }
        const selection = new Path2D(stroke.path);
        selection.closePath();
        const scale = outline.width / canvas.width;
        outlineCtx.clearRect(0, 0, outline.width, outline.height);
        outlineCtx.save();
        outlineCtx.scale(scale, outline.height / canvas.height);
        outlineCtx.fillStyle = stroke.subtract ? "rgb(255 255 255 / 32%)" : "rgb(255 57 78 / 15%)";
        outlineCtx.strokeStyle = stroke.subtract ? "#253748" : "#e72c47";
        outlineCtx.lineWidth = 1.5 / scale;
        outlineCtx.setLineDash([5 / scale, 3 / scale]);
        outlineCtx.fill(selection, "evenodd");
        outlineCtx.stroke(selection);
        outlineCtx.restore();
    }

    canvas.onpointerenter = updateBrushCursor;
    canvas.onpointerleave = () => { if (!stroke) brushCursor.hidden = true; };
    canvas.onpointerdown = event => {
        if (apply.disabled || stroke || event.button !== 0) return;
        status.textContent = "";
        updateBrushCursor(event);
        const start = point(event);
        const kind = tool === "erase" ? shape : "brush";
        const subtract = tool === "erase" ? operation === "subtract" : eraser.checked;
        ctx.globalCompositeOperation = subtract ? "destination-out" : "source-over";
        ctx.fillStyle = ctx.strokeStyle = "#ff394e";
        stroke = { id: event.pointerId, start, kind, subtract, path: `M ${start.x} ${start.y}` };
        canvas.setPointerCapture(event.pointerId);
        if (kind === "brush") paint(start);
    };
    canvas.onpointermove = event => {
        updateBrushCursor(event);
        if (stroke?.id === event.pointerId) extendSelection(point(event));
    };
    canvas.onpointerup = event => {
        if (stroke?.id !== event.pointerId || stroke.kind === "brush") return;
        extendSelection(point(event));
        ctx.fill(new Path2D(stroke.path), "evenodd");
    };
    canvas.onlostpointercapture = () => {
        stroke = null;
        outlineCtx.clearRect(0, 0, outline.width, outline.height);
        if (!canvas.matches(":hover")) brushCursor.hidden = true;
    };
    clear.onclick = () => {
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        note.value = "";
        status.textContent = "";
    };
    cancel.onclick = () => dialog.close();
    dialog.oncancel = event => { if (cancel.disabled) event.preventDefault(); };
    dialog.onclose = () => {
        observer.disconnect();
        canvas.width = canvas.height = 1;
        original.removeAttribute("src");
        outline.width = outline.height = 1;
        stroke = null;
            brushCursor.hidden = true;
    };

    async function readDrawing() {
        const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
        for (let i = 3; i < pixels.length; i += 4) {
            if (pixels[i]) return png(canvas);
        }
        return null;
    }

    async function eraseSelection() {
        if (eraseMode === "auto") {
            const categories = Array.from(categoryButtons).filter(button => button.getAttribute("aria-pressed") === "true");
            if (!categories.length) throw new Error("请选择要自动识别的类别");
            return { target: `识别并消除图片中的以下内容：${categories.map(button => button.textContent).join("、")}，只处理这些类别` };
        }
        if (shape === "prompt") {
            const target = erasePrompt.value.trim();
            if (!target) throw new Error("请描述要消除的内容");
            return { target: `按描述定位并消除目标：${target}` };
        }
        const drawing = await readDrawing();
        if (!drawing) throw new Error("请先在图上标出要消除的区域");
        return { drawing };
    }

    apply.onclick = async () => {
        const removing = tool === "erase";
        apply.disabled = true;
        if (removing) {
            cancel.disabled = clear.disabled = brush.disabled = options.inert = true;
            status.classList.remove("error");
        }
        try {
            if (removing) {
                const selection = await eraseSelection();
                await runErase(selection, message => { status.textContent = message; });
            } else {
                const drawing = await readDrawing();
                const text = tool === "markup" ? note.value.trim() : "";
                if (text && !drawing) throw new Error("请先在图上圈出要标注的位置");
                if (!dialog.open) return;
                onApply(drawing ? { tool, drawing, note: text } : null, tool);
            }
            dialog.close();
        } catch (error) {
            status.classList.add("error");
            status.textContent = error.message;
        } finally {
            apply.disabled = cancel.disabled = clear.disabled = brush.disabled = options.inert = false;
        }
    };

    return async (source, nextTool, applied, stillSelected, erase) => {
        if (opening || dialog.open || apply.disabled) return;
        opening = true;
        try {
            original.src = source.url;
            await original.decode();
            if (!stillSelected()) return;
            canvas.width = original.naturalWidth;
            canvas.height = original.naturalHeight;
            if (applied) {
                const layer = await createImageBitmap(applied.drawing);
                try { ctx.drawImage(layer, 0, 0); }
                finally { layer.close(); }
            }
            if (!stillSelected()) return;
            tool = nextTool;
            runErase = erase;
            eraseMode = "manual";
            shape = "brush";
            operation = "add";
            erasePrompt.value = "";
            for (const button of categoryButtons) button.setAttribute("aria-pressed", "false");
            canvas.classList.toggle("erase-selection", tool === "erase");
            canvas.classList.toggle("mask-overlay", tool === "mask");
            updateBrushCursorSize();
            $("region-title").textContent = { mask: "绘制局部蒙版", markup: "圈画与文字标注", erase: "消除笔", grade: "绘制调色选区" }[tool];
            $("region-note-field").hidden = tool !== "markup";
            apply.textContent = tool === "erase" ? "开始消除" : "应用";
            note.value = applied?.note ?? "";
            eraser.checked = false;
            renderEraseOptions();
            dialog.showModal();
            fit();
            observer.observe(stage);
        } finally {
            opening = false;
        }
    };
}
