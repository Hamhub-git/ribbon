import type { Post, UserProfile } from '../store/fsm';
import { drawPostArtwork, wrapTextLines } from './artwork';

export type ShareFormat = 'landscape' | 'portrait';

/** Deterministic finder-pattern visual invite matrix encoded from URL text. */
function drawInviteMatrix(ctx: CanvasRenderingContext2D, seedText: string, x: number, y: number, size: number, fg: string, bg: string): void {
  const n = 15;
  const cell = size / n;
  ctx.fillStyle = bg;
  ctx.beginPath();
  ctx.roundRect(x - 10, y - 10, size + 20, size + 20, 14);
  ctx.fill();

  let h = 2166136261 >>> 0;
  for (let i = 0; i < seedText.length; i++) {
    h ^= seedText.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }

  const isFinder = (r: number, c: number) =>
    (r < 5 && c < 5) || (r < 5 && c >= n - 5) || (r >= n - 5 && c < 5);

  ctx.fillStyle = fg;
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      let on = false;
      if (isFinder(r, c)) {
        const lr = r >= n - 5 ? r - (n - 5) : r;
        const lc = c >= n - 5 ? c - (n - 5) : c;
        on = lr === 0 || lr === 4 || lc === 0 || lc === 4 || (lr === 2 && lc === 2);
      } else {
        h ^= h << 13;
        h ^= h >>> 17;
        h ^= h << 5;
        on = (h & 3) !== 0 && (h & 1) === 1;
      }
      if (on) {
        ctx.beginPath();
        ctx.roundRect(x + c * cell + 0.6, y + r * cell + 0.6, cell - 1.2, cell - 1.2, cell * 0.25);
        ctx.fill();
      }
    }
  }
}

function drawBrandMark(ctx: CanvasRenderingContext2D, x: number, y: number, s: number): void {
  const g = ctx.createLinearGradient(x, y, x + s, y + s);
  g.addColorStop(0, '#ff6aa8');
  g.addColorStop(1, '#9333ea');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.roundRect(x, y, s, s, s * 0.28);
  ctx.fill();

  ctx.save();
  ctx.translate(x + s * 0.5, y + s * 0.48);
  ctx.strokeStyle = '#fff';
  ctx.fillStyle = '#fff';
  ctx.lineWidth = s * 0.08;
  ctx.lineCap = 'round';
  const u = s * 0.24;
  ctx.beginPath();
  ctx.moveTo(-u * 0.2, -u * 0.1);
  ctx.bezierCurveTo(-u * 0.85, -u * 0.9, -u * 1.35, -u * 0.2, -u * 1.0, u * 0.42);
  ctx.bezierCurveTo(-u * 0.72, u * 0.82, -u * 0.3, u * 0.35, -u * 0.2, u * 0.1);
  ctx.moveTo(u * 0.2, -u * 0.1);
  ctx.bezierCurveTo(u * 0.85, -u * 0.9, u * 1.35, -u * 0.2, u * 1.0, u * 0.42);
  ctx.bezierCurveTo(u * 0.72, u * 0.82, u * 0.3, u * 0.35, u * 0.2, u * 0.1);
  ctx.moveTo(-u * 0.22, u * 0.22);
  ctx.lineTo(-u * 0.75, u * 1.18);
  ctx.moveTo(u * 0.22, u * 0.22);
  ctx.lineTo(u * 0.75, u * 1.18);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(0, 0, u * 0.26, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

export function renderPostShareCard(
  canvas: HTMLCanvasElement,
  post: Post,
  inviteUrl: string,
  format: ShareFormat
): void {
  const W = format === 'landscape' ? 1200 : 900;
  const H = format === 'landscape' ? 630 : 1125;
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d')!;

  const bg = ctx.createLinearGradient(0, 0, W, H);
  bg.addColorStop(0, '#161020');
  bg.addColorStop(0.55, '#2b163b');
  bg.addColorStop(1, '#130f1c');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  const glow = ctx.createRadialGradient(W * 0.22, H * 0.2, 20, W * 0.22, H * 0.2, W * 0.55);
  glow.addColorStop(0, 'rgba(244, 91, 152, 0.34)');
  glow.addColorStop(1, 'rgba(244, 91, 152, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, W, H);

  ctx.fillStyle = 'rgba(255,255,255,0.05)';
  ctx.strokeStyle = 'rgba(255,255,255,0.14)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.roundRect(42, 42, W - 84, H - 84, 34);
  ctx.fill();
  ctx.stroke();

  if (format === 'landscape') {
    const aw = 430;
    const ah = 478;
    const ax = 76;
    const ay = 76;
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(ax, ay, aw, ah, 26);
    ctx.clip();
    drawPostArtwork(ctx, post, ax, ay, aw, ah);
    ctx.restore();

    const tx = 550;
    drawBrandMark(ctx, tx, 88, 54);
    ctx.fillStyle = '#fff';
    ctx.font = '800 32px -apple-system, BlinkMacSystemFont, sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText('Ribbon', tx + 70, 115);
    ctx.fillStyle = '#f9a8d4';
    ctx.font = '600 18px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
    ctx.fillText('丝带社区', tx + 190, 116);

    ctx.fillStyle = '#fff';
    ctx.font = '700 38px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
    ctx.textBaseline = 'top';
    const tLines = wrapTextLines(ctx, post.title, 560, 3);
    tLines.forEach((l, i) => ctx.fillText(l, tx, 178 + i * 50));

    ctx.fillStyle = '#d4c6e0';
    ctx.font = '400 20px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
    const cLines = wrapTextLines(ctx, post.caption, 420, 3);
    cLines.forEach((l, i) => ctx.fillText(l, tx, 346 + i * 30));

    ctx.fillStyle = '#f9a8d4';
    ctx.font = '600 22px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
    ctx.fillText(`${post.author}  ${post.handle}`, tx, 470);

    ctx.fillStyle = '#6ee7b7';
    ctx.font = '600 16px ui-monospace, monospace';
    ctx.fillText('MTProto 2.0 · 1v1 默认 E2EE · Rust/Wasm', tx, 514);

    drawInviteMatrix(ctx, inviteUrl, 982, 412, 112, '#1b1126', '#ffffff');
  } else {
    const aw = W - 152;
    const ah = 620;
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(76, 76, aw, ah, 28);
    ctx.clip();
    drawPostArtwork(ctx, post, 76, 76, aw, ah);
    ctx.restore();

    ctx.fillStyle = '#fff';
    ctx.font = '700 40px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    const tLines = wrapTextLines(ctx, post.title, aw, 2);
    tLines.forEach((l, i) => ctx.fillText(l, 76, 736 + i * 54));

    ctx.fillStyle = '#f9a8d4';
    ctx.font = '600 24px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
    ctx.fillText(`${post.author} · ${post.handle}`, 76, 864);

    drawBrandMark(ctx, 76, 956, 68);
    ctx.fillStyle = '#fff';
    ctx.font = '800 34px -apple-system, BlinkMacSystemFont, sans-serif';
    ctx.fillText('Ribbon 丝带社区', 164, 960);
    ctx.fillStyle = '#6ee7b7';
    ctx.font = '600 18px ui-monospace, monospace';
    ctx.fillText('MTProto 2.0 · 1v1 E2EE', 164, 1004);

    drawInviteMatrix(ctx, inviteUrl, 704, 922, 110, '#1b1126', '#ffffff');
  }
}

export function renderProfileShareCard(
  canvas: HTMLCanvasElement,
  profile: UserProfile,
  inviteUrl: string
): void {
  const fake: Post = {
    id: '001',
    author: profile.displayName,
    handle: profile.handle,
    avatarColor: profile.avatarColor ?? '',
    title: `来 Ribbon 找 ${profile.displayName} 玩吧`,
    caption: `${profile.bio}  邀请码：${profile.inviteCode}`,
    tag: '邀请名片',
    palette: 0,
    aspect: 1.1,
    likes: 0,
    liked: false,
    date: Math.floor(Date.now() / 1000),
    peerId: 2001,
  };
  renderPostShareCard(canvas, fake, inviteUrl, 'landscape');
  if (profile.avatarDataUrl) {
    const img = new Image();
    img.onload = () => {
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      const cx = 148;
      const cy = 148;
      const r = 46;
      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy, r + 4, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255,255,255,0.92)';
      ctx.fill();
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.clip();
      ctx.drawImage(img, cx - r, cy - r, r * 2, r * 2);
      ctx.restore();
    };
    img.src = profile.avatarDataUrl;
  }
}

export function downloadCanvasPng(canvas: HTMLCanvasElement, filename: string): void {
  const link = document.createElement('a');
  link.download = filename;
  link.href = canvas.toDataURL('image/png');
  link.click();
}

export function buildShareUrl(params: { post?: string; invite?: string }): string {
  const u = new URL(window.location.href.split('#')[0]);
  u.search = '';
  if (params.post) u.searchParams.set('post', params.post);
  if (params.invite) u.searchParams.set('invite', params.invite);
  return u.toString();
}

export function shareToX(text: string, url: string): void {
  const intent = `https://x.com/intent/tweet?text=${encodeURIComponent(text)}&url=${encodeURIComponent(url)}`;
  window.open(intent, '_blank', 'noopener,noreferrer');
}

export function shareToTelegram(text: string, url: string): void {
  const link = `https://t.me/share/url?url=${encodeURIComponent(url)}&text=${encodeURIComponent(text)}`;
  window.open(link, '_blank', 'noopener,noreferrer');
}
