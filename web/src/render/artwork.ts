import { ART_PALETTES } from '../theme';
import type { Post } from '../store/fsm';

const imageCache = new Map<string, HTMLImageElement>();
let grainCanvas: HTMLCanvasElement | null = null;

export function getCachedImage(dataUrl: string, onLoad: () => void): HTMLImageElement | null {
  const existing = imageCache.get(dataUrl);
  if (existing) return existing.complete ? existing : null;
  const img = new Image();
  img.onload = () => onLoad();
  img.src = dataUrl;
  imageCache.set(dataUrl, img);
  return null;
}

/** Deterministic fine matte paper/film grain tile baked once for editorial print depth. */
function getGrainPattern(ctx: CanvasRenderingContext2D): CanvasPattern | null {
  if (!grainCanvas) {
    grainCanvas = document.createElement('canvas');
    grainCanvas.width = 96;
    grainCanvas.height = 96;
    const gctx = grainCanvas.getContext('2d');
    if (gctx) {
      const img = gctx.createImageData(96, 96);
      let s = 2463534242;
      for (let i = 0; i < img.data.length; i += 4) {
        s ^= s << 13;
        s ^= s >>> 17;
        s ^= s << 5;
        const v = (s >>> 24) & 255;
        img.data[i] = v;
        img.data[i + 1] = v;
        img.data[i + 2] = v;
        img.data[i + 3] = 255;
      }
      gctx.putImageData(img, 0, 0);
    }
  }
  return ctx.createPattern(grainCanvas, 'repeat');
}

function hexToRgba(hex: string, alpha: number): string {
  const c = hex.replace('#', '');
  if (c.length !== 6) return `rgba(200, 140, 170, ${alpha})`;
  const r = parseInt(c.slice(0, 2), 16);
  const g = parseInt(c.slice(2, 4), 16);
  const b = parseInt(c.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha.toFixed(3)})`;
}

/**
 * Draws either a user's uploaded photo (object-fit: cover) or a bespoke Japanese
 * fashion-magazine / atelier lookbook poster with layered silk, lace, lighting, and grain.
 */
export function drawPostArtwork(
  ctx: CanvasRenderingContext2D,
  post: Post,
  x: number,
  y: number,
  w: number,
  h: number,
  onImageLoad?: () => void
): void {
  if (post.imageDataUrl) {
    const img = getCachedImage(post.imageDataUrl, () => onImageLoad?.());
    if (img && img.naturalWidth > 0) {
      const scale = Math.max(w / img.naturalWidth, h / img.naturalHeight);
      const dw = img.naturalWidth * scale;
      const dh = img.naturalHeight * scale;
      ctx.drawImage(img, x + (w - dw) * 0.5, y + (h - dh) * 0.5, dw, dh);
      // Subtle bottom scrim + quiet tag badge
      const scrim = ctx.createLinearGradient(x, y + h * 0.65, x, y + h);
      scrim.addColorStop(0, 'rgba(16, 12, 20, 0)');
      scrim.addColorStop(1, 'rgba(16, 12, 20, 0.42)');
      ctx.fillStyle = scrim;
      ctx.fillRect(x, y + h * 0.65, w, h * 0.35);
      drawTagPill(ctx, post.tag, x + 14, y + 14, 'rgba(18, 14, 22, 0.52)', '#faf6f8', 'rgba(255,255,255,0.22)');
      return;
    }
  }

  const art = ART_PALETTES[Math.abs(post.palette) % ART_PALETTES.length];
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();

  // 1. Harmonized studio base gradient
  const grad = ctx.createLinearGradient(x, y, x + w * 0.85, y + h);
  grad.addColorStop(0, art.bgA);
  grad.addColorStop(1, art.bgB);
  ctx.fillStyle = grad;
  ctx.fillRect(x, y, w, h);

  // 2. Soft asymmetric atmospheric light blooms
  const r1 = Math.max(w, h) * 0.72;
  const g1 = ctx.createRadialGradient(x + w * 0.18, y + h * 0.2, 6, x + w * 0.18, y + h * 0.2, r1);
  g1.addColorStop(0, hexToRgba(art.swatches[0], art.dark ? 0.34 : 0.42));
  g1.addColorStop(1, hexToRgba(art.swatches[0], 0));
  ctx.fillStyle = g1;
  ctx.fillRect(x, y, w, h);

  const g2 = ctx.createRadialGradient(x + w * 0.86, y + h * 0.82, 6, x + w * 0.86, y + h * 0.82, r1 * 0.85);
  g2.addColorStop(0, hexToRgba(art.accent2, art.dark ? 0.28 : 0.32));
  g2.addColorStop(1, hexToRgba(art.accent2, 0));
  ctx.fillStyle = g2;
  ctx.fillRect(x, y, w, h);

  // 3. Bespoke editorial composition (full-bleed layered craft)
  ctx.save();
  ctx.translate(x, y);
  drawEditorialComposition(ctx, art, w, h);
  ctx.restore();

  // 4. Delicate fine-line editorial margin frame + tiny corner registration marks
  const m = Math.max(12, Math.round(w * 0.055));
  ctx.save();
  ctx.strokeStyle = hexToRgba(art.ink, art.dark ? 0.16 : 0.11);
  ctx.lineWidth = 0.75;
  ctx.strokeRect(x + m + 0.5, y + m + 0.5, w - m * 2 - 1, h - m * 2 - 1);
  // Hairline bottom divider above issue strip
  const footerY = y + h - m - 22;
  ctx.beginPath();
  ctx.moveTo(x + m, footerY + 0.5);
  ctx.lineTo(x + w - m, footerY + 0.5);
  ctx.stroke();
  ctx.restore();

  // 5. Fine matte paper/film grain overlay
  const grain = getGrainPattern(ctx);
  if (grain) {
    ctx.save();
    ctx.globalAlpha = art.dark ? 0.045 : 0.032;
    ctx.fillStyle = grain;
    ctx.fillRect(x, y, w, h);
    ctx.restore();
  }

  // 6. Quiet editorial header tag (top-left only, generous negative space)
  drawTagPill(
    ctx,
    post.tag,
    x + m + 10,
    y + m + 10,
    art.dark ? 'rgba(255,255,255,0.09)' : 'rgba(255,255,255,0.68)',
    art.ink,
    hexToRgba(art.ink, art.dark ? 0.22 : 0.14)
  );

  // 7. Quiet magazine issue line at bottom inside frame (auto-compact on narrow mobile cards)
  const textY = y + h - m - 10;
  ctx.save();
  ctx.font = `italic 500 ${Math.max(10, Math.min(12, w * 0.036))}px "Didot", "Bodoni MT", "New York", "Songti SC", Georgia, serif`;
  ctx.fillStyle = hexToRgba(art.ink, art.dark ? 0.72 : 0.68);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  const maxIssueW = Math.max(44, w - m * 2 - 58);
  const fullIssue = `No.${post.id.slice(-3)} — ${art.en}`;
  const issueLabel =
    ctx.measureText(fullIssue).width <= maxIssueW
      ? fullIssue
      : `No.${post.id.slice(-3)}`;
  ctx.fillText(issueLabel, x + m + 8, textY);

  // Three delicate colorway dots aligned right
  for (let i = 0; i < 3; i++) {
    const dx = x + w - m - 10 - (2 - i) * 11;
    ctx.beginPath();
    ctx.arc(dx, textY, 3.6, 0, Math.PI * 2);
    ctx.fillStyle = art.swatches[i];
    ctx.fill();
    ctx.strokeStyle = hexToRgba(art.ink, art.dark ? 0.35 : 0.22);
    ctx.lineWidth = 0.75;
    ctx.stroke();
  }
  ctx.restore();

  ctx.restore();
}

function drawTagPill(
  ctx: CanvasRenderingContext2D,
  label: string,
  x: number,
  y: number,
  bg: string,
  fg: string,
  border: string
): void {
  ctx.save();
  ctx.font = '500 10.5px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
  const tw = ctx.measureText(label).width;
  const pw = tw + 16;
  const ph = 22;
  ctx.fillStyle = bg;
  ctx.beginPath();
  ctx.roundRect(x, y, pw, ph, 11);
  ctx.fill();
  ctx.strokeStyle = border;
  ctx.lineWidth = 0.75;
  ctx.stroke();
  ctx.fillStyle = fg;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, x + pw * 0.5, y + ph * 0.5 + 0.4);
  ctx.restore();
}

function drawEditorialComposition(
  ctx: CanvasRenderingContext2D,
  art: (typeof ART_PALETTES)[number],
  w: number,
  h: number
): void {
  const cx = w * 0.5;
  const cy = h * 0.47;
  const u = Math.min(w, h) * 0.32;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  switch (art.motif) {
    case 'bow': {
      // Atelier Rose: multi-layered sweeping organza silk ribbon + pearl drops + hairline orbit
      ctx.save();
      ctx.strokeStyle = hexToRgba(art.accent2, 0.42);
      ctx.lineWidth = 0.85;
      ctx.beginPath();
      ctx.ellipse(cx, cy, u * 1.18, u * 0.88, -0.32, 0, Math.PI * 2);
      ctx.stroke();
      ctx.strokeStyle = hexToRgba(art.ink, 0.14);
      ctx.beginPath();
      ctx.ellipse(cx, cy, u * 0.92, u * 1.24, 0.24, 0, Math.PI * 2);
      ctx.stroke();

      // Sweeping diagonal organza wave
      const silkG = ctx.createLinearGradient(0, h * 0.25, w, h * 0.72);
      silkG.addColorStop(0, hexToRgba(art.accent, 0.08));
      silkG.addColorStop(0.5, hexToRgba(art.accent, 0.34));
      silkG.addColorStop(1, hexToRgba(art.accent2, 0.12));
      ctx.fillStyle = silkG;
      ctx.beginPath();
      ctx.moveTo(-w * 0.08, h * 0.62);
      ctx.bezierCurveTo(w * 0.24, h * 0.32, w * 0.68, h * 0.66, w * 1.08, h * 0.34);
      ctx.lineTo(w * 1.08, h * 0.49);
      ctx.bezierCurveTo(w * 0.66, h * 0.82, w * 0.26, h * 0.46, -w * 0.08, h * 0.76);
      ctx.closePath();
      ctx.fill();

      // Sculpted translucent couture double-loop silk bow (delicate folded organza, not cartoon ovals)
      ctx.translate(cx, cy - u * 0.04);
      for (const dir of [-1, 1]) {
        ctx.save();
        ctx.scale(dir, 1);
        const lg = ctx.createLinearGradient(0, -u * 0.6, u * 1.1, u * 0.5);
        lg.addColorStop(0, hexToRgba(art.accent, 0.72));
        lg.addColorStop(0.55, hexToRgba(art.swatches[0], 0.45));
        lg.addColorStop(1, hexToRgba(art.swatches[1], 0.75));
        ctx.fillStyle = lg;
        ctx.beginPath();
        ctx.moveTo(u * 0.06, -u * 0.06);
        ctx.bezierCurveTo(u * 0.45, -u * 0.78, u * 1.24, -u * 0.56, u * 1.06, u * 0.04);
        ctx.bezierCurveTo(u * 0.92, u * 0.46, u * 0.38, u * 0.32, u * 0.06, u * 0.08);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = hexToRgba(art.ink, 0.28);
        ctx.lineWidth = 0.9;
        ctx.stroke();

        // Inner pleated crease line
        ctx.strokeStyle = hexToRgba(art.swatches[1], 0.85);
        ctx.lineWidth = 1.1;
        ctx.beginPath();
        ctx.moveTo(u * 0.16, 0);
        ctx.quadraticCurveTo(u * 0.64, -u * 0.24, u * 0.88, -u * 0.05);
        ctx.stroke();

        // Flowing tapered silk tail
        const tg = ctx.createLinearGradient(0, 0, u * 0.65, u * 1.15);
        tg.addColorStop(0, hexToRgba(art.accent, 0.64));
        tg.addColorStop(1, hexToRgba(art.accent, 0.12));
        ctx.fillStyle = tg;
        ctx.beginPath();
        ctx.moveTo(u * 0.04, u * 0.08);
        ctx.bezierCurveTo(u * 0.24, u * 0.48, u * 0.52, u * 0.78, u * 0.72, u * 1.08);
        ctx.lineTo(u * 0.52, u * 1.06);
        ctx.bezierCurveTo(u * 0.34, u * 0.74, u * 0.14, u * 0.46, 0, u * 0.12);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }

      // Satin central knot + pearl pin
      drawPearl(ctx, 0, 0, u * 0.14, '#fff9fb', art.accent);
      drawPearl(ctx, -u * 0.78, -u * 0.56, u * 0.07, '#fff9fb', art.accent2);
      drawPearl(ctx, u * 0.86, u * 0.52, u * 0.06, '#fff9fb', art.accent2);
      drawNeedleSpark(ctx, u * 0.74, -u * 0.64, u * 0.16, hexToRgba(art.ink, 0.45));
      ctx.restore();
      break;
    }

    case 'lace': {
      // Velvet Gothic: pointed cathedral lace arch + filigree rose-window + faceted ruby lozenge
      ctx.save();
      ctx.translate(cx, cy + u * 0.04);

      // Outer pointed gothic arch hairlines
      for (const sc of [1.0, 0.88]) {
        ctx.strokeStyle = hexToRgba(art.accent2, sc === 1.0 ? 0.38 : 0.22);
        ctx.lineWidth = sc === 1.0 ? 0.95 : 0.7;
        ctx.beginPath();
        const aw = u * 1.02 * sc;
        const ah = u * 1.32 * sc;
        ctx.moveTo(-aw, ah * 0.72);
        ctx.lineTo(-aw, -ah * 0.18);
        ctx.quadraticCurveTo(-aw, -ah * 0.78, 0, -ah);
        ctx.quadraticCurveTo(aw, -ah * 0.78, aw, -ah * 0.18);
        ctx.lineTo(aw, ah * 0.72);
        ctx.stroke();
      }

      // Intricate 16-petal gothic lace rose-window
      ctx.strokeStyle = hexToRgba(art.ink, 0.26);
      ctx.lineWidth = 0.8;
      ctx.beginPath();
      ctx.arc(0, -u * 0.08, u * 0.74, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, -u * 0.08, u * 0.56, 0, Math.PI * 2);
      ctx.stroke();

      for (let i = 0; i < 16; i++) {
        const a = (i / 16) * Math.PI * 2;
        ctx.save();
        ctx.translate(0, -u * 0.08);
        ctx.rotate(a);
        ctx.strokeStyle = hexToRgba(art.accent2, i % 2 === 0 ? 0.45 : 0.22);
        ctx.lineWidth = 0.75;
        ctx.beginPath();
        ctx.moveTo(0, -u * 0.26);
        ctx.quadraticCurveTo(u * 0.11, -u * 0.5, 0, -u * 0.72);
        ctx.quadraticCurveTo(-u * 0.11, -u * 0.5, 0, -u * 0.26);
        ctx.stroke();
        // Tiny outer lace pearl dot
        ctx.fillStyle = hexToRgba(art.ink, 0.5);
        ctx.beginPath();
        ctx.arc(0, -u * 0.81, 1.4, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      // Faceted ruby-rose jewel lozenge at center
      const jx = 0;
      const jy = -u * 0.08;
      const jh = u * 0.34;
      const jw = u * 0.22;
      const jg = ctx.createLinearGradient(jx - jw, jy - jh, jx + jw, jy + jh);
      jg.addColorStop(0, art.accent);
      jg.addColorStop(0.5, '#9d2549');
      jg.addColorStop(1, '#4b0f26');
      ctx.fillStyle = jg;
      ctx.beginPath();
      ctx.moveTo(jx, jy - jh);
      ctx.lineTo(jx + jw, jy);
      ctx.lineTo(jx, jy + jh);
      ctx.lineTo(jx - jw, jy);
      ctx.closePath();
      ctx.fill();

      // Specular crystal facet
      ctx.fillStyle = hexToRgba('#fff4f8', 0.32);
      ctx.beginPath();
      ctx.moveTo(jx, jy - jh);
      ctx.lineTo(jx + jw * 0.55, jy - jh * 0.12);
      ctx.lineTo(jx, jy + jh * 0.08);
      ctx.lineTo(jx - jw * 0.55, jy - jh * 0.12);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = hexToRgba(art.accent2, 0.75);
      ctx.lineWidth = 0.9;
      ctx.beginPath();
      ctx.moveTo(jx, jy - jh);
      ctx.lineTo(jx + jw, jy);
      ctx.lineTo(jx, jy + jh);
      ctx.lineTo(jx - jw, jy);
      ctx.closePath();
      ctx.stroke();

      drawNeedleSpark(ctx, 0, -u * 1.15, u * 0.16, hexToRgba(art.accent2, 0.8));
      ctx.restore();
      break;
    }

    case 'pleat': {
      // Wisteria Drape: luminous haute-couture vertical silk organza pleats + diagonal beam + ribbon tie
      ctx.save();
      const topY = h * 0.16;
      const botY = h * 0.84;
      const cols = 10;
      const startX = w * 0.12;
      const spanW = w * 0.76;
      const colW = spanW / cols;

      for (let i = 0; i < cols; i++) {
        const px = startX + i * colW;
        const flare = (i - (cols - 1) * 0.5) * (w * 0.015);
        const fg = ctx.createLinearGradient(px, topY, px + colW, topY);
        fg.addColorStop(0, hexToRgba(art.accent, 0.06));
        fg.addColorStop(0.32, hexToRgba('#ffffff', 0.62));
        fg.addColorStop(0.68, hexToRgba(art.accent, 0.24));
        fg.addColorStop(1, hexToRgba(art.ink, 0.08));
        ctx.fillStyle = fg;
        ctx.beginPath();
        ctx.moveTo(px + flare * 0.15, topY);
        ctx.lineTo(px + colW + flare * 0.15, topY);
        ctx.quadraticCurveTo(px + colW + flare * 0.6, (topY + botY) * 0.52, px + colW + flare, botY);
        ctx.lineTo(px + flare, botY);
        ctx.quadraticCurveTo(px + flare * 0.6, (topY + botY) * 0.52, px + flare * 0.15, topY);
        ctx.closePath();
        ctx.fill();
      }

      // Soft diagonal studio sunlight shaft
      const beam = ctx.createLinearGradient(w * 0.1, 0, w * 0.9, h * 0.85);
      beam.addColorStop(0, 'rgba(255,255,255,0)');
      beam.addColorStop(0.45, 'rgba(255,255,255,0.34)');
      beam.addColorStop(0.55, 'rgba(255,255,255,0.34)');
      beam.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = beam;
      ctx.fillRect(0, 0, w, h);

      // Minimalist satin waist tie across upper third
      const tieY = h * 0.34;
      ctx.strokeStyle = hexToRgba(art.accent, 0.65);
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.moveTo(w * 0.14, tieY);
      ctx.quadraticCurveTo(cx, tieY + 10, w * 0.86, tieY);
      ctx.stroke();

      // Delicate trailing ribbon threads
      ctx.strokeStyle = hexToRgba(art.accent2, 0.75);
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(cx, tieY + 5);
      ctx.bezierCurveTo(cx - u * 0.25, tieY + u * 0.45, cx - u * 0.05, tieY + u * 0.85, cx - u * 0.22, tieY + u * 1.15);
      ctx.moveTo(cx, tieY + 5);
      ctx.bezierCurveTo(cx + u * 0.22, tieY + u * 0.42, cx + u * 0.38, tieY + u * 0.72, cx + u * 0.26, tieY + u * 1.02);
      ctx.stroke();
      drawPearl(ctx, cx, tieY + 5, 5.5, '#ffffff', art.accent);
      ctx.restore();
      break;
    }

    case 'blush': {
      // Porcelain Peach: watercolor pigment clouds + fine-line botanical camellia blossom
      ctx.save();
      const clouds: Array<[number, number, number, string, number]> = [
        [w * 0.38, h * 0.44, u * 1.25, art.accent, 0.28],
        [w * 0.62, h * 0.56, u * 1.12, art.accent2, 0.26],
        [w * 0.48, h * 0.36, u * 0.85, '#ffffff', 0.55],
      ];
      for (const [bx, by, br, col, al] of clouds) {
        const bg = ctx.createRadialGradient(bx, by, 4, bx, by, br);
        bg.addColorStop(0, hexToRgba(col, al));
        bg.addColorStop(0.6, hexToRgba(col, al * 0.35));
        bg.addColorStop(1, hexToRgba(col, 0));
        ctx.fillStyle = bg;
        ctx.beginPath();
        ctx.arc(bx, by, br, 0, Math.PI * 2);
        ctx.fill();
      }

      // Fine-line botanical camellia petals (asymmetric editorial placement)
      ctx.translate(cx + u * 0.1, cy + u * 0.02);
      const drawPetalLayer = (count: number, rad: number, rotOff: number, fillA: number, strokeA: number) => {
        for (let i = 0; i < count; i++) {
          ctx.save();
          ctx.rotate((i / count) * Math.PI * 2 + rotOff);
          ctx.fillStyle = hexToRgba('#ffffff', fillA);
          ctx.strokeStyle = hexToRgba(art.ink, strokeA);
          ctx.lineWidth = 0.85;
          ctx.beginPath();
          ctx.moveTo(0, 0);
          ctx.bezierCurveTo(-rad * 0.42, -rad * 0.35, -rad * 0.36, -rad * 0.96, 0, -rad);
          ctx.bezierCurveTo(rad * 0.36, -rad * 0.96, rad * 0.42, -rad * 0.35, 0, 0);
          ctx.fill();
          ctx.stroke();
          ctx.restore();
        }
      };
      drawPetalLayer(7, u * 0.96, 0.2, 0.22, 0.24);
      drawPetalLayer(5, u * 0.62, 0.65, 0.34, 0.36);

      // Delicate gold stamen halo
      for (let i = 0; i < 10; i++) {
        const a = (i / 10) * Math.PI * 2;
        const sr = u * 0.18;
        ctx.strokeStyle = hexToRgba(art.accent, 0.55);
        ctx.lineWidth = 0.7;
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(Math.cos(a) * sr, Math.sin(a) * sr);
        ctx.stroke();
        ctx.fillStyle = art.accent2;
        ctx.beginPath();
        ctx.arc(Math.cos(a) * sr, Math.sin(a) * sr, 1.8, 0, Math.PI * 2);
        ctx.fill();
      }
      drawPearl(ctx, 0, 0, 4.5, '#fffaf8', art.accent);
      drawNeedleSpark(ctx, -u * 0.96, -u * 0.58, u * 0.16, hexToRgba(art.ink, 0.38));
      ctx.restore();
      break;
    }

    case 'moon': {
      // Luna Editorial: astronomical astrolabe rings + clean luminous crescent + star-map constellation
      ctx.save();
      ctx.translate(cx, cy - u * 0.02);

      // Concentric astrolabe orbital hairlines with fine degree ticks
      ctx.strokeStyle = hexToRgba(art.accent, 0.24);
      ctx.lineWidth = 0.75;
      ctx.beginPath();
      ctx.arc(0, 0, u * 1.12, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.ellipse(0, 0, u * 1.24, u * 0.46, -0.45, 0, Math.PI * 2);
      ctx.stroke();

      for (let i = 0; i < 24; i++) {
        const a = (i / 24) * Math.PI * 2;
        const r0 = u * 1.07;
        const r1 = i % 3 === 0 ? u * 1.17 : u * 1.12;
        ctx.strokeStyle = hexToRgba(art.ink, i % 3 === 0 ? 0.34 : 0.16);
        ctx.beginPath();
        ctx.moveTo(Math.cos(a) * r0, Math.sin(a) * r0);
        ctx.lineTo(Math.cos(a) * r1, Math.sin(a) * r1);
        ctx.stroke();
      }

      // Soft lunar aura
      const aura = ctx.createRadialGradient(-u * 0.12, 0, u * 0.1, 0, 0, u * 0.98);
      aura.addColorStop(0, hexToRgba(art.accent, 0.36));
      aura.addColorStop(1, hexToRgba(art.accent, 0));
      ctx.fillStyle = aura;
      ctx.beginPath();
      ctx.arc(0, 0, u * 0.98, 0, Math.PI * 2);
      ctx.fill();

      // True crescent path via two smooth arcs (no cheap overlapping dark circle!)
      const mg = ctx.createLinearGradient(-u * 0.65, -u * 0.65, u * 0.35, u * 0.65);
      mg.addColorStop(0, '#ffffff');
      mg.addColorStop(0.55, art.accent);
      mg.addColorStop(1, art.accent2);
      ctx.fillStyle = mg;
      ctx.beginPath();
      ctx.arc(0, 0, u * 0.68, 0.45 * Math.PI, 1.55 * Math.PI, false);
      ctx.bezierCurveTo(-u * 0.32, -u * 0.38, -u * 0.32, u * 0.38, Math.cos(0.45 * Math.PI) * u * 0.68, Math.sin(0.45 * Math.PI) * u * 0.68);
      ctx.closePath();
      ctx.fill();

      // Fine constellation lines + pinpoints
      const pts: Array<[number, number]> = [
        [u * 0.35, -u * 0.42],
        [u * 0.72, -u * 0.18],
        [u * 0.46, u * 0.24],
        [u * 0.88, u * 0.48],
      ];
      ctx.strokeStyle = hexToRgba(art.ink, 0.24);
      ctx.lineWidth = 0.7;
      ctx.beginPath();
      pts.forEach(([px, py], idx) => (idx === 0 ? ctx.moveTo(px, py) : ctx.lineTo(px, py)));
      ctx.stroke();
      for (const [px, py] of pts) {
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(px, py, 2.2, 0, Math.PI * 2);
        ctx.fill();
      }
      drawNeedleSpark(ctx, u * 0.35, -u * 0.42, u * 0.22, '#ffffff');
      drawNeedleSpark(ctx, -u * 0.78, u * 0.56, u * 0.14, art.accent2);
      ctx.restore();
      break;
    }

    case 'cat': {
      // Celadon Pearl: frosted porcelain arches + draped couture pearl strand + fine botanical sprig
      ctx.save();
      // Frosted overlapping translucent porcelain arches
      for (const [ox, oy, aw, ah, al] of [
        [-u * 0.35, u * 0.12, u * 1.15, u * 1.55, 0.35],
        [u * 0.32, -u * 0.08, u * 1.1, u * 1.45, 0.48],
      ] as const) {
        ctx.fillStyle = hexToRgba('#ffffff', al);
        ctx.beginPath();
        ctx.roundRect(cx + ox - aw * 0.5, cy + oy - ah * 0.5, aw, ah, [aw * 0.5, aw * 0.5, 14, 14]);
        ctx.fill();
        ctx.strokeStyle = hexToRgba(art.accent, 0.22);
        ctx.lineWidth = 0.8;
        ctx.stroke();
      }

      // Sweeping pearl-chain swag curve
      ctx.strokeStyle = hexToRgba(art.ink, 0.28);
      ctx.lineWidth = 0.85;
      ctx.beginPath();
      ctx.moveTo(w * 0.14, h * 0.36);
      ctx.bezierCurveTo(w * 0.36, h * 0.62, w * 0.64, h * 0.62, w * 0.86, h * 0.34);
      ctx.stroke();

      ctx.strokeStyle = hexToRgba(art.accent2, 0.35);
      ctx.beginPath();
      ctx.moveTo(w * 0.18, h * 0.44);
      ctx.bezierCurveTo(w * 0.4, h * 0.7, w * 0.62, h * 0.68, w * 0.84, h * 0.42);
      ctx.stroke();

      // 9 luminous 3D-shaded pearls along the catenary
      for (let i = 0; i <= 8; i++) {
        const t = i / 8;
        const omt = 1 - t;
        const px = omt * omt * omt * (w * 0.14) + 3 * omt * omt * t * (w * 0.36) + 3 * omt * t * t * (w * 0.64) + t * t * t * (w * 0.86);
        const py = omt * omt * omt * (h * 0.36) + 3 * omt * omt * t * (h * 0.62) + 3 * omt * t * t * (h * 0.62) + t * t * t * (h * 0.34);
        const pr = 4.2 + Math.sin(t * Math.PI) * 3.8;
        drawPearl(ctx, px, py, pr, '#ffffff', art.accent);
      }

      // Delicate fine-line botanical leaf sprig above center
      ctx.save();
      ctx.translate(cx, h * 0.34);
      ctx.strokeStyle = hexToRgba(art.accent, 0.55);
      ctx.lineWidth = 0.9;
      ctx.beginPath();
      ctx.moveTo(-u * 0.42, u * 0.14);
      ctx.quadraticCurveTo(0, -u * 0.18, u * 0.44, u * 0.08);
      ctx.stroke();
      for (const [lx, ly, rot] of [[-u * 0.2, -u * 0.02, -0.5], [0, -u * 0.08, 0.15], [u * 0.22, -u * 0.03, 0.65]] as const) {
        ctx.save();
        ctx.translate(lx, ly);
        ctx.rotate(rot);
        ctx.fillStyle = hexToRgba(art.accent, 0.22);
        ctx.beginPath();
        ctx.ellipse(0, -u * 0.14, u * 0.07, u * 0.18, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      }
      ctx.restore();
      drawNeedleSpark(ctx, cx, h * 0.66, u * 0.16, hexToRgba(art.accent, 0.72));
      ctx.restore();
      break;
    }

    case 'ribbon': {
      // Crème Ruban: Parisian sunlit diagonal window blinds + calligraphic silk ribbon S-loop
      ctx.save();
      // Soft afternoon window-blind shafts
      ctx.fillStyle = 'rgba(255,255,255,0.28)';
      ctx.save();
      ctx.rotate(-0.32);
      for (let i = -2; i < 6; i++) {
        ctx.fillRect(-w * 0.4, i * (h * 0.18), w * 1.8, h * 0.065);
      }
      ctx.restore();

      // Calligraphic double satin ribbon S-curve
      const rg = ctx.createLinearGradient(w * 0.15, h * 0.2, w * 0.85, h * 0.78);
      rg.addColorStop(0, hexToRgba(art.accent, 0.82));
      rg.addColorStop(0.5, hexToRgba(art.accent2, 0.75));
      rg.addColorStop(1, hexToRgba(art.accent, 0.35));

      ctx.strokeStyle = rg;
      ctx.lineWidth = Math.max(12, u * 0.18);
      ctx.beginPath();
      ctx.moveTo(w * 0.22, h * 0.76);
      ctx.bezierCurveTo(w * 0.04, h * 0.48, w * 0.68, h * 0.56, w * 0.58, h * 0.32);
      ctx.bezierCurveTo(w * 0.5, h * 0.14, w * 0.82, h * 0.2, w * 0.78, h * 0.46);
      ctx.stroke();

      // Delicate champagne hairline edge tracing the ribbon
      ctx.strokeStyle = hexToRgba('#ffffff', 0.72);
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.moveTo(w * 0.22, h * 0.76);
      ctx.bezierCurveTo(w * 0.04, h * 0.48, w * 0.68, h * 0.56, w * 0.58, h * 0.32);
      ctx.bezierCurveTo(w * 0.5, h * 0.14, w * 0.82, h * 0.2, w * 0.78, h * 0.46);
      ctx.stroke();

      drawPearl(ctx, w * 0.58, h * 0.32, 6, '#fffaf6', art.accent);
      drawNeedleSpark(ctx, w * 0.32, h * 0.28, u * 0.18, hexToRgba(art.ink, 0.36));
      ctx.restore();
      break;
    }

    default: {
      // Iris Prism: refracted translucent crystal planes + metallic wireframes + optical light flare
      ctx.save();
      ctx.translate(cx, cy - u * 0.02);

      const facets: Array<[number, number, number, number, number, string]> = [
        [-u * 0.18, -u * 0.12, u * 0.92, u * 0.58, -0.35, art.accent],
        [u * 0.16, u * 0.08, u * 0.86, u * 0.52, 0.42, art.accent2],
        [0, 0, u * 0.74, u * 0.98, 0.08, '#ffffff'],
      ];
      for (const [fx, fy, fw, fh, rot, col] of facets) {
        ctx.save();
        ctx.translate(fx, fy);
        ctx.rotate(rot);
        const pg = ctx.createLinearGradient(-fw, -fh, fw, fh);
        pg.addColorStop(0, hexToRgba(col, 0.42));
        pg.addColorStop(1, hexToRgba(col, 0.06));
        ctx.fillStyle = pg;
        ctx.beginPath();
        ctx.moveTo(0, -fh);
        ctx.lineTo(fw * 0.72, 0);
        ctx.lineTo(0, fh);
        ctx.lineTo(-fw * 0.72, 0);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = hexToRgba('#ffffff', 0.65);
        ctx.lineWidth = 0.85;
        ctx.stroke();
        ctx.restore();
      }

      // Fine optical refraction lines
      ctx.strokeStyle = hexToRgba(art.ink, 0.18);
      ctx.lineWidth = 0.7;
      ctx.beginPath();
      ctx.moveTo(-u * 1.25, u * 0.42);
      ctx.lineTo(u * 1.25, -u * 0.42);
      ctx.moveTo(0, -u * 1.18);
      ctx.lineTo(0, u * 1.18);
      ctx.stroke();

      drawNeedleSpark(ctx, 0, 0, u * 0.34, '#ffffff');
      drawNeedleSpark(ctx, -u * 0.74, -u * 0.62, u * 0.14, hexToRgba(art.accent, 0.7));
      drawNeedleSpark(ctx, u * 0.72, u * 0.56, u * 0.12, hexToRgba(art.accent2, 0.7));
      ctx.restore();
      break;
    }
  }
}

function drawPearl(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
  light: string,
  tint: string
): void {
  ctx.save();
  // Soft grounded shadow
  ctx.fillStyle = 'rgba(28, 16, 26, 0.14)';
  ctx.beginPath();
  ctx.arc(x + r * 0.16, y + r * 0.24, r, 0, Math.PI * 2);
  ctx.fill();
  // Pearl body
  const pg = ctx.createRadialGradient(x - r * 0.32, y - r * 0.34, r * 0.08, x, y, r);
  pg.addColorStop(0, '#ffffff');
  pg.addColorStop(0.55, light);
  pg.addColorStop(1, hexToRgba(tint, 0.52));
  ctx.fillStyle = pg;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawNeedleSpark(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
  color: string
): void {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = 0.9;
  ctx.beginPath();
  ctx.moveTo(x, y - r);
  ctx.lineTo(x, y + r);
  ctx.moveTo(x - r * 0.78, y);
  ctx.lineTo(x + r * 0.78, y);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(x, y, Math.max(1.2, r * 0.12), 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

export function wrapTextLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines: number
): string[] {
  if (!text) return [''];
  const lines: string[] = [];
  const paragraphs = text.split('\n');
  for (let pi = 0; pi < paragraphs.length; pi++) {
    const para = paragraphs[pi];
    // Keep ASCII words/handles intact while wrapping CJK characters cleanly
    const tokens = para.match(/[A-Za-z0-9@#_.-]+|\s+|./gu) ?? [''];
    let cur = '';
    for (let ti = 0; ti < tokens.length; ti++) {
      const tok = tokens[ti];
      const test = cur + tok;
      if (ctx.measureText(test).width > maxWidth && cur.length > 0) {
        const trimmed = cur.trimEnd();
        lines.push(trimmed);
        if (lines.length >= maxLines) {
          lines[maxLines - 1] = truncateWithEllipsis(ctx, lines[maxLines - 1], maxWidth);
          return lines;
        }
        cur = tok.trimStart();
        while (ctx.measureText(cur).width > maxWidth && cur.length > 1) {
          let cut = cur.length - 1;
          while (cut > 1 && ctx.measureText(cur.slice(0, cut)).width > maxWidth) cut--;
          lines.push(cur.slice(0, cut));
          if (lines.length >= maxLines) {
            lines[maxLines - 1] = truncateWithEllipsis(ctx, lines[maxLines - 1], maxWidth);
            return lines;
          }
          cur = cur.slice(cut);
        }
      } else {
        cur = test;
      }
    }
    lines.push(cur.trimEnd());
    if (lines.length >= maxLines) {
      if (pi < paragraphs.length - 1) {
        lines[maxLines - 1] = truncateWithEllipsis(ctx, lines[maxLines - 1], maxWidth);
      }
      return lines.slice(0, maxLines);
    }
  }
  return lines;
}

function truncateWithEllipsis(ctx: CanvasRenderingContext2D, line: string, maxWidth: number): string {
  let s = line.trimEnd();
  while (s.length > 1 && ctx.measureText(s + '…').width > maxWidth) {
    s = s.slice(0, -1);
  }
  return s + '…';
}
