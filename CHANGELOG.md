# Changelog

## Unreleased - Terminal & Local Shell Rebuild
- **Rebuilt Local Shell PTY Backend (`local_shell.rs`)**: Replaced global-mutex writes with per-session writer channels and master locks, added clean `ChildKiller` termination on tab close, configured `TERM=xterm-256color`, `COLORTERM=truecolor`, default user home `cwd`, Unix `$SHELL` detection + login flags, 4ms/32KB output coalescing, and exit code/signal reporting.
- **Unified Terminal Events & SSH PTY Hardening (`ssh.rs`, `services/ssh.ts`)**: Switched both local and SSH sessions to `terminal-data`/`terminal-status` events carrying `kind` (`local`/`ssh`) and `exitCode`, enabled `want_reply: true` for SSH `request_pty`/`request_shell`, added `ExitStatus`/`ExitSignal` handling, added 4ms/32KB SSH output coalescing, and normalized startup/snippet commands to `\r` for raw PTY Enter.
- **Frontend Terminal Core Rebuild (`TerminalPane.tsx`, `TerminalView.tsx`, `terminalUtils.ts`, `App.tsx`)**: Added pre-mount FIFO output buffering so startup banners/prompts are never dropped, skipped `ResizeObserver` fitting on hidden panes with rAF coalescing and deduplicated resize IPC, switched pastes to `term.paste()` for bracketed paste compatibility, raised scrollback to `10000`, added `OSC 0`/`OSC 2` dynamic titles, added viewport-clamped context menu actions (`Select All`, `Clear Scrollback`, `Reset Terminal`), added local shell `Restart` and exit code badges/banners, preserved `shellId` on workspace restore, and stabilized split-pane focus/secondary selection.
- **Verification & CI**: Added `terminalUtils.test.ts` unit tests and `.github/workflows/build.yml` to verify frontend builds and Rust `cargo test --lib` on Windows and Linux.

## 0.5.0 - Terminal SFTP Drawer, OSC 7/633 Follow, Workspace Restore & Resizable Splits
- **Quick-Open SFTP Side Panel**: Added a toggleable `SFTP` side drawer inside the SSH terminal view (`TerminalSftpDrawer`) supporting directory navigation, upload, download, new folder, and in-app text editing.
- **SFTP Follow Terminal Path (`OSC 7` / `OSC 633`)**: Added `OSC 7` and `OSC 633` working-directory parsing in `TerminalPane` so the SFTP side drawer automatically follows `cd` commands when `Follow Terminal` is active.
- **Workspace / Session Restore**: Persisted open SSH and local shell tabs in `termnox.workspace.v1` and restored them automatically on vault unlock (configurable in Settings).
- **Resizable Split Tiling**: Upgraded split mode to support both vertical (`Columns2`) and horizontal (`Rows2`) split layouts with a draggable resize divider.
- **Scrollable SFTP Tables**: Replaced multipage pagination in both `Local PC` and `Remote SFTP` tables with vertically scrollable lists and sticky column headers.

## 0.4.1 - Terminal Copy/Paste, External Link Modal & Auto-Updater
- **Terminal Copy/Paste & Context Menu**: Added `Ctrl+C` copy-on-selection (preserving `SIGINT` when nothing is selected), `Ctrl+V` / `Shift+Insert` native paste handling, `try/catch` error reporting for `Ctrl+Shift+V` clipboard reads, and a right-click `Copy` / `Paste` context menu on the terminal pane.
- **Terminal Cleanup**: Removed terminal file/screenshot paste, drag-and-drop upload, `Send File` toolbar button, and orphaned `local_save_temp_bytes` command so the terminal focuses purely on text I/O.
- **External Links**: Added `@xterm/addon-web-links` and `Terminal` OSC 8 `linkHandler` with an in-app confirmation modal in `TerminalPane`, plus a global `<a>` link click handler in `App.tsx` wired to `@tauri-apps/plugin-opener` (`openUrl`).
- **Auto-Updater & Dynamic Version**: Added signed in-app auto-updates (`tauri-plugin-updater` + `tauri-plugin-process`) with startup check, Settings `Check for Updates` button, and update confirmation modal, plus build-time `__APP_VERSION__` sync in the sidebar and Settings.

## 0.4.0 - Terminal File/Screenshot Paste, Live Stats, Keygen & Saved Tunnels
- **Host Organization & Reachability**: Added per-host `startupCommand`, tag filtering, Recent Connections quick bar, and TCP `ping_host` latency checks (`Ping` / `Ping All`).
- **Terminal Power Features**: Auto-detected local shell profiles (PowerShell 7, Windows PowerShell, CMD, Git Bash, WSL), `Auto-Reconnect` toggle for dropped SSH tabs, multi-line paste confirmation guard, and `Ctrl+Shift+C/V`, `Ctrl+Tab`, `Ctrl+Shift+F`, `Ctrl+Shift+D` shortcuts.
- **Clipboard Screenshot & All-File Upload to Terminal**: Paste clipboard images/screenshots or any file, drag-and-drop files onto the terminal, or use the `Send File` toolbar button to upload via SFTP (`/tmp/...`) or local temp and insert quoted paths into the active terminal.
- **SFTP Workflow Depth**: Added recursive folder upload/download, Transfer Queue with Retry, File Conflict modal (`Skip` / `Keep Both` / `Overwrite`), dotfile visibility toggle, `Copy Full Path` on Remote SFTP rows/menu, and `Open in Terminal` (`cd <path>`).
- **Live Server Stats Bar**: Toggleable `Stats` bar on SSH tabs polling `uptime`, load average, RAM, and root disk usage.
- **Security & Key Management**: In-app Ed25519 keypair generator, one-click `ssh-copy-id` public key deployment, and configurable idle auto-lock timeout (`1m` / `5m` / `10m` / `30m` / `Never`).
- **Saved Tunnel Profiles & Enhanced Snippets**: Encrypted `tunnel_profiles.enc` persistence with 1-click Start/Delete, plus `{{var|opt1,opt2}}` dropdowns and `{{var=default}}` snippet variable prompts.

## 0.3.0 - Power Terminal, Dual-Pane SFTP & Advanced Networking
- Added local PowerShell/CMD terminal tabs (`portable-pty`), Broadcast Input, Save Session Log, terminal color themes, and `Ctrl+K` Command Palette (works even while focused inside an active `xterm.js` terminal).
- Upgraded SFTP to a dual-pane Local PC + Remote browser with automatic local drive selector, `Enter`-key path navigation, in-app Remote Text Editor, `chmod` permissions modal, and live transfer progress bar.
- Added SSH keepalive heartbeats, SSH Agent (Pageant) authentication, `~/.ssh/config` host importer, Remote (`-R`) & Dynamic SOCKS5 (`-D`) tunnels, `{{variable}}` snippet prompts, and collapsed sidebar footer truncation.

## 0.2.0 - TermNox Rebrand, Persistence & Security Release
- Rebranded application, window title, binary (`termnox.exe`), installers, and custom app icon to **TermNox**.
- Kept terminal sessions mounted across page switches and closed active SSH tabs on vault lock.
- Added `Zeroizing<String>` credential handling during SSH auth, `change_master_password`, encrypted backup `export_vault` / `import_vault`, and `SettingsView` with `known_hosts` management.
- Added `SftpManager` session reuse, `sftp_mkdir`, `sftp_rename`, `sftp_delete`, and drag-and-drop multi-file upload.
- Added `@xterm/addon-search`, side-by-side split panes, configurable terminal font size, `ProxyJump` (`jumpHostId`) bastion support, and local SSH port forwarding (`TunnelsView`).
- Configured Vite `manualChunks` code-splitting and added an in-process `russh` live SSH PTY + `known_hosts` integration test.
