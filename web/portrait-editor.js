import { canvasFor, png } from "./edit-tools.js";
import { healSpot } from "./portrait-heal.js";
import { paintHairDabs, applyHairDye } from "./portrait-hair-dye.js";
import { bodyControls, bodyEditor } from "./portrait-body.js";
import { reshapeGroups, reshapeFace, shrinkHeads, slimFaces, warpPortraitBrush } from "./portrait-reshape.js";
import { applyMascara, locateEyes, refineEyes } from "./portrait-eyes.js";
import { applyTeeth, sampleTeeth } from "./portrait-teeth.js";
import { sampleDarkCircles, reduceDarkCircles } from "./portrait-dark-circles.js";

// Smoothness, midtone lift, RGB tint, contrast and fine detail.
const presets = {
    红润: [0.48, 22, [13, -3, 3], 0.02, 0],
    自然: [0.46, 16, [3, 1, 0], 0, 0],
    梦幻: [0.72, 43, [5, 3, 9], -0.13, 0],
    暖暖: [0.50, 23, [10, 4, -9], 0.03, 0],
    白皙: [0.59, 47, [1, 6, 11], -0.03, 0],
    清新: [0.43, 30, [-2, 5, 3], 0.02, 0],
    冷艳: [0.38, 19, [-3, -3, 14], 0.14, 0],
    清晰: [0.24, 14, [2, 1, 0], 0.12, 0.28],
};
const skinTones = {
    原肤色: ["#ddb29b", 0, 0, 0, 0, 0],
    冷调白: ["#e6d4d4", 25, -4, 0, 8, 0.17],
    粉润白: ["#ebc9cf", 22, 8, -2, 4, 0.10],
    奶杏白: ["#ead7bb", 24, 5, 2, -3, 0.23],
    暖调白: ["#edccb2", 23, 7, 2, -5, 0.14],
    小麦色: ["#be8a65", -13, 6, 1, -8, 0.04],
    美黑: ["#8e5d47", -32, 5, 0, -8, 0.05],
};
const whitenTabs = { even: "均肤", tone: "肤色", texture: "肤质" };
const whitenDefaults = { even: 0, tone: 65, texture: 0, temperature: 0, color: "原肤色" };
const wrinkleLabels = { folds: "法令纹", forehead: "抬头纹", eyes: "眼周纹", lips: "唇纹", neck: "颈纹" };
const wrinklePreset = { folds: 70, forehead: 75, eyes: 65, lips: 55, neck: 65 };
const shineSettings = { hair: ["头发", 50], face: ["脸部", 70] };
const contourColors = [
    ["浅粉", "#fac8d6"], ["蜜桃粉", "#f5b1a6"], ["玫瑰粉", "#ed4c70"], ["深红", "#bf2635"],
    ["浅杏", "#fad4af"], ["珊瑚粉", "#f5a593"], ["暖橙", "#eb794b"], ["暖棕", "#cc7352"],
];
const lipColors = [["玫瑰粉", "#ef596b"], ["朱砂红", "#d83528"], ["暖橙", "#ed7f30"]];
const dyeColors = [
    ["焦糖棕", "#8e542b"], ["深栗棕", "#4d2513"], ["红茶棕", "#732a1e"], ["蓝黑", "#282a36"],
    ["酒红", "#8c2526"], ["亚麻棕", "#8d6d39"], ["烟紫", "#6c3878"], ["墨绿", "#2e4e38"],
];
const recolorPalettes = {
    "皮肤": [["暖米色", "#bca99a"], ["灰紫色", "#b3a5b5"], ["深棕色", "#75624f"], ["玫瑰棕", "#a48070"]],
    "头发": [dyeColors[0], dyeColors[3], dyeColors[4], dyeColors[6]],
    "嘴唇": [...lipColors, ["豆沙色", "#a75863"]],
};
const thumbnailWidth = 120, thumbnailHeight = 80;
const unit = value => Math.max(0, Math.min(1, value));

function softPixels(image, canvas, area, scale) {
    const { width, height } = canvas;
    const small = canvasFor(Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale)));
    const down = small.getContext("2d");
    down.imageSmoothingQuality = "high";
    down.drawImage(image, ...area, 0, 0, small.width, small.height);
    const ctx = canvas.getContext("2d");
    ctx.clearRect(0, 0, width, height);
    ctx.drawImage(small, 0, 0, width, height);
    return ctx.getImageData(0, 0, width, height).data;
}

function samplePortrait(image, canvas, crop = false) {
    const { width, height } = canvas;
    const { naturalWidth, naturalHeight } = image;
    const cropWidth = crop ? Math.min(naturalWidth, naturalHeight * width / height) : naturalWidth;
    const cropHeight = crop ? cropWidth * height / width : naturalHeight;
    const area = [(naturalWidth - cropWidth) / 2, (naturalHeight - cropHeight) / 4, cropWidth, cropHeight];
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(image, ...area, 0, 0, width, height);
    const pixels = ctx.getImageData(0, 0, width, height);

    // Match the smoothing scale between the screen preview and the original size.
    const scale = Math.min(0.5, 240 / Math.max(width, height));
    return { pixels, soft: softPixels(image, canvas, area, scale) };
}

function skinWeight(red, blue, light) {
    const cb = (blue - light) * 0.564, cr = (red - light) * 0.713;
    return unit((cr - 3) / 12) * unit((49 - cr) / 22) * unit((10 - cb) / 13) * unit((cb + 46) / 18);
}

function beautify(sample, output, preset, strength) {
    const [smooth, lift, tint, contrast, sharp] = presets[preset];
    const { pixels: { data }, soft } = sample;
    for (let i = 0; i < data.length; i += 4) {
        if (!data[i + 3]) continue;
        const r = data[i], g = data[i + 1], b = data[i + 2];
        const light = r * 0.299 + g * 0.587 + b * 0.114;
        const skin = skinWeight(r, b, light);
        if (!skin) continue;

        const dr = r - soft[i], dg = g - soft[i + 1], db = b - soft[i + 2];
        const edge = Math.max(Math.abs(dr), Math.abs(dg), Math.abs(db));
        const opaque = unit(1 - Math.abs(data[i + 3] - soft[i + 3]) / 45);
        const texture = opaque * (sharp * unit((55 - edge) / 35) - smooth * unit((31 - edge) / 23));
        const midtone = (1 - light / 255) * unit(light / 90);
        const shade = lift * midtone + (light - 128) * contrast;
        const color = unit(light / 88) * unit((255 - light) / 60);
        const amount = skin * strength;
        output[i] = r + amount * (shade + tint[0] * color + dr * texture);
        output[i + 1] = g + amount * (shade + tint[1] * color + dg * texture);
        output[i + 2] = b + amount * (shade + tint[2] * color + db * texture);
    }
}

function paintColorDabs(context, line, first = 0) {
    const { width, height } = context.canvas;
    const radius = line.radius * Math.min(width, height);
    const color = line.erase ? "#ffffff" : line.color;
    context.globalCompositeOperation = line.erase ? "destination-out" : "source-over";
    context.globalAlpha = line.opacity;
    for (let i = first; i < line.dabs.length; i++) {
        const x = line.dabs[i].x * width, y = line.dabs[i].y * height;
        const gradient = context.createRadialGradient(x, y, line.erase ? radius * 0.55 : 0, x, y, radius);
        gradient.addColorStop(0, color);
        if (line.erase) gradient.addColorStop(0.6, color + "45");
        gradient.addColorStop(1, color + "00");
        context.fillStyle = gradient;
        context.fillRect(x - radius, y - radius, 2 * radius, 2 * radius);
    }
}

function applyContour(output, context) {
    const { data, width, height } = output;
    const paint = context.getImageData(0, 0, width, height).data;
    let changed = false;
    for (let i = 0; i < paint.length; i += 4) {
        if (!paint[i + 3] || !data[i + 3]) continue;
        const alpha = paint[i + 3] / 255;
        for (let channel = 0; channel < 3; channel++) {
            const value = Math.round(data[i + channel] * (1 - alpha) + paint[i + channel] * alpha);
            changed ||= value !== data[i + channel];
            data[i + channel] = value;
        }
    }
    return changed;
}

function applyLipColor(output, context, lips, brightness) {
    const { data, width } = output;
    const lightness = (pixels, i) => 0.299 * pixels[i] + 0.587 * pixels[i + 1] + 0.114 * pixels[i + 2];
    let changed = false;
    for (const { x, y, w, h, coverage } of lips) {
        const paint = context.getImageData(x, y, w, h).data;
        for (let row = 0; row < h; row++) {
            for (let col = 0; col < w; col++) {
                const j = (row * w + col) * 4;
                const amount = paint[j + 3] * coverage[j + 3] / 65025;
                const i = ((y + row) * width + x + col) * 4;
                if (!amount || !data[i + 3]) continue;
                // Retain the source shadows and highlights under the pigment.
                const shade = (lightness(data, i) - lightness(paint, j)) * 0.75 + brightness * 0.6;
                for (let c = 0; c < 3; c++) {
                    const target = Math.min(255, Math.max(0, paint[j + c] + shade));
                    const value = Math.round(data[i + c] + (target - data[i + c]) * amount);
                    changed ||= value !== data[i + c];
                    data[i + c] = value;
                }
            }
        }
    }
    return changed;
}

export function portraitEditor(panel, preview, frame, previewChanged, onApply) {
    panel.innerHTML = `<div class="portrait-tabs" role="group" aria-label="人像工具">
            <button type="button" data-portrait-tool="beauty" aria-pressed="true">一键美颜</button>
            <button type="button" data-portrait-tool="smooth" aria-pressed="false">磨皮</button>
            <button type="button" data-portrait-tool="whiten" aria-pressed="false">美白</button>
            <button type="button" data-portrait-tool="heal" aria-pressed="false">祛痘祛斑</button>
            <button type="button" data-portrait-tool="wrinkle" aria-pressed="false">祛皱</button>
            <button type="button" data-portrait-tool="shine" aria-pressed="false">去油光</button>
            <button type="button" data-portrait-tool="reshape" aria-pressed="false">面部重塑</button>
            <button type="button" data-portrait-tool="eyes" aria-pressed="false">眼部精修</button>
            <button type="button" data-portrait-tool="circles" aria-pressed="false">祛黑眼圈</button>
            <button type="button" data-portrait-tool="slim" aria-pressed="false">瘦脸瘦身</button>
            <button type="button" data-portrait-tool="body" aria-pressed="false">增高塑形</button>
            <button type="button" data-portrait-tool="head" aria-pressed="false">小头</button>
            <button type="button" data-portrait-tool="mascara" aria-pressed="false">睫毛膏</button>
            <button type="button" data-portrait-tool="contour" aria-pressed="false">修容笔</button>
            <button type="button" data-portrait-tool="lips" aria-pressed="false">唇彩</button>
            <button type="button" data-portrait-tool="dye" aria-pressed="false">染发</button>
            <button type="button" data-portrait-tool="teeth" aria-pressed="false">牙齿精修</button>
            <button type="button" data-portrait-tool="recolor" aria-pressed="false">局部变色</button>
        </div>
        <p id="beauty-empty" class="beauty-hint">导入或选择一张图片后开始。</p>
        <fieldset id="beauty-fields" hidden>
            <div class="beauty-presets" role="group" aria-label="美颜风格">${Object.keys(presets).map(name =>
                `<button type="button" data-beauty="${name}" aria-pressed="false"><canvas width="${thumbnailWidth}" height="${thumbnailHeight}" aria-hidden="true"></canvas><span>${name}</span></button>`).join("")}</div>
            <label class="beauty-strength" hidden><span>美颜强度 <output for="beauty-strength">100%</output></span>
                <input id="beauty-strength" type="range" min="0" max="100" value="100"></label>
            <div class="beauty-actions">
                <button type="button" id="beauty-reset">重置</button>
                <button type="button" class="primary" id="beauty-apply">应用到新版本</button>
            </div>
        </fieldset>
        <fieldset id="skin-fields" hidden>
            <div class="portrait-options" id="smooth-styles" role="group" aria-label="磨皮效果" hidden>
                <button type="button" data-smooth-style="classic" title="平滑皮肤纹理">经典</button>
                <button type="button" data-smooth-style="texture" title="保留更多细小纹理">质感</button>
            </div>
            <div class="portrait-options whiten-tabs" id="whiten-tabs" role="group" aria-label="美白效果" hidden>
                ${Object.entries(whitenTabs).map(([key, name]) => `<button type="button" data-whiten-tab="${key}">${name}</button>`).join("")}
            </div>
            <div class="portrait-options" id="eye-tabs" role="group" aria-label="眼部效果" hidden>
                <button type="button" data-eye-tab="size">大小</button>
                <button type="button" data-eye-tab="bright">亮眼</button>
            </div>
            <div class="portrait-options" id="skin-range" role="group" aria-label="处理范围">
                <button type="button" data-smooth-mode="auto">自动</button>
                <button type="button" data-smooth-mode="manual">手动</button>
            </div>
            <label class="beauty-strength"><span>磨皮强度 <output for="smooth-strength">50%</output></span>
                <input aria-label="磨皮强度" id="smooth-strength" type="range" min="0" max="100" value="50"></label>
            <label class="beauty-strength" id="whiten-strength-row" hidden><span>强度 <output for="whiten-strength">65%</output></span>
                <input aria-label="美白强度" id="whiten-strength" type="range" min="0" max="100" value="65"></label>
            <div id="whiten-tones" hidden>
                <label class="whiten-temperature"><span>冷</span>
                    <input id="whiten-temperature" aria-label="肤色冷暖" type="range" min="-100" max="100" value="0">
                    <span>暖</span></label>
                <div class="whiten-presets" role="group" aria-label="肤色预设">${Object.entries(skinTones).map(([name, [color]]) =>
                    `<button type="button" data-skin-tone="${name}" style="--skin-tone:${color}"><span>${name}</span></button>`).join("")}</div>
            </div>
            <div id="smooth-brush-controls" hidden>
                <div class="portrait-options" role="group" aria-label="手动笔刷工具">
                    <button type="button" data-smooth-brush="paint">涂抹</button>
                    <button type="button" data-smooth-brush="erase">擦除</button>
                </div>
                <label class="beauty-strength"><span>笔刷大小 <output for="smooth-radius">8%</output></span>
                    <input aria-label="笔刷大小" id="smooth-radius" type="range" min="1" max="30" value="8"></label>
                <p class="beauty-hint" id="smooth-brush-hint"></p>
            </div>
            <div id="heal-controls" hidden>
                <label class="beauty-strength"><span>笔刷大小 <output for="heal-radius">2%</output></span>
                    <input aria-label="修复笔刷大小" id="heal-radius" type="range" min="0.5" max="8" step="0.5" value="2"></label>
                <p class="beauty-hint" id="heal-hint">用比斑点略大的笔刷，在脸上点一下或短距离涂抹。</p>
            </div>
            <div class="wrinkle-controls" id="wrinkle-auto" hidden>
                <label class="wrinkle-switch"><span>一键祛皱</span><input id="wrinkle-preset" type="checkbox" role="switch"></label>
                ${Object.entries(wrinkleLabels).map(([key, name]) => `<label class="beauty-strength wrinkle-strength">
                    <span>${name}<output for="wrinkle-${key}">0</output></span>
                    <input id="wrinkle-${key}" aria-label="${name}" data-wrinkle="${key}" type="range" min="0" max="100" value="0">
                </label>`).join("")}
            </div>
            <label class="beauty-strength" id="wrinkle-manual" hidden><span>祛皱强度 <output for="wrinkle-strength">65%</output></span>
                <input id="wrinkle-strength" aria-label="祛皱强度" type="range" min="0" max="100" value="65"></label>
            <div class="shine-controls" id="shine-controls" hidden>
                ${Object.entries(shineSettings).map(([key, [name, value]]) => `<label class="beauty-strength shine-strength">
                    <span>${name}<output for="shine-${key}">${value}</output></span>
                    <input id="shine-${key}" aria-label="${name}" type="range" min="0" max="100" value="${value}">
                </label>`).join("")}
            </div>
            <div id="reshape-controls" hidden>
                <label id="reshape-person-row" class="beauty-strength" hidden>编辑对象<select id="reshape-person"></select></label>
                <div class="portrait-options reshape-groups" role="group" aria-label="重塑分类">
                    ${reshapeGroups.map(([name], index) => `<button type="button" data-reshape-group="${index}" ${index === 0 ? 'title="近似调整面部朝向"' : ""}>${name}</button>`).join("")}
                </div>
                <div class="portrait-options reshape-sides" id="reshape-side" role="group" aria-label="调节侧别">
                    <button type="button" data-reshape-side="left">左边</button>
                    <button type="button" data-reshape-side="all">整体</button>
                    <button type="button" data-reshape-side="right">右边</button>
                </div>
                ${reshapeGroups.map(([, rows], index) => `<div data-reshape-sliders="${index}" class="reshape-sliders" hidden>
                    ${rows.map(([key, label, sided, min = -100]) => `<label class="beauty-strength reshape-strength" data-sided="${Boolean(sided)}">
                        <span>${label}<output for="reshape-${key}">0</output></span>
                        <input type="range" id="reshape-${key}" data-reshape="${key}" aria-label="${label}" min="${min}" max="100" value="0">
                    </label>`).join("")}
                </div>`).join("")}
            </div>
            <p id="smooth-status" class="beauty-hint" role="status" hidden></p>
            <div class="beauty-actions" id="smooth-actions">
                <button type="button" id="smooth-reset">重置</button>
                <button type="button" class="primary" id="smooth-apply">应用到新版本</button>
            </div>
            <div class="beauty-actions" id="whiten-actions" hidden>
                <button type="button" id="whiten-reset">重置</button>
                <button type="button" class="primary" id="whiten-apply">应用到新版本</button>
            </div>
            <div class="beauty-actions" id="wrinkle-actions" hidden>
                <button type="button" id="wrinkle-reset">重置</button>
                <button type="button" class="primary" id="wrinkle-apply">应用到新版本</button>
            </div>
            <div class="beauty-actions" id="shine-actions" hidden>
                <button type="button" id="shine-reset">重置</button>
                <button type="button" class="primary" id="shine-apply">应用到新版本</button>
            </div>
            <div id="eye-controls" class="eye-controls" hidden>
                <label class="beauty-strength eye-strength" id="eye-auto-row"><span>强度<output for="eye-auto">50</output></span>
                    <input id="eye-auto" type="range" min="0" max="100" value="50"></label>
                <label class="beauty-strength eye-strength" id="eye-radius-row" hidden><span>画笔大小<output for="eye-radius">25</output></span>
                    <input id="eye-radius" type="range" min="1" max="100" value="25"></label>
                <label class="beauty-strength eye-strength" id="eye-strength-row" hidden><span>画笔强度<output for="eye-strength">50</output></span>
                    <input id="eye-strength" type="range" min="0" max="100" value="50"></label>
                <p id="eye-hint" class="beauty-hint" hidden></p>
            </div>
            <label class="beauty-strength" id="head-row" hidden><span>强度<output for="head-strength">50</output></span>
                <input id="head-strength" type="range" min="0" max="100" value="50"></label>
            <div class="beauty-actions" id="head-actions" hidden>
                <button type="button" id="head-reset">重置</button>
                <button type="button" class="primary" id="head-apply">应用到新版本</button>
            </div>
            <div id="mascara-controls" class="eye-controls" hidden>
                <div class="portrait-options" role="group" aria-label="睫毛膏工具">
                    <button type="button" data-mascara-brush="paint" aria-pressed="true">画笔</button>
                    <button type="button" data-mascara-brush="erase" aria-pressed="false">橡皮擦</button>
                </div>
                <label class="beauty-strength"><span>大小<output for="mascara-size">50</output></span>
                    <input id="mascara-size" type="range" min="1" max="100" value="50"></label>
                <label class="beauty-strength"><span>强度<output for="mascara-strength">40</output></span>
                    <input id="mascara-strength" type="range" min="0" max="100" value="40"></label>
                <p id="mascara-hint" class="beauty-hint" hidden></p>
                <div class="beauty-actions">
                    <button type="button" id="mascara-reset">重置</button>
                    <button type="button" class="primary" id="mascara-apply">应用到新版本</button>
                </div>
            </div>
            <div id="contour-controls" class="eye-controls" hidden>
                <div class="portrait-options" role="group" aria-label="修容笔工具">
                    <button type="button" data-contour-brush="paint" aria-pressed="true">画笔</button>
                    <button type="button" data-contour-brush="erase" aria-pressed="false">橡皮擦</button>
                </div>
                <label class="beauty-strength eye-strength"><span>大小<output for="contour-size">50</output></span>
                    <input id="contour-size" type="range" min="1" max="100" value="50"></label>
                <label class="beauty-strength eye-strength"><span>强度<output for="contour-strength">50</output></span>
                    <input id="contour-strength" type="range" min="0" max="100" value="50"></label>
                <div id="contour-colors">
                    <label class="contour-color-picker">颜色<input type="color" id="contour-color" aria-label="自定义修容颜色" value="${contourColors[0][1]}"></label>
                    <div class="contour-swatches" role="group" aria-label="预设修容颜色">${contourColors.map(([name, color]) =>
                        `<button type="button" data-contour-color="${color}" aria-label="${name}" title="${name}" style="--swatch:${color}"></button>`).join("")}</div>
                </div>
                <p id="contour-hint" class="beauty-hint"></p>
                <div class="beauty-actions">
                    <button type="button" id="contour-reset">重置</button>
                    <button type="button" class="primary" id="contour-apply">应用到新版本</button>
                </div>
            </div>
            <div id="lips-controls" class="eye-controls" hidden>
                <div class="portrait-options" role="group" aria-label="唇彩工具">
                    <button type="button" data-lips-brush="paint" aria-pressed="true">画笔</button>
                    <button type="button" data-lips-brush="erase" aria-pressed="false">橡皮擦</button>
                </div>
                <label class="beauty-strength eye-strength"><span>大小<output for="lips-size">50</output></span>
                    <input id="lips-size" type="range" min="1" max="100" value="50"></label>
                <label class="beauty-strength eye-strength"><span>强度<output for="lips-strength">50</output></span>
                    <input id="lips-strength" type="range" min="0" max="100" value="50"></label>
                <label class="beauty-strength eye-strength"><span>亮度<output for="lips-brightness">0</output></span>
                    <input id="lips-brightness" type="range" min="-100" max="100" value="0"></label>
                <div id="lips-colors">
                    <span class="contour-color-picker">颜色</span>
                    <div class="contour-swatches" role="group" aria-label="唇彩颜色">${lipColors.map(([name, color]) =>
                        `<button type="button" data-lips-color="${color}" aria-label="${name}" title="${name}" style="--swatch:${color}"></button>`).join("")}
                        <button type="button" id="lips-custom" aria-label="自定义颜色" title="自定义颜色" aria-expanded="false" aria-controls="lips-custom-colors"></button>
                    </div>
                    <div id="lips-custom-colors" hidden>
                        <div id="lips-spectrum" aria-hidden="true"><i hidden></i></div>
                        <label class="contour-color-picker">自定义颜色<input id="lips-color" type="color" value="${lipColors[0][1]}"></label>
                    </div>
                </div>
                <p id="lips-hint" class="beauty-hint" hidden></p>
                <div class="beauty-actions">
                    <button type="button" id="lips-reset">重置</button>
                    <button type="button" class="primary" id="lips-apply">应用到新版本</button>
                </div>
            </div>
            <div id="dye-controls" class="eye-controls" hidden>
                <div class="portrait-options" role="group" aria-label="染发工具">
                    <button type="button" data-dye-brush="paint" aria-pressed="true">画笔</button>
                    <button type="button" data-dye-brush="erase" aria-pressed="false">橡皮擦</button>
                </div>
                <label class="beauty-strength eye-strength"><span>大小<output for="dye-size">50</output></span>
                    <input id="dye-size" type="range" min="1" max="100" value="50"></label>
                <label class="beauty-strength eye-strength"><span>强度<output for="dye-strength">80</output></span>
                    <input id="dye-strength" type="range" min="0" max="100" value="80"></label>
                <div id="dye-colors">
                    <label class="contour-color-picker">颜色<input type="color" id="dye-color" aria-label="自定义染发颜色" value="${dyeColors[0][1]}"></label>
                    <div class="contour-swatches" role="group" aria-label="预设染发颜色">${dyeColors.map(([name, color]) =>
                        `<button type="button" data-dye-color="${color}" aria-label="${name}" title="${name}" style="--swatch:${color}"></button>`).join("")}</div>
                </div>
                <p id="dye-hint" class="beauty-hint"></p>
                <div class="beauty-actions">
                    <button type="button" id="dye-reset">重置</button>
                    <button type="button" class="primary" id="dye-apply">应用到新版本</button>
                </div>
            </div>
            <div id="teeth-controls" class="eye-controls" hidden>
                <div class="portrait-options" role="group" aria-label="牙齿精修效果">
                    <button type="button" data-teeth-tab="white" aria-pressed="true">白牙</button>
                    <button type="button" data-teeth-tab="align" aria-pressed="false">整齐</button>
                </div>
                <div id="teeth-modes" class="portrait-options" role="group" aria-label="白牙范围">
                    <button type="button" data-teeth-mode="auto" aria-pressed="true">自动</button>
                    <button type="button" data-teeth-mode="manual" aria-pressed="false">手动</button>
                </div>
                <div id="teeth-brushes" class="portrait-options" role="group" aria-label="白牙工具" hidden>
                    <button type="button" data-teeth-brush="paint" aria-pressed="true">画笔</button>
                    <button type="button" data-teeth-brush="erase" aria-pressed="false">橡皮擦</button>
                </div>
                <label class="beauty-strength eye-strength" hidden><span>大小<output for="teeth-size">20</output></span>
                    <input id="teeth-size" type="range" min="1" max="100" value="20"></label>
                <label class="beauty-strength eye-strength"><span>强度<output for="teeth-strength">0</output></span>
                    <input id="teeth-strength" type="range" min="0" max="100" value="0"></label>
                <p id="teeth-hint" class="beauty-hint" hidden></p>
                <div class="beauty-actions">
                    <button type="button" id="teeth-reset">重置</button>
                    <button type="button" class="primary" id="teeth-apply">应用到新版本</button>
                </div>
            </div>
            <div id="recolor-controls" class="eye-controls" hidden>
                <div class="portrait-options" role="group" aria-label="局部变色工具">
                    <button type="button" data-recolor-brush="paint" aria-pressed="true">画笔</button>
                    <button type="button" data-recolor-brush="erase" aria-pressed="false">橡皮擦</button>
                </div>
                <label class="beauty-strength eye-strength"><span>画笔大小<output for="recolor-size">50</output></span>
                    <input id="recolor-size" type="range" min="1" max="100" value="50"></label>
                <div id="recolor-colors">
                    <label class="contour-color-picker">画笔颜色<input type="color" id="recolor-color" value="${recolorPalettes.皮肤[0][1]}"></label>
                    <div id="recolor-palettes" class="portrait-options" role="group" aria-label="色板分类">${Object.keys(recolorPalettes).map(name =>
                        `<button type="button" data-recolor-palette="${name}" aria-pressed="${name === "皮肤"}">${name}</button>`).join("")}</div>
                    ${Object.entries(recolorPalettes).map(([name, colors]) =>
                        `<div class="contour-swatches" data-recolor-swatches="${name}" role="group" aria-label="${name}预设颜色" ${name === "皮肤" ? "" : "hidden"}>${colors.map(([label, color]) =>
                            `<button type="button" data-recolor-color="${color}" aria-label="${label}" title="${label}" style="--swatch:${color}"></button>`).join("")}</div>`).join("")}
                </div>
                <p id="recolor-hint" class="beauty-hint"></p>
                <div class="beauty-actions">
                    <button type="button" id="recolor-reset">重置</button>
                    <button type="button" class="primary" id="recolor-apply">应用到新版本</button>
                </div>
            </div>
            ${bodyControls}
            <div id="slim-controls" class="eye-controls" hidden>
                <label class="beauty-strength" id="slim-auto-row"><span>强度<output for="slim-auto">50</output></span>
                    <input id="slim-auto" type="range" min="0" max="100" value="50"></label>
                <div class="portrait-options" id="slim-brushes" role="group" aria-label="手动塑形工具" hidden>
                    <button type="button" data-slim-brush="push">画笔</button>
                    <button type="button" data-slim-brush="erase">橡皮擦</button>
                </div>
                <label class="beauty-strength" id="slim-size-row" hidden><span>大小<output for="slim-size">25</output></span>
                    <input id="slim-size" type="range" min="1" max="100" value="25"></label>
                <label class="beauty-strength" id="slim-strength-row" hidden><span>强度<output for="slim-strength">50</output></span>
                    <input id="slim-strength" type="range" min="0" max="100" value="50"></label>
                <p class="beauty-hint" id="slim-hint"></p>
            </div>
            <div class="beauty-actions" id="slim-actions" hidden>
                <button type="button" id="slim-reset">重置</button>
                <button type="button" class="primary" id="slim-apply">应用到新版本</button>
            </div>
            <div class="beauty-actions" id="eye-actions" hidden>
                <button type="button" id="eye-reset">重置</button>
                <button type="button" class="primary" id="eye-apply">应用到新版本</button>
            </div>
            <div class="beauty-actions" id="reshape-actions" hidden>
                <button type="button" id="reshape-reset">重置</button>
                <button type="button" class="primary" id="reshape-apply">应用到新版本</button>
            </div>
            <div class="beauty-actions" id="heal-actions" hidden>
                <button type="button" id="heal-undo">撤销上一笔</button>
                <button type="button" id="heal-reset">重置</button>
                <button type="button" class="primary" id="heal-apply">应用到新版本</button>
            </div>
        </fieldset>
        <p id="beauty-status" class="beauty-hint" role="status"></p>`;

    const $ = id => panel.querySelector(`#${id}`);
    const body = bodyEditor(panel, frame, refresh);
    const fields = $("beauty-fields"), strength = $("beauty-strength"), status = $("beauty-status");
    const strengthRow = strength.closest("label"), strengthValue = strengthRow.querySelector("output");
    const cards = [...panel.querySelectorAll("[data-beauty]")];
    const reset = $("beauty-reset"), apply = $("beauty-apply");
    const skinFields = $("skin-fields"), smoothStrength = $("smooth-strength"), radius = $("smooth-radius");
    const whitenStrength = $("whiten-strength"), whiteTemp = $("whiten-temperature");
    const whitenReset = $("whiten-reset"), whitenApply = $("whiten-apply");
    const whitenValue = whitenStrength.closest("label").querySelector("output");
    const whiteTabs = panel.querySelectorAll("[data-whiten-tab]"), toneCards = panel.querySelectorAll("[data-skin-tone]");
    const smoothReset = $("smooth-reset"), smoothApply = $("smooth-apply");
    const smoothValue = smoothStrength.closest("label").querySelector("output");
    const radiusValue = radius.closest("label").querySelector("output");
    const brushHint = $("smooth-brush-hint"), smoothStatus = $("smooth-status");
    const healRadius = $("heal-radius"), healHint = $("heal-hint");
    const healRadiusValue = healRadius.closest("label").querySelector("output");
    const healUndo = $("heal-undo"), healReset = $("heal-reset"), healApply = $("heal-apply");
    const wrinkleSliders = Object.fromEntries([...panel.querySelectorAll("[data-wrinkle]")].map(slider => [slider.dataset.wrinkle, slider]));
    const wrinkleSwitch = $("wrinkle-preset"), wrinkleStrength = $("wrinkle-strength");
    const wrinkleReset = $("wrinkle-reset"), wrinkleApply = $("wrinkle-apply");
    const shineSliders = { hair: $("shine-hair"), face: $("shine-face") };
    const shineReset = $("shine-reset"), shineApply = $("shine-apply");
    const reshapePerson = $("reshape-person"), reshapeReset = $("reshape-reset"), reshapeApply = $("reshape-apply");
    const reshapeTabs = panel.querySelectorAll("[data-reshape-group]");
    const reshapeSides = panel.querySelectorAll("[data-reshape-side]");
    const reshapePanels = [...panel.querySelectorAll("[data-reshape-sliders]")];
    const reshapeEdits = new Map();
    const headStrength = $("head-strength"), headReset = $("head-reset"), headApply = $("head-apply");
    const headValue = headStrength.closest("label").querySelector("output");
    const slimAuto = $("slim-auto"), slimSize = $("slim-size"), slimStrength = $("slim-strength");
    const slimReset = $("slim-reset"), slimApply = $("slim-apply"), slimHint = $("slim-hint");
    const slimBrushes = panel.querySelectorAll("[data-slim-brush]");
    const slimStrokes = [];
    let slimMode = "auto", slimBrush = "push";
    const contourSize = $("contour-size"), contourStrength = $("contour-strength"), contourColor = $("contour-color");
    const contourReset = $("contour-reset"), contourApply = $("contour-apply"), contourHint = $("contour-hint");
    const contourBrushes = panel.querySelectorAll("[data-contour-brush]"), contourSwatches = panel.querySelectorAll("[data-contour-color]");
    const contourEdit = { strokes: [], brush: "paint", layer: null, size: contourSize, strength: contourStrength, color: contourColor };
    const lipsSize = $("lips-size"), lipsStrength = $("lips-strength"), lipsBrightness = $("lips-brightness"), lipsColor = $("lips-color");
    const lipsReset = $("lips-reset"), lipsApply = $("lips-apply"), lipsHint = $("lips-hint");
    const lipsBrushes = panel.querySelectorAll("[data-lips-brush]"), lipsSwatches = panel.querySelectorAll("[data-lips-color]");
    const lipsCustom = $("lips-custom"), lipsSpectrum = $("lips-spectrum"), lipsMarker = lipsSpectrum.firstElementChild;
    const lipsEdit = { strokes: [], brush: "paint", layer: null, size: lipsSize, strength: lipsStrength, color: lipsColor };
    let lips = [];
    const dyeSize = $("dye-size"), dyeStrength = $("dye-strength"), dyeColor = $("dye-color");
    const dyeReset = $("dye-reset"), dyeApply = $("dye-apply"), dyeHint = $("dye-hint");
    const dyeBrushes = panel.querySelectorAll("[data-dye-brush]"), dyeSwatches = panel.querySelectorAll("[data-dye-color]");
    const dyeEdit = { strokes: [], brush: "paint", layer: null, size: dyeSize, strength: dyeStrength, color: dyeColor };
    let dyeClips = [];
    const recolorSize = $("recolor-size"), recolorColor = $("recolor-color");
    const recolorReset = $("recolor-reset"), recolorApply = $("recolor-apply"), recolorHint = $("recolor-hint");
    const recolorBrushes = panel.querySelectorAll("[data-recolor-brush]");
    const recolorTabs = panel.querySelectorAll("[data-recolor-palette]");
    const recolorGroups = panel.querySelectorAll("[data-recolor-swatches]");
    const recolorSwatches = panel.querySelectorAll("[data-recolor-color]");
    const recolorEdit = { strokes: [], brush: "paint", layer: null, size: recolorSize, color: recolorColor };
    let recolorPalette = "皮肤";
    const colorEdits = { contour: contourEdit, lips: lipsEdit, dye: dyeEdit, recolor: recolorEdit };
    const teethSize = $("teeth-size"), teethStrength = $("teeth-strength");
    const teethReset = $("teeth-reset"), teethApply = $("teeth-apply"), teethHint = $("teeth-hint");
    const teethTabs = panel.querySelectorAll("[data-teeth-tab]"), teethModes = panel.querySelectorAll("[data-teeth-mode]");
    const teethBrushes = panel.querySelectorAll("[data-teeth-brush]");
    const teethEdit = { auto: 0, manual: 50, align: 0, dabs: [] };
    let teethTab = "white", teethMode = "auto", teethBrush = "paint", teeth = [];
    const mascaraSize = $("mascara-size"), mascaraStrength = $("mascara-strength");
    const mascaraReset = $("mascara-reset"), mascaraApply = $("mascara-apply"), mascaraHint = $("mascara-hint");
    const mascaraBrushes = panel.querySelectorAll("[data-mascara-brush]");
    const mascaraDabs = [];
    let mascaraBrush = "paint";
    const eyeTabs = panel.querySelectorAll("[data-eye-tab]");
    const eyeAuto = $("eye-auto"), eyeRadius = $("eye-radius"), eyeStrength = $("eye-strength");
    const eyeReset = $("eye-reset"), eyeApply = $("eye-apply"), eyeHint = $("eye-hint");
    let eyeTab = "size", eyes = [], darkCircles = [];
    const eyeEdits = { size: {}, bright: {}, circles: {} };
    let reshapeGroup = 1, reshapeSide = "all", editableFaces = [];
    const tabs = panel.querySelectorAll("[data-portrait-tool]");
    const styles = panel.querySelectorAll("[data-smooth-style]");
    const modes = panel.querySelectorAll("[data-smooth-mode]");
    const brushes = panel.querySelectorAll("[data-smooth-brush]");
    let visible = false, locked = false, applying = false;
    let source, photo, sample, preset = "", painting, revision = 0;
    let tool = "beauty", style = "classic", brush = "paint";
    const skinModes = { smooth: "auto", whiten: "auto", wrinkle: "auto" };
    let whitenTab = "tone", white = { ...whitenDefaults };
    let mask, maskPixels, maskChanged = false, stroke;
    const healStrokes = [];
    let healPreview;
    let skinTools, wrinkleTools, shineTools, faces, skin, skinTool, scanningSkin = false, skinNotice = "";

    const needsFaceScan = () => tool !== "beauty" && tool !== "body" && tool !== "contour" && tool !== "recolor";
    const usesFaceGeometry = () => tool === "reshape" || tool === "slim" || tool === "head";
    const isEyeTool = () => tool === "eyes" || tool === "circles";
    const usesEyes = () => isEyeTool() || tool === "mascara";
    const colorEdit = () => colorEdits[tool];
    const usesColorBrush = () => Boolean(colorEdit());
    const matchesSourceColor = () => tool === "dye" || tool === "recolor";
    const currentEyeEdit = () => eyeEdits[tool === "circles" ? "circles" : eyeTab];

    const teethManual = () => teethTab === "white" && teethMode === "manual";
    const teethStrengthKey = () => teethTab === "align" ? "align" : teethMode;
    const renderTeeth = (output, regions) => applyTeeth(output, regions, {
        white: teethMode === "auto" ? teethEdit.auto : 0,
        dabs: teethMode === "manual" ? teethEdit.dabs : [],
        align: teethEdit.align,
    });

    function drawable() {
        if (tool === "teeth") return visible && teeth.length && teethManual() && !locked && !applying;
        if (tool === "slim") return visible && sample && slimMode === "manual" && !locked && !applying;
        if (usesColorBrush()) return visible && sample && (tool === "lips" ? lips.length : tool !== "dye" || !scanningSkin) && !locked && !applying;
        if (tool === "mascara") return visible && eyes.length && !locked && !applying;
        if (isEyeTool()) return visible && (tool === "circles" ? darkCircles.length : eyes.length) &&
            currentEyeEdit().mode === "manual" && !locked && !applying;
        return visible && (tool === "heal" || skinModes[tool] === "manual") && skin?.length && !locked && !applying;
    }

    function hasDraft() {
        if (!sample) return false;
        if (tool === "beauty") return preset && strength.valueAsNumber;
        if (tool === "heal") return healStrokes.length > 0;
        if (tool === "reshape") return reshapeEdits.size > 0;
        if (tool === "body") return body.hasDraft();
        if (tool === "head") return editableFaces.length && headStrength.valueAsNumber;
        if (tool === "slim") return slimStrokes.length || (editableFaces.length && slimAuto.valueAsNumber);
        if (tool === "eyes") return eyes.length && [eyeEdits.size, eyeEdits.bright].some(edit => edit.auto || edit.dabs.length);
        if (tool === "circles") return darkCircles.length && (eyeEdits.circles.auto || eyeEdits.circles.dabs.length);
        if (tool === "mascara") return eyes.length && mascaraDabs.length;
        if (tool === "teeth") return teeth.length && (teethEdit.align || (teethMode === "auto" ? teethEdit.auto : teethEdit.dabs.length));
        if (usesColorBrush()) return colorEdit().strokes.length;
        if (tool === "shine") return skin?.some(({ key }) => shineSliders[key].valueAsNumber);
        if (tool === "wrinkle") {
            return skinModes.wrinkle === "manual" ? Boolean(maskPixels && wrinkleStrength.valueAsNumber) :
                Boolean(skin?.some(region => wrinkleSliders[region.key].valueAsNumber));
        }
        const amount = tool === "smooth" ? smoothStrength.valueAsNumber :
            white.even || white.texture || (white.tone && (white.color !== "原肤色" || white.temperature));
        return skin?.length && amount && (skinModes[tool] === "auto" || maskPixels);
    }

    function compareChanged(comparing) {
        body.controls(tool === "body" && Boolean(source), Boolean(sample) && !locked && !applying, comparing);
        const drawing = drawable() && !comparing;
        if (!drawing) stopStroke();
        frame.classList.toggle("smooth-brushing", Boolean(drawing));
        if (!drawing) frame.classList.remove("smooth-cursor");
        brushHint.textContent = comparing ? "关闭前后对比后继续涂抹。" : tool === "wrinkle" ?
            "沿想淡化的纹路涂抹，可用擦除修正范围。" : "在识别到的面部皮肤上涂抹。";
        eyeHint.textContent = comparing ? "关闭前后对比后继续使用画笔。" :
            tool === "circles" ? "沿下眼睑下方的阴影轻点或涂抹。" : "在需要调整的眼睛上轻点或涂抹。";
        if (tool === "slim") {
            slimHint.textContent = slimMode === "auto" ? skinNotice : comparing ? "关闭前后对比后继续塑形。" :
                slimBrush === "erase" ? "涂抹需要恢复的手动变形区域。" : "按住画笔，沿脸颊、腰线或手臂的轮廓向内拖动。";
            slimHint.hidden = !slimHint.textContent;
        }
        if (tool === "mascara") {
            mascaraHint.textContent = comparing ? "关闭前后对比后继续涂抹。" :
                mascaraBrush === "erase" ? "涂抹需要恢复的睫毛区域。" : "沿睫毛轻点或涂抹。";
            mascaraHint.hidden = !eyes.length;
        }
        if (tool === "contour") contourHint.textContent = comparing ? "关闭前后对比后继续涂抹。" :
            contourEdit.brush === "erase" ? "涂抹需要恢复的区域。" : "沿需要上色的区域轻点或涂抹。";
        if (tool === "lips") {
            lipsHint.textContent = comparing ? "关闭前后对比后继续涂抹。" :
                lipsEdit.brush === "erase" ? "涂抹需要恢复的唇部区域。" : "沿嘴唇轻点或涂抹。";
            lipsHint.hidden = !lips.length;
        }
        if (tool === "dye") dyeHint.textContent = comparing ? "关闭前后对比后继续涂抹。" :
            dyeEdit.brush === "erase" ? "涂抹需要恢复原发色的区域。" : "沿发丝涂抹，靠近边缘时可缩小画笔。";
        if (tool === "recolor") recolorHint.textContent = comparing ? "关闭前后对比后继续涂抹。" :
            recolorEdit.brush === "erase" ? "涂抹需要恢复原色的区域。" : "在要变色的位置涂抹，修边时可缩小画笔。";
        if (tool === "teeth") {
            teethHint.textContent = teethTab === "align" ? "轻微调整可见牙缘。" : comparing ? "关闭前后对比后继续涂抹。" :
                teethBrush === "erase" ? "涂抹需要恢复的牙齿区域。" : "沿需要提亮的牙齿涂抹。";
            teethHint.hidden = !teeth.length || (teethTab === "white" && !teethManual());
        }
        healHint.textContent = comparing ? "关闭前后对比后继续修复。" : "用比斑点略大的笔刷，在脸上点一下或短距离涂抹。";
    }

    function controls() {
        $("beauty-empty").hidden = Boolean(source);
        fields.hidden = !source || tool !== "beauty";
        skinFields.hidden = !source || tool === "beauty";
        $("smooth-styles").hidden = smoothStrength.closest("label").hidden = $("smooth-actions").hidden = tool !== "smooth";
        $("whiten-tabs").hidden = $("whiten-strength-row").hidden = $("whiten-actions").hidden = tool !== "whiten";
        $("whiten-tones").hidden = tool !== "whiten" || whitenTab !== "tone";
        $("skin-range").hidden = tool === "heal" || tool === "shine" || tool === "reshape" || tool === "body" || tool === "head" || tool === "mascara" || tool === "teeth" || usesColorBrush();
        $("head-row").hidden = $("head-actions").hidden = tool !== "head";
        if (tool === "head") {
            headStrength.disabled = !editableFaces.length;
            headValue.value = headStrength.value;
            headReset.disabled = !editableFaces.length || !headStrength.valueAsNumber;
            headApply.disabled = !hasDraft();
        }
        $("mascara-controls").hidden = tool !== "mascara";
        if (tool === "mascara") {
            mascaraStrength.closest("label").hidden = mascaraBrush === "erase";
            for (const slider of [mascaraSize, mascaraStrength]) {
                slider.disabled = !eyes.length;
                slider.closest("label").querySelector("output").value = slider.value;
            }
            for (const button of mascaraBrushes) button.setAttribute("aria-pressed", String(button.dataset.mascaraBrush === mascaraBrush));
            mascaraReset.disabled = !mascaraDabs.length;
            mascaraApply.disabled = !hasDraft() || preview.hidden;
        }
        $("contour-controls").hidden = tool !== "contour";
        if (tool === "contour") {
            contourStrength.closest("label").hidden = $("contour-colors").hidden = contourEdit.brush === "erase";
            for (const slider of [contourSize, contourStrength]) slider.closest("label").querySelector("output").value = slider.value;
            for (const button of contourBrushes) button.setAttribute("aria-pressed", String(button.dataset.contourBrush === contourEdit.brush));
            for (const button of contourSwatches) button.setAttribute("aria-pressed", String(button.dataset.contourColor === contourColor.value));
            contourReset.disabled = contourApply.disabled = !hasDraft() || preview.hidden;
        }
        $("lips-controls").hidden = tool !== "lips";
        if (tool === "lips") {
            const erasing = lipsEdit.brush === "erase";
            lipsStrength.closest("label").hidden = lipsBrightness.closest("label").hidden = $("lips-colors").hidden = erasing;
            for (const slider of [lipsSize, lipsStrength, lipsBrightness]) {
                slider.disabled = !lips.length;
                slider.closest("label").querySelector("output").value = slider.value;
            }
            for (const button of lipsBrushes) button.setAttribute("aria-pressed", String(button.dataset.lipsBrush === lipsEdit.brush));
            lipsReset.disabled = lipsApply.disabled = !hasDraft() || preview.hidden;
        }
        $("dye-controls").hidden = tool !== "dye";
        if (tool === "dye") {
            dyeStrength.closest("label").hidden = $("dye-colors").hidden = dyeEdit.brush === "erase";
            for (const slider of [dyeSize, dyeStrength]) {
                slider.disabled = scanningSkin;
                slider.closest("label").querySelector("output").value = slider.value;
            }
            for (const button of dyeBrushes) button.setAttribute("aria-pressed", String(button.dataset.dyeBrush === dyeEdit.brush));
            for (const button of dyeSwatches) button.setAttribute("aria-pressed", String(button.dataset.dyeColor === dyeColor.value));
            dyeReset.disabled = dyeApply.disabled = !hasDraft() || preview.hidden;
        }
        $("recolor-controls").hidden = tool !== "recolor";
        if (tool === "recolor") {
            $("recolor-colors").hidden = recolorEdit.brush === "erase";
            recolorSize.closest("label").querySelector("output").value = recolorSize.value;
            for (const button of recolorBrushes) button.setAttribute("aria-pressed", String(button.dataset.recolorBrush === recolorEdit.brush));
            for (const button of recolorTabs) button.setAttribute("aria-pressed", String(button.dataset.recolorPalette === recolorPalette));
            for (const group of recolorGroups) group.hidden = group.dataset.recolorSwatches !== recolorPalette;
            for (const button of recolorSwatches) button.setAttribute("aria-pressed", String(button.dataset.recolorColor === recolorColor.value));
            recolorReset.disabled = !hasDraft();
            recolorApply.disabled = !hasDraft() || preview.hidden;
        }
        $("teeth-controls").hidden = tool !== "teeth";
        if (tool === "teeth") {
            const manual = teethManual();
            $("teeth-modes").hidden = teethTab !== "white";
            $("teeth-brushes").hidden = teethSize.closest("label").hidden = !manual;
            teethStrength.closest("label").hidden = manual && teethBrush === "erase";
            teethStrength.value = teethEdit[teethStrengthKey()];
            for (const slider of [teethSize, teethStrength]) {
                slider.disabled = !teeth.length;
                slider.closest("label").querySelector("output").value = slider.value;
            }
            for (const button of teethTabs) button.setAttribute("aria-pressed", String(button.dataset.teethTab === teethTab));
            for (const button of teethModes) button.setAttribute("aria-pressed", String(button.dataset.teethMode === teethMode));
            for (const button of teethBrushes) button.setAttribute("aria-pressed", String(button.dataset.teethBrush === teethBrush));
            teethReset.disabled = !teethEdit.auto && !teethEdit.align && !teethEdit.dabs.length && teethEdit.manual === 50 &&
                teethSize.value === teethSize.defaultValue && teethBrush === "paint";
            teethApply.disabled = !hasDraft() || preview.hidden;
        }
        const editingEyes = isEyeTool();
        $("eye-tabs").hidden = tool !== "eyes";
        $("eye-controls").hidden = $("eye-actions").hidden = !editingEyes;
        if (editingEyes) {
            const edit = currentEyeEdit(), manual = edit.mode === "manual";
            $("eye-auto-row").hidden = manual;
            $("eye-radius-row").hidden = $("eye-strength-row").hidden = eyeHint.hidden = !manual;
            eyeAuto.value = edit.auto ?? 0;
            eyeRadius.value = edit.radius;
            eyeStrength.value = edit.strength;
            for (const slider of [eyeAuto, eyeRadius, eyeStrength]) {
                slider.disabled = tool === "circles" ? !darkCircles.length : !eyes.length;
                slider.closest("label").querySelector("output").value = slider.value;
            }
            for (const tab of eyeTabs) tab.setAttribute("aria-pressed", String(tab.dataset.eyeTab === eyeTab));
            const edits = tool === "circles" ? [edit] : [eyeEdits.size, eyeEdits.bright];
            eyeReset.disabled = edits.every(({ auto, dabs, radius, strength }) => !auto && !dabs.length && radius === 25 && strength === 50);
            eyeApply.disabled = !hasDraft();
        }
        $("slim-controls").hidden = $("slim-actions").hidden = tool !== "slim";
        if (tool === "slim") {
            const manual = slimMode === "manual";
            $("slim-auto-row").hidden = manual;
            $("slim-brushes").hidden = $("slim-size-row").hidden = !manual;
            $("slim-strength-row").hidden = !manual || slimBrush === "erase";
            slimAuto.disabled = !editableFaces.length;
            for (const slider of [slimAuto, slimSize, slimStrength]) slider.closest("label").querySelector("output").value = slider.value;
            for (const button of slimBrushes) button.setAttribute("aria-pressed", String(button.dataset.slimBrush === slimBrush));
            slimReset.disabled = !slimStrokes.length && !slimAuto.valueAsNumber && slimSize.value === slimSize.defaultValue &&
                slimStrength.value === slimStrength.defaultValue;
            slimApply.disabled = !hasDraft();
        }
        $("reshape-controls").hidden = $("reshape-actions").hidden = tool !== "reshape";
        if (tool === "reshape") {
            const person = editableFaces[reshapePerson.selectedIndex];
            const sided = reshapeGroups[reshapeGroup][1].some(row => row[2]);
            const scope = sided ? reshapeSide : "all";
            const values = reshapeEdits.get(person)?.[scope];
            $("reshape-person-row").hidden = editableFaces.length < 2;
            $("reshape-side").hidden = !sided;
            for (const tab of reshapeTabs) tab.setAttribute("aria-pressed", String(Number(tab.dataset.reshapeGroup) === reshapeGroup));
            for (const side of reshapeSides) side.setAttribute("aria-pressed", String(side.dataset.reshapeSide === scope));
            for (const [index, group] of reshapePanels.entries()) group.hidden = index !== reshapeGroup;
            for (const row of reshapePanels[reshapeGroup].children) {
                const slider = row.querySelector("input");
                row.hidden = scope !== "all" && row.dataset.sided === "false";
                slider.disabled = !person;
                slider.value = values?.[slider.dataset.reshape] ?? 0;
                row.querySelector("output").value = slider.value;
            }
            reshapeReset.disabled = !reshapeEdits.has(person);
            reshapeApply.disabled = !hasDraft();
        }
        $("shine-controls").hidden = $("shine-actions").hidden = tool !== "shine";
        if (tool === "shine") {
            for (const [key, slider] of Object.entries(shineSliders)) {
                slider.disabled = !skin?.some(region => region.key === key);
                slider.closest("label").querySelector("output").value = slider.value;
            }
            shineReset.disabled = !skin?.length || Object.values(shineSliders).every(slider => slider.value === slider.defaultValue);
            shineApply.disabled = !hasDraft();
        }
        const wrinkleMode = tool === "wrinkle" && skinModes.wrinkle;
        $("wrinkle-auto").hidden = wrinkleMode !== "auto";
        $("wrinkle-manual").hidden = wrinkleMode !== "manual";
        $("wrinkle-actions").hidden = !wrinkleMode;
        if (wrinkleMode) {
            const available = new Set(skin?.map(region => region.key));
            wrinkleSwitch.disabled = !available.size;
            for (const [key, slider] of Object.entries(wrinkleSliders)) {
                slider.disabled = !available.has(key);
                slider.closest("label").querySelector("output").value = slider.value;
            }
            wrinkleStrength.disabled = !available.size;
            wrinkleStrength.closest("label").querySelector("output").value = `${wrinkleStrength.value}%`;
            wrinkleReset.disabled = !mask && !Object.values(wrinkleSliders).some(slider => slider.valueAsNumber) && wrinkleStrength.value === wrinkleStrength.defaultValue;
            wrinkleApply.disabled = !hasDraft();
        }
        $("heal-controls").hidden = $("heal-actions").hidden = tool !== "heal";
        healRadiusValue.value = `${healRadius.value}%`;
        healUndo.disabled = healReset.disabled = healApply.disabled = !healStrokes.length;
        fields.disabled = skinFields.disabled = locked || applying || !sample;
        strengthRow.hidden = !preset;
        reset.disabled = !preset;
        apply.disabled = !preset || !Number(strength.value);
        strengthValue.value = `${strength.value}%`;
        for (const card of cards) card.setAttribute("aria-pressed", String(card.dataset.beauty === preset));
        for (const tab of tabs) tab.setAttribute("aria-pressed", String(tab.dataset.portraitTool === tool));
        for (const button of styles) button.setAttribute("aria-pressed", String(button.dataset.smoothStyle === style));
        for (const button of modes) {
            const mode = button.dataset.smoothMode;
            if (mode === "auto") button.textContent = tool === "slim" ? "自动瘦脸" : "自动";
            const selected = tool === "slim" ? slimMode : editingEyes ? currentEyeEdit().mode : skinModes[tool];
            button.setAttribute("aria-pressed", String(mode === selected));
        }
        for (const button of brushes) button.setAttribute("aria-pressed", String(button.dataset.smoothBrush === brush));
        $("smooth-brush-controls").hidden = skinModes[tool] !== "manual";
        for (const button of whiteTabs) button.setAttribute("aria-pressed", String(button.dataset.whitenTab === whitenTab));
        for (const button of toneCards) button.setAttribute("aria-pressed", String(button.dataset.skinTone === white.color));
        whitenStrength.value = white[whitenTab];
        whitenStrength.setAttribute("aria-label", `${whitenTabs[whitenTab]}强度`);
        whitenValue.value = `${whitenStrength.value}%`;
        whiteTemp.value = white.temperature;
        whitenReset.disabled = !mask && Object.keys(whitenDefaults).every(key => white[key] === whitenDefaults[key]);
        whitenApply.disabled = tool !== "whiten" || !hasDraft();
        smoothValue.value = `${smoothStrength.value}%`;
        radiusValue.value = `${radius.value}%`;
        smoothStatus.textContent = tool === "slim" || !needsFaceScan() ? "" : skinNotice;
        smoothStatus.hidden = !smoothStatus.textContent;
        smoothReset.disabled = !smoothStrength.valueAsNumber && !mask;
        smoothApply.disabled = tool !== "smooth" || !hasDraft();
        compareChanged(frame.classList.contains("comparing"));
    }

    function showPreview(shown, resized = false) {
        if (preview.hidden === !shown && !resized) return;
        preview.hidden = !shown;
        previewChanged();
    }

    function readMask() {
        if (!maskChanged) return;
        maskChanged = false;
        const data = mask.getContext("2d").getImageData(0, 0, mask.width, mask.height).data;
        const selected = tool === "wrinkle" ? wrinkleTools.wrinklesSelected(skin, mask.width, data) :
            skinTools.skinSelected(skin, mask.width, data);
        maskPixels = selected ? data : null;
    }

    async function scanSkin() {
        if (!needsFaceScan() || !sample || scanningSkin || skinTool === tool) return;
        const current = photo, currentSample = sample;
        skin = skinTool = null;
        scanningSkin = true;
        skinNotice = tool === "shine" ? "正在识别脸部和头发高光…" :
            usesEyes() ? "正在定位眼睛…" : tool === "teeth" ? "正在识别可见牙齿…" : tool === "lips" ? "正在定位嘴唇…" : tool === "dye" ? "正在定位需要保护的脸部…" : usesFaceGeometry() ? "正在定位人脸五官…" : "正在识别面部皮肤…";
        try {
            if (!faces) {
                skinTools ??= await import("./portrait-skin.js");
                if (currentSample !== sample) return;
                const found = await skinTools.detectFaces(current);
                if (currentSample !== sample) return;
                faces = found;
            }
            while ((tool === "wrinkle" && !wrinkleTools) || (tool === "shine" && !shineTools)) {
                if (tool === "wrinkle") wrinkleTools = await import("./portrait-wrinkle.js");
                else shineTools = await import("./portrait-shine.js");
                if (currentSample !== sample) return;
            }
            if (!needsFaceScan()) return;
            if (usesFaceGeometry()) {
                editableFaces = faces.filter(face => Math.hypot((face[234].x - face[454].x) * preview.width,
                    (face[234].y - face[454].y) * preview.height) >= 8).sort((a, b) => a[1].x - b[1].x);
                if (tool === "reshape") reshapePerson.replaceChildren(...editableFaces.map((_, index) => new Option(`人脸 ${index + 1}`)));
            } else if (tool === "dye") {
                dyeClips = skinTools.hairFaceClips(faces, preview.width, preview.height);
            } else if (tool === "lips") {
                lips = skinTools.sampleLips(faces, preview.width, preview.height);
            } else if (tool === "teeth") {
                teeth = sampleTeeth(currentSample.pixels, skinTools.mouthOutlines(faces));
            } else if (usesEyes()) {
                eyes = locateEyes(faces, preview.width, preview.height);
                if (tool === "circles") darkCircles = sampleDarkCircles(currentSample.pixels, eyes);
            } else {
                skin = tool === "wrinkle" ? [...wrinkleTools.sampleWrinkles(current, preview.width, preview.height, faces)] :
                    tool === "shine" ? shineTools.sampleShine(current, preview.width, preview.height, faces) :
                        [...skinTools.sampleSkin(current, preview.width, preview.height, faces, true, tool)];
            }
            skinTool = tool;
            const hasRegions = tool === "dye" ? true : tool === "lips" ? lips.length : tool === "teeth" ? teeth.length : tool === "circles" ? darkCircles.length : usesEyes() ? eyes.length : usesFaceGeometry() ? editableFaces.length : skin.length;
            skinNotice = hasRegions ? "" : tool === "slim" ? "未识别到人脸，可以切换到手动塑形。" : tool === "circles" && eyes.length ? "当前图片没有识别到可淡化的眼下阴影。" :
                tool === "lips" ? "未识别到可上色的嘴唇。" : tool === "teeth" ? "未识别到清楚露出的牙齿。" : usesEyes() ? "未识别到可调整的眼睛，已保留原图。" : tool === "wrinkle" && faces.length ? "当前图片没有识别到可淡化的纹路。" :
                tool === "shine" && faces.length ? "当前图片没有识别到可减淡的油光。" :
                "未识别到可处理的面部区域，已保留原图。";
        } catch {
            if (currentSample !== sample) return;
            skinNotice = tool === "dye" ? "可沿发丝手动涂抹。" : "面部识别不可用，请刷新页面后重试。";
        } finally {
            if (currentSample === sample) scanningSkin = false;
        }
        if (tool !== "beauty") refresh();
    }

    function shineStrengths() {
        return { hair: shineSliders.hair.valueAsNumber, face: shineSliders.face.valueAsNumber };
    }

    function applyHead(output) {
        return shrinkHeads(output, editableFaces, headStrength.valueAsNumber / 100);
    }

    function applySlim(output) {
        const auto = slimFaces(output, editableFaces, slimAuto.valueAsNumber / 100);
        return warpPortraitBrush(output, slimStrokes) || auto;
    }

    function applyReshape(output) {
        let changed = false;
        for (const [person, edits] of reshapeEdits) changed = reshapeFace(output, person, edits) || changed;
        return changed;
    }

    function applySkin(output, regions, selection) {
        if (tool === "shine") return shineTools.reduceShine(output, regions, shineStrengths());
        const { data, width } = output;
        if (tool === "smooth") {
            skinTools.smoothSkin(data, width, regions, smoothStrength.valueAsNumber / 100, style === "texture", selection);
            return;
        }
        if (tool === "wrinkle") {
            const manual = skinModes.wrinkle === "manual";
            const strengths = Object.fromEntries(Object.entries(wrinkleSliders).map(([key, slider]) => [key,
                manual ? wrinkleStrength.valueAsNumber : slider.valueAsNumber]));
            return wrinkleTools.softenWrinkles(data, width, regions, strengths, selection);
        }
        const [, lift, red, green, blue, desaturate] = skinTones[white.color];
        const temperature = white.temperature * 0.12;
        skinTools.whitenSkin(data, width, regions, {
            even: white.even / 100,
            tone: white.tone / 100,
            texture: white.texture / 100,
            lift, red: red + temperature, green, blue: blue - temperature, desaturate,
        }, selection);
    }

    function freshPreview() {
        const { data, width, height } = sample.pixels;
        return new ImageData(new Uint8ClampedArray(data), width, height);
    }

    function replayHealing(output, regions) {
        let changed = false;
        for (const line of healStrokes) {
            for (const dab of line) {
                if (healSpot(output, regions, dab)) changed = true;
            }
        }
        return changed;
    }

    function refresh() {
        controls();
        cancelAnimationFrame(painting);
        if (!hasDraft() && !maskChanged) {
            showPreview(false);
            return;
        }
        painting = requestAnimationFrame(() => {
            readMask();
            controls();
            if (hasDraft()) {
                const output = tool === "heal" ? healPreview : freshPreview();
                if (tool === "body") {
                    const previousHeight = preview.height;
                    const changed = body.render(output, preview);
                    body.apply.disabled = !changed;
                    showPreview(changed, preview.height !== previousHeight);
                    return;
                }
                if (tool === "beauty") {
                    beautify(sample, output.data, preset, strength.valueAsNumber / 100);
                } else if (tool === "reshape") {
                    const changed = applyReshape(output);
                    reshapeApply.disabled = !changed;
                    if (!changed) { showPreview(false); return; }
                } else if (tool === "head") {
                    const changed = applyHead(output);
                    headApply.disabled = !changed;
                    if (!changed) { showPreview(false); return; }
                } else if (tool === "slim") {
                    const changed = applySlim(output);
                    slimApply.disabled = !changed;
                    if (!changed) { showPreview(false); return; }
                } else if (tool === "contour") {
                    const changed = applyContour(output, contourEdit.layer);
                    contourReset.disabled = contourApply.disabled = !changed;
                    if (!changed) { showPreview(false); return; }
                } else if (matchesSourceColor()) {
                    const changed = applyHairDye(output, colorEdit().layer);
                    if (tool === "dye") dyeReset.disabled = dyeApply.disabled = !changed;
                    else recolorApply.disabled = !changed;
                    if (!changed) { showPreview(false); return; }
                } else if (tool === "lips") {
                    const changed = applyLipColor(output, lipsEdit.layer, lips, lipsBrightness.valueAsNumber);
                    lipsReset.disabled = lipsApply.disabled = !changed;
                    if (!changed) { showPreview(false); return; }
                } else if (tool === "teeth") {
                    const changed = renderTeeth(output, teeth);
                    teethApply.disabled = !changed;
                    if (!changed) { showPreview(false); return; }
                } else if (tool === "mascara") {
                    const changed = applyMascara(output, eyes, mascaraDabs);
                    mascaraApply.disabled = !changed;
                    if (!changed) { showPreview(false); return; }
                } else if (isEyeTool()) {
                    const changed = tool === "eyes" ? refineEyes(output, eyes, eyeEdits) : reduceDarkCircles(output, darkCircles, eyeEdits.circles);
                    eyeApply.disabled = !changed;
                    if (!changed) { showPreview(false); return; }
                } else if (tool !== "heal") {
                    const changed = applySkin(output, skin, skinModes[tool] === "manual" ? maskPixels : null);
                    if (changed === false) {
                        showPreview(false);
                        (tool === "shine" ? shineApply : wrinkleApply).disabled = true;
                        return;
                    }
                }
                preview.getContext("2d").putImageData(output, 0, 0);
                showPreview(true);
            } else showPreview(false);
        });
    }

    function stopStroke() {
        const active = stroke;
        stroke = null;
        if (active && frame.hasPointerCapture(active.id)) frame.releasePointerCapture(active.id);
    }

    function clearMask() {
        stopStroke();
        mask = maskPixels = null;
        maskChanged = false;
    }

    function clearHealing() {
        stopStroke();
        healStrokes.length = 0;
        healPreview = null;
    }

    function resetEyes(defaults = false) {
        stopStroke();
        for (const [key, edit] of Object.entries(eyeEdits)) {
            edit.auto = defaults ? (key === "bright" ? null : 50) : 0;
            edit.radius = 25;
            edit.strength = 50;
            edit.dabs = [];
            if (defaults) edit.mode = "auto";
        }
        if (defaults) eyeTab = "size";
    }
    resetEyes(true);

    function resetColorBrush(edit, defaults = false) {
        stopStroke();
        edit.strokes.length = 0;
        edit.layer = null;
        if (defaults) {
            edit.brush = "paint";
            edit.size.value = edit.size.defaultValue;
            edit.color.value = edit.color.defaultValue;
            if (edit.strength) edit.strength.value = edit.strength.defaultValue;
        }
    }

    function selectLipColor(button) {
        for (const swatch of lipsSwatches) swatch.setAttribute("aria-pressed", String(swatch === button));
        lipsCustom.setAttribute("aria-expanded", String(!button));
        $("lips-custom-colors").hidden = Boolean(button);
        lipsMarker.hidden = true;
        if (button) lipsColor.value = button.dataset.lipsColor;
    }
    selectLipColor(lipsSwatches[0]);

    function resetLips() {
        lips = [];
        resetColorBrush(lipsEdit, true);
        lipsBrightness.value = lipsBrightness.defaultValue;
        selectLipColor(lipsSwatches[0]);
    }

    function resetDye() {
        resetColorBrush(dyeEdit, true);
        dyeClips = [];
    }

    function resetRecolor() {
        resetColorBrush(recolorEdit, true);
        recolorPalette = "皮肤";
    }

    function resetMascara() {
        stopStroke();
        mascaraDabs.length = 0;
        mascaraBrush = "paint";
        mascaraSize.value = mascaraSize.defaultValue;
        mascaraStrength.value = mascaraStrength.defaultValue;
    }

    function resetSlim(defaults = false) {
        stopStroke();
        slimStrokes.length = 0;
        slimAuto.value = defaults ? slimAuto.defaultValue : "0";
        slimSize.value = slimSize.defaultValue;
        slimStrength.value = slimStrength.defaultValue;
        slimBrush = "push";
        if (defaults) slimMode = "auto";
    }

    function resetTeeth(defaults = false) {
        stopStroke();
        teethEdit.auto = teethEdit.align = 0;
        teethEdit.manual = 50;
        teethEdit.dabs.length = 0;
        teethSize.value = teethSize.defaultValue;
        teethBrush = "paint";
        if (defaults) {
            teeth = [];
            teethTab = "white";
            teethMode = "auto";
        }
    }

    function brushSize() {
        if (tool === "teeth") return Math.max(1, Math.min(preview.width, preview.height) * (0.002 + teethSize.valueAsNumber / 2000));
        if (tool === "slim") return Math.max(1, Math.min(preview.width, preview.height) * (0.006 + slimSize.valueAsNumber / 900));
        if (tool === "contour") return Math.max(1, Math.min(preview.width, preview.height) * (0.005 + contourSize.valueAsNumber / 650));
        if (matchesSourceColor()) return Math.max(1, Math.min(preview.width, preview.height) * (0.006 + colorEdit().size.valueAsNumber / 900));
        if (tool === "lips") return Math.max(1, Math.min(preview.width, preview.height) * (0.003 + lipsSize.valueAsNumber / 1500));
        if (tool === "mascara") return Math.max(1, Math.min(preview.width, preview.height) * (0.004 + mascaraSize.valueAsNumber / 1300));
        if (isEyeTool()) return Math.max(1, Math.min(preview.width, preview.height) * eyeRadius.valueAsNumber / 800);
        const slider = tool === "heal" ? healRadius : radius;
        return Math.max(1, Math.min(preview.width, preview.height) * slider.valueAsNumber / 200);
    }

    function brushPoint(event) {
        const { left, top, width, height } = (preview.hidden ? photo : preview).getBoundingClientRect();
        const x = (event.clientX - left) * preview.width / width;
        const y = (event.clientY - top) * preview.height / height;
        return { x: Math.max(0, Math.min(preview.width, x)), y: Math.max(0, Math.min(preview.height, y)) };
    }

    function moveCursor(event) {
        const { left, top, width, height } = frame.getBoundingClientRect();
        const x = event.clientX - left, y = event.clientY - top;
        const inside = x >= 0 && x <= width && y >= 0 && y <= height;
        frame.classList.toggle("smooth-cursor", inside && event.pointerType !== "touch");
        if (!inside) return;
        const image = (preview.hidden ? photo : preview).getBoundingClientRect();
        frame.style.setProperty("--smooth-x", `${x}px`);
        frame.style.setProperty("--smooth-y", `${y}px`);
        const size = stroke?.size ?? brushSize();
        frame.style.setProperty("--smooth-size", `${2 * size * image.width / preview.width}px`);
    }

    function drawTo(point) {
        const context = mask.getContext("2d");
        const { last, size } = stroke;
        const distance = Math.hypot(point.x - last.x, point.y - last.y);
        const steps = Math.max(1, Math.ceil(distance / (size * 0.5)));
        for (let step = 1; step <= steps; step++) {
            const x = last.x + (point.x - last.x) * step / steps;
            const y = last.y + (point.y - last.y) * step / steps;
            const edge = context.createRadialGradient(x, y, size * 0.60, x, y, size);
            edge.addColorStop(0, "#fff");
            edge.addColorStop(1, "transparent");
            context.fillStyle = edge;
            context.fillRect(x - size, y - size, size * 2, size * 2);
        }
        stroke.last = point;
        maskChanged = true;
        refresh();
    }

    function repairTo(point) {
        const { last, size, dabs } = stroke;
        const distance = Math.hypot(point.x - last.x, point.y - last.y);
        const radius = size / Math.min(preview.width, preview.height);
        const spacing = size * 0.5;
        let changed = false;
        for (; stroke.next <= distance; stroke.next += spacing) {
            const t = distance ? stroke.next / distance : 0;
            const dab = {
                x: (last.x + (point.x - last.x) * t) / preview.width,
                y: (last.y + (point.y - last.y) * t) / preview.height,
                radius,
            };
            if (!healSpot(healPreview, skin, dab)) continue;
            if (!dabs.length) healStrokes.push(dabs);
            dabs.push(dab);
            changed = true;
        }
        stroke.next -= distance;
        stroke.last = point;
        if (changed) refresh();
    }

    function paintRetouchTo(point) {
        const { last, size, amount, dabs, erase } = stroke;
        const distance = Math.hypot(point.x - last.x, point.y - last.y);
        const radius = size / Math.min(preview.width, preview.height);
        const spacing = size * (erase ? 0.38 : 0.65);
        let changed = false;
        for (; stroke.next <= distance; stroke.next += spacing) {
            const t = distance ? stroke.next / distance : 0;
            const x = last.x + (point.x - last.x) * t;
            const y = last.y + (point.y - last.y) * t;
            const withinRegion = tool === "teeth" ? teeth.some(region => x >= region.x - size && x <= region.x + region.w + size &&
                y >= region.y - size && y <= region.y + region.h + size) :
                eyes.some(eye => Math.hypot(eye.x - x, eye.y - y) < eye.length + size);
            if (!withinRegion) continue;
            dabs.push({ x: x / preview.width, y: y / preview.height, radius, amount, erase });
            changed = true;
        }
        stroke.next -= distance;
        stroke.last = point;
        if (changed) refresh();
    }

    function paintColorTo(point) {
        const { line, last, size } = stroke;
        const distance = Math.hypot(point.x - last.x, point.y - last.y);
        const first = line.dabs.length;
        for (; stroke.next <= distance; stroke.next += size / 3) {
            const t = distance ? stroke.next / distance : 0;
            line.dabs.push({ x: (last.x + (point.x - last.x) * t) / preview.width,
                y: (last.y + (point.y - last.y) * t) / preview.height });
        }
        stroke.next -= distance;
        stroke.last = point;
        if (first === line.dabs.length) return;
        const layer = colorEdit().layer;
        if (matchesSourceColor() && !line.erase) paintHairDabs(layer, line, sample.pixels, tool === "dye" ? dyeClips : [], first);
        else paintColorDabs(layer, line, first);
        refresh();
    }

    function shapeTo({ x, y }) {
        const line = stroke.line, last = line.points.at(-1);
        const point = { x: x / preview.width, y: y / preview.height };
        if (!last) {
            line.points.push(point);
            if (!line.erase) return;
        } else {
            if (point.x === last.x && point.y === last.y) return;
            line.points.push(point);
        }
        if (line.points.length === (line.erase ? 1 : 2)) slimStrokes.push(line);
        refresh();
    }

    frame.addEventListener("pointerdown", event => {
        if (!event.isPrimary || event.button !== 0 || stroke || !frame.classList.contains("smooth-brushing")) return;
        if (isEyeTool() && !eyeStrength.valueAsNumber) return;
        if (tool === "teeth" && (teethBrush === "erase" ? !teethEdit.dabs.length : !teethEdit.manual)) return;
        if (usesColorBrush()) {
            const edit = colorEdit();
            if (edit.brush === "erase" ? !edit.layer || preview.hidden : edit.strength?.valueAsNumber === 0) return;
        }
        if (tool === "mascara" && (mascaraBrush === "erase" ? !mascaraDabs.length : !mascaraStrength.valueAsNumber)) return;
        if (tool === "slim" && (slimBrush === "erase" ? !slimStrokes.length : !slimStrength.valueAsNumber)) return;
        if (tool !== "heal" && tool !== "slim" && tool !== "teeth" && !usesColorBrush() && !usesEyes()) {
            if (brush === "erase" && !mask) return;
            if (!mask) {
                mask = canvasFor(preview.width, preview.height);
                mask.getContext("2d", { willReadFrequently: true });
            }
            mask.getContext("2d", { willReadFrequently: true }).globalCompositeOperation = brush === "erase" ? "destination-out" : "source-over";
        }
        event.stopPropagation();
        event.preventDefault();
        frame.setPointerCapture(event.pointerId);
        const point = brushPoint(event);
        stroke = { id: event.pointerId, size: brushSize(), last: point };
        if (tool === "heal") {
            status.textContent = "";
            healPreview ??= freshPreview();
            stroke.dabs = [];
            stroke.next = 0;
            repairTo(point);
        } else if (usesColorBrush()) {
            status.textContent = "";
            const edit = colorEdit();
            edit.layer ??= canvasFor(preview.width, preview.height).getContext("2d", { willReadFrequently: true });
            const erase = edit.brush === "erase";
            // Spaced dabs build up to the selected opacity along a stroke.
            const maxOpacity = matchesSourceColor() ? 0.85 : 0.55;
            const strength = edit.strength?.valueAsNumber ?? 100;
            const opacity = erase ? 1 : 1 - (1 - maxOpacity * strength / 100) ** (1 / 3);
            stroke.line = { dabs: [], color: edit.color.value, erase, opacity, radius: stroke.size / Math.min(preview.width, preview.height) };
            edit.strokes.push(stroke.line);
            stroke.next = 0;
            paintColorTo(point);
        } else if (tool === "teeth") {
            status.textContent = "";
            stroke.dabs = teethEdit.dabs;
            stroke.erase = teethBrush === "erase";
            stroke.amount = stroke.erase ? 1 : teethEdit.manual / 100;
            stroke.next = 0;
            paintRetouchTo(point);
        } else if (usesEyes()) {
            status.textContent = "";
            const mascara = tool === "mascara";
            stroke.dabs = mascara ? mascaraDabs : currentEyeEdit().dabs;
            stroke.erase = mascara && mascaraBrush === "erase";
            stroke.amount = stroke.erase ? 1 : (mascara ? mascaraStrength : eyeStrength).valueAsNumber / 100;
            stroke.next = 0;
            paintRetouchTo(point);
        } else if (tool === "slim") {
            status.textContent = "";
            stroke.line = { points: [], radius: stroke.size / Math.min(preview.width, preview.height),
                amount: slimStrength.valueAsNumber / 100, erase: slimBrush === "erase" };
            shapeTo(point);
        } else drawTo(point);
    });
    frame.addEventListener("pointermove", event => {
        if (!frame.classList.contains("smooth-brushing")) return;
        moveCursor(event);
        if (stroke?.id !== event.pointerId) return;
        const point = brushPoint(event);
        if (tool === "heal") repairTo(point);
        else if (usesColorBrush()) paintColorTo(point);
        else if (usesEyes() || tool === "teeth") paintRetouchTo(point);
        else if (tool === "slim") shapeTo(point);
        else drawTo(point);
    });
    frame.addEventListener("pointerleave", () => frame.classList.remove("smooth-cursor"));
    frame.addEventListener("lostpointercapture", event => { if (stroke?.id === event.pointerId) stroke = null; });

    function setSource(entry, image) {
        if (!visible) entry = undefined;
        if (entry !== source) {
            source = entry;
            revision++;
            sample = photo = null;
            faces = skin = skinTool = null;
            editableFaces = [];
            reshapeEdits.clear();
            eyes = darkCircles = [];
            resetEyes(true);
            resetMascara();
            resetColorBrush(contourEdit, true);
            resetLips();
            resetDye();
            resetRecolor();
            resetTeeth(true);
            resetSlim(true);
            headStrength.value = headStrength.defaultValue;
            body.reset(true);
            scanningSkin = false;
            skinNotice = "";
            clearMask();
            clearHealing();
            resetWrinkles();
            resetShine();
            smoothStrength.value = "50";
            white = { ...whitenDefaults };
            brush = "paint";
            preview.width = preview.height = 1;
            preset = "";
            strength.value = "100";
            status.textContent = entry ? "正在读取图片…" : "";
            refresh();
        }
        if (!entry || sample || !image?.complete || image.src !== entry.url) return;
        if (!image.naturalWidth) {
            status.textContent = "无法读取当前图片。";
            return;
        }
        try {
            const { naturalWidth: width, naturalHeight: height } = image;
            const scale = Math.min(1, 900 / Math.max(width, height));
            preview.width = Math.max(1, Math.round(width * scale));
            preview.height = Math.max(1, Math.round(height * scale));
            const thumbnail = samplePortrait(image, canvasFor(thumbnailWidth, thumbnailHeight), true);
            for (const card of cards) {
                const output = new ImageData(new Uint8ClampedArray(thumbnail.pixels.data), thumbnailWidth, thumbnailHeight);
                beautify(thumbnail, output.data, card.dataset.beauty, 1);
                card.querySelector("canvas").getContext("2d").putImageData(output, 0, 0);
            }
            sample = samplePortrait(image, preview);
            photo = image;
            scanSkin();
            status.textContent = "";
        } catch {
            status.textContent = "无法读取当前图片。";
        }
        refresh();
    }

    for (const tab of tabs) tab.onclick = () => {
        if (tool === tab.dataset.portraitTool) return;
        if (tool === "body" && sample && preview.height !== sample.pixels.height) {
            showPreview(false);
            preview.height = sample.pixels.height;
        }
        tool = tab.dataset.portraitTool;
        revision++;
        preset = "";
        strength.value = "100";
        smoothStrength.value = "50";
        white = { ...whitenDefaults };
        clearMask();
        clearHealing();
        resetWrinkles();
        resetShine();
        reshapeEdits.clear();
        eyes = darkCircles = [];
        resetEyes(true);
        resetMascara();
        resetColorBrush(contourEdit, true);
        resetLips();
        resetDye();
        resetRecolor();
        skinTool = null;
        resetTeeth(true);
        resetSlim(true);
        body.reset(true);
        reshapeGroup = 1;
        reshapeSide = "all";
        brush = "paint";
        scanSkin();
        status.textContent = "";
        refresh();
    };
    for (const button of styles) button.onclick = () => { style = button.dataset.smoothStyle; refresh(); };
    for (const button of modes) button.onclick = () => {
        const mode = button.dataset.smoothMode;
        if (isEyeTool()) {
            stopStroke();
            currentEyeEdit().mode = mode;
        } else if (tool === "slim") {
            stopStroke();
            slimMode = mode;
        } else skinModes[tool] = mode;
        refresh();
    };
    for (const button of slimBrushes) button.onclick = () => {
        stopStroke();
        slimBrush = button.dataset.slimBrush;
        controls();
    };
    headStrength.oninput = refresh;
    headReset.onclick = () => {
        headStrength.value = "0";
        refresh();
    };
    slimAuto.oninput = refresh;
    slimSize.oninput = slimStrength.oninput = controls;
    slimReset.onclick = () => {
        resetSlim();
        status.textContent = "";
        refresh();
    };
    for (const tab of eyeTabs) tab.onclick = () => {
        stopStroke();
        eyeTab = tab.dataset.eyeTab;
        eyeEdits[eyeTab].auto ??= 50;
        refresh();
    };
    eyeAuto.oninput = () => { currentEyeEdit().auto = eyeAuto.valueAsNumber; refresh(); };
    eyeRadius.oninput = () => { currentEyeEdit().radius = eyeRadius.valueAsNumber; controls(); };
    eyeStrength.oninput = () => { currentEyeEdit().strength = eyeStrength.valueAsNumber; controls(); };
    for (const button of contourBrushes) button.onclick = () => {
        stopStroke();
        contourEdit.brush = button.dataset.contourBrush;
        controls();
    };
    for (const button of contourSwatches) button.onclick = () => {
        contourColor.value = button.dataset.contourColor;
        controls();
    };
    contourSize.oninput = contourStrength.oninput = contourColor.oninput = controls;
    contourReset.onclick = () => {
        resetColorBrush(contourEdit);
        status.textContent = "";
        refresh();
    };
    for (const button of lipsBrushes) button.onclick = () => {
        stopStroke();
        lipsEdit.brush = button.dataset.lipsBrush;
        controls();
    };
    for (const button of lipsSwatches) button.onclick = () => selectLipColor(button);
    lipsCustom.onclick = () => selectLipColor();
    lipsColor.oninput = () => { lipsMarker.hidden = true; };
    function pickLipColor(event) {
        const area = lipsSpectrum.getBoundingClientRect();
        const x = unit((event.clientX - area.left) / area.width), y = unit((event.clientY - area.top) / area.height);
        const lightness = 1 - y;
        lipsColor.value = "#" + [0, 8, 4].map(offset => {
            const k = (offset + x * 12) % 12;
            const channel = lightness - Math.min(lightness, 1 - lightness) * Math.max(-1, Math.min(k - 3, 9 - k, 1));
            return Math.round(channel * 255).toString(16).padStart(2, "0");
        }).join("");
        lipsMarker.style.left = `${x * 100}%`;
        lipsMarker.style.top = `${y * 100}%`;
        lipsMarker.hidden = false;
    }
    lipsSpectrum.onpointerdown = event => {
        if (event.button !== 0 || !event.isPrimary) return;
        lipsSpectrum.setPointerCapture(event.pointerId);
        pickLipColor(event);
    };
    lipsSpectrum.onpointermove = event => {
        if (lipsSpectrum.hasPointerCapture(event.pointerId)) pickLipColor(event);
    };
    lipsSize.oninput = lipsStrength.oninput = controls;
    lipsBrightness.oninput = refresh;
    lipsReset.onclick = () => {
        resetColorBrush(lipsEdit);
        lipsBrightness.value = lipsBrightness.defaultValue;
        status.textContent = "";
        refresh();
    };
    for (const button of recolorBrushes) button.onclick = () => {
        stopStroke();
        recolorEdit.brush = button.dataset.recolorBrush;
        controls();
    };
    for (const button of recolorTabs) button.onclick = () => {
        const palette = button.dataset.recolorPalette;
        if (recolorPalette === palette) return;
        stopStroke();
        recolorPalette = palette;
        recolorColor.value = recolorPalettes[palette][0][1];
        controls();
    };
    for (const button of recolorSwatches) button.onclick = () => {
        recolorColor.value = button.dataset.recolorColor;
        controls();
    };
    recolorSize.oninput = recolorColor.oninput = controls;
    recolorReset.onclick = () => {
        resetColorBrush(recolorEdit);
        status.textContent = "";
        refresh();
    };

    for (const button of teethTabs) button.onclick = () => {
        stopStroke();
        teethTab = button.dataset.teethTab;
        refresh();
    };
    for (const button of teethModes) button.onclick = () => {
        stopStroke();
        teethMode = button.dataset.teethMode;
        refresh();
    };
    for (const button of teethBrushes) button.onclick = () => {
        stopStroke();
        teethBrush = button.dataset.teethBrush;
        controls();
    };
    teethSize.oninput = controls;
    teethStrength.oninput = () => {
        teethEdit[teethStrengthKey()] = teethStrength.valueAsNumber;
        refresh();
    };
    teethReset.onclick = () => {
        resetTeeth();
        status.textContent = "";
        refresh();
    };

    for (const button of dyeBrushes) button.onclick = () => {
        stopStroke();
        dyeEdit.brush = button.dataset.dyeBrush;
        controls();
    };
    for (const button of dyeSwatches) button.onclick = () => {
        dyeColor.value = button.dataset.dyeColor;
        controls();
    };
    dyeSize.oninput = dyeStrength.oninput = dyeColor.oninput = controls;
    dyeReset.onclick = () => {
        resetColorBrush(dyeEdit);
        status.textContent = "";
        refresh();
    };
    for (const button of mascaraBrushes) button.onclick = () => {
        stopStroke();
        mascaraBrush = button.dataset.mascaraBrush;
        controls();
    };
    mascaraSize.oninput = mascaraStrength.oninput = controls;
    mascaraReset.onclick = () => {
        resetMascara();
        status.textContent = "";
        refresh();
    };
    eyeReset.onclick = () => {
        resetEyes();
        status.textContent = "";
        refresh();
    };
    for (const button of whiteTabs) button.onclick = () => { whitenTab = button.dataset.whitenTab; refresh(); };
    for (const button of toneCards) button.onclick = () => {
        white.color = button.dataset.skinTone;
        if (white.color === "原肤色") white.temperature = 0;
        refresh();
    };
    whitenStrength.oninput = () => { white[whitenTab] = whitenStrength.valueAsNumber; refresh(); };
    whiteTemp.oninput = () => { white.temperature = whiteTemp.valueAsNumber; refresh(); };
    whitenReset.onclick = () => {
        clearMask();
        white = { ...whitenDefaults };
        brush = "paint";
        status.textContent = "";
        refresh();
    };
    for (const button of brushes) button.onclick = () => { brush = button.dataset.smoothBrush; controls(); };
    radius.oninput = controls;
    smoothStrength.oninput = refresh;
    smoothReset.onclick = () => {
        clearMask();
        smoothStrength.value = "0";
        brush = "paint";
        status.textContent = "";
        refresh();
    };

    for (const card of cards) card.onclick = () => {
        preset = card.dataset.beauty;
        status.textContent = "";
        refresh();
    };
    strength.oninput = refresh;
    reset.onclick = () => {
        preset = "";
        strength.value = "100";
        status.textContent = "";
        refresh();
    };
    healRadius.oninput = controls;
    healUndo.onclick = () => {
        stopStroke();
        healStrokes.pop();
        healPreview = healStrokes.length ? freshPreview() : null;
        if (healPreview) replayHealing(healPreview, skin);
        status.textContent = "";
        refresh();
    };
    healReset.onclick = () => {
        clearHealing();
        status.textContent = "";
        refresh();
    };
    function resetWrinkles() {
        for (const slider of Object.values(wrinkleSliders)) slider.value = "0";
        wrinkleSwitch.checked = false;
        wrinkleStrength.value = wrinkleStrength.defaultValue;
    }
    wrinkleSwitch.onchange = () => {
        for (const [key, slider] of Object.entries(wrinkleSliders)) {
            slider.value = wrinkleSwitch.checked && !slider.disabled ? wrinklePreset[key] : 0;
        }
        refresh();
    };
    for (const slider of Object.values(wrinkleSliders)) slider.oninput = () => {
        wrinkleSwitch.checked = Object.entries(wrinkleSliders).every(([key, input]) => input.disabled || input.valueAsNumber === wrinklePreset[key]);
        refresh();
    };
    wrinkleStrength.oninput = refresh;
    wrinkleReset.onclick = () => {
        clearMask();
        resetWrinkles();
        brush = "paint";
        status.textContent = "";
        refresh();
    };
    function resetShine() {
        for (const slider of Object.values(shineSliders)) slider.value = slider.defaultValue;
    }
    for (const slider of Object.values(shineSliders)) slider.oninput = refresh;
    shineReset.onclick = () => {
        resetShine();
        status.textContent = "";
        refresh();
    };
    for (const tab of reshapeTabs) tab.onclick = () => { reshapeGroup = Number(tab.dataset.reshapeGroup); refresh(); };
    for (const side of reshapeSides) side.onclick = () => { reshapeSide = side.dataset.reshapeSide; refresh(); };
    reshapePerson.onchange = refresh;
    for (const slider of panel.querySelectorAll("[data-reshape]")) slider.oninput = () => {
        const person = editableFaces[reshapePerson.selectedIndex];
        if (!person) return;
        const edits = reshapeEdits.get(person) ?? { all: {}, left: {}, right: {} };
        const scope = reshapeGroups[reshapeGroup][1].some(row => row[2]) ? reshapeSide : "all";
        const values = edits[scope];
        if (slider.valueAsNumber) values[slider.dataset.reshape] = slider.valueAsNumber;
        else delete values[slider.dataset.reshape];
        if (Object.values(edits).some(values => Object.keys(values).length)) reshapeEdits.set(person, edits);
        else reshapeEdits.delete(person);
        status.textContent = "";
        refresh();
    };
    reshapeReset.onclick = () => {
        reshapeEdits.delete(editableFaces[reshapePerson.selectedIndex]);
        status.textContent = "";
        refresh();
    };
    apply.onclick = smoothApply.onclick = whitenApply.onclick = healApply.onclick = wrinkleApply.onclick = shineApply.onclick = reshapeApply.onclick = eyeApply.onclick = mascaraApply.onclick = contourApply.onclick = lipsApply.onclick = dyeApply.onclick = teethApply.onclick = recolorApply.onclick = slimApply.onclick = headApply.onclick = body.apply.onclick = async () => {
        const entry = source, version = revision, activeTool = tool;
        const label = activeTool === "recolor" ? "局部变色" : activeTool === "teeth" ? "牙齿精修" : activeTool === "dye" ? "染发" : activeTool === "lips" ? "唇彩" : activeTool === "contour" ? "修容笔" :
            activeTool === "mascara" ? "睫毛膏" : activeTool === "head" ? "小头" : activeTool === "body" ? "增高塑形" : activeTool === "slim" ? "瘦脸瘦身" : activeTool === "circles" ? "祛黑眼圈" : activeTool === "eyes" ? "眼部精修" : activeTool === "reshape" ? "面部重塑" : activeTool === "shine" ? "去油光" : activeTool === "wrinkle" ? "祛皱" : activeTool === "heal" ? "祛痘祛斑" : activeTool === "whiten" ? "美白" : activeTool === "smooth" ?
            `磨皮 · ${style === "classic" ? "经典" : "质感"}` : `美颜 · ${preset}`;
        readMask();
        if (!hasDraft()) { refresh(); return; }
        applying = true;
        status.textContent = "正在保存图片…";
        controls();
        try {
            const { naturalWidth: width, naturalHeight: height } = photo;
            const canvas = canvasFor(width, height);
            const context = canvas.getContext("2d", { willReadFrequently: true });
            if (activeTool === "body") {
                context.drawImage(photo, 0, 0);
                if (!body.render(context.getImageData(0, 0, width, height), canvas)) {
                    status.textContent = "当前范围没有可应用的变形。";
                    return;
                }
            } else if (usesColorBrush()) {
                const edit = colorEdit();
                const layer = canvasFor(width, height).getContext("2d", { willReadFrequently: true });
                context.drawImage(photo, 0, 0);
                const output = context.getImageData(0, 0, width, height);
                const clips = activeTool === "dye" && faces?.length ? skinTools.hairFaceClips(faces, width, height) : [];
                for (const line of edit.strokes) {
                    if (matchesSourceColor() && !line.erase) paintHairDabs(layer, line, output, clips);
                    else paintColorDabs(layer, line);
                }
                const changed = matchesSourceColor() ? applyHairDye(output, layer) : activeTool === "lips" ? applyLipColor(output, layer,
                    skinTools.sampleLips(faces, width, height), lipsBrightness.valueAsNumber) : applyContour(output, layer);
                if (!changed) {
                    status.textContent = `原尺寸下没有可应用的${label}笔迹。`;
                    return;
                }
                context.putImageData(output, 0, 0);
            } else if (activeTool !== "beauty") {
                let selection;
                if (skinModes[activeTool] === "manual") {
                    context.drawImage(mask, 0, 0, width, height);
                    selection = context.getImageData(0, 0, width, height).data;
                    context.clearRect(0, 0, width, height);
                }
                context.drawImage(photo, 0, 0);
                const output = context.getImageData(0, 0, width, height);
                const fine = activeTool === "whiten" ? Boolean(white.texture) : style === "texture";
                const regions = usesFaceGeometry() || usesEyes() || activeTool === "teeth" ? null : activeTool === "wrinkle" ? wrinkleTools.sampleWrinkles(photo, width, height, faces) :
                    activeTool === "shine" ? shineTools.sampleShine(photo, width, height, faces, shineStrengths()) :
                        skinTools.sampleSkin(photo, width, height, faces, fine, activeTool);
                if (usesFaceGeometry()) {
                    const changed = activeTool === "head" ? applyHead(output) : activeTool === "reshape" ? applyReshape(output) : applySlim(output);
                    if (!changed) {
                        status.textContent = "原尺寸下没有检测到可应用的变化。";
                        return;
                    }
                } else if (activeTool === "teeth") {
                    if (!renderTeeth(output, sampleTeeth(output, skinTools.mouthOutlines(faces)))) {
                        status.textContent = "原尺寸下没有可应用的牙齿精修效果。";
                        return;
                    }
                } else if (usesEyes()) {
                    const fullEyes = locateEyes(faces, width, height);
                    const changed = activeTool === "mascara" ? applyMascara(output, fullEyes, mascaraDabs) :
                        activeTool === "eyes" ? refineEyes(output, fullEyes, eyeEdits) :
                        reduceDarkCircles(output, sampleDarkCircles(output, fullEyes), eyeEdits.circles);
                    if (!changed) {
                        status.textContent = "原尺寸下没有检测到可应用的眼部变化。";
                        return;
                    }
                } else if (activeTool === "heal") {
                    if (!replayHealing(output, [...regions])) {
                        status.textContent = "原尺寸下没有可修复的像素，请调整笔刷后重试。";
                        return;
                    }
                } else if (applySkin(output, regions, selection) === false) {
                    status.textContent = activeTool === "shine" ? "当前范围没有可减淡的油光。" : "当前范围没有可淡化的纹路。";
                    return;
                }
                context.putImageData(output, 0, 0);
            } else {
                const full = samplePortrait(photo, canvas);
                beautify(full, full.pixels.data, preset, strength.valueAsNumber / 100);
                context.putImageData(full.pixels, 0, 0);
            }
            const blob = await png(canvas);
            if (version !== revision) return;
            onApply(blob, entry, label);
            if (activeTool === "eyes" || activeTool === "circles") resetEyes();
            if (activeTool === "teeth") resetTeeth();
            if (activeTool === "slim") resetSlim();
            if (activeTool === "head") headStrength.value = "0";
            if (activeTool === "body") body.reset();
            if (activeTool === "smooth") smoothStrength.value = "0";
            if (activeTool === "shine") {
                for (const slider of Object.values(shineSliders)) slider.value = "0";
            }
            refresh();
            status.textContent = "已保存为新图片版本。";
        } catch {
            if (version === revision) status.textContent = "无法保存图片，请重试。";
        } finally {
            applying = false;
            controls();
        }
    };

    return {
        setSource,
        compareChanged,
        show(active, entry, image) {
            visible = active;
            setSource(entry, image);
        },
        lock(value) {
            if (value && !locked && applying) {
                revision++;
                status.textContent = "";
            }
            locked = value;
            controls();
        },
    };
}
