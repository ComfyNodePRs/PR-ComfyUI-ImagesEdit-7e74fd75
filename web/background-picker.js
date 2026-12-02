import { backgroundCatalog } from "./background-catalog.js";

const localPresets = [
    ["颜色空间", "porcelain", "瓷白", "柔和的瓷白色无缝摄影背景，漫射侧光，浅灰接触阴影。"],
    ["颜色空间", "pebble", "雾灰", "浅雾灰色影棚，背景从银灰向浅灰过渡，底面柔和反光。"],
    ["颜色空间", "apricot", "暖杏", "暖杏色无缝背景与同色台面，柔光从左上方照入。"],
    ["简约通用", "sunlight", "窗边日光", "浅米色墙与哑光台面，午后斜阳在背景上留下窗格光影。"],
    ["简约通用", "midnight", "暗调影棚", "炭黑色影棚与深色台面，一束方向性柔光勾勒主体。"],
    ["简约通用", "terrace", "几何展台", "沙岩色建筑空间，简洁的高低几何展台与清晰的投影。"],
    ["家居装饰", "oak", "原木一角", "自然日光下的浅橡木桌面、暖白墙壁，安静通透的家居一角。"],
    ["家居装饰", "garden", "绿植窗台", "明亮窗台，背景有虚化的绿叶和自然散景，清晨柔光。"],
    ["家居装饰", "linen", "亚麻布景", "暖象牙色亚麻布自然垂落到桌面，细腻织纹与柔软褶皱。"],
    ["玩偶手办", "blocks", "积木乐园", "柔和珊瑚色与奶油黄积木搭成的微缩场景，玩具摄影，中央留白。"],
    ["玩偶手办", "cloud", "云朵舞台", "淡蓝天空与白色绒球云朵构成的微缩舞台，轻盈的漫射光。"],
    ["玩偶手办", "arc", "糖果拱门", "浅粉和淡紫的层叠圆拱与同色地台，柔软的糖果色玩具布景。"],
];
const categories = backgroundCatalog.map(([group]) => group);
const presets = new Map();
const groupedPresets = new Map();
for (const [index, [group, items]] of backgroundCatalog.entries()) {
    const ids = [];
    for (const [material, label] of items) {
        const id = `catalog-${index}-${material}`;
        const referenceUrl = new URL(`./background-thumbs/${material}.jpg`, import.meta.url).href;
        const prompt = `背景风格「${label}」。以图2为场景参考，匹配其背景的色彩、材质、光线和透视。仅保留图1的主体，移除图2中的示例主体、文字和标识。`;
        presets.set(id, { label, prompt, referenceUrl });
        ids.push(id);
    }
    groupedPresets.set(group, ids);
}
for (const [group, id, label, prompt] of localPresets) {
    presets.set(id, { label, prompt });
    groupedPresets.get(group).push(id);
}

export const backgroundOptions = `
    <div class="bg-modes" role="group" aria-label="背景来源">
        <button type="button" data-bg-mode="preset" aria-pressed="true">推荐</button>
        <button type="button" data-bg-mode="custom" aria-pressed="false">自定义</button>
        <button type="button" data-bg-mode="reference" aria-pressed="false">复刻图</button>
    </div>
    <div id="bg-preset">
        <div class="bg-filters" role="group" aria-label="背景分类">
            ${["最近", "全部", ...categories].map(label => `<button type="button" data-bg-category="${label}" aria-pressed="${label === "全部"}">${label}</button>`).join("")}
        </div>
        <div id="bg-gallery"></div>
    </div>
    <label id="bg-custom" hidden>背景描述<textarea id="bg-description" rows="4" placeholder="例如：雨后的街角，暖色路灯，远处轻微虚化"></textarea></label>
    <div id="bg-reference" hidden>
        <label for="bg-file">背景参考图</label>
        <input type="file" id="bg-file" accept="image/png,image/jpeg,image/webp">
        <div id="bg-reference-preview" hidden><img id="bg-reference-image" alt="背景参考图预览"><button id="bg-remove" type="button">移除参考图</button></div>
        <small>借用参考图的场景、光线和透视，主体取自当前图片。</small>
    </div>`;

export function backgroundPicker($, changed, showError, maxFileBytes) {
    const fields = $("bg-fields"), gallery = $("bg-gallery"), input = $("bg-file");
    const recent = [];
    let mode = "preset", category = "全部", preset = "", color = "#e7c7a9", reference, url;

    function card(id) {
        const { label = id, referenceUrl } = presets.get(id) ?? {};
        const text = label.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
        const swatch = referenceUrl
            ? `<img class="bg-swatch" src="${referenceUrl}" alt="" loading="lazy" decoding="async">`
            : `<span class="bg-swatch" data-swatch="${id}" ${id.startsWith("#") ? `style="background:${id}"` : ""}></span>`;
        return `<button type="button" class="bg-card" data-bg-id="${id}" aria-pressed="${id === preset}">${swatch}${text}</button>`;
    }
    function renderGallery() {
        if (category === "最近") {
            gallery.innerHTML = recent.length ? `<div class="bg-grid">${recent.map(card).join("")}</div>` : "<small>还没有使用过的推荐背景</small>";
            return;
        }
        const overview = category === "全部";
        gallery.innerHTML = (overview ? categories : [category]).map(group => {
            const items = groupedPresets.get(group);
            const visible = overview ? items.slice(0, 3) : items;
            if (overview && items.includes(preset) && !visible.includes(preset)) visible[2] = preset;
            const colors = group === "颜色空间" ? `<label class="bg-card bg-color" data-selected="${preset.startsWith("#")}"><span class="bg-swatch" style="--picked:${color}">＋</span><input type="color" aria-label="选择背景颜色" value="${color}"><span>${preset.startsWith("#") ? color : "自选颜色"}</span></label>` : "";
            const more = overview && items.length > visible.length ? `<button type="button" data-bg-open="${group}" aria-label="查看全部${group}风格">查看全部 ${items.length} ›</button>` : "";
            return `<section><div class="bg-group-heading"><h3 tabindex="-1">${group}</h3>${more}</div><div class="bg-grid">${colors}${visible.map(card).join("")}</div></section>`;
        }).join("");
    }
    function choose(id) {
        preset = id;
        if (id.startsWith("#")) color = id;
        renderGallery();
        changed();
    }
    gallery.onclick = event => {
        const open = event.target.closest("[data-bg-open]");
        if (open) {
            showCategory(open.dataset.bgOpen);
            gallery.querySelector("h3").focus();
            return;
        }
        const button = event.target.closest("[data-bg-id]");
        if (button) {
            choose(button.dataset.bgId);
            gallery.querySelector(`[data-bg-id="${preset}"]`)?.focus({ preventScroll: true });
        }
    };
    gallery.onchange = event => {
        if (event.target.type === "color") {
            choose(event.target.value);
            gallery.querySelector('input[type="color"]').focus({ preventScroll: true });
        }
    };
    function showMode(next) {
        mode = next;
        for (const button of fields.querySelectorAll("[data-bg-mode]")) {
            const active = button.dataset.bgMode === mode;
            button.setAttribute("aria-pressed", String(active));
            $(`bg-${button.dataset.bgMode}`).hidden = !active;
        }
    }
    function showCategory(next) {
        category = next;
        for (const button of fields.querySelectorAll("[data-bg-category]")) button.setAttribute("aria-pressed", String(button.dataset.bgCategory === category));
        renderGallery();
    }
    for (const button of fields.querySelectorAll("[data-bg-mode]")) button.onclick = () => { showMode(button.dataset.bgMode); changed(); };
    for (const button of fields.querySelectorAll("[data-bg-category]")) button.onclick = () => showCategory(button.dataset.bgCategory);
    $("bg-description").oninput = changed;

    function clearReference() {
        input.value = "";
        if (url) URL.revokeObjectURL(url);
        url = reference = null;
        $("bg-reference-image").removeAttribute("src");
        $("bg-reference-preview").hidden = true;
    }
    input.onchange = async () => {
        const file = input.files[0];
        if (!file) { clearReference(); changed(); return; }
        reference = null;
        $("bg-reference-preview").hidden = true;
        changed();
        if (!/^image\/(png|jpeg|webp)$/.test(file.type) || file.size > maxFileBytes) {
            clearReference();
            showError(`请选择不超过 ${maxFileBytes / 1024 ** 2} MB 的 PNG、JPEG 或 WebP 参考图`);
            return;
        }
        try {
            const bitmap = await createImageBitmap(file);
            bitmap.close();
        } catch {
            if (input.files[0] !== file) return;
            clearReference();
            showError("无法读取这张参考图");
            return;
        }
        if (input.files[0] !== file) return;
        if (url) URL.revokeObjectURL(url);
        reference = file;
        $("bg-reference-image").src = url = URL.createObjectURL(file);
        $("bg-reference-preview").hidden = false;
        changed();
    };
    $("bg-remove").onclick = () => { clearReference(); changed(); };
    renderGallery();
    return {
        draft() {
            if (mode === "custom") return { prompt: $("bg-description").value.trim() };
            if (mode === "reference") return { prompt: reference && "以图2为背景参考，匹配其环境、光线、色调与透视，仅保留图1的主体，不带入图2中的人物、商品或文字。", reference };
            if (preset.startsWith("#")) return { preset, prompt: `使用 ${preset} 纯色背景，颜色均匀。` };
            const item = presets.get(preset);
            return { preset, prompt: item?.prompt, referenceUrl: item?.referenceUrl };
        },
        used(id) {
            if (!id) return;
            const index = recent.indexOf(id);
            if (index >= 0) recent.splice(index, 1);
            recent.unshift(id);
            recent.length = Math.min(recent.length, 12);
            if (category === "最近") renderGallery();
        },
        reset() {
            clearReference();
            recent.length = 0;
            preset = "";
            color = "#e7c7a9";
            $("bg-description").value = "";
            showMode("preset");
            showCategory("全部");
        },
        clearReference,
    };
}
