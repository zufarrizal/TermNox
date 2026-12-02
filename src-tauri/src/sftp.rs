use crate::ssh::connect_authenticated_session;
use crate::vault::{read_hosts_from_dir, VaultState};
use base64::{engine::general_purpose::STANDARD as B64, Engine};
use russh_sftp::{client::SftpSession, protocol::FileAttributes};
use serde::Serialize;
use std::{collections::HashMap, path::PathBuf, sync::Arc};
use tauri::{AppHandle, Emitter, Manager, State};
use tokio::{io::AsyncWriteExt, sync::Mutex};

#[derive(Default)]
pub struct SftpManager {
    sessions: Arc<Mutex<HashMap<String, Arc<SftpSession>>>>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SftpEntry {
    pub name: String,
    pub path: String,
    pub is_dir: bool,
    pub size: u64,
    pub modified: Option<u32>,
    pub permissions: Option<u32>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SftpListResult {
    pub current_path: String,
    pub entries: Vec<SftpEntry>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalEntry {
    pub name: String,
    pub path: String,
    pub is_dir: bool,
    pub size: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalListResult {
    pub current_path: String,
    pub entries: Vec<LocalEntry>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct SftpProgressPayload {
    file_name: String,
    percent: u8,
}

async fn open_sftp_raw(app: &AppHandle, key: &[u8; 32], host_id: &str) -> Result<SftpSession, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Failed to resolve app data dir: {e}"))?;
    let host = read_hosts_from_dir(&dir, key)?
        .into_iter()
        .find(|h| h.id == host_id)
        .ok_or_else(|| "Host not found in vault.".to_string())?;

    let session = connect_authenticated_session(app, &host).await?;
    let channel = session
        .channel_open_session()
        .await
        .map_err(|e| format!("Channel open failed: {e}"))?;
    channel
        .request_subsystem(true, "sftp")
        .await
        .map_err(|e| format!("SFTP subsystem failed: {e}"))?;

    SftpSession::new(channel.into_stream())
        .await
        .map_err(|e| format!("SFTP init failed: {e}"))
}

async fn get_sftp(
    app: &AppHandle,
    mgr: &SftpManager,
    key: &[u8; 32],
    host_id: &str,
) -> Result<Arc<SftpSession>, String> {
    if let Some(existing) = mgr.sessions.lock().await.get(host_id).cloned() {
        return Ok(existing);
    }
    let session = Arc::new(open_sftp_raw(app, key, host_id).await?);
    mgr.sessions
        .lock()
        .await
        .insert(host_id.to_string(), Arc::clone(&session));
    Ok(session)
}

async fn invalidate_sftp(mgr: &SftpManager, host_id: &str) {
    if let Some(old) = mgr.sessions.lock().await.remove(host_id) {
        let _ = old.close().await;
    }
}

fn join_remote(base: &str, name: &str) -> String {
    if base == "/" {
        format!("/{name}")
    } else {
        format!("{}/{}", base.trim_end_matches('/'), name)
    }
}

async fn list_dir_with_session(sftp: &SftpSession, path: &str) -> Result<SftpListResult, String> {
    let target = if path.trim().is_empty() { "." } else { path.trim() };
    let resolved = sftp
        .canonicalize(target)
        .await
        .map_err(|e| format!("Failed to resolve path: {e}"))?;

    let dir_iter = sftp
        .read_dir(&resolved)
        .await
        .map_err(|e| format!("Failed to list directory: {e}"))?;

    let mut entries = Vec::new();
    for entry in dir_iter {
        let name = entry.file_name();
        if name == "." || name == ".." {
            continue;
        }
        let meta = entry.metadata();
        entries.push(SftpEntry {
            path: join_remote(&resolved, &name),
            name,
            is_dir: meta.is_dir(),
            size: meta.size.unwrap_or(0),
            modified: meta.mtime,
            permissions: meta.permissions,
        });
    }

    entries.sort_by(|a, b| {
        b.is_dir
            .cmp(&a.is_dir)
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });

    Ok(SftpListResult {
        current_path: resolved,
        entries,
    })
}

async fn write_bytes_with_progress(
    app: &AppHandle,
    sftp: &SftpSession,
    remote_path: &str,
    bytes: &[u8],
) -> Result<(), String> {
    let file_name = std::path::Path::new(remote_path)
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("upload")
        .to_string();
    let mut file = sftp
        .create(remote_path)
        .await
        .map_err(|e| format!("Failed to create remote file: {e}"))?;

    let total = bytes.len().max(1);
    let chunk_size = 64 * 1024;
    let mut sent = 0usize;
    for chunk in bytes.chunks(chunk_size) {
        file.write_all(chunk)
            .await
            .map_err(|e| format!("Upload write failed: {e}"))?;
        sent += chunk.len();
        let pct = ((sent * 100) / total).min(100) as u8;
        let _ = app.emit(
            "sftp-progress",
            SftpProgressPayload {
                file_name: file_name.clone(),
                percent: pct,
            },
        );
    }
    file.shutdown()
        .await
        .map_err(|e| format!("Upload flush failed: {e}"))?;
    Ok(())
}

#[tauri::command]
pub fn local_list_drives() -> Vec<String> {
    #[cfg(windows)]
    {
        ('A'..='Z')
            .map(|c| format!("{c}:\\"))
            .filter(|p| std::path::Path::new(p).exists())
            .collect()
    }
    #[cfg(not(windows))]
    {
        vec!["/".to_string()]
    }
}

fn parse_local_input_path(raw: &str) -> PathBuf {
    let trimmed = raw.trim();
    #[cfg(windows)]
    {
        let bytes = trimmed.as_bytes();
        if bytes.len() == 2 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':' {
            return PathBuf::from(format!("{trimmed}\\"));
        }
    }
    PathBuf::from(trimmed)
}

fn normalize_local_path(path: PathBuf) -> PathBuf {
    #[cfg(windows)]
    {
        let raw = path.to_string_lossy();
        if let Some(unc) = raw.strip_prefix(r"\\?\UNC\") {
            return PathBuf::from(format!(r"\\{unc}"));
        }
        if let Some(stripped) = raw.strip_prefix(r"\\?\") {
            return PathBuf::from(stripped);
        }
    }
    path
}

#[tauri::command]
pub fn local_list_dir(app: AppHandle, path: String) -> Result<LocalListResult, String> {
    let target = if path.trim().is_empty() {
        app.path()
            .home_dir()
            .map_err(|e| format!("Failed to resolve home dir: {e}"))?
    } else {
        parse_local_input_path(&path)
    };
    let canonical = normalize_local_path(std::fs::canonicalize(&target).unwrap_or(target));
    let read = std::fs::read_dir(&canonical)
        .map_err(|e| format!("Failed to read local directory: {e}"))?;

    let mut entries = Vec::new();
    for item in read.flatten() {
        let name = item.file_name().to_string_lossy().to_string();
        let meta = item.metadata();
        let is_dir = meta.as_ref().map(|m| m.is_dir()).unwrap_or(false);
        let size = meta.as_ref().map(|m| m.len()).unwrap_or(0);
        entries.push(LocalEntry {
            name,
            path: item.path().to_string_lossy().to_string(),
            is_dir,
            size,
        });
    }
    entries.sort_by(|a, b| {
        b.is_dir
            .cmp(&a.is_dir)
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });

    Ok(LocalListResult {
        current_path: canonical.to_string_lossy().to_string(),
        entries,
    })
}

#[tauri::command]
pub async fn sftp_list_dir(
    app: AppHandle,
    vault: State<'_, VaultState>,
    sftp_mgr: State<'_, SftpManager>,
    host_id: String,
    path: String,
) -> Result<SftpListResult, String> {
    let key = vault.get_key()?;
    let sftp = get_sftp(&app, &sftp_mgr, &key, &host_id).await?;
    match list_dir_with_session(&sftp, &path).await {
        Ok(res) => Ok(res),
        Err(_) => {
            invalidate_sftp(&sftp_mgr, &host_id).await;
            let fresh = get_sftp(&app, &sftp_mgr, &key, &host_id).await?;
            list_dir_with_session(&fresh, &path).await
        }
    }
}

#[tauri::command]
pub async fn sftp_upload_file(
    app: AppHandle,
    vault: State<'_, VaultState>,
    sftp_mgr: State<'_, SftpManager>,
    host_id: String,
    remote_path: String,
    content_b64: String,
) -> Result<(), String> {
    let bytes = B64
        .decode(content_b64)
        .map_err(|e| format!("Invalid file encoding: {e}"))?;
    let key = vault.get_key()?;
    let sftp = get_sftp(&app, &sftp_mgr, &key, &host_id).await?;
    if write_bytes_with_progress(&app, &sftp, &remote_path, &bytes)
        .await
        .is_err()
    {
        invalidate_sftp(&sftp_mgr, &host_id).await;
        let fresh = get_sftp(&app, &sftp_mgr, &key, &host_id).await?;
        write_bytes_with_progress(&app, &fresh, &remote_path, &bytes).await?;
    }
    Ok(())
}

#[tauri::command]
pub async fn sftp_upload_local_file(
    app: AppHandle,
    vault: State<'_, VaultState>,
    sftp_mgr: State<'_, SftpManager>,
    host_id: String,
    local_path: String,
    remote_path: String,
) -> Result<(), String> {
    let bytes =
        std::fs::read(&local_path).map_err(|e| format!("Failed to read local file: {e}"))?;
    let key = vault.get_key()?;
    let sftp = get_sftp(&app, &sftp_mgr, &key, &host_id).await?;
    if write_bytes_with_progress(&app, &sftp, &remote_path, &bytes)
        .await
        .is_err()
    {
        invalidate_sftp(&sftp_mgr, &host_id).await;
        let fresh = get_sftp(&app, &sftp_mgr, &key, &host_id).await?;
        write_bytes_with_progress(&app, &fresh, &remote_path, &bytes).await?;
    }
    Ok(())
}

#[tauri::command]
pub async fn sftp_download_file(
    app: AppHandle,
    vault: State<'_, VaultState>,
    sftp_mgr: State<'_, SftpManager>,
    host_id: String,
    remote_path: String,
    file_name: String,
) -> Result<String, String> {
    let key = vault.get_key()?;
    let sftp = get_sftp(&app, &sftp_mgr, &key, &host_id).await?;
    let bytes = match sftp.read(&remote_path).await {
        Ok(b) => b,
        Err(_) => {
            invalidate_sftp(&sftp_mgr, &host_id).await;
            let fresh = get_sftp(&app, &sftp_mgr, &key, &host_id).await?;
            fresh
                .read(&remote_path)
                .await
                .map_err(|e| format!("Download failed: {e}"))?
        }
    };

    let download_dir: PathBuf = app
        .path()
        .download_dir()
        .or_else(|_| app.path().app_data_dir())
        .map_err(|e| format!("Failed to resolve download directory: {e}"))?;
    std::fs::create_dir_all(&download_dir)
        .map_err(|e| format!("Failed to create download directory: {e}"))?;

    let safe_name = std::path::Path::new(&file_name)
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("download.bin");
    let target_path = download_dir.join(safe_name);
    std::fs::write(&target_path, &bytes).map_err(|e| format!("Failed to save file: {e}"))?;
    Ok(target_path.to_string_lossy().to_string())
}

#[tauri::command]
pub async fn sftp_exists(
    app: AppHandle,
    vault: State<'_, VaultState>,
    sftp_mgr: State<'_, SftpManager>,
    host_id: String,
    remote_path: String,
) -> Result<bool, String> {
    let key = vault.get_key()?;
    let sftp = get_sftp(&app, &sftp_mgr, &key, &host_id).await?;
    Ok(sftp.metadata(&remote_path).await.is_ok())
}

#[tauri::command]
pub async fn sftp_upload_dir_recursive(
    app: AppHandle,
    vault: State<'_, VaultState>,
    sftp_mgr: State<'_, SftpManager>,
    host_id: String,
    local_dir: String,
    remote_dir: String,
) -> Result<u32, String> {
    let key = vault.get_key()?;
    let sftp = get_sftp(&app, &sftp_mgr, &key, &host_id).await?;
    let mut stack = vec![(PathBuf::from(&local_dir), remote_dir)];
    let mut count = 0u32;

    while let Some((cur_local, cur_remote)) = stack.pop() {
        let _ = sftp.create_dir(&cur_remote).await;
        let read = std::fs::read_dir(&cur_local)
            .map_err(|e| format!("Failed to read local folder: {e}"))?;
        for item in read.flatten() {
            let name = item.file_name().to_string_lossy().to_string();
            let item_path = item.path();
            let target_remote = join_remote(&cur_remote, &name);
            if item_path.is_dir() {
                stack.push((item_path, target_remote));
            } else if item_path.is_file() {
                let bytes = std::fs::read(&item_path)
                    .map_err(|e| format!("Failed to read {name}: {e}"))?;
                write_bytes_with_progress(&app, &sftp, &target_remote, &bytes).await?;
                count += 1;
            }
        }
    }
    Ok(count)
}

#[tauri::command]
pub async fn sftp_download_dir_recursive(
    app: AppHandle,
    vault: State<'_, VaultState>,
    sftp_mgr: State<'_, SftpManager>,
    host_id: String,
    remote_dir: String,
    folder_name: String,
) -> Result<String, String> {
    let key = vault.get_key()?;
    let sftp = get_sftp(&app, &sftp_mgr, &key, &host_id).await?;
    let download_dir: PathBuf = app
        .path()
        .download_dir()
        .or_else(|_| app.path().app_data_dir())
        .map_err(|e| format!("Failed to resolve download directory: {e}"))?;
    let safe_folder = std::path::Path::new(&folder_name)
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("sftp-folder");
    let root_local = download_dir.join(safe_folder);
    let mut stack = vec![(remote_dir, root_local.clone())];

    while let Some((cur_remote, cur_local)) = stack.pop() {
        std::fs::create_dir_all(&cur_local)
            .map_err(|e| format!("Failed to create local folder: {e}"))?;
        let dir_iter = sftp
            .read_dir(&cur_remote)
            .await
            .map_err(|e| format!("Failed to list remote folder: {e}"))?;
        for entry in dir_iter {
            let name = entry.file_name();
            if name == "." || name == ".." {
                continue;
            }
            let r_path = join_remote(&cur_remote, &name);
            let l_path = cur_local.join(&name);
            if entry.metadata().is_dir() {
                stack.push((r_path, l_path));
            } else {
                let bytes = sftp
                    .read(&r_path)
                    .await
                    .map_err(|e| format!("Failed to download {name}: {e}"))?;
                std::fs::write(&l_path, &bytes)
                    .map_err(|e| format!("Failed to save {name}: {e}"))?;
            }
        }
    }
    Ok(normalize_local_path(root_local).to_string_lossy().to_string())
}

#[tauri::command]
pub async fn sftp_read_text(
    app: AppHandle,
    vault: State<'_, VaultState>,
    sftp_mgr: State<'_, SftpManager>,
    host_id: String,
    remote_path: String,
) -> Result<String, String> {
    let key = vault.get_key()?;
    let sftp = get_sftp(&app, &sftp_mgr, &key, &host_id).await?;
    let bytes = sftp
        .read(&remote_path)
        .await
        .map_err(|e| format!("Failed to read remote file: {e}"))?;
    if bytes.len() > 1024 * 1024 {
        return Err("File exceeds 1 MB in-app editor limit.".into());
    }
    String::from_utf8(bytes).map_err(|_| "File is not valid UTF-8 text.".into())
}

#[tauri::command]
pub async fn sftp_write_text(
    app: AppHandle,
    vault: State<'_, VaultState>,
    sftp_mgr: State<'_, SftpManager>,
    host_id: String,
    remote_path: String,
    content: String,
) -> Result<(), String> {
    let key = vault.get_key()?;
    let sftp = get_sftp(&app, &sftp_mgr, &key, &host_id).await?;
    write_bytes_with_progress(&app, &sftp, &remote_path, content.as_bytes()).await
}

#[tauri::command]
pub async fn sftp_chmod(
    app: AppHandle,
    vault: State<'_, VaultState>,
    sftp_mgr: State<'_, SftpManager>,
    host_id: String,
    remote_path: String,
    mode_octal: String,
) -> Result<(), String> {
    let mode = u32::from_str_radix(mode_octal.trim(), 8)
        .map_err(|_| "Invalid octal permissions (e.g. 755 or 644).".to_string())?;
    let key = vault.get_key()?;
    let sftp = get_sftp(&app, &sftp_mgr, &key, &host_id).await?;
    let mut attrs = FileAttributes::empty();
    attrs.permissions = Some(mode);
    sftp.set_metadata(&remote_path, attrs)
        .await
        .map_err(|e| format!("Failed to set permissions: {e}"))
}

#[tauri::command]
pub async fn sftp_mkdir(
    app: AppHandle,
    vault: State<'_, VaultState>,
    sftp_mgr: State<'_, SftpManager>,
    host_id: String,
    path: String,
) -> Result<(), String> {
    let key = vault.get_key()?;
    let sftp = get_sftp(&app, &sftp_mgr, &key, &host_id).await?;
    sftp.create_dir(&path)
        .await
        .map_err(|e| format!("Failed to create folder: {e}"))
}

#[tauri::command]
pub async fn sftp_rename(
    app: AppHandle,
    vault: State<'_, VaultState>,
    sftp_mgr: State<'_, SftpManager>,
    host_id: String,
    old_path: String,
    new_path: String,
) -> Result<(), String> {
    let key = vault.get_key()?;
    let sftp = get_sftp(&app, &sftp_mgr, &key, &host_id).await?;
    sftp.rename(&old_path, &new_path)
        .await
        .map_err(|e| format!("Failed to rename: {e}"))
}

#[tauri::command]
pub async fn sftp_delete(
    app: AppHandle,
    vault: State<'_, VaultState>,
    sftp_mgr: State<'_, SftpManager>,
    host_id: String,
    path: String,
    is_dir: bool,
) -> Result<(), String> {
    let key = vault.get_key()?;
    let sftp = get_sftp(&app, &sftp_mgr, &key, &host_id).await?;
    if is_dir {
        sftp.remove_dir(&path)
            .await
            .map_err(|e| format!("Failed to remove directory: {e}"))
    } else {
        sftp.remove_file(&path)
            .await
            .map_err(|e| format!("Failed to remove file: {e}"))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn local_list_drives_returns_at_least_one() {
        let drives = local_list_drives();
        assert!(!drives.is_empty());
    }

    #[test]
    fn normalize_local_path_strips_windows_verbatim_prefix() {
        let cleaned = normalize_local_path(PathBuf::from(r"\\?\D:\Projects"));
        #[cfg(windows)]
        assert_eq!(cleaned, PathBuf::from(r"D:\Projects"));
        #[cfg(not(windows))]
        assert_eq!(cleaned, PathBuf::from(r"\\?\D:\Projects"));
    }

    #[test]
    fn parse_local_input_path_expands_bare_drive() {
        let parsed = parse_local_input_path("D:");
        #[cfg(windows)]
        assert_eq!(parsed, PathBuf::from(r"D:\"));
        #[cfg(not(windows))]
        assert_eq!(parsed, PathBuf::from("D:"));
    }
}
