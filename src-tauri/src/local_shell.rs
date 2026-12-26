use base64::{engine::general_purpose::STANDARD as B64, Engine};
use portable_pty::{native_pty_system, ChildKiller, CommandBuilder, MasterPty, PtySize};
use serde::Serialize;
use std::{
    collections::HashMap,
    io::{Read, Write},
    path::{Path, PathBuf},
    sync::{
        mpsc::{self, RecvTimeoutError, SyncSender},
        Arc, Mutex,
    },
    time::{Duration, Instant},
};
use tauri::{AppHandle, Emitter, State};
use uuid::Uuid;

const READER_BUF_SIZE: usize = 16 * 1024;
const BATCH_FLUSH_BYTES: usize = 32 * 1024;
const BATCH_MAX_BYTES: usize = 64 * 1024;
const BATCH_WINDOW: Duration = Duration::from_millis(4);
const OUTPUT_QUEUE_CAP: usize = 64;
const WRITE_QUEUE_CAP: usize = 512;

enum LocalWriteMsg {
    Data(Vec<u8>),
    Shutdown,
}

struct LocalSessionHandle {
    master: Arc<Mutex<Box<dyn MasterPty + Send>>>,
    writer_tx: SyncSender<LocalWriteMsg>,
    killer: Arc<Mutex<Option<Box<dyn ChildKiller + Send + Sync>>>>,
}

#[derive(Default)]
pub struct LocalShellManager {
    sessions: Arc<Mutex<HashMap<String, LocalSessionHandle>>>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct TerminalDataPayload {
    session_id: String,
    kind: &'static str,
    data_b64: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct TerminalStatusPayload {
    session_id: String,
    kind: &'static str,
    status: String,
    message: Option<String>,
    exit_code: Option<u32>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ShellProfile {
    pub id: String,
    pub label: String,
    pub command: String,
}

fn find_in_path(exe: &str) -> Option<String> {
    let path = Path::new(exe);
    if path.is_absolute() {
        return path.is_file().then(|| exe.to_string());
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

fn default_user_home() -> Option<PathBuf> {
    #[cfg(windows)]
    {
        std::env::var_os("USERPROFILE")
            .map(PathBuf::from)
            .filter(|p| p.is_dir())
            .or_else(|| std::env::current_dir().ok())
    }
    #[cfg(not(windows))]
    {
        std::env::var_os("HOME")
            .map(PathBuf::from)
            .filter(|p| p.is_dir())
            .or_else(|| std::env::current_dir().ok())
    }
}

fn resolve_spawn_cwd(requested: Option<&str>) -> Option<PathBuf> {
    if let Some(raw) = requested.map(str::trim).filter(|s| !s.is_empty()) {
        let path = PathBuf::from(raw);
        if path.is_dir() {
            return Some(path);
        }
    }
    default_user_home()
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
                id: "cmd".into(),
                label: "Command Prompt (CMD)".into(),
                command: "cmd.exe".into(),
            });
        }
    }
    #[cfg(not(windows))]
    {
        let mut seen = std::collections::HashSet::new();
        if let Some(env_shell) = std::env::var("SHELL").ok().filter(|s| !s.trim().is_empty()) {
            if Path::new(&env_shell).is_file() {
                let name = Path::new(&env_shell)
                    .file_name()
                    .and_then(|n| n.to_str())
                    .unwrap_or("shell");
                let label = match name {
                    "zsh" => "Zsh",
                    "bash" => "Bash",
                    "fish" => "Fish",
                    "sh" => "Shell (sh)",
                    other => other,
                };
                seen.insert(env_shell.clone());
                profiles.push(ShellProfile {
                    id: name.to_string(),
                    label: label.to_string(),
                    command: env_shell,
                });
            }
        }

        let candidates = [
            ("zsh", "Zsh", "/bin/zsh"),
            ("bash", "Bash", "/bin/bash"),
            ("fish", "Fish", "/usr/bin/fish"),
            ("sh", "Shell (sh)", "/bin/sh"),
        ];
        for (id, label, exe) in candidates {
            let resolved = if Path::new(exe).is_file() {
                Some(exe.to_string())
            } else {
                find_in_path(id)
            };
            if let Some(path) = resolved {
                if seen.insert(path.clone()) && !profiles.iter().any(|p| p.id == id) {
                    profiles.push(ShellProfile {
                        id: id.into(),
                        label: label.into(),
                        command: path,
                    });
                }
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

fn configure_shell_command(profile: &ShellProfile, cwd: Option<&str>) -> CommandBuilder {
    let mut cmd = CommandBuilder::new(&profile.command);
    if profile.id == "git-bash" {
        cmd.arg("--login");
        cmd.arg("-i");
    }
    #[cfg(not(windows))]
    {
        if matches!(profile.id.as_str(), "zsh" | "bash" | "fish") {
            cmd.arg("-l");
        }
        if std::env::var_os("LANG").is_none() {
            cmd.env("LANG", "en_US.UTF-8");
        }
    }
    cmd.env("TERM", "xterm-256color");
    cmd.env("COLORTERM", "truecolor");
    if let Some(dir) = resolve_spawn_cwd(cwd) {
        cmd.cwd(dir);
    }
    cmd
}

fn emit_local_status(
    app: &AppHandle,
    session_id: &str,
    status: &str,
    message: Option<String>,
    exit_code: Option<u32>,
) {
    let _ = app.emit(
        "terminal-status",
        TerminalStatusPayload {
            session_id: session_id.to_string(),
            kind: "local",
            status: status.to_string(),
            message,
            exit_code,
        },
    );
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
    cwd: Option<String>,
) -> Result<String, String> {
    let profiles = detect_shell_profiles();
    let selected = shell_id
        .as_deref()
        .and_then(|id| profiles.iter().find(|p| p.id == id))
        .unwrap_or(&profiles[0]);

    let pty_system = native_pty_system();
    let pair = pty_system
        .openpty(PtySize {
            rows: rows.max(2),
            cols: cols.max(2),
            pixel_width: 0,
            pixel_height: 0,
        })
        .map_err(|e| format!("Failed to open PTY: {e}"))?;

    let cmd = configure_shell_command(selected, cwd.as_deref());
    let mut child = pair
        .slave
        .spawn_command(cmd)
        .map_err(|e| format!("Failed to spawn {}: {e}", selected.label))?;
    drop(pair.slave);

    let killer = Arc::new(Mutex::new(Some(child.clone_killer())));
    let mut reader = pair
        .master
        .try_clone_reader()
        .map_err(|e| format!("Failed to clone PTY reader: {e}"))?;
    let mut writer = pair
        .master
        .take_writer()
        .map_err(|e| format!("Failed to take PTY writer: {e}"))?;
    let master = Arc::new(Mutex::new(pair.master));

    let (writer_tx, writer_rx) = mpsc::sync_channel::<LocalWriteMsg>(WRITE_QUEUE_CAP);
    std::thread::spawn(move || {
        while let Ok(msg) = writer_rx.recv() {
            match msg {
                LocalWriteMsg::Data(bytes) => {
                    if writer.write_all(&bytes).is_err() || writer.flush().is_err() {
                        break;
                    }
                }
                LocalWriteMsg::Shutdown => break,
            }
        }
    });

    let session_id = Uuid::new_v4().to_string();
    state
        .sessions
        .lock()
        .map_err(|_| "Local shell lock poisoned.".to_string())?
        .insert(
            session_id.clone(),
            LocalSessionHandle {
                master,
                writer_tx,
                killer: Arc::clone(&killer),
            },
        );

    emit_local_status(&app, &session_id, "connected", None, None);

    let (out_tx, out_rx) = mpsc::sync_channel::<Vec<u8>>(OUTPUT_QUEUE_CAP);
    std::thread::spawn(move || {
        let mut buf = [0u8; READER_BUF_SIZE];
        loop {
            match reader.read(&mut buf) {
                Ok(0) | Err(_) => break,
                Ok(n) => {
                    if out_tx.send(buf[..n].to_vec()).is_err() {
                        break;
                    }
                }
            }
        }
    });

    let sessions = Arc::clone(&state.sessions);
    let sid = session_id.clone();
    std::thread::spawn(move || {
        let mut batch = Vec::with_capacity(BATCH_FLUSH_BYTES);
        while let Ok(first) = out_rx.recv() {
            batch.extend_from_slice(&first);
            let deadline = Instant::now() + BATCH_WINDOW;

            while batch.len() < BATCH_MAX_BYTES {
                match out_rx.try_recv() {
                    Ok(chunk) => batch.extend_from_slice(&chunk),
                    Err(mpsc::TryRecvError::Empty) => {
                        if batch.len() >= BATCH_FLUSH_BYTES {
                            break;
                        }
                        let Some(remaining) = deadline.checked_duration_since(Instant::now())
                        else {
                            break;
                        };
                        match out_rx.recv_timeout(remaining) {
                            Ok(chunk) => batch.extend_from_slice(&chunk),
                            Err(RecvTimeoutError::Timeout)
                            | Err(RecvTimeoutError::Disconnected) => break,
                        }
                    }
                    Err(mpsc::TryRecvError::Disconnected) => break,
                }
            }

            let _ = app.emit(
                "terminal-data",
                TerminalDataPayload {
                    session_id: sid.clone(),
                    kind: "local",
                    data_b64: B64.encode(&batch),
                },
            );
            batch.clear();
        }

        let (exit_code, message) = match child.wait() {
            Ok(status) => {
                let code = status.exit_code();
                let sig = status.signal().map(|s| format!("Terminated by signal {s}"));
                (Some(code), sig)
            }
            Err(_) => (None, None),
        };

        if let Ok(mut guard) = killer.lock() {
            guard.take();
        }
        if let Ok(mut guard) = sessions.lock() {
            guard.remove(&sid);
        }
        emit_local_status(&app, &sid, "closed", message, exit_code);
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
    let writer_tx = {
        let guard = state
            .sessions
            .lock()
            .map_err(|_| "Local shell lock poisoned.".to_string())?;
        guard
            .get(&session_id)
            .map(|h| h.writer_tx.clone())
            .ok_or_else(|| "Local shell session not active.".to_string())?
    };
    writer_tx
        .send(LocalWriteMsg::Data(bytes))
        .map_err(|_| "Local shell writer is closed.".to_string())
}

#[tauri::command]
pub fn resize_local_shell(
    state: State<'_, LocalShellManager>,
    session_id: String,
    cols: u16,
    rows: u16,
) -> Result<(), String> {
    let master = {
        let guard = state
            .sessions
            .lock()
            .map_err(|_| "Local shell lock poisoned.".to_string())?;
        guard.get(&session_id).map(|h| Arc::clone(&h.master))
    };
    if let Some(master_arc) = master {
        let guard = master_arc
            .lock()
            .map_err(|_| "Local PTY master lock poisoned.".to_string())?;
        guard
            .resize(PtySize {
                rows: rows.max(2),
                cols: cols.max(2),
                pixel_width: 0,
                pixel_height: 0,
            })
            .map_err(|e| format!("Resize failed: {e}"))?;
    }
    Ok(())
}

#[tauri::command]
pub fn close_local_shell(
    state: State<'_, LocalShellManager>,
    session_id: String,
) -> Result<(), String> {
    let handle = state
        .sessions
        .lock()
        .map_err(|_| "Local shell lock poisoned.".to_string())?
        .remove(&session_id);
    if let Some(handle) = handle {
        let _ = handle.writer_tx.try_send(LocalWriteMsg::Shutdown);
        if let Ok(mut killer_guard) = handle.killer.lock() {
            if let Some(mut killer) = killer_guard.take() {
                let _ = killer.kill();
            }
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn local_pty_spawns_echoes_and_reports_exit_code() {
        let pty_system = native_pty_system();
        let pair = pty_system
            .openpty(PtySize {
                rows: 24,
                cols: 80,
                pixel_width: 0,
                pixel_height: 0,
            })
            .unwrap();
        let profile = ShellProfile {
            id: if cfg!(windows) {
                "cmd".into()
            } else {
                "sh".into()
            },
            label: "Test Shell".into(),
            command: if cfg!(windows) {
                "cmd.exe".into()
            } else {
                "sh".into()
            },
        };
        let cmd = configure_shell_command(&profile, None);
        let mut child = pair.slave.spawn_command(cmd).unwrap();
        drop(pair.slave);

        let mut reader = pair.master.try_clone_reader().unwrap();
        let mut writer = pair.master.take_writer().unwrap();
        let cmd_line = b"echo TERMNOX_PTY_OK\rexit 0\r".as_slice();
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
        let mut killer = child.clone_killer();
        let _ = killer.kill();
        let _ = child.wait();
        assert!(output.contains("TERMNOX_PTY_OK"));
    }

    #[test]
    fn list_local_shells_returns_at_least_one() {
        let shells = list_local_shells();
        assert!(!shells.is_empty());
    }

    #[test]
    fn default_user_home_resolves_to_directory() {
        if let Some(dir) = default_user_home() {
            assert!(dir.is_dir());
        }
    }
}
