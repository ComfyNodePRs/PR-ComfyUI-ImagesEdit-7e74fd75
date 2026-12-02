import { canvasFor } from "./edit-tools.js";

export const filterGroups = {
    基础: {
        自然光: { fill: 12, saturation: 8 }, 黑白: { saturation: -100, contrast: 12 }, 通透: { contrast: 26, clarity: 20, shadows: 10 },
        清晰: { sharpen: 60, clarity: 35 }, 柔光: { fill: 24, fade: 20, clarity: -18 }, 暖光: { temperature: 37, highlights: -16, fill: 10 },
        清冷: { temperature: -36, saturation: -12, contrast: 17 }, 鲜明: { saturation: 40, contrast: 20, highlights: -15 },
    },
    自然: {
        晴日: { saturation: 31, contrast: 13, highlights: -20 }, 森林: { saturation: 19, tint: -24, shadows: 17 }, 雨后: { temperature: -25, contrast: 20, clarity: 25 },
        落日: { temperature: 46, tint: 16, highlights: -18 }, 雾蓝: { temperature: -38, fade: 33, saturation: -12 },
    },
    美食: {
        暖餐桌: { temperature: 34, saturation: 29, clarity: 24 }, 深夜厨房: { contrast: 37, vignette: 31, temperature: 30 },
        烘焙: { temperature: 30, fill: 22, fade: 17 }, 鲜果: { saturation: 49, clarity: 20, shadows: 10 }, 清甜: { fill: 25, tint: 8, contrast: -12 }, 蜜糖: { temperature: 46, highlights: -24, saturation: 10 },
        烟火: { temperature: 17, contrast: 30, sharpen: 30, vignette: 23 },
    },
    人物: {
        奶油: { fill: 30, temperature: 13, contrast: -17, clarity: -17 }, 裸粉: { tint: 17, saturation: -13, shadows: 20 },
        自然肤色: { fill: 14, temperature: 12, highlights: -18 }, 清透人像: { brightness: 12, shadows: 15, temperature: -8 }, 逆光: { fill: 46, highlights: -39, fade: 15 },
    },
    质感: { 轮廓: { clarity: 55, sharpen: 20, contrast: 25 }, 亚光: { fade: 38, saturation: -25, contrast: 12 }, 细砂: { grain: 43, saturation: -15, contrast: 12 } },
    LOMO: { 隧道: { vignette: 72, contrast: 33, saturation: 31 }, 交叉冲印: { contrast: 38, hsl: { green: [-28, 38, -10], blue: [-27, 40, -17] } }, 漏光暖色: { temperature: 54, tint: 23, highlights: -10, vignette: 25 } },
    电影感: {
        青橙: { contrast: 23, temperature: 10, split: { shadows: [184, 38], highlights: [33, 20] } },
        夜色: { contrast: 28, brightness: -14, split: { shadows: [224, 40] }, vignette: 23 }, 银幕灰: { saturation: -45, contrast: 27, fade: 16, grain: 14 },
    },
    艺术: { 海报: { contrast: 47, saturation: 56, poster: 12 }, 墨色: { saturation: -100, contrast: 46, clarity: 28 }, 复古双色: { saturation: -86, split: { shadows: [212, 55], highlights: [44, 48] } } },
    胶片: { 负片色调: { temperature: 12, grain: 22, fade: 31 }, 怀旧照片: { saturation: -57, temperature: 42, fade: 27, grain: 17 }, 蓝调胶卷: { temperature: -30, fade: 20, grain: 27, vignette: 14 } },
    时尚: { 杂志: { contrast: 32, saturation: -19, clarity: 21 }, 冷白: { temperature: -32, brightness: 17, saturation: -20 }, 玫瑰: { tint: 39, saturation: 18, contrast: 17 } },
    精选: { 金色时刻: { temperature: 40, fill: 22, split: { shadows: [210, 15], highlights: [38, 28] } }, 低饱和: { saturation: -49, contrast: 18, shadows: 19 }, 霓虹: { saturation: 44, contrast: 28, split: { shadows: [265, 41] } } },
    男友力: { 户外: { clarity: 28, saturation: -16, contrast: 25 }, 冷峻: { temperature: -25, contrast: 30, saturation: -30 }, 日常: { temperature: 11, shadows: 17, saturation: -9 } },
    油画: { 古典画调: { temperature: 26, contrast: 28, saturation: -15, poster: 22, vignette: 28 }, 浓彩: { saturation: 44, contrast: 16, poster: 18 }, 雾面画调: { fade: 32, clarity: -35, poster: 25 } },
    萌宠: { 毛绒: { fill: 23, highlights: -21, sharpen: 30 }, 午后: { temperature: 30, fill: 18, saturation: 13 }, 活力: { saturation: 39, clarity: 25, shadows: 11 } },
};

export const colors = [
    ["red", "红", 0, "#dc4955"], ["orange", "橙", 32, "#df8a44"], ["yellow", "黄", 60, "#c6ab29"],
    ["green", "绿", 125, "#4fa45b"], ["blue", "蓝", 220, "#4577ce"], ["purple", "紫", 285, "#a459c8"],
];

export const scenes = {
    人像: { fill: 21, contrast: -3, temperature: 8, clarity: -9 },
    静物: { fill: 8, contrast: 17, saturation: 10, sharpen: 19 },
    场景: { highlights: -25, shadows: 24, saturation: 16, clarity: 24 },
    食物: { fill: 14, temperature: 23, saturation: 24, clarity: 15 },
};

const clamp = value => Math.max(0, Math.min(1, value));
const luma = (r, g, b) => .2126 * r + .7152 * g + .0722 * b;
const wrap = hue => ((hue % 360) + 360) % 360;

function hueOf(r, g, b, high, delta) {
    if (!delta) return 0;
    const sector = high === r ? (g - b) / delta : high === g ? (b - r) / delta + 2 : (r - g) / delta + 4;
    return sector < 0 ? 360 + sector * 60 : sector * 60;
}

function hslChannel(hue, saturation, light, channel) {
    const k = (channel + hue / 30) % 12;
    return light - saturation * Math.min(light, 1 - light) * Math.max(-1, Math.min(k - 3, 9 - k, 1));
}

export function optimizeScene(scene, image) {
    let total = 0, weight = 0;
    const { data } = image;
    for (let i = 0; i < data.length; i += 4) {
        total += luma(data[i], data[i + 1], data[i + 2]) * data[i + 3];
        weight += data[i + 3];
    }
    const bias = weight ? Math.round((115 - total / weight) * .4) : 0;
    return { ...scenes[scene], brightness: bias, highlights: scenes[scene].highlights ?? -10 };
}

export function colorPass(image, settings, strength = 1, mask = null) {
    if (!strength || !Object.values(settings).some(Boolean)) return;
    const { width, height, data } = image;
    const {
        fill = 0, brightness = 0, contrast = 0, highlights = 0, shadows = 0, fade = 0,
        saturation = 0, temperature = 0, tint = 0, clarity = 0, sharpen = 0,
        vignette = 0, grain = 0, fringe = 0, poster = 0, hsl, split = {}, recolor, keepColor,
    } = settings;
    const channels = colors.filter(([key]) => hsl?.[key]?.some(Boolean));
    const splitColors = [split?.shadows, split?.highlights].map(value => {
        if (!value?.[1]) return null;
        const [hue, amount] = value;
        return [0, 8, 4].map(channel => (hslChannel(hue, 1, .5, channel) - .5) * amount / 100);
    });
    const detail = clarity / 100 + sharpen / 125;
    const spatial = detail || fringe ? new Uint8ClampedArray(data) : data;
    const step = Math.max(1, Math.round(Math.max(width, height) / 1000));
    const edgeEffect = vignette || fringe;
    const midContrast = 1 + contrast * .008 + clarity * .0015;
    const levels = 1 + 1 / Math.max(.001, poster / 200);
    for (let y = 0, i = 0; y < height; y++) {
        const dy = 2 * y / Math.max(1, height - 1) - 1;
        for (let x = 0; x < width; x++, i += 4) {
            const opacity = strength * (mask ? (keepColor ? 1 - mask[i + 3] / 255 : mask[i + 3] / 255) : 1);
            if (!opacity || !data[i + 3]) continue;
            const dx = edgeEffect ? 2 * x / Math.max(1, width - 1) - 1 : 0;
            const radius = edgeEffect ? (dx * dx + dy * dy) / 2 : 0;
            const offset = fringe ? Math.round(dx * radius * fringe * step * .09) : 0;
            const leftColor = i + (Math.max(0, Math.min(width - 1, x - offset)) - x) * 4;
            const rightColor = i + (Math.max(0, Math.min(width - 1, x + offset)) - x) * 4;
            let r = spatial[spatial[rightColor + 3] ? rightColor : i] / 255;
            let g = spatial[i + 1] / 255;
            let b = spatial[(spatial[leftColor + 3] ? leftColor : i) + 2] / 255;
            const light = luma(r, g, b);
            let edge = 0;
            if (detail) {
                const left = x >= step ? i - 4 * step : i;
                const right = x + step < width ? i + 4 * step : i;
                const up = y >= step ? i - 4 * step * width : i;
                const down = y + step < height ? i + 4 * step * width : i;
                edge = (light - .25 * (neighborLight(spatial, left, light) + neighborLight(spatial, right, light) +
                    neighborLight(spatial, up, light) + neighborLight(spatial, down, light))) * detail;
            }
            const noise = grain ? ((Math.imul(x + 1, 1597334677) ^ Math.imul(y + 1, 3812015801)) >>> 24) / 255 - .5 : 0;
            const tone = clamp((light - .5) * midContrast + .5 + brightness * .003 + fill * .013 * light * (1 - light) ** 2 +
                highlights * .003 * light ** 3 + shadows * .006 * (1 - light) ** 3 + fade * .002 * (1 - 2 * light) + edge);
            const shift = tone - light - vignette * .004 * radius + grain * .0013 * noise;
            const chroma = 1 + saturation / 100;
            r = clamp(light + (r - light) * chroma + shift + temperature * .0014 + tint * .00035);
            g = clamp(light + (g - light) * chroma + shift - tint * .00085);
            b = clamp(light + (b - light) * chroma + shift - temperature * .0014 + tint * .00045);
            if (channels.length || recolor) {
                const high = Math.max(r, g, b), low = Math.min(r, g, b), delta = high - low;
                let hue = hueOf(r, g, b, high, delta), level = (high + low) / 2;
                let sat = delta ? delta / (1 - Math.abs(2 * level - 1)) : 0;
                if (recolor) {
                    hue = recolor[0];
                    sat = recolor[1];
                } else if (delta) {
                    let hueShift = 0, satShift = 0, levelShift = 0;
                    for (const [key, , center] of channels) {
                        const distance = Math.abs(hue - center);
                        const weight = Math.max(0, 1 - Math.min(distance, 360 - distance) / 60);
                        const [h, s, l] = hsl[key];
                        hueShift += weight * h;
                        satShift += weight * s;
                        levelShift += weight * l;
                    }
                    hue = wrap(hue + hueShift * .6);
                    sat = clamp(sat + satShift * .009);
                    level = clamp(level + levelShift * .005);
                }
                r = hslChannel(hue, sat, level, 0);
                g = hslChannel(hue, sat, level, 8);
                b = hslChannel(hue, sat, level, 4);
            }
            if (keepColor && mask) {
                // Outside the selected area, blend towards grayscale at the chosen strength.
                const gray = luma(r, g, b) * 255;
                data[i] += (gray - data[i]) * opacity;
                data[i + 1] += (gray - data[i + 1]) * opacity;
                data[i + 2] += (gray - data[i + 2]) * opacity;
                continue;
            }
            const cool = (1 - tone) ** 2, warm = tone ** 2;
            for (let c = 0; c < 3; c++) {
                let value = c === 0 ? r : c === 1 ? g : b;
                value += (splitColors[0]?.[c] ?? 0) * cool + (splitColors[1]?.[c] ?? 0) * warm;
                if (poster) value = Math.round(value * levels) / levels;
                data[i + c] += (clamp(value) * 255 - data[i + c]) * opacity;
            }
        }
    }
}

function neighborLight(data, index, fallback) {
    return data[index + 3] ? luma(data[index], data[index + 1], data[index + 2]) / 255 : fallback;
}

export function readPixels(source, width, height, crop = false) {
    const canvas = canvasFor(width, height);
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (crop) {
        const side = Math.min(source.naturalWidth, source.naturalHeight);
        ctx.drawImage(source, (source.naturalWidth - side) / 2, (source.naturalHeight - side) / 2, side, side, 0, 0, width, height);
    } else ctx.drawImage(source, 0, 0, width, height);
    return ctx.getImageData(0, 0, width, height);
}

export function recolorTarget(hex) {
    const r = parseInt(hex.slice(1, 3), 16) / 255;
    const g = parseInt(hex.slice(3, 5), 16) / 255;
    const b = parseInt(hex.slice(5, 7), 16) / 255;
    const high = Math.max(r, g, b), low = Math.min(r, g, b), delta = high - low;
    return [hueOf(r, g, b, high, delta), delta ? delta / (1 - Math.abs(high + low - 1)) : 0];
}
