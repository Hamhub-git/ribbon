//! Ultra-tiny main-thread WebAssembly bridge for `layout-physics`.
//!
//! Separated from `engine-wasm` (MTProto 2.0 crypto + serde_json) so the browser's
//! critical first-paint path only downloads & compiles ~10 KB gzip of pure layout
//! and RK4 spring physics with zero JS imports or `wasm-bindgen` glue.

use std::cell::RefCell;

use layout_physics::{ChatEngine, MasonryEngine, ParticlePool, Spring, WallpaperEngine, WP_SIZE};

struct PhysicsState {
    masonry: MasonryEngine,
    chat: ChatEngine,
    particles: ParticlePool,
    wallpaper: WallpaperEngine,
    springs: [Spring; 16],
}

impl Default for PhysicsState {
    fn default() -> Self {
        Self {
            masonry: MasonryEngine::default(),
            chat: ChatEngine::default(),
            particles: ParticlePool::default(),
            wallpaper: WallpaperEngine::default(),
            springs: [Spring::micro(0.0); 16],
        }
    }
}

thread_local! {
    static STATE: RefCell<PhysicsState> = RefCell::new(PhysicsState::default());
}

// --- General UI Springs (16 slots) ---

#[no_mangle]
pub extern "C" fn spring_config(slot: usize, initial: f32, preset: u32) {
    if slot >= 16 {
        return;
    }
    let sp = match preset {
        0 => Spring::micro(initial),
        1 => Spring::sheet(initial),
        2 => Spring::card(initial),
        _ => Spring::list_item(initial),
    };
    STATE.with(|s| s.borrow_mut().springs[slot] = sp);
}

#[no_mangle]
pub extern "C" fn spring_set(slot: usize, target: f32) {
    if slot < 16 {
        STATE.with(|s| s.borrow_mut().springs[slot].target = target);
    }
}

#[no_mangle]
pub extern "C" fn spring_snap(slot: usize, value: f32) {
    if slot < 16 {
        STATE.with(|s| s.borrow_mut().springs[slot].snap(value));
    }
}

#[no_mangle]
pub extern "C" fn spring_get(slot: usize) -> f32 {
    if slot < 16 {
        STATE.with(|s| s.borrow().springs[slot].value)
    } else {
        0.0
    }
}

// --- Masonry Discovery Engine ---

#[no_mangle]
pub extern "C" fn masonry_clear() {
    STATE.with(|s| s.borrow_mut().masonry.clear());
}

#[no_mangle]
pub extern "C" fn masonry_push(aspect: f32, meta_h: f32, animate: u32) {
    STATE.with(|s| s.borrow_mut().masonry.push_item(aspect, meta_h, animate != 0));
}

#[no_mangle]
pub extern "C" fn masonry_layout(vw: f32, vh: f32, top_pad: f32) {
    STATE.with(|s| s.borrow_mut().masonry.layout(vw, vh, top_pad));
}

#[no_mangle]
pub extern "C" fn masonry_wheel(dy: f32) {
    STATE.with(|s| s.borrow_mut().masonry.scroll.wheel(dy));
}

#[no_mangle]
pub extern "C" fn masonry_drag(phase: u32, dy: f32, dt: f32) {
    STATE.with(|s| {
        let sc = &mut s.borrow_mut().masonry.scroll;
        match phase {
            0 => sc.drag_start(),
            1 => sc.drag_move(dy, dt),
            _ => sc.drag_end(),
        }
    });
}

#[no_mangle]
pub extern "C" fn masonry_scroll_to(y: f32, immediate: u32) {
    STATE.with(|s| s.borrow_mut().masonry.scroll.glide_to(y, immediate != 0));
}

#[no_mangle]
pub extern "C" fn masonry_scroll_y() -> f32 {
    STATE.with(|s| s.borrow().masonry.scroll.pos)
}

#[no_mangle]
pub extern "C" fn masonry_content_h() -> f32 {
    STATE.with(|s| s.borrow().masonry.content_h)
}

#[no_mangle]
pub extern "C" fn masonry_pointer(hovered: i32, pressed: i32) {
    STATE.with(|s| s.borrow_mut().masonry.set_pointer(hovered, pressed));
}

#[no_mangle]
pub extern "C" fn masonry_hit(px: f32, py: f32) -> i32 {
    STATE.with(|s| s.borrow().masonry.hit_test(px, py))
}

#[no_mangle]
pub extern "C" fn masonry_rects_ptr() -> *const f32 {
    STATE.with(|s| s.borrow().masonry.out_rects.as_ptr())
}

#[no_mangle]
pub extern "C" fn masonry_rects_len() -> usize {
    STATE.with(|s| s.borrow().masonry.out_rects.len())
}

#[no_mangle]
pub extern "C" fn masonry_vis_ptr() -> *const u32 {
    STATE.with(|s| s.borrow().masonry.visible.as_ptr())
}

#[no_mangle]
pub extern "C" fn masonry_vis_len() -> usize {
    STATE.with(|s| s.borrow().masonry.visible.len())
}

// --- Chat Bubble Engine ---

#[no_mangle]
pub extern "C" fn chat_clear() {
    STATE.with(|s| s.borrow_mut().chat.clear());
}

#[no_mangle]
pub extern "C" fn chat_push(
    is_out: u32,
    is_system: u32,
    grouped: u32,
    has_date: u32,
    bw: f32,
    bh: f32,
    animate: u32,
) {
    STATE.with(|s| {
        s.borrow_mut().chat.push(
            is_out != 0,
            is_system != 0,
            grouped != 0,
            has_date != 0,
            bw,
            bh,
            animate != 0,
        );
    });
}

#[no_mangle]
pub extern "C" fn chat_layout(vw: f32, vh: f32, stick_bottom: u32, immediate: u32) {
    STATE.with(|s| {
        s.borrow_mut()
            .chat
            .layout(vw, vh, stick_bottom != 0, immediate != 0);
    });
}

#[no_mangle]
pub extern "C" fn chat_wheel(dy: f32) {
    STATE.with(|s| s.borrow_mut().chat.scroll.wheel(dy));
}

#[no_mangle]
pub extern "C" fn chat_drag(phase: u32, dy: f32, dt: f32) {
    STATE.with(|s| {
        let sc = &mut s.borrow_mut().chat.scroll;
        match phase {
            0 => sc.drag_start(),
            1 => sc.drag_move(dy, dt),
            _ => sc.drag_end(),
        }
    });
}

#[no_mangle]
pub extern "C" fn chat_scroll_y() -> f32 {
    STATE.with(|s| s.borrow().chat.scroll.pos)
}

#[no_mangle]
pub extern "C" fn chat_max_scroll() -> f32 {
    STATE.with(|s| s.borrow().chat.scroll.max_scroll)
}

#[no_mangle]
pub extern "C" fn chat_scroll_to(y: f32, immediate: u32) {
    STATE.with(|s| s.borrow_mut().chat.scroll.glide_to(y, immediate != 0));
}

#[no_mangle]
pub extern "C" fn chat_hit(px: f32, py: f32) -> i32 {
    STATE.with(|s| s.borrow().chat.hit_test(px, py))
}

#[no_mangle]
pub extern "C" fn chat_rects_ptr() -> *const f32 {
    STATE.with(|s| s.borrow().chat.out_rects.as_ptr())
}

#[no_mangle]
pub extern "C" fn chat_rects_len() -> usize {
    STATE.with(|s| s.borrow().chat.out_rects.len())
}

#[no_mangle]
pub extern "C" fn chat_vis_ptr() -> *const u32 {
    STATE.with(|s| s.borrow().chat.visible.as_ptr())
}

#[no_mangle]
pub extern "C" fn chat_vis_len() -> usize {
    STATE.with(|s| s.borrow().chat.visible.len())
}

// --- Particles & Wallpaper ---

#[no_mangle]
pub extern "C" fn particles_burst(x: f32, y: f32, count: usize, kind: f32) {
    STATE.with(|s| s.borrow_mut().particles.burst(x, y, count, kind));
}

#[no_mangle]
pub extern "C" fn particles_ptr() -> *const f32 {
    STATE.with(|s| s.borrow().particles.out_buf.as_ptr())
}

#[no_mangle]
pub extern "C" fn particles_len() -> usize {
    STATE.with(|s| s.borrow().particles.out_buf.len())
}

#[no_mangle]
pub extern "C" fn wallpaper_palette(
    r0: f32, g0: f32, b0: f32,
    r1: f32, g1: f32, b1: f32,
    r2: f32, g2: f32, b2: f32,
    r3: f32, g3: f32, b3: f32,
) {
    STATE.with(|s| {
        s.borrow_mut()
            .wallpaper
            .set_palette([[r0, g0, b0], [r1, g1, b1], [r2, g2, b2], [r3, g3, b3]]);
    });
}

#[no_mangle]
pub extern "C" fn wallpaper_advance() {
    STATE.with(|s| s.borrow_mut().wallpaper.advance());
}

#[no_mangle]
pub extern "C" fn wallpaper_ptr() -> *const u8 {
    STATE.with(|s| s.borrow().wallpaper.rgba.as_ptr())
}

#[no_mangle]
pub extern "C" fn wallpaper_size() -> usize {
    WP_SIZE
}

#[no_mangle]
pub extern "C" fn wallpaper_version() -> u32 {
    STATE.with(|s| s.borrow().wallpaper.version)
}

#[no_mangle]
pub extern "C" fn phys_step(dt: f32, reduced_motion: u32) -> u32 {
    let rm = reduced_motion != 0;
    STATE.with(|s| {
        let mut st = s.borrow_mut();
        let mut mask = 0u32;
        if st.masonry.step(dt, rm) {
            mask |= 1;
        }
        if st.chat.step(dt, rm) {
            mask |= 2;
        }
        if st.particles.step(dt) {
            mask |= 4;
        }
        if st.wallpaper.step(dt, rm) {
            mask |= 8;
        }
        let mut sp_active = false;
        for sp in &mut st.springs {
            if rm {
                sp.snap(sp.target);
            } else {
                sp_active |= sp.step(dt);
            }
        }
        if sp_active {
            mask |= 16;
        }
        mask
    })
}
