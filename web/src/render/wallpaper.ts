import type { Palette } from '../theme';
import type { PhysicsBridge } from '../wasm/physics';

/**
 * Telegram Web K-style 4-color organic animated gradient wallpaper.
 * Renders the 48x48 Wasm RGBA buffer onto a tiny offscreen canvas, upscales smoothly
 * onto the viewport, and overlays a delicate low-opacity cached ribbon/sparkle pattern.
 */
export class WallpaperRenderer {
  private off: HTMLCanvasElement;
  private offCtx: CanvasRenderingContext2D;
  private patternCanvas: HTMLCanvasElement;
  private pattern: CanvasPattern | null = null;
  private lastStroke = '';
  private imgData: ImageData | null = null;
  private lastVersion = -1;

  constructor() {
    this.off = document.createElement('canvas');
    this.offCtx = this.off.getContext('2d')!;
    this.patternCanvas = document.createElement('canvas');
    this.patternCanvas.width = 220;
    this.patternCanvas.height = 220;
  }

  private ensurePattern(ctx: CanvasRenderingContext2D, stroke: string): CanvasPattern | null {
    if (this.pattern && this.lastStroke === stroke) return this.pattern;
    this.lastStroke = stroke;
    const p = this.patternCanvas.getContext('2d')!;
    p.clearRect(0, 0, 220, 220);
    p.strokeStyle = stroke;
    p.fillStyle = stroke;
    p.lineWidth = 1.6;
    p.lineCap = 'round';
    p.lineJoin = 'round';

    const drawBow = (x: number, y: number, s: number, rot: number) => {
      p.save();
      p.translate(x, y);
      p.rotate(rot);
      p.scale(s, s);
      p.beginPath();
      p.moveTo(-2, -1);
      p.bezierCurveTo(-12, -12, -22, -4, -17, 6);
      p.bezierCurveTo(-13, 13, -5, 8, -2, 2);
      p.moveTo(2, -1);
      p.bezierCurveTo(12, -12, 22, -4, 17, 6);
      p.bezierCurveTo(13, 13, 5, 8, 2, 2);
      p.moveTo(-2, 4);
      p.lineTo(-9, 17);
      p.moveTo(2, 4);
      p.lineTo(9, 17);
      p.stroke();
      p.beginPath();
      p.arc(0, 1, 2.5, 0, Math.PI * 2);
      p.fill();
      p.restore();
    };

    const drawSparkle = (x: number, y: number, r: number) => {
      p.beginPath();
      p.moveTo(x, y - r);
      p.quadraticCurveTo(x, y, x + r, y);
      p.quadraticCurveTo(x, y, x, y + r);
      p.quadraticCurveTo(x, y, x - r, y);
      p.quadraticCurveTo(x, y, x, y - r);
      p.stroke();
    };

    const drawHeart = (x: number, y: number, s: number, rot: number) => {
      p.save();
      p.translate(x, y);
      p.rotate(rot);
      p.scale(s, s);
      p.beginPath();
      p.moveTo(0, 5);
      p.bezierCurveTo(-10, -2, -10, -12, -3, -12);
      p.bezierCurveTo(0, -12, 0, -8, 0, -8);
      p.bezierCurveTo(0, -8, 0, -12, 3, -12);
      p.bezierCurveTo(10, -12, 10, -2, 0, 5);
      p.stroke();
      p.restore();
    };

    drawBow(44, 42, 0.9, -0.25);
    drawSparkle(122, 32, 9);
    drawHeart(184, 58, 0.72, 0.22);
    drawSparkle(36, 134, 7);
    drawBow(148, 128, 1.0, 0.18);
    drawHeart(86, 104, 0.62, -0.3);
    drawHeart(58, 192, 0.78, 0.14);
    drawSparkle(192, 178, 8);
    drawBow(122, 200, 0.68, -0.18);
    for (const [dx, dy, dr] of [[168, 92, 2.2], [82, 158, 2.2], [20, 88, 1.8]] as const) {
      p.beginPath();
      p.arc(dx, dy, dr, 0, Math.PI * 2);
      p.fill();
    }

    this.pattern = ctx.createPattern(this.patternCanvas, 'repeat');
    return this.pattern;
  }

  draw(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    bridge: PhysicsBridge | null,
    palette: Palette
  ): void {
    if (bridge) {
      const sz = bridge.e.wallpaper_size();
      const ver = bridge.e.wallpaper_version();
      if (this.off.width !== sz) {
        this.off.width = sz;
        this.off.height = sz;
        this.imgData = this.offCtx.createImageData(sz, sz);
        this.lastVersion = -1;
      }
      if (this.imgData && ver !== this.lastVersion) {
        this.imgData.data.set(bridge.wallpaperRgba());
        this.offCtx.putImageData(this.imgData, 0, 0);
        this.lastVersion = ver;
      }
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'low';
      ctx.drawImage(this.off, 0, 0, w, h);
    } else {
      const g = ctx.createLinearGradient(0, 0, w, h);
      g.addColorStop(0, `rgb(${palette.wallpaper[0]},${palette.wallpaper[1]},${palette.wallpaper[2]})`);
      g.addColorStop(1, `rgb(${palette.wallpaper[9]},${palette.wallpaper[10]},${palette.wallpaper[11]})`);
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
    }

    const pat = this.ensurePattern(ctx, palette.patternStroke);
    if (pat) {
      ctx.fillStyle = pat;
      ctx.fillRect(0, 0, w, h);
    }
  }
}

export function drawParticles(
  ctx: CanvasRenderingContext2D,
  buf: Float32Array,
  colors: [string, string, string, string]
): void {
  for (let i = 0; i < buf.length; i += 8) {
    const x = buf[i];
    const y = buf[i + 1];
    const size = buf[i + 2];
    const alpha = buf[i + 3];
    const rot = buf[i + 4];
    const kind = buf[i + 5];
    const ci = (buf[i + 6] | 0) & 3;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(x, y);
    ctx.rotate(rot);
    ctx.fillStyle = colors[ci];
    if (kind < 0.5) {
      const s = size * 0.14;
      ctx.scale(s, s);
      ctx.beginPath();
      ctx.moveTo(0, 6);
      ctx.bezierCurveTo(-11, -1, -11, -12, -3.5, -12);
      ctx.bezierCurveTo(0, -12, 0, -8, 0, -8);
      ctx.bezierCurveTo(0, -8, 0, -12, 3.5, -12);
      ctx.bezierCurveTo(11, -12, 11, -1, 0, 6);
      ctx.fill();
    } else {
      const r = size;
      ctx.beginPath();
      ctx.moveTo(0, -r);
      ctx.quadraticCurveTo(0, 0, r, 0);
      ctx.quadraticCurveTo(0, 0, 0, r);
      ctx.quadraticCurveTo(0, 0, -r, 0);
      ctx.quadraticCurveTo(0, 0, 0, -r);
      ctx.fill();
    }
    ctx.restore();
  }
}
