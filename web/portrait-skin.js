import { canvasFor } from "./edit-tools.js";
import { FaceLandmarker } from "./face-landmarker/vision-bundle.js";

const assets = new URL("./face-landmarker/", import.meta.url);
const unit = value => Math.max(0, Math.min(1, value));
let landmarker;

export async function detectFaces(image) {
    landmarker ??= FaceLandmarker.createFromOptions({
        wasmLoaderPath: new URL("vision_wasm_internal.js", assets).href,
        wasmBinaryPath: new URL("vision_wasm_internal.wasm", assets).href,
    }, {
        baseOptions: { modelAssetPath: new URL("face_landmarker.task", assets).href, delegate: "CPU" },
        runningMode: "IMAGE",
        numFaces: 4,
        minFaceDetectionConfidence: 0.55,
        minFacePresenceConfidence: 0.55,
    }).catch(error => {
        landmarker = null;
        throw error;
    });
    const detector = await landmarker;
    const scale = Math.min(1, 768 / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = canvasFor(Math.max(1, Math.round(image.naturalWidth * scale)), Math.max(1, Math.round(image.naturalHeight * scale)));
    canvas.getContext("2d").drawImage(image, 0, 0, canvas.width, canvas.height);
    return detector.detect(canvas).faceLandmarks;
}

function bounds(points) {
    const xs = points.map(point => point.x), ys = points.map(point => point.y);
    return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}

function featureOutline(connections, split, end = connections.length) {
    return [
        ...connections.slice(0, split).map(({ start }) => start),
        connections[split - 1].end,
        ...connections.slice(split, end).reverse().map(({ end }) => end),
        connections[split].start,
    ];
}

const { FACE_LANDMARKS_LEFT_EYE, FACE_LANDMARKS_LEFT_EYEBROW, FACE_LANDMARKS_RIGHT_EYE, FACE_LANDMARKS_RIGHT_EYEBROW, FACE_LANDMARKS_LIPS } = FaceLandmarker;
const outerLip = featureOutline(FACE_LANDMARKS_LIPS, 10, 20);
const innerLip = featureOutline(FACE_LANDMARKS_LIPS.slice(20), 10);
const facialFeatures = [
    [featureOutline(FACE_LANDMARKS_LEFT_EYE, 8), 0.025],
    [featureOutline(FACE_LANDMARKS_RIGHT_EYE, 8), 0.025],
    [featureOutline(FACE_LANDMARKS_LEFT_EYEBROW, 4), 0.014],
    [featureOutline(FACE_LANDMARKS_RIGHT_EYEBROW, 4), 0.014],
    [featureOutline(FACE_LANDMARKS_LIPS, 11, 22), 0.019],
];

function featherInward(context, width, height, radius) {
    const mask = context.getImageData(0, 0, width, height);
    const { data } = mask;
    const stride = width + 2;
    const distances = new Uint16Array(stride * (height + 2));
    const limit = Math.ceil(radius * 3) + 3;
    // Measure distance to the closest excluded pixel, including the eye and lip holes.
    for (let row = 0; row < height; row++) {
        let i = (row + 1) * stride + 1, alpha = row * width * 4 + 3;
        for (let col = 0; col < width; col++, i++, alpha += 4) {
            if (data[alpha] < 255) continue;
            const above = i - stride;
            distances[i] = Math.min(limit, distances[i - 1] + 3, distances[above] + 3,
                distances[above - 1] + 4, distances[above + 1] + 4);
        }
    }
    for (let row = height - 1; row >= 0; row--) {
        let i = (row + 1) * stride + width, alpha = (row + 1) * width * 4 - 1;
        for (let col = width - 1; col >= 0; col--, i--, alpha -= 4) {
            const below = i + stride;
            const distance = Math.min(distances[i], distances[i + 1] + 3, distances[below] + 3,
                distances[below - 1] + 4, distances[below + 1] + 4);
            distances[i] = distance;
            const t = unit((distance - 3) / (limit - 3));
            data[alpha] = Math.round(255 * t * t * (3 - 2 * t));
        }
    }
    context.putImageData(mask, 0, 0);
}

export function hairFaceClips(faces, width, height) {
    return faces.map(face => {
        const clip = new Path2D();
        clip.rect(0, 0, width, height);
        const oval = FaceLandmarker.FACE_LANDMARKS_FACE_OVAL;
        const first = face[oval[0].start];
        clip.moveTo(first.x * width, first.y * height);
        for (let i = 1; i < oval.length; i++) {
            const { x, y } = face[oval[i].start];
            clip.lineTo(x * width, y * height);
        }
        clip.closePath();
        return clip;
    });
}

export function mouthOutlines(faces) {
    return faces.map(face => innerLip.map(index => face[index]));
}

export function sampleLips(faces, width, height) {
    const regions = [];
    for (const face of faces) {
        const outline = outerLip.map(index => face[index]);
        const [left, top, right, bottom] = bounds(outline);
        const x = Math.max(0, Math.floor(left * width)), y = Math.max(0, Math.floor(top * height));
        const w = Math.min(width, Math.ceil(right * width)) - x, h = Math.min(height, Math.ceil(bottom * height)) - y;
        if (w < 3 || h < 2) continue;

        const mask = canvasFor(w, h).getContext("2d", { willReadFrequently: true });
        mask.beginPath();
        for (const { x: u, y: v } of outline) mask.lineTo(u * width - x, v * height - y);
        mask.closePath();
        mask.fill();
        mask.globalCompositeOperation = "destination-out";
        mask.beginPath();
        for (const index of innerLip) mask.lineTo(face[index].x * width - x, face[index].y * height - y);
        mask.closePath();
        mask.fill();
        const soft = canvasFor(w, h).getContext("2d", { willReadFrequently: true });
        soft.filter = `blur(${Math.min(6, w * 0.025, h * 0.055)}px)`;
        soft.drawImage(mask.canvas, 0, 0);
        soft.filter = "none";
        soft.globalCompositeOperation = "destination-in";
        soft.drawImage(mask.canvas, 0, 0);
        regions.push({ x, y, w, h, coverage: soft.getImageData(0, 0, w, h).data });
    }
    return regions;
}

function skinRegion(image, width, height, face, texture, tool) {
    const precise = tool !== "smooth";
    const points = face.map(({ x, y }) => ({ x: x * width, y: y * height }));
    const oval = FaceLandmarker.FACE_LANDMARKS_FACE_OVAL.map(({ start }) => points[start]);
    const [left, top, right, bottom] = bounds(oval);
    const x = Math.max(0, Math.floor(left)), y = Math.max(0, Math.floor(top));
    const w = Math.min(width, Math.ceil(right)) - x, h = Math.min(height, Math.ceil(bottom)) - y;
    const span = Math.min(right - left, bottom - top);
    if (w < 2 || h < 2 || span < 2) return;

    const mask = canvasFor(w, h);
    const context = mask.getContext("2d", { willReadFrequently: true });
    context.beginPath();
    for (const point of oval) context.lineTo(point.x - x, point.y - y);
    context.closePath();
    context.fill();
    context.globalCompositeOperation = "destination-out";
    context.lineWidth = span * (precise ? 0.022 : 0.085);
    context.lineJoin = "round";
    context.stroke();

    if (precise) {
        for (const [outline, margin] of facialFeatures) {
            context.beginPath();
            for (const index of outline) context.lineTo(points[index].x - x, points[index].y - y);
            context.closePath();
            context.fill();
            context.lineWidth = 2 * span * (margin + (tool === "shine" ? 0.012 : 0));
            context.stroke();
        }
        featherInward(context, w, h, span * (tool === "heal" ? 0.045 : tool === "shine" ? 0.055 : 0.095));
    } else {
        const protectedFeatures = [
            [[...FACE_LANDMARKS_LEFT_EYE, ...FACE_LANDMARKS_LEFT_EYEBROW], 0.065],
            [[...FACE_LANDMARKS_RIGHT_EYE, ...FACE_LANDMARKS_RIGHT_EYEBROW], 0.065],
            [FACE_LANDMARKS_LIPS, 0.085],
        ];
        for (const [connections, margin] of protectedFeatures) {
            const [l, t, r, b] = bounds(connections.flatMap(({ start, end }) => [points[start], points[end]]));
            const pad = span * margin;
            context.beginPath();
            context.roundRect(l - x - pad, t - y - pad, r - l + 2 * pad, b - t + 2 * pad, pad);
            context.fill();
        }
    }

    const skin = canvasFor(w, h);
    const covered = skin.getContext("2d", { willReadFrequently: true });
    if (precise) {
        covered.drawImage(mask, 0, 0);
    } else {
        covered.filter = `blur(${span * 0.012}px)`;
        covered.drawImage(mask, 0, 0);
        covered.filter = "none";
        covered.globalCompositeOperation = "destination-in";
        covered.drawImage(mask, 0, 0);
    }
    covered.globalCompositeOperation = "source-in";
    covered.drawImage(image, -x, -y, width, height);
    const coverage = covered.getImageData(0, 0, w, h).data;
    if (tool === "heal" || tool === "shine") return { x, y, w, h, coverage };

    // The blur samples only masked pixels. Transparent eye, lip and background pixels add no color.
    context.globalCompositeOperation = "source-over";
    const blurred = radius => {
        context.clearRect(0, 0, w, h);
        context.filter = `blur(${radius}px)`;
        context.drawImage(skin, 0, 0);
        return context.getImageData(0, 0, w, h).data;
    };
    const soft = blurred(span * 0.023);
    return { x, y, w, h, coverage, soft, fine: texture ? blurred(span * 0.014) : null };
}

export function* sampleSkin(image, width, height, faces, texture, tool = "smooth") {
    for (const face of faces) {
        const region = skinRegion(image, width, height, face, texture, tool);
        if (region) yield region;
    }
}

export function skinSelected(regions, width, brush) {
    return regions.some(({ x, y, w, h, coverage }) => {
        for (let row = 0; row < h; row++) {
            let i = ((y + row) * width + x) * 4 + 3;
            for (let col = 0; col < w; col++, i += 4) {
                if (brush[i] && coverage[(row * w + col) * 4 + 3]) return true;
            }
        }
        return false;
    });
}

export function smoothSkin(output, width, regions, strength, texture, brush) {
    for (const { x, y, w, h, coverage, soft, fine } of regions) {
        for (let row = 0; row < h; row++) {
            let i = ((y + row) * width + x) * 4;
            for (let col = 0, p = row * w * 4; col < w; col++, i += 4, p += 4) {
                const selection = coverage[p + 3] / 255 * (brush ? brush[i + 3] / 255 : 1);
                if (!selection || !soft[p + 3]) continue;
                const r = output[i], g = output[i + 1], b = output[i + 2];
                const edge = Math.max(Math.abs(r - soft[p]), Math.abs(g - soft[p + 1]), Math.abs(b - soft[p + 2]));
                const amount = 0.85 * strength * selection * unit((46 - edge) / 30);
                output[i] = r + (soft[p] - (texture ? fine[p] : r)) * amount;
                output[i + 1] = g + (soft[p + 1] - (texture ? fine[p + 1] : g)) * amount;
                output[i + 2] = b + (soft[p + 2] - (texture ? fine[p + 2] : b)) * amount;
            }
        }
    }
}


export function whitenSkin(output, width, regions, { even, tone, texture, lift, red, green, blue, desaturate }, brush) {
    for (const { x, y, w, h, coverage, soft, fine } of regions) {
        for (let row = 0; row < h; row++) {
            let i = ((y + row) * width + x) * 4;
            for (let col = 0, p = row * w * 4; col < w; col++, i += 4, p += 4) {
                const selection = coverage[p + 3] / 255 * (brush ? brush[i + 3] / 255 : 1);
                if (!selection) continue;
                const r = output[i], g = output[i + 1], b = output[i + 2];
                const light = r * 0.299 + g * 0.587 + b * 0.114;
                const midtone = 4 * (light / 255) * (1 - light / 255);
                const shade = lift * midtone;
                let dr = tone * (shade + midtone * (red + (light - r) * desaturate));
                let dg = tone * (shade + midtone * (green + (light - g) * desaturate));
                let db = tone * (shade + midtone * (blue + (light - b) * desaturate));

                if (even && soft[p + 3]) {
                    const sr = soft[p] - r, sg = soft[p + 1] - g, sb = soft[p + 2] - b;
                    const detail = sr * 0.299 + sg * 0.587 + sb * 0.114;
                    const weight = even * unit((42 - Math.max(Math.abs(sr), Math.abs(sg), Math.abs(sb))) / 28);
                    // Correct chroma more strongly than luminance to retain facial shading.
                    dr += weight * (sr * 0.66 - detail * 0.46);
                    dg += weight * (sg * 0.66 - detail * 0.46);
                    db += weight * (sb * 0.66 - detail * 0.46);
                }
                if (texture && fine[p + 3]) {
                    const fr = fine[p] - r, fg = fine[p + 1] - g, fb = fine[p + 2] - b;
                    const weight = 0.55 * texture * unit((29 - Math.max(Math.abs(fr), Math.abs(fg), Math.abs(fb))) / 20);
                    dr += weight * fr;
                    dg += weight * fg;
                    db += weight * fb;
                }
                output[i] = r + dr * selection;
                output[i + 1] = g + dg * selection;
                output[i + 2] = b + db * selection;
            }
        }
    }
}
