use std::fs;
use std::path::{Path, PathBuf};

fn collect_files(dir: &Path, out: &mut Vec<PathBuf>) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_dir() {
            collect_files(&path, out);
        } else if path.is_file() {
            out.push(path);
        }
    }
}

fn hash_dist_dir(dist_dir: &Path) -> String {
    if !dist_dir.exists() {
        return "missing".to_string();
    }
    let mut files = Vec::new();
    collect_files(dist_dir, &mut files);
    files.sort();

    // FNV-1a 64-bit hash over sorted relative paths and file contents.
    let mut hash: u64 = 0xcbf29ce484222325;
    for file in files {
        println!("cargo:rerun-if-changed={}", file.display());
        let rel = file.strip_prefix(dist_dir).unwrap_or(&file);
        for &b in rel.to_string_lossy().as_bytes() {
            hash ^= u64::from(b);
            hash = hash.wrapping_mul(0x100000001b3);
        }
        if let Ok(bytes) = fs::read(&file) {
            for b in bytes {
                hash ^= u64::from(b);
                hash = hash.wrapping_mul(0x100000001b3);
            }
        }
    }
    format!("{hash:016x}")
}

fn main() {
    println!("cargo:rerun-if-changed=../dist");
    println!("cargo:rerun-if-changed=../dist/index.html");
    println!("cargo:rerun-if-changed=../dist/build-info.json");
    println!("cargo:rerun-if-changed=tauri.conf.json");
    println!("cargo:rerun-if-changed=Cargo.toml");

    let fingerprint = hash_dist_dir(Path::new("../dist"));
    println!("cargo:rustc-env=X64_FRONTEND_FINGERPRINT={fingerprint}");

    tauri_build::build();
}
