use base64::{engine::general_purpose::STANDARD as B64, Engine};
use portable_pty::{native_pty_system, CommandBuilder, MasterPty, PtySize};
use serde::Serialize;
use std::{
    collections::HashMap,
    io::{Read, Write},
    sync::{Arc, Mutex},
};
use tauri::{AppHandle, Emitter, State};
use uuid::Uuid;

struct LocalSessionHandle {
    master: Box<dyn MasterPty + Send>,
    writer: Box<dyn Write + Send>,
}

#[derive(Default)]
pub struct LocalShellManager {
    sessions: Arc<Mutex<HashMap<String, LocalSessionHandle>>>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct LocalDataPayload {
    session_id: String,
    data_b64: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct LocalStatusPayload {
    session_id: String,
    status: String,
    message: Option<String>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ShellProfile {
    pub id: String,
    pub label: String,
    pub command: String,
}

fn find_in_path(exe: &str) -> Option<String> {
    if std::path::Path::new(exe).is_absolute() {
        return std::path::Path::new(exe)
            .exists()
            .then(|| exe.to_string());
    }
    let path_var = std::env::var_os("PATH")?;
    for dir in std::env::split_paths(&path_var) {
        let candidate = dir.join(exe);
        if candidate.is_file() {
            return Some(candidate.to_string_lossy().to_string());
        }
    }
    None
}

fn detect_shell_profiles() -> Vec<ShellProfile> {
    let mut profiles = Vec::new();
    #[cfg(windows)]
    {
        let candidates = [
            ("pwsh", "PowerShell 7", "pwsh.exe"),
            ("powershell", "Windows PowerShell", "powershell.exe"),
            ("cmd", "Command Prompt (CMD)", "cmd.exe"),
            (
                "git-bash",
                "Git Bash",
                r"C:\Program Files\Git\bin\bash.exe",
            ),
            ("wsl", "WSL", "wsl.exe"),
        ];
        for (id, label, exe) in candidates {
            if let Some(resolved) = find_in_path(exe) {
                profiles.push(ShellProfile {
                    id: id.into(),
                    label: label.into(),
                    command: resolved,
                });
            }
        }
        if profiles.is_empty() {
            profiles.push(ShellProfile {
                id: "powershell".into(),
                label: "Windows PowerShell".into(),
                command: "powershell.exe".into(),
            });
        }
    }
    #[cfg(not(windows))]
    {
        let candidates = [
            ("zsh", "Zsh", "/bin/zsh"),
            ("bash", "Bash", "/bin/bash"),
            ("sh", "Shell (sh)", "/bin/sh"),
        ];
        for (id, label, exe) in candidates {
            if std::path::Path::new(exe).exists() {
                profiles.push(ShellProfile {
                    id: id.into(),
                    label: label.into(),
                    command: exe.into(),
                });
            }
        }
        if profiles.is_empty() {
            profiles.push(ShellProfile {
                id: "sh".into(),
                label: "Shell".into(),
                command: "sh".into(),
            });
        }
    }
    profiles
}

#[tauri::command]
pub fn list_local_shells() -> Vec<ShellProfile> {
    detect_shell_profiles()
}

#[tauri::command]
pub fn connect_local_shell(
    app: AppHandle,
    state: State<'_, LocalShellManager>,
    cols: u16,
    rows: u16,
    shell_id: Option<String>,
) -> Result<String, String> {
    let profiles = detect_shell_profiles();
    let selected = shell_id
        .as_deref()
        .and_then(|id| profiles.iter().find(|p| p.id == id))
        .unwrap_or(&profiles[0]);

    let pty_system = native_pty_system();
    let pair = pty_system
        .openpty(PtySize {
            rows: rows.max(5),
            cols: cols.max(20),
            pixel_width: 0,
            pixel_height: 0,
        })
        .map_err(|e| format!("Failed to open PTY: {e}"))?;

    let mut cmd = CommandBuilder::new(&selected.command);
    if selected.id == "git-bash" {
        cmd.arg("--login");
        cmd.arg("-i");
    }
    let mut child = pair
        .slave
        .spawn_command(cmd)
        .map_err(|e| format!("Failed to spawn {}: {e}", selected.label))?;
    drop(pair.slave);

    let mut reader = pair
        .master
        .try_clone_reader()
        .map_err(|e| format!("Failed to clone PTY reader: {e}"))?;
    let writer = pair
        .master
        .take_writer()
        .map_err(|e| format!("Failed to take PTY writer: {e}"))?;

    let session_id = Uuid::new_v4().to_string();
    state
        .sessions
        .lock()
        .map_err(|_| "Local shell lock poisoned.".to_string())?
        .insert(
            session_id.clone(),
            LocalSessionHandle {
                master: pair.master,
                writer,
            },
        );

    let _ = app.emit(
        "ssh-status",
        LocalStatusPayload {
            session_id: session_id.clone(),
            status: "connected".into(),
            message: None,
        },
    );

    let sessions = Arc::clone(&state.sessions);
    let sid = session_id.clone();
    std::thread::spawn(move || {
        let mut buf = [0u8; 4096];
        loop {
            match reader.read(&mut buf) {
                Ok(0) | Err(_) => break,
                Ok(n) => {
                    let _ = app.emit(
                        "ssh-data",
                        LocalDataPayload {
                            session_id: sid.clone(),
                            data_b64: B64.encode(&buf[..n]),
                        },
                    );
                }
            }
        }
        let _ = child.wait();
        if let Ok(mut guard) = sessions.lock() {
            guard.remove(&sid);
        }
        let _ = app.emit(
            "ssh-status",
            LocalStatusPayload {
                session_id: sid,
                status: "closed".into(),
                message: None,
            },
        );
    });

    Ok(session_id)
}

#[tauri::command]
pub fn write_local_shell(
    state: State<'_, LocalShellManager>,
    session_id: String,
    data_b64: String,
) -> Result<(), String> {
    let bytes = B64
        .decode(data_b64)
        .map_err(|e| format!("Invalid input encoding: {e}"))?;
    let mut guard = state
        .sessions
        .lock()
        .map_err(|_| "Local shell lock poisoned.".to_string())?;
    let handle = guard
        .get_mut(&session_id)
        .ok_or_else(|| "Local shell session not active.".to_string())?;
    handle
        .writer
        .write_all(&bytes)
        .map_err(|e| format!("Write failed: {e}"))?;
    handle.writer.flush().map_err(|e| format!("Flush failed: {e}"))
}

#[tauri::command]
pub fn resize_local_shell(
    state: State<'_, LocalShellManager>,
    session_id: String,
    cols: u16,
    rows: u16,
) -> Result<(), String> {
    let guard = state
        .sessions
        .lock()
        .map_err(|_| "Local shell lock poisoned.".to_string())?;
    if let Some(handle) = guard.get(&session_id) {
        let _ = handle.master.resize(PtySize {
            rows: rows.max(5),
            cols: cols.max(20),
            pixel_width: 0,
            pixel_height: 0,
        });
    }
    Ok(())
}

#[tauri::command]
pub fn close_local_shell(
    state: State<'_, LocalShellManager>,
    session_id: String,
) -> Result<(), String> {
    if let Ok(mut guard) = state.sessions.lock() {
        guard.remove(&session_id);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn local_pty_spawns_and_echoes() {
        let pty_system = native_pty_system();
        let pair = pty_system
            .openpty(PtySize {
                rows: 24,
                cols: 80,
                pixel_width: 0,
                pixel_height: 0,
            })
            .unwrap();
        let shell_cmd = if cfg!(windows) { "cmd.exe" } else { "sh" };
        let mut child = pair.slave.spawn_command(CommandBuilder::new(shell_cmd)).unwrap();
        drop(pair.slave);

        let mut reader = pair.master.try_clone_reader().unwrap();
        let mut writer = pair.master.take_writer().unwrap();
        let cmd_line = if cfg!(windows) {
            b"echo TERMNOX_PTY_OK\r\nexit\r\n".as_slice()
        } else {
            b"echo TERMNOX_PTY_OK\nexit\n".as_slice()
        };
        writer.write_all(cmd_line).unwrap();
        writer.flush().unwrap();

        let mut output = String::new();
        let mut buf = [0u8; 1024];
        loop {
            match reader.read(&mut buf) {
                Ok(0) | Err(_) => break,
                Ok(n) => {
                    output.push_str(&String::from_utf8_lossy(&buf[..n]));
                    if output.contains("TERMNOX_PTY_OK") {
                        break;
                    }
                }
            }
        }
        let _ = child.kill();
        assert!(output.contains("TERMNOX_PTY_OK"));
    }

    #[test]
    fn list_local_shells_returns_at_least_one() {
        let shells = list_local_shells();
        assert!(!shells.is_empty());
    }
}
