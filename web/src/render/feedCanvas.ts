import type { Post } from '../store/fsm';
import type { Palette } from '../theme';
import type { PhysicsBridge } from '../wasm/physics';
import { drawPostArtwork, wrapTextLines } from './artwork';
import { drawParticles } from './wallpaper';

const META_H = 82;
const FONT_TITLE = '600 13.5px -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif';
const FONT_SUB = '500 11.5px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
const MAX_ART_CACHE = 48;
const MAX_TEXT_CACHE = 128;

interface CachedText {
  titleLines: string[];
  authorLabel: string;
  likeText: string;
  likeW: number;
}

export interface FeedCallbacks {
  onOpenPost(post: Post): void;
  onToggleLike(post: Post, x: number, y: number): void;
  onSharePost(post: Post): void;
  onWake(): void;
}

/** High-DPI Canvas 2D masonry discovery feed driven by Rust/Wasm layout & RK4 springs. */
export class FeedCanvas {
  readonly canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private posts: Post[] = [];
  private bridge: PhysicsBridge | null = null;
  private width = 960;
  private height = 640;
  private dpr = 1;
  private cb: FeedCallbacks;
  private lastPalette: Palette | null = null;
  private artCache = new Map<string, HTMLCanvasElement>();
  private textCache = new Map<string, CachedText>();

  private dragging = false;
  private moved = false;
  private downY = 0;
  private downX = 0;
  private lastY = 0;
  private lastT = 0;
  private lastTapIdx = -1;
  private lastTapAt = 0;

  constructor(canvas: HTMLCanvasElement, cb: FeedCallbacks) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false })!;
    this.cb = cb;
    this.bindEvents();
  }

  attach(bridge: PhysicsBridge): void {
    this.bridge = bridge;
    this.setPosts(this.posts, true);
    this.resize(this.width, this.height);
  }

  setPosts(posts: Post[], animate: boolean): void {
    this.posts = posts;
    if (!this.bridge) return;
    this.bridge.e.masonry_clear();
    for (const p of posts) {
      this.bridge.e.masonry_push(p.aspect, META_H, animate ? 1 : 0);
    }
    this.bridge.e.masonry_layout(this.width, this.height, 18);
    this.cb.onWake();
  }

  scrollTop(): void {
    this.bridge?.e.masonry_scroll_to(0, 0);
    this.cb.onWake();
  }

  resize(w: number, h: number, palette?: Palette): void {
    const nw = Math.max(240, w);
    const nh = Math.max(160, h);
    const ndpr = Math.min(window.devicePixelRatio || 1, 2);
    if (palette) this.lastPalette = palette;
    const changed = nw !== this.width || nh !== this.height || ndpr !== this.dpr;
    if (ndpr !== this.dpr) {
      this.artCache.clear();
      this.textCache.clear();
    }
    this.width = nw;
    this.height = nh;
    this.dpr = ndpr;
    if (changed || this.canvas.width !== Math.round(nw * ndpr) || this.canvas.height !== Math.round(nh * ndpr)) {
      this.canvas.width = Math.round(this.width * this.dpr);
      this.canvas.height = Math.round(this.height * this.dpr);
      this.bridge?.e.masonry_layout(this.width, this.height, 18);
      if (this.lastPalette) this.render(this.lastPalette);
    }
    this.cb.onWake();
  }

  private localPos(e: PointerEvent | WheelEvent): { x: number; y: number } {
    const r = this.canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  private bindEvents(): void {
    this.canvas.addEventListener(
      'wheel',
      (e) => {
        if (!this.bridge) return;
        e.preventDefault();
        this.bridge.e.masonry_wheel(e.deltaY);
        this.cb.onWake();
      },
      { passive: false }
    );

    this.canvas.addEventListener('pointermove', (e) => {
      if (!this.bridge) return;
      const { x, y } = this.localPos(e);
      if (this.dragging) {
        const dy = this.lastY - y;
        const now = performance.now();
        const dt = (now - this.lastT) / 1000;
        if (Math.hypot(x - this.downX, y - this.downY) > 6) this.moved = true;
        this.bridge.e.masonry_drag(1, dy, dt);
        this.lastY = y;
        this.lastT = now;
        this.cb.onWake();
      } else {
        const hit = this.bridge.e.masonry_hit(x, y);
        this.canvas.style.cursor = hit >= 0 ? 'pointer' : 'default';
        this.bridge.e.masonry_pointer(hit, -1);
        this.cb.onWake();
      }
    });

    this.canvas.addEventListener('pointerdown', (e) => {
      if (!this.bridge || e.button !== 0) return;
      const { x, y } = this.localPos(e);
      this.dragging = true;
      this.moved = false;
      this.downX = x;
      this.downY = y;
      this.lastY = y;
      this.lastT = performance.now();
      this.canvas.setPointerCapture(e.pointerId);
      const hit = this.bridge.e.masonry_hit(x, y);
      this.bridge.e.masonry_pointer(hit, hit);
      this.bridge.e.masonry_drag(0, 0, 0);
      this.cb.onWake();
    });

    const release = (e: PointerEvent) => {
      if (!this.bridge || !this.dragging) return;
      this.dragging = false;
      this.bridge.e.masonry_drag(2, 0, 0);
      const { x, y } = this.localPos(e);
      const hit = this.bridge.e.masonry_hit(x, y);
      this.bridge.e.masonry_pointer(hit, -1);

      if (!this.moved && hit >= 0 && hit < this.posts.length) {
        const post = this.posts[hit];
        const rects = this.bridge.masonryRects();
        const b = hit * 8;
        const rx = rects[b];
        const ry = rects[b + 1] - this.bridge.e.masonry_scroll_y();
        const rw = rects[b + 2];
        const rh = rects[b + 3];
        // Footer heart & share hit zones
        const inFooter = y >= ry + rh - 34;
        const inLike = inFooter && x >= rx + rw - 76 && x <= rx + rw - 28;
        const inShare = inFooter && x > rx + rw - 28;

        const now = performance.now();
        if (inLike) {
          this.cb.onToggleLike(post, x, y);
        } else if (inShare) {
          this.cb.onSharePost(post);
        } else if (hit === this.lastTapIdx && now - this.lastTapAt < 290) {
          this.lastTapIdx = -1;
          if (!post.liked) this.cb.onToggleLike(post, x, y);
        } else {
          this.lastTapIdx = hit;
          this.lastTapAt = now;
          this.cb.onOpenPost(post);
        }
      }
      this.cb.onWake();
    };

    this.canvas.addEventListener('pointerup', release);
    this.canvas.addEventListener('pointercancel', release);
    this.canvas.addEventListener('pointerleave', () => {
      if (!this.dragging && this.bridge) {
        this.bridge.e.masonry_pointer(-1, -1);
        this.cb.onWake();
      }
    });
  }

  render(palette: Palette): void {
    this.lastPalette = palette;
    const ctx = this.ctx;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.fillStyle = palette.bg;
    ctx.fillRect(0, 0, this.width, this.height);

    if (!this.bridge) return;
    if (this.posts.length === 0) {
      ctx.fillStyle = palette.text3;
      ctx.font = '600 15px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('该标签暂时还没有灵感，点左侧「发布」抢先分享吧 🎀', this.width * 0.5, this.height * 0.42);
      return;
    }

    const scrollY = this.bridge.e.masonry_scroll_y();
    const rects = this.bridge.masonryRects();
    const visible = this.bridge.masonryVisible();

    for (let vi = 0; vi < visible.length; vi++) {
      const idx = visible[vi];
      const post = this.posts[idx];
      if (!post) continue;
      const b = idx * 8;
      const x = rects[b];
      const y = rects[b + 1] - scrollY;
      const w = rects[b + 2];
      const h = rects[b + 3];
      const scale = rects[b + 4];
      const yOff = rects[b + 5];
      const hover = rects[b + 6];
      const opacity = rects[b + 7];
      const mediaH = h - META_H;

      ctx.save();
      ctx.globalAlpha = opacity;
      const cx = x + w * 0.5;
      const cy = y + h * 0.5 + yOff - hover * 2.5;
      ctx.translate(cx, cy);
      ctx.scale(scale, scale);
      ctx.translate(-w * 0.5, -h * 0.5);

      // Lightweight card fill; only apply Canvas shadowBlur on the hovered card (keeps scroll 120Hz)
      if (hover > 0.04) {
        ctx.save();
        ctx.shadowColor = palette.mode === 'dark' ? 'rgba(0,0,0,0.44)' : 'rgba(62,32,52,0.13)';
        ctx.shadowBlur = 10 + hover * 16;
        ctx.shadowOffsetY = 4 + hover * 6;
        ctx.fillStyle = palette.surface;
        ctx.beginPath();
        ctx.roundRect(0, 0, w, h, 16);
        ctx.fill();
        ctx.restore();
      } else {
        if (palette.mode === 'light') {
          ctx.fillStyle = 'rgba(62,32,52,0.045)';
          ctx.beginPath();
          ctx.roundRect(0, 2, w, h, 16);
          ctx.fill();
        }
        ctx.fillStyle = palette.surface;
        ctx.beginPath();
        ctx.roundRect(0, 0, w, h, 16);
        ctx.fill();
      }

      // Clip card interior
      ctx.save();
      ctx.beginPath();
      ctx.roundRect(0, 0, w, h, 16);
      ctx.clip();

      const artBitmap = this.getArtworkBitmap(post, w, mediaH);
      ctx.drawImage(artBitmap, 0, 0, w, mediaH);

      // Metadata footer (cached wrapped lines — zero measureText during scrolling)
      ctx.fillStyle = palette.surface;
      ctx.fillRect(0, mediaH, w, META_H);

      const tc = this.getCachedText(ctx, post, w);
      ctx.font = FONT_TITLE;
      ctx.fillStyle = palette.text;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      for (let li = 0; li < tc.titleLines.length; li++) {
        ctx.fillText(tc.titleLines[li], 12, mediaH + 10 + li * 17.5);
      }

      // Bottom author + like + share row
      const rowY = h - 18;
      ctx.beginPath();
      ctx.arc(19, rowY, 7.5, 0, Math.PI * 2);
      ctx.fillStyle = palette.accent;
      ctx.fill();
      ctx.font = '700 8.5px sans-serif';
      ctx.fillStyle = '#fff';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(post.author.slice(0, 1), 19, rowY + 0.5);

      ctx.font = FONT_SUB;
      ctx.fillStyle = palette.text2;
      ctx.textAlign = 'left';
      ctx.fillText(tc.authorLabel, 31, rowY + 0.5);

      // Like count + heart icon
      ctx.textAlign = 'right';
      ctx.fillStyle = post.liked ? palette.accent : palette.text3;
      ctx.fillText(tc.likeText, w - 34, rowY + 0.5);
      const hx = w - 38 - tc.likeW - 6;
      drawMiniHeart(ctx, hx, rowY, post.liked, post.liked ? palette.accent : palette.text3);

      // Share icon
      ctx.strokeStyle = palette.text3;
      ctx.lineWidth = 1.5;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(w - 18, rowY - 4.5);
      ctx.lineTo(w - 12, rowY - 4.5);
      ctx.lineTo(w - 12, rowY + 1.5);
      ctx.moveTo(w - 20, rowY + 3.5);
      ctx.lineTo(w - 12.5, rowY - 4);
      ctx.stroke();

      ctx.restore();

      // Crisp 1px hairline border
      ctx.strokeStyle = hover > 0.15 ? palette.accent + '55' : palette.line;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(0.5, 0.5, w - 1, h - 1, 16);
      ctx.stroke();

      ctx.restore();
    }

    // Minimalist scrollbar thumb
    const contentH = this.bridge.e.masonry_content_h();
    if (contentH > this.height + 4) {
      const ratio = this.height / contentH;
      const thumbH = Math.max(32, this.height * ratio);
      const progress = Math.max(0, Math.min(1, scrollY / (contentH - this.height)));
      const ty = 4 + progress * (this.height - thumbH - 8);
      ctx.fillStyle = palette.text3 + '44';
      ctx.beginPath();
      ctx.roundRect(this.width - 6, ty, 3.5, thumbH, 2);
      ctx.fill();
    }

    // Burst particles overlay
    drawParticles(ctx, this.bridge.particles(), palette.particles);
  }

  private getArtworkBitmap(post: Post, w: number, h: number): HTMLCanvasElement {
    const pw = Math.max(1, Math.round(w * this.dpr));
    const ph = Math.max(1, Math.round(h * this.dpr));
    const key = `${post.id}:${pw}x${ph}:${post.palette}:${post.imageDataUrl ? post.imageDataUrl.length : 0}:${post.tag}`;
    const hit = this.artCache.get(key);
    if (hit) {
      // Refresh LRU recency
      this.artCache.delete(key);
      this.artCache.set(key, hit);
      return hit;
    }
    const off = document.createElement('canvas');
    off.width = pw;
    off.height = ph;
    const octx = off.getContext('2d', { alpha: false })!;
    octx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    drawPostArtwork(octx, post, 0, 0, w, h, () => {
      this.artCache.delete(key);
      this.cb.onWake();
    });
    if (this.artCache.size >= MAX_ART_CACHE) {
      const oldest = this.artCache.keys().next().value;
      if (oldest !== undefined) this.artCache.delete(oldest);
    }
    this.artCache.set(key, off);
    return off;
  }

  private getCachedText(ctx: CanvasRenderingContext2D, post: Post, w: number): CachedText {
    const key = `${post.id}:${Math.round(w)}:${post.likes}`;
    const hit = this.textCache.get(key);
    if (hit) return hit;
    ctx.font = FONT_TITLE;
    const titleLines = wrapTextLines(ctx, post.title, w - 24, 2);
    ctx.font = FONT_SUB;
    const authorLabel = wrapTextLines(ctx, post.author, Math.max(40, w - 108), 1)[0];
    const likeText = post.likes >= 1000 ? `${(post.likes / 1000).toFixed(1)}k` : String(post.likes);
    const likeW = ctx.measureText(likeText).width;
    const entry = { titleLines, authorLabel, likeText, likeW };
    if (this.textCache.size >= MAX_TEXT_CACHE) {
      const oldest = this.textCache.keys().next().value;
      if (oldest !== undefined) this.textCache.delete(oldest);
    }
    this.textCache.set(key, entry);
    return entry;
  }
}

function drawMiniHeart(ctx: CanvasRenderingContext2D, x: number, y: number, filled: boolean, color: string): void {
  ctx.save();
  ctx.translate(x, y + 1);
  ctx.scale(0.52, 0.52);
  ctx.beginPath();
  ctx.moveTo(0, 5);
  ctx.bezierCurveTo(-10, -2, -10, -11, -3.5, -11);
  ctx.bezierCurveTo(0, -11, 0, -7, 0, -7);
  ctx.bezierCurveTo(0, -7, 0, -11, 3.5, -11);
  ctx.bezierCurveTo(10, -11, 10, -2, 0, 5);
  if (filled) {
    ctx.fillStyle = color;
    ctx.fill();
  } else {
    ctx.strokeStyle = color;
    ctx.lineWidth = 2.4;
    ctx.stroke();
  }
  ctx.restore();
}
