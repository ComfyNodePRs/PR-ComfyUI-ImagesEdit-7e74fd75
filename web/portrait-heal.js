const unit = value => Math.max(0, Math.min(1, value));
const directions = Array.from({ length: 12 }, (_, index) => {
    const angle = index * Math.PI / 6;
    return [Math.cos(angle), Math.sin(angle)];
});

export function healSpot({ data, width, height }, regions, { x, y, radius }) {
    const centerX = Math.min(width - 1, Math.floor(x * width));
    const centerY = Math.min(height - 1, Math.floor(y * height));
    const size = Math.max(1, radius * Math.min(width, height));
    const region = regions.find(region => centerX >= region.x && centerX < region.x + region.w &&
        centerY >= region.y && centerY < region.y + region.h &&
        region.coverage[((centerY - region.y) * region.w + centerX - region.x) * 4 + 3] > 0);
    if (!region) return false;
    const skinAt = (col, row) => {
        const localX = col - region.x, localY = row - region.y;
        return localX >= 0 && localX < region.w && localY >= 0 && localY < region.h ?
            region.coverage[(localY * region.w + localX) * 4 + 3] : 0;
    };

    // Compare candidate patches against the skin just outside the brush.
    const rim = directions.map(([dx, dy]) => [Math.round(centerX + dx * size * 1.06), Math.round(centerY + dy * size * 1.06)])
        .filter(([col, row]) => skinAt(col, row) >= 96);
    if (rim.length < 4) return false;

    let donor, bestScore = Infinity;
    for (const distance of [2.2, 3.2, 4.2]) {
        for (const [dx, dy] of directions) {
            const offsetX = Math.round(dx * size * distance), offsetY = Math.round(dy * size * distance);
            const sourceX = centerX + offsetX, sourceY = centerY + offsetY;
            if (skinAt(sourceX, sourceY) < 160) continue;
            const shifted = [], donorLight = [];
            for (const [col, row] of rim) {
                if (skinAt(col + offsetX, row + offsetY) < 160) continue;
                const target = (row * width + col) * 4;
                const source = ((row + offsetY) * width + col + offsetX) * 4;
                const delta = [data[target] - data[source], data[target + 1] - data[source + 1], data[target + 2] - data[source + 2]];
                donorLight.push(data[source + 1]);
                shifted.push(delta);
            }
            if (shifted.length < Math.max(4, rim.length * 0.8)) continue;
            // A neighboring blemish can intersect the rim. Match the majority of its samples.
            const middle = shifted.length >> 1;
            const shift = [0, 1, 2].map(channel => {
                const deltas = shifted.map(delta => delta[channel]).sort((a, b) => a - b);
                return Math.max(-35, Math.min(35, deltas[middle]));
            });
            const errors = shifted.map(([r, g, b]) => (r - shift[0]) ** 2 + (g - shift[1]) ** 2 + (b - shift[2]) ** 2);
            errors.sort((a, b) => a - b);
            const matches = Math.ceil(errors.length * 0.7);
            const error = errors.slice(0, matches).reduce((sum, value) => sum + value, 0) / matches;
            donorLight.sort((a, b) => a - b);
            const centerLight = data[(sourceY * width + sourceX) * 4 + 1];
            const interior = centerLight - donorLight[middle];
            const score = error + 1.2 * interior ** 2 + 0.15 * shift.reduce((sum, value) => sum + value ** 2, 0) +
                distance * 14 + (rim.length - shifted.length) * 30;
            if (score < bestScore) {
                bestScore = score;
                donor = { offsetX, offsetY, shift };
            }
        }
    }
    if (!donor) return false;

    const { offsetX, offsetY, shift } = donor;
    const edge = Math.ceil(size);
    let changed = false;
    for (let y = Math.max(region.y, centerY - edge); y <= Math.min(region.y + region.h - 1, centerY + edge); y++) {
        for (let x = Math.max(region.x, centerX - edge); x <= Math.min(region.x + region.w - 1, centerX + edge); x++) {
            const distance = Math.hypot(x - centerX, y - centerY) / size;
            if (distance >= 1 || skinAt(x + offsetX, y + offsetY) < 160) continue;
            const t = unit((1 - distance) / 0.42);
            const amount = t * t * (3 - 2 * t) * skinAt(x, y) / 255;
            const target = (y * width + x) * 4;
            const source = ((y + offsetY) * width + x + offsetX) * 4;
            for (let channel = 0; channel < 3; channel++) {
                const old = data[target + channel];
                data[target + channel] = old + amount * (data[source + channel] + shift[channel] - old);
                changed ||= data[target + channel] !== old;
            }
        }
    }
    return changed;
}
