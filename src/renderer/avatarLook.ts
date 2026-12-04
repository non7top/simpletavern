export interface AvatarLook {
  width: number;
  height: number;
  borderRadius: string;
}

const MIN_SCALE = 0.25;
const MAX_SCALE = 8;

// Size is a multiple of the base size, as in the Perchance character form. A portrait is taller than wide (2:3 is an assumption).
export function avatarLook(base: number, size: unknown, shape: unknown): AvatarLook {
  const asNumber = Number(size);
  const scale = Number.isFinite(asNumber) && asNumber > 0 ? Math.min(Math.max(asNumber, MIN_SCALE), MAX_SCALE) : 1;
  const width = Math.round(base * scale);
  if (shape === 'portrait') return { width, height: Math.round(width * 1.5), borderRadius: '8px' };
  if (shape === 'square') return { width, height: width, borderRadius: '8px' };
  return { width, height: width, borderRadius: '50%' };
}
