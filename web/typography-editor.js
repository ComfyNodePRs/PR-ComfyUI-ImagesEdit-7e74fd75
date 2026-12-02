import { canvasFor, png } from "./edit-tools.js";
import { catalog } from "./typography-catalog.js";

import { backgroundDefaults, drawLayer, glowDefaults, shadowDefaults, textStyle } from "./typography-renderer.js";

const presets = new Map(catalog.flatMap(([group, items]) => items.map(([id, name, style]) => [id, { id, name, group, style }])));
const libraryKey = "ComfyUI-ImagesEdit.typography";
const recommendedLimit = 6;
const colors = ["#ffffff", "#20252b", "#ffbd47", "#ee5b51", "#ee89ad", "#557ce7", "#229c7e"];
const systemFontCollator = new Intl.Collator("zh-CN", { numeric: true });
const effects = { background: ["背景", backgroundDefaults], shadow: ["投影", shadowDefaults], glow: ["外发光", glowDefaults] };

function slider(field, label, min, max) {
    return `<div class="type-slider"><span aria-hidden="true">${label}</span><input aria-label="${label}滑块" data-type-field="${field}" type="range" min="${min}" max="${max}"><input aria-label="${label}" data-type-field="${field}" type="number" min="${min}" max="${max}"></div>`;
}

function colorPicker(field, label) {
    return `<label class="type-color">${label}<input type="color" data-type-field="${field}"></label>`;
}

function effectPanel(key, fields) {
    const [label] = effects[key];
    return `<details class="type-section" id="type-${key}"><summary>${label}</summary><div class="type-section-body">
        <button type="button" data-type-effect="${key}"></button><div class="type-effect-fields" hidden>${fields}</div>
    </div></details>`;
}

export function typographyEditor(panel, overlay, image, previewChanged, onApply) {
    panel.innerHTML = `
        <div class="type-workspace" role="group" aria-label="文字工具">
            <button type="button" id="type-browse" aria-pressed="true">样式库</button><button type="button" id="type-edit" aria-pressed="false" disabled>编辑文字</button>
        </div>
        <p id="type-hint" class="type-hint" role="status"></p>
        <div id="type-library">
            <div class="type-search"><input id="type-search" type="search" placeholder="搜索文字样式" aria-label="搜索文字样式"><select id="type-category" aria-label="样式分类"><option value="">全部分类</option>${catalog.map(([name]) => `<option>${name}</option>`).join("")}</select></div>
            <div class="type-tabs" role="group" aria-label="文字样式库"><button type="button" data-type-tab="recommended">推荐</button><button type="button" data-type-tab="recent">最近</button><button type="button" data-type-tab="mine">我的</button></div>
            <button type="button" class="primary" id="type-add">＋ 添加文字</button>
            <div id="type-results"></div>
        </div>
        <fieldset class="type-fields" id="type-settings" hidden>
            <div class="type-row"><label>文字图层<select id="type-layers"></select></label><button type="button" id="type-remove">删除图层</button></div>
            <label>文字内容<textarea data-type-field="text" rows="2" maxlength="500"></textarea></label>
            <div class="type-font">
                <label>字体<select data-type-field="font" id="type-font"><optgroup label="常用字体"><option value="sans">黑体</option><option value="serif">宋体</option><option value="kai">楷体</option><option value="mono">等宽</option></optgroup><optgroup id="type-system-fonts" label="系统字体" hidden></optgroup></select></label>
                <label>字号（像素）<input data-type-field="size" type="number" min="1" max="4096"></label>
            </div>
            <div class="type-font-tools"><button type="button" id="type-load-fonts">读取系统字体</button><input id="type-font-search" type="search" aria-label="搜索系统字体" placeholder="搜索系统字体" hidden></div>
            <p id="type-font-status" class="type-hint" role="status"></p>
            <div class="type-palette" role="group" aria-label="文字颜色">
                ${colors.map(color => `<button type="button" data-type-color="${color}" style="--swatch:${color}" aria-label="字色 ${color}" aria-pressed="false"></button>`).join("")}
                <input type="color" aria-label="自定义字色" data-type-field="color">
            </div>
            <div class="type-format" role="group" aria-label="文字样式">
                <button type="button" data-type-toggle="bold" title="粗体" aria-label="粗体"><b>B</b></button>
                <button type="button" data-type-toggle="italic" title="斜体" aria-label="斜体"><i>I</i></button>
                <button type="button" data-type-toggle="underline" title="下划线" aria-label="下划线"><u>U</u></button>
                <button type="button" data-type-toggle="strike" title="删除线" aria-label="删除线"><s>字</s></button>
                <button type="button" data-type-toggle="vertical" title="竖排" aria-label="竖排">竖排</button>
            </div>
            <label>对齐<select data-type-field="align"><option value="left">左对齐</option><option value="center">居中</option><option value="right">右对齐</option></select></label>
            ${slider("opacity", "不透明度 (%)", 0, 100)}
            ${slider("tracking", "字距 (%)", -60, 160)}
            ${slider("leading", "行距 (%)", -100, 220)}
            ${slider("angle", "角度 (°)", -180, 180)}
            <details class="type-section" open><summary>文字特效</summary><div class="type-section-body">
                <label>填充<select data-type-field="finish"><option value="solid">纯色</option><option value="gradient">双色渐变</option><option value="metal">金属高光</option><option value="hollow">空心字</option></select></label>
                <div id="type-fade" hidden>${colorPicker("fade", "渐变颜色")}</div>
            </div></details>
            <details class="type-section" id="type-outline"><summary>描边</summary><div class="type-section-body">
                <div id="type-strokes"></div><button type="button" id="type-add-stroke">＋ 添加描边</button>
            </div></details>
            ${effectPanel("background", `${colorPicker("background.color", "背景颜色")}
                <label>形状<select data-type-field="background.shape"><option value="rounded">圆角</option><option value="pill">胶囊</option><option value="bar">矩形</option><option value="frame">边框</option><option value="ticket">切角标签</option></select></label>
                ${slider("background.opacity", "背景不透明度 (%)", 0, 100)}${slider("background.padding", "背景留白 (%)", 0, 100)}`)}
            ${effectPanel("shadow", `${colorPicker("shadow.color", "投影颜色")}
                ${slider("shadow.opacity", "投影不透明度 (%)", 0, 100)}${slider("shadow.blur", "投影模糊 (%)", 0, 80)}
                ${slider("shadow.x", "水平偏移 (%)", -100, 100)}${slider("shadow.y", "垂直偏移 (%)", -100, 100)}`)}
            ${effectPanel("glow", `${colorPicker("glow.color", "发光颜色")}
                ${slider("glow.opacity", "发光强度 (%)", 0, 100)}${slider("glow.blur", "发光范围 (%)", 1, 80)}`)}
            <details class="type-section" open><summary>变形</summary><div class="type-section-body">
                <label>形状<select data-type-field="warp"><option value="none">无变形</option><option value="arc-up">上弧</option><option value="arc-down">下弧</option><option value="wave">波浪</option><option value="circle">环形</option></select></label>
                <div id="type-bend" hidden>${slider("bend", "变形强度 (%)", 0, 100)}</div>
            </div></details>
            <div class="type-actions"><button type="button" id="type-discard">清空文字</button><button type="button" class="primary" id="type-apply">保存为版本</button></div>
        </fieldset>`;
    const $ = id => panel.querySelector(`#type-${id}`);
    const settings = $("settings"), font = $("font"), text = settings.querySelector("textarea");
    const tabs = panel.querySelectorAll("[data-type-tab]");
    const ctx = overlay.getContext("2d");
    const expanded = new Set();
    let favorites = [], recent = [];
    try {
        const saved = JSON.parse(localStorage.getItem(libraryKey) || "{}");
        if (Array.isArray(saved?.favorites)) favorites = saved.favorites.filter(id => presets.has(id));
        if (Array.isArray(saved?.recent)) recent = saved.recent.filter(id => presets.has(id)).slice(0, 24);
    } catch { /* The library still works for this session. */ }
    let tab = "recommended", source, visible = false, locked = false, saving = false;
    let layers = [], layer, drag, error = "";
    let editing = false, systemFonts = [];

    const ready = () => Boolean(visible && source && image.src === source.url && image.complete && image.naturalWidth);
    const canEdit = () => ready() && !locked && !saving;

    function draw() {
        const hidden = !ready() || !layers.length;
        if (!hidden) {
            const { naturalWidth: width, naturalHeight: height } = image;
            const scale = Math.min(1, 1600 / Math.max(width, height));
            const w = Math.max(1, Math.round(width * scale)), h = Math.max(1, Math.round(height * scale));
            if (overlay.width !== w || overlay.height !== h) { overlay.width = w; overlay.height = h; }
            ctx.setTransform(w / width, 0, 0, h / height, 0, 0);
            ctx.clearRect(0, 0, width, height);
            for (const item of layers) item.bounds = drawLayer(ctx, item, width, item === layer);
        }
        if (overlay.hidden !== hidden) {
            overlay.hidden = hidden;
            previewChanged();
        }
    }

    function controls() {
        $("add").disabled = !canEdit();
        settings.hidden = !editing || !layer;
        settings.disabled = !canEdit();
        $("library").hidden = editing && !!layer;
        $("edit").disabled = !layer;
        $("edit").setAttribute("aria-pressed", String(editing && !!layer));
        $("browse").setAttribute("aria-pressed", String(!editing || !layer));
        $("apply").disabled = !layers.some(item => item.text.trim());
        $("hint").textContent = error || (saving ? "正在保存文字版本…" : !ready() ? "请先导入或选择一张图片" : layer ? "拖动文字调整位置。切换图片前请保存文字版本。" : "");
        $("hint").classList.toggle("error", Boolean(error));
        $("results").querySelectorAll("[data-type-preset]").forEach(button => { button.disabled = !canEdit(); });
    }

    function showEdit(value) {
        editing = value && Boolean(layer);
        controls();
    }

    function renderFonts() {
        const current = layer?.font ?? "sans";
        const query = $("font-search").value.trim().toLowerCase();
        const list = $("system-fonts");
        const matches = systemFonts.filter(name => name.toLowerCase().includes(query));
        const selectedFont = current.startsWith("local:") ? current.slice(6) : "";
        const options = selectedFont && !matches.includes(selectedFont) ? [selectedFont, ...matches] : matches;
        list.replaceChildren(...options.map(name => new Option(name, "local:" + name)));
        list.hidden = !list.childElementCount;
        font.value = current;
        if (systemFonts.length) $("font-status").textContent = query ? `匹配 ${matches.length} 个字体` : `已读取 ${systemFonts.length} 个系统字体`;
    }

    $("load-fonts").onclick = async () => {
        const button = $("load-fonts"), status = $("font-status");
        if (!window.queryLocalFonts) {
            status.textContent = "请用 Chrome 或 Edge 打开 localhost 或 HTTPS 地址读取系统字体。";
            return;
        }
        button.disabled = true;
        status.textContent = "正在读取系统字体…";
        try {
            systemFonts = [...new Set((await window.queryLocalFonts()).map(item => item.family))].sort(systemFontCollator.compare);
            $("font-search").hidden = !systemFonts.length;
            status.textContent = systemFonts.length ? "" : "没有读取到系统字体。";
            renderFonts();
        } catch (error) {
            status.textContent = error.name === "NotAllowedError" ? "请在浏览器的站点权限里允许访问本地字体，再试一次。" : "无法读取系统字体，请重试。";
        } finally {
            button.disabled = false;
        }
    };
    $("font-search").oninput = renderFonts;

    function fieldTarget(key) {
        const parts = key.split(".");
        const property = parts.pop();
        return [parts.reduce((target, part) => target?.[part], layer), property];
    }

    function syncSettings() {
        for (const input of settings.querySelectorAll("[data-type-field]")) {
            const [target, property] = fieldTarget(input.dataset.typeField);
            if (target) input.value = target[property];
        }
        for (const button of settings.querySelectorAll("[data-type-toggle]")) {
            button.setAttribute("aria-pressed", String(layer[button.dataset.typeToggle]));
        }
        for (const button of settings.querySelectorAll("[data-type-color]")) {
            button.setAttribute("aria-pressed", String(layer.color === button.dataset.typeColor));
        }
        $("fade").hidden = !["gradient", "metal"].includes(layer.finish);
        $("bend").hidden = layer.warp === "none";
        for (const button of settings.querySelectorAll("[data-type-effect]")) {
            const key = button.dataset.typeEffect, active = Boolean(layer[key]);
            button.textContent = (active ? "移除" : "＋ 添加") + effects[key][0];
            button.nextElementSibling.hidden = !active;
            $(key).querySelector("summary").textContent = effects[key][0] + (active ? " · 已启用" : "");
        }
        $("outline").querySelector("summary").textContent = layer.strokes.length ? `描边 · ${layer.strokes.length} 层` : "描边";
        $("add-stroke").disabled = layer.strokes.length >= 6;
    }

    function renderStrokes() {
        $("strokes").innerHTML = layer.strokes.map((stroke, index) => `<div class="type-stroke">
            <div class="type-stroke-heading"><strong>描边 ${index + 1}</strong><button type="button" data-type-remove-stroke="${index}" aria-label="移除描边 ${index + 1}">移除</button></div>
            ${colorPicker(`strokes.${index}.color`, `描边 ${index + 1} 颜色`)}${slider(`strokes.${index}.width`, `描边 ${index + 1} 粗细 (%)`, 1, 40)}
        </div>`).join("");
    }

    function syncLayers() {
        $("layers").replaceChildren(...layers.map((item, index) => new Option(item.text.trim().slice(0, 18) || "空文字", index, false, item === layer)));
        if (layer) {
            renderFonts();
            renderStrokes();
            syncSettings();
        } else {
            editing = false;
        }
        controls();
        draw();
    }

    function storeLibrary() {
        try { localStorage.setItem(libraryKey, JSON.stringify({ favorites, recent })); }
        catch { /* Keep the current session's selections. */ }
    }

    function renderLibrary() {
        for (const button of tabs) button.setAttribute("aria-pressed", String(button.dataset.typeTab === tab));
        const query = $("search").value.trim().toLowerCase(), category = $("category").value;
        const groups = tab === "recommended" ? catalog.map(([name, items]) => [name, items.map(([id]) => id)])
            : [[tab === "recent" ? "最近使用" : "收藏样式", tab === "recent" ? recent : favorites]];
        const matches = groups.map(([name, ids]) => [name, ids.map(id => presets.get(id)).filter(preset =>
            (!category || preset.group === category) && `${preset.name} ${preset.group}`.toLowerCase().includes(query))]).filter(([, items]) => items.length);
        $("results").innerHTML = matches.length ? matches.map(([name, items]) => {
            const showAll = expanded.has(name) || Boolean(query || category) || tab !== "recommended";
            return `<section class="type-group"><div class="type-group-title"><h3>${name}</h3>${items.length > recommendedLimit && !query && !category && tab === "recommended"
                ? `<button type="button" data-type-group="${name}" aria-expanded="${showAll}">${showAll ? "收起" : `全部 ${items.length} ›`}</button>` : ""}</div>
                <div class="type-grid">${(showAll ? items : items.slice(0, recommendedLimit)).map(({ id, name }) => `<div class="type-card"><button type="button" data-type-preset="${id}" aria-label="使用 ${name}"><canvas width="180" height="100" aria-hidden="true"></canvas><span>${name}</span></button><button type="button" class="type-favorite" data-type-favorite="${id}" aria-label="收藏 ${name}" aria-pressed="${favorites.includes(id)}">${favorites.includes(id) ? "★" : "☆"}</button></div>`).join("")}</div></section>`;
        }).join("") : `<p class="type-hint">${query || category ? "没有匹配的文字样式" : tab === "mine" ? "点击样式卡片上的☆收藏" : "使用过的样式会显示在这里"}</p>`;
        for (const button of $("results").querySelectorAll("[data-type-preset]")) {
            const preset = presets.get(button.dataset.typePreset), canvas = button.firstElementChild;
            drawLayer(canvas.getContext("2d"), { ...textStyle(preset.style), text: preset.name, size: 32, x: 90, y: 55 }, canvas.width);
        }
        controls();
    }

    function addLayer(preset) {
        if (!canEdit()) return;
        const { naturalWidth: width, naturalHeight: height } = image;
        const size = Math.max(1, Math.round(Math.min(width, height) * .085));
        const offset = layers.length % 7 * size * .38;
        layer = { ...textStyle(preset?.style), text: preset?.name ?? "添加文字", size, x: width / 2, y: height / 2 + offset };
        layers.push(layer);
        error = "";
        editing = true;
        syncLayers();
        text.focus();
        text.select();
    }

    $("add").onclick = () => addLayer();
    $("search").oninput = $("category").onchange = renderLibrary;
    for (const button of tabs) button.onclick = () => { tab = button.dataset.typeTab; renderLibrary(); };
    $("results").onclick = event => {
        const button = event.target.closest("button");
        if (!button) return;
        const { typePreset, typeFavorite, typeGroup } = button.dataset;
        if (typePreset && canEdit()) {
            recent = [typePreset, ...recent.filter(id => id !== typePreset)].slice(0, 24);
            storeLibrary();
            if (tab === "recent") renderLibrary();
            addLayer(presets.get(typePreset));
        } else if (typeFavorite) {
            favorites = favorites.includes(typeFavorite) ? favorites.filter(id => id !== typeFavorite) : [...favorites, typeFavorite];
            storeLibrary();
            renderLibrary();
            $("results").querySelector(`[data-type-favorite="${typeFavorite}"]`)?.focus({ preventScroll: true });
        } else if (typeGroup) {
            if (expanded.has(typeGroup)) expanded.delete(typeGroup);
            else expanded.add(typeGroup);
            renderLibrary();
            $("results").querySelector(`[data-type-group="${typeGroup}"]`)?.focus({ preventScroll: true });
        }
    };
    $("browse").onclick = () => showEdit(false);
    $("edit").onclick = () => showEdit(true);
    $("layers").onchange = () => { layer = layers[Number($("layers").value)]; syncLayers(); };
    settings.addEventListener("input", event => {
        const input = event.target, key = input.dataset.typeField;
        if (!key || !layer || !canEdit()) return;
        const [target, property] = fieldTarget(key);
        if (input.type === "number" && (!input.validity.valid || !Number.isFinite(input.valueAsNumber))) return;
        target[property] = ["range", "number"].includes(input.type) ? input.valueAsNumber : input.value;
        if (key === "warp" && layer.warp !== "none") layer.vertical = false;
        if (key === "text") $("layers").selectedOptions[0].textContent = layer.text.trim().slice(0, 18) || "空文字";
        error = "";
        if (key !== "text") syncSettings();
        controls();
        draw();
    });
    settings.addEventListener("focusout", event => {
        const input = event.target;
        if (!layer || input.type !== "number" || !input.dataset.typeField) return;
        const [target, property] = fieldTarget(input.dataset.typeField);
        if (target) input.value = target[property];
    });
    settings.addEventListener("click", event => {
        const button = event.target.closest("button");
        if (!button || !layer || !canEdit()) return;
        const { typeColor, typeEffect, typeToggle, typeRemoveStroke } = button.dataset;
        if (typeColor) layer.color = typeColor;
        else if (typeToggle) {
            layer[typeToggle] = !layer[typeToggle];
            if (typeToggle === "vertical" && layer.vertical) layer.warp = "none";
        } else if (typeEffect) {
            layer[typeEffect] = layer[typeEffect] ? null : { ...effects[typeEffect][1] };
        } else if (typeRemoveStroke !== undefined) {
            const index = Number(typeRemoveStroke);
            layer.strokes.splice(index, 1);
            renderStrokes();
            $("add-stroke").disabled = false;
            $("add-stroke").focus();
        } else return;
        error = "";
        syncSettings();
        controls();
        draw();
    });
    $("add-stroke").onclick = () => {
        if (!canEdit() || !layer || layer.strokes.length >= 6) return;
        layer.strokes.push({ color: layer.strokes.length % 2 ? "#ffffff" : "#20252b", width: 8 });
        renderStrokes();
        syncSettings();
        $("strokes").lastElementChild.querySelector("input").focus();
        draw();
    };
    $("remove").onclick = () => {
        const index = layers.indexOf(layer);
        layers.splice(index, 1);
        layer = layers[Math.min(index, layers.length - 1)];
        syncLayers();
    };
    $("discard").onclick = () => { layers = []; layer = null; error = ""; syncLayers(); };
    $("apply").onclick = async () => {
        if (!canEdit()) return;
        const entry = source, draft = layers;
        const { naturalWidth: width, naturalHeight: height } = image;
        saving = true;
        error = "";
        controls();
        try {
            const buffer = canvasFor(width, height), output = buffer.getContext("2d");
            output.drawImage(image, 0, 0);
            for (const item of draft) drawLayer(output, item, width);
            const blob = await png(buffer);
            if (source === entry && layers === draft && visible && !locked) onApply(blob, entry, "文字");
        } catch {
            if (source === entry) error = "无法保存文字版本，请重试";
        } finally {
            saving = false;
            controls();
        }
    };

    function point(event) {
        const rect = overlay.getBoundingClientRect();
        return [(event.clientX - rect.left) * image.naturalWidth / rect.width, (event.clientY - rect.top) * image.naturalHeight / rect.height];
    }

    function move(x, y) {
        layer.x = Math.max(0, Math.min(image.naturalWidth, x));
        layer.y = Math.max(0, Math.min(image.naturalHeight, y));
        draw();
    }

    overlay.onpointerdown = event => {
        if (!canEdit() || !event.isPrimary || event.button !== 0) return;
        const [x, y] = point(event);
        const hit = layers.findLast(item => {
            const theta = item.angle * Math.PI / 180, dx = x - item.x, dy = y - item.y;
            return Math.abs(dx * Math.cos(theta) + dy * Math.sin(theta)) <= item.bounds.width / 2
                && Math.abs(-dx * Math.sin(theta) + dy * Math.cos(theta)) <= item.bounds.height / 2;
        });
        if (!hit) return;
        event.stopPropagation();
        layer = hit;
        drag = { id: event.pointerId, x: x - hit.x, y: y - hit.y };
        overlay.setPointerCapture(event.pointerId);
        overlay.focus({ preventScroll: true });
        syncLayers();
    };
    overlay.onpointermove = event => {
        if (drag?.id !== event.pointerId || !canEdit()) return;
        const [x, y] = point(event);
        move(x - drag.x, y - drag.y);
    };
    overlay.onlostpointercapture = () => { drag = null; };
    overlay.onkeydown = event => {
        const step = event.shiftKey ? 10 : 1;
        const delta = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[event.key];
        if (!layer || !canEdit() || !Array.isArray(delta)) return;
        event.preventDefault();
        move(layer.x + delta[0], layer.y + delta[1]);
    };

    function setSource(entry) {
        if (source !== entry) {
            source = entry;
            layers = [];
            layer = drag = null;
            error = "";
        }
        syncLayers();
    }

    return {
        setSource,
        show(active, entry) {
            if (active === visible) return;
            visible = active;
            if (active) renderLibrary();
            setSource(entry);
        },
        lock(value) {
            locked = value;
            if (visible) controls();
        },
    };
}
