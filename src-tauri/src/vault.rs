use aes_gcm::{
    aead::{Aead, KeyInit},
    Aes256Gcm, Nonce,
};
use argon2::Argon2;
use base64::{engine::general_purpose::STANDARD as B64, Engine};
use rand::RngCore;
use serde::{Deserialize, Serialize};
use std::{
    fs,
    path::{Path, PathBuf},
    sync::Mutex,
    time::{SystemTime, UNIX_EPOCH},
};
use tauri::{AppHandle, Manager, State};
use uuid::Uuid;
use zeroize::{Zeroize, Zeroizing};

const VAULT_VERIFIER: &[u8] = b"TERMNOX_VAULT_V1";

#[derive(Default)]
pub struct VaultState {
    key: Mutex<Option<[u8; 32]>>,
}

impl VaultState {
    pub(crate) fn get_key(&self) -> Result<[u8; 32], String> {
        let guard = self
            .key
            .lock()
            .map_err(|_| "Vault lock poisoned.".to_string())?;
        guard.ok_or_else(|| "Vault is locked.".to_string())
    }

    pub(crate) fn set_key(&self, new_key: [u8; 32]) -> Result<(), String> {
        let mut guard = self
            .key
            .lock()
            .map_err(|_| "Vault lock poisoned.".to_string())?;
        if let Some(mut old) = guard.take() {
            old.zeroize();
        }
        *guard = Some(new_key);
        Ok(())
    }

    pub(crate) fn clear(&self) -> Result<(), String> {
        let mut guard = self
            .key
            .lock()
            .map_err(|_| "Vault lock poisoned.".to_string())?;
        if let Some(mut old) = guard.take() {
            old.zeroize();
        }
        Ok(())
    }

    pub(crate) fn is_unlocked(&self) -> bool {
        self.key.lock().map(|g| g.is_some()).unwrap_or(false)
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VaultStatus {
    pub initialized: bool,
    pub unlocked: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct VaultMeta {
    salt_b64: String,
    verifier_b64: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub enum AuthType {
    Password,
    Key,
    Agent,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HostRecord {
    pub id: String,
    pub label: String,
    pub hostname: String,
    pub port: u16,
    pub username: String,
    pub group: String,
    pub tags: Vec<String>,
    pub auth_type: AuthType,
    pub password: Option<String>,
    pub private_key: Option<String>,
    pub passphrase: Option<String>,
    #[serde(default)]
    pub jump_host_id: Option<String>,
    #[serde(default)]
    pub startup_command: Option<String>,
    pub created_at: u64,
    pub updated_at: u64,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HostInput {
    pub id: Option<String>,
    pub label: String,
    pub hostname: String,
    pub port: u16,
    pub username: String,
    pub group: String,
    pub tags: Vec<String>,
    pub auth_type: AuthType,
    pub password: Option<String>,
    pub private_key: Option<String>,
    pub passphrase: Option<String>,
    #[serde(default)]
    pub jump_host_id: Option<String>,
    #[serde(default)]
    pub startup_command: Option<String>,
}

pub(crate) fn now_epoch() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

pub(crate) fn vault_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Failed to resolve app data dir: {e}"))?;
    fs::create_dir_all(&dir).map_err(|e| format!("Failed to create vault dir: {e}"))?;
    Ok(dir)
}

fn derive_key(password: &str, salt: &[u8]) -> Result<[u8; 32], String> {
    let mut key = [0u8; 32];
    Argon2::default()
        .hash_password_into(password.as_bytes(), salt, &mut key)
        .map_err(|e| format!("Key derivation failed: {e}"))?;
    Ok(key)
}

pub(crate) fn encrypt_payload(key: &[u8; 32], plaintext: &[u8]) -> Result<String, String> {
    let cipher = Aes256Gcm::new_from_slice(key).map_err(|e| format!("Cipher error: {e}"))?;
    let mut nonce_bytes = [0u8; 12];
    rand::thread_rng().fill_bytes(&mut nonce_bytes);
    let nonce = Nonce::from_slice(&nonce_bytes);
    let ciphertext = cipher
        .encrypt(nonce, plaintext)
        .map_err(|e| format!("Encryption error: {e}"))?;

    let mut combined = Vec::with_capacity(12 + ciphertext.len());
    combined.extend_from_slice(&nonce_bytes);
    combined.extend_from_slice(&ciphertext);
    Ok(B64.encode(combined))
}

pub(crate) fn decrypt_payload(key: &[u8; 32], encoded: &str) -> Result<Vec<u8>, String> {
    let combined = B64
        .decode(encoded.trim())
        .map_err(|e| format!("Invalid vault encoding: {e}"))?;
    if combined.len() < 12 {
        return Err("Corrupted vault data".into());
    }
    let (nonce_bytes, ciphertext) = combined.split_at(12);
    let cipher = Aes256Gcm::new_from_slice(key).map_err(|e| format!("Cipher error: {e}"))?;
    let nonce = Nonce::from_slice(nonce_bytes);
    cipher
        .decrypt(nonce, ciphertext)
        .map_err(|_| "Invalid master password or corrupted vault.".to_string())
}

fn migrate_legacy_file(
    dir: &Path,
    file_name: &str,
    old_key: &[u8; 32],
    new_key: &[u8; 32],
) -> Result<(), String> {
    let path = dir.join(file_name);
    if !path.exists() {
        return Ok(());
    }
    let encoded = fs::read_to_string(&path).map_err(|e| format!("Failed to read {file_name}: {e}"))?;
    if encoded.trim().is_empty() {
        return Ok(());
    }
    let plain = decrypt_payload(old_key, &encoded)?;
    let re_encrypted = encrypt_payload(new_key, &plain)?;
    fs::write(&path, re_encrypted).map_err(|e| format!("Failed to write {file_name}: {e}"))
}

pub fn setup_master_password_in_dir(dir: &Path, password: &str) -> Result<[u8; 32], String> {
    if password.len() < 6 {
        return Err("Master password must be at least 6 characters.".into());
    }
    let meta_path = dir.join("vault.meta.json");
    if meta_path.exists() {
        return Err("Master password is already configured.".into());
    }

    let mut salt = [0u8; 16];
    rand::thread_rng().fill_bytes(&mut salt);
    let key = derive_key(password, &salt)?;
    let verifier_b64 = encrypt_payload(&key, VAULT_VERIFIER)?;

    let legacy_key_path = dir.join("vault.key");
    if legacy_key_path.exists() {
        let encoded = fs::read_to_string(&legacy_key_path)
            .map_err(|e| format!("Failed to read legacy key: {e}"))?;
        let raw = B64
            .decode(encoded.trim())
            .map_err(|e| format!("Invalid legacy key: {e}"))?;
        if raw.len() == 32 {
            let mut old_key = [0u8; 32];
            old_key.copy_from_slice(&raw);
            migrate_legacy_file(dir, "vault.enc", &old_key, &key)?;
            migrate_legacy_file(dir, "snippets.enc", &old_key, &key)?;
            old_key.zeroize();
        }
        let _ = fs::remove_file(&legacy_key_path);
    }

    let meta = VaultMeta {
        salt_b64: B64.encode(salt),
        verifier_b64,
    };
    let meta_json =
        serde_json::to_vec_pretty(&meta).map_err(|e| format!("Serialize error: {e}"))?;
    fs::write(&meta_path, meta_json).map_err(|e| format!("Failed to save vault metadata: {e}"))?;
    Ok(key)
}

pub fn unlock_vault_in_dir(dir: &Path, password: &str) -> Result<[u8; 32], String> {
    let meta_path = dir.join("vault.meta.json");
    if !meta_path.exists() {
        return Err("Master password is not configured yet.".into());
    }
    let raw =
        fs::read(&meta_path).map_err(|e| format!("Failed to read vault metadata: {e}"))?;
    let meta: VaultMeta =
        serde_json::from_slice(&raw).map_err(|e| format!("Invalid vault metadata: {e}"))?;
    let salt = B64
        .decode(meta.salt_b64.trim())
        .map_err(|e| format!("Invalid salt encoding: {e}"))?;
    let key = derive_key(password, &salt)?;
    let verified = decrypt_payload(&key, &meta.verifier_b64)?;
    if verified != VAULT_VERIFIER {
        return Err("Invalid master password.".into());
    }
    Ok(key)
}

pub fn read_hosts_from_dir(dir: &Path, key: &[u8; 32]) -> Result<Vec<HostRecord>, String> {
    let data_path = dir.join("vault.enc");
    if !data_path.exists() {
        return Ok(Vec::new());
    }
    let encoded =
        fs::read_to_string(&data_path).map_err(|e| format!("Failed to read vault: {e}"))?;
    if encoded.trim().is_empty() {
        return Ok(Vec::new());
    }
    let plain = decrypt_payload(key, &encoded)?;
    serde_json::from_slice(&plain).map_err(|e| format!("Failed to parse vault JSON: {e}"))
}

pub fn write_hosts_to_dir(
    dir: &Path,
    key: &[u8; 32],
    hosts: &[HostRecord],
) -> Result<(), String> {
    let json =
        serde_json::to_vec(hosts).map_err(|e| format!("Failed to serialize hosts: {e}"))?;
    let encrypted = encrypt_payload(key, &json)?;
    fs::write(dir.join("vault.enc"), encrypted)
        .map_err(|e| format!("Failed to write vault: {e}"))
}

pub fn save_host_in_dir(
    dir: &Path,
    key: &[u8; 32],
    input: HostInput,
) -> Result<HostRecord, String> {
    let label = input.label.trim().to_string();
    let hostname = input.hostname.trim().to_string();
    let username = input.username.trim().to_string();
    if label.is_empty() || hostname.is_empty() || username.is_empty() {
        return Err("Label, hostname, and username are required.".into());
    }
    if input.port == 0 {
        return Err("Port must be between 1 and 65535.".into());
    }

    let mut hosts = read_hosts_from_dir(dir, key)?;
    let now = now_epoch();

    let record = if let Some(existing_id) = input.id.filter(|id| !id.trim().is_empty()) {
        if let Some(pos) = hosts.iter().position(|h| h.id == existing_id) {
            let created_at = hosts[pos].created_at;
            let updated = HostRecord {
                id: existing_id,
                label,
                hostname,
                port: input.port,
                username,
                group: input.group.trim().to_string(),
                tags: input
                    .tags
                    .into_iter()
                    .map(|t| t.trim().to_string())
                    .filter(|t| !t.is_empty())
                    .collect(),
                auth_type: input.auth_type,
                password: input.password.filter(|s| !s.is_empty()),
                private_key: input.private_key.filter(|s| !s.trim().is_empty()),
                passphrase: input.passphrase.filter(|s| !s.is_empty()),
                jump_host_id: input.jump_host_id.filter(|s| !s.trim().is_empty()),
                startup_command: input.startup_command.filter(|s| !s.trim().is_empty()),
                created_at,
                updated_at: now,
            };
            hosts[pos] = updated.clone();
            updated
        } else {
            return Err("Host not found.".into());
        }
    } else {
        let created = HostRecord {
            id: Uuid::new_v4().to_string(),
            label,
            hostname,
            port: input.port,
            username,
            group: input.group.trim().to_string(),
            tags: input
                .tags
                .into_iter()
                .map(|t| t.trim().to_string())
                .filter(|t| !t.is_empty())
                .collect(),
            auth_type: input.auth_type,
            password: input.password.filter(|s| !s.is_empty()),
            private_key: input.private_key.filter(|s| !s.trim().is_empty()),
            passphrase: input.passphrase.filter(|s| !s.is_empty()),
            jump_host_id: input.jump_host_id.filter(|s| !s.trim().is_empty()),
            startup_command: input.startup_command.filter(|s| !s.trim().is_empty()),
            created_at: now,
            updated_at: now,
        };
        hosts.push(created.clone());
        created
    };

    write_hosts_to_dir(dir, key, &hosts)?;
    Ok(record)
}

pub fn delete_host_in_dir(dir: &Path, key: &[u8; 32], id: &str) -> Result<(), String> {
    let mut hosts = read_hosts_from_dir(dir, key)?;
    let before = hosts.len();
    hosts.retain(|h| h.id != id);
    if hosts.len() == before {
        return Err("Host not found.".into());
    }
    write_hosts_to_dir(dir, key, &hosts)
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EncryptedVaultBackup {
    meta: VaultMeta,
    hosts_enc: Option<String>,
    snippets_enc: Option<String>,
}

pub fn change_master_password_in_dir(
    dir: &Path,
    current_password: &str,
    new_password: &str,
) -> Result<[u8; 32], String> {
    if new_password.len() < 6 {
        return Err("New master password must be at least 6 characters.".into());
    }
    let mut old_key = unlock_vault_in_dir(dir, current_password)?;

    let mut salt = [0u8; 16];
    rand::thread_rng().fill_bytes(&mut salt);
    let new_key = derive_key(new_password, &salt)?;
    let verifier_b64 = encrypt_payload(&new_key, VAULT_VERIFIER)?;

    migrate_legacy_file(dir, "vault.enc", &old_key, &new_key)?;
    migrate_legacy_file(dir, "snippets.enc", &old_key, &new_key)?;
    old_key.zeroize();

    let meta = VaultMeta {
        salt_b64: B64.encode(salt),
        verifier_b64,
    };
    let meta_json =
        serde_json::to_vec_pretty(&meta).map_err(|e| format!("Serialize error: {e}"))?;
    fs::write(dir.join("vault.meta.json"), meta_json)
        .map_err(|e| format!("Failed to save vault metadata: {e}"))?;
    Ok(new_key)
}

pub fn export_encrypted_backup_from_dir(dir: &Path) -> Result<String, String> {
    let meta_raw = fs::read(dir.join("vault.meta.json"))
        .map_err(|e| format!("Failed to read vault metadata: {e}"))?;
    let meta: VaultMeta =
        serde_json::from_slice(&meta_raw).map_err(|e| format!("Invalid vault metadata: {e}"))?;
    let hosts_enc = fs::read_to_string(dir.join("vault.enc")).ok();
    let snippets_enc = fs::read_to_string(dir.join("snippets.enc")).ok();
    let backup = EncryptedVaultBackup {
        meta,
        hosts_enc,
        snippets_enc,
    };
    serde_json::to_string_pretty(&backup).map_err(|e| format!("Failed to export backup: {e}"))
}

pub fn import_encrypted_backup_to_dir(
    dir: &Path,
    active_key: &[u8; 32],
    bundle_json: &str,
    backup_password: &str,
) -> Result<(), String> {
    let backup: EncryptedVaultBackup =
        serde_json::from_str(bundle_json).map_err(|e| format!("Invalid backup file: {e}"))?;
    let salt = B64
        .decode(backup.meta.salt_b64.trim())
        .map_err(|e| format!("Invalid backup salt: {e}"))?;
    let mut backup_key = derive_key(backup_password, &salt)?;
    let verified = decrypt_payload(&backup_key, &backup.meta.verifier_b64)?;
    if verified != VAULT_VERIFIER {
        backup_key.zeroize();
        return Err("Invalid backup master password.".into());
    }

    if let Some(hosts_enc) = backup.hosts_enc.filter(|s| !s.trim().is_empty()) {
        let plain = Zeroizing::new(decrypt_payload(&backup_key, &hosts_enc)?);
        let re_enc = encrypt_payload(active_key, &plain)?;
        fs::write(dir.join("vault.enc"), re_enc)
            .map_err(|e| format!("Failed to write hosts: {e}"))?;
    }
    if let Some(snippets_enc) = backup.snippets_enc.filter(|s| !s.trim().is_empty()) {
        let plain = Zeroizing::new(decrypt_payload(&backup_key, &snippets_enc)?);
        let re_enc = encrypt_payload(active_key, &plain)?;
        fs::write(dir.join("snippets.enc"), re_enc)
            .map_err(|e| format!("Failed to write snippets: {e}"))?;
    }
    backup_key.zeroize();
    Ok(())
}

#[tauri::command]
pub fn vault_status(app: AppHandle, state: State<'_, VaultState>) -> Result<VaultStatus, String> {
    let dir = vault_dir(&app)?;
    let initialized = dir.join("vault.meta.json").exists();
    Ok(VaultStatus {
        initialized,
        unlocked: initialized && state.is_unlocked(),
    })
}

#[tauri::command]
pub fn setup_master_password(
    app: AppHandle,
    state: State<'_, VaultState>,
    password: String,
) -> Result<(), String> {
    let dir = vault_dir(&app)?;
    let key = setup_master_password_in_dir(&dir, &password)?;
    state.set_key(key)
}

#[tauri::command]
pub fn unlock_vault(
    app: AppHandle,
    state: State<'_, VaultState>,
    password: String,
) -> Result<(), String> {
    let dir = vault_dir(&app)?;
    let key = unlock_vault_in_dir(&dir, &password)?;
    state.set_key(key)
}

#[tauri::command]
pub fn lock_vault(state: State<'_, VaultState>) -> Result<(), String> {
    state.clear()
}

#[tauri::command]
pub fn change_master_password(
    app: AppHandle,
    state: State<'_, VaultState>,
    current_password: String,
    new_password: String,
) -> Result<(), String> {
    let dir = vault_dir(&app)?;
    let new_key = change_master_password_in_dir(&dir, &current_password, &new_password)?;
    state.set_key(new_key)
}

#[tauri::command]
pub fn export_vault(app: AppHandle, state: State<'_, VaultState>) -> Result<String, String> {
    let _ = state.get_key()?;
    let dir = vault_dir(&app)?;
    export_encrypted_backup_from_dir(&dir)
}

#[tauri::command]
pub fn import_vault(
    app: AppHandle,
    state: State<'_, VaultState>,
    bundle_json: String,
    backup_password: String,
) -> Result<(), String> {
    let dir = vault_dir(&app)?;
    let key = state.get_key()?;
    import_encrypted_backup_to_dir(&dir, &key, &bundle_json, &backup_password)
}

#[tauri::command]
pub fn list_hosts(app: AppHandle, state: State<'_, VaultState>) -> Result<Vec<HostRecord>, String> {
    let dir = vault_dir(&app)?;
    let key = state.get_key()?;
    read_hosts_from_dir(&dir, &key)
}

#[tauri::command]
pub fn save_host(
    app: AppHandle,
    state: State<'_, VaultState>,
    input: HostInput,
) -> Result<HostRecord, String> {
    let dir = vault_dir(&app)?;
    let key = state.get_key()?;
    save_host_in_dir(&dir, &key, input)
}

#[tauri::command]
pub fn delete_host(
    app: AppHandle,
    state: State<'_, VaultState>,
    id: String,
) -> Result<(), String> {
    let dir = vault_dir(&app)?;
    let key = state.get_key()?;
    delete_host_in_dir(&dir, &key, &id)
}

pub fn parse_ssh_config(content: &str) -> Vec<HostInput> {
    let mut results = Vec::new();
    let mut current: Option<(String, Option<String>, u16, Option<String>, Option<String>)> = None;

    let flush = |item: Option<(String, Option<String>, u16, Option<String>, Option<String>)>,
                 out: &mut Vec<HostInput>| {
        if let Some((alias, hostname, port, user, identity)) = item {
            if !alias.contains('*') && !alias.contains('?') {
                let target_host = hostname.unwrap_or_else(|| alias.clone());
                let private_key = identity.and_then(|p| {
                    let expanded = if let Some(rest) = p.strip_prefix("~/") {
                        dirs_home_join(rest)
                    } else {
                        PathBuf::from(&p)
                    };
                    fs::read_to_string(expanded).ok()
                });
                let auth_type = if private_key.is_some() {
                    AuthType::Key
                } else {
                    AuthType::Agent
                };
                out.push(HostInput {
                    id: None,
                    label: alias,
                    hostname: target_host,
                    port,
                    username: user.unwrap_or_else(|| "root".into()),
                    group: "Imported".into(),
                    tags: vec!["ssh-config".into()],
                    auth_type,
                    password: None,
                    private_key,
                    passphrase: None,
                    jump_host_id: None,
                    startup_command: None,
                });
            }
        }
    };

    for raw_line in content.lines() {
        let line = raw_line.split('#').next().unwrap_or("").trim();
        if line.is_empty() {
            continue;
        }
        let mut parts = line.splitn(2, |c: char| c.is_whitespace() || c == '=');
        let key = parts.next().unwrap_or("").trim().to_lowercase();
        let val = parts.next().unwrap_or("").trim().trim_matches('"').to_string();
        if val.is_empty() {
            continue;
        }
        if key == "host" {
            flush(current.take(), &mut results);
            let first_alias = val.split_whitespace().next().unwrap_or("").to_string();
            if !first_alias.is_empty() {
                current = Some((first_alias, None, 22, None, None));
            }
        } else if let Some(ref mut cur) = current {
            match key.as_str() {
                "hostname" => cur.1 = Some(val),
                "port" => {
                    if let Ok(p) = val.parse::<u16>() {
                        cur.2 = p;
                    }
                }
                "user" => cur.3 = Some(val),
                "identityfile" => cur.4 = Some(val),
                _ => {}
            }
        }
    }
    flush(current, &mut results);
    results
}

fn dirs_home_join(rel: &str) -> PathBuf {
    let home = std::env::var_os("USERPROFILE")
        .or_else(|| std::env::var_os("HOME"))
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from("."));
    home.join(rel)
}

#[tauri::command]
pub fn import_ssh_config(app: AppHandle, state: State<'_, VaultState>) -> Result<usize, String> {
    let dir = vault_dir(&app)?;
    let key = state.get_key()?;
    let config_path = app
        .path()
        .home_dir()
        .map_err(|e| format!("Failed to resolve home dir: {e}"))?
        .join(".ssh")
        .join("config");
    if !config_path.exists() {
        return Err("No ~/.ssh/config file found.".into());
    }
    let content = fs::read_to_string(&config_path)
        .map_err(|e| format!("Failed to read ~/.ssh/config: {e}"))?;
    let parsed = parse_ssh_config(&content);
    let existing = read_hosts_from_dir(&dir, &key)?;
    let mut imported = 0usize;
    for input in parsed {
        let already = existing
            .iter()
            .any(|h| h.hostname == input.hostname && h.port == input.port && h.username == input.username);
        if !already {
            save_host_in_dir(&dir, &key, input)?;
            imported += 1;
        }
    }
    Ok(imported)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_vault_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("termnox_test_{}_{}", name, Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn master_password_and_vault_crud_roundtrip() {
        let dir = temp_vault_dir("master_crud");
        let key = setup_master_password_in_dir(&dir, "correct-horse-battery").unwrap();
        assert!(!dir.join("vault.key").exists());

        assert!(unlock_vault_in_dir(&dir, "wrong-password").is_err());
        let unlocked_key = unlock_vault_in_dir(&dir, "correct-horse-battery").unwrap();
        assert_eq!(key, unlocked_key);

        let saved = save_host_in_dir(
            &dir,
            &key,
            HostInput {
                id: None,
                label: "Prod Web".into(),
                hostname: "192.168.1.10".into(),
                port: 22,
                username: "deploy".into(),
                group: "Production".into(),
                tags: vec!["web".into(), "linux".into()],
                auth_type: AuthType::Password,
                password: Some("s3cr3t".into()),
                private_key: None,
                passphrase: None,
                jump_host_id: None,
                startup_command: Some("tmux attach || tmux".into()),
            },
        )
        .expect("save should succeed");

        let raw_file = fs::read_to_string(dir.join("vault.enc")).unwrap();
        assert!(!raw_file.contains("s3cr3t"));
        assert!(!raw_file.contains("192.168.1.10"));

        let listed = read_hosts_from_dir(&dir, &key).unwrap();
        assert_eq!(listed.len(), 1);
        assert_eq!(listed[0].label, "Prod Web");
        assert_eq!(listed[0].password.as_deref(), Some("s3cr3t"));

        delete_host_in_dir(&dir, &key, &saved.id).unwrap();
        assert!(read_hosts_from_dir(&dir, &key).unwrap().is_empty());

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn change_password_and_backup_roundtrip() {
        let dir = temp_vault_dir("backup");
        let key1 = setup_master_password_in_dir(&dir, "old-password-1").unwrap();
        save_host_in_dir(
            &dir,
            &key1,
            HostInput {
                id: None,
                label: "DB Server".into(),
                hostname: "10.0.0.5".into(),
                port: 22,
                username: "postgres".into(),
                group: "Database".into(),
                tags: vec![],
                auth_type: AuthType::Password,
                password: Some("db-pass".into()),
                private_key: None,
                passphrase: None,
                jump_host_id: None,
                startup_command: Some("tmux attach || tmux".into()),
            },
        )
        .unwrap();

        let backup = export_encrypted_backup_from_dir(&dir).unwrap();
        let key2 =
            change_master_password_in_dir(&dir, "old-password-1", "new-password-2").unwrap();
        assert!(unlock_vault_in_dir(&dir, "old-password-1").is_err());
        assert_eq!(unlock_vault_in_dir(&dir, "new-password-2").unwrap(), key2);

        let hosts = read_hosts_from_dir(&dir, &key2).unwrap();
        assert_eq!(hosts.len(), 1);
        assert_eq!(hosts[0].password.as_deref(), Some("db-pass"));

        import_encrypted_backup_to_dir(&dir, &key2, &backup, "old-password-1").unwrap();
        let restored = read_hosts_from_dir(&dir, &key2).unwrap();
        assert_eq!(restored.len(), 1);
        assert_eq!(restored[0].label, "DB Server");

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn parse_ssh_config_extracts_hosts() {
        let cfg = r#"
# Comment
Host *
    ServerAliveInterval 60

Host prod-api
    HostName 203.0.113.10
    User ubuntu
    Port 2222
"#;
        let parsed = parse_ssh_config(cfg);
        assert_eq!(parsed.len(), 1);
        assert_eq!(parsed[0].label, "prod-api");
        assert_eq!(parsed[0].hostname, "203.0.113.10");
        assert_eq!(parsed[0].username, "ubuntu");
        assert_eq!(parsed[0].port, 2222);
    }
}
