import { canvasFor } from "./edit-tools.js";

const unit = value => Math.max(0, Math.min(1, value));
const luma = (data, i) => 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];

export function paintHairDabs(context, line, source, faceClips, first = 0) {
    const { width, height, data } = source;
    const radius = line.radius * Math.min(width, height);
    const side = Math.ceil(radius * 2) + 1;
    const tile = canvasFor(side, side).getContext("2d");
    const pixels = tile.createImageData(side, side);
    const pigment = Number.parseInt(line.color.slice(1), 16);
    context.save();
    context.globalCompositeOperation = "source-over";
    context.globalAlpha = 1;
    for (const clip of faceClips) context.clip(clip, "evenodd");
    for (let n = first; n < line.dabs.length; n++) {
        const x = line.dabs[n].x * width, y = line.dabs[n].y * height;
        const seed = (Math.min(height - 1, Math.floor(y)) * width + Math.min(width - 1, Math.floor(x))) * 4;
        if (!data[seed + 3]) continue;
        const seedLight = luma(data, seed), seedRG = data[seed] - data[seed + 1], seedBG = data[seed + 2] - data[seed + 1];
        const left = Math.floor(x - radius), top = Math.floor(y - radius);
        const right = Math.min(width, left + side), bottom = Math.min(height, top + side);
        pixels.data.fill(0);
        for (let row = Math.max(0, top); row < bottom; row++) {
            const dy = row + 0.5 - y;
            for (let col = Math.max(0, left); col < right; col++) {
                const depth = 1 - Math.hypot(col + 0.5 - x, dy) / radius;
                if (depth <= 0) continue;
                const i = (row * width + col) * 4;
                if (!data[i + 3]) continue;
                const distance = 0.72 * Math.abs(luma(data, i) - seedLight) +
                    0.66 * Math.abs(data[i] - data[i + 1] - seedRG) + 0.66 * Math.abs(data[i + 2] - data[i + 1] - seedBG);
                const match = unit((60 - distance) / 35);
                if (!match) continue;
                const p = ((row - top) * side + col - left) * 4;
                pixels.data[p] = pigment >> 16;
                pixels.data[p + 1] = (pigment >> 8) & 255;
                pixels.data[p + 2] = pigment & 255;
                pixels.data[p + 3] = 255 * line.opacity * match * unit(depth / 0.78);
            }
        }
        tile.putImageData(pixels, 0, 0);
        context.drawImage(tile.canvas, left, top);
    }
    context.restore();
}

export function applyHairDye({ data, width, height }, layer) {
    const paint = layer.getImageData(0, 0, width, height).data;
    let changed = false;
    for (let i = 0; i < data.length; i += 4) {
        if (!data[i + 3] || !paint[i + 3]) continue;
        const light = luma(data, i), tint = luma(paint, i), amount = paint[i + 3] / 255;
        // Preserve the brightness differences between strands while shifting the overall tone.
        const tone = light * 0.78 + tint * 0.22;
        const saturation = 0.55 + 0.45 * unit(light / 90);
        for (let c = 0; c < 3; c++) {
            const target = Math.max(0, Math.min(255, tone + (paint[i + c] - tint) * saturation));
            const value = Math.round(data[i + c] + amount * (target - data[i + c]));
            changed ||= value !== data[i + c];
            data[i + c] = value;
        }
    }
    return changed;
}
