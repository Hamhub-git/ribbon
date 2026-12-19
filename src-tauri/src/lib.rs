use mtproto_core::dh::{key_fingerprint, DhKeyPair};
use mtproto_core::to_hex;
use serde::Serialize;

#[derive(Serialize)]
struct NativeEngineInfo {
    runtime: &'static str,
    arch: &'static str,
    os: &'static str,
    protocol: &'static str,
    dh_sample_fingerprint: String,
}

#[tauri::command]
fn native_engine_info() -> NativeEngineInfo {
    let fp = DhKeyPair::generate()
        .map(|kp| format!("{:016x}", key_fingerprint(&kp.public_bytes) as u64))
        .unwrap_or_else(|_| "unavailable".into());
    NativeEngineInfo {
        runtime: "Rust + Tauri 2 (Zero Electron)",
        arch: std::env::consts::ARCH,
        os: std::env::consts::OS,
        protocol: "MTProto 2.0 + TL (AES-256-IGE / MODP-2048)",
        dh_sample_fingerprint: fp,
    }
}

#[tauri::command]
fn native_tl_benchmark(iterations: u32) -> String {
    let n = iterations.clamp(100, 100_000);
    let obj = mtproto_tl::TlObject::CloudSendMessage {
        peer_id: -1001,
        random_id: 123456,
        sender: "Ribbon".into(),
        text: "Hello native Rust TL codec".into(),
        reply_to: 0,
    };
    let start = std::time::Instant::now();
    let mut last = Vec::new();
    for _ in 0..n {
        let bytes = obj.encode();
        let _ = mtproto_tl::TlObject::decode(&bytes);
        last = bytes;
    }
    let elapsed_us = start.elapsed().as_micros();
    format!(
        "{n} TL round-trips in {:.2}ms (sample: {})",
        elapsed_us as f64 / 1000.0,
        to_hex(&last[..last.len().min(12)])
    )
}

#[tauri::command]
fn set_content_protected(_window: tauri::Window, _protected: bool) -> Result<(), String> {
    #[cfg(desktop)]
    {
        _window
            .set_content_protected(_protected)
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            native_engine_info,
            native_tl_benchmark,
            set_content_protected
        ])
        .run(tauri::generate_context!())
        .expect("error while running Ribbon Tauri application");
}
