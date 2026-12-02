use crate::vault::{decrypt_payload, encrypt_payload, now_epoch, vault_dir, VaultState};
use serde::{Deserialize, Serialize};
use std::{fs, path::Path};
use tauri::{AppHandle, State};
use uuid::Uuid;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SnippetRecord {
    pub id: String,
    pub name: String,
    pub command: String,
    pub category: String,
    pub created_at: u64,
    pub updated_at: u64,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SnippetInput {
    pub id: Option<String>,
    pub name: String,
    pub command: String,
    pub category: String,
}

pub fn read_snippets_from_dir(dir: &Path, key: &[u8; 32]) -> Result<Vec<SnippetRecord>, String> {
    let data_path = dir.join("snippets.enc");
    if !data_path.exists() {
        return Ok(Vec::new());
    }
    let encoded =
        fs::read_to_string(&data_path).map_err(|e| format!("Failed to read snippets: {e}"))?;
    if encoded.trim().is_empty() {
        return Ok(Vec::new());
    }
    let plain = decrypt_payload(key, &encoded)?;
    serde_json::from_slice(&plain).map_err(|e| format!("Failed to parse snippets JSON: {e}"))
}

pub fn write_snippets_to_dir(
    dir: &Path,
    key: &[u8; 32],
    items: &[SnippetRecord],
) -> Result<(), String> {
    let json =
        serde_json::to_vec(items).map_err(|e| format!("Failed to serialize snippets: {e}"))?;
    let encrypted = encrypt_payload(key, &json)?;
    fs::write(dir.join("snippets.enc"), encrypted)
        .map_err(|e| format!("Failed to write snippets: {e}"))
}

pub fn save_snippet_in_dir(
    dir: &Path,
    key: &[u8; 32],
    input: SnippetInput,
) -> Result<SnippetRecord, String> {
    let name = input.name.trim().to_string();
    let command = input.command.trim().to_string();
    if name.is_empty() || command.is_empty() {
        return Err("Snippet name and command are required.".into());
    }

    let mut items = read_snippets_from_dir(dir, key)?;
    let now = now_epoch();

    let record = if let Some(existing_id) = input.id.filter(|id| !id.trim().is_empty()) {
        if let Some(pos) = items.iter().position(|s| s.id == existing_id) {
            let created_at = items[pos].created_at;
            let updated = SnippetRecord {
                id: existing_id,
                name,
                command,
                category: input.category.trim().to_string(),
                created_at,
                updated_at: now,
            };
            items[pos] = updated.clone();
            updated
        } else {
            return Err("Snippet not found.".into());
        }
    } else {
        let created = SnippetRecord {
            id: Uuid::new_v4().to_string(),
            name,
            command,
            category: input.category.trim().to_string(),
            created_at: now,
            updated_at: now,
        };
        items.push(created.clone());
        created
    };

    write_snippets_to_dir(dir, key, &items)?;
    Ok(record)
}

pub fn delete_snippet_in_dir(dir: &Path, key: &[u8; 32], id: &str) -> Result<(), String> {
    let mut items = read_snippets_from_dir(dir, key)?;
    let before = items.len();
    items.retain(|s| s.id != id);
    if items.len() == before {
        return Err("Snippet not found.".into());
    }
    write_snippets_to_dir(dir, key, &items)
}

#[tauri::command]
pub fn list_snippets(
    app: AppHandle,
    state: State<'_, VaultState>,
) -> Result<Vec<SnippetRecord>, String> {
    let dir = vault_dir(&app)?;
    let key = state.get_key()?;
    read_snippets_from_dir(&dir, &key)
}

#[tauri::command]
pub fn save_snippet(
    app: AppHandle,
    state: State<'_, VaultState>,
    input: SnippetInput,
) -> Result<SnippetRecord, String> {
    let dir = vault_dir(&app)?;
    let key = state.get_key()?;
    save_snippet_in_dir(&dir, &key, input)
}

#[tauri::command]
pub fn delete_snippet(
    app: AppHandle,
    state: State<'_, VaultState>,
    id: String,
) -> Result<(), String> {
    let dir = vault_dir(&app)?;
    let key = state.get_key()?;
    delete_snippet_in_dir(&dir, &key, &id)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    fn temp_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("termnox_snip_{}_{}", name, Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn snippets_crud_roundtrip() {
        let dir = temp_dir("crud");
        let key = [7u8; 32];
        let saved = save_snippet_in_dir(
            &dir,
            &key,
            SnippetInput {
                id: None,
                name: "Disk Usage".into(),
                command: "df -h".into(),
                category: "System".into(),
            },
        )
        .unwrap();

        let items = read_snippets_from_dir(&dir, &key).unwrap();
        assert_eq!(items.len(), 1);
        assert_eq!(items[0].command, "df -h");

        delete_snippet_in_dir(&dir, &key, &saved.id).unwrap();
        assert!(read_snippets_from_dir(&dir, &key).unwrap().is_empty());

        let _ = fs::remove_dir_all(&dir);
    }
}
