const PALETTE_SIZE = 5;
const SAMPLE_SIZE = 40;
const MIN_COLOR_DISTANCE = 36;

function extractArtworkPalette(image, documentRef) {
    if (!image || !image.complete || !image.naturalWidth || !documentRef) return [];

    const canvas = documentRef.createElement('canvas');
    canvas.width = SAMPLE_SIZE;
    canvas.height = SAMPLE_SIZE;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) return [];

    try {
        context.drawImage(image, 0, 0, SAMPLE_SIZE, SAMPLE_SIZE);
        const pixels = context.getImageData(0, 0, SAMPLE_SIZE, SAMPLE_SIZE).data;
        const buckets = new Map();

        for (let index = 0; index < pixels.length; index += 4) {
            if (pixels[index + 3] < 128) continue;

            const red = pixels[index];
            const green = pixels[index + 1];
            const blue = pixels[index + 2];
            const key = `${red >> 4},${green >> 4},${blue >> 4}`;
            let bucket = buckets.get(key);
            if (!bucket) {
                bucket = { red: 0, green: 0, blue: 0, count: 0 };
                buckets.set(key, bucket);
            }
            bucket.red += red;
            bucket.green += green;
            bucket.blue += blue;
            bucket.count++;
        }

        const colors = Array.from(buckets.values()).map((bucket) => {
            const red = Math.round(bucket.red / bucket.count);
            const green = Math.round(bucket.green / bucket.count);
            const blue = Math.round(bucket.blue / bucket.count);
            const saturation = Math.max(red, green, blue) - Math.min(red, green, blue);
            return {
                red,
                green,
                blue,
                score: bucket.count * (1 + saturation / 255)
            };
        }).sort((left, right) => right.score - left.score);

        const palette = [];
        for (const color of colors) {
            const isDistinct = palette.every((selected) => {
                const red = color.red - selected.red;
                const green = color.green - selected.green;
                const blue = color.blue - selected.blue;
                return Math.sqrt(red * red + green * green + blue * blue) >= MIN_COLOR_DISTANCE;
            });
            if (!isDistinct) continue;
            palette.push(color);
            if (palette.length === PALETTE_SIZE) break;
        }

        return palette.map(({ red, green, blue }) => `rgb(${red}, ${green}, ${blue})`);
    } catch (error) {
        console.warn('[Theme] Could not sample album artwork colors:', error);
        return [];
    }
}

module.exports = { extractArtworkPalette };
