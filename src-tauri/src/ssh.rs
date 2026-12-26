use crate::known_hosts::{verify_or_prompt_host_key, HostKeyPromptManager};
use crate::vault::{read_hosts_from_dir, AuthType, HostRecord, VaultState};
use base64::{engine::general_purpose::STANDARD as B64, Engine};
use russh::client::{self, Config, Handler};
use russh::ChannelMsg;
use serde::Serialize;
use std::{collections::HashMap, sync::Arc};
use tauri::{AppHandle, Emitter, Manager, State};
use tokio::sync::{mpsc, Mutex};
use uuid::Uuid;
use zeroize::Zeroizing;

pub enum SshCommand {
    Data(Vec<u8>),
    Resize { cols: u32, rows: u32 },
    Close,
}

#[derive(Default)]
pub struct SshManager {
    sessions: Arc<Mutex<HashMap<String, mpsc::Sender<SshCommand>>>>,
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

pub(crate) struct ClientHandler {
    app: AppHandle,
    host_key: String,
}

#[async_trait::async_trait]
impl Handler for ClientHandler {
    type Error = russh::Error;

    async fn check_server_key(
        &mut self,
        server_public_key: &russh_keys::PublicKey,
    ) -> Result<bool, Self::Error> {
        let prompts = self.app.state::<HostKeyPromptManager>();
        let fingerprint = server_public_key.fingerprint(Default::default()).to_string();
        Ok(
            verify_or_prompt_host_key(&self.app, &prompts, &self.host_key, &fingerprint)
                .await
                .unwrap_or(false),
        )
    }
}

async fn authenticate_with_agent(
    session: &mut client::Handle<ClientHandler>,
    username: &str,
) -> Result<bool, String> {
    #[cfg(windows)]
    let mut agent = russh_keys::agent::client::AgentClient::connect_pageant().await;
    #[cfg(not(windows))]
    let mut agent = russh_keys::agent::client::AgentClient::connect_env()
        .await
        .map_err(|e| format!("SSH agent connection failed: {e}"))?;

    let identities = agent
        .request_identities()
        .await
        .map_err(|e| format!("Failed to list agent identities: {e}"))?;
    for key in identities {
        if let Ok(true) = session
            .authenticate_publickey_with(username, key, &mut agent)
            .await
        {
            return Ok(true);
        }
    }
    Ok(false)
}

async fn authenticate_handle(
    mut session: client::Handle<ClientHandler>,
    host: &HostRecord,
) -> Result<client::Handle<ClientHandler>, String> {
    let authed = match host.auth_type {
        AuthType::Password => {
            let pwd = Zeroizing::new(host.password.clone().unwrap_or_default());
            session
                .authenticate_password(&host.username, pwd.as_str())
                .await
                .map_err(|e| format!("Auth error: {e}"))?
        }
        AuthType::Key => {
            let key_str = Zeroizing::new(host.private_key.clone().unwrap_or_default());
            let pass = host.passphrase.as_ref().map(|p| Zeroizing::new(p.clone()));
            let key_pair = russh_keys::decode_secret_key(
                key_str.as_str(),
                pass.as_ref().map(|p| p.as_str()),
            )
            .map_err(|e| format!("Invalid private key: {e}"))?;
            let key_with_alg =
                russh_keys::key::PrivateKeyWithHashAlg::new(Arc::new(key_pair), None)
                    .map_err(|e| format!("Key error: {e}"))?;
            session
                .authenticate_publickey(&host.username, key_with_alg)
                .await
                .map_err(|e| format!("Auth error: {e}"))?
        }
        AuthType::Agent => authenticate_with_agent(&mut session, &host.username).await?,
    };

    if !authed {
        return Err("Authentication failed.".into());
    }

    Ok(session)
}

fn default_ssh_config() -> Arc<Config> {
    Arc::new(Config {
        keepalive_interval: Some(std::time::Duration::from_secs(30)),
        keepalive_max: 3,
        ..Config::default()
    })
}

pub(crate) async fn connect_authenticated_session_with_hosts(
    app: &AppHandle,
    host: &HostRecord,
    all_hosts: &[HostRecord],
) -> Result<client::Handle<ClientHandler>, String> {
    let config = default_ssh_config();
    let handler = ClientHandler {
        app: app.clone(),
        host_key: format!("{}:{}", host.hostname, host.port),
    };

    let session = if let Some(jump_id) = host.jump_host_id.as_deref() {
        if jump_id == host.id {
            return Err("Host cannot use itself as jump host.".into());
        }
        let jump_host = all_hosts
            .iter()
            .find(|h| h.id == jump_id)
            .ok_or_else(|| "Jump host not found in vault.".to_string())?;
        let jump_config = default_ssh_config();
        let jump_handler = ClientHandler {
            app: app.clone(),
            host_key: format!("{}:{}", jump_host.hostname, jump_host.port),
        };
        let jump_addr = (jump_host.hostname.as_str(), jump_host.port);
        let jump_raw = client::connect(jump_config, jump_addr, jump_handler)
            .await
            .map_err(|e| format!("Jump host connect failed: {e}"))?;
        let jump_session = authenticate_handle(jump_raw, jump_host).await?;
        let channel = jump_session
            .channel_open_direct_tcpip(&host.hostname, host.port as u32, "127.0.0.1", 0)
            .await
            .map_err(|e| format!("Jump tunnel open failed: {e}"))?;
        client::connect_stream(config, channel.into_stream(), handler)
            .await
            .map_err(|e| format!("Target connect via jump host failed: {e}"))?
    } else {
        let addr = (host.hostname.as_str(), host.port);
        client::connect(config, addr, handler)
            .await
            .map_err(|e| format!("Connect failed: {e}"))?
    };

    authenticate_handle(session, host).await
}

pub(crate) async fn connect_authenticated_session(
    app: &AppHandle,
    host: &HostRecord,
) -> Result<client::Handle<ClientHandler>, String> {
    connect_authenticated_session_with_hosts(app, host, &[]).await
}

const SSH_BATCH_FLUSH_BYTES: usize = 32 * 1024;
const SSH_BATCH_WINDOW: std::time::Duration = std::time::Duration::from_millis(4);

fn emit_status(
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
            kind: "ssh",
            status: status.to_string(),
            message,
            exit_code,
        },
    );
}

fn emit_data(app: &AppHandle, session_id: &str, bytes: &[u8]) {
    let _ = app.emit(
        "terminal-data",
        TerminalDataPayload {
            session_id: session_id.to_string(),
            kind: "ssh",
            data_b64: B64.encode(bytes),
        },
    );
}

fn flush_ssh_batch(app: &AppHandle, session_id: &str, out_buf: &mut Vec<u8>) {
    if !out_buf.is_empty() {
        emit_data(app, session_id, out_buf);
        out_buf.clear();
    }
}

async fn run_ssh_session(
    app: AppHandle,
    sessions: Arc<Mutex<HashMap<String, mpsc::Sender<SshCommand>>>>,
    session_id: String,
    host: HostRecord,
    all_hosts: Vec<HostRecord>,
    cols: u32,
    rows: u32,
    mut rx: mpsc::Receiver<SshCommand>,
) {
    let session = match connect_authenticated_session_with_hosts(&app, &host, &all_hosts).await {
        Ok(s) => s,
        Err(msg) => {
            emit_status(&app, &session_id, "error", Some(msg), None);
            sessions.lock().await.remove(&session_id);
            return;
        }
    };

    let mut channel = match session.channel_open_session().await {
        Ok(ch) => ch,
        Err(e) => {
            emit_status(
                &app,
                &session_id,
                "error",
                Some(format!("Channel open failed: {e}")),
                None,
            );
            sessions.lock().await.remove(&session_id);
            return;
        }
    };

    if let Err(e) = channel
        .request_pty(true, "xterm-256color", cols.max(2), rows.max(2), 0, 0, &[])
        .await
    {
        emit_status(&app, &session_id, "error", Some(format!("PTY error: {e}")), None);
        sessions.lock().await.remove(&session_id);
        return;
    }

    if let Err(e) = channel.request_shell(true).await {
        emit_status(&app, &session_id, "error", Some(format!("Shell error: {e}")), None);
        sessions.lock().await.remove(&session_id);
        return;
    }

    emit_status(&app, &session_id, "connected", None, None);

    if let Some(startup) = host
        .startup_command
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        let normalized = startup.replace("\r\n", "\r").replace('\n', "\r");
        let cmd_bytes = format!("{normalized}\r");
        let _ = channel.data(cmd_bytes.as_bytes()).await;
    }

    let mut out_buf = Vec::with_capacity(SSH_BATCH_FLUSH_BYTES);
    let mut flush_timer: Option<std::pin::Pin<Box<tokio::time::Sleep>>> = None;
    let mut exit_code: Option<u32> = None;
    let mut exit_message: Option<String> = None;

    loop {
        tokio::select! {
            cmd = rx.recv() => {
                match cmd {
                    Some(SshCommand::Data(bytes)) => {
                        if channel.data(&bytes[..]).await.is_err() {
                            break;
                        }
                    }
                    Some(SshCommand::Resize { cols, rows }) => {
                        let _ = channel.window_change(cols.max(2), rows.max(2), 0, 0).await;
                    }
                    Some(SshCommand::Close) | None => {
                        let _ = channel.eof().await;
                        let _ = channel.close().await;
                        break;
                    }
                }
            }
            msg = channel.wait() => {
                match msg {
                    Some(ChannelMsg::Data { ref data }) | Some(ChannelMsg::ExtendedData { ref data, .. }) => {
                        out_buf.extend_from_slice(data);
                        if out_buf.len() >= SSH_BATCH_FLUSH_BYTES {
                            flush_ssh_batch(&app, &session_id, &mut out_buf);
                            flush_timer = None;
                        } else if flush_timer.is_none() {
                            flush_timer = Some(Box::pin(tokio::time::sleep(SSH_BATCH_WINDOW)));
                        }
                    }
                    Some(ChannelMsg::ExitStatus { exit_status }) => {
                        exit_code = Some(exit_status);
                    }
                    Some(ChannelMsg::ExitSignal { signal_name, error_message, .. }) => {
                        let detail = if error_message.trim().is_empty() {
                            format!("Terminated by signal {signal_name:?}")
                        } else {
                            format!("Terminated by signal {signal_name:?}: {}", error_message.trim())
                        };
                        exit_message = Some(detail);
                    }
                    Some(ChannelMsg::Eof) | Some(ChannelMsg::Close) | None => {
                        break;
                    }
                    _ => {}
                }
            }
            _ = async {
                if let Some(sleep) = flush_timer.as_mut() {
                    sleep.await;
                } else {
                    std::future::pending::<()>().await;
                }
            } => {
                flush_ssh_batch(&app, &session_id, &mut out_buf);
                flush_timer = None;
            }
        }
    }

    flush_ssh_batch(&app, &session_id, &mut out_buf);
    sessions.lock().await.remove(&session_id);
    emit_status(&app, &session_id, "closed", exit_message, exit_code);
}

#[tauri::command]
pub async fn connect_ssh(
    app: AppHandle,
    state: State<'_, SshManager>,
    vault: State<'_, VaultState>,
    host_id: String,
    cols: u32,
    rows: u32,
) -> Result<String, String> {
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

    let session_id = Uuid::new_v4().to_string();
    let (tx, rx) = mpsc::channel::<SshCommand>(256);
    state
        .sessions
        .lock()
        .await
        .insert(session_id.clone(), tx);

    let sessions = Arc::clone(&state.sessions);
    let sid = session_id.clone();
    tauri::async_runtime::spawn(async move {
        run_ssh_session(app, sessions, sid, host, hosts, cols, rows, rx).await;
    });

    Ok(session_id)
}

#[tauri::command]
pub async fn write_ssh(
    state: State<'_, SshManager>,
    session_id: String,
    data_b64: String,
) -> Result<(), String> {
    let bytes = B64
        .decode(data_b64)
        .map_err(|e| format!("Invalid input encoding: {e}"))?;
    let tx = state
        .sessions
        .lock()
        .await
        .get(&session_id)
        .cloned()
        .ok_or_else(|| "SSH session not active.".to_string())?;
    tx.send(SshCommand::Data(bytes))
        .await
        .map_err(|_| "Failed to send data to SSH session.".to_string())
}

#[tauri::command]
pub async fn resize_ssh(
    state: State<'_, SshManager>,
    session_id: String,
    cols: u32,
    rows: u32,
) -> Result<(), String> {
    if let Some(tx) = state.sessions.lock().await.get(&session_id).cloned() {
        let _ = tx.send(SshCommand::Resize { cols, rows }).await;
    }
    Ok(())
}

#[tauri::command]
pub async fn close_ssh(state: State<'_, SshManager>, session_id: String) -> Result<(), String> {
    if let Some(tx) = state.sessions.lock().await.remove(&session_id) {
        let _ = tx.send(SshCommand::Close).await;
    }
    Ok(())
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ServerStats {
    pub uptime: String,
    pub load_avg: String,
    pub mem_summary: String,
    pub disk_summary: String,
}

fn parse_server_stats(output: &str) -> ServerStats {
    let mut stats = ServerStats {
        uptime: "-".into(),
        load_avg: "-".into(),
        mem_summary: "-".into(),
        disk_summary: "-".into(),
    };
    for line in output.lines() {
        let trimmed = line.trim();
        if let Some(val) = trimmed.strip_prefix("UP=") {
            if !val.trim().is_empty() {
                stats.uptime = val.trim().to_string();
            }
        } else if let Some(val) = trimmed.strip_prefix("LOAD=") {
            if !val.trim().is_empty() {
                stats.load_avg = val.trim().to_string();
            }
        } else if let Some(val) = trimmed.strip_prefix("MEM=") {
            if !val.trim().is_empty() {
                stats.mem_summary = val.trim().to_string();
            }
        } else if let Some(val) = trimmed.strip_prefix("DISK=") {
            if !val.trim().is_empty() {
                stats.disk_summary = val.trim().to_string();
            }
        }
    }
    stats
}

#[tauri::command]
pub async fn fetch_server_stats(
    app: AppHandle,
    vault: State<'_, VaultState>,
    host_id: String,
) -> Result<ServerStats, String> {
    let key = vault.get_key()?;
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Failed to resolve app data dir: {e}"))?;
    let host = read_hosts_from_dir(&dir, &key)?
        .into_iter()
        .find(|h| h.id == host_id)
        .ok_or_else(|| "Host not found in vault.".to_string())?;

    let session = connect_authenticated_session(&app, &host).await?;
    let mut channel = session
        .channel_open_session()
        .await
        .map_err(|e| format!("Channel open failed: {e}"))?;
    let cmd = r#"sh -c 'echo "UP=$(uptime -p 2>/dev/null || uptime | sed "s/.*up \([^,]*\),.*/\1/")"; echo "LOAD=$(cut -d" " -f1-3 /proc/loadavg 2>/dev/null || echo "-")"; free -m 2>/dev/null | awk "/^Mem:/{printf \"MEM=%s/%sMB\n\", \$3, \$2}"; df -h / 2>/dev/null | awk "NR==2{printf \"DISK=%s/%s (%s)\n\", \$3, \$2, \$5}"'"#;
    channel
        .exec(true, cmd)
        .await
        .map_err(|e| format!("Exec failed: {e}"))?;

    let mut stdout = Vec::new();
    while let Some(msg) = channel.wait().await {
        match msg {
            russh::ChannelMsg::Data { data } => stdout.extend_from_slice(&data),
            russh::ChannelMsg::Eof | russh::ChannelMsg::Close => break,
            _ => {}
        }
    }
    let text = String::from_utf8_lossy(&stdout);
    Ok(parse_server_stats(&text))
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GeneratedKeypair {
    pub private_key: String,
    pub public_key: String,
}

#[tauri::command]
pub fn generate_ed25519_keypair(comment: Option<String>) -> Result<GeneratedKeypair, String> {
    let mut key = russh_keys::PrivateKey::random(
        &mut rand::thread_rng(),
        russh_keys::Algorithm::Ed25519,
    )
    .map_err(|e| format!("Failed to generate Ed25519 key: {e}"))?;
    if let Some(c) = comment.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        key.set_comment(c);
    }
    let private_key = key
        .to_openssh(russh_keys::ssh_key::LineEnding::LF)
        .map_err(|e| format!("Failed to encode private key: {e}"))?
        .to_string();
    let public_key = key
        .public_key()
        .to_openssh()
        .map_err(|e| format!("Failed to encode public key: {e}"))?;
    Ok(GeneratedKeypair {
        private_key,
        public_key,
    })
}

#[tauri::command]
pub async fn deploy_ssh_public_key(
    app: AppHandle,
    vault: State<'_, VaultState>,
    host_id: String,
    public_key: String,
) -> Result<(), String> {
    let trimmed_pub = public_key.trim();
    if trimmed_pub.is_empty() || trimmed_pub.contains('\n') || trimmed_pub.contains('\r') {
        return Err("Invalid single-line SSH public key.".into());
    }
    let key = vault.get_key()?;
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Failed to resolve app data dir: {e}"))?;
    let host = read_hosts_from_dir(&dir, &key)?
        .into_iter()
        .find(|h| h.id == host_id)
        .ok_or_else(|| "Host not found in vault.".to_string())?;

    let session = connect_authenticated_session(&app, &host).await?;
    let mut channel = session
        .channel_open_session()
        .await
        .map_err(|e| format!("Channel open failed: {e}"))?;
    let escaped = trimmed_pub.replace('\'', "'\\''");
    let cmd = format!(
        "sh -c 'mkdir -p ~/.ssh && chmod 700 ~/.ssh && touch ~/.ssh/authorized_keys && chmod 600 ~/.ssh/authorized_keys && (grep -qxF '\\''{escaped}'\\'' ~/.ssh/authorized_keys || printf \"%s\\n\" '\\''{escaped}'\\'' >> ~/.ssh/authorized_keys)'"
    );
    channel
        .exec(true, cmd.as_str())
        .await
        .map_err(|e| format!("Failed to deploy public key: {e}"))?;
    while let Some(msg) = channel.wait().await {
        if matches!(msg, russh::ChannelMsg::Eof | russh::ChannelMsg::Close) {
            break;
        }
    }
    Ok(())
}

#[tauri::command]
pub async fn ping_host(hostname: String, port: u16) -> Result<u64, String> {
    let target = hostname.trim();
    if target.is_empty() || port == 0 {
        return Err("Invalid hostname or port.".into());
    }
    let started = std::time::Instant::now();
    match tokio::time::timeout(
        std::time::Duration::from_secs(3),
        tokio::net::TcpStream::connect((target, port)),
    )
    .await
    {
        Ok(Ok(_stream)) => Ok(started.elapsed().as_millis() as u64),
        Ok(Err(e)) => Err(format!("Unreachable: {e}")),
        Err(_) => Err("Timed out after 3s".into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::known_hosts::{check_fingerprint, trust_fingerprint, HostKeyCheck};
    use russh::server::{self, Auth, Msg, Session};
    use russh::Channel;
    use russh_keys::PrivateKey;
    use std::path::PathBuf;

    #[derive(Clone)]
    struct TestServer;

    impl server::Server for TestServer {
        type Handler = TestServerHandler;
        fn new_client(&mut self, _: Option<std::net::SocketAddr>) -> TestServerHandler {
            TestServerHandler
        }
    }

    struct TestServerHandler;

    #[async_trait::async_trait]
    impl server::Handler for TestServerHandler {
        type Error = russh::Error;

        async fn auth_password(&mut self, user: &str, password: &str) -> Result<Auth, Self::Error> {
            if user == "termnox-user" && password == "termnox-pass" {
                Ok(Auth::Accept)
            } else {
                Ok(Auth::Reject {
                    proceed_with_methods: None,
                })
            }
        }

        async fn channel_open_session(
            &mut self,
            _channel: Channel<Msg>,
            _session: &mut Session,
        ) -> Result<bool, Self::Error> {
            Ok(true)
        }

        async fn pty_request(
            &mut self,
            _channel: russh::ChannelId,
            _term: &str,
            _col_width: u32,
            _row_height: u32,
            _pix_width: u32,
            _pix_height: u32,
            _modes: &[(russh::Pty, u32)],
            _session: &mut Session,
        ) -> Result<(), Self::Error> {
            Ok(())
        }

        async fn shell_request(
            &mut self,
            _channel: russh::ChannelId,
            _session: &mut Session,
        ) -> Result<(), Self::Error> {
            Ok(())
        }

        async fn data(
            &mut self,
            channel: russh::ChannelId,
            data: &[u8],
            session: &mut Session,
        ) -> Result<(), Self::Error> {
            let mut reply = b"echo:".to_vec();
            reply.extend_from_slice(data);
            let _ = session.data(channel, reply.into());
            Ok(())
        }
    }

    struct TestClientHandler {
        dir: PathBuf,
        host_key: String,
    }

    #[async_trait::async_trait]
    impl client::Handler for TestClientHandler {
        type Error = russh::Error;

        async fn check_server_key(
            &mut self,
            server_public_key: &russh_keys::PublicKey,
        ) -> Result<bool, Self::Error> {
            let fp = server_public_key.fingerprint(Default::default()).to_string();
            if let Ok(HostKeyCheck::Unknown) = check_fingerprint(&self.dir, &self.host_key, &fp) {
                let _ = trust_fingerprint(&self.dir, &self.host_key, &fp);
            }
            Ok(matches!(
                check_fingerprint(&self.dir, &self.host_key, &fp),
                Ok(HostKeyCheck::Trusted)
            ))
        }
    }

    #[tokio::test]
    async fn live_in_process_ssh_pty_and_known_hosts() {
        let dir = std::env::temp_dir().join(format!("termnox_live_ssh_{}", Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();

        let key = PrivateKey::random(&mut rand::thread_rng(), russh_keys::Algorithm::Ed25519)
            .unwrap();
        let mut server_cfg = server::Config::default();
        server_cfg.keys.push(key);
        let server_cfg = Arc::new(server_cfg);

        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();

        let server_task = tokio::spawn(async move {
            let (stream, addr) = listener.accept().await.unwrap();
            let mut srv = TestServer;
            let handler = server::Server::new_client(&mut srv, Some(addr));
            let _ = server::run_stream(server_cfg, stream, handler).await;
        });

        let host_key = format!("127.0.0.1:{port}");
        let mut session = client::connect(
            Arc::new(Config::default()),
            ("127.0.0.1", port),
            TestClientHandler {
                dir: dir.clone(),
                host_key: host_key.clone(),
            },
        )
        .await
        .unwrap();

        assert!(session
            .authenticate_password("termnox-user", "termnox-pass")
            .await
            .unwrap());

        let mut ch = session.channel_open_session().await.unwrap();
        ch.request_pty(false, "xterm-256color", 80, 24, 0, 0, &[])
            .await
            .unwrap();
        ch.request_shell(false).await.unwrap();
        ch.data(&b"ping"[..]).await.unwrap();

        let msg = ch.wait().await.unwrap();
        match msg {
            ChannelMsg::Data { data } => {
                assert_eq!(&data[..], b"echo:ping");
            }
            other => panic!("Unexpected channel message: {other:?}"),
        }

        let _ = ch.close().await;
        server_task.abort();
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn parse_server_stats_extracts_fields() {
        let raw = "UP=up 2 days, 4 hours\nLOAD=0.42 0.38 0.31\nMEM=1280/4096MB\nDISK=18G/50G (38%)\n";
        let stats = parse_server_stats(raw);
        assert_eq!(stats.uptime, "up 2 days, 4 hours");
        assert_eq!(stats.load_avg, "0.42 0.38 0.31");
        assert_eq!(stats.mem_summary, "1280/4096MB");
        assert_eq!(stats.disk_summary, "18G/50G (38%)");
    }

    #[test]
    fn generate_ed25519_keypair_produces_openssh_keys() {
        let kp = generate_ed25519_keypair(Some("termnox-test".into())).unwrap();
        assert!(kp.private_key.contains("BEGIN OPENSSH PRIVATE KEY"));
        assert!(kp.public_key.starts_with("ssh-ed25519 "));
        assert!(kp.public_key.contains("termnox-test"));
    }
}
