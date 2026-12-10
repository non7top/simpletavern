export interface Crop {
  x: number;
  y: number;
  width: number;
  height: number;
}

const HEAD_WIDTH_SHARE = 0.6;
const TALL_RATIO = 1.2;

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
