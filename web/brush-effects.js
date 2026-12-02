import { canvasFor } from "./edit-tools.js";

const layers = ["blur", "mosaic", "clone", "doodle", "shape", "note", "lens"];
const tau = Math.PI * 2;
const colors = ["#ee597f", "#f34f43", "#ffac44", "#6bd69e", "#58a8fc", "#a078e9"];
const marks = { heart: "♥", flower: "✿", paw: "♣", star: "★", spark: "✦", moon: "☾", bolt: "ϟ" };
const distance = (a, b) => Math.hypot(b.x - a.x, b.y - a.y);

function circle(path, { x, y }, radius) {
    path.moveTo(x + radius, y);
    path.arc(x, y, radius, 0, tau);
}

function line(ctx, a, b) {
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
}

function trace(ctx, points, size) {
    if (points.length === 1) {
        circle(ctx, points[0], size / 2);
        ctx.fill();
    } else {
        ctx.moveTo(points[0].x, points[0].y);
        for (let i = 1; i < points.length; i++) ctx.lineTo(points[i].x, points[i].y);
        ctx.stroke();
    }
}

function arrow(ctx, from, to, size) {
    const angle = Math.atan2(to.y - from.y, to.x - from.x);
    const length = Math.min(distance(from, to) * .45, size);
    ctx.moveTo(to.x - Math.cos(angle - .48) * length, to.y - Math.sin(angle - .48) * length);
    ctx.lineTo(to.x, to.y);
    ctx.lineTo(to.x - Math.cos(angle + .48) * length, to.y - Math.sin(angle + .48) * length);
}

function heart(ctx, x, y, w, h) {
    ctx.moveTo(x, y - h * .18);
    ctx.bezierCurveTo(x - w * .53, y - h * .8, x - w * .86, y - h * .12, x, y + h * .5);
    ctx.bezierCurveTo(x + w * .86, y - h * .12, x + w * .53, y - h * .8, x, y - h * .18);
    ctx.closePath();
}

function strokeStyle(ctx, style) {
    const w = ctx.lineWidth;
    ctx.setLineDash({ dash: [w * 3, w * 2], dashArrow: [w * 3, w * 2], dot: [w * .1, w * 2.1], dashDot: [w * 3, w * 2, w * .1, w * 2] }[style] ?? []);
}

function doodle(ctx, op) {
    const { points, size, style, color } = op;
    if (!Object.hasOwn(marks, style) && !["scatter", "bubbles", "glow", "ribbon"].includes(style)) {
        strokeStyle(ctx, style);
        trace(ctx, points, size);
        if (points.length > 1 && (style === "arrow" || style === "dashArrow")) {
            ctx.setLineDash([]);
            ctx.beginPath();
            arrow(ctx, points[0], points.at(-1), size * 4);
            ctx.stroke();
        }
        return;
    }
    if (style === "glow") {
        ctx.shadowColor = color;
        ctx.shadowBlur = size * .65 * ctx.getTransform().a;
        trace(ctx, points, size);
        ctx.shadowBlur = 0;
        ctx.beginPath();
        ctx.strokeStyle = ctx.fillStyle = "#fff";
        ctx.lineWidth = size * .26;
        trace(ctx, points, ctx.lineWidth);
        return;
    }
    const stamp = (p, i) => {
        const angle = i * 2.39996, variation = .7 + .3 * Math.cos(angle);
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(style === "ribbon" ? angle : Math.sin(angle) * .35);
        ctx.beginPath();
        if (style === "scatter" || style === "bubbles") {
            ctx.lineWidth = size * .07;
            for (let n = 0; n < 3; n++) {
                const direction = angle + n * tau / 3;
                circle(ctx, { x: Math.cos(direction) * size * .43, y: Math.sin(direction) * size * .43 }, size * (.09 + n * .04) * variation);
            }
            if (style === "scatter") ctx.fill();
            else ctx.stroke();
        } else if (style === "ribbon") {
            ctx.fillStyle = colors[i % colors.length];
            ctx.ellipse(0, 0, size * .45, size * .12, 0, 0, tau);
            ctx.fill();
        } else {
            ctx.font = `${size * (1.05 + variation * .35)}px system-ui`;
            ctx.textAlign = "center";
            ctx.textBaseline = "middle";
            ctx.fillText(marks[style], 0, 0);
        }
        ctx.restore();
    };
    const step = Math.max(1, size * (style === "ribbon" ? .22 : .68));
    let remainder = step, index = 0;
    stamp(points[0], index++);
    for (let i = 1; i < points.length; i++) {
        const a = points[i - 1], b = points[i], length = distance(a, b);
        for (; remainder <= length; remainder += step) {
            stamp({ x: a.x + (b.x - a.x) * remainder / length, y: a.y + (b.y - a.y) * remainder / length }, index++);
        }
        remainder -= length;
    }
}

function shape(ctx, op) {
    const { points, style, size } = op, a = points[0], b = points.at(-1);
    const x = (a.x + b.x) / 2, y = (a.y + b.y) / 2;
    const width = Math.max(size / 2, Math.abs(b.x - a.x)), height = Math.max(size / 2, Math.abs(b.y - a.y));
    const left = x - width / 2, top = y - height / 2;
    strokeStyle(ctx, op.lineStyle === "solid" ? style : op.lineStyle);
    if (style === "rect") ctx.rect(left, top, width, height);
    else if (style === "ellipse" || style === "disk") ctx.ellipse(x, y, width / 2, height / 2, 0, 0, tau);
    else if (style === "heart" || style === "solidHeart") heart(ctx, x, y, width, height);
    else if (style === "triangle") {
        ctx.moveTo(x, top);
        ctx.lineTo(left + width, top + height);
        ctx.lineTo(left, top + height);
        ctx.closePath();
    } else if (style === "curve") {
        ctx.moveTo(a.x, a.y);
        ctx.bezierCurveTo(a.x, b.y, b.x, a.y, b.x, b.y);
    } else line(ctx, a, b);
    if (style === "disk" || style === "solidHeart") ctx.fill();
    else ctx.stroke();
    if (style === "arrow" || style === "dashArrow") {
        ctx.setLineDash([]);
        ctx.beginPath();
        arrow(ctx, a, b, size * 4);
        ctx.stroke();
    }
}

function note(ctx, op) {
    const { points, style, lineStyle, size } = op;
    const [a, b = a, c] = points;
    const isAngle = style === "angle";
    const from = isAngle ? b : a, to = isAngle ? c : points.at(-1);
    const axis = Math.atan2(to.y - from.y, to.x - from.x), length = distance(from, to);
    const mid = { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 };
    ctx.font = `${op.italic ? "italic " : ""}${op.bold ? "bold " : ""}${op.textSize}px ${op.font}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    let degrees, delta;
    if (isAngle) {
        const first = Math.atan2(a.y - b.y, a.x - b.x);
        delta = Math.atan2(Math.sin(axis - first), Math.cos(axis - first));
        degrees = Math.round(Math.abs(delta) * 180 / Math.PI);
    }
    const text = op.text || (isAngle ? `${degrees}°` : "");
    const textWidth = ctx.measureText(text).width;
    const textPoint = { ...mid };
    const labelOffset = (op.textSize * .85 + size) * (op.textPosition === "above" ? -1 : 1);
    if (op.textPosition === "above" || op.textPosition === "below") {
        textPoint.x -= Math.sin(axis) * labelOffset;
        textPoint.y += Math.cos(axis) * labelOffset;
    } else if (op.textPosition === "start" || op.textPosition === "end") {
        const side = op.textPosition === "start" ? -1 : 1;
        const offset = side * (length / 2 + textWidth / 2 + size * 2);
        textPoint.x += Math.cos(axis) * offset;
        textPoint.y += Math.sin(axis) * offset;
    }
    strokeStyle(ctx, lineStyle);
    if (isAngle) {
        line(ctx, a, b);
        ctx.lineTo(c.x, c.y);
        const radius = Math.min(distance(a, b), length) * .35;
        if (radius) {
            ctx.moveTo(b.x + Math.cos(axis - delta) * radius, b.y + Math.sin(axis - delta) * radius);
            ctx.arc(b.x, b.y, radius, axis - delta, axis, delta < 0);
        }
        const bisector = axis - delta / 2;
        textPoint.x = b.x + Math.cos(bisector) * (radius + op.textSize * .85);
        textPoint.y = b.y + Math.sin(bisector) * (radius + op.textSize * .85);
    } else if (style === "freeNote") {
        trace(ctx, op.points, size);
    } else if (style === "leader") {
        const elbow = { x: b.x - (b.x >= a.x ? 1 : -1) * Math.min(Math.abs(b.x - a.x) / 2, op.textSize), y: b.y };
        line(ctx, a, elbow);
        ctx.lineTo(b.x, b.y);
        textPoint.x = b.x + (b.x >= a.x ? 1 : -1) * (textWidth / 2 + size * 2);
        textPoint.y = b.y;
    } else if (text && op.textPosition === "center" && textWidth + size * 4 < length) {
        const gap = textWidth / 2 + size * 2;
        line(ctx, a, { x: mid.x - gap * Math.cos(axis), y: mid.y - gap * Math.sin(axis) });
        line(ctx, { x: mid.x + gap * Math.cos(axis), y: mid.y + gap * Math.sin(axis) }, b);
    } else line(ctx, a, b);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.beginPath();
    if (style === "dimension" || style === "ticks") {
        const r = Math.max(size * 2, op.textSize * .27), dx = Math.sin(axis) * r, dy = Math.cos(axis) * r;
        for (const p of [a, b]) {
            ctx.moveTo(p.x - dx, p.y + dy);
            ctx.lineTo(p.x + dx, p.y - dy);
        }
        if (style === "dimension") {
            arrow(ctx, b, a, r * 2);
            arrow(ctx, a, b, r * 2);
        }
    } else if (style === "leader") arrow(ctx, b, a, size * 4);
    ctx.stroke();
    if (!text) return;
    ctx.globalAlpha = op.textOpacity;
    ctx.fillStyle = ctx.strokeStyle = op.textColor;
    ctx.translate(textPoint.x, textPoint.y);
    ctx.rotate(op.textAngle * Math.PI / 180);
    ctx.fillText(text, 0, 0);
    if (op.underline) {
        ctx.lineWidth = Math.max(1, op.textSize / 18);
        ctx.beginPath();
        ctx.moveTo(-textWidth / 2, op.textSize * .56);
        ctx.lineTo(textWidth / 2, op.textSize * .56);
        ctx.stroke();
    }
}

function lens(ctx, image, op, width, height) {
    const [a, b] = op.points;
    const r = op.diameter / 2, ry = op.style === "wide" ? r * .7 : r;
    if (op.guide && distance(a, b) > 0) {
        line(ctx, a, b);
        ctx.stroke();
        ctx.beginPath();
        circle(ctx, a, Math.max(op.size, r * .045));
        ctx.fill();
    }
    ctx.beginPath();
    ctx.save();
    ctx.translate(b.x, b.y);
    ctx.rotate(op.rotation * Math.PI / 180);
    if (op.style === "round") circle(ctx, { x: 0, y: 0 }, r);
    else ctx.roundRect(-r, -ry, r * 2, ry * 2, r * .15);
    ctx.restore();
    ctx.save();
    ctx.clip();
    ctx.drawImage(image, b.x - a.x * op.zoom, b.y - a.y * op.zoom, width * op.zoom, height * op.zoom);
    ctx.restore();
    if (op.size) ctx.stroke();
}

function mosaic(ctx, image, width, height, op, scale) {
    const cell = Math.max(2, Math.round(op.amount * scale));
    const tiny = canvasFor(Math.ceil(width / cell), Math.ceil(height / cell));
    tiny.getContext("2d").drawImage(image, 0, 0, tiny.width, tiny.height);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(tiny, 0, 0, width, height);
    ctx.imageSmoothingEnabled = true;
    if (op.style === "pixel") return;
    const tile = canvasFor(cell * 3, cell * 2), ink = tile.getContext("2d");
    const glyphs = Array.from(op.text || "已隐藏");
    for (let i = 0; i < 6; i++) {
        const x = i % 3 * cell, y = Math.floor(i / 3) * cell;
        if (op.style === "colorGrid" || op.style === "pastel") {
            ink.fillStyle = op.style === "pastel" ? ["#ffdceb", "#d9f2ff", "#fff1ba"][i % 3] : colors[i];
            ink.fillRect(x, y, cell, cell);
        } else {
            ink.fillStyle = i % 2 ? "#1c253d" : "#fff";
            if (op.style === "checker") ink.fillRect(x, y, cell, cell);
            else {
                ink.font = `bold ${cell * .65}px system-ui`;
                ink.textAlign = "center";
                ink.textBaseline = "middle";
                const glyph = op.style === "text" ? glyphs[i % glyphs.length] : op.style === "stars" ? "★" : "●";
                ink.fillText(glyph, x + cell / 2, y + cell / 2);
            }
        }
    }
    ctx.globalAlpha = op.style === "text" ? .8 : .55;
    ctx.fillStyle = ctx.createPattern(tile, "repeat");
    ctx.fillRect(0, 0, width, height);
    ctx.globalAlpha = 1;
}

function blur(ctx, image, width, height, op, scale) {
    const radius = Math.max(.5, op.amount * scale);
    if (op.style === "soft") {
        ctx.filter = `blur(${radius * .5}px)`;
        ctx.drawImage(image, 0, 0, width, height);
        ctx.filter = "none";
        return;
    }
    // Mix translated, rotated or scaled samples into a local blur kernel.
    const { style } = op, samples = style === "motion" || style === "radial" || style === "spin" ? 9 : 13;
    ctx.globalCompositeOperation = "lighter";
    ctx.globalAlpha = 1 / samples;
    const center = op.points[0];
    const cx = Math.max(0, Math.min(width, center.x * scale)), cy = Math.max(0, Math.min(height, center.y * scale));
    for (let i = 0; i < samples; i++) {
        const t = (i / (samples - 1) - .5) * 2;
        let dx = 0, dy = 0;
        ctx.save();
        if (style === "motion") dx = radius * t;
        else if (style === "radial" || style === "spin") {
            ctx.translate(cx, cy);
            if (style === "radial") {
                const zoom = 1 + t * radius / Math.max(1, Math.min(width, height)) * 2;
                ctx.scale(zoom, zoom);
            } else ctx.rotate(t * radius / Math.max(1, Math.min(width, height)) * 2);
            ctx.translate(-cx, -cy);
        } else if (i) {
            const angle = (i - 1) * tau / (samples - 1);
            const r = radius * (i % 2 ? .46 : .87);
            const y = Math.sin(angle), x = Math.cos(angle);
            dx = r * x;
            dy = r * y;
            if (style === "drop") dx *= .65 + y * .35;
            if (style === "bokehHeart") { dx = r * x * (1 + y * .45); dy = r * y + r * Math.abs(x) * .5; }
            if (style === "hex") { dx = r * Math.cos(Math.round(angle * 6 / tau) * tau / 6); dy = r * Math.sin(Math.round(angle * 6 / tau) * tau / 6); }
            if (style === "bokehStar") { dx = radius * x * (i % 2 ? .36 : 1); dy = radius * y * (i % 2 ? .36 : 1); }
        }
        ctx.drawImage(image, dx, dy, width, height);
        ctx.restore();
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = "source-over";
}

function focusMask(ctx, op, width, height) {
    const [a, b = a] = op.points;
    const mode = op.region;
    if (mode === "manual") {
        trace(ctx, op.points, op.size);
        return;
    }
    ctx.fillRect(0, 0, width, height);
    ctx.globalCompositeOperation = "destination-out";
    if (mode === "auto") ctx.drawImage(op.mask, 0, 0, width, height);
    else if (mode === "circle") {
        const radius = Math.max(op.size * .5, distance(a, b));
        circle(ctx, a, radius);
        ctx.fill();
    } else {
        const angle = distance(a, b) > 1 ? Math.atan2(b.y - a.y, b.x - a.x) : 0;
        const diagonal = Math.hypot(width, height);
        ctx.translate(a.x, a.y);
        ctx.rotate(angle);
        ctx.fillRect(-diagonal, -op.size / 2, diagonal * 2, op.size);
    }
}

export function brushRenderer(canvas, image, cacheEffects = false) {
    const { width, height } = canvas;
    const pixelWidth = image.naturalWidth, pixelHeight = image.naturalHeight;
    const sx = width / pixelWidth, sy = height / pixelHeight;
    const output = canvas.getContext("2d");
    const layer = canvasFor(width, height).getContext("2d");
    let scratch, feather, transientEffect, transientKey;
    const effects = new Map();
    const settled = cacheEffects ? canvasFor(width, height).getContext("2d") : null;
    let lastOperations;

    function effect(op) {
        const center = op.style === "radial" || op.style === "spin" ? `${op.points[0].x}:${op.points[0].y}` : "";
        const key = JSON.stringify([op.kind, op.style, op.amount, op.kind === "mosaic" ? op.text : "", center]);
        if (cacheEffects && effects.has(key)) return effects.get(key);
        if (!cacheEffects && key === transientKey) return transientEffect.canvas;
        const target = cacheEffects ? canvasFor(width, height).getContext("2d") : transientEffect ??= canvasFor(width, height).getContext("2d");
        if (!cacheEffects) {
            target.clearRect(0, 0, width, height);
            transientKey = key;
        }
        if (op.kind === "mosaic") mosaic(target, image, width, height, op, sx);
        else blur(target, image, width, height, op, sx);
        if (cacheEffects) {
            if (effects.size === 4) effects.delete(effects.keys().next().value);
            effects.set(key, target.canvas);
        }
        return target.canvas;
    }

    function masked(op) {
        scratch ??= canvasFor(width, height).getContext("2d");
        scratch.clearRect(0, 0, width, height);
        scratch.save();
        scratch.scale(sx, sy);
        scratch.lineWidth = op.size;
        scratch.lineCap = scratch.lineJoin = "round";
        scratch.beginPath();
        if (op.kind === "blur") focusMask(scratch, op, pixelWidth, pixelHeight);
        else trace(scratch, op.points, op.size);
        scratch.restore();
        let target = scratch;
        if (op.kind === "blur" || op.kind === "clone") {
            feather ??= canvasFor(width, height).getContext("2d");
            feather.clearRect(0, 0, width, height);
            const soft = op.kind === "clone" ? op.size * .08 : op.amount * (op.depth ? .72 : .24);
            feather.filter = `blur(${Math.max(.25, soft * sx)}px)`;
            feather.drawImage(scratch.canvas, 0, 0);
            feather.filter = "none";
            target = feather;
        }
        target.globalCompositeOperation = "source-in";
        if (op.kind === "clone") {
            const start = op.points[0];
            target.drawImage(image, (start.x - op.sample.x) * sx, (start.y - op.sample.y) * sy, width, height);
        } else target.drawImage(effect(op), 0, 0);
        target.globalCompositeOperation = "source-over";
        return target.canvas;
    }

    return (operations, temporary = false) => {
        output.clearRect(0, 0, width, height);
        if (settled && lastOperations === operations) {
            output.drawImage(settled.canvas, 0, 0);
            return;
        }
        output.drawImage(image, 0, 0, width, height);
        for (const kind of layers) {
            const items = operations.filter(op => op.kind === kind);
            if (!items.length) continue;
            layer.clearRect(0, 0, width, height);
            for (const op of items) {
                layer.save();
                layer.globalAlpha = op.opacity;
                if (!op.erase && ["clone", "blur", "mosaic"].includes(kind)) {
                    if (op.style !== "original") layer.drawImage(masked(op), 0, 0);
                } else {
                    layer.scale(sx, sy);
                    layer.fillStyle = layer.strokeStyle = op.color;
                    layer.lineWidth = op.size || 1;
                    layer.lineCap = layer.lineJoin = "round";
                    layer.beginPath();
                    if (op.erase) {
                        layer.globalCompositeOperation = "destination-out";
                        trace(layer, op.points, op.size);
                    } else if (kind === "shape") shape(layer, op);
                    else if (kind === "note") note(layer, op);
                    else if (kind === "lens") lens(layer, image, op, pixelWidth, pixelHeight);
                    else doodle(layer, op);
                }
                layer.restore();
            }
            if (kind === "blur" || kind === "mosaic") output.globalCompositeOperation = "source-atop";
            output.drawImage(layer.canvas, 0, 0);
            output.globalCompositeOperation = "source-over";
        }
        if (settled && !temporary) {
            settled.clearRect(0, 0, width, height);
            settled.drawImage(canvas, 0, 0);
            lastOperations = operations;
        }
    };
}
