import { canvasFor, png } from "./edit-tools.js";

const groups = [
    ["简约边框", "frame", [
        ["柔白圆角", "mat", "#fffdf9"], ["极细黑线", "line", "#22242b"],
        ["香槟双线", "double", "#e4bd79"], ["珍珠描边", "dots", "#fff8e5"],
        ["素色米白", "mat", "#e9e0d2"], ["墨色窄边", "mat", "#292a32"],
        ["灰蓝细框", "line", "#92acc8"], ["浅粉圆角", "mat", "#efd4dc"],
    ]],
    ["通用边框", "template", [
        ["柔雾圆形", "circle", "#f9f8f5", 1], ["柔雾爱心", "heart", "#f9f4f0", 1],
        ["奶油相纸", "paper", "#e9dfd0", 1], ["拍立得", "instant", "#faf9f4", 4 / 5],
        ["复古胶片", "film", "#302c28", 4 / 5], ["拱形相框", "arch", "#cdbbaa", 4 / 5],
        ["六格相片", "grid", "#e3d5c4", 1], ["圆角相册", "rounded", "#252a34", 4 / 5],
    ]],
    ["节日边框", "frame", [
        ["南瓜派对", "spark", "#f6a93f", "#392a42"], ["冬夜雪花", "snow", "#eff5ff", "#25395d"],
        ["生日彩纸", "confetti", "#fff0c1", "#ad739b"], ["金色烟花", "spark", "#ffe1a1", "#4d4357"],
        ["圣诞花环", "dots", "#e3aa75", "#1e5748"], ["甜蜜约会", "petals", "#ffd4e1", "#b85074"],
    ]],
    ["中国风边框", "frame", [
        ["朱砂回纹", "corners", "#b9443d", "#f4e4ce"], ["墨竹", "corners", "#608578", "#eef0e7"],
        ["青花瓷", "double", "#527faf", "#f3eee6"], ["梅枝暖雪", "petals", "#d59398", "#4d414e"],
        ["鎏金绢画", "corners", "#d0a565", "#6c3a39"], ["水墨宣纸", "line", "#4e4d52", "#e9e6dd"],
        ["琥珀印章", "corners", "#a1462b", "#edd7ab"],
    ]],
    ["简单边框", "frame", [
        ["明黄角贴", "corners", "#f7c73c"], ["珊瑚细边", "line", "#fe9b8c"],
        ["手账彩点", "confetti", "#fff6d8"], ["雾蓝圆角", "mat", "#b5cbdc"],
        ["浅绿花角", "petals", "#d4e6bb"], ["旧画报", "double", "#74584b", "#e9dac7"],
    ]],
    ["海报边框", "template", [
        ["星光画报", "lights", "#1c2843", 1], ["杂志封面", "poster", "#f7edda", 4 / 5],
        ["撞色相册", "instant", "#e8bac5", 4 / 5], ["午夜剧场", "arch", "#1c2441", 4 / 5],
        ["胶片海报", "film", "#202a36", 2 / 3], ["旅行相册", "grid", "#dcdfe3", 4 / 5],
        ["天空留白", "poster", "#dce9f4", 4 / 5],
    ]],
].map(([label, type, entries], group) => ({ label, presets: entries.map(([name, style, color, trim], index) => ({
    name, style, color, type, id: `${group}-${index}`, ...(type === "frame" ? { mat: trim } : { ratio: trim }),
})) }));
const presets = new Map(groups.flatMap(group => group.presets.map(preset => [preset.id, preset])));
const recentKey = "ComfyUI-ImagesEdit.recentBorders";
const defaults = { scale: 50, opacity: 100, rotation: 0, flipX: false, flipY: false, behind: false, locked: false };
const externalPresets = new Map();
let externalGroups = [];
let externalLoaded = false;
const getPreset = id => presets.get(id) ?? externalPresets.get(id);
const hasPreset = id => presets.has(id) || externalPresets.has(id);

function externalAssetUrl(preset, file) {
    const asset = preset.asset;
    return new URL(`./border-assets/meitu/${asset.category}/${asset.id}/${file}`, import.meta.url).href;
}

function getAssetImage(cache, preset, file, refresh) {
    const key = `${preset.id}/${file}`;
    let record = cache.get(key);
    if (!record) {
        const image = new Image();
        record = { image, loaded: false };
        image.onload = () => { record.loaded = true; refresh(); };
        image.onerror = () => { record.failed = true; refresh(); };
        image.src = externalAssetUrl(preset, file);
        cache.set(key, record);
    }
    return record.loaded ? record.image : null;
}

function aperture(ctx, shape, x, y, w, h) {
    if (shape === "circle") {
        ctx.ellipse(x + w / 2, y + h / 2, w / 2, h / 2, 0, 0, 2 * Math.PI);
    } else if (shape === "heart") {
        ctx.moveTo(x + .5 * w, y + .96 * h);
        ctx.bezierCurveTo(x + .36 * w, y + .81 * h, x, y + .57 * h, x, y + .31 * h);
        ctx.bezierCurveTo(x, y + .03 * h, x + .34 * w, y - .05 * h, x + .5 * w, y + .22 * h);
        ctx.bezierCurveTo(x + .66 * w, y - .05 * h, x + w, y + .03 * h, x + w, y + .31 * h);
        ctx.bezierCurveTo(x + w, y + .57 * h, x + .64 * w, y + .81 * h, x + .5 * w, y + .96 * h);
    } else if (shape === "arch") {
        const r = Math.min(w / 2, h / 2);
        ctx.roundRect(x, y, w, h, [r, r, 0, 0]);
    } else if (shape === "rounded") {
        ctx.roundRect(x, y, w, h, Math.min(w, h) * .12);
    } else {
        ctx.rect(x, y, w, h);
    }
}

function drawPhoto(ctx, image, x, y, w, h, draft) {
    const angle = draft.rotation * Math.PI / 180;
    const c = Math.abs(Math.cos(angle)), s = Math.abs(Math.sin(angle));
    const iw = image.naturalWidth || image.width, ih = image.naturalHeight || image.height;
    const cover = Math.max((w * c + h * s) / iw, (w * s + h * c) / ih);
    ctx.save();
    ctx.translate(x + w / 2, y + h / 2);
    ctx.rotate(angle);
    ctx.scale(draft.flipX ? -1 : 1, draft.flipY ? -1 : 1);
    ctx.drawImage(image, -iw * cover / 2, -ih * cover / 2, iw * cover, ih * cover);
    ctx.restore();
}

function strokeRect(ctx, w, h, inset, radius = 0) {
    ctx.beginPath();
    ctx.roundRect(inset, inset, w - 2 * inset, h - 2 * inset, radius);
    ctx.stroke();
}

function drawEdge(ctx, w, h, preset, draft) {
    const unit = Math.min(w, h) / 100;
    const scale = draft.scale / 50;
    const { style, color, mat } = preset;
    const line = (2 + scale * 2.5) * unit;
    const inset = (4 + scale * 3) * unit;
    const radius = style === "mat" ? 2.7 * unit : 1.4 * unit;
    ctx.save();
    ctx.globalAlpha = draft.opacity / 100;
    if (draft.flipX) {
        ctx.translate(w, 0);
        ctx.scale(-1, 1);
    }
    if (mat || style === "mat") {
        const lip = style === "mat" ? (.5 + scale * 2.4) * unit : inset * .7;
        ctx.fillStyle = mat || color;
        ctx.beginPath();
        ctx.rect(0, 0, w, h);
        ctx.roundRect(lip, lip, w - lip * 2, h - lip * 2, radius);
        ctx.fill("evenodd");
    }
    ctx.strokeStyle = ctx.fillStyle = color;
    ctx.lineWidth = (style === "line" ? .26 : .48) * line;
    if (["line", "double", "corners", "spark", "snow"].includes(style)) strokeRect(ctx, w, h, inset, radius);
    if (style === "double") strokeRect(ctx, w, h, inset + line, radius);
    if (style === "dots") {
        ctx.lineCap = "round";
        ctx.setLineDash([.08 * unit, line * 1.6]);
        strokeRect(ctx, w, h, inset, radius);
        ctx.setLineDash([]);
    }
    if (!["mat", "line", "double", "dots"].includes(style)) {
        const span = (4.5 + scale * 4) * unit;
        [[inset, inset, 1, 1], [w - inset, inset, -1, 1], [w - inset, h - inset, -1, -1], [inset, h - inset, 1, -1]]
            .forEach(([x, y, sx, sy], corner) => {
                ctx.save();
                ctx.translate(x, y);
                ctx.scale(sx, sy);
                if (style === "corners") {
                    ctx.beginPath();
                    ctx.moveTo(0, span); ctx.lineTo(0, 0); ctx.lineTo(span, 0);
                    ctx.moveTo(span * .19, span * .72); ctx.lineTo(span * .19, span * .19); ctx.lineTo(span * .72, span * .19);
                    ctx.stroke();
                } else if (style === "petals") {
                    for (let i = 0; i < 5; i++) {
                        ctx.rotate(Math.PI * 2 / 5);
                        ctx.beginPath(); ctx.ellipse(span * .22, 0, span * .22, span * .11, 0, 0, 2 * Math.PI); ctx.fill();
                    }
                } else if (style === "confetti") {
                    for (let i = 0; i < (corner === 0 ? 7 : 4); i++) {
                        ctx.fillStyle = [color, "#f49e9d", "#90c6c3", "#d3a6e2"][i % 4];
                        ctx.fillRect((i % 4) * span * .36, Math.floor(i / 3) * span * .32, span * .16, span * .16);
                    }
                } else {
                    const rays = style === "snow" ? 6 : 4;
                    const reach = span * (corner % 2 ? .46 : .65);
                    for (let i = 0; i < rays; i++) {
                        ctx.rotate(Math.PI * 2 / rays);
                        ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(reach, 0);
                        if (rays === 6) {
                            ctx.moveTo(reach * .55, -reach * .2); ctx.lineTo(reach * .78, 0); ctx.lineTo(reach * .55, reach * .2);
                        }
                        ctx.stroke();
                    }
                }
                ctx.restore();
            });
    }
    ctx.restore();
}

function drawTemplate(ctx, image, w, h, preset, draft) {
    const { style, color } = preset;
    const unit = Math.min(w, h) / 100;
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, w, h);
    function windowAt(x, y, width, height, tilt = 0) {
        ctx.save();
        ctx.translate(x + width / 2, y + height / 2);
        ctx.rotate(tilt * Math.PI / 180);
        ctx.beginPath();
        aperture(ctx, style, -width / 2, -height / 2, width, height);
        ctx.clip();
        drawPhoto(ctx, image, -width / 2, -height / 2, width, height, draft);
        ctx.restore();
    }
    if (style === "grid") {
        for (let i = 0; i < 6; i++) windowAt(w * (.065 + i % 3 * .3), h * (.095 + Math.floor(i / 3) * .44), w * .27, h * .37, [-4, 3, -3, 0, 0, 2][i]);
        return;
    }
    if (style === "circle" || style === "heart") {
        const photo = canvasFor(w, h), layer = photo.getContext("2d");
        drawPhoto(layer, image, 0, 0, w, h, draft);
        layer.globalCompositeOperation = "destination-in";
        layer.filter = `blur(${unit * 2.1}px)`;
        layer.beginPath();
        aperture(layer, style, w * .08, h * .08, w * .84, h * .84);
        layer.fill();
        ctx.drawImage(photo, 0, 0);
        return;
    }
    const margin = (style === "film" ? 12 : style === "lights" ? 3 : 8) * unit;
    const footer = (style === "instant" ? 22 : style === "poster" ? 19 : 0) * unit;
    windowAt(margin, margin, w - margin * 2, h - margin * 2 - footer);
    if (style === "film") {
        ctx.fillStyle = "#f0e7d8";
        for (let y = margin; y < h - margin; y += 7 * unit) {
            ctx.fillRect(3 * unit, y, 4 * unit, 3 * unit);
            ctx.fillRect(w - 7 * unit, y, 4 * unit, 3 * unit);
        }
    } else if (style === "lights") {
        drawEdge(ctx, w, h, { style: "dots", color: "#fff7da" }, defaults);
        drawEdge(ctx, w, h, { style: "corners", color: "#fff7da" }, defaults);
    } else if (style === "poster") {
        ctx.fillStyle = "#303747";
        ctx.font = `600 ${5.4 * unit}px Georgia, serif`;
        ctx.fillText("PHOTO JOURNAL", margin, h - 15 * unit);
        ctx.fillRect(margin, h - 11 * unit, w - 2 * margin, .45 * unit);
    } else if (style === "paper") {
        ctx.fillStyle = "#74665512";
        for (let y = 0; y < h; y += Math.max(2, unit * 1.35)) ctx.fillRect(0, y, w, Math.max(1, unit * .1));
    }
}

function frameMargin(width, height, draft) {
    return Math.max(18, Math.round(Math.min(width, height) * (.025 + draft.scale / 100 * .09)));
}

function borderSize(image, preset, draft = defaults) {
    const width = image.naturalWidth || image.width, height = image.naturalHeight || image.height;
    if (preset.type === "external") {
        const asset = preset.asset;
        if (asset.kind === "frame") {
            const margin = frameMargin(width, height, draft);
            return [width + margin * 2, height + margin * 2];
        }
        const [assetWidth, assetHeight] = asset.dimensions ?? [width, height];
        const long = Math.max(width, height);
        return [Math.max(1, Math.round(long * assetWidth / Math.max(assetWidth, assetHeight))), Math.max(1, Math.round(long * assetHeight / Math.max(assetWidth, assetHeight)))];
    }
    if (!preset.ratio) return [width, height];
    const long = Math.max(width, height);
    return [Math.max(1, Math.round(long * Math.min(1, preset.ratio))), Math.max(1, Math.round(long * Math.min(1, 1 / preset.ratio)))];
}

function renderExternalFrame(ctx, image, w, h, preset, draft, assets, refresh) {
    const patches = preset.asset.patches ?? [];
    const byPosition = new Map(patches.map(patch => [patch.position, patch]));
    const top = byPosition.get("leftTop"), rightTop = byPosition.get("rightTop");
    const bottom = byPosition.get("leftBottom"), rightBottom = byPosition.get("rightBottom");
    if (!top || !rightTop || !bottom || !rightBottom) return false;
    const marginX = frameMargin(w, h, draft);
    const marginY = frameMargin(h, w, draft);
    const sourceWidth = Math.max(1, w - marginX * 2), sourceHeight = Math.max(1, h - marginY * 2);
    const left = getAssetImage(assets, preset, top.file, refresh);
    const right = getAssetImage(assets, preset, rightTop.file, refresh);
    const leftBottom = getAssetImage(assets, preset, bottom.file, refresh);
    const rightBottomImage = getAssetImage(assets, preset, rightBottom.file, refresh);
    const topEdge = getAssetImage(assets, preset, byPosition.get("top")?.file, refresh);
    const bottomEdge = getAssetImage(assets, preset, byPosition.get("bottom")?.file, refresh);
    const leftEdge = getAssetImage(assets, preset, byPosition.get("left")?.file, refresh);
    const rightEdge = getAssetImage(assets, preset, byPosition.get("right")?.file, refresh);
    if (![left, right, leftBottom, rightBottomImage, topEdge, bottomEdge, leftEdge, rightEdge].every(Boolean)) return false;
    ctx.save();
    if (draft.behind) drawPhoto(ctx, image, marginX, marginY, sourceWidth, sourceHeight, draft);
    const alpha = ctx.globalAlpha;
    ctx.globalAlpha = draft.opacity / 100;
    ctx.drawImage(left, 0, 0, marginX, marginY);
    ctx.drawImage(right, w - marginX, 0, marginX, marginY);
    ctx.drawImage(leftBottom, 0, h - marginY, marginX, marginY);
    ctx.drawImage(rightBottomImage, w - marginX, h - marginY, marginX, marginY);
    ctx.drawImage(topEdge, marginX, 0, w - marginX * 2, marginY);
    ctx.drawImage(bottomEdge, marginX, h - marginY, w - marginX * 2, marginY);
    ctx.drawImage(leftEdge, 0, marginY, marginX, h - marginY * 2);
    ctx.drawImage(rightEdge, w - marginX, marginY, marginX, h - marginY * 2);
    ctx.globalAlpha = alpha;
    ctx.restore();
    if (!draft.behind) drawPhoto(ctx, image, marginX, marginY, sourceWidth, sourceHeight, draft);
    return true;
}

function renderExternalTemplate(ctx, image, w, h, preset, draft, assets, refresh) {
    const asset = preset.asset;
    const baseFile = asset.imageFile;
    if (!baseFile) return false;
    const material = getAssetImage(assets, preset, baseFile, refresh);
    if (!material) return false;
    ctx.save();
    if (asset.kind === "color") {
        ctx.drawImage(material, 0, 0, w, h);
        drawPhoto(ctx, image, w * .12, h * .12, w * .76, h * .76, draft);
    } else {
        const rect = asset.photoRect ?? [0, 0, asset.dimensions[0], asset.dimensions[1]];
        const sx = w / asset.dimensions[0], sy = h / asset.dimensions[1];
        drawPhoto(ctx, image, rect[0] * sx, rect[1] * sy, rect[2] * sx, rect[3] * sy, draft);
        ctx.drawImage(material, 0, 0, w, h);
    }
    ctx.restore();
    return true;
}

function renderBorder(canvas, image, draft, limit = Infinity, assets, refresh = () => {}) {
    const preset = getPreset(draft.id);
    const [width, height] = borderSize(image, preset, draft);
    const fit = Math.min(1, limit / Math.max(width, height));
    const w = Math.max(1, Math.round(width * fit)), h = Math.max(1, Math.round(height * fit));
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;
    const ctx = canvas.getContext("2d");
    ctx.clearRect(0, 0, w, h);
    ctx.imageSmoothingQuality = "high";
    if (preset.type === "external") {
        return preset.asset.kind === "frame"
            ? renderExternalFrame(ctx, image, w, h, preset, draft, assets, refresh)
            : renderExternalTemplate(ctx, image, w, h, preset, draft, assets, refresh);
    }
    if (preset.type === "template") {
        drawTemplate(ctx, image, w, h, preset, draft);
    } else {
        if (draft.behind) drawEdge(ctx, w, h, preset, draft);
        ctx.drawImage(image, 0, 0, w, h);
        if (!draft.behind) drawEdge(ctx, w, h, preset, draft);
    }
}

function samplePhoto() {
    const sample = canvasFor(112, 124), ctx = sample.getContext("2d");
    const sky = ctx.createLinearGradient(0, 0, 0, 124);
    sky.addColorStop(0, "#7a9bb4");
    sky.addColorStop(1, "#e8b398");
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, 112, 124);
    ctx.fillStyle = "#ffdda7";
    ctx.beginPath(); ctx.arc(79, 45, 15, 0, 2 * Math.PI); ctx.fill();
    for (const [color, left, peak, right] of [["#746e86", 75, 49, 106], ["#495867", 105, 63, 84], ["#354958", 98, 79, 98]]) {
        ctx.fillStyle = color;
        ctx.beginPath(); ctx.moveTo(0, left); ctx.lineTo(45, peak); ctx.lineTo(112, right); ctx.lineTo(112, 124); ctx.lineTo(0, 124); ctx.fill();
    }
    return sample;
}

export function borderEditor(panel, canvas, image, onPreview, onApply) {
    const slider = (key, label, min, max) => `
        <div class="border-slider">
            <label for="border-${key}">${label}</label>
            <input id="border-${key}" data-value="${key}" type="range" min="${min}" max="${max}">
            <input type="number" min="${min}" max="${max}" aria-label="${label}数值">
        </div>`;
    panel.innerHTML = `
        <h2>边框</h2>
        <div class="border-tabs"><button type="button" data-tab="recommended">推荐素材</button><button type="button" data-tab="recent">最近使用</button></div>
        <div class="border-gallery" data-gallery></div>
        <p class="border-hint" data-hint role="status"></p>
        <div class="border-settings" data-settings hidden>
            <div class="border-group"><strong data-title></strong><span data-size></span></div>
            <div class="border-settings" data-frame>
                ${slider("scale", "缩放比例", 1, 100)}
                ${slider("opacity", "不透明度", 0, 100)}
                <div class="border-actions">
                    <button type="button" data-action="locked" aria-pressed="false">锁定</button>
                    <button type="button" data-action="behind" aria-pressed="false" title="切换边框与底图的上下顺序">移到底图下</button>
                    <button type="button" data-action="flipX" aria-pressed="false">水平翻转</button>
                </div>
            </div>
            <div class="border-settings" data-template hidden>
                ${slider("rotation", "旋转角度", -180, 180)}
                <div class="border-actions">
                    <button type="button" data-action="flipX" aria-pressed="false">水平翻转</button>
                    <button type="button" data-action="flipY" aria-pressed="false">垂直翻转</button>
                    <button type="button" data-step="-90">左转 90°</button>
                    <button type="button" data-step="90">右转 90°</button>
                </div>
            </div>
        </div>
        <div class="border-footer">
            <div class="border-actions"><button type="button" data-undo>撤销</button><button type="button" data-redo>重做</button><button type="button" data-remove>移除边框</button></div>
            <button type="button" class="primary" data-apply>应用边框</button>
        </div>`;
    const find = selector => panel.querySelector(selector);
    const gallery = find("[data-gallery]"), hint = find("[data-hint]");
    const settings = find("[data-settings]"), apply = find("[data-apply]");
    const undo = find("[data-undo]"), redo = find("[data-redo]"), remove = find("[data-remove]");
    const sliders = [...panel.querySelectorAll("[data-value]")];
    const actions = [...panel.querySelectorAll("[data-action], [data-step]")];
    const histories = new WeakMap();
    const thumbnails = new Map();
    const assets = new Map();
    let refresh = () => update();
    let source, visible = false, locked = false, applying = false, pending, tab = "recommended", group, message = "";
    let recent = [], sample;
    try {
        const saved = JSON.parse(localStorage.getItem(recentKey) || "[]");
        if (Array.isArray(saved)) recent = saved.filter(id => typeof id === "string").slice(0, 24);
    } catch { /* Browsers with storage disabled can still edit borders. */ }
    const history = () => histories.get(source);
    function draft() {
        const timeline = history();
        return pending ?? timeline?.states[timeline.index];
    }
    const ready = () => Boolean(source && image.src === source.url && image.complete && image.naturalWidth);

    function update() {
        const current = draft(), preset = getPreset(current?.id), timeline = history();
        const loaded = ready();
        const usable = loaded && !locked && !applying;
        hint.textContent = message || (!source ? "请先导入或选择一张图片" : loaded ? "" : image.complete ? "当前图片无法预览" : "正在读取图片…");
        settings.hidden = !preset;
        const framePreset = preset?.type === "frame" || (preset?.type === "external" && preset.asset.kind === "frame");
        const templatePreset = preset?.type === "template" || (preset?.type === "external" && preset.asset.kind !== "frame");
        find("[data-frame]").hidden = !framePreset;
        find("[data-template]").hidden = !templatePreset;
        if (preset) {
            find("[data-title]").textContent = `${preset.name} · ${framePreset ? "边框" : "底图"}`;
            find("[data-size]").textContent = loaded ? `输出 ${borderSize(image, preset, current).join(" × ")}` : "";
            for (const input of sliders) {
                const key = input.dataset.value;
                input.value = input.nextElementSibling.value = current[key];
                input.disabled = input.nextElementSibling.disabled = !usable || current.locked;
            }
            for (const button of actions) {
                const key = button.dataset.action;
                button.disabled = !usable || (current.locked && key !== "locked");
                if (key) button.setAttribute("aria-pressed", String(current[key]));
                if (key === "locked") button.textContent = current.locked ? "解锁" : "锁定";
                if (key === "behind") button.textContent = current.behind ? "移到底图上" : "移到底图下";
            }
        }
        for (const button of gallery.querySelectorAll("[data-preset]")) {
            button.disabled = !usable;
            button.setAttribute("aria-pressed", String(button.dataset.preset === current?.id));
        }
        undo.disabled = !usable || !timeline?.index;
        redo.disabled = !usable || !timeline || timeline.index === timeline.states.length - 1;
        remove.disabled = apply.disabled = !usable || !preset;
        apply.textContent = applying ? "正在应用…" : "应用边框";
        const wasHidden = canvas.hidden, width = canvas.width, height = canvas.height;
        canvas.hidden = !visible || !loaded || !preset;
        if (!canvas.hidden) renderBorder(canvas, image, current, 1400, assets, refresh);
        if (canvas.hidden !== wasHidden || (!canvas.hidden && (width !== canvas.width || height !== canvas.height))) onPreview();
    }

    function commit(next) {
        pending = undefined;
        message = "";
        const timeline = history() ?? { states: [null], index: 0 };
        timeline.states.splice(timeline.index + 1, Infinity, next);
        if (timeline.states.length > 50) timeline.states.shift();
        timeline.index = timeline.states.length - 1;
        histories.set(source, timeline);
        update();
    }

    function select(preset) {
        if (draft()?.id !== preset.id) commit({ ...defaults, id: preset.id });
        recent = [preset.id, ...recent.filter(id => id !== preset.id)].slice(0, 24);
        try { localStorage.setItem(recentKey, JSON.stringify(recent)); } catch { /* Session history remains available. */ }
    }

    function tile(preset) {
        if (!thumbnails.has(preset.id)) {
            let thumb;
            if (preset.type === "external") {
                thumb = document.createElement("img");
                thumb.src = externalAssetUrl(preset, preset.asset.thumbnail);
                thumb.alt = "";
            } else {
                thumb = canvasFor(1, 1);
                thumb.setAttribute("aria-hidden", "true");
                renderBorder(thumb, sample ??= samplePhoto(), { ...defaults, id: preset.id }, Infinity, assets, refresh);
            }
            thumbnails.set(preset.id, thumb);
        }
        const button = document.createElement("button"), label = document.createElement("span");
        button.type = "button";
        button.className = "border-tile";
        button.dataset.preset = preset.id;
        label.textContent = button.title = preset.name;
        button.append(thumbnails.get(preset.id), label);
        button.onclick = () => select(preset);
        return button;
    }

    function showGallery() {
        for (const button of panel.querySelectorAll("[data-tab]")) button.setAttribute("aria-pressed", String(button.dataset.tab === tab));
        gallery.replaceChildren();
        gallery.scrollTop = 0;
        function section(list, label, onClick, expanded) {
            const heading = document.createElement("div"), title = document.createElement("strong"), more = document.createElement("button");
            heading.className = "border-group";
            title.textContent = label;
            heading.append(title);
            if (onClick) {
                more.type = "button";
                more.textContent = expanded ? "返回" : "全部 ›";
                more.setAttribute("aria-label", expanded ? "返回推荐素材" : `查看全部${label}`);
                more.onclick = onClick;
                heading.append(more);
            }
            gallery.append(heading);
            if (!list.length) {
                const empty = document.createElement("p");
                empty.textContent = "使用过的边框会出现在这里";
                gallery.append(empty);
            }
            gallery.append(...list.map(tile));
        }
        const visibleGroups = externalLoaded ? externalGroups : groups;
        if (tab === "recent") section(recent.map(getPreset).filter(Boolean), "最近使用");
        else if (group) section(group.presets, group.label, () => { group = undefined; showGallery(); }, true);
        else for (const entry of visibleGroups) section(entry.presets.slice(0, 6), entry.label, () => { group = entry; showGallery(); });
        update();
    }
    for (const button of panel.querySelectorAll("[data-tab]")) button.onclick = () => {
        tab = button.dataset.tab;
        group = undefined;
        showGallery();
    };
    for (const input of sliders) {
        input.oninput = () => {
            pending = { ...draft(), [input.dataset.value]: input.valueAsNumber };
            update();
        };
        input.onchange = () => { if (pending) commit(pending); };
        const number = input.nextElementSibling;
        number.onchange = () => {
            const current = draft(), key = input.dataset.value;
            const value = Math.min(Number(input.max), Math.max(Number(input.min), Math.round(number.valueAsNumber)));
            if (Number.isFinite(value) && value !== current[key]) commit({ ...current, [key]: value });
            else number.value = current[key];
        };
    }
    for (const button of actions) button.onclick = () => {
        const current = draft(), key = button.dataset.action;
        if (key) commit({ ...current, [key]: !current[key] });
        else commit({ ...current, rotation: (current.rotation + Number(button.dataset.step) + 540) % 360 - 180 });
    };
    function step(direction) {
        pending = undefined;
        message = "";
        history().index += direction;
        update();
    }
    undo.onclick = () => step(-1);
    redo.onclick = () => step(1);
    remove.onclick = () => commit(null);
    apply.onclick = async () => {
        const current = draft(), entry = source;
        applying = true;
        message = "";
        update();
        const output = canvasFor(1, 1);
        try {
            renderBorder(output, image, current, Infinity, assets, refresh);
            const blob = await png(output);
            if (visible && entry === source && onApply(blob, entry, "边框")) histories.delete(entry);
        } catch {
            if (entry === source) message = "无法导出边框，请检查图片尺寸后重试";
        } finally {
            applying = false;
            update();
        }
    };
    refresh = () => { if (visible) update(); };
    fetch(new URL("./border-assets/meitu/catalog.json", import.meta.url))
        .then(response => response.json())
        .then(catalog => {
            const grouped = new Map();
            for (const asset of catalog.entries ?? []) {
                const preset = { id: `meitu-${asset.category}-${asset.id}`, name: asset.name || asset.id, type: "external", asset };
                externalPresets.set(preset.id, preset);
                if (!grouped.has(asset.category)) grouped.set(asset.category, { label: asset.categoryName, presets: [] });
                grouped.get(asset.category).presets.push(preset);
            }
            externalGroups = [...grouped.values()];
            externalLoaded = externalGroups.length > 0;
            showGallery();
        })
        .catch(() => { message = "本地边框素材目录读取失败，已使用内置样式"; });

    return {
        show(open, entry) {
            if (visible === open) return;
            visible = open;
            source = entry;
            pending = undefined;
            message = "";
            if (open) showGallery();
            else update();
        },
        setSource(entry) {
            if (entry !== source) { pending = undefined; message = ""; }
            source = entry;
            if (visible) update();
        },
        lock(value) {
            if (locked === value) return;
            locked = value;
            if (visible) update();
        },
        hasDraft(entry) {
            const timeline = histories.get(entry);
            return Boolean(timeline?.states[timeline.index]);
        },
    };
}
