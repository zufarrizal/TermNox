# TermNox

Lightweight SSH, SFTP, and Terminal client built with Tauri v2, React, TypeScript, `xterm.js`, and Rust (`russh`, `russh-sftp`).

## Features
- **Master-Password Encrypted Vault**: Argon2id key derivation + AES-256-GCM encryption for hosts, credentials, tunnel profiles, and snippets, with configurable idle auto-lock, password change, encrypted backup export/import, `~/.ssh/config` import, Ed25519 keygen, and one-click `ssh-copy-id`.
- **Multi-Tab, Split-Pane & Local Terminal**: Concurrent SSH and auto-detected local shells (PowerShell 7, Windows PowerShell, CMD, Git Bash, WSL, and Unix `$SHELL`) with per-session PTY I/O threads, `ChildKiller` cleanup, `TERM=xterm-256color` / `COLORTERM=truecolor`, coalesced output streaming, exit-code reporting & local restart, 10k-line scrollback, bracketed paste, `OSC 0`/`2` title & `OSC 7`/`633` path following, pre-mount output buffering, workspace session restore (preserving shell profile), `Auto-Reconnect`, live server `Stats` bar, vertical/horizontal resizable split panes with focus indicators, toggleable SFTP side drawer, `Ctrl+C`/`Ctrl+V` & right-click menu (`Copy`, `Paste`, `Select All`, `Clear Scrollback`, `Reset Terminal`), multi-line paste guard, clickable external links with confirmation modal, Broadcast Input, search, color themes, session log export, `Ctrl+K` Command Palette, startup commands, `ProxyJump`, `known_hosts` verification, and signed GitHub Releases auto-updater.
- **Dual-Pane SFTP File Browser**: Side-by-side Local PC + Remote SFTP browser with scrollable single-list tables and sticky headers, automatic local drive selector, `Enter`-key path navigation, recursive folder transfer, transfer queue, conflict resolution modal, dotfile toggle, `Copy Full Path`, `Open in Terminal`, `mkdir`, rename, delete, `chmod`, in-app remote file editor, and progress bar.
- **SSH Tunnels**: Local (`-L`), Remote (`-R`), and Dynamic SOCKS5 (`-D`) port forwarding with encrypted Saved Tunnel Profiles.
- **Parameterized Command Snippets**: Encrypted reusable command snippets with `{{var}}`, `{{var=default}}`, and `{{var|opt1,opt2}}` dropdown prompts.

## Development
```bash
npm install
npm run tauri dev
```

## Build
```bash
npm run build
npm run tauri build
```
