//! Native Rust MTProto 2.0 WebSocket relay + encrypted cloud WAL + HTTP server
//! serving static Web/Wasm assets and dynamic Open Graph / Twitter Card preview pages
//! for X and Telegram link crawlers.

use std::collections::HashMap;
use std::fs::{File, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicI64, AtomicU64, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{SystemTime, UNIX_EPOCH};

use futures_util::{SinkExt, StreamExt};
use mtproto_core::cloud::CloudVault;
use mtproto_core::framing::FramingMode;
use mtproto_core::session::{ServerIncoming, ServerSession};
use mtproto_tl::TlObject;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::mpsc;
use tokio_tungstenite::tungstenite::Message;

type Tx = mpsc::UnboundedSender<(TlObject, bool)>;

struct Hub {
    clients: Mutex<HashMap<u64, Tx>>,
    vault: CloudVault,
    wal: Mutex<Option<File>>,
    cloud_records: AtomicUsize,
    next_msg_id: AtomicI64,
    next_post_id: AtomicI64,
    next_client_id: AtomicU64,
    dist_dir: PathBuf,
}

impl Hub {
    fn new(dist_dir: PathBuf, wal_path: Option<PathBuf>) -> Self {
        let secret = std::env::var("RIBBON_CLOUD_KEY")
            .unwrap_or_else(|_| "ribbon-dev-cloud-master-key-change-in-prod".to_string());
        let vault = CloudVault::from_master_secret(secret.as_bytes());
        let wal = wal_path.and_then(|p| {
            OpenOptions::new()
                .create(true)
                .append(true)
                .open(p)
                .ok()
        });
        Self {
            clients: Mutex::new(HashMap::new()),
            vault,
            wal: Mutex::new(wal),
            cloud_records: AtomicUsize::new(0),
            next_msg_id: AtomicI64::new(10_000),
            next_post_id: AtomicI64::new(2_000),
            next_client_id: AtomicU64::new(1),
            dist_dir,
        }
    }

    fn append_cloud_encrypted(&self, tl_bytes: &[u8]) {
        if let Ok(sealed) = self.vault.seal(tl_bytes) {
            if let Ok(mut guard) = self.wal.lock() {
                if let Some(ref mut f) = *guard {
                    let _ = f.write_all(&(sealed.len() as u32).to_le_bytes());
                    let _ = f.write_all(&sealed);
                    let _ = f.flush();
                }
            }
            self.cloud_records.fetch_add(1, Ordering::Relaxed);
        }
    }

    fn broadcast_others(&self, sender_id: u64, obj: TlObject) {
        if let Ok(guard) = self.clients.lock() {
            for (&cid, tx) in guard.iter() {
                if cid != sender_id {
                    let _ = tx.send((obj.clone(), false));
                }
            }
        }
    }

    fn client_count(&self) -> usize {
        self.clients.lock().map(|g| g.len()).unwrap_or(0)
    }
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

#[tokio::main]
async fn main() {
    let host = std::env::var("HOST").unwrap_or_else(|_| "127.0.0.1".to_string());
    let port = std::env::var("PORT").unwrap_or_else(|_| "8787".to_string());
    let dist = std::env::var("RIBBON_DIST").unwrap_or_else(|_| "web/dist".to_string());
    let wal_env = std::env::var("RIBBON_WAL").ok().map(PathBuf::from);
    let wal_path = wal_env.or_else(|| Some(PathBuf::from("ribbon-cloud.wal")));

    let hub = Arc::new(Hub::new(PathBuf::from(dist), wal_path));
    let addr = format!("{host}:{port}");
    let listener = TcpListener::bind(&addr).await.expect("bind tcp listener");
    println!("Ribbon MTProto 2.0 server listening on http://{addr}");
    println!("  WebSocket MTProto endpoint: ws://{addr}/mtproto");
    println!("  Static dist directory:      {}", hub.dist_dir.display());
    println!("  1v1 Secret Chats:           STRICTLY BLIND RELAY (zero cloud plaintext)");

    loop {
        match listener.accept().await {
            Ok((stream, _)) => {
                let h = Arc::clone(&hub);
                tokio::spawn(async move {
                    handle_connection(stream, h).await;
                });
            }
            Err(e) => eprintln!("accept error: {e}"),
        }
    }
}

async fn handle_connection(stream: TcpStream, hub: Arc<Hub>) {
    let mut peek_buf = [0u8; 2048];
    let n = match stream.peek(&mut peek_buf).await {
        Ok(n) if n > 0 => n,
        _ => return,
    };
    let head = String::from_utf8_lossy(&peek_buf[..n]);
    let head_lower = head.to_ascii_lowercase();
    let is_ws = head.starts_with("GET /mtproto")
        && head_lower.contains("upgrade: websocket")
        && head_lower.contains("connection:")
        && head_lower.contains("upgrade");

    if is_ws {
        handle_ws(stream, hub).await;
    } else {
        handle_http(stream, hub).await;
    }
}

async fn handle_ws(stream: TcpStream, hub: Arc<Hub>) {
    let ws = match tokio_tungstenite::accept_async(stream).await {
        Ok(ws) => ws,
        Err(_) => return,
    };
    let client_id = hub.next_client_id.fetch_add(1, Ordering::Relaxed);
    let (mut sink, mut source) = ws.split();
    let (tx, mut rx) = mpsc::unbounded_channel::<(TlObject, bool)>();
    if let Ok(mut g) = hub.clients.lock() {
        g.insert(client_id, tx.clone());
    }

    let mut session = match ServerSession::new(FramingMode::Intermediate) {
        Ok(s) => s,
        Err(_) => return,
    };

    loop {
        tokio::select! {
            maybe_out = rx.recv() => {
                match maybe_out {
                    Some((obj, is_resp)) if session.ready => {
                        if let Ok(frame) = session.pack_tl(&obj, is_resp, now_ms()) {
                            if sink.send(Message::Binary(frame.into())).await.is_err() {
                                break;
                            }
                        }
                    }
                    None => break,
                    _ => {}
                }
            }
            maybe_in = source.next() => {
                let msg = match maybe_in {
                    Some(Ok(m)) => m,
                    _ => break,
                };
                match msg {
                    Message::Binary(data) => {
                        let ts = now_ms();
                        let date = (ts / 1000) as i32;
                        match session.decode_incoming(&data, ts) {
                            Ok(ServerIncoming::HandshakeReply(frame)) => {
                                if sink.send(Message::Binary(frame.into())).await.is_err() {
                                    break;
                                }
                            }
                            Ok(ServerIncoming::Message { msg_id, obj }) => {
                                match obj {
                                    TlObject::Ping { ping_id } => {
                                        let _ = tx.send((TlObject::Pong { msg_id, ping_id }, true));
                                    }
                                    TlObject::CloudSendMessage { peer_id, random_id, sender, text, reply_to } => {
                                        let smid = hub.next_msg_id.fetch_add(1, Ordering::Relaxed);
                                        let update = TlObject::CloudNewMessage {
                                            server_msg_id: smid,
                                            peer_id,
                                            sender,
                                            text,
                                            date,
                                            reply_to,
                                        };
                                        hub.append_cloud_encrypted(&update.encode());
                                        let _ = tx.send((TlObject::CloudMessageAck {
                                            random_id,
                                            server_msg_id: smid,
                                            peer_id,
                                            date,
                                        }, true));
                                        hub.broadcast_others(client_id, update);
                                    }
                                    TlObject::CloudCreatePost { random_id, author, handle, title, caption, tag, palette, aspect } => {
                                        let pid = hub.next_post_id.fetch_add(1, Ordering::Relaxed);
                                        let rec = TlObject::CloudCreatePost {
                                            random_id: pid,
                                            author,
                                            handle,
                                            title,
                                            caption,
                                            tag,
                                            palette,
                                            aspect,
                                        };
                                        hub.append_cloud_encrypted(&rec.encode());
                                        let _ = tx.send((TlObject::CloudPostAck {
                                            random_id,
                                            post_id: pid,
                                            date,
                                        }, true));
                                    }
                                    // 1v1 Secret Chat: server acts strictly as a blind relay.
                                    TlObject::SecretRequestEncryption { .. }
                                    | TlObject::SecretAcceptEncryption { .. } => {
                                        hub.broadcast_others(client_id, obj);
                                    }
                                    TlObject::SecretSendEncrypted { chat_id, random_id, key_fingerprint, encrypted_data } => {
                                        let _ = tx.send((TlObject::SecretMessageAck {
                                            random_id,
                                            chat_id,
                                            date,
                                        }, true));
                                        hub.broadcast_others(client_id, TlObject::SecretNewEncrypted {
                                            chat_id,
                                            random_id,
                                            key_fingerprint,
                                            date,
                                            encrypted_data,
                                        });
                                    }
                                    _ => {}
                                }
                            }
                            Err(_) => break,
                        }
                    }
                    Message::Close(_) => break,
                    Message::Ping(p) => {
                        let _ = sink.send(Message::Pong(p)).await;
                    }
                    _ => {}
                }
            }
        }
    }

    if let Ok(mut g) = hub.clients.lock() {
        g.remove(&client_id);
    }
}

async fn handle_http(mut stream: TcpStream, hub: Arc<Hub>) {
    let mut buf = [0u8; 4096];
    let n = match stream.read(&mut buf).await {
        Ok(n) if n > 0 => n,
        _ => return,
    };
    // Privacy-by-design: never log client IP addresses, User-Agent, or message payloads.
    let req = String::from_utf8_lossy(&buf[..n]);
    let mut lines = req.lines();
    let first_line = lines.next().unwrap_or("");
    let method = first_line.split_whitespace().next().unwrap_or("GET");
    let raw_path = first_line.split_whitespace().nth(1).unwrap_or("/");
    let (path_only, query) = raw_path.split_once('?').unwrap_or((raw_path, ""));

    let mut accept_gzip = false;
    let mut if_none_match: Option<&str> = None;
    for line in lines {
        if let Some((k, v)) = line.split_once(':') {
            let kl = k.trim();
            if kl.eq_ignore_ascii_case("accept-encoding") {
                accept_gzip = v.to_ascii_lowercase().contains("gzip");
            } else if kl.eq_ignore_ascii_case("if-none-match") {
                if_none_match = Some(v.trim());
            }
        }
    }

    if path_only == "/health" {
        let body = format!(
            "{{\"ok\":true,\"protocol\":\"MTProto 2.0\",\"clients\":{},\"cloud_records\":{}}}",
            hub.client_count(),
            hub.cloud_records.load(Ordering::Relaxed)
        );
        write_response(&mut stream, "200 OK", "application/json; charset=utf-8", "no-store", None, None, method != "HEAD", body.as_bytes()).await;
        return;
    }

    if path_only == "/privacy" {
        let html = PRIVACY_HTML;
        write_response(&mut stream, "200 OK", "text/html; charset=utf-8", "public, max-age=300", None, None, method != "HEAD", html.as_bytes()).await;
        return;
    }

    // Dynamic Open Graph / Twitter Card preview for X & Telegram crawlers
    if let Some(code) = path_only.strip_prefix("/invite/").or_else(|| path_only.strip_prefix("/p/")) {
        let safe_code: String = code
            .chars()
            .filter(|c| c.is_ascii_alphanumeric() || *c == '_' || *c == '-')
            .take(32)
            .collect();
        let is_post = path_only.starts_with("/p/");
        let title = if is_post {
            format!("Ribbon · 灵感分享 #{safe_code}")
        } else {
            format!("受邀加入 Ribbon · 丝带社区 ({safe_code})")
        };
        let desc = "极速 MTProto 2.0 + Rust/Wasm 伪娘穿搭、妆教与 Cosplay 社区；0 第三方埋点，云端加密频道，1v1 私密聊天默认端到端加密（E2EE）。";
        let redirect = if is_post {
            format!("/?post={safe_code}")
        } else {
            format!("/?invite={safe_code}")
        };
        let html = format!(
            "<!doctype html><html lang=\"zh-CN\"><head><meta charset=\"utf-8\">\
             <meta name=\"referrer\" content=\"no-referrer\">\
             <title>{title}</title>\
             <meta name=\"description\" content=\"{desc}\">\
             <meta property=\"og:type\" content=\"website\">\
             <meta property=\"og:title\" content=\"{title}\">\
             <meta property=\"og:description\" content=\"{desc}\">\
             <meta property=\"og:image\" content=\"/og-cover.svg\">\
             <meta name=\"twitter:card\" content=\"summary_large_image\">\
             <meta name=\"twitter:title\" content=\"{title}\">\
             <meta name=\"twitter:description\" content=\"{desc}\">\
             <meta name=\"twitter:image\" content=\"/og-cover.svg\">\
             <meta http-equiv=\"refresh\" content=\"0;url={redirect}\">\
             </head><body><a href=\"{redirect}\">打开 Ribbon</a> · <a href=\"/privacy\">隐私政策</a></body></html>"
        );
        write_response(&mut stream, "200 OK", "text/html; charset=utf-8", "public, max-age=120", None, None, method != "HEAD", html.as_bytes()).await;
        return;
    }

    let rel = if path_only == "/" {
        "index.html"
    } else {
        path_only.trim_start_matches('/')
    };
    if rel.contains("..") || rel.ends_with(".gz") {
        write_response(&mut stream, "403 Forbidden", "text/plain", "no-store", None, None, method != "HEAD", b"forbidden").await;
        return;
    }

    let candidate = hub.dist_dir.join(rel);
    let target = if candidate.is_file() {
        candidate
    } else {
        hub.dist_dir.join("index.html")
    };

    let ext = target.extension().and_then(|e| e.to_str()).unwrap_or("");
    let file_name = target.file_name().and_then(|e| e.to_str()).unwrap_or("");
    let is_immutable = file_name.starts_with("chunk-")
        || (query.contains("v=") && matches!(ext, "js" | "wasm" | "svg"));
    let cache = if file_name == "index.html" || file_name == "sw.js" {
        "no-cache"
    } else if is_immutable {
        "public, max-age=31536000, immutable"
    } else {
        "no-cache"
    };

    // Prefer pre-compressed `.gz` sidecar built by `web/build.mjs` (zero extra Rust crates).
    let gz_candidate = PathBuf::from(format!("{}.gz", target.display()));
    let use_gzip = accept_gzip && gz_candidate.is_file();
    let serve_path = if use_gzip { &gz_candidate } else { &target };

    let etag = std::fs::metadata(serve_path)
        .ok()
        .map(|m| {
            let mtime = m
                .modified()
                .ok()
                .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                .map(|d| d.as_secs())
                .unwrap_or(0);
            let enc_tag = if use_gzip { "g" } else { "r" };
            format!("W/\"{}-{}-{enc_tag}\"", m.len(), mtime)
        });

    if let (Some(req_etag), Some(cur_etag)) = (if_none_match, etag.as_deref()) {
        if req_etag == cur_etag || req_etag == "*" {
            write_response(
                &mut stream,
                "304 Not Modified",
                mime_for(&target),
                cache,
                if use_gzip { Some("gzip") } else { None },
                Some(cur_etag),
                false,
                &[],
            )
            .await;
            return;
        }
    }

    let read_path = serve_path.clone();
    let read_res = tokio::task::spawn_blocking(move || std::fs::read(read_path))
        .await
        .unwrap_or_else(|e| Err(std::io::Error::other(e)));
    match read_res {
        Ok(bytes) => {
            write_response(
                &mut stream,
                "200 OK",
                mime_for(&target),
                cache,
                if use_gzip { Some("gzip") } else { None },
                etag.as_deref(),
                method != "HEAD",
                &bytes,
            )
            .await;
        }
        Err(_) => {
            write_response(
                &mut stream,
                "404 Not Found",
                "text/plain; charset=utf-8",
                "no-store",
                None,
                None,
                method != "HEAD",
                b"Run `npm run build` first to generate web/dist.",
            )
            .await;
        }
    }
}

fn mime_for(path: &Path) -> &'static str {
    match path.extension().and_then(|e| e.to_str()).unwrap_or("") {
        "html" => "text/html; charset=utf-8",
        "js" | "mjs" => "text/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "wasm" => "application/wasm",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "ico" => "image/x-icon",
        "json" | "webmanifest" => "application/manifest+json; charset=utf-8",
        _ => "application/octet-stream",
    }
}

#[allow(clippy::too_many_arguments)]
async fn write_response(
    stream: &mut TcpStream,
    status: &str,
    content_type: &str,
    cache: &str,
    encoding: Option<&str>,
    etag: Option<&str>,
    send_body: bool,
    body: &[u8],
) {
    let mut header = format!(
        "HTTP/1.1 {status}\r\n\
         Content-Type: {content_type}\r\n\
         Content-Length: {}\r\n\
         Cache-Control: {cache}\r\n\
         Vary: Accept-Encoding\r\n\
         X-Content-Type-Options: nosniff\r\n\
         Referrer-Policy: no-referrer\r\n\
         Permissions-Policy: camera=(), microphone=(), geolocation=(), interest-cohort=(), browsing-topics=()\r\n\
         Cross-Origin-Opener-Policy: same-origin\r\n\
         Content-Security-Policy: frame-ancestors 'self' https://web.telegram.org https://*.telegram.org\r\n",
        body.len()
    );
    if let Some(enc) = encoding {
        header.push_str(&format!("Content-Encoding: {enc}\r\n"));
    }
    if let Some(tag) = etag {
        header.push_str(&format!("ETag: {tag}\r\n"));
    }
    header.push_str("Connection: close\r\n\r\n");
    let _ = stream.write_all(header.as_bytes()).await;
    if send_body && !body.is_empty() {
        let _ = stream.write_all(body).await;
    }
    let _ = stream.shutdown().await;
}

const PRIVACY_HTML: &str = r#"<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="no-referrer"><title>隐私政策 · Ribbon 丝带社区</title><style>body{font-family:-apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif;max-width:740px;margin:40px auto;padding:0 20px;line-height:1.7;color:#1c1620;background:#fdfbfc}h1,h2{letter-spacing:-.02em}a{color:#e84c88}code{background:#f3ebf0;padding:2px 6px;border-radius:6px}ul{padding-left:20px}</style></head><body><h1>Ribbon 隐私政策（v1.0 · 2026-12-19）</h1><p>Ribbon 以 <strong>Telegram 级隐私最小化</strong> 为基础：不出售数据、不投放行为广告、不接入任何第三方埋点 SDK，<code>document.cookie</code> 默认为空（0 个追踪 Cookie）。</p><h2>1. 我们不收集的数据</h2><ul><li>手机号、实名证件、通讯录、精准定位（GPS）、设备 IMEI/IDFA、广告标识符。</li><li>第三方追踪 Cookie 或跨站行为埋点；服务端不记录客户端 IP 与 User-Agent 访问日志。</li><li>1v1 私密聊天明文及本地 DH 会话密钥。</li></ul><h2>2. 仅存本机的数据</h2><ul><li><code>localStorage</code>：仅存主题 <code>rb_theme</code>、同意记录（仅精确到日期）<code>rb_consent_v1</code>、数据最小化开关 <code>rb_privacy_v1</code>。</li><li><code>IndexedDB (ribbon_local_v1)</code>：离线缓存、乐观发送队列、用户本地上传并已剥离 EXIF/GPS 的图片、仅存本机的 1v1 E2EE 聊天记录（开启无痕模式后不落盘）。</li><li>可选本地性能统计（INP/FPS/绘制耗时）：默认关闭，开启后仅留存内存，不上传任何服务器。</li></ul><h2>3. 云端加密与 1v1 默认 E2EE</h2><p>公开频道、群组与帖子采用 MTProto 2.0 传输加密及服务端 AES-256-IGE + HMAC-SHA256 静态加密以支持多端同步。1v1 私密聊天默认启用独立 MODP-2048 DH + 双层 AES-256-IGE 端到端加密（支持 12×12 视觉指纹、PFS 每 100 条轮换、阅后即焚 TTL），服务端严格盲中继密文。</p><h2>4. 你的权利</h2><p>在应用内打开 <a href="/?page=privacy">隐私与数据安全</a> 即可随时修改 Cookie/埋点偏好、开启无痕模式、设置本地保留期限、一键导出个人数据 JSON（不含私钥），或彻底抹除全部本地数据。</p><p><a href="/">← 返回 Ribbon 丝带社区</a></p></body></html>"#;
