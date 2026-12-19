import type { BackgroundStyle } from '../store/settings';
import type { Palette } from '../theme';
import type { PhysicsBridge } from '../wasm/physics';
import { getCachedImage } from './artwork';

export interface BackdropOptions {
  style: BackgroundStyle;
  intensity: number; // 0..100
  dimmer: number; // 0..80
  customImageUrl?: string | null;
  subtle?: boolean; // true for Discover feed so cards remain the focal point
  onImageLoad?: () => void;
}

const DEFAULT_OPTS: BackdropOptions = {
  style: 'aurora',
  intensity: 55,
  dimmer: 14,
  customImageUrl: null,
  subtle: false,
};

/**
 * Multi-style 120Hz Canvas 2D backdrop renderer shared by ChatCanvas & FeedCanvas.
 * Supports 6 curated styles (Aurora, Wasm 4-color Mesh, Editorial Grid, Stardust,
 * Couture Lace, Minimal) + custom EXIF-stripped background image + intensity/dimmer controls.
 */
export class WallpaperRenderer {
  private off: HTMLCanvasElement;
  private offCtx: CanvasRenderingContext2D;
  private patternCanvas: HTMLCanvasElement;
  private pattern: CanvasPattern | null = null;
  private lastPatKey = '';
  private imgData: ImageData | null = null;
  private lastVersion = -1;

  constructor() {
    this.off = document.createElement('canvas');
    this.offCtx = this.off.getContext('2d')!;
    this.patternCanvas = document.createElement('canvas');
    this.patternCanvas.width = 240;
    this.patternCanvas.height = 240;
  }

  private ensurePattern(
    ctx: CanvasRenderingContext2D,
    style: 'grid' | 'stardust' | 'lace',
    stroke: string
  ): CanvasPattern | null {
    const key = `${style}:${stroke}`;
    if (this.pattern && this.lastPatKey === key) return this.pattern;
    this.lastPatKey = key;

    const size = style === 'grid' ? 88 : 240;
    if (this.patternCanvas.width !== size) {
      this.patternCanvas.width = size;
      this.patternCanvas.height = size;
    }
    const p = this.patternCanvas.getContext('2d')!;
    p.clearRect(0, 0, size, size);
    p.strokeStyle = stroke;
    p.fillStyle = stroke;
    p.lineCap = 'round';
    p.lineJoin = 'round';

    if (style === 'grid') {
      // Architectural editorial grid with delicate crosshair intersections
      p.lineWidth = 0.75;
      p.globalAlpha = 0.7;
      p.beginPath();
      p.moveTo(0.5, 0);
      p.lineTo(0.5, size);
      p.moveTo(0, 0.5);
      p.lineTo(size, 0.5);
      p.stroke();
      p.globalAlpha = 0.32;
      p.beginPath();
      p.moveTo(size * 0.5 + 0.5, 0);
      p.lineTo(size * 0.5 + 0.5, size);
      p.moveTo(0, size * 0.5 + 0.5);
      p.lineTo(size, size * 0.5 + 0.5);
      p.stroke();
      // Tiny crosshairs at primary corners
      p.globalAlpha = 1;
      p.lineWidth = 1;
      p.beginPath();
      p.moveTo(0.5, 0);
      p.lineTo(0.5, 5);
      p.moveTo(0, 0.5);
      p.lineTo(5, 0.5);
      p.stroke();
    } else if (style === 'stardust') {
      // Deterministic constellation pinpoints & needle-thin 4-point glints
      let s = 133791;
      const rnd = () => {
        s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
        return s / 0x100000000;
      };
      for (let i = 0; i < 42; i++) {
        const x = rnd() * size;
        const y = rnd() * size;
        const r = 0.55 + rnd() * 1.15;
        p.globalAlpha = 0.35 + rnd() * 0.65;
        p.beginPath();
        p.arc(x, y, r, 0, Math.PI * 2);
        p.fill();
      }
      // 4 delicate architectural star glints
      p.lineWidth = 0.85;
      for (const [gx, gy, gr] of [[46, 54, 7.5], [164, 38, 5.5], [192, 168, 8], [84, 194, 6]] as const) {
        p.globalAlpha = 0.85;
        p.beginPath();
        p.moveTo(gx, gy - gr);
        p.lineTo(gx, gy + gr);
        p.moveTo(gx - gr, gy);
        p.lineTo(gx + gr, gy);
        p.stroke();
        p.globalAlpha = 0.4;
        p.beginPath();
        p.arc(gx, gy, gr * 0.35, 0, Math.PI * 2);
        p.stroke();
      }
    } else {
      // Couture Ribbon Lace: ultra-fine diamond trellis + delicate scalloped satin ribbons
      p.lineWidth = 0.85;
      p.globalAlpha = 0.55;
      p.beginPath();
      p.moveTo(0, 0);
      p.lineTo(size, size);
      p.moveTo(size, 0);
      p.lineTo(0, size);
      p.moveTo(size * 0.5, 0);
      p.lineTo(size, size * 0.5);
      p.lineTo(size * 0.5, size);
      p.lineTo(0, size * 0.5);
      p.closePath();
      p.stroke();

      const drawSilkRibbon = (cx: number, cy: number, sc: number) => {
        p.save();
        p.translate(cx, cy);
        p.scale(sc, sc);
        p.globalAlpha = 0.9;
        p.lineWidth = 1.0;
        p.beginPath();
        p.moveTo(-2, 0);
        p.bezierCurveTo(-13, -10, -21, -2, -14, 5);
        p.bezierCurveTo(-9, 9, -4, 4, -2, 1);
        p.moveTo(2, 0);
        p.bezierCurveTo(13, -10, 21, -2, 14, 5);
        p.bezierCurveTo(9, 9, 4, 4, 2, 1);
        p.moveTo(-1.5, 3);
        p.quadraticCurveTo(-5, 11, -9, 16);
        p.moveTo(1.5, 3);
        p.quadraticCurveTo(5, 11, 9, 16);
        p.stroke();
        p.beginPath();
        p.arc(0, 0.5, 1.8, 0, Math.PI * 2);
        p.fill();
        p.restore();
      };

      drawSilkRibbon(120, 120, 0.95);
      drawSilkRibbon(0, 0, 0.72);
      drawSilkRibbon(240, 0, 0.72);
      drawSilkRibbon(0, 240, 0.72);
      drawSilkRibbon(240, 240, 0.72);

      // Tiny lace pearl dots at midpoints
      p.globalAlpha = 0.75;
      for (const [dx, dy] of [[60, 60], [180, 60], [60, 180], [180, 180], [120, 0], [120, 240], [0, 120], [240, 120]] as const) {
        p.beginPath();
        p.arc(dx, dy, 1.7, 0, Math.PI * 2);
        p.fill();
      }
    }

    this.pattern = ctx.createPattern(this.patternCanvas, 'repeat');
    return this.pattern;
  }

  draw(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    bridge: PhysicsBridge | null,
    palette: Palette,
    options?: Partial<BackdropOptions>
  ): void {
    const opts = options ? { ...DEFAULT_OPTS, ...options } : DEFAULT_OPTS;
    const intensity = Math.max(0, Math.min(1, opts.intensity / 100));
    const subtleScale = opts.subtle ? 0.52 : 1.0;

    // 1. Base solid ground
    ctx.fillStyle = palette.bg;
    ctx.fillRect(0, 0, w, h);

    // 2. Custom user-uploaded image (if provided) takes precedence over procedural ground
    if (opts.customImageUrl) {
      const img = getCachedImage(opts.customImageUrl, () => opts.onImageLoad?.());
      if (img && img.naturalWidth > 0) {
        const sc = Math.max(w / img.naturalWidth, h / img.naturalHeight);
        const dw = img.naturalWidth * sc;
        const dh = img.naturalHeight * sc;
        ctx.save();
        ctx.globalAlpha = opts.subtle ? 0.45 + intensity * 0.35 : 0.65 + intensity * 0.35;
        ctx.drawImage(img, (w - dw) * 0.5, (h - dh) * 0.5, dw, dh);
        ctx.restore();
      }
    } else if (opts.style === 'mesh') {
      ctx.save();
      ctx.globalAlpha = opts.subtle ? 0.25 + intensity * 0.55 : 0.45 + intensity * 0.55;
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
      ctx.restore();
    } else if (opts.style === 'aurora') {
      drawAuroraLayer(ctx, w, h, palette, intensity * subtleScale);
    } else if (opts.style === 'minimal') {
      // Barely-there directional daylight / moonlight wash
      const g = ctx.createRadialGradient(w * 0.5, -h * 0.1, 10, w * 0.5, -h * 0.1, Math.max(w, h) * 0.9);
      g.addColorStop(0, withAlpha(palette.accent, (palette.mode === 'dark' ? 0.12 : 0.08) * intensity * subtleScale));
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
    } else {
      // Soft ambient light wash underneath grid / stardust / lace
      drawAuroraLayer(ctx, w, h, palette, intensity * subtleScale * 0.65);
    }

    // 3. Optional subtle pattern overlay for grid / stardust / lace / mesh
    if (!opts.customImageUrl && (opts.style === 'grid' || opts.style === 'stardust' || opts.style === 'lace')) {
      const pat = this.ensurePattern(ctx, opts.style, palette.patternStroke);
      if (pat && intensity > 0.01) {
        ctx.save();
        ctx.globalAlpha = Math.min(1, (0.35 + intensity * 1.15) * (opts.subtle ? 0.72 : 1.0));
        ctx.fillStyle = pat;
        ctx.fillRect(0, 0, w, h);
        ctx.restore();
      }
    } else if (!opts.customImageUrl && opts.style === 'mesh' && !opts.subtle && intensity > 0.1) {
      const pat = this.ensurePattern(ctx, 'lace', palette.patternStroke);
      if (pat) {
        ctx.save();
        ctx.globalAlpha = intensity * 0.6;
        ctx.fillStyle = pat;
        ctx.fillRect(0, 0, w, h);
        ctx.restore();
      }
    }

    // 4. Contrast-preserving dimmer veil
    const dim = Math.max(0, Math.min(0.82, opts.dimmer / 100));
    if (dim > 0.005) {
      ctx.fillStyle = palette.mode === 'dark' ? `rgba(10, 8, 14, ${dim})` : `rgba(255, 252, 249, ${dim * 0.82})`;
      ctx.fillRect(0, 0, w, h);
    }
  }
}

function drawAuroraLayer(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  palette: Palette,
  strength: number
): void {
  if (strength <= 0.01) return;
  const isDark = palette.mode === 'dark';
  const a1 = (isDark ? 0.24 : 0.22) * strength;
  const a2 = (isDark ? 0.19 : 0.18) * strength;
  const a3 = (isDark ? 0.14 : 0.14) * strength;

  const r1 = Math.max(w, h) * 0.68;
  const g1 = ctx.createRadialGradient(w * 0.16, h * 0.12, 10, w * 0.16, h * 0.12, r1);
  g1.addColorStop(0, withAlpha(palette.accent, a1));
  g1.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g1;
  ctx.fillRect(0, 0, w, h);

  const r2 = Math.max(w, h) * 0.62;
  const g2 = ctx.createRadialGradient(w * 0.86, h * 0.26, 10, w * 0.86, h * 0.26, r2);
  g2.addColorStop(0, withAlpha(palette.accent2, a2));
  g2.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g2;
  ctx.fillRect(0, 0, w, h);

  const r3 = Math.max(w, h) * 0.56;
  const g3 = ctx.createRadialGradient(w * 0.52, h * 0.92, 10, w * 0.52, h * 0.92, r3);
  g3.addColorStop(0, withAlpha(palette.particles[2], a3));
  g3.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g3;
  ctx.fillRect(0, 0, w, h);
}

function withAlpha(hex: string, alpha: number): string {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return `rgba(210, 140, 170, ${alpha})`;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha.toFixed(3)})`;
}

/** Lightweight preview painter used by the Background Studio thumbnail cards. */
export function renderBackdropThumb(
  canvas: HTMLCanvasElement,
  palette: Palette,
  style: BackgroundStyle
): void {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = 136;
  const h = 76;
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  // Boost stroke visibility slightly inside tiny thumbnails so each pattern is recognizable at a glance
  const thumbPalette: Palette = {
    ...palette,
    patternStroke:
      palette.mode === 'dark'
        ? withAlpha(palette.accent, 0.34)
        : withAlpha(palette.accent, 0.28),
  };
  const renderer = new WallpaperRenderer();
  if (style === 'mesh') {
    const g = ctx.createLinearGradient(0, 0, w, h);
    g.addColorStop(0, `rgb(${palette.wallpaper[0]},${palette.wallpaper[1]},${palette.wallpaper[2]})`);
    g.addColorStop(0.5, withAlpha(palette.accent, palette.mode === 'dark' ? 0.42 : 0.34));
    g.addColorStop(1, `rgb(${palette.wallpaper[6]},${palette.wallpaper[7]},${palette.wallpaper[8]})`);
    ctx.fillStyle = palette.bg;
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
    return;
  }
  renderer.draw(ctx, w, h, null, thumbPalette, {
    style,
    intensity: 100,
    dimmer: 0,
    subtle: false,
  });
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
