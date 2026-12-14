export interface Crop {
  x: number;
  y: number;
  width: number;
  height: number;
}

const HEAD_WIDTH_SHARE = 0.6;
const TALL_RATIO = 1.2;

// Unsharp mask on the colour channels (alpha is kept): a downscaled picture on a low-density screen looks soft and blocky without it.
export function sharpenPixels(pixels: Uint8ClampedArray, width: number, height: number, amount: number): Uint8ClampedArray {
  const result = new Uint8ClampedArray(pixels.length);
  const channel = (x: number, y: number, k: number) => pixels[(Math.min(height - 1, Math.max(0, y)) * width + Math.min(width - 1, Math.max(0, x))) * 4 + k];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const at = (y * width + x) * 4;
      for (let k = 0; k < 3; k++) {
        const centre = channel(x, y, k);
        const blur = (channel(x - 1, y, k) + channel(x + 1, y, k) + channel(x, y - 1, k) + channel(x, y + 1, k) + 4 * centre) / 8;
        result[at + k] = centre + amount * (centre - blur);
      }
      result[at + 3] = pixels[at + 3];
    }
  }
  return result;
}

// The part of a picture a thumbnail shows. A tall full-body picture in a non-portrait box is cut down to its head and shoulders;
// everything else fills the box from the top, which is where faces are.
export function cropForThumbnail(imageWidth: number, imageHeight: number, boxAspect: number, portraitBox: boolean): Crop {
  const tall = imageHeight > imageWidth * TALL_RATIO;
  const width = tall && !portraitBox ? imageWidth * HEAD_WIDTH_SHARE : imageWidth;
  const x = (imageWidth - width) / 2;
  const wantedHeight = width / boxAspect;
  if (wantedHeight <= imageHeight) return { x, y: 0, width, height: wantedHeight };
  const narrowed = imageHeight * boxAspect;
  return { x: x + (width - narrowed) / 2, y: 0, width: narrowed, height: imageHeight };
}
