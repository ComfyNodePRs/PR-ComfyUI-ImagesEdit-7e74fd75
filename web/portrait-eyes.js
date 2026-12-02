import { canvasFor } from "./edit-tools.js";
import { eyeOutlines } from "./portrait-reshape.js";

const unit = value => Math.max(0, Math.min(1, value));
const smooth = value => value * value * (3 - 2 * value);
const luminance = (r, g, b) => r * 0.2126 + g * 0.7152 + b * 0.0722;

export function locateEyes(faces, width, height) {
    return faces.flatMap(face => eyeOutlines.flatMap((outline, index) => {
        const points = outline.map(i => [face[i].x * width, face[i].y * height]);
        const [[outerX, outerY], [innerX, innerY]] = [points[0], points[8]];
        const dx = innerX - outerX, dy = innerY - outerY;
        const length = Math.hypot(dx, dy);
        if (length < 3) return [];
        const x = (outerX + innerX) / 2, y = (outerY + innerY) / 2;
        const ux = dx / length, uy = dy / length;
        const iris = face[index ? 473 : 468];
        const rim = face[index ? 474 : 469];
        const ix = iris ? iris.x * width : x, iy = iris ? iris.y * height : y;
        const irisRadius = rim ? Math.hypot(rim.x * width - ix, rim.y * height - iy) : length * 0.22;
        return [{ x, y, ux, uy, length, points, ix, iy, irisRadius }];
    }));
}

export function eyeBrushMask(dabs, left, top, width, height, imageWidth, imageHeight) {
    const shortest = Math.min(imageWidth, imageHeight);
    let canvas, context;
    for (const dab of dabs) {
        const x = dab.x * imageWidth - left, y = dab.y * imageHeight - top, r = dab.radius * shortest;
        if (x + r <= 0 || y + r <= 0 || x - r >= width || y - r >= height) continue;
        if (dab.erase && !canvas) continue;
        if (!canvas) {
            canvas = canvasFor(width, height);
            context = canvas.getContext("2d", { willReadFrequently: true });
        }
        const gradient = context.createRadialGradient(x, y, r * 0.25, x, y, r);
        gradient.addColorStop(0, `rgba(255,255,255,${dab.amount})`);
        gradient.addColorStop(1, "transparent");
        context.globalCompositeOperation = dab.erase ? "destination-out" : "source-over";
        context.fillStyle = gradient;
        context.fillRect(x - r, y - r, 2 * r, 2 * r);
    }
    return context?.getImageData(0, 0, width, height).data;
}

function eyelidWeight(points, x, y, feather) {
    let inside = false, nearest = feather * feather;
    for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
        const [ax, ay] = points[j], [bx, by] = points[i];
        const dx = bx - ax, dy = by - ay;
        if ((ay > y) !== (by > y) && x < ax + dx * (y - ay) / dy) inside = !inside;
        const t = unit(((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1));
        nearest = Math.min(nearest, (x - ax - t * dx) ** 2 + (y - ay - t * dy) ** 2);
    }
    return inside ? smooth(Math.sqrt(nearest) / feather) : 0;
}

export function applyMascara(output, eyes, dabs) {
    if (!dabs.length) return false;
    const { data, width, height } = output;
    const lightAt = (x, y) => {
        const px = Math.max(0, Math.min(width - 1, Math.round(x)));
        const py = Math.max(0, Math.min(height - 1, Math.round(y)));
        const i = (py * width + px) * 4;
        return luminance(data[i], data[i + 1], data[i + 2]);
    };
    let changed = false;
    for (const { ux, uy, length, points } of eyes) {
        const upperRadius = Math.max(1.5, length * 0.19), lowerRadius = Math.max(1, length * 0.10);
        const left = Math.max(0, Math.floor(Math.min(...points.map(p => p[0])) - upperRadius));
        const top = Math.max(0, Math.floor(Math.min(...points.map(p => p[1])) - upperRadius));
        const right = Math.min(width, Math.ceil(Math.max(...points.map(p => p[0])) + upperRadius));
        const bottom = Math.min(height, Math.ceil(Math.max(...points.map(p => p[1])) + upperRadius));
        if (right <= left || bottom <= top) continue;
        const cols = right - left;
        const mask = eyeBrushMask(dabs, left, top, cols, bottom - top, width, height);
        if (!mask) continue;

        // Points 0–8 trace the upper lid. Orient the sampling normal toward that lid on either eye.
        const upperSide = (points[4][1] - points[12][1]) * ux - (points[4][0] - points[12][0]) * uy;
        const skinOffset = (upperSide < 0 ? -1 : 1) * Math.max(2, length * 0.25);
        const segments = points.map(([ax, ay], index) => {
            const [bx, by] = points[(index + 1) % points.length];
            const dx = bx - ax, dy = by - ay;
            const radius = index < 8 ? upperRadius : lowerRadius;
            const offset = index < 8 ? skinOffset : -skinOffset;
            const outerLight = lightAt((ax + bx) / 2 - uy * offset, (ay + by) / 2 + ux * offset);
            return { ax, ay, dx, dy, size2: dx * dx + dy * dy || 1, radius, outerLight };
        });
        for (let y = top; y < bottom; y++) for (let x = left; x < right; x++) {
            const coverage = mask[((y - top) * cols + x - left) * 4 + 3] / 255;
            if (!coverage || eyelidWeight(points, x + 0.5, y + 0.5, 0.01)) continue;
            const i = (y * width + x) * 4;
            if (!data[i + 3]) continue;
            const light = luminance(data[i], data[i + 1], data[i + 2]);
            let pigment = 0;
            for (const { ax, ay, dx, dy, size2, radius, outerLight } of segments) {
                const px = x + 0.5 - ax, py = y + 0.5 - ay;
                const t = unit((px * dx + py * dy) / size2);
                const distance = Math.hypot(px - t * dx, py - t * dy);
                if (distance >= radius) continue;
                const band = smooth(1 - distance / radius);
                const detail = smooth(unit((outerLight - light - 4) / 50));
                pigment = Math.max(pigment, band * detail);
            }
            if (!pigment) continue;
            const scale = 1 - 0.72 * coverage * pigment;
            for (let channel = 0; channel < 3; channel++) {
                const value = Math.round(data[i + channel] * scale);
                changed ||= value !== data[i + channel];
                data[i + channel] = value;
            }
        }
    }
    return changed;
}

export function refineEyes(output, eyes, edits) {
    const { data, width, height } = output;
    const size = edits.size.auto / 100, bright = edits.bright.auto / 100;
    let changed = false;
    for (const { x: cx, y: cy, ux, uy, length, points, ix, iy, irisRadius } of eyes) {
        const rx = length * 0.90, ry = length * 0.60;
        const extentX = Math.hypot(rx * ux, ry * uy), extentY = Math.hypot(rx * uy, ry * ux);
        const left = Math.max(0, Math.floor(Math.min(cx - extentX, ...points.map(p => p[0]))));
        const top = Math.max(0, Math.floor(Math.min(cy - extentY, ...points.map(p => p[1]))));
        const right = Math.min(width, Math.ceil(Math.max(cx + extentX, ...points.map(p => p[0]))) + 1);
        const bottom = Math.min(height, Math.ceil(Math.max(cy + extentY, ...points.map(p => p[1]))) + 1);
        const cols = right - left, rows = bottom - top;
        if (cols <= 0 || rows <= 0) continue;
        const sizeMask = eyeBrushMask(edits.size.dabs, left, top, cols, rows, width, height);
        const brightMask = eyeBrushMask(edits.bright.dabs, left, top, cols, rows, width, height);
        if (!size && !bright && !sizeMask && !brightMask) continue;
        const input = new Uint8ClampedArray(cols * rows * 4);
        for (let y = top; y < bottom; y++) {
            const offset = (y * width + left) * 4;
            input.set(data.subarray(offset, offset + cols * 4), (y - top) * cols * 4);
        }
        const feather = Math.max(0.8, length * 0.055);
        const detailStep = Math.max(1, Math.round(length * 0.045));
        const lightAt = (x, y) => {
            const i = (Math.max(0, Math.min(rows - 1, y)) * cols + Math.max(0, Math.min(cols - 1, x))) * 4;
            return luminance(input[i], input[i + 1], input[i + 2]);
        };
        for (let y = top; y < bottom; y++) for (let x = left; x < right; x++) {
            const local = ((y - top) * cols + x - left) * 4;
            const scale = size + (1 - size) * (sizeMask ? sizeMask[local + 3] / 255 : 0);
            const lift = bright + (1 - bright) * (brightMask ? brightMask[local + 3] / 255 : 0);
            if (!scale && !lift) continue;
            const dx = x - cx, dy = y - cy;
            const r2 = ((dx * ux + dy * uy) / rx) ** 2 + ((dy * ux - dx * uy) / ry) ** 2;
            const warp = 0.38 * scale * Math.max(0, 1 - r2) ** 2;
            const sx = x - dx * warp, sy = y - dy * warp;
            let alpha = input[local + 3], r = input[local], g = input[local + 1], b = input[local + 2];
            if (warp) {
                const x0 = Math.floor(sx), y0 = Math.floor(sy);
                const u = sx - x0, v = sy - y0, stride = cols * 4;
                const a = ((y0 - top) * cols + x0 - left) * 4;
                const rightStep = x0 + 1 < right ? 4 : 0;
                const downStep = y0 + 1 < bottom ? stride : 0;
                const p = a + rightStep, q = a + downStep, s = q + rightStep;
                const wa = (1 - u) * (1 - v) * input[a + 3], wp = u * (1 - v) * input[p + 3];
                const wq = (1 - u) * v * input[q + 3], ws = u * v * input[s + 3];
                alpha = wa + wp + wq + ws;
                if (alpha) {
                    r = (input[a] * wa + input[p] * wp + input[q] * wq + input[s] * ws) / alpha;
                    g = (input[a + 1] * wa + input[p + 1] * wp + input[q + 1] * wq + input[s + 1] * ws) / alpha;
                    b = (input[a + 2] * wa + input[p + 2] * wp + input[q + 2] * wq + input[s + 2] * ws) / alpha;
                }
            }
            if (alpha && lift) {
                const luma = luminance(r, g, b);
                const dark = smooth(unit((luma - 48) / 90));
                const iris = smooth(unit((Math.hypot(sx - ix, sy - iy) / Math.max(1, irisRadius) - 0.5) / 0.6));
                const coverage = lift * eyelidWeight(points, sx, sy, feather) * dark;
                if (coverage) {
                    const px = Math.round(sx) - left, py = Math.round(sy) - top;
                    const localLight = (lightAt(px - detailStep, py) + lightAt(px + detailStep, py) +
                        lightAt(px, py - detailStep) + lightAt(px, py + detailStep)) * 0.25;
                    const detail = Math.max(-8, Math.min(10, (luma - localLight) * 0.28));
                    const gain = coverage * ((0.35 + 0.65 * iris) * (1 - luma / 255) * 54 + detail);
                    const neutral = coverage * iris * 0.22;
                    r += gain + (luma - r) * neutral;
                    g += gain + (luma - g) * neutral;
                    b += gain + (luma - b) * neutral;
                }
            }
            const i = (y * width + x) * 4;
            if (!alpha && !warp) continue;
            data[i] = r;
            data[i + 1] = g;
            data[i + 2] = b;
            data[i + 3] = alpha;
            changed ||= data[i] !== input[local] || data[i + 1] !== input[local + 1] ||
                data[i + 2] !== input[local + 2] || data[i + 3] !== input[local + 3];
        }
    }
    return changed;
}
