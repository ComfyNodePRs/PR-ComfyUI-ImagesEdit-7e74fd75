import { canvasFor } from "./edit-tools.js";
import { eyeBrushMask } from "./portrait-eyes.js";

function fade(value) {
    const t = Math.max(0, Math.min(1, value));
    return t * t * (3 - 2 * t);
}

const light = (r, g, b) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
const cheekPoints = [[-0.10, 0.64], [0, 0.73], [0.10, 0.64]];

function channelLift(target, current, shade, lift, chroma) {
    const tint = Math.max(-8, Math.min(8, (target - current - shade) * chroma));
    return Math.max(0, lift + tint);
}

function lidAt(lid, along) {
    for (let i = 1; i < lid.length; i++) {
        const [u, v] = lid[i], [prevU, prevV] = lid[i - 1];
        if (along >= prevU && along < u) return prevV + (v - prevV) * (along - prevU) / (u - prevU);
    }
    return 0;
}

export function sampleDarkCircles(pixels, eyes) {
    const { data, width, height } = pixels;
    const regions = [];
    for (const { x, y, ux, uy, length, points } of eyes) {
        const down = Math.sign((points[12][1] - points[4][1]) * ux - (points[12][0] - points[4][0]) * uy) || 1;
        const dx = -uy * down, dy = ux * down;
        const lid = [...points.slice(8), points[0]].map(([px, py]) => [
            ((px - x) * ux + (py - y) * uy) / length,
            ((px - x) * dx + (py - y) * dy) / length,
        ]).sort((a, b) => a[0] - b[0]);
        const lidDepth = Math.max(...lid.map(([, v]) => v));
        const bounds = (side, top, bottom) => {
            const corners = [-side, side].flatMap(u => [top, bottom].map(v => [
                x + (u * ux + v * dx) * length, y + (u * uy + v * dy) * length,
            ]));
            return [Math.max(0, Math.floor(Math.min(...corners.map(p => p[0])))),
                Math.max(0, Math.floor(Math.min(...corners.map(p => p[1])))),
                Math.min(width, Math.ceil(Math.max(...corners.map(p => p[0]))) + 1),
                Math.min(height, Math.ceil(Math.max(...corners.map(p => p[1]))) + 1)];
        };
        const [left, top, right, bottom] = bounds(0.64, 0, lidDepth + 0.54);
        const [cropX, cropY, cropRight, cropBottom] = bounds(0.94, -0.35, lidDepth + 1.20);
        const w = right - left, h = bottom - top, cropW = cropRight - cropX, cropH = cropBottom - cropY;
        if (w <= 0 || h <= 0 || cropW <= 0 || cropH <= 0) continue;
        const crop = canvasFor(cropW, cropH);
        crop.getContext("2d").putImageData(pixels, -cropX, -cropY, cropX, cropY, cropW, cropH);
        const blur = canvasFor(cropW, cropH).getContext("2d", { willReadFrequently: true });
        blur.filter = `blur(${Math.max(0.7, length * 0.095)}px)`;
        blur.drawImage(crop, 0, 0);
        const low = blur.getImageData(0, 0, cropW, cropH).data;
        const correction = new Int16Array(w * h * 3);
        let active = false;
        for (let row = top; row < bottom; row++) for (let col = left; col < right; col++) {
            const offsetX = col + 0.5 - x, offsetY = row + 0.5 - y;
            const along = (offsetX * ux + offsetY * uy) / length;
            const normal = (offsetX * dx + offsetY * dy) / length;
            const lowerLid = lidAt(lid, along);
            const depth = normal - lowerLid;
            const shape = fade((0.60 - Math.abs(along - 0.04)) / 0.19) *
                fade((depth - 0.055) / 0.11) * fade((0.54 - depth) / 0.23);
            if (!shape) continue;
            const i = (row * width + col) * 4;
            if (!data[i + 3]) continue;
            const index = ((row - cropY) * cropW + col - cropX) * 4;
            let red = 0, green = 0, blue = 0, count = 0;
            for (const [u, v] of cheekPoints) {
                const refX = Math.floor(x + ((along + u) * ux + (lowerLid + v) * dx) * length) - cropX;
                const refY = Math.floor(y + ((along + u) * uy + (lowerLid + v) * dy) * length) - cropY;
                if (refX < 0 || refY < 0 || refX >= cropW || refY >= cropH) continue;
                const ref = (refY * cropW + refX) * 4;
                if (low[ref + 3] < 192) continue;
                red += low[ref];
                green += low[ref + 1];
                blue += low[ref + 2];
                count++;
            }
            if (!count) continue;
            const r = red / count, g = green / count, b = blue / count;
            const reference = light(r, g, b);
            const local = light(low[index], low[index + 1], low[index + 2]);
            const shade = reference - local;
            if (shade <= 3) continue;
            // Correct the low-frequency shadow while keeping the original texture and eyelash detail.
            const pixelLight = light(data[i], data[i + 1], data[i + 2]);
            const coverage = shape * fade((pixelLight / Math.max(1, reference) - 0.32) / 0.38);
            const lift = Math.min(36, (shade - 3) * 0.88);
            const chroma = Math.min(0.48, lift / 30);
            const p = ((row - top) * w + col - left) * 3;
            correction[p] = Math.round(8 * coverage * channelLift(r, low[index], shade, lift, chroma));
            correction[p + 1] = Math.round(8 * coverage * channelLift(g, low[index + 1], shade, lift, chroma));
            correction[p + 2] = Math.round(8 * coverage * channelLift(b, low[index + 2], shade, lift, chroma));
            active ||= Math.max(correction[p], correction[p + 1], correction[p + 2]) >= 4;
        }
        if (active) regions.push({ left, top, w, h, correction });
    }
    return regions;
}

export function reduceDarkCircles({ data, width, height }, regions, { auto, dabs }) {
    const strength = auto / 100;
    let changed = false;
    for (const { left, top, w, h, correction } of regions) {
        const mask = eyeBrushMask(dabs, left, top, w, h, width, height);
        if (!strength && !mask) continue;
        for (let row = 0; row < h; row++) for (let col = 0; col < w; col++) {
            const p = row * w + col;
            const amount = strength + (1 - strength) * (mask ? mask[p * 4 + 3] / 255 : 0);
            if (!amount) continue;
            const i = ((top + row) * width + left + col) * 4;
            for (let c = 0; c < 3; c++) {
                const delta = Math.min(255 - data[i + c], Math.round(correction[p * 3 + c] * amount / 8));
                if (!delta) continue;
                data[i + c] += delta;
                changed = true;
            }
        }
    }
    return changed;
}
