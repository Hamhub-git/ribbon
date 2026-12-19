import { formatClock, formatDayLabel, type ChatMessage, type DialogKind } from '../store/fsm';
import type { Palette } from '../theme';
import type { PhysicsBridge } from '../wasm/physics';
import { wrapTextLines } from './artwork';
import { drawParticles, WallpaperRenderer, type BackdropOptions } from './wallpaper';

const FONT_FAMILY_MSG = '-apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", "Microsoft YaHei", sans-serif';
const FONT_SENDER = '600 12.5px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
const FONT_META = '500 10.5px -apple-system, BlinkMacSystemFont, sans-serif';
const FONT_SYS = '500 12px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';

export interface ChatRenderSettings {
  fontSize: number;
  bubbleRadius: number;
  compactSpacing: boolean;
  watermarkText: string | null;
  backdrop?: Partial<BackdropOptions>;
}

interface MeasuredMsg {
  lines: string[];
  showSender: boolean;
  dayLabel: string;
  clock: string;
  clockW: number;
  bw: number;
  bh: number;
  grouped: boolean;
}

export interface ChatCanvasCallbacks {
  onToggleReaction(msg: ChatMessage, x: number, y: number): void;
  onScrollAway(away: boolean): void;
  onWake(): void;
}

/** High-DPI Canvas 2D Telegram-style virtualized chat list with animated gradient wallpaper. */
export class ChatCanvas {
  readonly canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private wallpaper = new WallpaperRenderer();
  private bridge: PhysicsBridge | null = null;
  private messages: ChatMessage[] = [];
  private measured: MeasuredMsg[] = [];
  private kind: DialogKind = 'secret';
  private width = 680;
  private height = 560;
  private dpr = 1;
  private cb: ChatCanvasCallbacks;
  private lastPalette: Palette | null = null;
  private measureCache = new Map<string, MeasuredMsg>();

  private dragging = false;
  private moved = false;
  private lastY = 0;
  private lastT = 0;
  private lastTapIdx = -1;
  private lastTapAt = 0;
  private lastAway = false;
  private fontSize = 14.5;
  private bubbleRadius = 18;
  private compactSpacing = false;
  private watermarkText: string | null = null;
  private backdropOpts: Partial<BackdropOptions> = { style: 'aurora', intensity: 55, dimmer: 14 };

  constructor(canvas: HTMLCanvasElement, cb: ChatCanvasCallbacks) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false })!;
    this.cb = cb;
    this.bindEvents();
  }

  attach(bridge: PhysicsBridge): void {
    this.bridge = bridge;
    this.syncLayout(true, true, false);
  }

  applySettings(s: ChatRenderSettings): void {
    const layoutChanged = this.fontSize !== s.fontSize || this.compactSpacing !== s.compactSpacing;
    const visualChanged =
      this.bubbleRadius !== s.bubbleRadius ||
      this.watermarkText !== s.watermarkText ||
      Boolean(s.backdrop);
    this.fontSize = s.fontSize;
    this.bubbleRadius = s.bubbleRadius;
    this.compactSpacing = s.compactSpacing;
    this.watermarkText = s.watermarkText;
    if (s.backdrop) {
      this.backdropOpts = { ...s.backdrop, subtle: false, onImageLoad: () => this.cb.onWake() };
    }
    if (layoutChanged) {
      this.measureCache.clear();
      this.syncLayout(false, true, false);
    } else if (visualChanged) {
      this.cb.onWake();
    }
  }

  private msgFont(): string {
    return `400 ${this.fontSize}px ${FONT_FAMILY_MSG}`;
  }

  private lineHeight(): number {
    return this.fontSize * (this.compactSpacing ? 1.32 : 1.41);
  }

  setMessages(messages: ChatMessage[], kind: DialogKind, animateNew: boolean, stickBottom: boolean, immediate = false): void {
    this.messages = messages;
    this.kind = kind;
    this.syncLayout(stickBottom, immediate, animateNew);
  }

  scrollToBottom(immediate = false): void {
    if (!this.bridge) return;
    this.bridge.e.chat_scroll_to(this.bridge.e.chat_max_scroll(), immediate ? 1 : 0);
    this.cb.onWake();
  }

  resize(w: number, h: number, palette?: Palette): void {
    const nw = Math.max(240, w);
    const nh = Math.max(140, h);
    const ndpr = Math.min(window.devicePixelRatio || 1, 2);
    if (palette) this.lastPalette = palette;
    const changed = nw !== this.width || nh !== this.height || ndpr !== this.dpr;
    this.width = nw;
    this.height = nh;
    this.dpr = ndpr;
    if (changed || this.canvas.width !== Math.round(nw * ndpr) || this.canvas.height !== Math.round(nh * ndpr)) {
      this.canvas.width = Math.round(this.width * this.dpr);
      this.canvas.height = Math.round(this.height * this.dpr);
      this.syncLayout(false, true, false);
      if (this.lastPalette) this.render(this.lastPalette);
    }
  }

  private syncLayout(stickBottom: boolean, immediate: boolean, animateLast: boolean): void {
    const ctx = this.ctx;
    const maxBubble = Math.min(480, Math.max(210, this.width * 0.72));
    this.measured = [];
    if (this.bridge) this.bridge.e.chat_clear();

    let prevDay = '';
    for (let i = 0; i < this.messages.length; i++) {
      const m = this.messages[i];
      const prev = i > 0 ? this.messages[i - 1] : null;
      const day = formatDayLabel(m.date);
      const hasDate = day !== prevDay;
      prevDay = day;

      const key = `${m.id}:${this.fontSize}:${this.compactSpacing ? 1 : 0}:${Math.round(maxBubble)}:${Math.round(this.width)}:${m.text.length}:${m.liked ? 1 : 0}:${m.ttl ?? 0}:${m.date}:${m.isOut ? 1 : 0}:${m.isSystem ? 1 : 0}:${this.kind}:${hasDate ? 1 : 0}:${prev?.sender ?? ''}:${prev?.isOut ? 1 : 0}:${prev ? m.date - prev.date < 300 : 0}`;
      const cached = this.measureCache.get(key);
      if (cached) {
        this.measured.push(cached);
        const anim = animateLast && i === this.messages.length - 1 ? 1 : 0;
        this.bridge?.e.chat_push(
          m.isOut ? 1 : 0,
          m.isSystem ? 1 : 0,
          cached.grouped ? 1 : 0,
          hasDate ? 1 : 0,
          cached.bw,
          cached.bh,
          anim
        );
        continue;
      }

      if (m.isSystem) {
        ctx.font = FONT_SYS;
        const lines = wrapTextLines(ctx, m.text, Math.min(460, this.width - 56), 4);
        let lw = 0;
        for (const l of lines) lw = Math.max(lw, ctx.measureText(l).width);
        const bw = Math.ceil(lw + 24);
        const bh = lines.length * 16 + 12;
        const entry: MeasuredMsg = { lines, showSender: false, dayLabel: day, clock: '', clockW: 0, bw, bh, grouped: false };
        this.cacheMeasured(key, entry);
        this.measured.push(entry);
        this.bridge?.e.chat_push(0, 1, 0, hasDate ? 1 : 0, bw, bh, 0);
        continue;
      }

      const grouped =
        !hasDate &&
        !!prev &&
        !prev.isSystem &&
        prev.isOut === m.isOut &&
        prev.sender === m.sender &&
        m.date - prev.date < 300;
      const showSender = !m.isOut && this.kind !== 'secret' && !grouped;

      ctx.font = this.msgFont();
      const innerMax = maxBubble - 26;
      const lines = wrapTextLines(ctx, m.text, innerMax, 28);
      let maxLineW = 0;
      for (const l of lines) maxLineW = Math.max(maxLineW, ctx.measureText(l).width);
      if (showSender) {
        ctx.font = FONT_SENDER;
        maxLineW = Math.max(maxLineW, ctx.measureText(m.sender).width);
      }

      const clock = formatClock(m.date);
      ctx.font = FONT_META;
      const clockW = ctx.measureText(clock).width;
      const metaW = (m.isOut ? 56 : 40) + (this.kind === 'secret' ? 12 : 0) + (m.ttl ? 28 : 0);
      const bw = Math.max(Math.min(maxBubble, Math.ceil(Math.max(maxLineW, metaW) + 26)), metaW + 30);
      const bh =
        (this.compactSpacing ? 10 : 16) +
        (showSender ? 18 : 0) +
        lines.length * this.lineHeight() +
        (this.compactSpacing ? 11 : 14) +
        (m.liked ? 18 : 0);

      const entry: MeasuredMsg = { lines, showSender, dayLabel: day, clock, clockW, bw, bh, grouped };
      this.cacheMeasured(key, entry);
      this.measured.push(entry);
      const anim = animateLast && i === this.messages.length - 1 ? 1 : 0;
      this.bridge?.e.chat_push(m.isOut ? 1 : 0, 0, grouped ? 1 : 0, hasDate ? 1 : 0, bw, bh, anim);
    }

    this.bridge?.e.chat_layout(this.width, this.height, stickBottom ? 1 : 0, immediate ? 1 : 0);
    this.cb.onWake();
  }

  private cacheMeasured(key: string, entry: MeasuredMsg): void {
    if (this.measureCache.size >= 400) {
      const oldest = this.measureCache.keys().next().value;
      if (oldest !== undefined) this.measureCache.delete(oldest);
    }
    this.measureCache.set(key, entry);
  }

  private bindEvents(): void {
    this.canvas.addEventListener(
      'wheel',
      (e) => {
        if (!this.bridge) return;
        e.preventDefault();
        this.bridge.e.chat_wheel(e.deltaY);
        this.cb.onWake();
      },
      { passive: false }
    );

    this.canvas.addEventListener('pointerdown', (e) => {
      if (!this.bridge || e.button !== 0) return;
      this.dragging = true;
      this.moved = false;
      this.lastY = e.clientY;
      this.lastT = performance.now();
      this.canvas.setPointerCapture(e.pointerId);
      this.bridge.e.chat_drag(0, 0, 0);
      this.cb.onWake();
    });

    this.canvas.addEventListener('pointermove', (e) => {
      if (!this.bridge || !this.dragging) return;
      const dy = this.lastY - e.clientY;
      if (Math.abs(dy) > 3) this.moved = true;
      const now = performance.now();
      this.bridge.e.chat_drag(1, dy, (now - this.lastT) / 1000);
      this.lastY = e.clientY;
      this.lastT = now;
      this.cb.onWake();
    });

    const release = (e: PointerEvent) => {
      if (!this.bridge || !this.dragging) return;
      this.dragging = false;
      this.bridge.e.chat_drag(2, 0, 0);
      if (!this.moved) {
        const r = this.canvas.getBoundingClientRect();
        const x = e.clientX - r.left;
        const y = e.clientY - r.top;
        const hit = this.bridge.e.chat_hit(x, y);
        const now = performance.now();
        if (hit >= 0 && !this.messages[hit]?.isSystem) {
          if (hit === this.lastTapIdx && now - this.lastTapAt < 300) {
            this.lastTapIdx = -1;
            this.cb.onToggleReaction(this.messages[hit], x, y);
          } else {
            this.lastTapIdx = hit;
            this.lastTapAt = now;
          }
        }
      }
      this.cb.onWake();
    };
    this.canvas.addEventListener('pointerup', release);
    this.canvas.addEventListener('pointercancel', release);
  }

  render(palette: Palette): void {
    this.lastPalette = palette;
    const ctx = this.ctx;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);

    this.wallpaper.draw(ctx, this.width, this.height, this.bridge, palette, this.backdropOpts);
    if (this.watermarkText) {
      this.drawWatermark(ctx, palette);
    }
    if (!this.bridge) return;

    const scrollY = this.bridge.e.chat_scroll_y();
    const maxScroll = this.bridge.e.chat_max_scroll();
    const away = maxScroll - scrollY > 140;
    if (away !== this.lastAway) {
      this.lastAway = away;
      this.cb.onScrollAway(away);
    }

    const rects = this.bridge.chatRects();
    const visible = this.bridge.chatVisible();
    const nowMs = Date.now();
    const isE2ee = this.kind === 'secret';

    for (let vi = 0; vi < visible.length; vi++) {
      const idx = visible[vi];
      const m = this.messages[idx];
      const mm = this.measured[idx];
      if (!m || !mm) continue;
      const b = idx * 8;
      const x = rects[b];
      const y = rects[b + 1] - scrollY;
      const w = rects[b + 2];
      const h = rects[b + 3];
      const scale = rects[b + 4];
      const yOff = rects[b + 5];
      const opacity = rects[b + 6];
      const dateY = rects[b + 7];

      // Date separator pill
      if (dateY >= 0) {
        const dy = dateY - scrollY;
        ctx.save();
        ctx.font = '600 11.5px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
        const tw = ctx.measureText(mm.dayLabel).width;
        const pw = tw + 20;
        ctx.fillStyle = palette.pillBg;
        ctx.beginPath();
        ctx.roundRect((this.width - pw) * 0.5, dy, pw, 23, 11.5);
        ctx.fill();
        ctx.fillStyle = palette.pillText;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(mm.dayLabel, this.width * 0.5, dy + 11.5);
        ctx.restore();
      }

      ctx.save();
      ctx.globalAlpha = opacity;
      const originX = m.isSystem ? x + w * 0.5 : m.isOut ? x + w : x;
      const originY = y + h + yOff;
      ctx.translate(originX, originY);
      ctx.scale(scale, scale);
      ctx.translate(m.isSystem ? -w * 0.5 : m.isOut ? -w : 0, -h);

      if (m.isSystem) {
        ctx.fillStyle = palette.pillBg;
        ctx.beginPath();
        ctx.roundRect(0, 0, w, h, 13);
        ctx.fill();
        ctx.font = FONT_SYS;
        ctx.fillStyle = palette.pillText;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        for (let li = 0; li < mm.lines.length; li++) {
          ctx.fillText(mm.lines[li], w * 0.5, 6 + li * 16);
        }
        ctx.restore();
        continue;
      }

      // Telegram-style asymmetric rounded bubble corners
      const rBig = this.bubbleRadius;
      const rTail = 5;
      const radii: [number, number, number, number] = m.isOut
        ? [rBig, mm.grouped ? 8 : rBig, rTail, rBig]
        : [mm.grouped ? 8 : rBig, rBig, rBig, rTail];

      // Crisp Telegram-style flat bubble with 1px grounded bottom edge (zero per-frame shadowBlur)
      if (!m.isOut && palette.mode === 'light') {
        ctx.fillStyle = 'rgba(56,28,48,0.06)';
        ctx.beginPath();
        ctx.roundRect(0, 1.5, w, h, radii);
        ctx.fill();
      }
      if (m.isOut) {
        const g = ctx.createLinearGradient(0, 0, w, h);
        g.addColorStop(0, isE2ee ? palette.bubbleOutE2eeA : palette.bubbleOutA);
        g.addColorStop(1, isE2ee ? palette.bubbleOutE2eeB : palette.bubbleOutB);
        ctx.fillStyle = g;
      } else {
        ctx.fillStyle = palette.bubbleIn;
      }
      ctx.beginPath();
      ctx.roundRect(0, 0, w, h, radii);
      ctx.fill();

      if (!m.isOut) {
        ctx.strokeStyle = palette.line;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.roundRect(0.5, 0.5, w - 1, h - 1, radii);
        ctx.stroke();
      }

      let ty = this.compactSpacing ? 6 : 9;
      if (mm.showSender) {
        ctx.font = FONT_SENDER;
        ctx.fillStyle = palette.accent;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        ctx.fillText(m.sender, 13, ty);
        ty += 18;
      }

      ctx.font = this.msgFont();
      ctx.fillStyle = m.isOut ? palette.bubbleOutText : palette.bubbleInText;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      const lh = this.lineHeight();
      for (let li = 0; li < mm.lines.length; li++) {
        ctx.fillText(mm.lines[li], 13, ty + li * lh);
      }

      // Reaction pill
      if (m.liked) {
        const ry = h - 24;
        ctx.fillStyle = m.isOut ? 'rgba(255,255,255,0.22)' : palette.accent + '1c';
        ctx.beginPath();
        ctx.roundRect(10, ry, 34, 18, 9);
        ctx.fill();
        ctx.font = '600 10.5px sans-serif';
        ctx.fillStyle = m.isOut ? '#fff' : palette.accent;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('♥ 1', 27, ry + 9.5);
      }

      // Meta: TTL countdown + E2EE micro-lock + time + optimistic status ticks
      const metaColor = m.isOut ? palette.bubbleMetaOut : palette.bubbleMetaIn;
      const my = h - 10;
      let mx = w - 11;

      if (m.isOut) {
        drawStatusTick(ctx, mx - 6, my, m.status, metaColor);
        mx -= 16;
      }

      ctx.font = FONT_META;
      ctx.fillStyle = metaColor;
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      ctx.fillText(mm.clock, mx, my);
      mx -= mm.clockW + 5;

      if (isE2ee) {
        drawMiniLock(ctx, mx - 3.5, my, metaColor);
        mx -= 11;
      }

      if (m.expiresAt && m.expiresAt > nowMs) {
        const rem = Math.ceil((m.expiresAt - nowMs) / 1000);
        const label = `⏱${rem}s`;
        ctx.fillStyle = m.isOut ? '#fde68a' : palette.e2ee;
        ctx.textAlign = 'right';
        ctx.fillText(label, mx, my);
      }

      ctx.restore();
    }

    drawParticles(ctx, this.bridge.particles(), palette.particles);
  }

  private drawWatermark(ctx: CanvasRenderingContext2D, palette: Palette): void {
    const label = this.watermarkText;
    if (!label) return;
    ctx.save();
    ctx.translate(this.width * 0.5, this.height * 0.5);
    ctx.rotate(-0.42);
    ctx.font = '600 13px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
    ctx.fillStyle = palette.mode === 'dark' ? 'rgba(255,255,255,0.045)' : 'rgba(28,22,32,0.038)';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const stepX = 190;
    const stepY = 110;
    const span = Math.max(this.width, this.height) * 0.9;
    for (let y = -span; y <= span; y += stepY) {
      const shift = Math.round(y / stepY) % 2 === 0 ? 0 : stepX * 0.5;
      for (let x = -span; x <= span; x += stepX) {
        ctx.fillText(label, x + shift, y);
      }
    }
    ctx.restore();
  }
}

function drawMiniLock(ctx: CanvasRenderingContext2D, x: number, y: number, color: string): void {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.arc(x, y - 2, 2.1, Math.PI, 0);
  ctx.stroke();
  ctx.beginPath();
  ctx.roundRect(x - 3, y - 1.5, 6, 4.6, 1.2);
  ctx.fill();
  ctx.restore();
}

function drawStatusTick(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  status: ChatMessage['status'],
  color: string
): void {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.5;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  if (status === 'sending') {
    ctx.beginPath();
    ctx.arc(x, y, 4, 0, Math.PI * 2);
    ctx.moveTo(x, y - 2.2);
    ctx.lineTo(x, y);
    ctx.lineTo(x + 1.8, y + 1.2);
    ctx.stroke();
  } else if (status === 'sent') {
    ctx.beginPath();
    ctx.moveTo(x - 3.5, y);
    ctx.lineTo(x - 1, y + 2.6);
    ctx.lineTo(x + 4, y - 2.8);
    ctx.stroke();
  } else {
    ctx.beginPath();
    ctx.moveTo(x - 5, y);
    ctx.lineTo(x - 2.5, y + 2.6);
    ctx.lineTo(x + 2, y - 2.6);
    ctx.moveTo(x - 1, y + 1.8);
    ctx.lineTo(x + 0.5, y + 2.8);
    ctx.lineTo(x + 5.2, y - 2.6);
    ctx.stroke();
  }
  ctx.restore();
}
