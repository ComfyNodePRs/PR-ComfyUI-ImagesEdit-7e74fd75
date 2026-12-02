import { canvasFor } from "./edit-tools.js";

const sizes = new Map([
    ["one-inch", ["一寸", 295, 413]],
    ["small-one-inch", ["小一寸", 260, 378]],
    ["two-inch", ["二寸", 413, 579]],
    ["small-two-inch", ["小二寸", 413, 531]],
    ["id-card", ["身份证", 358, 441]],
    ["passport", ["护照", 354, 472]],
    ["visa", ["签证 35 × 45", 413, 531]],
]);
const colors = [["#ffffff", "白底"], ["#438edb", "蓝底"], ["#d9363e", "红底"], ["#e8e8e8", "浅灰"]];
const defaults = { size: "one-inch", width: 295, height: 413, color: "#ffffff", format: "png", quality: 92 };
const maxEdge = 8192, maxPixels = 16 * 1024 * 1024;
const gatewaySizes = [[720, 1280], [1024, 1536], [768, 1024], [1024, 1024], [1024, 768], [1536, 1024], [1280, 720]];

function requestSize(width, height) {
    const distance = ([w, h]) => Math.abs(Math.log((w / h) / (width / height)));
    return gatewaySizes.reduce((best, size) => distance(size) < distance(best) ? size : best).join("x");
}

export async function exportIdPhoto(blob, { width, height, color, format, quality }) {
    const image = await createImageBitmap(blob);
    const canvas = canvasFor(width, height);
    const ctx = canvas.getContext("2d");
    const scale = Math.max(width / image.width, height / image.height);
    const w = image.width * scale, h = image.height * scale;
    try {
        ctx.fillStyle = color;
        ctx.fillRect(0, 0, width, height);
        ctx.imageSmoothingQuality = "high";
        ctx.drawImage(image, (width - w) / 2, (height - h) / 2, w, h);
    } finally {
        image.close();
    }
    const type = format === "jpeg" ? "image/jpeg" : "image/png";
    const result = await new Promise(resolve => canvas.toBlob(resolve, type, quality / 100));
    if (!result) throw new Error("无法导出证件照，请调整尺寸后重试。");
    return result;
}

export function idPhotoEditor(panel, onGenerate) {
    panel.innerHTML = `
        <h2>证件照</h2>
        <p class="id-photo-hint" id="id-photo-empty">请选择一张人物照片，或将照片拖入画布。</p>
        <button type="button" id="id-photo-import" data-import>选择图片</button>
        <fieldset id="id-photo-fields" hidden>
            <div class="id-photo-model-row">
                <label>GPT 图片模型<select id="id-photo-model"></select></label>
                <button type="button" id="id-photo-refresh">刷新模型</button>
            </div>
            <label>证件照规格<select name="size">${Array.from(sizes, ([key, [label, w, h]]) => `<option value="${key}">${label} · ${w} × ${h}</option>`).join("")}<option value="custom">自定义</option></select></label>
            <div class="id-photo-custom" id="id-photo-custom" hidden>
                <label>宽度 (px)<input type="number" name="width" min="1" max="${maxEdge}" step="1"></label>
                <label>高度 (px)<input type="number" name="height" min="1" max="${maxEdge}" step="1"></label>
            </div>
            <p class="id-photo-hint">规格为常用像素预设，请以提交方要求为准。</p>
            <div class="id-photo-section">
                <strong>背景颜色</strong>
                <div class="id-photo-colors" role="group" aria-label="背景预设">
                    ${colors.map(([color, label]) => `<button type="button" class="id-photo-color" data-color="${color}" style="--swatch:${color}"><span aria-hidden="true"></span>${label}</button>`).join("")}
                </div>
                <label class="id-photo-custom-color">自定义颜色 <input type="color" name="color"></label>
            </div>
            <label>补充修改要求（选填）<textarea id="id-photo-note" rows="2" placeholder="例如：人物缩小一点，头顶多留空"></textarea></label>
            <label>导出格式<select name="format"><option value="png">PNG</option><option value="jpeg">JPEG</option></select></label>
            <label class="id-photo-slider" id="id-photo-quality" hidden><span>JPEG 质量<output></output></span><input type="range" name="quality" min="50" max="100"></label>
            <div class="id-photo-actions">
                <p class="id-photo-hint">云端处理 · 将发送当前照片和修改要求</p>
                <button type="button" class="primary" id="id-photo-apply">生成证件照</button>
                <p class="id-photo-status" id="id-photo-status" role="status"></p>
            </div>
        </fieldset>`;

    const $ = id => panel.querySelector(`#id-photo-${id}`);
    const fields = $("fields"), apply = $("apply"), status = $("status");
    const note = $("note"), model = $("model");
    const controls = Object.fromEntries(Array.from(fields.querySelectorAll("[name]"), input => [input.name, input]));
    const swatches = panel.querySelectorAll("[data-color]");
    let source, locked = false;
    let draft = { ...defaults };

    function message(text = "", error = false) {
        status.textContent = text;
        status.classList.toggle("error", error);
    }

    function dimensions() {
        if (draft.size !== "custom") return sizes.get(draft.size).slice(1);
        const { width, height } = draft;
        if ([width, height].every(value => Number.isInteger(value) && value > 0 && value <= maxEdge) && width * height <= maxPixels) return [width, height];
        return null;
    }

    function syncInputs() {
        for (const [key, input] of Object.entries(controls)) input.value = draft[key];
    }

    function updateControls() {
        $("import").hidden = $("empty").hidden = Boolean(source);
        $("import").disabled = locked;
        fields.hidden = !source;
        fields.disabled = locked;
        $("custom").hidden = draft.size !== "custom";
        $("quality").hidden = draft.format !== "jpeg";
        $("quality").querySelector("output").value = `${draft.quality}%`;
        apply.disabled = !source || !dimensions() || !model.value;
        apply.textContent = source?.label === "证件照" ? "修改证件照" : "生成证件照";
        for (const button of swatches) button.setAttribute("aria-pressed", String(button.dataset.color === draft.color));
    }

    function changed() {
        const valid = Boolean(dimensions());
        message(valid ? "" : "请输入有效的像素尺寸，单边最多 8192 px，总像素不超过 16777216。", !valid);
        updateControls();
    }

    for (const [key, input] of Object.entries(controls)) {
        input.oninput = () => {
            draft[key] = input.type === "range" || (input.type === "number" && input.value) ? input.valueAsNumber : input.value;
            changed();
        };
    }
    for (const button of swatches) button.onclick = () => {
        draft.color = controls.color.value = button.dataset.color;
        changed();
    };
    apply.onclick = () => {
        const size = dimensions();
        if (locked || !source || !size || !model.value) return;
        const [width, height] = size;
        const { color, format, quality } = draft;
        const extra = note.value.trim();
        const action = source.label === "证件照" ? "以图1为基础修改证件照。" : "将图1中的人物制作成单人证件照。";
        const prompt = `${action}
保持本人身份、真实五官、脸型、肤色、发型和服装。使用均匀自然的正面光，不磨皮、不美化变脸。
背景为无纹理、无渐变、无阴影的纯色 ${color}。发丝和肩部边缘过渡自然，清除旧背景残边和色溢。
目标成片比例为 ${width}:${height}（宽:高）。人物居中，完整保留头发和下巴，头顶留出空白，下方保留肩部和上胸，避免紧贴边缘。为最终居中裁切预留空间。只输出一张照片，不添加边框、文字或水印。${extra ? `\n补充修改要求：${extra}` : ""}`;
        void onGenerate(source, { model: model.value, prompt, size: requestSize(width, height), output: { width, height, color, format, quality } }, message);
    };

    syncInputs();
    return {
        setSource(entry) {
            if (entry !== source) {
                source = entry;
                note.value = "";
                changed();
            }
        },
        lock(value) {
            locked = value;
            updateControls();
        },
        restore(state) {
            draft = { ...defaults };
            if (state) {
                if (sizes.has(state.size) || state.size === "custom") draft.size = state.size;
                if (/^#[0-9a-f]{6}$/i.test(state.color)) draft.color = state.color;
                if (state.format === "jpeg") draft.format = "jpeg";
                for (const key of ["width", "height", "quality"]) {
                    if (Number.isFinite(state[key])) draft[key] = state[key];
                    else if (key !== "quality" && state[key] === "") draft[key] = "";
                }
            }
            note.value = "";
            syncInputs();
            draft.quality = controls.quality.valueAsNumber;
            changed();
        },
        state() { return { ...draft }; },
    };
}
