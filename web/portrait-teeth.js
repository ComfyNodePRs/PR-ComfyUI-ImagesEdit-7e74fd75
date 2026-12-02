import { canvasFor } from "./edit-tools.js";
import { eyeBrushMask } from "./portrait-eyes.js";

const unit = value => Math.max(0, Math.min(1, value));
const luma = (r, g, b) => 0.299 * r + 0.587 * g + 0.114 * b;
const redLimit = 44;
const gumColor = (data, i) => data[i + 1] >= 80 && (data[i] - data[i + 1] >= redLimit || data[i + 2] - data[i + 1] >= 37);

export function sampleTeeth({ data, width, height }, mouths) {
    const regions = [];
    for (const mouth of mouths) {
        const outline = mouth.map(p => [p.x * width, p.y * height]);
        const [a, b] = [outline[0], outline[10]];
        const span = Math.hypot(b[0] - a[0], b[1] - a[1]);
        if (span < 6) continue;
        const ux = (b[0] - a[0]) / span, uy = (b[1] - a[1]) / span;
        const x = Math.max(0, Math.floor(Math.min(...outline.map(p => p[0]))));
        const y = Math.max(0, Math.floor(Math.min(...outline.map(p => p[1]))));
        const w = Math.min(width, Math.ceil(Math.max(...outline.map(p => p[0])))) - x;
        const h = Math.min(height, Math.ceil(Math.max(...outline.map(p => p[1])))) - y;
        if (w < 4 || h < 3) continue;
        const cx = a[0] - x, cy = a[1] - y;
        const lower = Math.max(...outline.map(([px, py]) => (py - a[1]) * ux - (px - a[0]) * uy));
        const upper = Math.min(...outline.map(([px, py]) => (py - a[1]) * ux - (px - a[0]) * uy));
        const opening = lower - upper;
        if (opening < 2.4 || opening < span * 0.045) continue;

        const mask = canvasFor(w, h).getContext("2d", { willReadFrequently: true });
        mask.beginPath();
        for (const [px, py] of outline) mask.lineTo(px - x, py - y);
        mask.closePath();
        mask.fill();
        const coverage = mask.getImageData(0, 0, w, h).data;
        const scores = new Float32Array(w * h), light = new Uint32Array(256);
        let count = 0;
        for (let p = 0; p < scores.length; p++) {
            if (!coverage[p * 4 + 3]) continue;
            const i = ((y + Math.floor(p / w)) * width + x + p % w) * 4;
            if (!data[i + 3]) continue;
            const r = data[i], g = data[i + 1], b = data[i + 2];
            // Red and magenta tones within the opening are usually gums or tongue.
            const neutral = unit((redLimit - (r - g)) / 24) * unit((37 - (b - g)) / 27);
            scores[p] = neutral;
            if (neutral > 0.6 && coverage[p * 4 + 3] >= 200) {
                light[Math.round(luma(r, g, b))]++;
                count++;
            }
        }
        if (!count) continue;
        let peak = 255, rank = count * 0.23;
        for (; peak > 0 && rank > light[peak]; peak--) rank -= light[peak];
        if (peak < 95) continue;
        const cutoff = Math.max(74, peak * 0.70);
        const weights = new Uint8Array(w * h);
        const columns = Math.ceil(span) + 1;
        const edge = new Float32Array(columns).fill(-Infinity), top = new Float32Array(columns).fill(Infinity);
        let toothCount = 0;
        for (let p = 0; p < weights.length; p++) {
            if (!scores[p]) continue;
            const px = p % w + 0.5 - cx, py = Math.floor(p / w) + 0.5 - cy;
            const i = ((y + Math.floor(p / w)) * width + x + p % w) * 4;
            const amount = scores[p] * unit((luma(data[i], data[i + 1], data[i + 2]) - cutoff) / 31);
            weights[p] = Math.round(amount * coverage[p * 4 + 3]);
            if (weights[p] < 130) continue;
            toothCount++;
            const column = Math.round(px * ux + py * uy), depth = py * ux - px * uy;
            if (column > 0 && column < columns - 1 && depth < lower - opening * 0.17) {
                edge[column] = Math.max(edge[column], depth);
                top[column] = Math.min(top[column], depth);
            }
        }
        if (toothCount < Math.max(4, span * opening * 0.05)) continue;
        const shifts = new Float32Array(columns);
        const radius = Math.max(2, Math.round(span * 0.11));
        for (let column = 1; column < columns - 1; column++) {
            if (edge[column] - top[column] < 0.7) continue;
            let sum = 0, total = 0;
            for (let j = Math.max(1, column - radius); j <= Math.min(columns - 2, column + radius); j++) {
                if (!Number.isFinite(edge[j])) continue;
                const weight = radius + 1 - Math.abs(column - j);
                sum += edge[j] * weight;
                total += weight;
            }
            const limit = opening * 0.21;
            shifts[column] = Math.max(-limit, Math.min(limit, sum / total - edge[column]));
        }
        regions.push({ x, y, w, h, cx, cy, ux, uy, opening, weights, coverage, shifts, edge });
    }
    return regions;
}

export function applyTeeth({ data, width, height }, regions, { white, dabs, align }) {
    let changed = false;
    for (const { x, y, w, h, cx, cy, ux, uy, opening, weights, coverage, shifts, edge } of regions) {
        const brush = dabs.length ? eyeBrushMask(dabs, x, y, w, h, width, height) : null;
        if (white || brush) {
            for (let p = 0; p < weights.length; p++) {
                const amount = (white ? white / 100 : brush[p * 4 + 3] / 255) * weights[p] / 255;
                if (!amount) continue;
                const i = ((y + Math.floor(p / w)) * width + x + p % w) * 4;
                const r = data[i], g = data[i + 1], b = data[i + 2];
                const light = luma(r, g, b);
                const lift = (255 - light) * 0.24;
                for (let c = 0; c < 3; c++) {
                    const value = Math.round(data[i + c] + amount * (lift + (light - data[i + c]) * 0.75));
                    changed ||= value !== data[i + c];
                    data[i + c] = value;
                }
            }
        }
        if (!align) continue;
        const pixels = new Uint8ClampedArray(w * h * 4);
        for (let row = 0; row < h; row++) {
            const i = ((y + row) * width + x) * 4;
            pixels.set(data.subarray(i, i + w * 4), row * w * 4);
        }
        for (let row = 0; row < h; row++) {
            for (let col = 0; col < w; col++) {
                const p = (row * w + col) * 4;
                if (coverage[p + 3] < 245 || !pixels[p + 3] || gumColor(pixels, p)) continue;
                const px = col + 0.5 - cx, py = row + 0.5 - cy;
                const column = Math.round(px * ux + py * uy);
                if (!shifts[column]) continue;
                const depth = py * ux - px * uy;
                const weight = unit(1 - Math.abs(depth - edge[column]) / (opening * 0.42));
                const shift = shifts[column] * align / 100 * weight;
                if (Math.abs(shift) < 0.075) continue;
                const sx = col + shift * uy, sy = row - shift * ux;
                const left = Math.floor(sx), top = Math.floor(sy);
                if (left < 0 || top < 0 || left + 1 >= w || top + 1 >= h) continue;
                const a = (top * w + left) * 4, b = a + 4, c = a + w * 4, d = c + 4;
                if (Math.min(coverage[a + 3], coverage[b + 3], coverage[c + 3], coverage[d + 3],
                    pixels[a + 3], pixels[b + 3], pixels[c + 3], pixels[d + 3]) < 245 ||
                    gumColor(pixels, a) || gumColor(pixels, b) || gumColor(pixels, c) || gumColor(pixels, d)) continue;
                const fx = sx - left, fy = sy - top, i = ((y + row) * width + x + col) * 4;
                for (let channel = 0; channel < 3; channel++) {
                    const above = pixels[a + channel] * (1 - fx) + pixels[b + channel] * fx;
                    const below = pixels[c + channel] * (1 - fx) + pixels[d + channel] * fx;
                    const value = Math.round(above * (1 - fy) + below * fy);
                    changed ||= value !== data[i + channel];
                    data[i + channel] = value;
                }
            }
        }
    }
    return changed;
}
