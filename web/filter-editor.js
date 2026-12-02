import { canvasFor, png } from "./edit-tools.js";
import { colorPass, colors, filterGroups, optimizeScene, readPixels, recolorTarget, scenes } from "./color-effects.js";

const presets = Object.assign({}, ...Object.values(filterGroups));
const recentKey = "ComfyUI-ImagesEdit.recentFilters";
const basicTabs = {
    光效: [["fill", "补光"], ["brightness", "亮度"], ["contrast", "对比度"], ["highlights", "高光"], ["shadows", "暗部改善"], ["fade", "褪色"]],
    色彩: [["saturation", "饱和度"], ["temperature", "色温"], ["tint", "色调"]],
    细节: [["clarity", "清晰度"], ["sharpen", "锐化", 0], ["vignette", "暗角"], ["grain", "颗粒", 0], ["fringe", "色散", 0]],
};
const localTitles = { local: "局部调色", recolor: "局部换色", keep: "局部彩色" };

function choices(field, values, selected) {
    return `<div class="grade-choices" role="group">${values.map(value => `<button type="button" data-choice="${field}" data-value="${value}" aria-pressed="${value === selected}">${value}</button>`).join("")}</div>`;
}

function slider(field, label, value, min = -100) {
    return `<div class="grade-slider"><label>${label}<input type="range" data-grade="${field}" min="${min}" max="100" value="${value}"></label>
        <input type="number" aria-label="${label}数值" data-grade="${field}" min="${min}" max="100" value="${value}"></div>`;
}

function swatches(field, selected) {
    return `<div class="grade-choices" role="group" aria-label="颜色">${colors.map(([key, label, , hex]) =>
        `<button type="button" class="grade-swatch" style="--swatch:${hex}" title="${label}" aria-label="${label}" data-choice="${field}" data-value="${key}" aria-pressed="${key === selected}"></button>`).join("")}</div>`;
}

function newDraft() {
    return { preset: "", strength: 100, basic: {}, hsl: {}, split: {}, scene: "", optimize: 80, local: {}, recolor: "#4577ce", recolorAmount: 80, keepAmount: 100, localMode: "" };
}

export function filterEditor(panel, preview, sourceChanged, selectRegion, onApply) {
    const ctx = preview.getContext("2d");
    const $ = id => panel.querySelector(`#${id}`);
    let source, thumb, previewPixels, region, regionBitmap, regionRequest = 0, regionPixels, sourceRevision = 0;
    let draft = newDraft(), painting = 0, applying = false, locked = false, visible = false;
    let page = "滤镜", category = "全部", group = "basic", basicTab = "光效", localTab = "光效", advancedTab = "色调分离", tone = "高光", channel = "red";
    const expanded = new Set();
    let recent = [];
    try {
        const saved = JSON.parse(localStorage.getItem(recentKey));
        if (Array.isArray(saved)) recent = saved.filter(name => Object.hasOwn(presets, name)).slice(0, 12);
    } catch { /* Storage is optional. */ }

    panel.innerHTML = `
        <div id="grade-tabs"></div>
        <p id="grade-empty" class="grade-hint">导入或选择一张图片后开始。</p>
        <fieldset id="grade-fields" disabled>
            <div id="grade-filters">
                <div class="grade-categories" id="grade-categories"></div>
                <div id="grade-library"></div>
            </div>
            <div id="grade-color" hidden>
                <h2>全图编辑</h2>
                ${[["basic", "基础调色"], ["advanced", "高级调色"], ["optimize", "场景优化"], ...Object.entries(localTitles)].map(([key, name]) =>
                    `${key === "local" ? "<h2>局部编辑</h2>" : ""}<section class="grade-group"><button type="button" class="grade-heading" data-choice="group" data-value="${key}" aria-expanded="false">${name}<span aria-hidden="true"></span></button><div id="grade-${key}" class="grade-group-content" hidden></div></section>`).join("")}
            </div>
            <footer class="grade-actions">
                <button type="button" id="grade-reset" data-action="reset">重置</button>
                <button type="button" class="primary" id="grade-apply" data-action="apply">应用到新版本</button>
                <p role="status" id="grade-status" class="grade-hint"></p>
            </footer>
        </fieldset>`;

    function message(value = "") { $("grade-status").textContent = value; }

    function dirty() {
        return Boolean((draft.preset && draft.strength) || Object.values(draft.basic).some(Boolean) ||
            Object.values(draft.hsl).some(values => values.some(Boolean)) || Object.values(draft.split).some(values => values[1]) ||
            (draft.scene && draft.optimize) || (regionBitmap && (
                draft.localMode === "local" && Object.values(draft.local).some(Boolean) ||
                draft.localMode === "recolor" && draft.recolorAmount || draft.localMode === "keep" && draft.keepAmount)));
    }

    function controls() {
        $("grade-empty").hidden = Boolean(source);
        $("grade-fields").hidden = !source;
        $("grade-fields").disabled = !thumb || locked || applying;
        $("grade-reset").disabled = !dirty() && !draft.preset && !draft.scene && !region;
        $("grade-apply").disabled = !dirty();
        $("grade-apply").textContent = applying ? "正在导出…" : "应用到新版本";
    }

    function renderTabs() {
        $("grade-tabs").innerHTML = choices("page", ["滤镜", "调色"], page);
        $("grade-filters").hidden = page !== "滤镜";
        $("grade-color").hidden = page !== "调色";
    }

    function library() {
        const quick = ["全部", "最近", "基础", "自然", "美食", "人物"];
        $("grade-categories").innerHTML = `${choices("category", quick, category)}<select id="grade-category" aria-label="滤镜分类">
            <option value="全部">全部分类</option>${["最近", ...Object.keys(filterGroups)].map(name => `<option${name === category ? " selected" : ""}>${name}</option>`).join("")}</select>`;
        const groups = category === "全部" ? Object.entries(filterGroups) : [[category, category === "最近"
            ? Object.fromEntries(recent.map(name => [name, presets[name]])) : filterGroups[category]]];
        $("grade-library").innerHTML = groups.map(([name, filters]) => {
            const names = Object.keys(filters);
            const canExpand = category === "全部" && names.length > 6;
            const open = expanded.has(name);
            const rows = [];
            for (let i = 0; i < names.length; i += 3) {
                const row = names.slice(i, i + 3);
                const selected = row.includes(draft.preset);
                rows.push(`<div class="grade-grid"${i >= 6 && canExpand && !selected ? ` data-extra${open ? "" : " hidden"}` : ""}>${row.map(preset => `
                    <button class="grade-card" type="button" data-choice="preset" data-value="${preset}" aria-pressed="${preset === draft.preset}">
                        <canvas width="88" height="88" aria-hidden="true"></canvas><span>${preset}</span></button>`).join("")}</div>
                    ${selected ? `<div class="grade-strength">${slider("strength", "强度", draft.strength, 0)}<button type="button" data-action="cancel-filter">取消滤镜</button></div>` : ""}`);
            }
            return `<section class="grade-library-group" data-category="${name}"><header><h2>${name}</h2>${canExpand && rows.some(row => row.includes("data-extra"))
                ? `<button type="button" data-action="expand" aria-expanded="${open}">${open ? "收起" : "展开"}</button>` : ""}</header>${rows.join("") || '<p class="grade-hint">应用滤镜后，会在这里显示。</p>'}</section>`;
        }).join("");
        paintCards($("grade-library"));
    }

    function paintCards(container) {
        if (!thumb) return;
        for (const card of container.querySelectorAll(".grade-grid:not([hidden]) .grade-card")) {
            const ctx = card.firstElementChild.getContext("2d");
            const pixels = new ImageData(new Uint8ClampedArray(thumb.data), thumb.width, thumb.height);
            colorPass(pixels, presets[card.dataset.value]);
            ctx.putImageData(pixels, 0, 0);
        }
    }

    function basic(field, tab) {
        return choices(`${field}Tab`, Object.keys(basicTabs), tab) + basicTabs[tab].map(([key, label, min]) =>
            slider(`${field}.${key}`, label, draft[field][key] ?? 0, min)).join("");
    }

    function colorControls() {
        const scope = tone === "高光" ? "highlights" : "shadows";
        const tintHue = draft.split[scope]?.[0] ?? 0;
        const activeTint = colors.find(([, , hue]) => hue === tintHue)?.[0];
        const advanced = advancedTab === "HSL" ? swatches("channel", channel) + ["色相", "饱和度", "明度"].map((name, i) =>
            slider(`hsl.${channel}.${i}`, name, draft.hsl[channel]?.[i] ?? 0)).join("")
            : choices("tone", ["高光", "阴影"], tone) + swatches("splitColor", activeTint) + slider(`split.${scope}.1`, "饱和度", draft.split[scope]?.[1] ?? 0, 0);
        const choose = `<button type="button" data-action="region">${region ? "编辑选区" : "绘制选区"}</button>`;
        const maskHelp = `<p class="grade-hint">${region ? "已绘制选区" : "先用画笔标出要保留或编辑的区域。"}</p><div class="grade-choices">${choose}${region ? '<button type="button" data-action="clear-region">清除选区</button>' : ""}</div>`;
        const contents = {
            basic: basic("basic", basicTab),
            advanced: choices("advancedTab", ["色调分离", "HSL"], advancedTab) + advanced,
            optimize: choices("scene", Object.keys(scenes), draft.scene) + slider("optimize", "强度", draft.optimize, 0),
            local: maskHelp + basic("local", localTab),
            recolor: maskHelp + `<label class="grade-color-picker">目标颜色 <input type="color" id="grade-target" value="${draft.recolor}"></label>` + slider("recolorAmount", "强度", draft.recolorAmount, 0),
            keep: maskHelp + slider("keepAmount", "背景去色", draft.keepAmount, 0),
        };
        for (const button of panel.querySelectorAll('[data-choice="group"]')) {
            const key = button.dataset.value;
            const open = group === key;
            button.setAttribute("aria-expanded", String(open));
            button.lastChild.textContent = open ? "⌄" : "›";
            const content = $(`grade-${key}`);
            content.hidden = !open;
            content.innerHTML = open ? contents[key] + `<button type="button" class="grade-group-reset" data-action="reset-group">重置本组</button>` : "";
        }
    }

    function maskFor(width, height) {
        if (!regionBitmap) return null;
        const canvas = canvasFor(width, height);
        const ctx = canvas.getContext("2d", { willReadFrequently: true });
        ctx.filter = `blur(${Math.max(1, Math.max(width, height) * .002)}px)`;
        ctx.drawImage(regionBitmap, 0, 0, width, height);
        return ctx.getImageData(0, 0, width, height).data;
    }

    function grade(pixels, mask) {
        if (draft.preset) colorPass(pixels, presets[draft.preset], draft.strength / 100);
        if (draft.scene) colorPass(pixels, optimizeScene(draft.scene, thumb), draft.optimize / 100);
        const hsl = Object.values(draft.hsl).some(values => values.some(Boolean)) ? draft.hsl : null;
        const split = Object.values(draft.split).some(values => values[1]) ? draft.split : null;
        colorPass(pixels, { ...draft.basic, hsl, split });
        if (!mask) return;
        if (draft.localMode === "local") colorPass(pixels, draft.local, 1, mask);
        if (draft.localMode === "recolor") colorPass(pixels, { recolor: recolorTarget(draft.recolor) }, draft.recolorAmount / 100, mask);
        if (draft.localMode === "keep") colorPass(pixels, { keepColor: true }, draft.keepAmount / 100, mask);
    }

    function refresh() {
        controls();
        cancelAnimationFrame(painting);
        if (!visible || !previewPixels || !dirty()) {
            if (!preview.hidden) { preview.hidden = true; sourceChanged(false); }
            return;
        }
        painting = requestAnimationFrame(() => {
            const { data, width, height } = previewPixels;
            const pixels = new ImageData(new Uint8ClampedArray(data), width, height);
            grade(pixels, regionPixels);
            ctx.putImageData(pixels, 0, 0);
            if (preview.hidden) { preview.hidden = false; sourceChanged(true); }
        });
    }

    function clearRegion() {
        regionRequest++;
        regionBitmap?.close();
        region = regionBitmap = regionPixels = null;
    }

    function setSource(entry, image) {
        if (entry !== source) {
            source = entry;
            sourceRevision++;
            clearRegion();
            previewPixels = thumb = null;
            preview.width = preview.height = 1;
            draft = newDraft();
            message();
            if (visible) { library(); colorControls(); }
            refresh();
        }
        if (!visible || !entry || !image?.complete || image.src !== entry.url || !image.naturalWidth || thumb) return;
        try {
            const { naturalWidth: width, naturalHeight: height } = image;
            const scale = Math.min(1, 900 / Math.max(width, height));
            preview.width = Math.max(1, Math.round(width * scale));
            preview.height = Math.max(1, Math.round(height * scale));
            previewPixels = readPixels(image, preview.width, preview.height);
            thumb = readPixels(image, 88, 88, true);
            library();
            refresh();
        } catch {
            message("无法读取当前图片的像素。");
        }
    }

    async function setRegion(drawing) {
        if (!visible) return;
        clearRegion();
        const request = regionRequest;
        try {
            if (drawing) {
                const bitmap = await createImageBitmap(drawing.drawing);
                if (request !== regionRequest) { bitmap.close(); return; }
                region = drawing;
                regionBitmap = bitmap;
                regionPixels = maskFor(preview.width, preview.height);
            }
            colorControls();
            refresh();
        } catch {
            clearRegion();
            refresh();
            message("无法读取当前选区。");
        }
    }

    function show(active, entry, image) {
        if (visible === active) return;
        visible = active;
        if (!active) {
            sourceRevision++;
            draft = newDraft();
            clearRegion();
            previewPixels = thumb = null;
            preview.width = preview.height = 1;
            refresh();
            return;
        }
        message();
        renderTabs();
        colorControls();
        setSource(entry, image);
        if (!thumb) library();
    }

    function choose(key, value) {
        if (key === "page") {
            page = value;
            renderTabs();
            if (page === "滤镜") library();
            else colorControls();
        }
        if (key === "category") { category = value; library(); }
        if (key === "preset") { draft.preset = value; draft.strength = 100; library(); }
        if (key === "group") {
            group = group === value ? "" : value;
            if (Object.hasOwn(localTitles, value)) draft.localMode = value;
        }
        if (key === "basicTab") basicTab = value;
        if (key === "localTab") localTab = value;
        if (key === "advancedTab") advancedTab = value;
        if (key === "tone") tone = value;
        if (key === "channel") channel = value;
        if (key === "scene") draft.scene = value;
        if (key === "splitColor") {
            const scope = tone === "高光" ? "highlights" : "shadows";
            const [, , hue] = colors.find(([key]) => key === value);
            const amount = draft.split[scope]?.[1] ?? 0;
            draft.split[scope] = [hue, amount];
        }
        if (!["page", "category", "preset"].includes(key)) colorControls();
        refresh();
    }

    panel.oninput = event => {
        const input = event.target;
        if (input.id === "grade-target") {
            draft.localMode = "recolor";
            draft.recolor = input.value;
        }
        if (input.dataset.grade) {
            if (!Number.isFinite(input.valueAsNumber)) return;
            const field = input.dataset.grade;
            const value = Math.max(Number(input.min), Math.min(Number(input.max), Math.round(input.valueAsNumber)));
            const [group, name, index] = field.split(".");
            if (group === "local") draft.localMode = "local";
            if (group === "recolorAmount") draft.localMode = "recolor";
            if (group === "keepAmount") draft.localMode = "keep";
            if (index !== undefined) {
                draft[group][name] ??= group === "hsl" ? [0, 0, 0] : [0, 0];
                draft[group][name][index] = value;
            } else if (name) draft[group][name] = value;
            else draft[group] = value;
            for (const peer of panel.querySelectorAll(`[data-grade="${field}"]`)) if (input !== peer) peer.value = value;
        }
        message();
        refresh();
    };
    panel.onchange = ({ target }) => {
        if (target.id === "grade-category") choose("category", target.value);
        if (target.type === "number" && target.dataset.grade) {
            target.value = panel.querySelector(`input[type="range"][data-grade="${target.dataset.grade}"]`).value;
        }
    };
    panel.onclick = async ({ target }) => {
        const button = target.closest("button");
        if (!button || button.disabled) return;
        if (button.dataset.choice) { choose(button.dataset.choice, button.dataset.value); return; }
        switch (button.dataset.action) {
            case "expand": {
                const section = button.closest("section");
                const open = button.getAttribute("aria-expanded") !== "true";
                if (open) expanded.add(section.dataset.category);
                else expanded.delete(section.dataset.category);
                button.setAttribute("aria-expanded", String(open));
                button.textContent = open ? "收起" : "展开";
                for (const row of section.querySelectorAll("[data-extra]")) row.hidden = !open;
                if (open) paintCards(section);
                return;
            }
            case "region":
                try {
                    draft.localMode = group;
                    await selectRegion(source, region);
                }
                catch { message("无法打开选区画板。"); }
                return;
            case "clear-region": clearRegion(); break;
            case "reset":
                draft = newDraft();
                clearRegion();
                break;
            case "cancel-filter": draft.preset = ""; break;
            case "reset-group": {
                if (group === "advanced") {
                    draft.hsl = {};
                    draft.split = {};
                }
                if (group === "basic" || group === "local") draft[group] = {};
                if (group === "optimize") {
                    draft.scene = "";
                    draft.optimize = 80;
                }
                if (group === "recolor") {
                    draft.recolor = "#4577ce";
                    draft.recolorAmount = 0;
                }
                if (group === "keep") draft.keepAmount = 0;
                break;
            }
            case "apply": {
                const entry = source, revision = sourceRevision;
                const current = () => revision === sourceRevision && !locked;
                applying = true;
                controls();
                try {
                    const image = new Image();
                    image.src = entry.url;
                    await image.decode();
                    if (!current()) return;
                    const { naturalWidth: width, naturalHeight: height } = image;
                    const pixels = readPixels(image, width, height);
                    grade(pixels, draft.localMode ? maskFor(width, height) : null);
                    const canvas = canvasFor(width, height);
                    canvas.getContext("2d").putImageData(pixels, 0, 0);
                    const blob = await png(canvas);
                    if (!current()) return;
                    if (draft.preset && draft.strength) {
                        recent = [draft.preset, ...recent.filter(name => name !== draft.preset)].slice(0, 12);
                        try { localStorage.setItem(recentKey, JSON.stringify(recent)); } catch { /* Keep in memory. */ }
                    }
                    onApply(blob, entry, draft.preset && draft.strength ? draft.preset : "调色");
                    message("已保存为新图片版本。");
                } catch {
                    if (current()) message("无法导出这次调色，请重试。");
                } finally {
                    applying = false;
                    controls();
                }
                return;
            }
            default: return;
        }
        message();
        if (page === "滤镜") library();
        else colorControls();
        refresh();
    };

    return { show, setSource, setRegion, lock(value) { locked = value; controls(); } };
}
