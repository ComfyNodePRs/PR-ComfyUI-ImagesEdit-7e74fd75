import { canvasFor, png } from "./edit-tools.js";
import { brushRenderer } from "./brush-effects.js";
import { cutoutModels, detectMask } from "./cutout-editor.js";

const tools = {
    erase: ["消除笔", "✦", "使用选区、描述或自动识别定位目标。"],
    doodle: ["涂鸦笔", "笔", "在画布上拖动绘制。"],
    shape: ["形状线条", "◇", "拖出线条或形状。"],
    mosaic: ["马赛克", "▦", "涂抹要遮挡的区域。"],
    clone: ["取样笔", "◎", "先取样，再拖动复制同一方向上的像素。"],
    blur: ["虚化笔", "◉", "选择保留清晰的区域，或手动涂抹需要模糊的位置。"],
    note: ["标注笔", "↔", "拖出标注，点选已有标注可修改。"],
    lens: ["放大镜", "⊕", "点击取样，拖动可分别移动镜框和取样点。"],
};
const libraries = {
    doodle: {
        基础: { solid: "普通", dash: "虚线", arrow: "实线箭头", dashArrow: "虚线箭头", scatter: "发散", dashDot: "点虚线", dot: "圆点" },
        图案: { heart: "爱心", flower: "花朵", paw: "三叶" },
        氛围: { star: "星星", bubbles: "气泡", moon: "月亮" },
        魔幻: { glow: "霓虹", spark: "闪光", bolt: "闪电", ribbon: "彩带" },
    },
    mosaic: {
        经典: { pixel: "像素", checker: "棋盘" },
        炫彩: { colorGrid: "彩色方格", pastel: "柔彩方格" },
        图案: { stars: "星形", spots: "圆点" },
        文字: { text: "文字遮挡" },
    },
};
const shapes = { solid: "直线", dash: "虚线", arrow: "箭头", curve: "曲线", solidHeart: "实心心形", heart: "空心心形", disk: "实心圆", ellipse: "空心圆", triangle: "三角形", rect: "矩形" };
const blurStyles = { original: "原图", soft: "经典", motion: "动感", radial: "放射", spin: "旋转", aperture: "大光圈", drop: "水滴", bokehHeart: "爱心", hex: "六边形", bokehStar: "星星" };
const notes = { dimension: "尺寸 · 双箭头", ticks: "尺寸 · 端线", angle: "角度", leader: "指引线", freeNote: "自由标注" };
const lenses = { round: "圆形", square: "方形", wide: "矩形" };
const lineStyles = { solid: "实线", dash: "虚线", dot: "点线", dashDot: "点虚线" };
const colors = { 黑: "#20252b", 白: "#ffffff", 粉: "#ec5891", 红: "#e03143", 橙: "#ff9235", 黄: "#f5cf39", 绿: "#45a963", 蓝: "#387aef", 紫: "#8952d9", 棕: "#956748" };
const templateKey = "ComfyUI-ImagesEdit.brushNotes";
const noteDefaults = { style: "dimension", size: 3, color: "#20252b", opacity: 100, lineStyle: "solid", text: "30cm", textSize: 22, font: "system-ui", textPosition: "center", textColor: "#20252b", textOpacity: 100, textAngle: 0, bold: false, italic: false, underline: false };
const defaults = {
    doodle: { group: "基础", style: "solid", size: 12, color: "#e03143", opacity: 100, erase: false },
    shape: { style: "solid", size: 5, color: "#e03143", opacity: 100, lineStyle: "solid" },
    mosaic: { group: "经典", style: "pixel", size: 45, opacity: 100, amount: 18, text: "已隐藏", erase: false },
    clone: { size: 45, opacity: 100, erase: false },
    blur: { region: "manual", style: "soft", size: 90, amount: 16, opacity: 100, depth: false, erase: false },
    note: noteDefaults,
    lens: { style: "round", size: 3, color: "#20252b", opacity: 100, diameter: 145, zoom: 2, rotation: 0, guide: true },
};
const objectTool = tool => tool === "note" || tool === "lens";
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const button = (value, label, key = "action", pressed = null) => `<button type="button" data-${key}="${value}"${pressed === null ? "" : ` aria-pressed="${pressed}"`}>${label}</button>`;
const pills = (key, title, options, current, style = "") => `<div class="brush-options ${style}" role="group" aria-label="${title}">${Object.entries(options).map(([value, label]) => button(value, label, key, value === String(current))).join("")}</div>`;
const choice = (field, title, options, current) => `<label class="brush-field">${title}<select data-setting="${field}">${Object.entries(options).map(([value, label]) => `<option value="${value}"${value === current ? " selected" : ""}>${label}</option>`).join("")}</select></label>`;
const slider = (field, title, value, min, max, step = 1) => `<label class="brush-range"><span>${title}</span><output>${value}</output><input type="range" data-setting="${field}" min="${min}" max="${max}" step="${step}" value="${value}"></label>`;
const check = (field, title, value) => `<label class="check-option"><input type="checkbox" data-setting="${field}"${value ? " checked" : ""}>${title}</label>`;
const palette = (field, title, value) => `<div class="brush-field"><label class="brush-color-label">${title}<input type="color" data-setting="${field}" value="${value}"></label><div class="brush-swatches" role="group" aria-label="${title}">${Object.entries(colors).map(([label, color]) => `<button type="button" title="${label}" aria-label="${label}" aria-pressed="${color === value}" style="--swatch:${color}" data-swatch="${color}" data-color-field="${field}"></button>`).join("")}</div></div>`;

function readTemplates() {
    try {
        const saved = JSON.parse(localStorage.getItem(templateKey));
        if (Array.isArray(saved)) return saved.filter(item => item && Object.keys(noteDefaults).every(key => typeof item[key] === typeof noteDefaults[key]) && Object.hasOwn(notes, item.style) && /^#[\da-f]{6}$/i.test(item.color) && /^#[\da-f]{6}$/i.test(item.textColor)).slice(0, 12);
    } catch { /* Storage is optional. */ }
    return [];
}

export function brushEditor(panel, preview, changed, save, openErase, batchErase) {
    const ctx = preview.getContext("2d");
    panel.innerHTML = `<div class="brush-heading"><h2>画笔</h2><button type="button" data-action="pan" aria-pressed="false" title="缩放后可拖动画布">移动画布</button></div>
        <div class="brush-tools" role="group" aria-label="画笔工具">${Object.entries(tools).map(([value, [label, symbol]]) => button(value, `<span aria-hidden="true">${symbol}</span>${label}`, "tool", value === "doodle")).join("")}</div>
        <p data-brush-empty class="brush-hint">导入或选择一张图片后开始。</p>
        <fieldset data-brush-controls><div data-brush-settings></div>
            <p class="brush-hint" data-brush-help></p>
            <div data-brush-batch hidden>
                <label class="brush-field">图片编辑模型<select id="brush-erase-model"></select></label>
                <div class="brush-options" role="group" aria-label="批量识别目标">${["文字", "水印", "商标", "人像", "物品"].map(label => button(label, label, "category", false)).join("")}</div>
                <button type="button" data-action="files">添加要处理的图片</button><span data-brush-file-count class="brush-hint"></span>
                <input type="file" data-brush-files accept="image/png,image/jpeg,image/webp" multiple hidden>
                <button type="button" class="primary" data-action="batch">开始批量消除</button>
            </div>
            <footer class="brush-actions">
                ${button("undo", "撤销")}${button("redo", "重做")}${button("reset", "重置")}
                <button type="button" class="primary" data-action="apply">应用到新版本</button>
            </footer>
        </fieldset><p data-brush-status class="brush-hint" role="status"></p>`;
    const $ = selector => panel.querySelector(selector);
    const action = name => $(`[data-action="${name}"]`);
    const fields = $("[data-brush-settings]"), controls = $("[data-brush-controls]");
    const fileInput = $("[data-brush-files]"), batchModel = $("#brush-erase-model");
    const categories = new Set(), settings = structuredClone(defaults);
    let active = false, locked = false, comparing = false, working = false, pan = false, usingDraft = false, placing = false;
    let source, image, render, unit, paintFrame, nextId = 0, selectedId, drag, sample, sampling = false, angleStart, hover;
    let operations = [], undo = [], redo = [], tool = "doodle", noteTab = "text", eraseTab = "single", files = [], selectionJob, live;
    let templates = readTemplates();

    function message(text = "", error = false) {
        const element = $("[data-brush-status]");
        element.textContent = text;
        element.classList.toggle("error", error);
    }

    const ready = () => Boolean(render);
    const hasDraft = () => operations.some(op => !op.erase);
    const currentObject = () => operations.find(op => op.id === selectedId && op.kind === tool);
    const selectable = () => objectTool(tool) ? currentObject() : tool === "blur" ? operations.find(op => op.kind === "blur" && op.region === settings.blur.region && op.region !== "manual") : null;

    function updateControls() {
        const blocked = locked || working || Boolean(selectionJob);
        const batch = tool === "erase" && eraseTab === "batch";
        $("[data-brush-empty]").hidden = Boolean(source) || batch;
        $("[data-brush-batch]").hidden = !batch;
        fields.hidden = !source && tool !== "erase";
        controls.disabled = blocked;
        action("pan").disabled = !ready() || tool === "erase" || blocked;
        action("pan").setAttribute("aria-pressed", String(pan));
        for (const button of panel.querySelectorAll("[data-tool]")) button.setAttribute("aria-pressed", String(button.dataset.tool === tool));
        for (const button of panel.querySelectorAll("[data-category]")) button.setAttribute("aria-pressed", String(categories.has(button.dataset.category)));
        action("batch").disabled = !files.length || !categories.size || !batchModel.value;
        $("[data-brush-file-count]").textContent = files.length ? `已选择 ${files.length} 张` : "";
        if (action("open-erase")) action("open-erase").disabled = !ready() || hasDraft();
        action("undo").disabled = !undo.length || Boolean(drag);
        action("redo").disabled = !redo.length || Boolean(drag);
        action("apply").disabled = !ready() || !hasDraft() || Boolean(drag);
        action("reset").disabled = !ready() && !files.length;
        preview.classList.toggle("brush-drawing", active && ready() && tool !== "erase" && !pan && !comparing && !blocked);
        let help = tools[tool][2];
        if (comparing && ready()) help = "关闭对比后继续绘制。";
        else if (tool === "erase" && eraseTab === "single" && hasDraft()) help = "先应用当前画笔草稿，再从新版本打开消除笔。";
        else if (pan) help = "缩放后拖动画布。";
        else if (settings[tool]?.erase && !(tool === "blur" && settings.blur.region !== "manual")) help = "擦除当前工具画出的内容。";
        else if (tool === "clone" && (sampling || !sample)) help = "在图片上点击取样点。";
        else if (tool === "note" && settings.note.style === "angle") help = angleStart ? "点击确定另一条边。" : "从一条边的末端拖到角的顶点。";
        else if (tool === "blur") help = { auto: "用 ComfyUI 的本地主体识别模型保留主体。", circle: "从中心向外拖出清晰区。", line: "拖动确定清晰带的方向。" }[settings.blur.region] ?? help;
        $("[data-brush-help]").textContent = !source && tool !== "erase" ? "" : help;
    }

    function objectActions() {
        const disabled = currentObject() ? "" : " disabled";
        return `<div class="brush-options">${button("new", "新建")}
            <button type="button" data-action="duplicate"${disabled}>复制</button>
            <button type="button" data-action="front"${disabled}>移到最上</button>
            <button type="button" data-action="delete"${disabled}>删除</button></div>`;
    }

    function renderFields() {
        const s = settings[tool];
        if (tool === "erase") {
            fields.innerHTML = pills("erase-tab", "消除方式", { single: "单张消除", batch: "批量自动消除" }, eraseTab) + (eraseTab === "single"
                ? '<button type="button" class="primary" data-action="open-erase">打开消除笔</button><small>云端处理 · 提交时会发送当前图片</small>'
                : '<small>云端处理 · 提交时会逐张发送选中的图片</small>');
        } else {
            const width = slider("size", { shape: "线条粗细", note: "线条粗细", lens: "边框粗细", blur: s.region === "line" ? "清晰带宽度" : "选区大小" }[tool] ?? "画笔大小", s.size, tool === "lens" ? 0 : 1, { shape: 60, note: 35, lens: 30 }[tool] ?? 220);
            const opacity = slider("opacity", "不透明度", s.opacity, 1, 100);
            const brushMode = pills("paint", "笔刷方式", { false: "画笔", true: "橡皮擦" }, s.erase);
            const color = s.color ? palette("color", tool === "lens" ? "边框颜色" : tool === "note" ? "线条颜色" : "颜色", s.color) : "";
            const textField = (label, max) => `<label class="brush-field">${label}<input type="text" maxlength="${max}" data-setting="text"></label>`;
            if (libraries[tool]) {
                const groups = libraries[tool];
                fields.innerHTML = pills("group", "笔刷分类", Object.fromEntries(Object.keys(groups).map(name => [name, name])), s.group) +
                    pills("style", "笔刷样式", groups[s.group], s.style, "brush-presets") + brushMode + width + (s.erase ? "" : opacity + color +
                        (tool === "mosaic" ? slider("amount", "格子大小", s.amount, 4, 72) : "") + (s.style === "text" ? textField("遮挡文字", 24) : ""));
            } else if (tool === "shape") {
                fields.innerHTML = pills("style", "形状", shapes, s.style, "brush-presets") + choice("lineStyle", "画笔类型", lineStyles, s.lineStyle) + width + opacity + color;
            } else if (tool === "clone") {
                fields.innerHTML = `<div class="brush-options">${button("sample", sample ? "重新取样" : "选取样点", "action", sampling || !sample)}${button("clear-sample", "清除取样")}</div>` + brushMode + width + (s.erase ? "" : opacity);
                action("clear-sample").disabled = !sample;
            } else if (tool === "blur") {
                fields.innerHTML = pills("region", "选区方式", { auto: "自动", circle: "圆形", line: "直线", manual: "手动" }, s.region) +
                    pills("style", "虚化效果", blurStyles, s.style, "brush-presets") +
                    (s.region === "auto" ? button("detect", "识别主体并虚化") : (s.region === "manual" ? brushMode : "") + width) +
                    (s.style === "original" || s.erase && s.region === "manual" ? "" : pills("depth", "效果参数", { false: "经典", true: "景深" }, s.depth) + slider("amount", "虚化强度", s.amount, 1, 70) + opacity);
                if (action("detect")) action("detect").disabled = s.style === "original";
            } else if (tool === "note") {
                fields.innerHTML = pills("style", "标注样式", notes, s.style, "brush-presets") +
                    (templates.length ? `<div class="brush-options">${templates.map((_, i) => button(i, `自定义 ${i + 1}`, "template")).join("")}</div>` : "") +
                    pills("note-tab", "标注参数", { text: "文字", line: "线条" }, noteTab) + (noteTab === "text" ?
                        textField("标注文字", 100) + choice("font", "字体", { "system-ui": "系统默认", "sans-serif": "无衬线", serif: "衬线", monospace: "等宽" }, s.font) +
                        slider("textSize", "文字大小", s.textSize, 8, 140) +
                        (["dimension", "ticks", "freeNote"].includes(s.style) ? choice("textPosition", "文字位置", { center: "线条中间", above: "线条上方", below: "线条下方", start: "起点外侧", end: "终点外侧" }, s.textPosition) : "") +
                        `<div class="brush-options">${check("bold", "加粗", s.bold)}${check("italic", "斜体", s.italic)}${check("underline", "下划线", s.underline)}</div>` +
                        palette("textColor", "文字颜色", s.textColor) + slider("textOpacity", "文字不透明度", s.textOpacity, 1, 100) + slider("textAngle", "文字角度", s.textAngle, -180, 180)
                        : choice("lineStyle", "线型", lineStyles, s.lineStyle) + width + opacity + color) + objectActions() + button("template-save", "保存为自定义模板");
            } else {
                fields.innerHTML = pills("style", "镜框形状", lenses, s.style) + slider("zoom", "放大倍数", s.zoom, 1.2, 6, .1) +
                    slider("diameter", "镜框大小", s.diameter, 28, 420) + width + (s.style === "round" ? "" : slider("rotation", "镜框角度", s.rotation, -180, 180)) + check("guide", "显示指引线", s.guide) + color + objectActions();
            }
            const text = fields.querySelector('input[type="text"]');
            if (text) text.value = s.text;
        }
        updateControls();
    }

    function point(event) {
        const rect = preview.getBoundingClientRect();
        return { x: clamp((event.clientX - rect.left) / rect.width, 0, 1) * image.naturalWidth,
            y: clamp((event.clientY - rect.top) / rect.height, 0, 1) * image.naturalHeight };
    }

    function screenUnit() { return image.naturalWidth / preview.getBoundingClientRect().width; }

    function drawGuides() {
        if (!preview.classList.contains("brush-drawing")) return;
        const selected = drag?.op ?? live ?? currentObject();
        const scale = preview.width / image.naturalWidth, ui = screenUnit();
        if (!Number.isFinite(ui)) return;
        ctx.save();
        ctx.setTransform(scale, 0, 0, preview.height / image.naturalHeight, 0, 0);
        ctx.lineWidth = ui;
        ctx.strokeStyle = "#176b55";
        ctx.fillStyle = "#fff";
        const handle = (p, radius = 4 * ui, fill = true) => {
            ctx.beginPath();
            ctx.arc(p.x, p.y, radius, 0, Math.PI * 2);
            if (fill) ctx.fill();
            ctx.stroke();
        };
        if (tool === "clone" && sample && !settings.clone.erase) {
            const origin = drag?.op.points[0], end = drag?.op.points.at(-1);
            const p = origin ? { x: sample.x + end.x - origin.x, y: sample.y + end.y - origin.y } : sample;
            handle(p, 7 * ui, false);
            ctx.beginPath();
            ctx.moveTo(p.x - 10 * ui, p.y);
            ctx.lineTo(p.x + 10 * ui, p.y);
            ctx.moveTo(p.x, p.y - 10 * ui);
            ctx.lineTo(p.x, p.y + 10 * ui);
            ctx.stroke();
        }
        if (angleStart && !drag && tool === "note") {
            ctx.beginPath();
            ctx.moveTo(angleStart[0].x, angleStart[0].y);
            ctx.lineTo(angleStart[1].x, angleStart[1].y);
            if (hover) ctx.lineTo(hover.x, hover.y);
            ctx.stroke();
            angleStart.forEach(p => handle(p));
        }
        if (selected && objectTool(tool)) {
            const points = selected.style === "freeNote" ? [selected.points[0], selected.points.at(-1)] : selected.points;
            points.forEach(p => handle(p));
        } else if (hover && !drag && settings[tool].erase !== undefined && !(tool === "blur" && settings.blur.region !== "manual")) {
            ctx.strokeStyle = "#fff";
            handle(hover, settings[tool].size * unit / 2, false);
            ctx.strokeStyle = "#20252b";
            ctx.setLineDash([ui * 3, ui * 3]);
            ctx.stroke();
        }
        ctx.restore();
    }

    function draftWith(op) {
        if (operations.some(item => item.id === op.id)) return operations.map(item => item.id === op.id ? op : item);
        if (op.kind === "blur" && op.region !== "manual") return [op, ...operations.filter(item => item.kind !== "blur" || item.region === "manual")];
        return [...operations, op];
    }

    function refresh() {
        const draft = hasDraft();
        const shown = active && ready() && (tool !== "erase" || draft);
        if (preview.hidden === shown || usingDraft !== (shown && draft)) {
            preview.hidden = !shown;
            usingDraft = shown && draft;
            changed();
        }
        if (!shown || paintFrame) return;
        paintFrame = requestAnimationFrame(() => {
            paintFrame = 0;
            if (preview.hidden || !render) return;
            const op = drag && !drag.pendingAngle ? drag.op : live;
            render(op ? draftWith(op) : operations, Boolean(op));
            drawGuides();
        });
    }

    function cancelDraft() {
        if (drag && preview.hasPointerCapture(drag.pointer)) preview.releasePointerCapture(drag.pointer);
        drag = live = angleStart = hover = null;
        placing = false;
        selectionJob?.abort();
        selectionJob = null;
    }

    function setSource(entry, original) {
        if (entry !== source) {
            source = entry;
            cancelDraft();
            operations = [];
            undo = [];
            redo = [];
            render = image = sample = null;
            selectedId = null;
            preview.width = preview.height = 1;
            message();
            renderFields();
        }
        if (active && !render && entry && original?.complete && original.naturalWidth && original.src === entry.url) {
            image = original;
            const { naturalWidth: w, naturalHeight: h } = image;
            const scale = Math.min(1, 1100 / Math.max(w, h));
            unit = Math.max(.25, Math.min(w, h) / 600);
            preview.width = Math.max(1, Math.round(w * scale));
            preview.height = Math.max(1, Math.round(h * scale));
            render = brushRenderer(preview, image, true);
        }
        updateControls();
        refresh();
    }

    function commit(next) {
        undo.push(operations);
        if (undo.length > 30) undo.shift();
        operations = next;
        redo = [];
        live = null;
        updateControls();
        refresh();
    }

    function changeHistory(from, to) {
        if (!from.length) return;
        to.push(operations);
        operations = from.pop();
        drag = live = angleStart = null;
        selectedId = null;
        renderFields();
        refresh();
    }

    function operation(points, extra) {
        const s = settings[tool];
        return { ...s, ...extra, kind: tool, id: ++nextId, points, settings: { ...s },
            color: s.color ?? "#fff", size: s.size * unit, opacity: extra?.erase ? 1 : (s.opacity ?? 100) / 100,
            amount: s.amount * unit, diameter: s.diameter * unit, textSize: s.textSize * unit,
            textOpacity: (s.textOpacity ?? 100) / 100 };
    }

    function hitObject(p) {
        const radius = 12 * screenUnit();
        for (const op of operations.toReversed()) {
            if (op.kind !== tool) continue;
            const [a, b] = op.points;
            if (tool === "lens") {
                const r = op.diameter / 2;
                if (dist(a, b) > radius && dist(p, a) <= radius) return { op, handle: 0 };
                const theta = op.rotation * Math.PI / 180, dx = p.x - b.x, dy = p.y - b.y;
                const x = dx * Math.cos(theta) + dy * Math.sin(theta), y = dy * Math.cos(theta) - dx * Math.sin(theta);
                const ry = op.style === "wide" ? r * .7 : r;
                if (op.style === "round" ? dist(p, b) <= r + radius : Math.abs(x) <= r + radius && Math.abs(y) <= ry + radius) return { op, handle: 1 };
            } else {
                const points = op.points;
                if (op.style !== "freeNote") {
                    const handle = points.findIndex(q => dist(p, q) <= radius);
                    if (handle >= 0) return { op, handle };
                }
                for (let n = 1; n < points.length; n++) {
                    const a = points[n - 1], b = points[n];
                    const dx = b.x - a.x, dy = b.y - a.y;
                    const t = clamp(((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1), 0, 1);
                    if (dist(p, { x: a.x + dx * t, y: a.y + dy * t }) <= radius) return { op, handle: -1 };
                }
            }
        }
        return null;
    }

    preview.onpointerdown = event => {
        if (!event.isPrimary || event.button !== 0 || event.altKey || drag || !preview.classList.contains("brush-drawing")) return;
        const start = point(event), s = settings[tool];
        if (tool === "blur" && (s.region === "auto" || s.style === "original")) return;
        event.stopPropagation();
        event.preventDefault();
        preview.focus({ preventScroll: true });
        message();
        if (tool === "clone" && !s.erase && (sampling || !sample)) {
            sample = start;
            sampling = false;
            renderFields();
            refresh();
            return;
        }
        const hit = !placing && !angleStart && objectTool(tool) && hitObject(start);
        placing = false;
        if (hit) {
            selectedId = hit.op.id;
            settings[tool] = { ...hit.op.settings };
            drag = { pointer: event.pointerId, start, op: hit.op, moving: hit };
            renderFields();
        } else {
            selectedId = null;
            const pendingAngle = tool === "note" && s.style === "angle" && !angleStart;
            const fixed = tool === "shape" || tool === "lens" || tool === "note" && s.style !== "freeNote" || tool === "blur" && s.region !== "manual";
            const points = angleStart ? [...angleStart, start] : fixed ? [start, start] : [start];
            drag = { pointer: event.pointerId, start, op: operation(points, { sample, erase: s.erase && (tool !== "blur" || s.region === "manual") }), pendingAngle, fixed };
        }
        preview.setPointerCapture(event.pointerId);
        updateControls();
        refresh();
    };

    function extend(p) {
        const { op, start, moving, fixed } = drag;
        if (moving) {
            const dx = p.x - start.x, dy = p.y - start.y;
            drag.op = { ...op, points: moving.op.points.map((q, i) => moving.handle >= 0 && i !== moving.handle ? q :
                { x: clamp(q.x + dx, 0, image.naturalWidth), y: clamp(q.y + dy, 0, image.naturalHeight) }) };
        } else if (fixed) op.points[angleStart ? 2 : 1] = p;
        else if (dist(op.points.at(-1), p) >= Math.max(.35, screenUnit() * .4)) op.points.push(p);
    }

    preview.onpointermove = event => {
        if (!preview.classList.contains("brush-drawing")) return;
        hover = point(event);
        if (drag?.pointer === event.pointerId) {
            for (const sampleEvent of event.getCoalescedEvents?.() ?? []) extend(point(sampleEvent));
            extend(hover);
        }
        refresh();
    };
    preview.onpointerleave = () => { hover = null; refresh(); };
    preview.onpointerup = event => {
        if (drag?.pointer !== event.pointerId) return;
        const end = point(event);
        extend(end);
        const { op, start, moving, pendingAngle } = drag;
        drag = null;
        const moved = dist(start, end) >= screenUnit() * 2;
        if (pendingAngle) {
            if (moved) angleStart = op.points;
        } else if (!moving || moved) {
            if (tool === "lens" && !moving && !moved) {
                const r = op.diameter / 2, w = image.naturalWidth, h = image.naturalHeight;
                op.points[1] = { x: clamp(start.x + (start.x < w / 2 ? 1 : -1) * r * 1.7, r, w - r),
                    y: clamp(start.y + (start.y < h / 2 ? 1 : -1) * r * 1.25, r, h - r) };
            }
            if (op.erase ? operations.some(item => item.kind === tool && !item.erase) :
                !(tool === "shape" || tool === "note" && op.style !== "freeNote") || moved || Boolean(angleStart)) {
                angleStart = null;
                if (objectTool(tool)) selectedId = op.id;
                commit(draftWith(op));
            }
        }
        if (objectTool(tool)) renderFields();
        else updateControls();
        refresh();
    };
    preview.onlostpointercapture = () => {
        if (!drag) return;
        drag = null;
        updateControls();
        refresh();
    };

    function updateObject(field, value, commitChange) {
        const selected = selectable();
        if (!selected) return;
        if (selected.settings[field] === value) { live = null; return; }
        const next = { ...selected, settings: { ...selected.settings, [field]: value } };
        if (["size", "amount", "diameter", "textSize"].includes(field)) next[field] = value * unit;
        else if (field === "opacity" || field === "textOpacity") next[field] = value / 100;
        else next[field] = value;
        if (commitChange) commit(draftWith(next));
        else live = next;
    }

    function setStyle(style) {
        const s = settings[tool];
        if (s.style === style) return;
        if (tool === "note") {
            const selected = currentObject();
            if (selected && [style, selected.style].some(value => value === "angle" || value === "freeNote")) selectedId = null;
            if (style === "angle") s.text = "";
            if (style !== "angle" && !s.text) s.text = style === "leader" || style === "freeNote" ? "标注" : "30cm";
            angleStart = null;
        }
        s.style = style;
        if (tool === "blur" && style === "original" && operations.some(op => op.kind === "blur")) {
            commit(operations.filter(op => op.kind !== "blur"));
            return;
        }
        updateObject("style", style, true);
    }

    async function detect() {
        if (!ready() || selectionJob) return;
        const job = selectionJob = new AbortController(), original = image;
        updateControls();
        message("正在读取本地主体识别模型…");
        try {
            const models = await cutoutModels(job.signal);
            if (!models.length) throw new Error("没有安装本地主体识别模型，可改用圆形、直线或手动选区。");
            const scale = Math.min(1, 1024 / Math.max(original.naturalWidth, original.naturalHeight));
            const input = canvasFor(Math.max(1, Math.round(original.naturalWidth * scale)), Math.max(1, Math.round(original.naturalHeight * scale)));
            input.getContext("2d").drawImage(original, 0, 0, input.width, input.height);
            message(`正在用 ${models[0]} 识别主体…`);
            const mask = await detectMask(input, models[0], job.signal);
            if (selectionJob !== job) return;
            const p = { x: original.naturalWidth / 2, y: original.naturalHeight / 2 };
            commit(draftWith(operation([p], { mask, erase: false })));
            message();
        } catch (error) {
            if (selectionJob === job) message(error.message, true);
        } finally {
            if (selectionJob === job) selectionJob = null;
            updateControls();
            refresh();
        }
    }

    async function apply() {
        const entry = source;
        working = true;
        updateControls();
        message("正在生成原尺寸图片…");
        try {
            const output = canvasFor(image.naturalWidth, image.naturalHeight);
            brushRenderer(output, image)(operations);
            const blob = await png(output);
            if (active && entry === source) {
                const names = [...new Set(operations.filter(op => !op.erase).map(op => tools[op.kind][0]))];
                save(blob, entry, names.length === 1 ? names[0] : "画笔");
                message("已应用到新版本。");
            }
        } catch (error) {
            if (entry === source) message(error.message, true);
        } finally {
            working = false;
            updateControls();
            refresh();
        }
    }

    fileInput.onchange = () => {
        files = Array.from(fileInput.files).filter(file => /^image\/(png|jpeg|webp)$/.test(file.type) && file.size <= 20 * 1024 * 1024);
        message(files.length !== fileInput.files.length ? "已跳过格式不支持或大于 20 MB 的图片。" : "", files.length !== fileInput.files.length);
        fileInput.value = "";
        updateControls();
    };
    batchModel.onchange = updateControls;
    fields.oninput = event => {
        const input = event.target, field = input.dataset.setting;
        if (!field) return;
        const value = input.type === "range" ? input.valueAsNumber : input.type === "checkbox" ? input.checked : input.value;
        settings[tool][field] = value;
        if (input.type === "range") input.previousElementSibling.value = value;
        updateObject(field, value, false);
        refresh();
    };
    fields.onchange = event => {
        const field = event.target.dataset.setting;
        if (!field) return;
        updateObject(field, settings[tool][field], true);
        if (event.target.type === "color") {
            for (const button of fields.querySelectorAll(`[data-color-field="${field}"]`)) button.setAttribute("aria-pressed", String(button.dataset.swatch === settings[tool][field]));
        }
        refresh();
    };

    panel.onclick = async event => {
        const target = event.target.closest("button");
        if (!target || target.disabled || locked || working || selectionJob || drag) return;
        const { tool: next, action: command, group, style, paint, swatch, colorField, region, depth, noteTab: tab, eraseTab: erase, template, category } = target.dataset;
        message();
        if (next) {
            if (next === tool) return;
            tool = next;
            selectedId = angleStart = hover = live = null;
            pan = placing = false;
        } else if (group) {
            const s = settings[tool];
            s.group = group;
            if (!Object.hasOwn(libraries[tool][group], s.style)) s.style = Object.keys(libraries[tool][group])[0];
        } else if (style) setStyle(style);
        else if (paint !== undefined) settings[tool].erase = paint === "true";
        else if (region) {
            const s = settings.blur;
            s.region = region;
            const op = selectable();
            if (op) settings.blur = { ...op.settings };
        } else if (depth !== undefined) {
            settings.blur.depth = depth === "true";
            updateObject("depth", settings.blur.depth, true);
        } else if (tab) noteTab = tab;
        else if (erase) eraseTab = erase;
        else if (swatch) {
            settings[tool][colorField] = swatch;
            updateObject(colorField, swatch, true);
        } else if (template !== undefined) {
            selectedId = angleStart = null;
            settings.note = { ...templates[Number(template)] };
        } else if (category) {
            if (categories.has(category)) categories.delete(category);
            else categories.add(category);
            updateControls();
            return;
        } else if (command === "apply") return apply();
        else if (command === "detect") return detect();
        else if (command === "open-erase") return openErase(message);
        else if (command === "files") return fileInput.click();
        else if (command === "pan") pan = !pan;
        else if (command === "sample") { sampling = true; settings.clone.erase = false; }
        else if (command === "clear-sample") { sample = null; sampling = false; }
        else if (command === "undo") return changeHistory(undo, redo);
        else if (command === "redo") return changeHistory(redo, undo);
        else if (command === "new") { selectedId = angleStart = null; placing = true; }
        else if (command === "delete" || command === "duplicate" || command === "front") {
            const op = currentObject();
            if (!op) return;
            if (command === "delete") {
                selectedId = null;
                commit(operations.filter(item => item !== op));
            } else if (command === "front") commit([...operations.filter(item => item !== op), op]);
            else {
                const id = ++nextId;
                selectedId = id;
                const points = op.points.map(p => ({ x: Math.min(image.naturalWidth, p.x + 12 * unit), y: Math.min(image.naturalHeight, p.y + 12 * unit) }));
                commit([...operations, { ...op, points, id }]);
            }
        } else if (command === "reset") {
            if (tool === "erase") { files = []; categories.clear(); }
            else {
                if (operations.some(op => op.kind === tool)) commit(operations.filter(op => op.kind !== tool));
                settings[tool] = { ...defaults[tool] };
                if (tool === "clone") { sample = null; sampling = false; }
                selectedId = angleStart = null;
            }
        } else if (command === "template-save") {
            templates = [{ ...settings.note }, ...templates].slice(0, 12);
            try {
                localStorage.setItem(templateKey, JSON.stringify(templates));
                message("已保存标注模板。");
            } catch { message("当前浏览器无法持久保存模板，本次仍可使用。", true); }
        } else if (command === "batch") {
            working = true;
            updateControls();
            try {
                const result = await batchErase(files, [...categories], batchModel.value, message);
                files = result.remaining;
                message(result.text, Boolean(files.length));
            } catch (error) { message(error.message, true); }
            finally { working = false; updateControls(); }
            return;
        } else return;
        renderFields();
        refresh();
    };

    preview.onkeydown = event => {
        if (locked || working || selectionJob || drag) return;
        if ((event.ctrlKey || event.metaKey) && ["z", "y"].includes(event.key.toLowerCase())) {
            const reverse = event.shiftKey || event.key.toLowerCase() === "y";
            changeHistory(reverse ? redo : undo, reverse ? undo : redo);
        } else if (event.key === "Delete" && currentObject()) action("delete").click();
        else return;
        event.preventDefault();
    };

    renderFields();
    return {
        setSource,
        hasDraft,
        show(value, entry, original) {
            if (active === value) return;
            active = value;
            if (!active) {
                cancelDraft();
                cancelAnimationFrame(paintFrame);
                paintFrame = 0;
                image = render = null;
                preview.width = preview.height = 1;
                pan = false;
            }
            setSource(entry, original);
        },
        lock(value) {
            if (locked !== value) {
                locked = value;
                if (locked && drag) cancelDraft();
                updateControls();
                refresh();
            } else if (tool === "erase") updateControls();
        },
        compareChanged(value) {
            if (comparing === value) return;
            comparing = value;
            updateControls();
            refresh();
        },
    };
}
