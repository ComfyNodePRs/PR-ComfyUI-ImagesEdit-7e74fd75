import { canvasFor } from "./edit-tools.js";
import { FaceLandmarker } from "./face-landmarker/vision-bundle.js";
import { sampleSkin } from "./portrait-skin.js";

const luminance = (data, i) => data[i] * 0.299 + data[i + 1] * 0.587 + data[i + 2] * 0.114;
const ramp = value => {
    const t = Math.max(0, Math.min(1, value));
    return t * t * (3 - 2 * t);
};

function blurred(source, context, radius) {
    const { width, height } = source;
    context.clearRect(0, 0, width, height);
    context.filter = `blur(${radius}px)`;
    context.drawImage(source, 0, 0);
    return context.getImageData(0, 0, width, height).data;
}

function hairRegion(image, width, height, face, faces) {
    const forehead = face[10], chin = face[152];
    const dx = (chin.x - forehead.x) * width, dy = (chin.y - forehead.y) * height;
    const length = Math.hypot(dx, dy);
    const across = Math.hypot((face[234].x - face[454].x) * width, (face[234].y - face[454].y) * height);
    if (length < 12 || across < 12) return;
    const ux = dy / length, uy = -dx / length;
    const cx = forehead.x * width - 0.27 * dx, cy = forehead.y * height - 0.27 * dy;
    if (cx < 0 || cx >= width || cy < 0 || cy >= height) return;
    const rx = across * 0.86, ry = length * 0.60;
    const marginX = Math.hypot(rx * ux, ry * uy) * 1.35;
    const marginY = Math.hypot(rx * uy, ry * ux) * 1.35;
    const x = Math.max(0, Math.floor(cx - marginX)), y = Math.max(0, Math.floor(cy - marginY));
    const w = Math.min(width, Math.ceil(cx + marginX)) - x, h = Math.min(height, Math.ceil(cy + marginY)) - y;
    const source = canvasFor(w, h), mask = canvasFor(w, h), scratch = canvasFor(w, h);
    const context = source.getContext("2d", { willReadFrequently: true });
    context.drawImage(image, -x, -y, width, height);
    const filter = scratch.getContext("2d", { willReadFrequently: true });
    const colors = blurred(source, filter, Math.max(1, across * 0.022));
    const index = (px, py) => {
        const col = Math.floor(px - x), row = Math.floor(py - y);
        return col >= 0 && col < w && row >= 0 && row < h ? (row * w + col) * 4 : -1;
    };
    const crown = index(cx, cy), skin = index(forehead.x * width + 0.13 * dx, forehead.y * height + 0.13 * dy);
    if (crown < 0 || colors[crown + 3] < 245) return;
    if (skin >= 0) {
        const crownLight = luminance(colors, crown), skinLight = luminance(colors, skin);
        const chroma = Math.hypot(colors[crown] - crownLight - (colors[skin] - skinLight),
            colors[crown + 2] - crownLight - (colors[skin + 2] - skinLight));
        if (chroma < 16 && skinLight - crownLight < 28) {
            // A smooth crown with a skin-like color can be bare scalp.
            const col = Math.floor(cx - x), row = Math.floor(cy - y);
            const radius = Math.min(Math.max(2, Math.floor(across * 0.10)), col, row, w - 1 - col, h - 1 - row);
            if (radius < 2) return;
            const side = 2 * radius + 1;
            const left = col - radius, top = row - radius;
            const detail = context.getImageData(left, top, side, side).data;
            let texture = 0;
            for (let row = 0, p = 0; row < side; row++) {
                let i = ((top + row) * w + left) * 4;
                for (let col = 0; col < side; col++, p += 4, i += 4) {
                    if (detail[p + 3] >= 245) texture += Math.abs(luminance(detail, p) - luminance(colors, i));
                }
            }
            if (texture < 2.6 * side * side) return;
        }
    }
    const distance = (i, j) => Math.hypot(colors[i] - colors[j], colors[i + 1] - colors[j + 1], colors[i + 2] - colors[j + 2]);
    const count = 48;
    const rays = Array.from({ length: count }, (_, i) => {
        const angle = 2 * Math.PI * i / count;
        const u = Math.cos(angle) * rx, v = Math.sin(angle) * ry;
        const ax = u * ux - v * uy, ay = u * uy + v * ux;
        const at = radius => index(cx + radius * ax, cy + radius * ay);
        const seed = at(0.20);
        let edge = 0, best = 0;
        // Require a visible color transition from the crown to a stable outer region.
        for (let r = 0.43; r <= 1.12; r += 0.035) {
            const inside = at(r - 0.10), outside = at(r + 0.10), farther = at(r + 0.20);
            if (seed < 0 || inside < 0 || outside < 0 || farther < 0 || colors[inside + 3] < 245 || colors[seed + 3] < 245) continue;
            const contrast = distance(inside, outside);
            const score = contrast - 0.75 * distance(outside, farther) - 0.35 * distance(seed, inside);
            if (score > Math.max(best, 25) && distance(seed, outside) > 38) {
                best = score;
                edge = r - 0.06;
            }
        }
        return { ax, ay, edge };
    });
    if (rays.slice(25, 48).filter(ray => ray.edge).length < 8) return;

    const silhouette = mask.getContext("2d");
    silhouette.beginPath();
    for (const [i, { ax, ay, edge }] of rays.entries()) {
        const previous = rays[(i + count - 1) % count].edge, next = rays[(i + 1) % count].edge;
        const radius = edge && (previous || next) ? Math.min(edge, (previous || edge) * 1.24, (next || edge) * 1.24) : 0;
        silhouette.lineTo(cx - x + ax * radius, cy - y + ay * radius);
    }
    silhouette.closePath();
    silhouette.fill();
    filter.clearRect(0, 0, w, h);
    filter.filter = `blur(${Math.max(0.8, across * 0.018)}px)`;
    filter.drawImage(mask, 0, 0);
    filter.filter = "none";
    filter.globalCompositeOperation = "destination-in";
    filter.drawImage(mask, 0, 0);
    filter.globalCompositeOperation = "destination-out";
    filter.lineWidth = Math.max(2, across * 0.065);
    filter.lineJoin = "round";
    for (const points of faces) {
        filter.beginPath();
        for (const { start } of FaceLandmarker.FACE_LANDMARKS_FACE_OVAL) {
            filter.lineTo(points[start].x * width - x, points[start].y * height - y);
        }
        filter.closePath();
        filter.fill();
        filter.stroke();
    }
    filter.globalCompositeOperation = "source-in";
    filter.drawImage(source, 0, 0);
    return { x, y, w, h, span: Math.min(across, length), coverage: filter.getImageData(0, 0, w, h).data };
}

function highlights({ x, y, w, h, coverage, span = Math.min(w, h) }, key) {
    const mask = canvasFor(w, h), scratch = canvasFor(w, h);
    mask.getContext("2d").putImageData(new ImageData(coverage, w, h), 0, 0);
    const context = scratch.getContext("2d", { willReadFrequently: true });
    const local = blurred(mask, context, Math.max(0.8, span * 0.026));
    const surrounding = blurred(mask, context, Math.max(2, span * 0.13));
    const gain = new Uint8Array(w * h);
    let peak = 0;
    const cap = key === "face" ? 30 : 32, threshold = key === "face" ? 2 : 4;
    for (let i = 0, p = 0; i < coverage.length; i += 4, p++) {
        if (!coverage[i + 3] || !local[i + 3] || !surrounding[i + 3]) continue;
        const light = luminance(coverage, i), patch = luminance(local, i), base = luminance(surrounding, i);
        const excess = patch - base - threshold;
        if (excess <= 0) continue;
        const amount = Math.min(cap, excess * 1.4) * ramp((light - patch + 16) / 19) *
            ramp((patch - 42) / 50) * (coverage[i + 3] / 255);
        gain[p] = Math.round(amount * 4);
        peak = Math.max(peak, gain[p]);
    }
    if (peak >= 2) return { x, y, w, h, key, gain };
}

export function sampleShine(image, width, height, faces, strengths = { hair: 100, face: 100 }) {
    const regions = [];
    if (strengths.face) {
        for (const skin of sampleSkin(image, width, height, faces, false, "shine")) {
            const region = highlights(skin, "face");
            if (region) regions.push(region);
        }
    }
    if (strengths.hair) {
        for (const points of faces) {
            const mask = hairRegion(image, width, height, points, faces);
            const region = mask && highlights(mask, "hair");
            if (region) regions.push(region);
        }
    }
    return regions;
}

export function reduceShine({ data, width }, regions, { hair, face }) {
    let changed = false;
    for (const { x, y, w, h, key, gain } of regions) {
        const amount = (key === "hair" ? hair : face) / 400;
        if (!amount) continue;
        for (let row = 0; row < h; row++) {
            let i = ((y + row) * width + x) * 4;
            for (let col = 0, p = row * w; col < w; col++, i += 4, p++) {
                if (!gain[p] || !data[i + 3]) continue;
                // A shared RGB offset retains hue and leaves fine texture in the original pixels.
                const correction = Math.round(Math.min(gain[p] * amount, data[i], data[i + 1], data[i + 2]));
                if (!correction) continue;
                data[i] -= correction;
                data[i + 1] -= correction;
                data[i + 2] -= correction;
                changed = true;
            }
        }
    }
    return changed;
}
