import { api } from "../../scripts/api.js";
import { canvasFor, png } from "./edit-tools.js";

const maskColor = "#fff";
const historyLimit = 64 * 1024 * 1024;
const full = image => ({ x: 0, y: 0, w: image.naturalWidth ?? image.width, h: image.naturalHeight ?? image.height });

export async function cutoutModels(signal) {
    const response = await api.fetchApi("/object_info/LoadBackgroundRemovalModel", { signal });
    if (!response.ok) throw new Error("无法读取本地抠图模型。");
    const [values, definition] = (await response.json()).LoadBackgroundRemovalModel?.input.required.bg_removal_name ?? [];
    return (Array.isArray(values) ? values : definition?.options ?? []).filter(name => typeof name === "string");
}

export async function detectMask(image, model, cancel) {
    const signal = AbortSignal.any([cancel, AbortSignal.timeout(300_000)]);
    const form = new FormData();
    form.append("image", await png(image), "source.png");
    form.append("type", "temp");
    form.append("subfolder", "images-edit-cutout");
    const upload = await api.fetchApi("/upload/image", { method: "POST", body: form, signal });
    if (!upload.ok) throw new Error("无法将素材交给本地 ComfyUI。");
    const { name, subfolder } = await upload.json();
    const prompt = {
        "1": { class_type: "LoadImage", inputs: { image: `${subfolder ? `${subfolder}/` : ""}${name} [temp]` } },
        "2": { class_type: "LoadBackgroundRemovalModel", inputs: { bg_removal_name: model } },
        "3": { class_type: "RemoveBackground", inputs: { image: ["1", 0], bg_removal_model: ["2", 0] } },
        "4": { class_type: "MaskToImage", inputs: { mask: ["3", 0] } },
        "5": { class_type: "PreviewImage", inputs: { images: ["4", 0] } },
    };
    const queued = await api.fetchApi("/prompt", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ prompt }), signal,
    });
    const task = await queued.json();
    if (!queued.ok || !task.prompt_id) throw new Error(task.error?.message || "本地抠图任务提交失败。");
    for (;;) {
        signal.throwIfAborted();
        const history = await api.fetchApi(`/history/${encodeURIComponent(task.prompt_id)}`, { signal });
        if (!history.ok) throw new Error("无法查询本地抠图任务。");
        const result = (await history.json())[task.prompt_id];
        if (result) {
            const file = result.outputs?.["5"]?.images?.[0];
            if (!file) {
                const error = result.status?.messages?.find(([event]) => event === "execution_error");
                throw new Error(error?.[1].exception_message || "本地抠图未返回蒙版。");
            }
            const query = new URLSearchParams({ filename: file.filename, subfolder: file.subfolder, type: file.type });
            const output = await api.fetchApi(`/view?${query}`, { signal });
            if (!output.ok) throw new Error("无法读取本地抠图蒙版。");
            const bitmap = await createImageBitmap(await output.blob());
            try {
                const mask = canvasFor(image.width, image.height), ctx = mask.getContext("2d");
                ctx.drawImage(bitmap, 0, 0, mask.width, mask.height);
                const pixels = ctx.getImageData(0, 0, mask.width, mask.height);
                for (let i = 0; i < pixels.data.length; i += 4) pixels.data[i + 3] = pixels.data[i];
                ctx.putImageData(pixels, 0, 0);
                return mask;
            } finally {
                bitmap.close();
            }
        }
        await new Promise(resolve => setTimeout(resolve, 550));
    }
}

function composite(canvas, image, mask, showMask = false) {
    const ctx = canvas.getContext("2d"), { w, h } = full(canvas);
    ctx.clearRect(0, 0, w, h);
    ctx.drawImage(image, 0, 0, w, h);
    if (!mask) return;
    if (!showMask) {
        ctx.globalCompositeOperation = "destination-in";
        ctx.drawImage(mask, 0, 0);
    } else {
        ctx.fillStyle = "#e84975";
        ctx.fillRect(0, 0, w, h);
        ctx.globalCompositeOperation = "destination-out";
        ctx.drawImage(mask, 0, 0);
        ctx.globalCompositeOperation = "destination-over";
        ctx.drawImage(image, 0, 0, w, h);
        ctx.globalCompositeOperation = "source-over";
        ctx.globalAlpha = 0.62;
        ctx.drawImage(image, 0, 0, w, h);
        ctx.globalAlpha = 1;
    }
    ctx.globalCompositeOperation = "source-over";
}

function bounds(points, padding, width, height) {
    let left = width, top = height, right = 0, bottom = 0;
    for (const { x, y } of points) {
        left = Math.min(left, x);
        top = Math.min(top, y);
        right = Math.max(right, x);
        bottom = Math.max(bottom, y);
    }
    const x = Math.max(0, Math.floor(left - padding)), y = Math.max(0, Math.floor(top - padding));
    return { x, y, w: Math.min(width, Math.ceil(right + padding)) - x, h: Math.min(height, Math.ceil(bottom + padding)) - y };
}

function crop(image, { x, y, w, h }) {
    const canvas = canvasFor(w, h);
    canvas.getContext("2d").drawImage(image, x, y, w, h, 0, 0, w, h);
    return canvas;
}

function tightCrop(canvas) {
    const { width, height } = canvas;
    const data = canvas.getContext("2d").getImageData(0, 0, width, height).data;
    let left = width, top = height, right = -1, bottom = -1;
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            if (data[(y * width + x) * 4 + 3] < 8) continue;
            left = Math.min(left, x);
            top = Math.min(top, y);
            right = Math.max(right, x);
            bottom = Math.max(bottom, y);
        }
    }
    if (right < left) throw new Error("没有可提取的像素，请扩大选区或修补蒙版。");
    return crop(canvas, { x: left, y: top, w: right - left + 1, h: bottom - top + 1 });
}

const tools = {
    auto: "自动选择", local: "局部抠图", repair: "手动修补", manual: "手动抠图",
    element: "元素提取", shape: "形状抠图", batch: "批量抠图",
};

export function cutoutEditor(panel, preview, changed, save, saveBatch, useBackground) {
    panel.innerHTML = `
        <h2>抠图</h2>
        <div class="cutout-buttons" role="group" aria-label="抠图方式">
            <button type="button" data-cutout-mode="auto">智能抠图</button><button type="button" data-cutout-mode="manual">手动抠图</button>
        </div>
        <div class="cutout-smart">
            ${["auto", "local", "repair"].map(tool => `<button type="button" data-cutout-tool="${tool}">${tools[tool]}</button>`).join("")}
        </div>
        <div class="cutout-controls">
            <label data-cutout-model>本地模型<select aria-label="本地抠图模型"></select></label>
            <div class="cutout-buttons" data-cutout-auto>
                <button type="button" data-cutout-action="detect" data-model-required>识别主体</button>
                <button type="button" data-cutout-action="logo">图标 / 印章</button>
            </div>
            <div data-cutout-brush>
                <div class="cutout-buttons" role="group" aria-label="修补方式"><button type="button" data-cutout-brush-mode="manual">手动涂抹</button><button type="button" data-cutout-brush-mode="smart" data-model-required>智能笔刷</button></div>
                <div class="cutout-buttons" role="group" aria-label="修补笔刷"><button type="button" data-cutout-paint="erase">擦除</button><button type="button" data-cutout-paint="keep">保留</button></div>
                <label class="cutout-range">画笔大小 <output>30</output><input type="range" min="4" max="180" value="30" aria-label="画笔大小"></label>
            </div>
            <div class="cutout-buttons" data-cutout-shapes role="group" aria-label="抠图形状"><button type="button" data-cutout-shape="rect">矩形</button><button type="button" data-cutout-shape="ellipse">椭圆</button></div>
            <button type="button" data-cutout-action="trim" data-cutout-element>从当前蒙版提取</button>
            <div data-cutout-batch>
                <button type="button" data-cutout-action="files">选择图片</button>
                <input type="file" accept="image/*" aria-label="批量抠图图片" multiple hidden>
                <ul aria-label="批量任务"></ul>
                <button type="button" class="primary" data-cutout-action="batch" data-model-required>开始批量抠图</button>
            </div>
            <p class="cutout-hint"></p>
        </div>
        <div class="cutout-controls" data-cutout-draft>
            <div class="cutout-buttons" role="group" aria-label="蒙版编辑">
                <button type="button" data-cutout-action="undo">撤销</button><button type="button" data-cutout-action="redo">重做</button>
                <button type="button" data-cutout-action="reset">重置</button><button type="button" data-cutout-action="invert">反选</button>
                <button type="button" data-cutout-action="overlay" aria-pressed="false">蒙版</button>
            </div>
            <div class="cutout-buttons"><button type="button" data-cutout-action="background">应用到背景</button><button type="button" class="primary" data-cutout-action="save">保存抠图</button></div>
        </div>
        <div class="cutout-more">
            <h3>更多功能</h3>
            ${["element", "batch", "shape"].map(tool => `<button type="button" data-cutout-tool="${tool}">${tools[tool]} <span aria-hidden="true">›</span></button>`).join("")}
        </div>
        <button type="button" data-cutout-action="cancel" hidden>停止等待</button>
        <p class="cutout-status" role="status" aria-live="polite"></p>`;
    const $ = selector => panel.querySelector(selector);
    const status = $(".cutout-status"), hint = $(".cutout-hint"), model = $("select");
    const action = name => $(`[data-cutout-action="${name}"]`);
    const picker = $('input[type="file"]'), batchList = $("ul"), size = $('input[type="range"]');
    const ctx = preview.getContext("2d");
    let source, image, mask, job, stroke, animation, loading, files = [];
    let active = false, locked = false, comparing = false, overlay = false, mode = "auto";
    let brushMode = "manual", paint = "erase", shape = "rect";
    const undo = [], redo = [];
    const ready = () => Boolean(source && image?.src === source.url && image.complete && image.naturalWidth);
    const drawingTool = () =>
        (mode === "manual" || mode === "shape" || mode === "repair" && (brushMode === "manual" || model.value) ||
            (mode === "local" || mode === "element") && model.value);
    const canDraw = () => ready() && !locked && !job && !comparing && drawingTool();

    function refresh() {
        const busy = Boolean(job) || locked;
        const editing = ready() && !busy;
        $('[data-cutout-model]').hidden = !["auto", "local", "repair", "element", "batch"].includes(mode);
        $('[data-cutout-auto]').hidden = mode !== "auto";
        $('[data-cutout-brush]').hidden = mode !== "repair";
        $('[data-cutout-shapes]').hidden = mode !== "shape";
        $('[data-cutout-element]').hidden = mode !== "element";
        $('[data-cutout-batch]').hidden = mode !== "batch";
        $('[data-cutout-draft]').hidden = mode === "batch";
        panel.querySelectorAll("[data-cutout-mode], [data-cutout-tool]").forEach(button => {
            const key = button.dataset.cutoutMode ?? button.dataset.cutoutTool;
            const pressed = button.dataset.cutoutMode === "auto" ? ["auto", "local", "repair"].includes(mode) : key === mode;
            button.setAttribute("aria-pressed", String(pressed));
            button.disabled = busy;
        });
        for (const [key, value] of [["brush-mode", brushMode], ["paint", paint], ["shape", shape]]) {
            panel.querySelectorAll(`[data-cutout-${key}]`).forEach(button => {
                button.setAttribute("aria-pressed", String(button.getAttribute(`data-cutout-${key}`) === value));
                button.disabled = !editing || button.hasAttribute("data-model-required") && !model.value;
            });
        }
        model.disabled = busy || !model.value;
        size.disabled = !editing;
        action("detect").disabled = !editing || !model.value;
        action("files").disabled = busy;
        action("batch").disabled = busy || !model.value || !files.length;
        action("cancel").hidden = !job;
        action("undo").disabled = !editing || !undo.length;
        action("redo").disabled = !editing || !redo.length;
        for (const name of ["save", "background", "trim", "reset", "overlay"]) action(name).disabled = !editing || !mask;
        for (const name of ["invert", "logo"]) action(name).disabled = !editing;
        action("overlay").setAttribute("aria-pressed", String(overlay));
        const instructions = {
            auto: "识别人像、宠物和商品等主体。单色底图标可用图标 / 印章。",
            local: "在图上框选目标，在框内识别主体。",
            repair: brushMode === "smart" ? "沿边缘涂抹，保留主体或擦除背景。" : "在图上涂抹要保留或擦除的区域。",
            manual: "沿目标拖动并松手，闭合轮廓并保留圈内区域。",
            element: "框选单个元素进行识别，或从已有蒙版裁出透明素材。",
            shape: "拖出形状，保留形状内的内容。",
            batch: "逐张处理，成功的透明 PNG 会加入图片版本。",
        };
        const needsModel = mode === "local" || mode === "batch" || mode === "element" || mode === "repair" && brushMode === "smart";
        hint.textContent = !ready() && mode !== "batch" ? "请先导入或选择一张图片。" : comparing && mode !== "batch" ? "关闭对比后可继续在图上操作。" :
            !model.value && needsModel && !loading ? "将抠图模型放入 models/background_removal 后重新打开抠图。" : instructions[mode];
        preview.classList.toggle("cutout-drawing", active && canDraw());
    }

    function render() {
        const hidden = preview.hidden;
        preview.hidden = !active || !ready() || mode === "batch" || (!mask && !drawingTool());
        if (!preview.hidden) {
            const w = image.naturalWidth, h = image.naturalHeight;
            if (preview.width !== w || preview.height !== h) {
                preview.width = w;
                preview.height = h;
            }
            composite(preview, image, mask, overlay && !comparing);
            if (stroke) {
                ctx.save();
                ctx.strokeStyle = "#1ea78a";
                ctx.fillStyle = "#1ea78a55";
                ctx.lineWidth = Math.max(1, stroke.scale * 2);
                ctx.setLineDash([5 * stroke.scale, 3 * stroke.scale]);
                drawStroke(ctx, stroke);
                if (mode !== "repair") ctx.stroke();
                else ctx.fill();
                ctx.restore();
            }
        }
        if (hidden !== preview.hidden) changed();
    }

    function setSource(entry, img) {
        if (source !== entry) {
            if (mode !== "batch") job?.abort();
            source = entry;
            mask = stroke = null;
            overlay = false;
            undo.length = redo.length = 0;
            if (mode !== "batch") status.textContent = "";
        }
        image = img;
        refresh();
        render();
    }

    function setMode(next) {
        mode = next;
        stroke = null;
        status.textContent = "";
        refresh();
        render();
    }

    function blankMask() {
        mask = canvasFor(image.naturalWidth, image.naturalHeight);
        const target = mask.getContext("2d", { willReadFrequently: true });
        target.fillStyle = maskColor;
        target.fillRect(0, 0, mask.width, mask.height);
        return target;
    }

    function editMask(area, edit) {
        const item = { area, before: mask ? mask.getContext("2d").getImageData(area.x, area.y, area.w, area.h) : null };
        const target = mask ? mask.getContext("2d") : blankMask();
        edit(target);
        undo.push(item);
        redo.length = 0;
        let bytes = undo.reduce((sum, entry) => sum + (entry.before?.data.byteLength ?? 0), 0);
        while (undo.length > 1 && (undo.length > 15 || bytes > historyLimit)) bytes -= undo.shift().before?.data.byteLength ?? 0;
        refresh();
        render();
    }

    function step(from, to) {
        const { area, before } = from.pop();
        to.push({ area, before: mask?.getContext("2d").getImageData(area.x, area.y, area.w, area.h) ?? null });
        if (before) (mask ? mask.getContext("2d") : blankMask()).putImageData(before, area.x, area.y);
        else mask = null;
        refresh();
        render();
    }

    function replaceMask(result, area) {
        editMask(full(image), target => {
            target.clearRect(0, 0, mask.width, mask.height);
            target.drawImage(result, area.x, area.y);
        });
    }

    async function run(message, work) {
        if (job || locked) return;
        const controller = job = new AbortController();
        status.textContent = message;
        refresh();
        try {
            await work(controller.signal);
        } catch (error) {
            if (!controller.signal.aborted) status.textContent = error.name === "TimeoutError" ? "等待本地抠图超时，请检查 ComfyUI 队列。" : error.message;
        } finally {
            if (job === controller) {
                job = null;
                refresh();
                render();
            }
        }
    }

    async function selectedMask(area, signal, padded = false) {
        const padding = padded ? Math.max(16, Math.round(Math.max(area.w, area.h) * 0.2)) : 0;
        const context = bounds([{ x: area.x, y: area.y }, { x: area.x + area.w, y: area.y + area.h }], padding, image.naturalWidth, image.naturalHeight);
        const predicted = await detectMask(crop(image, context), model.value, signal);
        signal.throwIfAborted();
        return padded ? crop(predicted, { x: area.x - context.x, y: area.y - context.y, w: area.w, h: area.h }) : predicted;
    }

    function selectArea(area, extract) {
        void run(extract ? "正在提取元素…" : "正在识别主体…", async signal => {
            const result = await selectedMask(area, signal, mode !== "auto");
            if (extract) {
                const entry = source, output = crop(image, area);
                const target = output.getContext("2d");
                target.globalCompositeOperation = "destination-in";
                target.drawImage(result, 0, 0);
                const blob = await png(tightCrop(output));
                signal.throwIfAborted();
                save(blob, entry, tools.element);
            } else {
                replaceMask(result, area);
                status.textContent = "识别完成，可继续修补蒙版。";
            }
        });
    }

    function drawStroke(target, current) {
        const { points, radius } = current;
        const start = points[0], end = points.at(-1);
        target.beginPath();
        if (mode === "repair") {
            // Separate subpaths fill a continuous stroke without darkening overlapping dabs.
            for (let i = 0; i < points.length; i++) {
                const point = points[i], previous = points[Math.max(0, i - 1)];
                const distance = Math.hypot(point.x - previous.x, point.y - previous.y);
                const count = Math.max(1, Math.ceil(distance / Math.max(1, radius / 2)));
                for (let step = 1; step <= count; step++) {
                    const x = previous.x + (point.x - previous.x) * step / count;
                    const y = previous.y + (point.y - previous.y) * step / count;
                    target.moveTo(x + radius, y);
                    target.arc(x, y, radius, 0, Math.PI * 2);
                }
            }
        } else if (mode === "manual") {
            target.moveTo(start.x, start.y);
            for (const { x, y } of points.slice(1)) target.lineTo(x, y);
            target.closePath();
        } else if (mode === "shape" && shape === "ellipse") {
            target.ellipse((start.x + end.x) / 2, (start.y + end.y) / 2, Math.abs(start.x - end.x) / 2, Math.abs(start.y - end.y) / 2, 0, 0, 2 * Math.PI);
        } else {
            target.rect(start.x, start.y, end.x - start.x, end.y - start.y);
        }
    }

    function applyStroke(current) {
        const boxTool = mode === "local" || mode === "element" || mode === "shape";
        if (boxTool) {
            const start = current.points[0], end = current.points.at(-1);
            if (Math.min(Math.abs(end.x - start.x), Math.abs(end.y - start.y)) < 3 * current.scale) return;
        }
        const padding = mode === "repair" ? current.radius + 2 : boxTool ? 0 : 1;
        const area = bounds(boxTool ? [current.points[0], current.points.at(-1)] : current.points, padding, preview.width, preview.height);
        if (area.w < 3 || area.h < 3 || mode === "manual" && current.points.length < 3) return;
        if (mode === "local" || mode === "element") {
            selectArea(area, mode === "element");
            return;
        }
        const cover = canvasFor(area.w, area.h), local = cover.getContext("2d");
        local.translate(-area.x, -area.y);
        local.fillStyle = maskColor;
        drawStroke(local, current);
        local.fill();
        local.resetTransform();
        if (mode !== "repair") {
            replaceMask(cover, area);
            if (mode === "manual") setMode("repair");
            return;
        }
        const keep = paint === "keep";
        const apply = () => editMask(area, target => {
            if (!keep) target.globalCompositeOperation = "destination-out";
            target.drawImage(cover, area.x, area.y);
            target.globalCompositeOperation = "source-over";
        });
        if (brushMode === "manual") apply();
        else void run("正在识别笔刷范围内的边缘…", async signal => {
            const prediction = await selectedMask(area, signal, true);
            local.globalCompositeOperation = keep ? "destination-in" : "destination-out";
            local.drawImage(prediction, 0, 0);
            apply();
            status.textContent = "修补完成。";
        });
    }

    function point(event) {
        const rect = preview.getBoundingClientRect();
        return { x: Math.min(preview.width, Math.max(0, (event.clientX - rect.left) * preview.width / rect.width)),
            y: Math.min(preview.height, Math.max(0, (event.clientY - rect.top) * preview.height / rect.height)) };
    }
    preview.onpointerdown = event => {
        if (!event.isPrimary || event.button !== 0 || event.altKey || !canDraw()) return;
        event.stopPropagation();
        preview.setPointerCapture(event.pointerId);
        const scale = preview.width / preview.getBoundingClientRect().width;
        stroke = { id: event.pointerId, points: [point(event)], radius: Number(size.value) * scale / 2, scale };
        render();
    };
    preview.onpointermove = event => {
        if (stroke?.id !== event.pointerId) return;
        if (mode === "repair" || mode === "manual") stroke.points.push(point(event));
        else stroke.points[1] = point(event);
        if (!animation) animation = requestAnimationFrame(() => { animation = null; render(); });
    };
    preview.onpointerup = event => {
        if (stroke?.id !== event.pointerId) return;
        const current = stroke;
        stroke = null;
        current.points.push(point(event));
        applyStroke(current);
        render();
    };
    preview.onlostpointercapture = () => {
        if (!stroke) return;
        stroke = null;
        render();
    };

    function logoMask() {
        const result = crop(image, full(image)), target = result.getContext("2d");
        const { width: w, height: h } = result, data = target.getImageData(0, 0, w, h);
        const corners = [0, w - 1, (h - 1) * w, w * h - 1].map(offset => data.data.subarray(offset * 4, offset * 4 + 4));
        const distance = (a, b) => Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]), Math.abs(a[2] - b[2]));
        const support = color => corners.filter(other => distance(color, other) < 28).length;
        const background = corners.reduce((best, color) => support(color) > support(best) ? color : best);
        for (let i = 0; i < data.data.length; i += 4) {
            const delta = Math.max(Math.abs(data.data[i] - background[0]), Math.abs(data.data[i + 1] - background[1]), Math.abs(data.data[i + 2] - background[2]));
            data.data[i + 3] = Math.max(0, Math.min(255, (delta - 12) * 7));
        }
        target.putImageData(data, 0, 0);
        replaceMask(result, full(image));
    }

    async function exportMask(name, cropEdges = false) {
        const entry = source;
        await run("正在导出…", async signal => {
            const output = canvasFor(mask.width, mask.height);
            composite(output, image, mask);
            const blob = await png(cropEdges ? tightCrop(output) : output);
            signal.throwIfAborted();
            save(blob, entry, cropEdges ? tools.element : "抠图");
            if (name === "background") useBackground();
        });
    }

    picker.onchange = () => {
        files = Array.from(picker.files);
        picker.value = "";
        batchList.replaceChildren(...files.map(file => {
            const row = document.createElement("li");
            row.textContent = file.name;
            return row;
        }));
        refresh();
    };
    action("batch").onclick = () => void run("批量抠图进行中…", async signal => {
        let success = 0;
        for (const [index, file] of files.entries()) {
            signal.throwIfAborted();
            const row = batchList.children[index];
            row.textContent = `${file.name} · 处理中`;
            try {
                const bitmap = await createImageBitmap(file);
                const raw = canvasFor(bitmap.width, bitmap.height);
                try { raw.getContext("2d").drawImage(bitmap, 0, 0); } finally { bitmap.close(); }
                const result = await detectMask(raw, model.value, signal);
                const target = raw.getContext("2d");
                target.globalCompositeOperation = "destination-in";
                target.drawImage(result, 0, 0);
                const blob = await png(raw);
                signal.throwIfAborted();
                saveBatch(blob, file, success === 0);
                success++;
                row.textContent = `${file.name} · 完成`;
            } catch (error) {
                row.textContent = `${file.name} · ${signal.aborted ? "已停止等待" : error.message}`;
                if (signal.aborted) throw error;
            }
        }
        status.textContent = `完成 ${success} / ${files.length} 张。`;
    });
    action("files").onclick = () => picker.click();
    action("detect").onclick = () => selectArea(full(image), false);
    action("logo").onclick = logoMask;
    action("save").onclick = () => void exportMask("save");
    action("background").onclick = () => void exportMask("background");
    action("trim").onclick = () => void exportMask("element", true);
    action("overlay").onclick = () => { overlay = !overlay; refresh(); render(); };
    action("undo").onclick = () => step(undo, redo);
    action("redo").onclick = () => step(redo, undo);
    action("cancel").onclick = () => {
        job?.abort();
        status.textContent = "已停止等待，已提交的任务由 ComfyUI 队列继续处理。";
    };
    action("reset").onclick = () => {
        editMask(full(image), () => { mask = null; });
        overlay = false;
        refresh();
    };
    action("invert").onclick = () => editMask(full(image), target => {
        const pixels = target.getImageData(0, 0, mask.width, mask.height);
        for (let i = 0; i < pixels.data.length; i += 4) pixels.data[i + 3] = 255 - pixels.data[i + 3];
        target.putImageData(pixels, 0, 0);
    });
    size.oninput = () => { $("output").value = size.value; };
    model.onchange = () => { refresh(); render(); };
    for (const button of panel.querySelectorAll("[data-cutout-mode], [data-cutout-tool]")) {
        button.onclick = () => setMode(button.dataset.cutoutMode ?? button.dataset.cutoutTool);
    }
    for (const button of panel.querySelectorAll("[data-cutout-brush-mode], [data-cutout-paint], [data-cutout-shape]")) {
        button.onclick = () => {
            brushMode = button.dataset.cutoutBrushMode ?? brushMode;
            paint = button.dataset.cutoutPaint ?? paint;
            shape = button.dataset.cutoutShape ?? shape;
            refresh();
            render();
        };
    }

    return {
        setSource,
        async show(on, entry, img) {
            if (active === on) return;
            active = on;
            if (!on) {
                loading?.abort();
                if (job) {
                    job.abort();
                    status.textContent = "";
                }
                stroke = null;
                render();
                preview.width = preview.height = 1;
                return;
            }
            setSource(entry, img);
            const controller = loading = new AbortController();
            try {
                const names = await cutoutModels(controller.signal);
                controller.signal.throwIfAborted();
                const last = model.value;
                model.replaceChildren(...names.map(name => new Option(name, name)));
                if (!names.length) model.append(new Option("未找到模型", ""));
                else if (names.includes(last)) model.value = last;
                else model.value = names.find(name => /rmbg.?2/i.test(name)) ?? names[0];
            } catch (error) {
                if (!controller.signal.aborted) status.textContent = error.message;
            } finally {
                if (loading === controller) {
                    loading = null;
                    refresh();
                    render();
                }
            }
        },
        lock(value) {
            locked = value;
            if (value) {
                if (job) {
                    job.abort();
                    status.textContent = "";
                }
                stroke = null;
            }
            if (active) { refresh(); render(); }
        },
        compareChanged(value) {
            comparing = value;
            if (active) {
                if (value) stroke = null;
                refresh();
                render();
            }
        },
    };
}
