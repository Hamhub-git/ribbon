//! Worker-only raw `extern "C"` WebAssembly bridge for Ribbon's MTProto 2.0 engine.
//!
//! Runs exclusively inside `mtproto.worker.ts` so heavy cryptography (MODP-2048 DH,
//! AES-256-IGE) and `serde_json` never block the main UI thread or first paint.
//! Main-thread layout & RK4 spring physics live in the separate tiny `physics-wasm` crate.

use std::cell::RefCell;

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

#[derive(Default)]
struct EngineState {
    client: Option<ClientSession>,
    loopback: Option<LoopbackRelay>,
    out_buf: Vec<u8>,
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
    SetScreenshotPolicy {
        chat_id: i64,
        allow_screenshots: bool,
        now_ms: u64,
    },
    NotifyScreenshotTaken {
        chat_id: i64,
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
                        allow_screenshots: sc.allow_screenshots,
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
            MtCmd::SetScreenshotPolicy {
                chat_id,
                allow_screenshots,
                now_ms,
            } => {
                let c = st.client.as_mut().ok_or("not initialized")?;
                let (f, w) = c
                    .set_screenshot_policy(chat_id, allow_screenshots, now_ms)
                    .map_err(|e| e.to_string())?;
                rep.frames_b64.push(b64_encode(&f));
                rep.events.push(ClientEvent::Wire(w));
            }
            MtCmd::NotifyScreenshotTaken { chat_id, now_ms } => {
                let c = st.client.as_mut().ok_or("not initialized")?;
                let (f, w) = c
                    .notify_screenshot_taken(chat_id, now_ms)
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
