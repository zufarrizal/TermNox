use serde::Serialize;
use std::{
    collections::HashMap,
    fs,
    path::{Path, PathBuf},
    sync::Arc,
};
use tauri::{AppHandle, Emitter, Manager, State};
use tokio::sync::{oneshot, Mutex};
use uuid::Uuid;

#[derive(Default)]
pub struct HostKeyPromptManager {
    pending: Arc<Mutex<HashMap<String, oneshot::Sender<bool>>>>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HostKeyPromptPayload {
    pub prompt_id: String,
    pub host_key: String,
    pub fingerprint: String,
    pub previous_fingerprint: Option<String>,
    pub status: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum HostKeyCheck {
    Trusted,
    Unknown,
    Mismatch { previous: String },
}

fn known_hosts_path(dir: &Path) -> PathBuf {
    dir.join("known_hosts.json")
}

pub fn read_known_hosts(dir: &Path) -> Result<HashMap<String, String>, String> {
    let path = known_hosts_path(dir);
    if !path.exists() {
        return Ok(HashMap::new());
    }
    let raw = fs::read(&path).map_err(|e| format!("Failed to read known_hosts: {e}"))?;
    if raw.is_empty() {
        return Ok(HashMap::new());
    }
    serde_json::from_slice(&raw).map_err(|e| format!("Invalid known_hosts JSON: {e}"))
}

pub fn write_known_hosts(dir: &Path, map: &HashMap<String, String>) -> Result<(), String> {
    let json = serde_json::to_vec_pretty(map)
        .map_err(|e| format!("Failed to serialize known_hosts: {e}"))?;
    fs::write(known_hosts_path(dir), json)
        .map_err(|e| format!("Failed to write known_hosts: {e}"))
}

pub fn check_fingerprint(
    dir: &Path,
    host_key: &str,
    fingerprint: &str,
) -> Result<HostKeyCheck, String> {
    let map = read_known_hosts(dir)?;
    match map.get(host_key) {
        Some(existing) if existing == fingerprint => Ok(HostKeyCheck::Trusted),
        Some(existing) => Ok(HostKeyCheck::Mismatch {
            previous: existing.clone(),
        }),
        None => Ok(HostKeyCheck::Unknown),
    }
}

pub fn trust_fingerprint(dir: &Path, host_key: &str, fingerprint: &str) -> Result<(), String> {
    let mut map = read_known_hosts(dir)?;
    map.insert(host_key.to_string(), fingerprint.to_string());
    write_known_hosts(dir, &map)
}

pub async fn verify_or_prompt_host_key(
    app: &AppHandle,
    prompts: &HostKeyPromptManager,
    host_key: &str,
    fingerprint: &str,
) -> Result<bool, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Failed to resolve app data dir: {e}"))?;
    fs::create_dir_all(&dir).map_err(|e| format!("Failed to create app data dir: {e}"))?;

    let (status, previous_fingerprint) = match check_fingerprint(&dir, host_key, fingerprint)? {
        HostKeyCheck::Trusted => return Ok(true),
        HostKeyCheck::Unknown => ("unknown", None),
        HostKeyCheck::Mismatch { previous } => ("mismatch", Some(previous)),
    };

    let prompt_id = Uuid::new_v4().to_string();
    let (tx, rx) = oneshot::channel::<bool>();
    prompts.pending.lock().await.insert(prompt_id.clone(), tx);

    let _ = app.emit(
        "ssh-host-key-prompt",
        HostKeyPromptPayload {
            prompt_id: prompt_id.clone(),
            host_key: host_key.to_string(),
            fingerprint: fingerprint.to_string(),
            previous_fingerprint,
            status: status.to_string(),
        },
    );

    let approved = match tokio::time::timeout(std::time::Duration::from_secs(60), rx).await {
        Ok(Ok(val)) => val,
        _ => {
            prompts.pending.lock().await.remove(&prompt_id);
            false
        }
    };

    if approved {
        trust_fingerprint(&dir, host_key, fingerprint)?;
    }

    Ok(approved)
}

#[tauri::command]
pub async fn respond_host_key_prompt(
    state: State<'_, HostKeyPromptManager>,
    prompt_id: String,
    trust: bool,
) -> Result<(), String> {
    if let Some(tx) = state.pending.lock().await.remove(&prompt_id) {
        let _ = tx.send(trust);
    }
    Ok(())
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct KnownHostEntry {
    pub host_key: String,
    pub fingerprint: String,
}

#[tauri::command]
pub fn list_known_hosts(app: AppHandle) -> Result<Vec<KnownHostEntry>, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Failed to resolve app data dir: {e}"))?;
    let map = read_known_hosts(&dir)?;
    let mut list: Vec<KnownHostEntry> = map
        .into_iter()
        .map(|(host_key, fingerprint)| KnownHostEntry {
            host_key,
            fingerprint,
        })
        .collect();
    list.sort_by(|a, b| a.host_key.cmp(&b.host_key));
    Ok(list)
}

#[tauri::command]
pub fn remove_known_host(app: AppHandle, host_key: String) -> Result<(), String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Failed to resolve app data dir: {e}"))?;
    let mut map = read_known_hosts(&dir)?;
    map.remove(&host_key);
    write_known_hosts(&dir, &map)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("termnox_kh_{}_{}", name, Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn known_hosts_check_and_mismatch() {
        let dir = temp_dir("check");
        assert_eq!(
            check_fingerprint(&dir, "10.0.0.1:22", "SHA256:abc").unwrap(),
            HostKeyCheck::Unknown
        );

        trust_fingerprint(&dir, "10.0.0.1:22", "SHA256:abc").unwrap();
        assert_eq!(
            check_fingerprint(&dir, "10.0.0.1:22", "SHA256:abc").unwrap(),
            HostKeyCheck::Trusted
        );

        assert_eq!(
            check_fingerprint(&dir, "10.0.0.1:22", "SHA256:xyz").unwrap(),
            HostKeyCheck::Mismatch {
                previous: "SHA256:abc".into()
            }
        );

        let _ = fs::remove_dir_all(&dir);
    }
}
