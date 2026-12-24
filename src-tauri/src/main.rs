// Prevents additional console window on Windows in release builds.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::fs;
use std::io::{Read, Write};
use std::net::TcpStream;
use std::path::Path;
use std::process::Command;
use std::time::Duration;

fn file_name_of(path: &str) -> String {
    Path::new(path)
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| path.to_string())
}

fn read_file_triplet(path: &str) -> Option<Vec<String>> {
    let trimmed = path.trim();
    if trimmed.is_empty() {
        return None;
    }
    let content = fs::read_to_string(trimmed).ok()?;
    Some(vec![file_name_of(trimmed), trimmed.to_string(), content])
}

/// Returns files passed on the command line or via OS double-click association.
/// Each entry is a 3-element array: [file_name, full_path, utf8_content].
#[tauri::command]
fn get_launch_files() -> Vec<Vec<String>> {
    let mut results = Vec::new();
    for arg in std::env::args().skip(1) {
        if arg.starts_with('-') {
            continue;
        }
        let lower = arg.to_lowercase();
        if lower.ends_with(".asm")
            || lower.ends_with(".s")
            || lower.ends_with(".nasm")
            || lower.ends_with(".inc")
            || lower.ends_with(".x64proj")
        {
            if let Some(triplet) = read_file_triplet(&arg) {
                results.push(triplet);
            }
        }
    }
    results
}

fn run_native_open_dialog() -> Option<String> {
    #[cfg(target_os = "windows")]
    {
        let script = r#"Add-Type -AssemblyName System.Windows.Forms; $f = New-Object System.Windows.Forms.OpenFileDialog; $f.Filter = 'Assembly & Projects (*.asm;*.s;*.nasm;*.inc;*.x64proj)|*.asm;*.s;*.nasm;*.inc;*.x64proj|All files (*.*)|*.*'; if ($f.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) { Write-Output $f.FileName }"#;
        let out = Command::new("powershell")
            .args(["-NoProfile", "-STA", "-Command", script])
            .output()
            .ok()?;
        if !out.status.success() {
            return None;
        }
        let p = String::from_utf8_lossy(&out.stdout).trim().to_string();
        return if p.is_empty() { None } else { Some(p) };
    }

    #[cfg(target_os = "macos")]
    {
        let out = Command::new("osascript")
            .args([
                "-e",
                r#"POSIX path of (choose file with prompt "Open Assembly or Project File")"#,
            ])
            .output()
            .ok()?;
        if !out.status.success() {
            return None;
        }
        let p = String::from_utf8_lossy(&out.stdout).trim().to_string();
        return if p.is_empty() { None } else { Some(p) };
    }

    #[cfg(target_os = "linux")]
    {
        if let Ok(out) = Command::new("zenity")
            .args([
                "--file-selection",
                "--title=Open Assembly or Project File",
                "--file-filter=Assembly & Projects | *.asm *.s *.nasm *.inc *.x64proj",
                "--file-filter=All files | *",
            ])
            .output()
        {
            if out.status.success() {
                let p = String::from_utf8_lossy(&out.stdout).trim().to_string();
                if !p.is_empty() {
                    return Some(p);
                }
            } else {
                return None;
            }
        }
        let out = Command::new("kdialog")
            .args([
                "--getopenfilename",
                ".",
                "*.asm *.s *.nasm *.inc *.x64proj|Assembly & Projects",
            ])
            .output()
            .ok()?;
        if !out.status.success() {
            return None;
        }
        let p = String::from_utf8_lossy(&out.stdout).trim().to_string();
        return if p.is_empty() { None } else { Some(p) };
    }

    #[allow(unreachable_code)]
    None
}

fn run_native_save_dialog(default_name: &str) -> Option<String> {
    let safe_name = default_name
        .replace('"', "")
        .replace('\'', "")
        .replace('\n', "");

    #[cfg(target_os = "windows")]
    {
        let script = format!(
            r#"Add-Type -AssemblyName System.Windows.Forms; $f = New-Object System.Windows.Forms.SaveFileDialog; $f.FileName = '{}'; $f.Filter = 'All files (*.*)|*.*'; if ($f.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) {{ Write-Output $f.FileName }}"#,
            safe_name
        );
        let out = Command::new("powershell")
            .args(["-NoProfile", "-STA", "-Command", &script])
            .output()
            .ok()?;
        if !out.status.success() {
            return None;
        }
        let p = String::from_utf8_lossy(&out.stdout).trim().to_string();
        return if p.is_empty() { None } else { Some(p) };
    }

    #[cfg(target_os = "macos")]
    {
        let script = format!(
            r#"POSIX path of (choose file name with prompt "Save File" default name "{}")"#,
            safe_name
        );
        let out = Command::new("osascript")
            .args(["-e", &script])
            .output()
            .ok()?;
        if !out.status.success() {
            return None;
        }
        let p = String::from_utf8_lossy(&out.stdout).trim().to_string();
        return if p.is_empty() { None } else { Some(p) };
    }

    #[cfg(target_os = "linux")]
    {
        if let Ok(out) = Command::new("zenity")
            .args([
                "--file-selection",
                "--save",
                "--confirm-overwrite",
                "--title=Save File",
                &format!("--filename={}", safe_name),
            ])
            .output()
        {
            if out.status.success() {
                let p = String::from_utf8_lossy(&out.stdout).trim().to_string();
                if !p.is_empty() {
                    return Some(p);
                }
            } else {
                return None;
            }
        }
        let out = Command::new("kdialog")
            .args(["--getsavefilename", &safe_name])
            .output()
            .ok()?;
        if !out.status.success() {
            return None;
        }
        let p = String::from_utf8_lossy(&out.stdout).trim().to_string();
        return if p.is_empty() { None } else { Some(p) };
    }

    #[allow(unreachable_code)]
    None
}

/// Opens a native OS Open dialog (Windows WinForms, macOS osascript, Linux zenity/kdialog).
/// Returns [file_name, full_path, utf8_content] or None if cancelled.
#[tauri::command]
fn open_native_file_dialog() -> Option<Vec<String>> {
    let path = run_native_open_dialog()?;
    read_file_triplet(&path)
}

/// Opens a native OS Save dialog and writes content directly to disk.
/// Returns the saved path, or None if cancelled.
#[tauri::command]
fn save_native_file_dialog(default_name: String, content: String) -> Result<Option<String>, String> {
    let Some(path) = run_native_save_dialog(&default_name) else {
        return Ok(None);
    };
    fs::write(&path, content).map_err(|e| format!("Failed to write file: {}", e))?;
    Ok(Some(path))
}

/// Sends a single GDB Remote Serial Protocol (RSP) command over TCP to a real gdbserver or QEMU stub
/// (e.g. host="127.0.0.1", port=1234, payload="g") and returns the decoded response payload.
#[tauri::command]
fn gdb_remote_send(host: String, port: u16, payload: String) -> Result<String, String> {
    let addr = format!("{}:{}", host.trim(), port);
    let mut stream = TcpStream::connect(&addr)
        .map_err(|e| format!("Failed to connect to {}: {}", addr, e))?;
    let _ = stream.set_read_timeout(Some(Duration::from_millis(1800)));
    let _ = stream.set_write_timeout(Some(Duration::from_millis(1800)));

    let checksum: u8 = payload.bytes().fold(0u8, |acc, b| acc.wrapping_add(b));
    let packet = format!("${}#{:02x}", payload, checksum);
    stream
        .write_all(packet.as_bytes())
        .map_err(|e| format!("TCP write failed: {}", e))?;

    let mut buf = Vec::with_capacity(4096);
    let mut tmp = [0u8; 2048];
    let mut saw_hash = false;
    let mut after_hash = 0usize;
    loop {
        match stream.read(&mut tmp) {
            Ok(0) => break,
            Ok(n) => {
                for &b in &tmp[..n] {
                    buf.push(b);
                    if saw_hash {
                        after_hash += 1;
                        if after_hash >= 2 {
                            let _ = stream.write_all(b"+");
                            return Ok(String::from_utf8_lossy(&buf).to_string());
                        }
                    } else if b == b'#' {
                        saw_hash = true;
                    }
                }
            }
            Err(e) if e.kind() == std::io::ErrorKind::WouldBlock || e.kind() == std::io::ErrorKind::TimedOut => {
                break;
            }
            Err(e) => return Err(format!("TCP read failed: {}", e)),
        }
    }
    Ok(String::from_utf8_lossy(&buf).to_string())
}

fn format_rsp_packet(payload: &str) -> String {
    let checksum: u8 = payload.bytes().fold(0u8, |acc, b| acc.wrapping_add(b));
    format!("${}#{:02x}", payload, checksum)
}

use std::collections::HashMap;
use std::net::TcpListener;
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use std::thread;
use tauri::Emitter;

struct GdbServerState {
    running: Arc<AtomicBool>,
    port: Arc<Mutex<u16>>,
    clients: Arc<AtomicUsize>,
    next_id: Arc<AtomicU64>,
    pending: Arc<Mutex<HashMap<u64, mpsc::Sender<String>>>>,
}

impl Default for GdbServerState {
    fn default() -> Self {
        Self {
            running: Arc::new(AtomicBool::new(false)),
            port: Arc::new(Mutex::new(1234)),
            clients: Arc::new(AtomicUsize::new(0)),
            next_id: Arc::new(AtomicU64::new(1)),
            pending: Arc::new(Mutex::new(HashMap::new())),
        }
    }
}

fn forward_to_emulator(
    app: &tauri::AppHandle,
    pending: &Arc<Mutex<HashMap<u64, mpsc::Sender<String>>>>,
    next_id: &Arc<AtomicU64>,
    payload: &str,
) -> String {
    let id = next_id.fetch_add(1, Ordering::Relaxed);
    let (tx, rx) = mpsc::channel::<String>();
    if let Ok(mut map) = pending.lock() {
        map.insert(id, tx);
    }
    let _ = app.emit("gdb-server-request", vec![id.to_string(), payload.to_string()]);
    match rx.recv_timeout(Duration::from_secs(4)) {
        Ok(resp) => resp,
        Err(_) => {
            if let Ok(mut map) = pending.lock() {
                map.remove(&id);
            }
            "E01".to_string()
        }
    }
}

fn handle_gdb_client(
    mut stream: TcpStream,
    app: tauri::AppHandle,
    running: Arc<AtomicBool>,
    clients: Arc<AtomicUsize>,
    pending: Arc<Mutex<HashMap<u64, mpsc::Sender<String>>>>,
    next_id: Arc<AtomicU64>,
) {
    clients.fetch_add(1, Ordering::Relaxed);
    let _ = stream.set_read_timeout(Some(Duration::from_millis(250)));
    let _ = app.emit("gdb-server-status", vec!["connected".to_string(), clients.load(Ordering::Relaxed).to_string()]);

    let mut no_ack = false;
    let mut in_packet = false;
    let mut saw_hash = false;
    let mut hash_left = 0usize;
    let mut pkt_buf: Vec<u8> = Vec::with_capacity(4096);
    let mut tmp = [0u8; 2048];

    while running.load(Ordering::Relaxed) {
        match stream.read(&mut tmp) {
            Ok(0) => break,
            Ok(n) => {
                for &b in &tmp[..n] {
                    if b == 0x03 && !in_packet {
                        // Ctrl+C interrupt
                        let reply = forward_to_emulator(&app, &pending, &next_id, "CTRL_C");
                        let _ = stream.write_all(format_rsp_packet(&reply).as_bytes());
                        continue;
                    }
                    if !in_packet {
                        if b == b'$' {
                            in_packet = true;
                            saw_hash = false;
                            hash_left = 0;
                            pkt_buf.clear();
                        }
                        continue;
                    }
                    if saw_hash {
                        if hash_left > 0 {
                            hash_left -= 1;
                        }
                        if hash_left == 0 {
                            in_packet = false;
                            saw_hash = false;
                            if !no_ack {
                                let _ = stream.write_all(b"+");
                            }
                            let payload = String::from_utf8_lossy(&pkt_buf).to_string();
                            let response = match payload.as_str() {
                                p if p.starts_with("qSupported") => {
                                    "PacketSize=4000;QStartNoAckMode+;qXfer:features:read-".to_string()
                                }
                                "QStartNoAckMode" => {
                                    no_ack = true;
                                    "OK".to_string()
                                }
                                "qAttached" => "1".to_string(),
                                "qTStatus" => "T0".to_string(),
                                "qC" => "QC1".to_string(),
                                "qfThreadInfo" => "m1".to_string(),
                                "qsThreadInfo" => "l".to_string(),
                                "vMustReplyEmpty" => "".to_string(),
                                "vCont?" => "vCont;c;s".to_string(),
                                p if p.starts_with('H') => "OK".to_string(),
                                "D" | "k" => {
                                    let _ = stream.write_all(format_rsp_packet("OK").as_bytes());
                                    break;
                                }
                                other => forward_to_emulator(&app, &pending, &next_id, other),
                            };
                            let framed = format_rsp_packet(&response);
                            if stream.write_all(framed.as_bytes()).is_err() {
                                break;
                            }
                        }
                    } else if b == b'#' {
                        saw_hash = true;
                        hash_left = 2;
                    } else {
                        pkt_buf.push(b);
                    }
                }
            }
            Err(e) if e.kind() == std::io::ErrorKind::WouldBlock || e.kind() == std::io::ErrorKind::TimedOut => {
                continue;
            }
            Err(_) => break,
        }
    }

    clients.fetch_sub(1, Ordering::Relaxed);
    let _ = app.emit("gdb-server-status", vec!["disconnected".to_string(), clients.load(Ordering::Relaxed).to_string()]);
}

#[tauri::command]
fn start_gdb_server(
    app: tauri::AppHandle,
    state: tauri::State<'_, GdbServerState>,
    port: u16,
) -> Result<String, String> {
    if state.running.load(Ordering::Relaxed) {
        return Ok(format!("Already running on 127.0.0.1:{}", *state.port.lock().unwrap()));
    }
    let addr = format!("127.0.0.1:{}", port);
    let listener = TcpListener::bind(&addr)
        .map_err(|e| format!("Failed to bind GDB RSP server on {}: {}", addr, e))?;
    let _ = listener.set_nonblocking(true);

    state.running.store(true, Ordering::Relaxed);
    if let Ok(mut p) = state.port.lock() {
        *p = port;
    }

    let running = Arc::clone(&state.running);
    let clients = Arc::clone(&state.clients);
    let pending = Arc::clone(&state.pending);
    let next_id = Arc::clone(&state.next_id);
    let app_clone = app.clone();

    thread::spawn(move || {
        while running.load(Ordering::Relaxed) {
            match listener.accept() {
                Ok((stream, _)) => {
                    let app_c = app_clone.clone();
                    let run_c = Arc::clone(&running);
                    let cli_c = Arc::clone(&clients);
                    let pen_c = Arc::clone(&pending);
                    let nxt_c = Arc::clone(&next_id);
                    thread::spawn(move || {
                        handle_gdb_client(stream, app_c, run_c, cli_c, pen_c, nxt_c);
                    });
                }
                Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                    thread::sleep(Duration::from_millis(40));
                }
                Err(_) => break,
            }
        }
        running.store(false, Ordering::Relaxed);
    });

    Ok(format!("Listening on {}", addr))
}

#[tauri::command]
fn stop_gdb_server(state: tauri::State<'_, GdbServerState>) -> Result<String, String> {
    state.running.store(false, Ordering::Relaxed);
    if let Ok(mut map) = state.pending.lock() {
        map.clear();
    }
    Ok("Stopped".to_string())
}

#[tauri::command]
fn get_gdb_server_status(state: tauri::State<'_, GdbServerState>) -> Vec<String> {
    vec![
        if state.running.load(Ordering::Relaxed) { "running" } else { "stopped" }.to_string(),
        state.port.lock().map(|p| p.to_string()).unwrap_or_else(|_| "1234".to_string()),
        state.clients.load(Ordering::Relaxed).to_string(),
    ]
}

#[tauri::command]
fn gdb_server_reply(
    state: tauri::State<'_, GdbServerState>,
    id: u64,
    payload: String,
) -> Result<(), String> {
    let sender = state.pending.lock().ok().and_then(|mut m| m.remove(&id));
    if let Some(tx) = sender {
        let _ = tx.send(payload);
    }
    Ok(())
}

const APP_IDENTIFIER: &str = "it.halb.x64playground.desktop";
const FRONTEND_FINGERPRINT: &str = env!("X64_FRONTEND_FINGERPRINT");

fn purge_dir_if_exists(path: &Path) -> bool {
    if !path.exists() {
        return true;
    }
    fs::remove_dir_all(path).is_ok()
}

fn app_stamp_dir() -> Option<std::path::PathBuf> {
    #[cfg(target_os = "windows")]
    {
        return std::env::var_os("LOCALAPPDATA")
            .map(|d| std::path::PathBuf::from(d).join(APP_IDENTIFIER));
    }
    #[cfg(target_os = "macos")]
    {
        return std::env::var_os("HOME").map(|h| {
            std::path::PathBuf::from(h)
                .join("Library")
                .join("Application Support")
                .join(APP_IDENTIFIER)
        });
    }
    #[cfg(target_os = "linux")]
    {
        return std::env::var_os("XDG_DATA_HOME")
            .map(std::path::PathBuf::from)
            .or_else(|| {
                std::env::var_os("HOME")
                    .map(|h| std::path::PathBuf::from(h).join(".local").join("share"))
            })
            .map(|d| d.join(APP_IDENTIFIER));
    }
    #[cfg(not(any(target_os = "windows", target_os = "macos", target_os = "linux")))]
    {
        None
    }
}

#[cfg(target_os = "windows")]
fn purge_platform_webview_caches() -> bool {
    let Some(local_data) = std::env::var_os("LOCALAPPDATA") else {
        return true;
    };
    let eb = std::path::PathBuf::from(local_data)
        .join(APP_IDENTIFIER)
        .join("EBWebView");
    let default_profile = eb.join("Default");
    let mut ok = true;
    for sub in [
        "Service Worker",
        "Cache",
        "Code Cache",
        "GPUCache",
        "DawnCache",
        "DawnWebGPUCache",
        "DawnGraphiteCache",
        "CacheStorage",
    ] {
        if !purge_dir_if_exists(&default_profile.join(sub)) {
            ok = false;
        }
    }
    for sub in ["GrShaderCache", "ShaderCache"] {
        if !purge_dir_if_exists(&eb.join(sub)) {
            ok = false;
        }
    }
    ok
}

#[cfg(target_os = "macos")]
fn purge_platform_webview_caches() -> bool {
    let Some(home) = std::env::var_os("HOME").map(std::path::PathBuf::from) else {
        return true;
    };
    let mut ok = true;
    let caches_dir = home.join("Library").join("Caches").join(APP_IDENTIFIER);
    if !purge_dir_if_exists(&caches_dir) {
        ok = false;
    }
    let website_data = home
        .join("Library")
        .join("WebKit")
        .join(APP_IDENTIFIER)
        .join("WebsiteData");
    for sub in [
        "ServiceWorkers",
        "CacheStorage",
        "Default/ServiceWorkers",
        "Default/CacheStorage",
    ] {
        if !purge_dir_if_exists(&website_data.join(sub)) {
            ok = false;
        }
    }
    ok
}

#[cfg(target_os = "linux")]
fn purge_platform_webview_caches() -> bool {
    let mut ok = true;
    let cache_root = std::env::var_os("XDG_CACHE_HOME")
        .map(std::path::PathBuf::from)
        .or_else(|| {
            std::env::var_os("HOME").map(|h| std::path::PathBuf::from(h).join(".cache"))
        });
    if let Some(root) = cache_root {
        if !purge_dir_if_exists(&root.join(APP_IDENTIFIER)) {
            ok = false;
        }
    }
    let data_root = std::env::var_os("XDG_DATA_HOME")
        .map(std::path::PathBuf::from)
        .or_else(|| {
            std::env::var_os("HOME")
                .map(|h| std::path::PathBuf::from(h).join(".local").join("share"))
        });
    if let Some(root) = data_root {
        let base = root.join(APP_IDENTIFIER);
        for sub in ["serviceworkers", "cache", "caches", "WebKitCache"] {
            if !purge_dir_if_exists(&base.join(sub)) {
                ok = false;
            }
        }
    }
    ok
}

#[cfg(not(any(target_os = "windows", target_os = "macos", target_os = "linux")))]
fn purge_platform_webview_caches() -> bool {
    true
}

/// Removes stale WebView Service Worker and HTTP/Code caches before the WebView
/// initializes whenever the embedded frontend fingerprint changes.
/// Leaves Local Storage untouched so user assembly tabs, VFS files, and themes persist.
fn clean_stale_webview_caches_if_needed() {
    if FRONTEND_FINGERPRINT.is_empty() || FRONTEND_FINGERPRINT == "missing" {
        return;
    }
    let Some(dir) = app_stamp_dir() else {
        return;
    };
    let stamp_path = dir.join(".x64_frontend_fp");
    if let Ok(prev) = fs::read_to_string(&stamp_path) {
        if prev.trim() == FRONTEND_FINGERPRINT {
            return;
        }
    }
    if purge_platform_webview_caches() {
        let _ = fs::create_dir_all(&dir);
        let _ = fs::write(&stamp_path, FRONTEND_FINGERPRINT);
    }
}

/// Returns [cargo_pkg_version, embedded_frontend_fingerprint] so the UI can verify
/// the native desktop shell matches the embedded frontend bundle.
#[tauri::command]
fn get_rust_build_info() -> Vec<String> {
    vec![
        env!("CARGO_PKG_VERSION").to_string(),
        FRONTEND_FINGERPRINT.to_string(),
    ]
}

fn main() {
    clean_stale_webview_caches_if_needed();

    tauri::Builder::default()
        .manage(GdbServerState::default())
        .invoke_handler(tauri::generate_handler![
            get_launch_files,
            open_native_file_dialog,
            save_native_file_dialog,
            gdb_remote_send,
            start_gdb_server,
            stop_gdb_server,
            get_gdb_server_status,
            gdb_server_reply,
            get_rust_build_info,
        ])
        .run(tauri::generate_context!())
        .expect("error while running x86-64 Playground");
}
