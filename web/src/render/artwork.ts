import { ART_PALETTES } from '../theme';
import type { Post } from '../store/fsm';

const imageCache = new Map<string, HTMLImageElement>();

export function getCachedImage(dataUrl: string, onLoad: () => void): HTMLImageElement | null {
  const existing = imageCache.get(dataUrl);
  if (existing) return existing.complete ? existing : null;
  const img = new Image();
  img.onload = () => onLoad();
  img.src = dataUrl;
  imageCache.set(dataUrl, img);
  return null;
}

/**
 * Draws either a user's uploaded photo (object-fit: cover) or a crisp Tokyo-editorial
 * procedural fashion/makeup/cosplay illustration card with color swatch strip.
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
      // Soft tag badge
      drawTagPill(ctx, post.tag, x + 10, y + 10, 'rgba(18,14,24,0.58)', '#fff');
      return;
    }
  }

  const art = ART_PALETTES[Math.abs(post.palette) % ART_PALETTES.length];
  const grad = ctx.createLinearGradient(x, y, x + w, y + h);
  grad.addColorStop(0, art.bgA);
  grad.addColorStop(1, art.bgB);
  ctx.fillStyle = grad;
  ctx.fillRect(x, y, w, h);

  // Soft layered ambient circles
  const r1 = Math.min(w, h) * 0.62;
  const g1 = ctx.createRadialGradient(x + w * 0.24, y + h * 0.28, r1 * 0.05, x + w * 0.24, y + h * 0.28, r1);
  g1.addColorStop(0, art.swatches[0] + '88');
  g1.addColorStop(1, art.swatches[0] + '00');
  ctx.fillStyle = g1;
  ctx.fillRect(x, y, w, h);

  const g2 = ctx.createRadialGradient(x + w * 0.78, y + h * 0.76, r1 * 0.05, x + w * 0.78, y + h * 0.76, r1 * 0.9);
  g2.addColorStop(0, art.swatches[2] + '88');
  g2.addColorStop(1, art.swatches[2] + '00');
  ctx.fillStyle = g2;
  ctx.fillRect(x, y, w, h);

  // Subtle editorial arch frame inside poster
  const pad = Math.max(12, w * 0.08);
  const fw = w - pad * 2;
  const fh = h - pad * 2;
  ctx.save();
  ctx.strokeStyle = art.ink;
  ctx.globalAlpha = 0.14;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.roundRect(x + pad, y + pad, fw, fh, [fw * 0.42, fw * 0.42, 12, 12]);
  ctx.stroke();
  ctx.restore();

  // Central motif illustration
  const cx = x + w * 0.5;
  const cy = y + h * 0.49;
  const unit = Math.min(w, h) * 0.26;
  ctx.save();
  ctx.translate(cx, cy);
  drawMotif(ctx, art.motif, unit, art.accent, art.ink, art.swatches);
  ctx.restore();

  // Top-left tag pill
  const isDarkArt = post.palette === 1 || post.palette === 4;
  drawTagPill(
    ctx,
    post.tag,
    x + 12,
    y + 12,
    isDarkArt ? 'rgba(255,255,255,0.16)' : 'rgba(255,255,255,0.78)',
    art.ink
  );

  // Top-right editorial issue stamp
  ctx.save();
  ctx.font = `600 ${Math.max(9.5, w * 0.04)}px ui-monospace, SFMono-Regular, monospace`;
  ctx.fillStyle = art.ink;
  ctx.globalAlpha = 0.48;
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  ctx.fillText(`NO.${post.id.slice(-3)}`, x + w - 14, y + 23);
  ctx.restore();

  // Bottom palette swatches & style name
  const swY = y + h - 18;
  for (let i = 0; i < 3; i++) {
    ctx.beginPath();
    ctx.arc(x + 18 + i * 14, swY, 5.2, 0, Math.PI * 2);
    ctx.fillStyle = art.swatches[i];
    ctx.fill();
    ctx.strokeStyle = isDarkArt ? 'rgba(255,255,255,0.5)' : 'rgba(255,255,255,0.92)';
    ctx.lineWidth = 1.4;
    ctx.stroke();
  }
  ctx.save();
  ctx.font = `600 ${Math.max(10, w * 0.042)}px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif`;
  ctx.fillStyle = art.ink;
  ctx.globalAlpha = 0.56;
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  ctx.fillText(art.name, x + w - 14, swY);
  ctx.restore();
}

function drawTagPill(
  ctx: CanvasRenderingContext2D,
  label: string,
  x: number,
  y: number,
  bg: string,
  fg: string
): void {
  ctx.save();
  ctx.font = '600 10.5px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
  const tw = ctx.measureText(label).width;
  const pw = tw + 14;
  const ph = 22;
  ctx.fillStyle = bg;
  ctx.beginPath();
  ctx.roundRect(x, y, pw, ph, 11);
  ctx.fill();
  ctx.fillStyle = fg;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, x + pw * 0.5, y + ph * 0.5 + 0.5);
  ctx.restore();
}

function drawMotif(
  ctx: CanvasRenderingContext2D,
  motif: (typeof ART_PALETTES)[number]['motif'],
  u: number,
  accent: string,
  ink: string,
  swatches: [string, string, string]
): void {
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  if (motif === 'bow' || motif === 'ribbon') {
    // Soft translucent halo
    ctx.fillStyle = accent;
    ctx.globalAlpha = 0.16;
    ctx.beginPath();
    ctx.arc(0, 0, u * 1.15, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1;

    // Silk bow loops
    ctx.fillStyle = accent;
    for (const dir of [-1, 1]) {
      ctx.save();
      ctx.scale(dir, 1);
      ctx.beginPath();
      ctx.moveTo(u * 0.1, -u * 0.08);
      ctx.bezierCurveTo(u * 0.65, -u * 0.85, u * 1.35, -u * 0.45, u * 1.12, u * 0.22);
      ctx.bezierCurveTo(u * 0.96, u * 0.68, u * 0.42, u * 0.46, u * 0.1, u * 0.1);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }
    // Tails
    ctx.strokeStyle = accent;
    ctx.lineWidth = u * 0.24;
    ctx.beginPath();
    ctx.moveTo(-u * 0.12, u * 0.14);
    ctx.quadraticCurveTo(-u * 0.44, u * 0.72, -u * 0.68, u * 1.15);
    ctx.moveTo(u * 0.12, u * 0.14);
    ctx.quadraticCurveTo(u * 0.44, u * 0.72, u * 0.68, u * 1.15);
    ctx.stroke();

    // Inner sheen + knot
    ctx.fillStyle = swatches[1];
    ctx.globalAlpha = 0.35;
    ctx.beginPath();
    ctx.ellipse(-u * 0.62, -u * 0.08, u * 0.24, u * 0.12, -0.35, 0, Math.PI * 2);
    ctx.ellipse(u * 0.62, -u * 0.08, u * 0.24, u * 0.12, 0.35, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1;
    ctx.fillStyle = ink;
    ctx.beginPath();
    ctx.arc(0, 0, u * 0.22, 0, Math.PI * 2);
    ctx.fill();
  } else if (motif === 'pleat') {
    // Minimalist pleated skirt silhouette + ribbon waist
    ctx.fillStyle = accent;
    ctx.globalAlpha = 0.85;
    ctx.beginPath();
    ctx.moveTo(-u * 0.56, -u * 0.52);
    ctx.lineTo(u * 0.56, -u * 0.52);
    ctx.lineTo(u * 1.08, u * 0.82);
    ctx.lineTo(-u * 1.08, u * 0.82);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = swatches[1];
    ctx.lineWidth = Math.max(2, u * 0.06);
    for (let i = -3; i <= 3; i++) {
      ctx.beginPath();
      ctx.moveTo(i * u * 0.16, -u * 0.36);
      ctx.lineTo(i * u * 0.3, u * 0.82);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
    ctx.fillStyle = ink;
    ctx.beginPath();
    ctx.roundRect(-u * 0.6, -u * 0.66, u * 1.2, u * 0.24, u * 0.1);
    ctx.fill();
    ctx.fillStyle = swatches[2];
    ctx.beginPath();
    ctx.arc(0, -u * 0.54, u * 0.11, 0, Math.PI * 2);
    ctx.fill();
  } else if (motif === 'lace') {
    // Scalloped gothic collar diamond + heart jewel
    ctx.strokeStyle = swatches[2];
    ctx.lineWidth = u * 0.08;
    ctx.beginPath();
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      const r = i % 2 === 0 ? u * 1.12 : u * 0.86;
      const px = Math.cos(a) * r;
      const py = Math.sin(a) * r;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.stroke();
    ctx.fillStyle = swatches[0];
    ctx.beginPath();
    ctx.arc(0, 0, u * 0.62, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = accent;
    const s = u * 0.05;
    ctx.scale(s, s);
    ctx.beginPath();
    ctx.moveTo(0, 7);
    ctx.bezierCurveTo(-12, -1, -12, -13, -4, -13);
    ctx.bezierCurveTo(0, -13, 0, -9, 0, -9);
    ctx.bezierCurveTo(0, -9, 0, -13, 4, -13);
    ctx.bezierCurveTo(12, -13, 12, -1, 0, 7);
    ctx.fill();
  } else if (motif === 'blush') {
    // Compact mirror & blush circles
    ctx.fillStyle = swatches[1];
    ctx.beginPath();
    ctx.arc(0, -u * 0.06, u * 0.92, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = accent;
    ctx.lineWidth = u * 0.07;
    ctx.stroke();
    ctx.fillStyle = accent;
    ctx.globalAlpha = 0.78;
    ctx.beginPath();
    ctx.arc(0, -u * 0.06, u * 0.62, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 0.5;
    ctx.fillStyle = swatches[1];
    ctx.beginPath();
    ctx.arc(-u * 0.2, -u * 0.26, u * 0.18, 0, Math.PI * 2);
    ctx.fill();
  } else if (motif === 'moon') {
    ctx.fillStyle = swatches[1];
    ctx.beginPath();
    ctx.arc(0, 0, u * 0.88, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#201844';
    ctx.beginPath();
    ctx.arc(u * 0.36, -u * 0.2, u * 0.76, 0, Math.PI * 2);
    ctx.fill();
    drawSpark(ctx, u * 0.58, -u * 0.32, u * 0.26, swatches[2]);
    drawSpark(ctx, u * 0.12, u * 0.16, u * 0.14, '#fff');
    drawSpark(ctx, -u * 0.86, -u * 0.58, u * 0.16, swatches[2]);
  } else if (motif === 'cat') {
    // Minimalist cat-ear headband
    ctx.strokeStyle = ink;
    ctx.lineWidth = u * 0.12;
    ctx.beginPath();
    ctx.arc(0, u * 0.25, u * 0.88, Math.PI * 1.12, Math.PI * 1.88);
    ctx.stroke();
    for (const dir of [-1, 1]) {
      ctx.save();
      ctx.scale(dir, 1);
      ctx.fillStyle = accent;
      ctx.beginPath();
      ctx.moveTo(u * 0.28, -u * 0.52);
      ctx.lineTo(u * 0.68, -u * 1.16);
      ctx.lineTo(u * 0.86, -u * 0.36);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = swatches[1];
      ctx.beginPath();
      ctx.moveTo(u * 0.42, -u * 0.54);
      ctx.lineTo(u * 0.65, -u * 0.92);
      ctx.lineTo(u * 0.74, -u * 0.44);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }
    drawSpark(ctx, 0, u * 0.18, u * 0.26, accent);
  } else {
    drawSpark(ctx, 0, 0, u * 1.05, accent);
    drawSpark(ctx, -u * 0.78, -u * 0.62, u * 0.28, swatches[2]);
    drawSpark(ctx, u * 0.76, u * 0.58, u * 0.24, ink);
  }
}

function drawSpark(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, color: string): void {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(x, y - r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.quadraticCurveTo(x, y, x, y + r);
  ctx.quadraticCurveTo(x, y, x - r, y);
  ctx.quadraticCurveTo(x, y, x, y - r);
  ctx.fill();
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
        // If a single long ASCII token still overflows an empty line, split it by char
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
