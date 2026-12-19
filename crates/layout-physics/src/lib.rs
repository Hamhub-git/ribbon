//! Zero-dependency Rust dynamic layout, RK4 spring physics, inertial scrolling,
//! viewport culling, particle burst, and Telegram-style 4-color gradient wallpaper engine.
//!
//! Outputs flat `f32` / `u8` arrays so JavaScript Canvas 2D renderers can read directly
//! from WebAssembly linear memory with zero copying per frame at 60/120Hz.

pub const MAX_DT: f32 = 0.032; // Clamped per motion-physics skill (<= 32ms)
pub const STRIDE: usize = 8;

/// RK4 damped harmonic oscillator: `a = (-k * (x - target) - c * v) / m`.
#[derive(Debug, Clone, Copy)]
pub struct Spring {
    pub value: f32,
    pub target: f32,
    pub vel: f32,
    pub stiffness: f32,
    pub damping: f32,
    pub mass: f32,
}

impl Spring {
    pub const fn new(initial: f32, stiffness: f32, damping: f32, mass: f32) -> Self {
        Self {
            value: initial,
            target: initial,
            vel: 0.0,
            stiffness,
            damping,
            mass,
        }
    }

    pub const fn micro(initial: f32) -> Self {
        Self::new(initial, 420.0, 32.0, 1.0)
    }

    pub const fn sheet(initial: f32) -> Self {
        Self::new(initial, 300.0, 28.0, 1.0)
    }

    pub const fn card(initial: f32) -> Self {
        Self::new(initial, 240.0, 22.0, 1.1)
    }

    pub const fn list_item(initial: f32) -> Self {
        Self::new(initial, 360.0, 30.0, 1.0)
    }

    #[inline]
    fn accel(&self, x: f32, v: f32) -> f32 {
        (-self.stiffness * (x - self.target) - self.damping * v) / self.mass
    }

    #[inline]
    pub fn is_settled(&self) -> bool {
        (self.value - self.target).abs() < 0.0008 && self.vel.abs() < 0.002
    }

    /// Advances using 4th-order Runge-Kutta. Returns `true` if still active.
    pub fn step(&mut self, dt_raw: f32) -> bool {
        if self.is_settled() {
            self.value = self.target;
            self.vel = 0.0;
            return false;
        }
        let dt = dt_raw.clamp(0.0, MAX_DT);
        let x0 = self.value;
        let v0 = self.vel;

        let a1 = self.accel(x0, v0);
        let x2 = x0 + 0.5 * v0 * dt;
        let v2 = v0 + 0.5 * a1 * dt;
        let a2 = self.accel(x2, v2);
        let x3 = x0 + 0.5 * v2 * dt;
        let v3 = v0 + 0.5 * a2 * dt;
        let a3 = self.accel(x3, v3);
        let x4 = x0 + v3 * dt;
        let v4 = v0 + a3 * dt;
        let a4 = self.accel(x4, v4);

        self.value = x0 + (dt / 6.0) * (v0 + 2.0 * v2 + 2.0 * v3 + v4);
        self.vel = v0 + (dt / 6.0) * (a1 + 2.0 * a2 + 2.0 * a3 + a4);

        if self.is_settled() {
            self.value = self.target;
            self.vel = 0.0;
            false
        } else {
            true
        }
    }

    pub fn snap(&mut self, v: f32) {
        self.value = v;
        self.target = v;
        self.vel = 0.0;
    }
}

/// Telegram/iOS-style inertial scroll physics with rubber-band overscroll & glide-to-target.
#[derive(Debug, Clone)]
pub struct ScrollPhysics {
    pub pos: f32,
    pub vel: f32,
    pub max_scroll: f32,
    pub dragging: bool,
    glide: Option<f32>,
}

impl Default for ScrollPhysics {
    fn default() -> Self {
        Self {
            pos: 0.0,
            vel: 0.0,
            max_scroll: 0.0,
            dragging: false,
            glide: None,
        }
    }
}

impl ScrollPhysics {
    pub fn set_bounds(&mut self, content_h: f32, viewport_h: f32) {
        self.max_scroll = (content_h - viewport_h).max(0.0);
        if self.pos > self.max_scroll + 140.0 {
            self.pos = self.max_scroll;
        }
        if self.pos < -140.0 {
            self.pos = 0.0;
        }
    }

    pub fn wheel(&mut self, delta_y: f32) {
        self.glide = None;
        let mut next = self.pos + delta_y;
        // Subtle rubber-band clamp on wheel
        if next < 0.0 {
            next = (next * 0.35).max(-48.0);
            self.vel = 0.0;
        } else if next > self.max_scroll {
            next = (self.max_scroll + (next - self.max_scroll) * 0.35).min(self.max_scroll + 48.0);
            self.vel = 0.0;
        } else {
            // Add tiny velocity impulse for silky trackpad/mouse wheel feel
            self.vel = (self.vel * 0.5 + delta_y * 2.4).clamp(-4200.0, 4200.0);
        }
        self.pos = next;
    }

    pub fn drag_start(&mut self) {
        self.dragging = true;
        self.vel = 0.0;
        self.glide = None;
    }

    pub fn drag_move(&mut self, delta_y: f32, dt: f32) {
        if !self.dragging {
            return;
        }
        let d = dt.clamp(0.004, MAX_DT);
        let overscrolled = self.pos < 0.0 || self.pos > self.max_scroll;
        let factor = if overscrolled { 0.38 } else { 1.0 };
        self.pos += delta_y * factor;
        let inst_v = (delta_y / d).clamp(-5500.0, 5500.0);
        self.vel = self.vel * 0.45 + inst_v * 0.55;
    }

    pub fn drag_end(&mut self) {
        self.dragging = false;
    }

    pub fn glide_to(&mut self, target: f32, immediate: bool) {
        let clamped = target.clamp(0.0, self.max_scroll);
        if immediate {
            self.pos = clamped;
            self.vel = 0.0;
            self.glide = None;
        } else {
            self.glide = Some(clamped);
        }
    }

    pub fn step(&mut self, dt_raw: f32, reduced_motion: bool) -> bool {
        if self.dragging {
            return true;
        }
        let dt = dt_raw.clamp(0.0, MAX_DT);
        if reduced_motion {
            if let Some(t) = self.glide.take() {
                self.pos = t.clamp(0.0, self.max_scroll);
            } else {
                self.pos = self.pos.clamp(0.0, self.max_scroll);
            }
            self.vel = 0.0;
            return false;
        }

        if let Some(target) = self.glide {
            let mut s = Spring {
                value: self.pos,
                target,
                vel: self.vel,
                stiffness: 280.0,
                damping: 32.0,
                mass: 1.0,
            };
            let active = s.step(dt);
            self.pos = s.value;
            self.vel = s.vel;
            if !active || (self.pos - target).abs() < 0.4 {
                self.pos = target;
                self.vel = 0.0;
                self.glide = None;
                return false;
            }
            return true;
        }

        // Rubber-band bounce back if overscrolled
        if self.pos < 0.0 || self.pos > self.max_scroll {
            let edge = if self.pos < 0.0 { 0.0 } else { self.max_scroll };
            let mut s = Spring {
                value: self.pos,
                target: edge,
                vel: self.vel,
                stiffness: 320.0,
                damping: 34.0,
                mass: 1.0,
            };
            let active = s.step(dt);
            self.pos = s.value;
            self.vel = s.vel;
            if !active || (self.pos - edge).abs() < 0.3 {
                self.pos = edge;
                self.vel = 0.0;
                return false;
            }
            return true;
        }

        // Exponential deceleration
        if self.vel.abs() < 6.0 {
            self.vel = 0.0;
            return false;
        }
        self.pos += self.vel * dt;
        let decay = (-dt / 0.24).exp();
        self.vel *= decay;
        true
    }
}

#[derive(Clone)]
struct MasonryItem {
    aspect: f32,
    meta_h: f32,
    x: f32,
    y: f32,
    w: f32,
    h: f32,
    scale: Spring,
    y_off: Spring,
    hover: Spring,
    opacity: Spring,
}

/// Pure-code responsive waterfall / masonry discovery layout with per-card springs.
pub struct MasonryEngine {
    pub viewport_w: f32,
    pub viewport_h: f32,
    pub content_h: f32,
    pub scroll: ScrollPhysics,
    pub top_padding: f32,
    items: Vec<MasonryItem>,
    /// Packed layout output: `[x, y, w, h, scale, y_off, hover, opacity]` per item.
    pub out_rects: Vec<f32>,
    pub visible: Vec<u32>,
    pub hovered: i32,
    pub pressed: i32,
}

impl Default for MasonryEngine {
    fn default() -> Self {
        Self {
            viewport_w: 960.0,
            viewport_h: 720.0,
            content_h: 0.0,
            scroll: ScrollPhysics::default(),
            top_padding: 16.0,
            items: Vec::new(),
            out_rects: Vec::new(),
            visible: Vec::new(),
            hovered: -1,
            pressed: -1,
        }
    }
}

impl MasonryEngine {
    pub fn clear(&mut self) {
        self.items.clear();
        self.out_rects.clear();
        self.visible.clear();
        self.hovered = -1;
        self.pressed = -1;
    }

    pub fn push_item(&mut self, aspect: f32, meta_h: f32, animate_in: bool) {
        let idx = self.items.len();
        let stagger = if animate_in {
            (idx.min(10) as f32) * 14.0 + 18.0
        } else {
            0.0
        };
        let mut y_off = Spring::list_item(stagger);
        y_off.target = 0.0;
        let mut opacity = Spring::list_item(if animate_in { 0.0 } else { 1.0 });
        opacity.target = 1.0;
        self.items.push(MasonryItem {
            aspect: aspect.clamp(0.55, 1.55),
            meta_h,
            x: 0.0,
            y: 0.0,
            w: 0.0,
            h: 0.0,
            scale: Spring::micro(if animate_in { 0.96 } else { 1.0 }),
            y_off,
            hover: Spring::micro(0.0),
            opacity,
        });
        if animate_in {
            if let Some(last) = self.items.last_mut() {
                last.scale.target = 1.0;
            }
        }
    }

    pub fn layout(&mut self, vw: f32, vh: f32, top_padding: f32) {
        self.viewport_w = vw.max(280.0);
        self.viewport_h = vh.max(200.0);
        self.top_padding = top_padding;

        let cols = if vw < 520.0 {
            2
        } else if vw < 860.0 {
            3
        } else if vw < 1260.0 {
            3
        } else {
            4
        };
        let gap = if vw < 520.0 { 10.0 } else { 16.0 };
        let pad_x = if vw < 520.0 { 12.0 } else { 24.0 };
        let max_inner = 1120.0f32.min(vw - pad_x * 2.0).max(240.0);
        let start_x = ((vw - max_inner) * 0.5).max(pad_x);
        let col_w = (max_inner - gap * (cols - 1) as f32) / cols as f32;

        let mut col_y = [top_padding; 4];
        for item in &mut self.items {
            let mut best = 0;
            for c in 1..cols {
                if col_y[c] < col_y[best] {
                    best = c;
                }
            }
            let media_h = (col_w * item.aspect).round();
            let total_h = media_h + item.meta_h;
            item.x = (start_x + best as f32 * (col_w + gap)).round();
            item.y = col_y[best].round();
            item.w = col_w.round();
            item.h = total_h.round();
            col_y[best] += total_h + gap;
        }

        let mut bottom = top_padding;
        for c in 0..cols {
            if col_y[c] > bottom {
                bottom = col_y[c];
            }
        }
        self.content_h = bottom + 88.0;
        self.scroll.set_bounds(self.content_h, self.viewport_h);
        self.sync_outputs();
    }

    pub fn set_pointer(&mut self, hovered: i32, pressed: i32) {
        self.hovered = hovered;
        self.pressed = pressed;
        for (i, item) in self.items.iter_mut().enumerate() {
            let ii = i as i32;
            item.hover.target = if ii == hovered { 1.0 } else { 0.0 };
            item.scale.target = if ii == pressed {
                0.968
            } else if ii == hovered {
                1.014
            } else {
                1.0
            };
        }
    }

    pub fn step(&mut self, dt: f32, reduced_motion: bool) -> bool {
        let mut active = self.scroll.step(dt, reduced_motion);
        for item in &mut self.items {
            if reduced_motion {
                item.scale.snap(item.scale.target);
                item.y_off.snap(0.0);
                item.hover.snap(item.hover.target);
                item.opacity.snap(1.0);
            } else {
                active |= item.scale.step(dt);
                active |= item.y_off.step(dt);
                active |= item.hover.step(dt);
                active |= item.opacity.step(dt);
            }
        }
        self.sync_outputs();
        active
    }

    fn sync_outputs(&mut self) {
        self.out_rects.resize(self.items.len() * STRIDE, 0.0);
        self.visible.clear();
        let overscan = 240.0;
        let min_y = self.scroll.pos - overscan;
        let max_y = self.scroll.pos + self.viewport_h + overscan;

        for (i, item) in self.items.iter().enumerate() {
            let base = i * STRIDE;
            self.out_rects[base] = item.x;
            self.out_rects[base + 1] = item.y;
            self.out_rects[base + 2] = item.w;
            self.out_rects[base + 3] = item.h;
            self.out_rects[base + 4] = item.scale.value;
            self.out_rects[base + 5] = item.y_off.value;
            self.out_rects[base + 6] = item.hover.value;
            self.out_rects[base + 7] = item.opacity.value;
            if item.y + item.h >= min_y && item.y <= max_y {
                self.visible.push(i as u32);
            }
        }
    }

    pub fn hit_test(&self, px: f32, py: f32) -> i32 {
        let wy = py + self.scroll.pos;
        for &idx in self.visible.iter().rev() {
            let item = &self.items[idx as usize];
            if px >= item.x && px <= item.x + item.w && wy >= item.y && wy <= item.y + item.h {
                return idx as i32;
            }
        }
        -1
    }
}

#[derive(Clone)]
struct BubbleItem {
    is_out: bool,
    is_system: bool,
    grouped: bool,
    has_date: bool,
    bw: f32,
    bh: f32,
    x: f32,
    y: f32,
    date_y: f32,
    scale: Spring,
    y_off: Spring,
    opacity: Spring,
}

/// Pure-code Telegram-style virtualized message list layout engine.
pub struct ChatEngine {
    pub viewport_w: f32,
    pub viewport_h: f32,
    pub content_h: f32,
    pub scroll: ScrollPhysics,
    items: Vec<BubbleItem>,
    /// Packed: `[x, y, w, h, scale, y_off, opacity, date_y]` per item.
    pub out_rects: Vec<f32>,
    pub visible: Vec<u32>,
}

impl Default for ChatEngine {
    fn default() -> Self {
        Self {
            viewport_w: 720.0,
            viewport_h: 640.0,
            content_h: 0.0,
            scroll: ScrollPhysics::default(),
            items: Vec::new(),
            out_rects: Vec::new(),
            visible: Vec::new(),
        }
    }
}

impl ChatEngine {
    pub fn clear(&mut self) {
        self.items.clear();
        self.out_rects.clear();
        self.visible.clear();
    }

    pub fn push(
        &mut self,
        is_out: bool,
        is_system: bool,
        grouped: bool,
        has_date: bool,
        bw: f32,
        bh: f32,
        animate_in: bool,
    ) {
        let mut scale = Spring::list_item(if animate_in { 0.90 } else { 1.0 });
        scale.target = 1.0;
        let mut y_off = Spring::list_item(if animate_in { 26.0 } else { 0.0 });
        y_off.target = 0.0;
        let mut opacity = Spring::list_item(if animate_in { 0.0 } else { 1.0 });
        opacity.target = 1.0;
        self.items.push(BubbleItem {
            is_out,
            is_system,
            grouped,
            has_date,
            bw,
            bh,
            x: 0.0,
            y: 0.0,
            date_y: -1.0,
            scale,
            y_off,
            opacity,
        });
    }

    pub fn layout(&mut self, vw: f32, vh: f32, stick_bottom: bool, immediate: bool) {
        let was_near_bottom = self.scroll.pos >= self.scroll.max_scroll - 90.0;
        self.viewport_w = vw.max(240.0);
        self.viewport_h = vh.max(120.0);

        let pad_x = if vw < 520.0 { 12.0 } else { 24.0 };
        let col_w = 780.0f32.min(vw - pad_x * 2.0).max(200.0);
        let left = (vw - col_w) * 0.5;
        let right = left + col_w;

        let mut y = 18.0;
        for (i, item) in self.items.iter_mut().enumerate() {
            if item.has_date {
                if i > 0 {
                    y += 12.0;
                }
                item.date_y = y;
                y += 32.0;
            } else {
                item.date_y = -1.0;
                if i > 0 {
                    y += if item.grouped { 3.5 } else { 10.0 };
                }
            }
            item.x = if item.is_system {
                ((vw - item.bw) * 0.5).round()
            } else if item.is_out {
                (right - item.bw).round()
            } else {
                left.round()
            };
            item.y = y.round();
            y += item.bh;
        }

        // Push short conversations downward just like Telegram so bubbles hug the composer.
        let raw_h = y + 18.0;
        if raw_h < self.viewport_h {
            let shift = (self.viewport_h - raw_h).round();
            for item in &mut self.items {
                item.y += shift;
                if item.date_y >= 0.0 {
                    item.date_y += shift;
                }
            }
            self.content_h = self.viewport_h;
        } else {
            self.content_h = raw_h;
        }

        self.scroll.set_bounds(self.content_h, self.viewport_h);
        if stick_bottom || was_near_bottom {
            self.scroll.glide_to(self.scroll.max_scroll, immediate);
        }
        self.sync_outputs();
    }

    pub fn step(&mut self, dt: f32, reduced_motion: bool) -> bool {
        let mut active = self.scroll.step(dt, reduced_motion);
        for item in &mut self.items {
            if reduced_motion {
                item.scale.snap(1.0);
                item.y_off.snap(0.0);
                item.opacity.snap(1.0);
            } else {
                active |= item.scale.step(dt);
                active |= item.y_off.step(dt);
                active |= item.opacity.step(dt);
            }
        }
        self.sync_outputs();
        active
    }

    fn sync_outputs(&mut self) {
        self.out_rects.resize(self.items.len() * STRIDE, 0.0);
        self.visible.clear();
        let overscan = 160.0;
        let min_y = self.scroll.pos - overscan;
        let max_y = self.scroll.pos + self.viewport_h + overscan;
        for (i, item) in self.items.iter().enumerate() {
            let base = i * STRIDE;
            self.out_rects[base] = item.x;
            self.out_rects[base + 1] = item.y;
            self.out_rects[base + 2] = item.bw;
            self.out_rects[base + 3] = item.bh;
            self.out_rects[base + 4] = item.scale.value;
            self.out_rects[base + 5] = item.y_off.value;
            self.out_rects[base + 6] = item.opacity.value;
            self.out_rects[base + 7] = item.date_y;
            let top = if item.date_y >= 0.0 {
                item.date_y
            } else {
                item.y
            };
            if item.y + item.bh >= min_y && top <= max_y {
                self.visible.push(i as u32);
            }
        }
    }

    pub fn hit_test(&self, px: f32, py: f32) -> i32 {
        let wy = py + self.scroll.pos;
        for &idx in self.visible.iter().rev() {
            let item = &self.items[idx as usize];
            if px >= item.x && px <= item.x + item.bw && wy >= item.y && wy <= item.y + item.bh {
                return idx as i32;
            }
        }
        -1
    }
}

#[derive(Clone, Copy)]
struct Particle {
    x: f32,
    y: f32,
    vx: f32,
    vy: f32,
    size: f32,
    rot: f32,
    vrot: f32,
    life: f32,
    max_life: f32,
    color_idx: f32,
    kind: f32, // 0 = heart, 1 = sparkle diamond
}

pub struct ParticlePool {
    items: Vec<Particle>,
    pub out_buf: Vec<f32>,
    seed: u32,
}

impl Default for ParticlePool {
    fn default() -> Self {
        Self {
            items: Vec::with_capacity(64),
            out_buf: Vec::new(),
            seed: 0x9E37_79B9,
        }
    }
}

impl ParticlePool {
    fn next_f32(&mut self) -> f32 {
        let mut x = self.seed;
        x ^= x << 13;
        x ^= x >> 17;
        x ^= x << 5;
        self.seed = x;
        (x as f32) / (u32::MAX as f32)
    }

    pub fn burst(&mut self, x: f32, y: f32, count: usize, kind: f32) {
        let n = count.min(28);
        for i in 0..n {
            if self.items.len() >= 128 {
                self.items.remove(0);
            }
            let angle = (i as f32 / n as f32) * core::f32::consts::TAU + (self.next_f32() - 0.5) * 0.5;
            let speed = 90.0 + self.next_f32() * 210.0;
            let size = 5.0 + self.next_f32() * 7.5;
            let rot = (self.next_f32() - 0.5) * 0.8;
            let vrot = (self.next_f32() - 0.5) * 5.0;
            let max_life = 0.52 + self.next_f32() * 0.36;
            self.items.push(Particle {
                x,
                y,
                vx: angle.cos() * speed,
                vy: angle.sin() * speed - 90.0,
                size,
                rot,
                vrot,
                life: 0.0,
                max_life,
                color_idx: (i % 4) as f32,
                kind,
            });
        }
    }

    pub fn step(&mut self, dt_raw: f32) -> bool {
        let dt = dt_raw.clamp(0.0, MAX_DT);
        self.items.retain_mut(|p| {
            p.life += dt;
            if p.life >= p.max_life {
                return false;
            }
            p.vy += 420.0 * dt;
            p.vx *= (-dt * 1.8).exp();
            p.x += p.vx * dt;
            p.y += p.vy * dt;
            p.rot += p.vrot * dt;
            true
        });
        self.out_buf.clear();
        for p in &self.items {
            let t = p.life / p.max_life;
            let alpha = if t < 0.15 { t / 0.15 } else { (1.0 - t) * (1.0 - t) };
            let scale = if t < 0.2 { 0.4 + t * 3.5 } else { 1.1 - t * 0.55 };
            self.out_buf.extend_from_slice(&[
                p.x,
                p.y,
                p.size * scale,
                alpha,
                p.rot,
                p.kind,
                p.color_idx,
                t,
            ]);
        }
        !self.items.is_empty()
    }
}

/// Telegram Web K-style 4-color organic mesh gradient rendered to a 48x48 RGBA buffer.
/// Upscaled smoothly by GPU `drawImage` for silky 120Hz motion at < 0.15ms/frame.
pub const WP_SIZE: usize = 48;

const KEYFRAMES: [(f32, f32); 8] = [
    (0.80, 0.10),
    (0.60, 0.20),
    (0.35, 0.25),
    (0.25, 0.60),
    (0.20, 0.90),
    (0.40, 0.80),
    (0.65, 0.75),
    (0.75, 0.40),
];

pub struct WallpaperEngine {
    pub phase: Spring,
    pub colors: [[f32; 3]; 4],
    pub rgba: Vec<u8>,
    pub version: u32,
    dirty: bool,
}

impl Default for WallpaperEngine {
    fn default() -> Self {
        Self {
            phase: Spring::new(0.0, 110.0, 22.0, 1.0),
            colors: [
                [253.0, 240.0, 246.0],
                [243.0, 232.0, 255.0],
                [255.0, 228.0, 238.0],
                [235.0, 243.0, 255.0],
            ],
            rgba: vec![255u8; WP_SIZE * WP_SIZE * 4],
            version: 0,
            dirty: true,
        }
    }
}

impl WallpaperEngine {
    pub fn set_palette(&mut self, c: [[f32; 3]; 4]) {
        self.colors = c;
        self.dirty = true;
    }

    pub fn advance(&mut self) {
        self.phase.target += 1.0;
        self.dirty = true;
    }

    fn sample_kf(pos: f32) -> (f32, f32) {
        let wrapped = pos.rem_euclid(8.0);
        let i0 = wrapped.floor() as usize;
        let i1 = (i0 + 1) & 7;
        let t = wrapped - i0 as f32;
        // Smoothstep interpolation
        let s = t * t * (3.0 - 2.0 * t);
        let a = KEYFRAMES[i0];
        let b = KEYFRAMES[i1];
        (a.0 + (b.0 - a.0) * s, a.1 + (b.1 - a.1) * s)
    }

    pub fn step(&mut self, dt: f32, reduced_motion: bool) -> bool {
        let active = if reduced_motion {
            self.phase.snap(self.phase.target);
            false
        } else {
            self.phase.step(dt)
        };
        if active || self.dirty {
            self.render();
            self.version = self.version.wrapping_add(1);
            self.dirty = false;
        }
        active
    }

    fn render(&mut self) {
        let p = self.phase.value;
        let pts = [
            Self::sample_kf(p),
            Self::sample_kf(p + 2.0),
            Self::sample_kf(p + 4.0),
            Self::sample_kf(p + 6.0),
        ];
        let inv = 1.0 / (WP_SIZE - 1) as f32;
        for y in 0..WP_SIZE {
            let fy = y as f32 * inv;
            for x in 0..WP_SIZE {
                let fx = x as f32 * inv;
                let mut r = 0.0f32;
                let mut g = 0.0f32;
                let mut b = 0.0f32;
                let mut w_sum = 0.0f32;
                for i in 0..4 {
                    let dx = fx - pts[i].0;
                    let dy = fy - pts[i].1;
                    let dist = (dx * dx + dy * dy).sqrt();
                    let w = (1.0 - dist / 1.15).max(0.0);
                    let w4 = w * w * w * w + 0.004;
                    r += self.colors[i][0] * w4;
                    g += self.colors[i][1] * w4;
                    b += self.colors[i][2] * w4;
                    w_sum += w4;
                }
                let idx = (y * WP_SIZE + x) * 4;
                let n = 1.0 / w_sum;
                self.rgba[idx] = (r * n).clamp(0.0, 255.0) as u8;
                self.rgba[idx + 1] = (g * n).clamp(0.0, 255.0) as u8;
                self.rgba[idx + 2] = (b * n).clamp(0.0, 255.0) as u8;
                self.rgba[idx + 3] = 255;
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn spring_converges_cleanly() {
        let mut s = Spring::micro(0.0);
        s.target = 100.0;
        for _ in 0..240 {
            if !s.step(1.0 / 120.0) {
                break;
            }
        }
        assert!((s.value - 100.0).abs() < 0.01);
        assert!(s.vel.abs() < 0.01);
    }

    #[test]
    fn masonry_balances_columns_and_culls() {
        let mut m = MasonryEngine::default();
        for i in 0..40 {
            m.push_item(if i % 2 == 0 { 1.25 } else { 0.85 }, 68.0, false);
        }
        m.layout(1024.0, 600.0, 16.0);
        assert!(m.visible.len() < 20);
        assert!(m.hit_test(m.out_rects[0] + 10.0, m.out_rects[1] + 10.0) == 0);
    }
}
