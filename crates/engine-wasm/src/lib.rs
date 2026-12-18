//! Raw `extern "C"` WebAssembly bridge for Ribbon — zero `wasm-bindgen` glue overhead.
//!
//! - On the **main thread**, drives `layout-physics` (masonry, chat bubbles, RK4 springs,
//!   particles, 4-color gradient wallpaper) via zero-copy `Float32Array` / `Uint8ClampedArray`.
//! - Inside the **Web Worker**, drives `mtproto-core` (`ClientSession` + embedded
//!   `LoopbackRelay` for offline/GitHub Pages mode).

use std::cell::RefCell;

use layout_physics::{ChatEngine, MasonryEngine, ParticlePool, Spring, WallpaperEngine, WP_SIZE};
use mtproto_core::framing::FramingMode;
use mtproto_core::session::{ClientEvent, ClientSession, LoopbackRelay};
use mtproto_tl::TlObject;
use serde::{Deserialize, Serialize};

#[cfg(target_arch = "wasm32")]
mod wasm_rng {
    #[link(wasm_import_module = "env")]
    extern "C" {
        fn js_get_random(ptr: *mut u8, len: usize);
    }
    fn custom_getrandom(dest: &mut [u8]) -> Result<(), getrandom::Error> {
        // SAFETY: host JS fills `dest` via Web Crypto `crypto.getRandomValues`.
        unsafe {
            js_get_random(dest.as_mut_ptr(), dest.len());
        }
        Ok(())
    }
    getrandom::register_custom_getrandom!(custom_getrandom);
}

struct EngineState {
    masonry: MasonryEngine,
    chat: ChatEngine,
    particles: ParticlePool,
    wallpaper: WallpaperEngine,
    springs: [Spring; 16],
    client: Option<ClientSession>,
    loopback: Option<LoopbackRelay>,
    out_buf: Vec<u8>,
}

impl Default for EngineState {
    fn default() -> Self {
        Self {
            masonry: MasonryEngine::default(),
            chat: ChatEngine::default(),
            particles: ParticlePool::default(),
            wallpaper: WallpaperEngine::default(),
            springs: [Spring::micro(0.0); 16],
            client: None,
            loopback: None,
            out_buf: Vec::new(),
        }
    }
}

thread_local! {
    static STATE: RefCell<EngineState> = RefCell::new(EngineState::default());
}

// --- Memory management ---

#[no_mangle]
pub extern "C" fn alloc(len: usize) -> *mut u8 {
    let mut buf = Vec::<u8>::with_capacity(len);
    let ptr = buf.as_mut_ptr();
    std::mem::forget(buf);
    ptr
}

#[no_mangle]
pub unsafe extern "C" fn dealloc(ptr: *mut u8, len: usize) {
    let _ = Vec::from_raw_parts(ptr, 0, len);
}

#[no_mangle]
pub extern "C" fn out_ptr() -> *const u8 {
    STATE.with(|s| s.borrow().out_buf.as_ptr())
}

#[no_mangle]
pub extern "C" fn out_len() -> usize {
    STATE.with(|s| s.borrow().out_buf.len())
}

// --- General UI Springs (16 slots: modals, drawers, tab indicator, FAB, etc.) ---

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
    r0: f32,
    g0: f32,
    b0: f32,
    r1: f32,
    g1: f32,
    b1: f32,
    r2: f32,
    g2: f32,
    b2: f32,
    r3: f32,
    g3: f32,
    b3: f32,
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

/// Steps all physics subsystems. Returns bitmask of active subsystems (0 = can sleep rAF!).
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

// --- MTProto 2.0 JSON RPC command channel (runs in Web Worker) ---

#[derive(Deserialize)]
#[serde(tag = "cmd")]
enum MtCmd {
    Init { with_loopback: bool },
    StartHandshake { now_ms: u64 },
    Ping { ping_id: i64, now_ms: u64 },
    SendCloud {
        peer_id: i64,
        random_id: String,
        sender: String,
        text: String,
        reply_to: String,
        now_ms: u64,
    },
    CreatePost {
        random_id: String,
        author: String,
        handle: String,
        title: String,
        caption: String,
        tag: String,
        palette: i32,
        aspect: i32,
        now_ms: u64,
    },
    InitSecret { chat_id: i64, now_ms: u64 },
    SendSecret {
        chat_id: i64,
        random_id: String,
        text: String,
        now_ms: u64,
    },
    RekeySecret { chat_id: i64, now_ms: u64 },
    SetSecretTtl {
        chat_id: i64,
        ttl_seconds: i32,
        now_ms: u64,
    },
    OnFrame { frame_b64: String, now_ms: u64 },
    LoopbackHandle { frame_b64: String, now_ms: u64 },
}

#[derive(Serialize)]
struct DelayedFrame {
    delay_ms: u64,
    frame_b64: String,
}

#[derive(Serialize, Default)]
struct MtReply {
    ok: bool,
    error: Option<String>,
    frames_b64: Vec<String>,
    delayed: Option<DelayedFrame>,
    events: Vec<ClientEvent>,
    ciphertext_hex: Option<String>,
    cloud_records: usize,
}

fn b64_encode(input: &[u8]) -> String {
    const TBL: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity((input.len() + 2) / 3 * 4);
    for chunk in input.chunks(3) {
        let b0 = chunk[0] as u32;
        let b1 = if chunk.len() > 1 { chunk[1] as u32 } else { 0 };
        let b2 = if chunk.len() > 2 { chunk[2] as u32 } else { 0 };
        let n = (b0 << 16) | (b1 << 8) | b2;
        out.push(TBL[((n >> 18) & 63) as usize] as char);
        out.push(TBL[((n >> 12) & 63) as usize] as char);
        out.push(if chunk.len() > 1 {
            TBL[((n >> 6) & 63) as usize] as char
        } else {
            '='
        });
        out.push(if chunk.len() > 2 {
            TBL[(n & 63) as usize] as char
        } else {
            '='
        });
    }
    out
}

fn b64_decode(s: &str) -> Result<Vec<u8>, &'static str> {
    let val = |c: u8| -> Option<u32> {
        match c {
            b'A'..=b'Z' => Some((c - b'A') as u32),
            b'a'..=b'z' => Some((c - b'a' + 26) as u32),
            b'0'..=b'9' => Some((c - b'0' + 52) as u32),
            b'+' => Some(62),
            b'/' => Some(63),
            _ => None,
        }
    };
    let bytes: Vec<u8> = s.bytes().filter(|b| !b.is_ascii_whitespace()).collect();
    if bytes.len() % 4 != 0 {
        return Err("invalid base64 length");
    }
    let mut out = Vec::with_capacity(bytes.len() / 4 * 3);
    for chunk in bytes.chunks_exact(4) {
        let a = val(chunk[0]).ok_or("bad base64")?;
        let b = val(chunk[1]).ok_or("bad base64")?;
        out.push(((a << 2) | (b >> 4)) as u8);
        if chunk[2] != b'=' {
            let c = val(chunk[2]).ok_or("bad base64")?;
            out.push((((b & 15) << 4) | (c >> 2)) as u8);
            if chunk[3] != b'=' {
                let d = val(chunk[3]).ok_or("bad base64")?;
                out.push((((c & 3) << 6) | d) as u8);
            }
        }
    }
    Ok(out)
}

fn parse_i64(s: &str) -> i64 {
    s.parse::<i64>().unwrap_or(0)
}

#[no_mangle]
pub unsafe extern "C" fn mt_dispatch(ptr: *const u8, len: usize) -> usize {
    let slice = std::slice::from_raw_parts(ptr, len);
    let reply = match serde_json::from_slice::<MtCmd>(slice) {
        Ok(cmd) => STATE.with(|s| handle_cmd(&mut s.borrow_mut(), cmd)),
        Err(e) => MtReply {
            ok: false,
            error: Some(e.to_string()),
            ..Default::default()
        },
    };
    let encoded = serde_json::to_vec(&reply).unwrap_or_default();
    let n = encoded.len();
    STATE.with(|s| s.borrow_mut().out_buf = encoded);
    n
}

fn handle_cmd(st: &mut EngineState, cmd: MtCmd) -> MtReply {
    let mut rep = MtReply {
        ok: true,
        ..Default::default()
    };
    let res: Result<(), String> = (|| {
        match cmd {
            MtCmd::Init { with_loopback } => {
                st.client = Some(
                    ClientSession::new(FramingMode::Intermediate).map_err(|e| e.to_string())?,
                );
                st.loopback = if with_loopback {
                    Some(LoopbackRelay::new(FramingMode::Intermediate).map_err(|e| e.to_string())?)
                } else {
                    None
                };
            }
            MtCmd::StartHandshake { now_ms } => {
                let c = st.client.as_mut().ok_or("not initialized")?;
                let (f, w) = c.start_handshake(now_ms).map_err(|e| e.to_string())?;
                rep.frames_b64.push(b64_encode(&f));
                rep.events.push(ClientEvent::Wire(w));
            }
            MtCmd::Ping { ping_id, now_ms } => {
                let c = st.client.as_mut().ok_or("not initialized")?;
                let (f, w) = c
                    .pack_tl(&TlObject::Ping { ping_id }, now_ms)
                    .map_err(|e| e.to_string())?;
                rep.frames_b64.push(b64_encode(&f));
                rep.events.push(ClientEvent::Wire(w));
            }
            MtCmd::SendCloud {
                peer_id,
                random_id,
                sender,
                text,
                reply_to,
                now_ms,
            } => {
                let c = st.client.as_mut().ok_or("not initialized")?;
                let obj = TlObject::CloudSendMessage {
                    peer_id,
                    random_id: parse_i64(&random_id),
                    sender,
                    text,
                    reply_to: parse_i64(&reply_to),
                };
                let (f, w) = c.pack_tl(&obj, now_ms).map_err(|e| e.to_string())?;
                rep.frames_b64.push(b64_encode(&f));
                rep.events.push(ClientEvent::Wire(w));
            }
            MtCmd::CreatePost {
                random_id,
                author,
                handle,
                title,
                caption,
                tag,
                palette,
                aspect,
                now_ms,
            } => {
                let c = st.client.as_mut().ok_or("not initialized")?;
                let obj = TlObject::CloudCreatePost {
                    random_id: parse_i64(&random_id),
                    author,
                    handle,
                    title,
                    caption,
                    tag,
                    palette,
                    aspect,
                };
                let (f, w) = c.pack_tl(&obj, now_ms).map_err(|e| e.to_string())?;
                rep.frames_b64.push(b64_encode(&f));
                rep.events.push(ClientEvent::Wire(w));
            }
            MtCmd::InitSecret { chat_id, now_ms } => {
                let c = st.client.as_mut().ok_or("not initialized")?;
                if c.secret_chats.get(&chat_id).map(|s| s.active).unwrap_or(false) {
                    let sc = c.secret_chats.get(&chat_id).unwrap();
                    rep.events.push(ClientEvent::SecretReady {
                        chat_id,
                        fingerprint_hex: format!("{:016x}", sc.fingerprint as u64),
                        identicon_hex: mtproto_core::to_hex(&sc.identicon()[0..36]),
                        rekey_count: sc.rekey_count,
                        messages_since_rekey: sc.messages_since_rekey,
                        ttl_seconds: sc.ttl_seconds,
                    });
                } else {
                    let (f, w) = c
                        .initiate_secret_chat(chat_id, now_ms)
                        .map_err(|e| e.to_string())?;
                    rep.frames_b64.push(b64_encode(&f));
                    rep.events.push(ClientEvent::Wire(w));
                }
            }
            MtCmd::SendSecret {
                chat_id,
                random_id,
                text,
                now_ms,
            } => {
                let c = st.client.as_mut().ok_or("not initialized")?;
                let (f, w, ct_hex) = c
                    .send_secret_text(chat_id, parse_i64(&random_id), text, now_ms)
                    .map_err(|e| e.to_string())?;
                rep.frames_b64.push(b64_encode(&f));
                rep.events.push(ClientEvent::Wire(w));
                rep.ciphertext_hex = Some(ct_hex);
            }
            MtCmd::RekeySecret { chat_id, now_ms } => {
                let c = st.client.as_mut().ok_or("not initialized")?;
                let (f, w) = c.trigger_rekey(chat_id, now_ms).map_err(|e| e.to_string())?;
                rep.frames_b64.push(b64_encode(&f));
                rep.events.push(ClientEvent::Wire(w));
            }
            MtCmd::SetSecretTtl {
                chat_id,
                ttl_seconds,
                now_ms,
            } => {
                let c = st.client.as_mut().ok_or("not initialized")?;
                let (f, w) = c
                    .set_secret_ttl(chat_id, ttl_seconds, now_ms)
                    .map_err(|e| e.to_string())?;
                rep.frames_b64.push(b64_encode(&f));
                rep.events.push(ClientEvent::Wire(w));
            }
            MtCmd::OnFrame { frame_b64, now_ms } => {
                let raw = b64_decode(&frame_b64).map_err(|e| e.to_string())?;
                let c = st.client.as_mut().ok_or("not initialized")?;
                let (out, evs) = c.on_frame(&raw, now_ms).map_err(|e| e.to_string())?;
                for f in out {
                    rep.frames_b64.push(b64_encode(&f));
                }
                rep.events.extend(evs);
            }
            MtCmd::LoopbackHandle { frame_b64, now_ms } => {
                let raw = b64_decode(&frame_b64).map_err(|e| e.to_string())?;
                let lb = st.loopback.as_mut().ok_or("loopback disabled")?;
                let (imm, delayed) = lb.handle_frame(&raw, now_ms).map_err(|e| e.to_string())?;
                for f in imm {
                    rep.frames_b64.push(b64_encode(&f));
                }
                if let Some((delay_ms, df)) = delayed {
                    rep.delayed = Some(DelayedFrame {
                        delay_ms,
                        frame_b64: b64_encode(&df),
                    });
                }
                rep.cloud_records = lb.cloud_records.len();
            }
        }
        Ok(())
    })();
    if let Err(e) = res {
        rep.ok = false;
        rep.error = Some(e);
    }
    rep
}
