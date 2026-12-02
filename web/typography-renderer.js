import { canvasFor } from "./edit-tools.js";

export const fonts = {
    sans: '"Microsoft YaHei", system-ui, sans-serif',
    serif: '"SimSun", Georgia, serif',
    mono: 'Consolas, monospace',
    kai: '"KaiTi", "STKaiti", serif',
};

const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });
export const backgroundDefaults = { color: "#20252b", opacity: 100, padding: 27, shape: "rounded" };
export const shadowDefaults = { color: "#222222", opacity: 65, blur: 16, x: 5, y: 12 };
export const glowDefaults = { color: "#ff8acf", opacity: 85, blur: 24, x: 0, y: 0 };

function fullHex(color) {
    return color.length === 4 ? color.replace(/([0-9a-f])/gi, "$1$1") : color;
}

export function textStyle(preset = {}) {
    const { outline, stroke, outerStroke, badge, badgeShape, shadow, fade, ...style } = preset;
    const strokes = outline ? [{ color: fullHex(stroke ?? "#20252b"), width: outline }] : [];
    if (outline && outerStroke) strokes.push({ color: fullHex(outerStroke), width: 9 });
    return {
        font: "sans", bold: true, italic: false, underline: false, strike: false, vertical: false,
        color: "#ffffff", fade: fade ?? "#ffb44f", finish: fade ? "gradient" : "solid",
        align: "center", opacity: 100, angle: 0, tracking: 0, leading: 0, warp: "none", bend: 55,
        strokes, background: badge ? { ...backgroundDefaults, color: badge.slice(0, 7),
            opacity: badge.length === 9 ? Math.round(parseInt(badge.slice(7), 16) / 2.55) : 100,
            shape: badgeShape ?? "rounded" } : null,
        shadow: shadow ? { ...shadowDefaults, opacity: 53, x: 0, y: 9 } : null, glow: null, ...style,
    };
}

function fontOf(layer) {
    const family = layer.font.startsWith("local:") ? JSON.stringify(layer.font.slice(6)) + ", sans-serif" : fonts[layer.font];
    return `${layer.italic ? "italic " : ""}${layer.bold ? 700 : 400} ${layer.size}px ${family}`;
}

function layoutText(ctx, layer, width) {
    const { size, text, vertical, tracking, leading, align, warp, bend } = layer;
    const space = size * tracking / 100;
    const lineStep = size * (1.25 + leading / 100);
    const lines = text.split("\n");
    const shapeText = vertical || warp !== "none" || (space && !("letterSpacing" in ctx));
    ctx.save();
    ctx.font = fontOf(layer);
    const pad = size * (layer.background?.padding ?? 12) / 100;
    const max = Math.max(1, width * .9 - 2 * pad);
    if (!shapeText) {
        if ("letterSpacing" in ctx) ctx.letterSpacing = space + "px";
        const widths = lines.map(line => Math.max(0, ctx.measureText(line).width));
        const rowWidth = Math.min(max, Math.max(size, ...widths));
        const glyphs = lines.map((text, index) => {
            const w = Math.min(max, widths[index]);
            const x = align === "left" ? (w - rowWidth) / 2 : align === "right" ? (rowWidth - w) / 2 : 0;
            return { text, x, y: (index - (lines.length - 1) / 2) * lineStep, angle: 0, width: w, max };
        });
        ctx.restore();
        return { width: rowWidth + pad * 2, height: (lines.length - 1) * lineStep + size * 1.25 + pad * 2, glyphs, space };
    }
    const rows = lines.map(line => Array.from(graphemes.segment(line), item => ({
        text: item.segment, width: ctx.measureText(item.segment).width,
    })));
    ctx.restore();
    const glyphs = [];
    if (vertical) {
        const step = Math.max(size * .25, size * 1.12 + space);
        const longest = Math.max(1, ...rows.map(row => row.length));
        rows.forEach((row, index) => {
            const unused = longest - row.length;
            const start = align === "left" ? 0 : align === "right" ? unused : unused / 2;
            row.forEach((glyph, i) => glyphs.push({
                ...glyph, x: (rows.length - 1 - index) * lineStep, y: (start + i) * step, angle: 0,
            }));
        });
    } else {
        const advances = rows.map(row => row.map(({ width }) => Math.max(size * .09, width + space)));
        const lengths = advances.map(row => row.reduce((sum, advance) => sum + advance, 0));
        const fit = Math.min(1, max / Math.max(size, ...lengths));
        const rowWidth = Math.max(size, ...lengths) * fit;
        rows.forEach((row, index) => {
            const length = Math.max(1, lengths[index]);
            const offset = align === "left" ? (length * fit - rowWidth) / 2 : align === "right" ? (rowWidth - length * fit) / 2 : 0;
            const height = Math.min(rowWidth * .32, size * 3) * bend / 100;
            let cursor = 0;
            row.forEach((glyph, i) => {
                const advance = advances[index][i];
                const t = (cursor + advance / 2) / length - .5;
                cursor += advance;
                let x = t * length * fit, y = 0, angle = 0;
                if (warp === "circle" && row.length > 1 && bend) {
                    const sweep = bend / 100 * (2 * Math.PI - .28);
                    const radius = length * fit / sweep;
                    angle = t * sweep;
                    x = radius * Math.sin(angle);
                    y = 2 * radius * Math.sin(angle / 2) ** 2;
                } else if (warp === "arc-up" || warp === "arc-down") {
                    const rise = warp === "arc-up" ? -height : height;
                    y = rise * (1 - 4 * t * t);
                    angle = Math.atan(-8 * rise * t / (length * fit));
                } else if (warp === "wave") {
                    y = height * .55 * Math.sin(2 * Math.PI * t);
                    angle = Math.atan(height * 1.1 * Math.PI * Math.cos(2 * Math.PI * t) / (length * fit));
                }
                glyphs.push({ ...glyph, width: glyph.width * fit, x: x + offset, y: y + index * lineStep, angle });
            });
        });
    }
    if (!glyphs.length) return { width: size + pad * 2, height: size + pad * 2, glyphs, space: 0 };
    let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity;
    for (const glyph of glyphs) {
        const cosine = Math.abs(Math.cos(glyph.angle)), sine = Math.abs(Math.sin(glyph.angle));
        const dx = (cosine * glyph.width + sine * size * 1.25) / 2;
        const dy = (sine * glyph.width + cosine * size * 1.25) / 2;
        left = Math.min(left, glyph.x - dx);
        right = Math.max(right, glyph.x + dx);
        top = Math.min(top, glyph.y - dy);
        bottom = Math.max(bottom, glyph.y + dy);
    }
    for (const glyph of glyphs) {
        glyph.x -= (left + right) / 2;
        glyph.y -= (top + bottom) / 2;
        glyph.max = Math.max(1, glyph.width);
    }
    return { width: right - left + pad * 2, height: bottom - top + pad * 2, glyphs, space: 0 };
}

function paintBackground(ctx, layer, bounds) {
    const background = layer.background;
    if (!background || !layer.text.trim()) return;
    const { width: w, height: h } = bounds;
    ctx.save();
    ctx.globalAlpha *= background.opacity / 100;
    ctx.fillStyle = background.color;
    ctx.beginPath();
    if (background.shape === "ticket") {
        const cut = Math.min(layer.size * .24, w / 4);
        ctx.moveTo(-w / 2 + cut, -h / 2);
        ctx.lineTo(w / 2, -h / 2);
        ctx.lineTo(w / 2, h / 2 - cut);
        ctx.lineTo(w / 2 - cut, h / 2);
        ctx.lineTo(-w / 2, h / 2);
        ctx.lineTo(-w / 2, -h / 2 + cut);
    } else {
        let radius = layer.size * .34;
        if (background.shape === "pill") radius = h / 2;
        else if (background.shape === "bar" || background.shape === "frame") radius = layer.size * .07;
        ctx.roundRect(-w / 2, -h / 2, w, h, radius);
    }
    ctx.fill();
    if (background.shape === "frame") {
        const inset = Math.min(layer.size * .11, w / 4);
        ctx.strokeStyle = layer.color;
        ctx.lineWidth = layer.size * .035;
        ctx.strokeRect(-w / 2 + inset, -h / 2 + inset, w - 2 * inset, h - 2 * inset);
    }
    ctx.restore();
}

function paintGlyphs(ctx, layer, layout, tint) {
    const { color, fade, finish, size, underline, strike } = layer;
    ctx.font = fontOf(layer);
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    if ("letterSpacing" in ctx) ctx.letterSpacing = layout.space + "px";
    ctx.lineJoin = "round";
    let fill = tint || color;
    if (!tint && (finish === "gradient" || finish === "metal")) {
        fill = ctx.createLinearGradient(0, -size * .48, 0, size * .48);
        fill.addColorStop(0, color);
        if (finish === "metal") {
            fill.addColorStop(.42, "#ffffff");
            fill.addColorStop(.52, color);
        }
        fill.addColorStop(1, fade);
    }
    const strokes = layer.strokes.length || finish !== "hollow" ? layer.strokes : [{ color, width: 8 }];
    const total = strokes.reduce((sum, stroke) => sum + stroke.width, 0);
    for (const item of layout.glyphs) {
        ctx.save();
        ctx.translate(item.x, item.y);
        if (item.angle) ctx.rotate(item.angle);
        let band = total;
        for (let i = strokes.length - 1; i >= 0; i--) {
            ctx.strokeStyle = tint || strokes[i].color;
            ctx.lineWidth = size * band / 100;
            ctx.strokeText(item.text, 0, 0, item.max);
            band -= strokes[i].width;
        }
        ctx.fillStyle = fill;
        if (finish !== "hollow") ctx.fillText(item.text, 0, 0, item.max);
        else {
            // Cut the interior on the isolated text surface, before drawing the background.
            ctx.globalCompositeOperation = "destination-out";
            ctx.fillText(item.text, 0, 0, item.max);
            ctx.globalCompositeOperation = "source-over";
        }
        const thickness = Math.max(.5, size * .055);
        if (underline) ctx.fillRect(-item.width / 2, size * .43, item.width, thickness);
        if (strike) ctx.fillRect(-item.width / 2, -size * .06, item.width, thickness);
        ctx.restore();
    }
}

function paintComposite(ctx, layer, layout) {
    const { size, opacity, shadow, glow, finish } = layer;
    const effects = [shadow, glow].filter(effect => effect?.opacity);
    if (!effects.length && opacity === 100 && finish !== "hollow") {
        paintBackground(ctx, layer, layout);
        paintGlyphs(ctx, layer, layout);
        return;
    }
    const outline = layer.strokes.reduce((sum, stroke) => sum + stroke.width, 0) / 200;
    const extra = Math.max(0, ...effects.map(effect => (3 * effect.blur + Math.max(Math.abs(effect.x), Math.abs(effect.y))) / 100));
    const pad = size * (.35 + outline + extra);
    const w = layout.width + 2 * pad, h = layout.height + 2 * pad;
    const transform = ctx.getTransform();
    const scale = Math.min(Math.hypot(transform.a, transform.b), 4096 / Math.max(w, h));
    const surface = canvasFor(Math.max(1, Math.ceil(w * scale)), Math.max(1, Math.ceil(h * scale)));
    const ink = canvasFor(surface.width, surface.height);
    const output = surface.getContext("2d"), mask = ink.getContext("2d");
    const center = context => context.setTransform(scale, 0, 0, scale, surface.width / 2, surface.height / 2);
    center(output);
    paintBackground(output, layer, layout);
    output.resetTransform();
    for (const effect of effects) {
        mask.resetTransform();
        mask.clearRect(0, 0, ink.width, ink.height);
        center(mask);
        paintGlyphs(mask, layer, layout, effect.color);
        output.globalAlpha = effect.opacity / 100;
        output.filter = effect.blur ? `blur(${effect.blur * size * scale / 100}px)` : "none";
        output.drawImage(ink, effect.x * size * scale / 100, effect.y * size * scale / 100);
    }
    mask.resetTransform();
    mask.clearRect(0, 0, ink.width, ink.height);
    center(mask);
    paintGlyphs(mask, layer, layout);
    output.globalAlpha = 1;
    output.filter = "none";
    output.drawImage(ink, 0, 0);
    const pixelWidth = surface.width / scale, pixelHeight = surface.height / scale;
    ctx.globalAlpha *= opacity / 100;
    ctx.drawImage(surface, -pixelWidth / 2, -pixelHeight / 2, pixelWidth, pixelHeight);
}

export function drawLayer(ctx, layer, width, selected = false) {
    const layout = layoutText(ctx, layer, width);
    ctx.save();
    ctx.translate(layer.x, layer.y);
    ctx.rotate(layer.angle * Math.PI / 180);
    if (layer.opacity && layer.text.trim()) {
        ctx.save();
        paintComposite(ctx, layer, layout);
        ctx.restore();
    }
    if (selected) {
        const transform = ctx.getTransform();
        ctx.strokeStyle = "#fff";
        ctx.lineWidth = 2 / Math.hypot(transform.a, transform.b);
        ctx.strokeRect(-layout.width / 2, -layout.height / 2, layout.width, layout.height);
        ctx.strokeStyle = "#176b55";
        ctx.lineWidth /= 2;
        ctx.strokeRect(-layout.width / 2, -layout.height / 2, layout.width, layout.height);
    }
    ctx.restore();
    return { width: layout.width, height: layout.height };
}
