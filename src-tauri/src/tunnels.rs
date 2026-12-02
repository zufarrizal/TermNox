use crate::ssh::{connect_authenticated_session_with_hosts, ClientHandler};
use crate::vault::{decrypt_payload, encrypt_payload, read_hosts_from_dir, vault_dir, VaultState};
use russh::client::Handle;
use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    fs,
    net::{Ipv4Addr, Ipv6Addr},
    path::Path,
    sync::Arc,
};
use tauri::{AppHandle, Manager, State};
use tokio::{
    io::{copy_bidirectional, AsyncReadExt, AsyncWriteExt},
    net::{TcpListener, TcpStream},
    sync::{oneshot, Mutex},
};
use uuid::Uuid;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TunnelInfo {
    pub id: String,
    pub mode: String,
    pub host_id: String,
    pub host_label: String,
    pub local_port: u16,
    pub remote_host: String,
    pub remote_port: u16,
}

struct ActiveTunnel {
    info: TunnelInfo,
    stop_tx: oneshot::Sender<()>,
}

#[derive(Default)]
pub struct TunnelManager {
    tunnels: Arc<Mutex<HashMap<String, ActiveTunnel>>>,
}

async fn handle_socks5_client(mut stream: TcpStream, session: Arc<Handle<ClientHandler>>) {
    let mut header = [0u8; 2];
    if stream.read_exact(&mut header).await.is_err() || header[0] != 0x05 {
        return;
    }
    let nmethods = header[1] as usize;
    let mut methods = vec![0u8; nmethods];
    if stream.read_exact(&mut methods).await.is_err() {
        return;
    }
    if stream.write_all(&[0x05, 0x00]).await.is_err() {
        return;
    }

    let mut req = [0u8; 4];
    if stream.read_exact(&mut req).await.is_err() || req[0] != 0x05 || req[1] != 0x01 {
        let _ = stream
            .write_all(&[0x05, 0x07, 0x00, 0x01, 0, 0, 0, 0, 0, 0])
            .await;
        return;
    }

    let target_host = match req[3] {
        0x01 => {
            let mut ip = [0u8; 4];
            if stream.read_exact(&mut ip).await.is_err() {
                return;
            }
            Ipv4Addr::from(ip).to_string()
        }
        0x03 => {
            let mut len = [0u8; 1];
            if stream.read_exact(&mut len).await.is_err() {
                return;
            }
            let mut dom = vec![0u8; len[0] as usize];
            if stream.read_exact(&mut dom).await.is_err() {
                return;
            }
            String::from_utf8_lossy(&dom).to_string()
        }
        0x04 => {
            let mut ip = [0u8; 16];
            if stream.read_exact(&mut ip).await.is_err() {
                return;
            }
            Ipv6Addr::from(ip).to_string()
        }
        _ => return,
    };

    let mut port_buf = [0u8; 2];
    if stream.read_exact(&mut port_buf).await.is_err() {
        return;
    }
    let target_port = u16::from_be_bytes(port_buf);

    match session
        .channel_open_direct_tcpip(&target_host, target_port as u32, "127.0.0.1", 0)
        .await
    {
        Ok(channel) => {
            if stream
                .write_all(&[0x05, 0x00, 0x00, 0x01, 0, 0, 0, 0, 0, 0])
                .await
                .is_err()
            {
                return;
            }
            let mut ch_stream = channel.into_stream();
            let _ = copy_bidirectional(&mut stream, &mut ch_stream).await;
        }
        Err(_) => {
            let _ = stream
                .write_all(&[0x05, 0x05, 0x00, 0x01, 0, 0, 0, 0, 0, 0])
                .await;
        }
    }
}

#[tauri::command]
pub async fn start_tunnel(
    app: AppHandle,
    vault: State<'_, VaultState>,
    mgr: State<'_, TunnelManager>,
    host_id: String,
    mode: String,
    local_port: u16,
    remote_host: String,
    remote_port: u16,
) -> Result<TunnelInfo, String> {
    let normalized_mode = match mode.as_str() {
        "local" | "remote" | "socks5" => mode,
        _ => return Err("Mode must be local, remote, or socks5.".into()),
    };

    if normalized_mode == "local"
        && (local_port == 0 || remote_port == 0 || remote_host.trim().is_empty())
    {
        return Err("Valid local port, remote host, and remote port are required.".into());
    }
    if normalized_mode == "socks5" && local_port == 0 {
        return Err("Valid local port is required for SOCKS5.".into());
    }
    if normalized_mode == "remote" && remote_port == 0 {
        return Err("Valid remote port is required for Remote Forward.".into());
    }

    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Failed to resolve app data dir: {e}"))?;
    let key = vault.get_key()?;
    let hosts = read_hosts_from_dir(&dir, &key)?;
    let host = hosts
        .iter()
        .find(|h| h.id == host_id)
        .cloned()
        .ok_or_else(|| "Host not found in vault.".to_string())?;

    let mut ssh_session =
        connect_authenticated_session_with_hosts(&app, &host, &hosts).await?;

    let tunnel_id = Uuid::new_v4().to_string();
    let info = TunnelInfo {
        id: tunnel_id.clone(),
        mode: normalized_mode.clone(),
        host_id,
        host_label: host.label,
        local_port,
        remote_host: if normalized_mode == "socks5" {
            "SOCKS5".into()
        } else {
            remote_host.trim().to_string()
        },
        remote_port,
    };

    let (stop_tx, mut stop_rx) = oneshot::channel::<()>();

    if normalized_mode == "remote" {
        ssh_session
            .tcpip_forward("0.0.0.0", remote_port as u32)
            .await
            .map_err(|e| format!("Remote forward failed: {e}"))?;

        mgr.tunnels.lock().await.insert(
            tunnel_id.clone(),
            ActiveTunnel {
                info: info.clone(),
                stop_tx,
            },
        );

        let tunnels_map = Arc::clone(&mgr.tunnels);
        let tid = tunnel_id.clone();
        tauri::async_runtime::spawn(async move {
            let _ = stop_rx.await;
            let _ = ssh_session
                .cancel_tcpip_forward("0.0.0.0", remote_port as u32)
                .await;
            tunnels_map.lock().await.remove(&tid);
        });
        return Ok(info);
    }

    let listener = TcpListener::bind(("127.0.0.1", local_port))
        .await
        .map_err(|e| format!("Failed to bind 127.0.0.1:{local_port}: {e}"))?;

    mgr.tunnels.lock().await.insert(
        tunnel_id.clone(),
        ActiveTunnel {
            info: info.clone(),
            stop_tx,
        },
    );

    let shared_session = Arc::new(ssh_session);
    let rhost = info.remote_host.clone();
    let rport = info.remote_port as u32;
    let tunnels_map = Arc::clone(&mgr.tunnels);
    let tid = tunnel_id.clone();
    let is_socks5 = normalized_mode == "socks5";

    tauri::async_runtime::spawn(async move {
        loop {
            tokio::select! {
                _ = &mut stop_rx => break,
                accepted = listener.accept() => {
                    match accepted {
                        Ok((mut tcp_stream, _)) => {
                            let session = Arc::clone(&shared_session);
                            if is_socks5 {
                                tauri::async_runtime::spawn(async move {
                                    handle_socks5_client(tcp_stream, session).await;
                                });
                            } else {
                                let target_host = rhost.clone();
                                tauri::async_runtime::spawn(async move {
                                    if let Ok(channel) = session
                                        .channel_open_direct_tcpip(&target_host, rport, "127.0.0.1", 0)
                                        .await
                                    {
                                        let mut ch_stream = channel.into_stream();
                                        let _ = copy_bidirectional(&mut tcp_stream, &mut ch_stream).await;
                                    }
                                });
                            }
                        }
                        Err(_) => break,
                    }
                }
            }
        }
        tunnels_map.lock().await.remove(&tid);
    });

    Ok(info)
}

#[tauri::command]
pub async fn stop_tunnel(mgr: State<'_, TunnelManager>, tunnel_id: String) -> Result<(), String> {
    if let Some(active) = mgr.tunnels.lock().await.remove(&tunnel_id) {
        let _ = active.stop_tx.send(());
    }
    Ok(())
}

#[tauri::command]
pub async fn list_tunnels(mgr: State<'_, TunnelManager>) -> Result<Vec<TunnelInfo>, String> {
    let guard = mgr.tunnels.lock().await;
    Ok(guard.values().map(|t| t.info.clone()).collect())
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TunnelProfile {
    pub id: String,
    pub name: String,
    pub mode: String,
    pub host_id: String,
    pub local_port: u16,
    pub remote_host: String,
    pub remote_port: u16,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TunnelProfileInput {
    pub id: Option<String>,
    pub name: String,
    pub mode: String,
    pub host_id: String,
    pub local_port: u16,
    pub remote_host: String,
    pub remote_port: u16,
}

pub fn read_tunnel_profiles_from_dir(
    dir: &Path,
    key: &[u8; 32],
) -> Result<Vec<TunnelProfile>, String> {
    let path = dir.join("tunnel_profiles.enc");
    if !path.exists() {
        return Ok(Vec::new());
    }
    let encoded = fs::read_to_string(&path).map_err(|e| format!("Failed to read profiles: {e}"))?;
    if encoded.trim().is_empty() {
        return Ok(Vec::new());
    }
    let plain = decrypt_payload(key, &encoded)?;
    serde_json::from_slice(&plain).map_err(|e| format!("Failed to parse tunnel profiles: {e}"))
}

fn write_tunnel_profiles_to_dir(
    dir: &Path,
    key: &[u8; 32],
    profiles: &[TunnelProfile],
) -> Result<(), String> {
    let json =
        serde_json::to_vec(profiles).map_err(|e| format!("Failed to serialize profiles: {e}"))?;
    let encrypted = encrypt_payload(key, &json)?;
    fs::write(dir.join("tunnel_profiles.enc"), encrypted)
        .map_err(|e| format!("Failed to write tunnel profiles: {e}"))
}

pub fn save_tunnel_profile_in_dir(
    dir: &Path,
    key: &[u8; 32],
    input: TunnelProfileInput,
) -> Result<TunnelProfile, String> {
    let name = input.name.trim().to_string();
    if name.is_empty() || input.host_id.trim().is_empty() {
        return Err("Profile name and host are required.".into());
    }
    let mut profiles = read_tunnel_profiles_from_dir(dir, key)?;
    let record = if let Some(existing_id) = input.id.filter(|s| !s.trim().is_empty()) {
        if let Some(pos) = profiles.iter().position(|p| p.id == existing_id) {
            let updated = TunnelProfile {
                id: existing_id,
                name,
                mode: input.mode,
                host_id: input.host_id,
                local_port: input.local_port,
                remote_host: input.remote_host,
                remote_port: input.remote_port,
            };
            profiles[pos] = updated.clone();
            updated
        } else {
            return Err("Tunnel profile not found.".into());
        }
    } else {
        let created = TunnelProfile {
            id: Uuid::new_v4().to_string(),
            name,
            mode: input.mode,
            host_id: input.host_id,
            local_port: input.local_port,
            remote_host: input.remote_host,
            remote_port: input.remote_port,
        };
        profiles.push(created.clone());
        created
    };
    write_tunnel_profiles_to_dir(dir, key, &profiles)?;
    Ok(record)
}

pub fn delete_tunnel_profile_in_dir(dir: &Path, key: &[u8; 32], id: &str) -> Result<(), String> {
    let mut profiles = read_tunnel_profiles_from_dir(dir, key)?;
    let before = profiles.len();
    profiles.retain(|p| p.id != id);
    if profiles.len() == before {
        return Err("Tunnel profile not found.".into());
    }
    write_tunnel_profiles_to_dir(dir, key, &profiles)
}

#[tauri::command]
pub fn list_tunnel_profiles(
    app: AppHandle,
    vault: State<'_, VaultState>,
) -> Result<Vec<TunnelProfile>, String> {
    let key = vault.get_key()?;
    let dir = vault_dir(&app)?;
    read_tunnel_profiles_from_dir(&dir, &key)
}

#[tauri::command]
pub fn save_tunnel_profile(
    app: AppHandle,
    vault: State<'_, VaultState>,
    input: TunnelProfileInput,
) -> Result<TunnelProfile, String> {
    let key = vault.get_key()?;
    let dir = vault_dir(&app)?;
    save_tunnel_profile_in_dir(&dir, &key, input)
}

#[tauri::command]
pub fn delete_tunnel_profile(
    app: AppHandle,
    vault: State<'_, VaultState>,
    id: String,
) -> Result<(), String> {
    let key = vault.get_key()?;
    let dir = vault_dir(&app)?;
    delete_tunnel_profile_in_dir(&dir, &key, &id)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::vault::setup_master_password_in_dir;

    #[test]
    fn tunnel_profiles_crud_roundtrip() {
        let dir = std::env::temp_dir().join(format!("termnox_tunnels_{}", Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        let key = setup_master_password_in_dir(&dir, "tunnel-test-pass").unwrap();
        let saved = save_tunnel_profile_in_dir(
            &dir,
            &key,
            TunnelProfileInput {
                id: None,
                name: "Prod Postgres".into(),
                mode: "local".into(),
                host_id: "h1".into(),
                local_port: 5432,
                remote_host: "127.0.0.1".into(),
                remote_port: 5432,
            },
        )
        .unwrap();
        let list = read_tunnel_profiles_from_dir(&dir, &key).unwrap();
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].name, "Prod Postgres");
        delete_tunnel_profile_in_dir(&dir, &key, &saved.id).unwrap();
        assert!(read_tunnel_profiles_from_dir(&dir, &key).unwrap().is_empty());
        let _ = fs::remove_dir_all(&dir);
    }
}
