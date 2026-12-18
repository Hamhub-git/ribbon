/**
 * Renders Telegram's 12x12 (288-bit) 4-color E2EE visual key fingerprint mosaic.
 * Every 2 bits of `SHA-1(key) || SHA-256(key || g_a)` selects one of 4 crisp colors.
 */
const COLORS_LIGHT = ['#ffffff', '#fbcfe8', '#e84c88', '#3b0764'];
const COLORS_E2EE = ['#ecfdf5', '#6ee7b7', '#059669', '#064e3b'];

export function renderIdenticon(
  canvas: HTMLCanvasElement,
  hex: string,
  sizePx: number,
  variant: 'e2ee' | 'brand' = 'e2ee'
): void {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = sizePx * dpr;
  canvas.height = sizePx * dpr;
  canvas.style.width = `${sizePx}px`;
  canvas.style.height = `${sizePx}px`;
  const ctx = canvas.getContext('2d')!;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  const bytes = new Uint8Array(36);
  for (let i = 0; i < 36; i++) {
    bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2) || '00', 16) || 0;
  }
  const palette = variant === 'e2ee' ? COLORS_E2EE : COLORS_LIGHT;
  const grid = 12;
  const cell = sizePx / grid;

  ctx.save();
  ctx.beginPath();
  ctx.roundRect(0, 0, sizePx, sizePx, sizePx * 0.14);
  ctx.clip();

  let bitPos = 0;
  for (let y = 0; y < grid; y++) {
    for (let x = 0; x < grid; x++) {
      const byteIdx = bitPos >> 3;
      const shift = 6 - (bitPos & 7);
      const val = (bytes[byteIdx] >> shift) & 0x03;
      bitPos += 2;
      ctx.fillStyle = palette[val];
      ctx.fillRect(x * cell, y * cell, Math.ceil(cell), Math.ceil(cell));
    }
  }
  ctx.restore();
}
