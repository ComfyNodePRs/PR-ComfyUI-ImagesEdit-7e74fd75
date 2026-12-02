import { colorPass, filterGroups } from "./color-effects.js";
import { cutoutModels, detectMask } from "./cutout-editor.js";
import { canvasFor, png } from "./edit-tools.js";

import { stickerCellSize, stickerPacks, stickerSheetColumns } from "./sticker-catalog.js";

const stickerFolder = new URL("./stickers/", import.meta.url).href;
const recommended = Object.entries(stickerPacks).flatMap(([category, entries]) => entries.map(([id, name, color, sheet, index, glyph, keywords]) => ({
    id, name, color, category, glyph, keywords,
    sheetUrl: `${stickerFolder}${sheet}.webp`, column: index % stickerSheetColumns, row: Math.floor(index / stickerSheetColumns),
})));
const pageSize = 48;
const blends = { "source-over": "正常", darken: "变暗", multiply: "正片叠底", "color-burn": "颜色加深", lighten: "变亮", screen: "滤色", "color-dodge": "颜色减淡", overlay: "叠加", "soft-light": "柔光", "hard-light": "强光", difference: "差值", exclusion: "排除", hue: "色相", saturation: "饱和度", color: "颜色", luminosity: "明度" };
const styles = { none: "无", shadow: "投影", glow: "发光", outline: "白色边光", frame: "相纸边框" };
const masks = { none: "无", round: "圆形", rounded: "圆角", diamond: "菱形" };
const tools = [
    ["duplicate", "复制一层"], ["delete", "删除"], ["flipX", "水平翻转"], ["flipY", "上下翻转"],
    ["top", "置顶"], ["up", "上移"], ["down", "下移"], ["bottom", "置底"],
    ["lock", "锁定"], ["merge", "合并到底图"], ["merge-all", "合并所有图层"],
];
const filterPresets = Object.assign({}, ...Object.values(filterGroups));
const degrees = Math.PI / 180;
const clamp = (value, min, max) => Math.max(min, Math.min(value, max));
const options = values => Object.entries(values).map(([value, name]) => `<option value="${value}">${name}</option>`).join("");
const names = values => values.map(name => `<option>${name}</option>`).join("");

async function stickerStore(mode, run) {
    const db = await new Promise((resolve, reject) => {
        const request = indexedDB.open("ComfyUI-ImagesEdit-stickers", 1);
        request.onupgradeneeded = () => request.result.createObjectStore("library", { keyPath: "id" });
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
    });
    try {
        return await new Promise((resolve, reject) => {
            const tx = db.transaction("library", mode);
            const request = run(tx.objectStore("library"));
            tx.oncomplete = () => resolve(request.result);
            tx.onabort = () => reject(tx.error);
        });
    } finally {
        db.close();
    }
}

async function loadArt(asset) {
    if (asset.art) return asset.art;
    const image = new Image();
    image.src = asset.url ?? asset.sheetUrl;
    await image.decode();
    if (asset.blob) return asset.art = image;
    const size = stickerCellSize;
    const art = canvasFor(size, size);
    art.getContext("2d").drawImage(image, asset.column * size, asset.row * size, size, size, 0, 0, size, size);
    return asset.art = art;
}

function paintItem(ctx, item, art, scale) {
    const width = art.naturalWidth || art.width, height = art.naturalHeight || art.height;
    const sx = width * item.left / 100, sy = height * item.top / 100;
    const sw = width * (100 - item.left - item.right) / 100, sh = height * (100 - item.top - item.bottom) / 100;
    const w = item.w * sw / width, h = item.h * sh / height;
    const x = -item.w / 2 + item.w * item.left / 100, y = -item.h / 2 + item.h * item.top / 100;
    const size = Math.min(w, h);
    ctx.save();
    ctx.translate(item.x, item.y);
    ctx.rotate(item.rotation * degrees);
    ctx.scale(item.flipX ? -1 : 1, item.flipY ? -1 : 1);
    ctx.globalCompositeOperation = item.blend;
    ctx.globalAlpha = item.opacity / 100;
    if (item.style === "frame") {
        const pad = size * 0.055;
        ctx.fillStyle = "#fff";
        ctx.fillRect(x - pad, y - pad, w + 2 * pad, h + 3 * pad);
    }
    if (item.mask !== "none") {
        ctx.beginPath();
        if (item.mask === "round") ctx.ellipse(x + w / 2, y + h / 2, w / 2, h / 2, 0, 0, Math.PI * 2);
        if (item.mask === "rounded") ctx.roundRect(x, y, w, h, size / 5);
        if (item.mask === "diamond") {
            ctx.moveTo(x + w / 2, y);
            ctx.lineTo(x + w, y + h / 2);
            ctx.lineTo(x + w / 2, y + h);
            ctx.lineTo(x, y + h / 2);
            ctx.closePath();
        }
        ctx.clip();
    }
    if (item.style === "shadow" || item.style === "glow" || item.style === "outline") {
        ctx.shadowColor = item.style === "shadow" ? "#0009" : "#fffffff2";
        ctx.shadowBlur = Math.max(1, size * scale * (item.style === "outline" ? 0.045 : 0.15));
        if (item.style === "shadow") ctx.shadowOffsetY = size * scale * 0.065;
    }
    ctx.drawImage(art, sx, sy, sw, sh, x, y, w, h);
    ctx.restore();
}

export function stickerEditor(panel, overlay, image, onPreview, onApply) {
    panel.innerHTML = `
        <div class="sticker-heading"><strong>贴纸</strong><div class="sticker-actions">
            <button type="button" data-action="undo" title="撤销 (Ctrl+Z)">撤销</button>
            <button type="button" data-action="redo" title="重做 (Ctrl+Shift+Z)">重做</button>
        </div></div>
        <fieldset class="sticker-fields" data-library>
            <input data-search type="search" placeholder="搜索贴纸" aria-label="搜索贴纸">
            <div class="sticker-tabs" role="group" aria-label="素材来源">
                <button type="button" data-tab="recommended">推荐</button><button type="button" data-tab="recent">最近</button><button type="button" data-tab="mine">我的</button>
            </div>
            <div class="sticker-filters" data-filters>
                <select data-category aria-label="素材分类"><option value="">全部分类</option>${names(Object.keys(stickerPacks))}</select>
                <select data-color aria-label="颜色筛选"><option value="">全部颜色</option>${names(["黑", "粉", "橙", "黄", "红", "白", "紫", "绿", "蓝", "棕", "灰"])}</select>
            </div>
            <div class="sticker-filters" data-importers hidden>
                <button type="button" data-action="import">添加图片</button>
                <button type="button" data-action="import-folder">导入文件夹</button>
            </div>
            <input data-upload type="file" accept="image/*" multiple hidden>
            <input data-upload-folder type="file" accept="image/*" webkitdirectory multiple hidden>
            <div data-gallery class="sticker-gallery" aria-label="贴纸素材"></div>
            <div class="sticker-pagination" data-pagination hidden>
                <button type="button" data-page="-1">上一页</button>
                <small role="status" data-list-count></small>
                <button type="button" data-page="1">下一页</button>
            </div>
        </fieldset>
        <details class="sticker-layers" open><summary>贴纸图层 <span data-count></span></summary><div data-layers></div></details>
        <fieldset class="sticker-fields sticker-settings" data-settings hidden>
            <strong data-layer-name></strong>
            ${[["rotation", "旋转", -180, 180], ["opacity", "不透明度", 0, 100]].map(([key, name, min, max]) => `
                <div class="sticker-slider"><label for="stick-${key}">${name}</label>
                <input data-range="${key}" aria-label="${name}滑块" type="range" min="${min}" max="${max}">
                <input id="stick-${key}" data-number="${key}" type="number" min="${min}" max="${max}" step="1"></div>`).join("")}
            <div class="sticker-filters">
                <label>图片样式<select data-setting="style">${options(styles)}</select></label>
                <label>混合模式<select data-setting="blend">${options(blends)}</select></label>
                <label>蒙版<select data-setting="mask">${options(masks)}</select></label>
                <label>点击素材时<select data-pick><option value="add">添加图层</option><option value="replace">替换选中贴纸</option></select></label>
            </div>
            <label class="sticker-filter">贴纸滤镜<select data-setting="filter"><option value="">原图</option>${Object.entries(filterGroups).map(([group, presets]) => `<optgroup label="${group}">${names(Object.keys(presets))}</optgroup>`).join("")}</select></label>
            <details class="sticker-cutout"><summary>贴纸抠图</summary><div class="sticker-filters">
                <select data-cutout-model aria-label="本地抠图模型"><option value="">选择本地模型</option></select>
                <button type="button" data-action="cutout">移除背景</button>
                <button type="button" data-action="reset-cutout">恢复原贴纸</button>
            </div></details>
            <details><summary>裁剪贴纸</summary><div class="sticker-filters">
                ${[["left", "左"], ["top", "上"], ["right", "右"], ["bottom", "下"]].map(([edge, label]) => `<label>${label}（%）<input data-number="${edge}" type="number" min="0" max="95" value="0"></label>`).join("")}
                <button type="button" data-action="clear-crop">重置裁剪</button>
            </div></details>
            <div class="sticker-actions">${tools.map(([id, name]) => `<button type="button" data-action="${id}">${name}</button>`).join("")}</div>
        </fieldset>
        <div role="status" data-message class="sticker-message"></div>
        <div class="sticker-footer"><button type="button" data-action="discard">清空草稿</button><button type="button" class="primary" data-action="apply">应用贴纸</button></div>
        <div data-menu class="sticker-menu" aria-label="贴纸快捷操作" hidden></div>`;
    const $ = selector => panel.querySelector(selector);
    const library = $("[data-library]"), gallery = $("[data-gallery]"), layersList = $("[data-layers]");
    const settings = $("[data-settings]"), pick = $("[data-pick]"), menu = $("[data-menu]");
    const searchField = $("[data-search]"), categoryField = $("[data-category]"), colorField = $("[data-color]");
    const upload = $("[data-upload]"), uploadFolder = $("[data-upload-folder]");
    const drafts = new WeakMap(), assets = new Map(recommended.map(asset => [asset.id, { ...asset }]));
    const assetUrls = new Set(), filtered = new WeakMap();
    let source, draft, selectedLayer, clipboard, drag, sliderStart, cutout;
    let visible = false, locked = false, saving = false, importing = false, comparing = false, disposed = false;
    let tab = "recommended", recent = [], libraryLoad, layerId = 0, page = 0;
    const context = overlay.getContext("2d");
    const loaded = () => source && image.src === source.url && image.complete && image.naturalWidth;
    const canEdit = () => visible && loaded() && !locked && !saving && !cutout;
    const items = () => draft?.items ?? [];
    const active = () => items().find(item => item.id === selectedLayer && !item.baked);
    const hasDraft = entry => Boolean(entry && drafts.get(entry)?.items.length);
    const snapshot = () => ({ items: items().map(item => ({ ...item })), selectedLayer });

    function checkpoint(previous = snapshot()) {
        draft.undo.push(previous);
        if (draft.undo.length > 50) draft.undo.shift();
        draft.redo.length = 0;
    }

    function restore(from, to) {
        const state = draft?.[from].pop();
        if (!state) return;
        draft[to].push(snapshot());
        draft.items = state.items;
        selectedLayer = state.selectedLayer;
        sync();
    }

    function message(text = "", error = false) {
        $("[data-message]").textContent = text;
        $("[data-message]").classList.toggle("sticker-error", error);
    }

    function thumb(asset) {
        if (asset.sheetUrl) {
            const element = document.createElement("span");
            const percentage = 100 / (stickerSheetColumns - 1);
            element.className = "sticker-art";
            element.setAttribute("aria-hidden", "true");
            element.style.backgroundImage = `url("${asset.sheetUrl}")`;
            element.style.backgroundSize = `${stickerSheetColumns * 100}%`;
            element.style.backgroundPosition = `${asset.column * percentage}% ${asset.row * percentage}%`;
            return element;
        }
        const element = new Image();
        element.alt = "";
        element.loading = "lazy";
        element.src = asset.url;
        return element;
    }

    function renderLibrary() {
        const terms = searchField.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
        const category = categoryField.value, color = colorField.value;
        const list = tab === "mine" ? [...assets.values()].filter(asset => asset.blob).sort((a, b) => b.added - a.added)
            : tab === "recent" ? recent.map(id => assets.get(id)).filter(Boolean) : recommended.map(asset => assets.get(asset.id));
        const matching = list.filter(asset => {
            if (tab !== "mine" && ((category && asset.category !== category) || (color && asset.color !== color))) return false;
            const text = `${asset.name} ${asset.category ?? ""} ${asset.glyph ?? ""} ${asset.keywords ?? ""}`.toLowerCase();
            return terms.every(term => text.includes(term));
        });
        const overview = tab === "recommended" && !category && !color && !terms.length;
        const pages = Math.max(1, Math.ceil(matching.length / pageSize));
        page = Math.min(page, pages - 1);

        function tile(asset) {
            const button = document.createElement("button");
            button.type = "button";
            button.className = "sticker-tile";
            button.title = asset.name;
            button.disabled = !canEdit();
            button.append(thumb(asset), Object.assign(document.createElement("small"), { textContent: asset.name }));
            button.onclick = () => void useAsset(asset);
            return button;
        }
        gallery.replaceChildren();
        if (overview) {
            for (const name of Object.keys(stickerPacks)) {
                const entries = matching.filter(asset => asset.category === name);
                const group = document.createElement("div");
                group.className = "sticker-pack";
                const header = document.createElement("div");
                header.className = "sticker-pack-heading";
                header.append(Object.assign(document.createElement("strong"), { textContent: name }));
                if (entries.length > 6) {
                    const all = document.createElement("button");
                    all.type = "button";
                    all.textContent = `查看全部 · ${entries.length}`;
                    all.setAttribute("aria-label", `查看全部${name}（${entries.length} 张）`);
                    all.onclick = () => { categoryField.value = name; resetGallery(); categoryField.focus(); };
                    header.append(all);
                }
                group.append(header, ...entries.slice(0, 6).map(tile));
                gallery.append(group);
            }
        } else {
            const offset = page * pageSize;
            for (const asset of matching.slice(offset, offset + pageSize)) {
                if (tab !== "mine") { gallery.append(tile(asset)); continue; }
                const cell = document.createElement("div");
                cell.className = "sticker-local";
                const remove = document.createElement("button");
                remove.type = "button";
                remove.className = "sticker-remove";
                remove.textContent = "×";
                remove.setAttribute("aria-label", `移除素材 ${asset.name}`);
                remove.onclick = () => void removeAsset(asset);
                cell.append(tile(asset), remove);
                gallery.append(cell);
            }
        }
        if (!matching.length) {
            const empty = document.createElement("p");
            empty.textContent = terms.length || (tab !== "mine" && (color || category)) ? "没有符合条件的贴纸" : tab === "mine" ? "添加图片作为本地贴纸" : "暂无最近使用的贴纸";
            gallery.append(empty);
        }
        for (const button of panel.querySelectorAll("[data-tab]")) button.setAttribute("aria-pressed", String(tab === button.dataset.tab));
        $("[data-filters]").hidden = tab === "mine";
        $("[data-importers]").hidden = tab !== "mine";
        $("[data-pagination]").hidden = !matching.length;
        $("[data-list-count]").textContent = `${matching.length} 张${!overview && pages > 1 ? ` · ${page + 1} / ${pages} 页` : ""}`;
        for (const button of panel.querySelectorAll("[data-page]")) {
            button.hidden = overview || pages <= 1;
            button.disabled = button.dataset.page === "-1" ? page === 0 : page >= pages - 1;
        }
    }

    function resetGallery() {
        page = 0;
        renderLibrary();
        gallery.scrollTop = 0;
    }

    function localAsset(record) {
        const url = URL.createObjectURL(record.blob);
        assetUrls.add(url);
        return { ...record, url };
    }

    function loadLibrary() {
        libraryLoad ??= stickerStore("readonly", store => store.getAll()).then(records => {
            if (disposed) return;
            for (const record of records) {
                if (record.id === "recent") recent = [...new Set([...recent, ...record.ids])].slice(0, 32);
                else assets.set(record.id, localAsset(record));
            }
            if (visible) renderLibrary();
        }).catch(() => { if (visible) message("本地贴纸库无法读取。", true); });
        return libraryLoad;
    }

    async function removeAsset(asset) {
        if (locked || saving || importing) return;
        assets.delete(asset.id);
        recent = recent.filter(id => id !== asset.id);
        renderLibrary();
        try {
            await stickerStore("readwrite", store => {
                store.delete(asset.id);
                return store.put({ id: "recent", ids: recent });
            });
        } catch {
            if (visible) message("素材移除未能保存到本地库。", true);
        }
    }

    function filteredArt(item) {
        const art = item.cutoutArt ?? item.art;
        if (!item.filter) {
            filtered.delete(item);
            return art;
        }
        const cached = filtered.get(item);
        if (cached?.art === art && cached.preset === item.filter) return cached.canvas;
        const result = canvasFor(art.naturalWidth || art.width, art.naturalHeight || art.height);
        const ctx = result.getContext("2d", { willReadFrequently: true });
        ctx.drawImage(art, 0, 0);
        const pixels = ctx.getImageData(0, 0, result.width, result.height);
        colorPass(pixels, filterPresets[item.filter]);
        ctx.putImageData(pixels, 0, 0);
        filtered.set(item, { art, preset: item.filter, canvas: result });
        return result;
    }

    function paint(ctx, scale) {
        ctx.setTransform(scale, 0, 0, scale, 0, 0);
        ctx.clearRect(0, 0, image.naturalWidth, image.naturalHeight);
        ctx.drawImage(image, 0, 0);
        for (const item of items()) if (!item.hidden) paintItem(ctx, item, filteredArt(item), scale);
    }

    function handles(item, unit) {
        const w = item.w / 2, h = item.h / 2;
        return [[-1, -1], [0, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [0, 1], [1, 1]]
            .map(([hx, hy]) => ({ kind: "resize", x: hx * w, y: hy * h, hx, hy }))
            .concat({ kind: "rotate", x: 0, y: h + 22 * unit });
    }

    function draw() {
        if (!visible || !loaded() || !hasDraft(source)) {
            if (!overlay.hidden) { overlay.hidden = true; onPreview(); }
            return;
        }
        const entered = overlay.hidden;
        overlay.hidden = false;
        const width = image.naturalWidth, height = image.naturalHeight;
        const scale = Math.min(1, 1800 / Math.max(width, height));
        const w = Math.max(1, Math.ceil(width * scale)), h = Math.max(1, Math.ceil(height * scale));
        if (overlay.width !== w || overlay.height !== h) { overlay.width = w; overlay.height = h; }
        paint(context, scale);
        const item = active();
        if (item && !item.hidden && !comparing) {
            const unit = width / (overlay.clientWidth || width);
            context.save();
            context.translate(item.x, item.y);
            context.rotate(item.rotation * degrees);
            context.lineWidth = 1.4 * unit;
            context.strokeStyle = "#18a481";
            if (item.locked) context.setLineDash([4 * unit, 3 * unit]);
            context.strokeRect(-item.w / 2, -item.h / 2, item.w, item.h);
            if (!item.locked) {
                context.beginPath();
                context.moveTo(0, item.h / 2);
                context.lineTo(0, item.h / 2 + 22 * unit);
                context.stroke();
                for (const handle of handles(item, unit)) {
                    context.beginPath();
                    context.arc(handle.x, handle.y, (handle.kind === "rotate" ? 6 : 4) * unit, 0, Math.PI * 2);
                    context.fillStyle = "#fff";
                    context.fill();
                    context.stroke();
                }
            }
            context.restore();
        }
        if (entered) onPreview();
    }

    const resize = new ResizeObserver(draw);
    resize.observe(overlay);

    function renderLayers() {
        layersList.replaceChildren();
        const layers = items().filter(item => !item.baked);
        $("[data-count]").textContent = layers.length;
        for (const item of layers.toReversed()) {
            const row = document.createElement("div");
            row.className = "sticker-layer";
            const select = document.createElement("button");
            select.type = "button";
            select.setAttribute("aria-pressed", String(item === active()));
            select.append(thumb(item.asset), Object.assign(document.createElement("span"), { textContent: item.asset.name }));
            select.onclick = () => { selectedLayer = item.id; pick.value = "add"; sync(); };
            const toggle = document.createElement("button");
            toggle.type = "button";
            toggle.textContent = item.hidden ? "显示" : "隐藏";
            toggle.setAttribute("aria-label", `${toggle.textContent} ${item.asset.name}`);
            toggle.onclick = () => { if (canEdit()) { checkpoint(); item.hidden = !item.hidden; sync(); } };
            select.disabled = toggle.disabled = !canEdit();
            row.append(select, toggle);
            layersList.append(row);
        }
        const base = document.createElement("small");
        base.textContent = items().some(item => item.baked) ? "底图 · 含已合并贴纸" : "底图";
        if (source) layersList.append(base);
    }

    function syncFields() {
        const item = active();
        if (!item) return;
        for (const field of settings.querySelectorAll("[data-number], [data-range], [data-setting]")) {
            field.value = item[field.dataset.number ?? field.dataset.range ?? field.dataset.setting];
        }
    }

    function controls() {
        const editable = canEdit(), item = active();
        library.disabled = locked || saving || importing || Boolean(cutout);
        for (const tile of gallery.querySelectorAll(".sticker-tile")) tile.disabled = !editable;
        settings.hidden = !item;
        settings.disabled = !editable;
        for (const field of settings.querySelectorAll("input, select")) field.disabled = Boolean(item?.locked);
        for (const button of settings.querySelectorAll("[data-action]")) {
            const action = button.dataset.action;
            button.disabled = Boolean(item?.locked && !["lock", "merge-all"].includes(action));
            if (action === "lock") button.textContent = item?.locked ? "解锁" : "锁定";
        }
        $("[data-action=undo]").disabled = !editable || !draft?.undo.length;
        $("[data-action=redo]").disabled = !editable || !draft?.redo.length;
        $("[data-action=discard]").disabled = !editable || !hasDraft(source);
        $("[data-action=apply]").disabled = !editable || !hasDraft(source);
        $("[data-action=cutout]").disabled = !item || Boolean(item.locked) || !$("[data-cutout-model]").value;
        $("[data-action=reset-cutout]").disabled = !item?.cutoutArt || Boolean(item.locked);
        $("[data-layer-name]").textContent = item?.asset.name ?? "";
    }

    function sync() {
        if (!visible) { draw(); return; }
        menu.hidden = true;
        controls();
        renderLayers();
        syncFields();
        draw();
    }

    async function useAsset(asset) {
        if (!canEdit()) return;
        const entry = source, target = pick.value === "replace" ? active() : null;
        if (target?.locked) return;
        let art;
        try { art = await loadArt(asset); }
        catch { if (source === entry && visible) message("无法读取贴纸图片。", true); return; }
        if (source !== entry || !canEdit() || (target && active() !== target)) return;
        const width = art.naturalWidth || art.width, height = art.naturalHeight || art.height;
        checkpoint();
        if (target) {
            const scale = Math.min(target.w / width, target.h / height);
            target.w = width * scale;
            target.h = height * scale;
            target.asset = asset;
            target.art = art;
            target.cutoutArt = null;
            target.left = target.top = target.right = target.bottom = 0;
        } else {
            const scale = Math.min(image.naturalWidth * 0.45 / width, image.naturalHeight * 0.45 / height);
            const item = { id: ++layerId, asset, art, w: width * scale, h: height * scale,
                x: image.naturalWidth / 2, y: image.naturalHeight / 2, rotation: 0, opacity: 100,
                left: 0, top: 0, right: 0, bottom: 0, style: "none", mask: "none", blend: "source-over", filter: "" };
            draft.items.push(item);
            selectedLayer = item.id;
        }
        pick.value = "add";
        message();
        sync();
        await loadLibrary();
        if (disposed || !assets.has(asset.id)) return;
        recent = [asset.id, ...recent.filter(id => id !== asset.id)].slice(0, 32);
        if (tab === "recent") renderLibrary();
        try { await stickerStore("readwrite", store => store.put({ id: "recent", ids: recent })); }
        catch { if (source === entry && visible) message("最近记录无法保存。", true); }
    }

    upload.onchange = uploadFolder.onchange = async ({ currentTarget: input }) => {
        if (locked || saving || importing || !input.files.length) return;
        const files = [...input.files].filter(file => input === upload || file.type.startsWith("image/") || /\.(png|jpe?g|webp|gif|avif|bmp|ico|svg)$/i.test(file.name));
        if (!files.length) { input.value = ""; message("文件夹中没有可导入的图片。", true); return; }
        importing = true;
        controls();
        const added = [];
        let failed = 0;
        try {
            await loadLibrary();
            for (const blob of files) {
                if (disposed) return;
                if (blob.size > 25 * 1024 * 1024) { failed++; continue; }
                const record = { id: crypto.getRandomValues(new Uint32Array(4)).join("-"), name: blob.name, added: Date.now(), blob };
                const asset = localAsset(record);
                try {
                    await loadArt(asset);
                    asset.art = undefined;
                } catch {
                    URL.revokeObjectURL(asset.url);
                    assetUrls.delete(asset.url);
                    failed++;
                    continue;
                }
                if (disposed) return;
                assets.set(asset.id, asset);
                added.push(record);
            }
            if (added.length) await stickerStore("readwrite", store => {
                for (const record of added.slice(0, -1)) store.put(record);
                return store.put(added.at(-1));
            });
            message(failed ? `${failed} 张图片无法读取或超过 25 MB。` : "", Boolean(failed));
        } catch {
            if (!disposed) message("无法保存到本地贴纸库，本次仍可使用已导入图片。", true);
        } finally {
            importing = false;
            input.value = "";
            if (visible) { resetGallery(); controls(); }
        }
    };

    const modelSelect = $("[data-cutout-model]");
    $(".sticker-cutout").ontoggle = async event => {
        if (!event.target.open) return;
        try {
            const models = await cutoutModels();
            const selected = modelSelect.value;
            if (disposed) return;
            modelSelect.replaceChildren(...models.map(model => new Option(model, model)));
            if (!models.length) modelSelect.add(new Option("未安装抠图模型", ""));
            else if (models.includes(selected)) modelSelect.value = selected;
        } catch {
            if (!disposed) modelSelect.replaceChildren(new Option("无法读取本地模型", ""));
        }
        if (visible) controls();
    };
    modelSelect.onchange = controls;

    async function cutSticker(item) {
        const model = modelSelect.value;
        if (!item || item.locked || !model) return;
        const controller = new AbortController(), entry = source;
        cutout = controller;
        message("本地 ComfyUI 正在抠图…");
        sync();
        try {
            const art = item.art;
            const result = canvasFor(art.naturalWidth || art.width, art.naturalHeight || art.height);
            const ctx = result.getContext("2d");
            ctx.drawImage(art, 0, 0);
            const mask = await detectMask(result, model, controller.signal);
            if (controller.signal.aborted || source !== entry || disposed) return;
            ctx.globalCompositeOperation = "destination-in";
            ctx.drawImage(mask, 0, 0);
            checkpoint();
            item.cutoutArt = result;
            message();
        } catch (error) {
            if (!controller.signal.aborted && !disposed) message(error.message || "贴纸抠图失败。", true);
        } finally {
            if (cutout === controller) {
                cutout = null;
                sync();
            }
        }
    }

    function cancelCutout() {
        if (!cutout) return;
        cutout.abort();
        cutout = null;
        message();
    }

    function act(action) {
        if (action === "import" || action === "import-folder") {
            (action === "import" ? upload : uploadFolder).click();
            return;
        }
        if (!canEdit()) return;
        if (action === "undo" || action === "redo") { restore(action, action === "undo" ? "redo" : "undo"); return; }
        if (action === "apply") { void apply(); return; }
        if (action === "discard") {
            checkpoint();
            draft.items = [];
            selectedLayer = null;
            sync();
            return;
        }
        const item = active(), list = items();
        if (action === "paste" || action === "duplicate") {
            const original = action === "paste" ? clipboard : item;
            if (!original || (action === "duplicate" && original.locked)) return;
            checkpoint();
            const duplicate = { ...original, id: ++layerId, x: clamp(original.x + 12, 0, image.naturalWidth),
                y: clamp(original.y + 12, 0, image.naturalHeight), locked: false, hidden: false };
            list.push(duplicate);
            selectedLayer = duplicate.id;
            pick.value = "add";
            sync();
            return;
        }
        if (!item && (action !== "merge-all" || !list.some(layer => !layer.baked))) return;
        if (action === "cutout") { void cutSticker(item); return; }
        if (action === "copy") { clipboard = { ...item }; menu.hidden = true; return; }
        if (item?.locked && !["lock", "merge-all"].includes(action)) return;
        const index = list.indexOf(item), bottom = list.filter(layer => layer.baked).length;
        const order = { top: list.length - 1, up: index + 1, down: index - 1, bottom };
        if (action in order && (order[action] < bottom || order[action] >= list.length || order[action] === index)) return;
        checkpoint();
        if (action in order) {
            list.splice(index, 1);
            list.splice(order[action], 0, item);
        } else if (action === "delete" || action === "cut") {
            if (action === "cut") clipboard = { ...item };
            list.splice(index, 1);
            selectedLayer = list.findLast(layer => !layer.baked)?.id;
        } else if (action === "lock") item.locked = !item.locked;
        else if (action === "flipX" || action === "flipY") item[action] = !item[action];
        else if (action === "reset-cutout") item.cutoutArt = null;
        else if (action === "clear-crop") item.left = item.top = item.right = item.bottom = 0;
        else if (action === "merge" || action === "merge-all") {
            const end = action === "merge-all" ? list.length : index + 1;
            draft.items = list.slice(0, end).filter(layer => !layer.hidden).map(layer => ({ ...layer, baked: true })).concat(list.slice(end));
            selectedLayer = null;
        }
        pick.value = "add";
        sync();
    }

    async function apply() {
        if (!hasDraft(source)) return;
        const entry = source, pending = draft;
        saving = true;
        sync();
        try {
            const output = canvasFor(image.naturalWidth, image.naturalHeight);
            paint(output.getContext("2d"), 1);
            const blob = await png(output);
            if (source === entry && draft === pending && !locked && !disposed) {
                drafts.delete(entry);
                draft = null;
                onApply(blob, entry, "贴纸");
            }
        } catch {
            if (source === entry && visible) message("无法生成贴纸版本，请重试。", true);
        } finally {
            saving = false;
            sync();
        }
    }

    panel.addEventListener("click", event => {
        const button = event.target.closest("button");
        if (!button) return;
        if (button.dataset.tab) {
            tab = button.dataset.tab;
            categoryField.value = colorField.value = "";
            resetGallery();
        } else if (button.dataset.page) {
            page += Number(button.dataset.page);
            renderLibrary();
            gallery.scrollTop = 0;
        } else if (button.dataset.action) act(button.dataset.action);
    });
    searchField.oninput = categoryField.onchange = colorField.onchange = resetGallery;

    settings.addEventListener("input", event => {
        const item = active(), field = event.target;
        if (!canEdit() || !item || item.locked || !field.dataset.range) return;
        sliderStart ??= snapshot();
        item[field.dataset.range] = Number(field.value);
        $(`[data-number="${field.dataset.range}"]`).value = field.value;
        draw();
    });
    settings.addEventListener("change", event => {
        const item = active(), field = event.target;
        if (!canEdit() || !item || item.locked) return;
        const key = field.dataset.setting ?? field.dataset.number;
        if (field.dataset.range && sliderStart) {
            checkpoint(sliderStart);
            sliderStart = null;
        } else if (key) {
            const opposite = { left: "right", right: "left", top: "bottom", bottom: "top" }[key];
            const value = field.dataset.setting ? field.value : field.valueAsNumber;
            if (typeof value === "string" || Number.isFinite(value)) {
                checkpoint();
                item[key] = typeof value === "string" ? value : clamp(value, +field.min, opposite ? 95 - item[opposite] : +field.max);
            }
        }
        syncFields();
        controls();
        draw();
    });

    function point(event) {
        const rect = overlay.getBoundingClientRect();
        return { x: (event.clientX - rect.left) * image.naturalWidth / rect.width,
            y: (event.clientY - rect.top) * image.naturalHeight / rect.height };
    }

    function localPoint(item, p) {
        const cos = Math.cos(item.rotation * degrees), sin = Math.sin(item.rotation * degrees);
        const dx = p.x - item.x, dy = p.y - item.y;
        return { x: dx * cos + dy * sin, y: -dx * sin + dy * cos };
    }

    function hitItem(p) {
        return items().findLast(item => {
            if (item.hidden || item.baked) return false;
            const local = localPoint(item, p);
            return Math.abs(local.x) <= item.w / 2 && Math.abs(local.y) <= item.h / 2;
        });
    }

    function hitHandle(item, p) {
        if (!item || item.locked || item.hidden) return;
        const unit = image.naturalWidth / overlay.clientWidth, local = localPoint(item, p);
        return handles(item, unit).find(handle => Math.hypot(local.x - handle.x, local.y - handle.y) <= 9 * unit);
    }

    overlay.onpointerdown = event => {
        if (!canEdit() || comparing || !event.isPrimary || event.button !== 0) return;
        const p = point(event), handle = hitHandle(active(), p), item = handle ? active() : hitItem(p);
        selectedLayer = item?.id;
        pick.value = "add";
        sync();
        if (!item) return;
        event.stopPropagation();
        overlay.focus({ preventScroll: true });
        if (item.locked) return;
        drag = { pointer: event.pointerId, item, handle, p, initial: { ...item }, before: snapshot() };
        overlay.setPointerCapture(event.pointerId);
    };
    overlay.onpointermove = event => {
        if (!canEdit() || comparing) return;
        const p = point(event);
        if (drag?.pointer !== event.pointerId) {
            const handle = hitHandle(active(), p);
            overlay.style.cursor = handle?.kind === "rotate" ? "crosshair" : handle ? "nwse-resize" : hitItem(p) ? "move" : "";
            return;
        }
        const { item, handle, initial, p: start } = drag;
        if (!handle) {
            item.x = clamp(initial.x + p.x - start.x, 0, image.naturalWidth);
            item.y = clamp(initial.y + p.y - start.y, 0, image.naturalHeight);
        } else if (handle.kind === "rotate") {
            const old = Math.atan2(start.y - item.y, start.x - item.x), next = Math.atan2(p.y - item.y, p.x - item.x);
            const value = initial.rotation + (next - old) / degrees;
            const step = event.shiftKey ? 15 : 1;
            item.rotation = ((Math.round(value / step) * step + 180) % 360 + 360) % 360 - 180;
            $('[data-number="rotation"]').value = $('[data-range="rotation"]').value = item.rotation;
        } else {
            const local = localPoint(initial, p), origin = localPoint(initial, start);
            const dx = (local.x - origin.x) * handle.hx, dy = (local.y - origin.y) * handle.hy;
            const limit = Math.max(image.naturalWidth, image.naturalHeight) * 6;
            if (handle.hx && handle.hy) {
                const factor = clamp(1 + (dx * initial.w + dy * initial.h) / (initial.w ** 2 + initial.h ** 2), Math.min(1, 2 / Math.min(initial.w, initial.h)), limit / Math.max(initial.w, initial.h));
                item.w = initial.w * factor;
                item.h = initial.h * factor;
            } else if (handle.hx) item.w = clamp(initial.w + dx, 2, limit);
            else item.h = clamp(initial.h + dy, 2, limit);
            const sx = (item.w - initial.w) * handle.hx / 2, sy = (item.h - initial.h) * handle.hy / 2;
            const cos = Math.cos(initial.rotation * degrees), sin = Math.sin(initial.rotation * degrees);
            item.x = initial.x + sx * cos - sy * sin;
            item.y = initial.y + sx * sin + sy * cos;
        }
        draw();
    };
    overlay.onlostpointercapture = event => {
        if (drag?.pointer !== event.pointerId) return;
        const { item, initial, before } = drag;
        if (["x", "y", "w", "h", "rotation"].some(key => item[key] !== initial[key])) checkpoint(before);
        drag = null;
        controls();
    };
    overlay.oncontextmenu = event => {
        if (!canEdit() || comparing) return;
        const item = hitItem(point(event));
        if (!item && !clipboard) return;
        event.preventDefault();
        selectedLayer = item?.id;
        sync();
        const commands = item ? [["copy", "复制"], ["cut", "剪切"], ["paste", "粘贴"], ...tools] : [["paste", "粘贴"]];
        menu.replaceChildren(...commands.map(([action, label]) => {
            const button = document.createElement("button");
            button.type = "button";
            button.dataset.action = action;
            button.textContent = action === "lock" && item?.locked ? "解锁" : label;
            button.disabled = (action === "paste" && !clipboard) || Boolean(item?.locked && !["lock", "copy", "paste", "merge-all"].includes(action));
            return button;
        }));
        menu.hidden = false;
        menu.style.left = `${clamp(event.clientX, 0, Math.max(0, innerWidth - menu.offsetWidth - 8))}px`;
        menu.style.top = `${clamp(event.clientY, 0, Math.max(0, innerHeight - menu.offsetHeight - 8))}px`;
        overlay.focus({ preventScroll: true });
    };

    const root = panel.getRootNode();
    root.addEventListener("pointerdown", event => {
        if (!menu.hidden && !menu.contains(event.target)) menu.hidden = true;
    });
    root.querySelector("dialog").addEventListener("keydown", event => {
        if (!canEdit() || event.target.closest("input, select, textarea, dialog:not(.workbench), [contenteditable]")) return;
        const item = active(), key = event.key.toLowerCase(), mod = event.ctrlKey || event.metaKey;
        if (key === "escape" && !menu.hidden) {
            event.preventDefault();
            menu.hidden = true;
            return;
        }
        const shortcut = mod ? { z: event.shiftKey ? "redo" : "undo", y: "redo", c: item && "copy", x: item && "cut", v: clipboard && "paste",
            e: event.shiftKey ? item && "merge" : hasDraft(source) && "merge-all", l: event.shiftKey && item && "lock" }[key] : key === "delete" && item && "delete";
        if (shortcut) {
            event.preventDefault();
            act(shortcut);
        } else if (!mod && item && !item.locked && event.target === overlay && key.startsWith("arrow")) {
            event.preventDefault();
            checkpoint();
            const step = event.shiftKey ? 10 : 1;
            if (key === "arrowleft" || key === "arrowright") item.x = clamp(item.x + (key === "arrowleft" ? -step : step), 0, image.naturalWidth);
            else item.y = clamp(item.y + (key === "arrowup" ? -step : step), 0, image.naturalHeight);
            draw();
            controls();
        }
    });

    function setSource(entry) {
        if (entry !== source) {
            cancelCutout();
            source = entry;
            draft = entry && drafts.get(entry);
            selectedLayer = draft?.items.findLast(item => !item.baked)?.id;
            pick.value = "add";
            drag = sliderStart = null;
            message();
        }
        if (visible && entry && !draft) {
            draft = { items: [], undo: [], redo: [] };
            drafts.set(entry, draft);
        }
        sync();
    }

    return {
        setSource, hasDraft,
        show(value, entry) {
            if (visible === value) return;
            visible = value;
            if (visible) { void loadLibrary(); renderLibrary(); }
            else { menu.hidden = true; cancelCutout(); }
            setSource(entry);
        },
        compareChanged(value) {
            if (comparing === value) return;
            comparing = value;
            if (!overlay.hidden) draw();
        },
        lock(value) {
            if (value === locked) return;
            locked = value;
            if (visible) sync();
        },
        dispose() {
            disposed = true;
            cancelCutout();
            visible = false;
            resize.disconnect();
            for (const url of assetUrls) URL.revokeObjectURL(url);
        },
    };
}
