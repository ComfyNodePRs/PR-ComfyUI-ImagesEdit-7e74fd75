import { canvasFor } from "./edit-tools.js";
import { sampleSkin } from "./portrait-skin.js";

const unit = value => Math.max(0, Math.min(1, value));
const light = (pixels, i) => pixels[i] * 0.299 + pixels[i + 1] * 0.587 + pixels[i + 2] * 0.114;

const lipOutline = [61, 185, 40, 39, 37, 0, 267, 269, 270, 409, 291, 375, 321, 405, 314, 17, 84, 181, 91, 146];
const mouthOutline = [78, 191, 80, 81, 82, 13, 312, 311, 310, 415, 308, 324, 318, 402, 317, 14, 87, 178, 88, 95];

function lipMask(face, width, height, x, y, w, h, span) {
    const context = canvasFor(w, h).getContext("2d", { willReadFrequently: true });
    context.lineJoin = "round";
    context.lineWidth = Math.max(1.2, span * 0.016);
    function outline(indices) {
        context.beginPath();
        for (const index of indices) context.lineTo(face[index].x * width - x, face[index].y * height - y);
        context.closePath();
    }
    outline(lipOutline);
    context.fill();
    context.globalCompositeOperation = "destination-out";
    context.stroke();
    outline(mouthOutline);
    context.fill();
    context.stroke();
    return context.getImageData(0, 0, w, h).data;
}

function wrinkleZones(face, width, height) {
    const point = id => [face[id].x * width, face[id].y * height];
    const [lx, ly] = point(234), [rx, ry] = point(454);
    const span = Math.hypot(rx - lx, ry - ly);
    if (span < 4) return;
    const ux = (rx - lx) / span, uy = (ry - ly) / span;
    const [tx, ty] = point(10), [cx, cy] = point(152);
    const length = Math.hypot(cx - tx, cy - ty);
    const offset = ([x, y], along, down) => [x + ux * along - uy * down, y + uy * along + ux * down];
    const ellipse = (key, [x, y], a, b) => ({ key, x, y, a, b, ux, uy });
    const strip = (key, [ax, ay], [bx, by], radius, reach) => {
        const distance = Math.max(1, Math.hypot(bx - ax, by - ay));
        return { key, x: (ax + bx) / 2, y: (ay + by) / 2, a: distance * reach + radius * 0.25, b: radius,
            ux: (bx - ax) / distance, uy: (by - ay) / distance };
    };
    const [browX, browY] = point(168);
    const [mx, my] = point(61), [nx, ny] = point(291);
    return { span, chin: offset([cx, cy], 0, -length * 0.07), zones: [
        strip("folds", offset(point(98), -span * 0.065, 0), offset([mx, my], -span * 0.075, length * 0.04), span * 0.09, 0.63),
        strip("folds", offset(point(327), span * 0.065, 0), offset([nx, ny], span * 0.075, length * 0.04), span * 0.09, 0.63),
        ellipse("forehead", [tx * 0.56 + browX * 0.44, ty * 0.56 + browY * 0.44], span * 0.42, length * 0.21),
        strip("eyes", offset(point(33), -span * 0.045, span * 0.055), offset(point(133), 0, span * 0.055), span * 0.10, 0.59),
        strip("eyes", offset(point(263), span * 0.045, span * 0.055), offset(point(362), 0, span * 0.055), span * 0.10, 0.59),
        ellipse("lips", [(mx + nx) / 2, (my + ny) / 2], Math.hypot(nx - mx, ny - my) * 0.76, length * 0.15),
        ellipse("neck", offset([cx, cy], 0, length * 0.105), span * 0.28, length * 0.145),
    ] };
}

export function* sampleWrinkles(image, width, height, faces) {
    for (const face of faces) {
        const geometry = wrinkleZones(face, width, height);
        if (!geometry) continue;
        const { span, chin, zones } = geometry;
        const skin = sampleSkin(image, width, height, [face], false, "heal").next().value;
        if (!skin) continue;
        const fitted = zones.map(zone => {
            const { x, y, a, b, ux, uy } = zone;
            const rx = Math.hypot(a * ux, b * uy), ry = Math.hypot(a * uy, b * ux);
            return { ...zone, left: Math.max(0, Math.floor(x - rx)), top: Math.max(0, Math.floor(y - ry)),
                right: Math.min(width, Math.ceil(x + rx)), bottom: Math.min(height, Math.ceil(y + ry)) };
        }).filter(zone => zone.right > zone.left && zone.bottom > zone.top);
        if (!fitted.length) continue;
        const blurSize = Math.max(1.2, span * 0.031);
        const padding = Math.ceil(blurSize * 3);
        const left = Math.max(0, Math.min(...fitted.map(zone => zone.left)) - padding);
        const top = Math.max(0, Math.min(...fitted.map(zone => zone.top)) - padding);
        const right = Math.min(width, Math.max(...fitted.map(zone => zone.right)) + padding);
        const bottom = Math.min(height, Math.max(...fitted.map(zone => zone.bottom)) + padding);
        const w = right - left, h = bottom - top;
        const source = canvasFor(w, h), filtered = canvasFor(w, h);
        const sourceContext = source.getContext("2d", { willReadFrequently: true });
        sourceContext.drawImage(image, -left, -top, width, height);
        const original = sourceContext.getImageData(0, 0, w, h).data;
        const context = filtered.getContext("2d", { willReadFrequently: true });
        function blur(radius) {
            context.clearRect(0, 0, w, h);
            context.filter = `blur(${radius}px)`;
            context.drawImage(source, 0, 0);
            return context.getImageData(0, 0, w, h).data;
        }
        const fine = blur(Math.max(0.65, span * 0.009));
        const soft = blur(blurSize);
        const referenceX = Math.max(0, Math.min(w - 1, Math.floor(chin[0]) - left));
        const referenceY = Math.max(0, Math.min(h - 1, Math.floor(chin[1]) - top));
        const reference = (referenceY * w + referenceX) * 4;
        const chinLight = light(fine, reference);
        const chinRed = fine[reference] - fine[reference + 1], chinBlue = fine[reference + 2] - fine[reference + 1];

        for (const { key, x, y, a, b, ux, uy, left: x0, top: y0, right: x1, bottom: y1 } of fitted) {
            const zoneWidth = x1 - x0, zoneHeight = y1 - y0;
            const lift = new Uint8ClampedArray(zoneWidth * zoneHeight);
            const lips = key === "lips" ? lipMask(face, width, height, x0, y0, zoneWidth, zoneHeight, span) : null;
            let active = false;
            for (let row = y0; row < y1; row++) {
                for (let col = x0; col < x1; col++) {
                    const dx = col + 0.5 - x, dy = row + 0.5 - y;
                    const u = (dx * ux + dy * uy) / a, v = (dy * ux - dx * uy) / b;
                    const falloff = unit((1 - u * u - v * v) / 0.6);
                    if (!falloff) continue;
                    const i = ((row - top) * w + col - left) * 4;
                    const p = (row - y0) * zoneWidth + col - x0;
                    let coverage;
                    if (key === "neck") {
                        const red = original[i] - original[i + 1], blue = original[i + 2] - original[i + 1];
                        const chroma = Math.hypot(red - chinRed, blue - chinBlue);
                        coverage = unit((24 - chroma) / 15) * unit((light(original, i) - chinLight * 0.44) / 22) *
                            unit((v + 0.61) / 0.46) * original[i + 3] / 255;
                    } else if (lips) {
                        coverage = lips[p * 4 + 3] * original[i + 3] / 65025;
                    } else {
                        const sx = col - skin.x, sy = row - skin.y;
                        if (sx < 0 || sx >= skin.w || sy < 0 || sy >= skin.h) continue;
                        coverage = skin.coverage[(sy * skin.w + sx) * 4 + 3] / 255;
                    }
                    if (!coverage) continue;
                    // Lift only the darker mid-scale detail so pores and broad shading stay visible.
                    const average = light(soft, i);
                    const originalLight = light(original, i);
                    const crease = Math.min(27, Math.max(0, (average - light(fine, i) - 0.8) * 2));
                    const edge = unit((62 - Math.abs(average - originalLight)) / 26);
                    const hairline = key === "forehead" ? unit((originalLight - chinLight * 0.57) / Math.max(10, chinLight * 0.18)) : 1;
                    const amount = crease * edge * coverage * hairline * falloff * falloff * (3 - 2 * falloff);
                    lift[p] = amount * 8;
                    if (lift[p] >= 4) active = true;
                }
            }
            if (active) yield { key, x: x0, y: y0, w: zoneWidth, h: zoneHeight, lift };
        }
    }
}

export function wrinklesSelected(regions, width, brush) {
    return regions.some(({ x, y, w, h, lift }) => {
        for (let row = 0; row < h; row++) {
            let i = ((y + row) * width + x) * 4 + 3;
            for (let col = 0; col < w; col++, i += 4) {
                if (lift[row * w + col] * brush[i] >= 4 * 255) return true;
            }
        }
        return false;
    });
}

export function softenWrinkles(data, width, regions, strengths, brush) {
    let changed = false;
    for (const { key, x, y, w, h, lift } of regions) {
        const strength = strengths[key] / 800;
        if (!strength) continue;
        for (let row = 0; row < h; row++) {
            let i = ((y + row) * width + x) * 4;
            for (let col = 0; col < w; col++, i += 4) {
                const liftAmount = Math.round(lift[row * w + col] * strength * (brush ? brush[i + 3] / 255 : 1));
                if (!liftAmount) continue;
                const amount = Math.min(liftAmount, 255 - Math.max(data[i], data[i + 1], data[i + 2]));
                if (!amount) continue;
                changed = true;
                data[i] += amount;
                data[i + 1] += amount;
                data[i + 2] += amount;
            }
        }
    }
    return changed;
}
