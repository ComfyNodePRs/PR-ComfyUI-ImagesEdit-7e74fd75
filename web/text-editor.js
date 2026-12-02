import { canvasFor, png } from "./edit-tools.js";

const maxRegions = 3;

function fillRegion(ctx, region) {
    if (region.box) {
        ctx.fillRect(...region.box);
        return;
    }
    const { points, width } = region;
    ctx.beginPath();
    if (points.length === 1) {
        ctx.arc(...points[0], width / 2, 0, Math.PI * 2);
        ctx.fill();
        return;
    }
    ctx.moveTo(...points[0]);
    for (const point of points.slice(1)) ctx.lineTo(...point);
    ctx.lineWidth = width;
    ctx.lineCap = ctx.lineJoin = "round";
    ctx.stroke();
}

function drawGuide(ctx, regions, badge, width, height) {
    ctx.fillStyle = ctx.strokeStyle = "rgb(255 57 78 / 48%)";
    for (const region of regions) fillRegion(ctx, region);
    ctx.font = `bold ${badge}px system-ui`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    for (const [index, region] of regions.entries()) {
        const [left, top] = region.box ?? region.points[0];
        const x = Math.min(width - badge, Math.max(badge, left));
        const y = Math.min(height - badge, Math.max(badge, top - badge));
        ctx.fillStyle = "#20252b";
        ctx.beginPath();
        ctx.arc(x, y, badge * 0.75, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = "#fff";
        ctx.fillText(index + 1, x, y);
    }
}

export function textEditor($, recognize, submit) {
    const dialog = $("text-editor"), stage = $("text-stage"), original = $("text-image"), canvas = $("text-canvas");
    const options = $("text-options"), fields = $("text-fields"), status = $("text-status"), cancel = $("text-cancel");
    const lines = $("text-lines"), add = $("text-add-line"), scan = $("text-scan"), apply = $("text-apply");
    const modes = options.querySelectorAll("[data-text-mode]"), shapes = options.querySelectorAll("[data-text-shape]");
    const ctx = canvas.getContext("2d");
    let source, opening = false, working = false, mode, shape, regions, recognized, drag;

    function draw() {
        const { naturalWidth: width, naturalHeight: height } = original;
        const scale = canvas.width / width;
        ctx.setTransform(scale, 0, 0, canvas.height / height, 0, 0);
        ctx.clearRect(0, 0, width, height);
        drawGuide(ctx, regions[mode], 14 / scale, width, height);
        if (drag) {
            ctx.fillStyle = ctx.strokeStyle = "rgb(255 57 78 / 30%)";
            fillRegion(ctx, drag.region);
        }
    }

    function fit() {
        if (!dialog.open) return;
        const { naturalWidth: width, naturalHeight: height } = original;
        const scale = Math.min(stage.clientWidth / width, stage.clientHeight / height);
        canvas.width = Math.max(1, Math.round(width * scale));
        canvas.height = Math.max(1, Math.round(height * scale));
        canvas.style.width = original.style.width = `${canvas.width}px`;
        canvas.style.height = original.style.height = `${canvas.height}px`;
        draw();
    }
    const observer = new ResizeObserver(fit);

    function message(text = "", error = false) {
        status.textContent = text;
        status.classList.toggle("error", error);
    }

    function renderFields() {
        const selected = regions[mode];
        $("text-manual").hidden = mode !== "manual";
        $("text-recognized").hidden = mode !== "ocr";
        $("text-brush-size").hidden = shape !== "brush";
        canvas.classList.toggle("text-drawing", mode === "manual");
        for (const button of modes) button.setAttribute("aria-pressed", String(button.dataset.textMode === mode));
        for (const button of shapes) button.setAttribute("aria-pressed", String(button.dataset.textShape === shape));
        lines.replaceChildren(new Option(recognized.length ? "选择要修改的文字行" : "等待识别", ""));
        for (const [index, line] of recognized.entries()) {
            if (!regions.ocr.some(region => region.line === line)) lines.add(new Option(line.text, index));
        }
        lines.disabled = lines.options.length < 2 || selected.length === maxRegions;
        add.disabled = true;
        scan.disabled = recognized.length > 0;
        apply.disabled = !selected.length;
        fields.replaceChildren();
        for (const [index, region] of selected.entries()) {
            const row = document.createElement("div"), title = document.createElement("label");
            const input = document.createElement("textarea"), remove = document.createElement("button");
            row.className = "text-field";
            input.id = `text-replacement-${index}`;
            title.htmlFor = input.id;
            title.textContent = region.line ? `选区 ${index + 1} · ${region.line.text}` : `选区 ${index + 1}`;
            input.rows = 1;
            input.placeholder = "输入替换文字";
            input.value = region.text;
            input.oninput = () => { region.text = input.value; message(); };
            remove.type = "button";
            remove.textContent = "移除";
            remove.setAttribute("aria-label", `移除选区 ${index + 1}`);
            remove.onclick = () => { selected.splice(index, 1); message(); renderFields(); };
            row.append(title, input, remove);
            fields.append(row);
        }
        draw();
    }

    for (const button of modes) button.onclick = () => {
        mode = button.dataset.textMode;
        drag = null;
        message();
        renderFields();
    };
    for (const button of shapes) button.onclick = () => {
        shape = button.dataset.textShape;
        drag = null;
        message();
        renderFields();
    };
    lines.onchange = () => { add.disabled = !lines.value; };
    add.onclick = () => {
        if (mode !== "ocr" || !lines.value || regions.ocr.length >= maxRegions) return;
        const line = recognized[Number(lines.value)];
        const { naturalWidth: width, naturalHeight: height } = original;
        const [x, y, w, h] = line.box;
        const pad = Math.max(2, h * height * 0.15);
        const left = Math.max(0, x * width - pad), top = Math.max(0, y * height - pad);
        const right = Math.min(width, (x + w) * width + pad), bottom = Math.min(height, (y + h) * height + pad);
        regions.ocr.push({ line, box: [left, top, right - left, bottom - top], text: "" });
        message();
        renderFields();
        fields.lastElementChild.querySelector("textarea").focus();
    };

    function point(event) {
        const rect = canvas.getBoundingClientRect();
        const x = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));
        const y = Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height));
        return [x * original.naturalWidth, y * original.naturalHeight];
    }

    function extend(event) {
        const [x, y] = point(event), [left, top] = drag.start;
        if (drag.region.points) drag.region.points.push([x, y]);
        else drag.region.box = [Math.min(x, left), Math.min(y, top), Math.abs(x - left), Math.abs(y - top)];
    }

    canvas.onpointerdown = event => {
        if (working || mode !== "manual" || drag || event.button !== 0) return;
        if (regions.manual.length === maxRegions) {
            message("最多可同时修改 3 处，请先移除一个选区。", true);
            return;
        }
        message();
        const start = point(event), width = $("text-brush").valueAsNumber * original.naturalWidth / canvas.width;
        const region = shape === "brush" ? { points: [start], width, text: "" } : { box: [...start, 0, 0], text: "" };
        drag = { id: event.pointerId, start, region };
        canvas.setPointerCapture(event.pointerId);
        draw();
    };
    canvas.onpointermove = event => {
        if (drag?.id !== event.pointerId) return;
        extend(event);
        draw();
    };
    canvas.onpointerup = event => {
        if (drag?.id !== event.pointerId) return;
        const { region } = drag;
        const end = point(event);
        if (end[0] !== drag.start[0] || end[1] !== drag.start[1] || region.box) extend(event);
        drag = null;
        if (!region.box || (region.box[2] > 0 && region.box[3] > 0)) regions.manual.push(region);
        renderFields();
    };
    canvas.onlostpointercapture = event => {
        if (drag?.id !== event.pointerId) return;
        drag = null;
        draw();
    };

    function setWorking(waiting) {
        working = options.disabled = cancel.disabled = waiting;
    }

    scan.onclick = async () => {
        setWorking(true);
        message("正在本机识别文字…");
        try {
            recognized = await recognize(source.blob);
            message(recognized.length ? "请选择要修改的文字行。" : "没找到可辨认的文字，可以切换到手动选区。");
            renderFields();
        } catch (error) {
            message(error.message, true);
        } finally {
            setWorking(false);
        }
    };

    apply.onclick = async () => {
        const selected = regions[mode];
        if (selected.some(region => !region.text.trim())) {
            message("请填写每个选区的替换文字。", true);
            return;
        }
        setWorking(true);
        message("正在准备选区…");
        try {
            const width = original.naturalWidth, height = original.naturalHeight;
            const buffer = canvasFor(width, height), output = buffer.getContext("2d");
            output.drawImage(original, 0, 0);
            const badge = Math.min(60, Math.max(14, width / 65));
            drawGuide(output, selected, badge, width, height);
            const guide = await png(buffer);
            output.clearRect(0, 0, width, height);
            output.fillStyle = output.strokeStyle = "#fff";
            for (const region of selected) fillRegion(output, region);
            const drawing = await png(buffer);
            const replacements = selected.map(region => region.text);
            await submit({ source, guide, drawing, replacements, note: $("text-extra").value.trim() }, message);
            dialog.close();
        } catch (error) {
            message(error.message, true);
        } finally {
            setWorking(false);
        }
    };
    cancel.onclick = () => dialog.close();
    dialog.oncancel = event => { if (working) event.preventDefault(); };
    dialog.onclose = () => {
        observer.disconnect();
        canvas.width = canvas.height = 1;
        original.removeAttribute("src");
        source = drag = null;
    };

    return async (entry, stillSelected) => {
        if (dialog.open || opening) return;
        opening = true;
        try {
            original.src = entry.url;
            await original.decode();
            if (!stillSelected()) return;
            source = entry;
            mode = "manual";
            shape = "box";
            regions = { manual: [], ocr: [] };
            recognized = [];
            $("text-extra").value = "";
            $("text-advanced").open = false;
            message();
            dialog.showModal();
            fit();
            renderFields();
            observer.observe(stage);
        } finally {
            if (!dialog.open) original.removeAttribute("src");
            opening = false;
        }
    };
}
