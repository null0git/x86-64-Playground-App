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

fn main() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            get_launch_files,
            open_native_file_dialog,
            save_native_file_dialog,
            gdb_remote_send,
        ])
        .run(tauri::generate_context!())
        .expect("error while running x86-64 Playground");
}
