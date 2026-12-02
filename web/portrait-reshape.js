export const reshapeGroups = [
    ["3D塑颜", [["pitch", "上下"], ["yaw", "左右"]]],
    ["脸型", [["faceWidth", "脸宽", 1], ["smallFace", "小脸", 1], ["contour", "脸部流畅", 0, 0], ["temple", "太阳穴", 1],
        ["cheekbone", "颧骨", 1], ["chinLength", "下巴长短"], ["doubleChin", "去双下巴"], ["pointedChin", "尖下巴", 1],
        ["vFace", "V脸", 1], ["jawAngle", "下颌角", 1], ["jawline", "下颌线", 1], ["hairline", "发际线"]]],
    ["比例", [["head", "小头"], ["crown", "颅顶"], ["forehead", "额头"], ["midface", "中庭"],
        ["philtrum", "人中"], ["lowerFace", "下庭"], ["shortFace", "短脸"]]],
    ["眉毛", [["browY", "上下", 1], ["browThickness", "粗细", 1], ["browLength", "长短", 1], ["browSpace", "间距", 1],
        ["browInner", "眉头间距", 1], ["browTilt", "倾斜", 1], ["browPeak", "眉峰", 1]]],
    ["眼睛", [["eyeSize", "大小", 1], ["eyeY", "上下", 1], ["eyeHeight", "眼高", 1], ["eyeWidth", "长度", 1], ["eyeSpace", "眼距", 1],
        ["iris", "眼瞳大小", 1], ["redness", "祛红血丝", 1, 0], ["eyeInner", "内眼角", 1], ["eyeOuter", "外眼角", 1],
        ["eyeTilt", "倾斜", 1], ["lowerLid", "眼睑下至", 1], ["eyeTail", "眼尾上扬", 1]]],
    ["鼻子", [["noseSize", "大小"], ["noseLift", "提升"], ["nostril", "鼻翼"], ["noseRoot", "山根"], ["noseBridge", "鼻梁"], ["noseTip", "鼻尖"]]],
    ["嘴唇", [["mouthSize", "大小"], ["mouthWidth", "宽度"], ["mouthY", "上下"], ["mouthTilt", "倾斜"], ["mouthX", "左右"],
        ["cupidsBow", "M唇"], ["fullLips", "丰唇"], ["smile", "微笑唇"]]],
];

const midpoint = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const clamp = (value, low, high) => Math.max(low, Math.min(value, high));
export const eyeOutlines = [
    [33, 246, 161, 160, 159, 158, 157, 173, 133, 155, 154, 153, 145, 144, 163, 7],
    [263, 466, 388, 387, 386, 385, 384, 398, 362, 382, 381, 380, 374, 373, 390, 249],
];

function faceFrame(landmarks, width, height) {
    const pixels = landmarks.map(p => [p.x * width, p.y * height]);
    const [x, y] = midpoint(pixels[10], pixels[152]);
    const across = distance(pixels[234], pixels[454]), length = distance(pixels[10], pixels[152]);
    const [lx, ly] = midpoint(pixels[33], pixels[133]), [rx, ry] = midpoint(pixels[362], pixels[263]);
    const baseline = Math.hypot(rx - lx, ry - ly);
    if (Math.min(across, length, baseline) < 3) return;
    const ux = (rx - lx) / baseline, uy = (ry - ly) / baseline;
    const points = pixels.map(([px, py]) => [((px - x) * ux + (py - y) * uy) / across,
        ((py - y) * ux - (px - x) * uy) / length]);
    return { x, y, ux, uy, across, length, points };
}

function faceEdits(face, values) {
    const { points: p, across, length } = face;
    const effects = [], eyes = [];
    const get = (key, side) => clamp(((values.all[key] || 0) + (values[side]?.[key] || 0)) / 100, -1, 1);
    const add = (center, rx, ry, strength, dx = 0, dy = 0, sx = 0, sy = 0, tilt = 0, side = 0) => {
        if (strength) effects.push({ center, rx, ry, dx: dx * strength, dy: dy * strength,
            sx: sx * strength, sy: sy * strength, tilt: tilt * strength, side });
    };
    const shape = (key, center, rx, ry, dx, dy, sx, sy, tilt) => add(center, rx, ry, get(key), dx, dy, sx, sy, tilt);
    const eyeMiddle = midpoint(p[168], p[6]);
    const lips = midpoint(p[0], p[17]);
    const nose = midpoint(p[6], p[2]);
    const forehead = midpoint(p[10], p[151]);
    const faceCenter = [0, -0.08];
    const yaw = get("yaw") * 0.26, pitch = get("pitch") * 0.23;

    shape("contour", p[152], 0.43, 0.23, 0, -0.020, -0.10, 0);
    shape("chinLength", p[152], 0.30, 0.22, 0, 0.085);
    shape("doubleChin", [p[152][0], p[152][1] + 0.07], 0.38, 0.20, 0, -0.072, -0.13);
    shape("hairline", p[10], 0.54, 0.28, 0, -0.088);
    shape("head", [0, -0.22], 0.92, 0.95, 0, 0, -0.36, -0.31);
    shape("crown", [p[10][0], p[10][1] - 0.30], 0.65, 0.40, 0, -0.10, 0, 0.18);
    shape("forehead", forehead, 0.59, 0.32, 0, -0.067);
    shape("midface", midpoint(eyeMiddle, p[2]), 0.63, 0.37, 0, 0.021, 0, 0.58);
    shape("philtrum", midpoint(p[2], p[0]), 0.26, 0.20, 0, 0.012, 0, 0.50);
    shape("lowerFace", midpoint(lips, p[152]), 0.58, 0.38, 0, 0.043, 0, 0.38);
    shape("shortFace", faceCenter, 0.78, 0.76, 0, 0, 0, -0.35);

    shape("noseSize", nose, 0.30, 0.32, 0, 0, 0.48, 0.38);
    shape("noseLift", p[1], 0.26, 0.25, 0, -0.049);
    shape("nostril", midpoint(p[98], p[327]), 0.30, 0.18, 0, 0, -0.55);
    shape("noseRoot", p[168], 0.19, 0.23, 0, -0.026, -0.34, 0.12);
    shape("noseBridge", midpoint(p[6], p[4]), 0.20, 0.23, 0, 0, -0.44, 0.07);
    shape("noseTip", p[1], 0.16, 0.16, 0, -0.022, -0.45, -0.16);
    shape("mouthSize", lips, 0.43, 0.24, 0, 0, 0.48, 0.43);
    shape("mouthWidth", lips, 0.43, 0.21, 0, 0, 0.52);
    shape("mouthY", lips, 0.40, 0.23, 0, -0.066);
    shape("mouthTilt", lips, 0.38, 0.23, 0, 0, 0, 0, 0.26);
    shape("mouthX", lips, 0.41, 0.22, 0.084, 0);
    shape("fullLips", lips, 0.35, 0.18, 0, 0, 0.07, 0.60);
    shape("cupidsBow", p[0], 0.13, 0.094, 0, 0.023);
    for (const index of [37, 267]) shape("cupidsBow", p[index], 0.080, 0.08, 0, -0.033);
    for (const index of [61, 291]) shape("smile", p[index], 0.17, 0.14, 0, -0.054);

    const sides = [
        ["left", -1, [234, 127, 116, 172, 136, 150], [70, 107, 105, 63, 66, 65, 52], [33, 133, 145, 468]],
        ["right", 1, [454, 356, 345, 397, 365, 379], [300, 336, 334, 293, 296, 295, 282], [263, 362, 374, 473]],
    ];
    for (const [index, [side, sign, [wide, temple, cheek, jaw, line, chin], brow, [outer, inner, lower, irisIndex]]] of sides.entries()) {
        const half = (key, center, rx, ry, dx, dy = 0) => add(center, rx, ry, get(key, side), dx, dy, 0, 0, 0, sign);
        half("faceWidth", p[wide], 0.40, 0.53, sign * 0.109);
        half("smallFace", midpoint(p[wide], p[jaw]), 0.51, 0.54, -sign * 0.107, -0.028);
        half("temple", p[temple], 0.27, 0.23, sign * 0.085);
        half("cheekbone", p[cheek], 0.27, 0.24, -sign * 0.081);
        half("pointedChin", p[chin], 0.24, 0.17, -sign * 0.078, 0.020);
        half("vFace", midpoint(p[jaw], p[line]), 0.37, 0.32, -sign * 0.119, -0.013);
        half("jawAngle", p[jaw], 0.24, 0.22, -sign * 0.088, -0.034);
        half("jawline", midpoint(p[line], p[chin]), 0.30, 0.20, -sign * 0.061, -0.045);
        const even = midpoint(p[temple], p[jaw]);
        add(p[wide], 0.34, 0.32, get("contour"), clamp(even[0] - p[wide][0], -0.08, 0.08), 0, 0, 0, 0, sign);
        add(p[cheek], 0.26, 0.27, get("contour"), (p[wide][0] - p[cheek][0]) * 0.34, 0, 0, 0, 0, sign);

        const feature = (key, center, rx, ry, dx, dy, sx, sy, tilt) =>
            add(center, rx, ry, get(key, side), dx, dy, sx, sy, tilt, sign);
        const browCenter = midpoint(p[brow[0]], p[brow[1]]);
        const browWidth = Math.max(0.13, Math.abs(p[brow[0]][0] - p[brow[1]][0]));
        feature("browY", browCenter, browWidth, 0.105, 0, -0.053);
        feature("browThickness", midpoint(p[brow[2]], p[brow[5]]), browWidth, 0.086, 0, 0, 0, 0.54);
        feature("browLength", browCenter, browWidth * 1.12, 0.10, 0, 0, 0.55);
        feature("browSpace", browCenter, browWidth * 1.12, 0.11, sign * 0.058, 0);
        feature("browInner", p[brow[1]], 0.12, 0.092, sign * 0.054, 0);
        feature("browTilt", browCenter, browWidth, 0.115, 0, 0, 0, 0, -sign * 0.38);
        feature("browPeak", p[brow[3]], 0.125, 0.117, 0, -0.041);

        const eye = midpoint(p[outer], p[inner]);
        const eyeWidth = Math.max(0.10, Math.abs(p[outer][0] - p[inner][0]));
        const eyeRadiusX = eyeWidth * 0.93, eyeRadiusY = Math.max(0.083, eyeWidth * 0.47);
        const iris = p[irisIndex] || eye;
        const irisWidth = p[irisIndex + 1] ? distance(iris, p[irisIndex + 1]) : eyeWidth * 0.21;
        feature("eyeSize", eye, eyeRadiusX, eyeRadiusY * 1.35, 0, 0, 0.60, 0.64);
        feature("eyeY", eye, eyeRadiusX, eyeRadiusY * 1.4, 0, -0.050);
        feature("eyeHeight", eye, eyeRadiusX, eyeRadiusY * 1.22, 0, 0, 0, 0.68);
        feature("eyeWidth", eye, eyeRadiusX, eyeRadiusY * 1.15, 0, 0, 0.67);
        feature("eyeSpace", eye, eyeRadiusX, eyeRadiusY * 1.38, sign * 0.062, 0);
        feature("iris", iris, Math.max(0.042, irisWidth * 2.3), Math.max(0.048, irisWidth * across / length * 2.5), 0, 0, 0.70, 0.70);
        feature("eyeInner", p[inner], 0.12, 0.105, -sign * 0.046, -0.008);
        feature("eyeOuter", p[outer], 0.14, 0.11, sign * 0.045, 0);
        feature("eyeTilt", eye, eyeRadiusX, eyeRadiusY * 1.35, 0, 0, 0, 0, -sign * 0.37);
        feature("lowerLid", p[lower], eyeRadiusX * 0.70, eyeRadiusY, 0, 0.035);
        feature("eyeTail", p[outer], 0.13, 0.109, 0, -0.050);
        const redness = get("redness", side);
        if (redness) eyes.push({ outline: eyeOutlines[index].map(i => p[i]), iris, irisWidth, redness });
    }
    return { effects, eyes, yaw, pitch };
}

function warpGrid(face, effects, yaw, pitch) {
    const { x, y, ux, uy, across, length } = face;
    let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
    function cover([px, py], rx, ry) {
        const cx = x + px * across * ux - py * length * uy, cy = y + px * across * uy + py * length * ux;
        const mx = Math.hypot(rx * across * ux, ry * length * uy), my = Math.hypot(rx * across * uy, ry * length * ux);
        left = Math.min(left, cx - mx);
        right = Math.max(right, cx + mx);
        top = Math.min(top, cy - my);
        bottom = Math.max(bottom, cy + my);
    }
    for (const { center, rx, ry } of effects) cover(center, rx, ry);
    if (yaw || pitch) cover([0, -0.07], 0.68, 0.71);
    left = Math.floor(left) - 1;
    top = Math.floor(top) - 1;
    right = Math.ceil(right) + 1;
    bottom = Math.ceil(bottom) + 1;
    const columns = 1 + clamp(Math.ceil((right - left) * 36 / across), 12, 88);
    const rows = 1 + clamp(Math.ceil((bottom - top) * 36 / length), 12, 88);
    const stepX = (right - left) / (columns - 1), stepY = (bottom - top) / (rows - 1);
    const horizontal = new Float32Array(columns * rows), vertical = new Float32Array(columns * rows);
    for (let row = 1; row < rows - 1; row++) {
        const py = top + row * stepY - y;
        for (let col = 1; col < columns - 1; col++) {
            const px = left + col * stepX - x;
            const tx = (px * ux + py * uy) / across, ty = (py * ux - px * uy) / length;
            let sx = tx, sy = ty;
            // Invert the local deformation once per grid node, then sample the source image once per pixel.
            for (let iteration = 0; iteration < 3; iteration++) {
                let du = 0, dv = 0;
                if (yaw || pitch) {
                    const by = sy + 0.07;
                    const oval = Math.max(0, 1 - (sx / 0.68) ** 2 - (by / 0.71) ** 2);
                    const depth = oval * (0.55 + 0.45 * oval);
                    du = (yaw * depth - sx * yaw * yaw * 0.5) * oval;
                    dv = (pitch * depth - by * pitch * pitch * 0.5) * oval;
                }
                for (const op of effects) {
                    const ox = sx - op.center[0], oy = sy - op.center[1];
                    const t = 1 - (ox / op.rx) ** 2 - (oy / op.ry) ** 2;
                    if (t <= 0) continue;
                    const side = op.side ? clamp(0.5 + op.side * sx * 7, 0, 1) : 1;
                    const feather = op.core ? Math.min(1, t / (1 - op.core ** 2)) : t;
                    const weight = feather * feather * (op.core ? 3 - 2 * feather : 1) * side * side * (3 - 2 * side);
                    du += weight * (op.dx + op.sx * ox - op.tilt * oy);
                    dv += weight * (op.dy + op.sy * oy + op.tilt * ox);
                }
                sx = tx - du / (1 + 4 * Math.abs(du));
                sy = ty - dv / (1 + 4 * Math.abs(dv));
            }
            const du = (sx - tx) * across, dv = (sy - ty) * length;
            const i = row * columns + col;
            horizontal[i] = du * ux - dv * uy;
            vertical[i] = du * uy + dv * ux;
        }
    }
    // The inverse map must keep a positive area in each cell, even with stacked sliders.
    const grid = { left, top, right, bottom, columns, rows, stepX, stepY, horizontal, vertical };
    let scale = 1;
    while (folds(grid, scale)) scale *= 0.8;
    if (scale < 1) {
        for (let i = 0; i < horizontal.length; i++) {
            horizontal[i] *= scale;
            vertical[i] *= scale;
        }
    }
    return grid;
}

function folds({ columns, rows, stepX, stepY, horizontal, vertical }, scale) {
    const sx = scale / stepX, sy = scale / stepY;
    for (let row = 0; row < rows - 1; row++) {
        for (let col = 0; col < columns - 1; col++) {
            const a = row * columns + col, b = a + 1, c = a + columns, d = c + 1;
            const topX = 1 + sx * (horizontal[b] - horizontal[a]), topY = sx * (vertical[b] - vertical[a]);
            const bottomX = 1 + sx * (horizontal[d] - horizontal[c]), bottomY = sx * (vertical[d] - vertical[c]);
            const leftX = sy * (horizontal[c] - horizontal[a]), leftY = 1 + sy * (vertical[c] - vertical[a]);
            const rightX = sy * (horizontal[d] - horizontal[b]), rightY = 1 + sy * (vertical[d] - vertical[b]);
            if (Math.min(topX * leftY - topY * leftX, topX * rightY - topY * rightX,
                bottomX * leftY - bottomY * leftX, bottomX * rightY - bottomY * rightX) < 0.22) return true;
        }
    }
    return false;
}

const mix = (a, b, t) => a + (b - a) * t;
function paintWarp(output, source, grid, bounds = grid) {
    const { data, width, height } = output;
    const { left, top, columns, stepX, stepY, horizontal, vertical } = grid;
    let changed = false;
    for (let y = Math.max(0, bounds.top); y < Math.min(height, bounds.bottom); y++) {
        const gy = (y - top) / stepY, row = Math.floor(gy), fy = gy - row;
        for (let x = Math.max(0, bounds.left); x < Math.min(width, bounds.right); x++) {
            const gx = (x - left) / stepX, col = Math.floor(gx), fx = gx - col;
            const j = row * columns + col, k = j + columns;
            const dx = mix(mix(horizontal[j], horizontal[j + 1], fx), mix(horizontal[k], horizontal[k + 1], fx), fy);
            const dy = mix(mix(vertical[j], vertical[j + 1], fx), mix(vertical[k], vertical[k + 1], fx), fy);
            if (Math.abs(dx) + Math.abs(dy) < 0.015) continue;
            const sx = clamp(x + dx, 0, width - 1), sy = clamp(y + dy, 0, height - 1);
            const x0 = Math.floor(sx), y0 = Math.floor(sy), u = sx - x0, v = sy - y0;
            const a = (y0 * width + x0) * 4, b = a + (x0 + 1 < width ? 4 : 0);
            const c = a + (y0 + 1 < height ? 4 * width : 0), d = c + b - a;
            const i = (y * width + x) * 4;
            const wa = (1 - u) * (1 - v) * source[a + 3], wb = u * (1 - v) * source[b + 3];
            const wc = (1 - u) * v * source[c + 3], wd = u * v * source[d + 3];
            const alpha = wa + wb + wc + wd;
            for (let ch = 0; ch < 4; ch++) {
                const value = ch === 3 ? alpha : alpha ?
                    (source[a + ch] * wa + source[b + ch] * wb + source[c + ch] * wc + source[d + ch] * wd) / alpha : 0;
                data[i + ch] = value;
                changed ||= data[i + ch] !== source[i + ch];
            }
        }
    }
    return changed;
}

function calmEye({ data, width, height }, { x, y, ux, uy, across, length }, { outline, iris, irisWidth, redness }) {
    const polygon = outline.map(([u, v]) => [x + u * across * ux - v * length * uy, y + u * across * uy + v * length * ux]);
    const [ix, iy] = [x + iris[0] * across * ux - iris[1] * length * uy, y + iris[0] * across * uy + iris[1] * length * ux];
    const irisRadius = irisWidth * across;
    const left = Math.max(0, Math.floor(Math.min(...polygon.map(a => a[0]))));
    const right = Math.min(width, Math.ceil(Math.max(...polygon.map(a => a[0]))));
    const top = Math.max(0, Math.floor(Math.min(...polygon.map(a => a[1]))));
    const bottom = Math.min(height, Math.ceil(Math.max(...polygon.map(a => a[1]))));
    let changed = false;
    for (let py = top; py < bottom; py++) {
        const cuts = [];
        const line = py + 0.5;
        for (let i = 0; i < polygon.length; i++) {
            const [ax, ay] = polygon[i], [bx, by] = polygon[(i + 1) % polygon.length];
            if ((ay > line) !== (by > line)) cuts.push(mix(ax, bx, (line - ay) / (by - ay)));
        }
        cuts.sort((a, b) => a - b);
        for (let k = 0; k + 1 < cuts.length; k += 2) {
            const start = Math.max(left, Math.ceil(cuts[k])), stop = Math.min(right, Math.floor(cuts[k + 1]));
            for (let px = start; px < stop; px++) {
                const i = (py * width + px) * 4;
                const red = data[i], green = data[i + 1], blue = data[i + 2];
                const edge = clamp(Math.min(px - cuts[k], cuts[k + 1] - px) / Math.max(0.9, across * 0.011), 0, 1);
                const pupil = clamp((Math.hypot(px - ix, py - iy) - irisRadius * 1.13) / Math.max(1, irisRadius * 0.55), 0, 1);
                const color = clamp((Math.min(green, blue) - 43) / 45, 0, 1);
                const tone = Math.max(0, Math.min(red - green, red - blue) - 6);
                const correction = Math.round(Math.min(28, tone) * redness * color * edge * pupil * (data[i + 3] / 255));
                if (!correction) continue;
                data[i] = red - correction;
                data[i + 1] = green + Math.round(correction * 0.42);
                data[i + 2] = blue + Math.round(correction * 0.42);
                changed = true;
            }
        }
    }
    return changed;
}

export function reshapeFace(output, landmarks, adjustments) {
    const face = faceFrame(landmarks, output.width, output.height);
    if (!face) return false;
    const { effects, eyes, yaw, pitch } = faceEdits(face, adjustments);
    let changed = false;
    for (const eye of eyes) changed = calmEye(output, face, eye) || changed;
    if (!effects.length && !yaw && !pitch) return changed;
    const grid = warpGrid(face, effects, yaw, pitch);
    return paintWarp(output, new Uint8ClampedArray(output.data), grid) || changed;
}

export function shrinkHeads(output, faces, strength) {
    if (!strength || !faces.length) return false;
    const { width, height, data } = output;
    const source = new Uint8ClampedArray(data);
    const scale = -0.095 * strength;
    // Use one scale across the face and crown, with a soft falloff into the neck and surroundings.
    const effects = [{ center: [0, -0.34], rx: 1.10, ry: 1.09, core: 0.65, dx: 0, dy: 0, sx: scale, sy: scale, tilt: 0, side: 0 }];
    let changed = false;
    for (const landmarks of faces) {
        const face = faceFrame(landmarks, width, height);
        if (face) changed = paintWarp(output, source, warpGrid(face, effects, 0, 0)) || changed;
    }
    return changed;
}

export function slimFaces(output, faces, strength) {
    if (!strength || !faces.length) return false;
    const { width, height, data } = output;
    const source = new Uint8ClampedArray(data);
    let changed = false;
    for (const landmarks of faces) {
        const face = faceFrame(landmarks, width, height);
        if (!face) continue;
        const { points: p } = face;
        const effects = [];
        for (const [sign, cheek, lower, jaw, chin] of [[-1, 234, 58, 172, 136], [1, 454, 288, 397, 365]]) {
            effects.push({ center: midpoint(p[cheek], p[lower]), rx: 0.23, ry: 0.25,
                dx: -sign * strength * 0.065, dy: 0, sx: 0, sy: 0, tilt: 0, side: sign });
            effects.push({ center: midpoint(p[jaw], p[chin]), rx: 0.23, ry: 0.22,
                dx: -sign * strength * 0.059, dy: 0, sx: 0, sy: 0, tilt: 0, side: sign });
        }
        changed = paintWarp(output, source, warpGrid(face, effects, 0, 0)) || changed;
    }
    return changed;
}

export function warpPortraitBrush(output, strokes) {
    if (!strokes.length) return false;
    const { width, height, data } = output;
    const previewScale = Math.min(1, 900 / Math.max(width, height));
    const pitch = (Math.min(width, height) * previewScale < 300 ? 1 : 2) / previewScale;
    const columns = 1 + Math.ceil(width / pitch), rows = 1 + Math.ceil(height / pitch);
    const stepX = width / (columns - 1), stepY = height / (rows - 1);
    const horizontal = new Float32Array(columns * rows), vertical = new Float32Array(columns * rows);
    const bounds = { left: width, top: height, right: 0, bottom: 0 };

    function dab(x, y, radius, dx, dy, erase) {
        const left = Math.max(0, Math.ceil((x - radius) / stepX));
        const right = Math.min(columns - 1, Math.floor((x + radius) / stepX));
        const top = Math.max(0, Math.ceil((y - radius) / stepY));
        const bottom = Math.min(rows - 1, Math.floor((y + radius) / stepY));
        if (!erase) {
            bounds.left = Math.min(bounds.left, Math.floor((left - 1) * stepX));
            bounds.right = Math.max(bounds.right, Math.ceil((right + 1) * stepX));
            bounds.top = Math.min(bounds.top, Math.floor((top - 1) * stepY));
            bounds.bottom = Math.max(bounds.bottom, Math.ceil((bottom + 1) * stepY));
        }
        const radius2 = radius * radius;
        // Sample ahead of the sweep, where the previous displacement is still intact.
        for (let row = dy < 0 ? bottom : top; row >= top && row <= bottom; row += dy < 0 ? -1 : 1) {
            const ry2 = (row * stepY - y) ** 2;
            for (let col = dx < 0 ? right : left; col >= left && col <= right; col += dx < 0 ? -1 : 1) {
                const q = ((col * stepX - x) ** 2 + ry2) / radius2;
                if (q >= 1) continue;
                const i = row * columns + col;
                if (erase) {
                    const remaining = Math.min(1, q * 2);
                    horizontal[i] *= remaining * remaining * (3 - 2 * remaining);
                    vertical[i] *= remaining * remaining * (3 - 2 * remaining);
                    continue;
                }
                const weight = (1 - q) ** 2;
                const u = clamp(col + dx * weight / stepX, 0, columns - 1);
                const v = clamp(row + dy * weight / stepY, 0, rows - 1);
                const x0 = Math.min(columns - 2, Math.floor(u)), y0 = Math.min(rows - 2, Math.floor(v));
                const a = y0 * columns + x0, b = a + columns;
                const fx = u - x0, fy = v - y0;
                horizontal[i] = (u - col) * stepX + mix(mix(horizontal[a], horizontal[a + 1], fx), mix(horizontal[b], horizontal[b + 1], fx), fy);
                vertical[i] = (v - row) * stepY + mix(mix(vertical[a], vertical[a + 1], fx), mix(vertical[b], vertical[b + 1], fx), fy);
            }
        }
    }

    for (const { radius: size, amount, erase, points } of strokes) {
        const radius = size * Math.min(width, height);
        if (erase) dab(points[0].x * width, points[0].y * height, radius, 0, 0, true);
        for (let i = 1; i < points.length; i++) {
            const x = points[i - 1].x * width, y = points[i - 1].y * height;
            const dx = points[i].x * width - x, dy = points[i].y * height - y;
            const count = Math.ceil(Math.hypot(dx, dy) / (radius * 0.20));
            for (let step = 1; step <= count; step++) {
                const t = (step - (erase ? 0 : 0.5)) / count;
                dab(x + dx * t, y + dy * t, radius, -dx * amount / count, -dy * amount / count, erase);
            }
        }
    }
    return paintWarp(output, new Uint8ClampedArray(data), { left: 0, top: 0, columns, stepX, stepY, horizontal, vertical }, bounds);
}

export function reshapeBodyRegion(output, key, amount, [left, top, right, bottom]) {
    const { width, height, data } = output;
    const across = (right - left) * width, length = (bottom - top) * height;
    const face = { x: (left + right) * width / 2, y: (top + bottom) * height / 2, ux: 1, uy: 0, across, length };
    let effects;
    if (key === "shoulderLift") {
        effects = [-1, 1].map(side => ({ center: [side * 0.23, 0], rx: 0.27, ry: 0.44,
            dx: 0, dy: -0.16 * amount, sx: 0, sy: 0, tilt: 0, side }));
    } else {
        const sx = { legs: -0.64, waist: -0.73, arms: -0.70, shoulderWidth: -0.55, neck: -0.44, chest: 0.48 }[key];
        const sy = key === "neck" ? 0.55 : key === "chest" ? 0.30 : 0;
        effects = [{ center: [0, 0], rx: 0.49, ry: 0.49, dx: 0, dy: 0, sx: sx * amount, sy: sy * amount, tilt: 0, side: 0 }];
    }
    return paintWarp(output, new Uint8ClampedArray(data), warpGrid(face, effects, 0, 0));
}
