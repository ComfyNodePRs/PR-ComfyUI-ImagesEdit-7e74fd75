import { canvasFor } from "./edit-tools.js";
import { reshapeBodyRegion } from "./portrait-reshape.js";

const groups = [
    ["增高", [["height", "增高"]]],
    ["瘦身", [["legs", "腿"], ["waist", "腰"], ["arms", "手臂"]]],
    ["肩颈", [["shoulderWidth", "宽窄"], ["shoulderLift", "直角肩"], ["neck", "天鹅颈"]]],
    ["丰胸", [["chest", "丰胸"]]],
];
const clamp = (n, low, high) => Math.min(high, Math.max(low, n));

export const bodyControls = `<div id="body-controls" class="eye-controls" hidden>
    <div class="portrait-options reshape-groups" role="group" aria-label="塑形分类">
        ${groups.map(([label], i) => `<button type="button" data-body-group="${i}">${label}</button>`).join("")}
    </div>
    ${groups.map(([, rows], i) => `<div data-body-rows="${i}" class="reshape-sliders" hidden>
        ${rows.map(([key, label]) => `<div class="body-setting">
            <label class="beauty-strength eye-strength"><span>${label}<output for="body-${key}">0</output></span>
                <input type="range" id="body-${key}" data-body-value="${key}" aria-label="${label}强度" min="-100" max="100" value="0">
            </label>
            ${i ? `<button type="button" data-body-select="${key}" aria-label="框选${label}范围">框选</button>` : ""}
        </div>`).join("")}
    </div>`).join("")}
    <p class="beauty-hint" id="body-hint"></p>
    <div class="beauty-actions">
        <button type="button" id="body-reset">重置</button>
        <button type="button" class="primary" id="body-apply">应用到新版本</button>
    </div>
</div>`;

export function bodyEditor(panel, frame, refresh) {
    const controls = panel.querySelector("#body-controls");
    const tabs = [...controls.querySelectorAll("[data-body-group]")];
    const rows = [...controls.querySelectorAll("[data-body-rows]")];
    const sliders = [...controls.querySelectorAll("[data-body-value]")];
    const selectors = [...controls.querySelectorAll("[data-body-select]")];
    const height = controls.querySelector("#body-height"), hint = controls.querySelector("#body-hint");
    const resetButton = controls.querySelector("#body-reset"), apply = controls.querySelector("#body-apply");
    const overlay = document.createElement("div");
    overlay.className = "body-guides";
    overlay.hidden = true;
    overlay.innerHTML = `<button type="button" class="body-line" aria-label="增高范围上边界">↕</button>
        <button type="button" class="body-line" aria-label="增高范围下边界">↕</button><div class="body-box" hidden></div>`;
    frame.querySelector("#after-layer").append(overlay);
    const [upper, lower, box] = overlay.children;
    const regions = new Map();
    let group = 0, top = 0.25, bottom = 0.75, selected, selecting = false, gesture;

    const stretch = () => (bottom - top) * height.valueAsNumber * 0.00065;
    function screenY(y) {
        const delta = stretch();
        return (y + delta * clamp((y - top) / (bottom - top), 0, 1)) / (1 + delta);
    }
    function imageY(y) {
        const delta = stretch(), position = y * (1 + delta);
        return position <= top ? position : position >= bottom + delta ? position - delta :
            top + (position - top) * (bottom - top) / (bottom - top + delta);
    }
    function rectangle([x0, y0], [x1, y1]) {
        return [Math.min(x0, x1), Math.min(y0, y1), Math.max(x0, x1), Math.max(y0, y1)];
    }
    function drawGuides(enabled) {
        if (!enabled) {
            gesture = null;
            overlay.hidden = true;
            return;
        }
        const region = gesture?.region || regions.get(selected);
        overlay.hidden = group !== 0 && !selecting && !region;
        overlay.classList.toggle("body-selecting", selecting);
        upper.hidden = lower.hidden = group !== 0;
        upper.style.top = `${screenY(top) * 100}%`;
        lower.style.top = `${screenY(bottom) * 100}%`;
        box.hidden = group === 0 || !region;
        if (!box.hidden) {
            const [left, top, right, bottom] = region;
            box.style.cssText = `left:${left * 100}%;top:${screenY(top) * 100}%;width:${(right - left) * 100}%;height:${(screenY(bottom) - screenY(top)) * 100}%`;
        }
    }
    function changeLine(index, y) {
        if (index === 0) top = clamp(y, 0, bottom - 0.06);
        else bottom = clamp(y, top + 0.06, 1);
        refresh();
    }
    for (const [index, handle] of [upper, lower].entries()) {
        handle.onpointerdown = event => {
            if (event.button !== 0 || !event.isPrimary || gesture) return;
            event.stopPropagation();
            handle.setPointerCapture(event.pointerId);
            const rect = overlay.getBoundingClientRect();
            gesture = { id: event.pointerId, index, start: index ? bottom : top, y: event.clientY, extent: rect.height };
        };
        handle.onpointermove = event => {
            if (gesture?.id === event.pointerId) changeLine(index, gesture.start + (event.clientY - gesture.y) / gesture.extent);
        };
        handle.onlostpointercapture = () => { gesture = null; };
        handle.onkeydown = event => {
            if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
            event.preventDefault();
            changeLine(index, (index ? bottom : top) + (event.key === "ArrowUp" ? -0.01 : 0.01));
        };
    }
    function pointerPoint(event) {
        const rect = overlay.getBoundingClientRect();
        return [clamp((event.clientX - rect.left) / rect.width, 0, 1), imageY(clamp((event.clientY - rect.top) / rect.height, 0, 1))];
    }
    overlay.onpointerdown = event => {
        if (event.target !== overlay || !selecting || !event.isPrimary || event.button !== 0 || gesture) return;
        event.stopPropagation();
        event.preventDefault();
        overlay.setPointerCapture(event.pointerId);
        gesture = { id: event.pointerId, start: pointerPoint(event) };
    };
    overlay.onpointermove = event => {
        if (!selecting || gesture?.id !== event.pointerId) return;
        gesture.region = rectangle(gesture.start, pointerPoint(event));
        drawGuides(true);
    };
    overlay.onpointerup = event => {
        if (!selecting || gesture?.id !== event.pointerId) return;
        const region = rectangle(gesture.start, pointerPoint(event));
        gesture = null;
        if (region[2] - region[0] >= 0.02 && region[3] - region[1] >= 0.02) {
            regions.set(selected, region);
            selecting = false;
        }
        refresh();
    };
    overlay.onlostpointercapture = event => {
        if (event.target !== overlay || gesture?.id !== event.pointerId) return;
        gesture = null;
        refresh();
    };

    for (const [index, tab] of tabs.entries()) tab.onclick = () => {
        group = index;
        selected = groups[index][1].find(([key]) => regions.has(key))?.[0];
        selecting = false;
        gesture = null;
        refresh();
    };
    for (const button of selectors) button.onclick = () => {
        selected = button.dataset.bodySelect;
        selecting = true;
        refresh();
    };
    for (const slider of sliders) slider.oninput = () => {
        selected = slider.dataset.bodyValue;
        selecting = false;
        refresh();
    };
    function reset(toFirstTab = false) {
        top = 0.25;
        bottom = 0.75;
        selected = gesture = null;
        selecting = false;
        regions.clear();
        for (const slider of sliders) slider.value = "0";
        if (toFirstTab) group = 0;
    }
    resetButton.onclick = () => { reset(); refresh(); };
    const hasDraft = () => sliders.some(slider => slider.valueAsNumber &&
        (slider === height || regions.has(slider.dataset.bodyValue)));
    return {
        apply, reset, hasDraft,
        controls(active, ready, comparing) {
            controls.hidden = !active;
            drawGuides(active && ready && !comparing);
            if (!active) return;
            for (const [index, tab] of tabs.entries()) {
                rows[index].hidden = index !== group;
                tab.setAttribute("aria-pressed", String(index === group));
            }
            for (const button of selectors) {
                button.disabled = comparing;
                button.textContent = regions.has(button.dataset.bodySelect) ? "重选" : "框选";
                button.setAttribute("aria-pressed", String(selecting && button.dataset.bodySelect === selected));
            }
            for (const slider of sliders) {
                slider.disabled = slider !== height && !regions.has(slider.dataset.bodyValue);
                slider.closest("label").querySelector("output").value = slider.value;
            }
            hint.textContent = group === 0 ? "拖动两条横线，限定拉伸或压缩的范围。" : comparing ? "关闭对比后可以继续框选。" :
                selecting ? "在画布上拖动框住所选部位，四周留一点余量。" : "先框选要调整的部位，再拖动滑杆。";
            resetButton.disabled = !hasDraft() && top === 0.25 && bottom === 0.75 && !regions.size && !selecting;
            apply.disabled = !hasDraft();
        },
        render(output, canvas) {
            let changed = false;
            for (const slider of sliders) {
                const key = slider.dataset.bodyValue, region = regions.get(key);
                if (region && slider.valueAsNumber) changed = reshapeBodyRegion(output, key, slider.valueAsNumber / 100, region) || changed;
            }
            const { width, height: originalHeight } = output;
            const start = Math.round(top * originalHeight), end = Math.round(bottom * originalHeight);
            const delta = end > start ? Math.round(stretch() * originalHeight) : 0;
            if (!changed && !delta) return false;
            if (canvas.width !== width) canvas.width = width;
            if (canvas.height !== originalHeight + delta) canvas.height = originalHeight + delta;
            const ctx = canvas.getContext("2d");
            if (!delta) ctx.putImageData(output, 0, 0);
            else {
                const source = canvasFor(width, originalHeight);
                source.getContext("2d").putImageData(output, 0, 0);
                ctx.clearRect(0, 0, canvas.width, canvas.height);
                if (start) ctx.drawImage(source, 0, 0, width, start, 0, 0, width, start);
                ctx.drawImage(source, 0, start, width, end - start, 0, start, width, end - start + delta);
                if (end < originalHeight) ctx.drawImage(source, 0, end, width, originalHeight - end, 0, end + delta, width, originalHeight - end);
            }
            return true;
        },
    };
}
