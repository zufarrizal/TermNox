# TermNox Project Map

Architecture and module index for TermNox (Tauri v2 + React/TypeScript + Tailwind CSS + shadcn/ui + Rust).

## Root
- `package.json`: Frontend dependencies (`react`, `tailwindcss`, `@tailwindcss/vite`, `next-themes`, `sonner`, `@xterm/xterm`, `@xterm/addon-fit`, `lucide-react`, `@tauri-apps/api`).
- `components.json`: Official `shadcn/ui` CLI configuration (`radix`, `nova` preset).
- `index.html`: App entry HTML.
- `PROJECT_MAP.md`: This architecture map.
- `CHANGELOG.md`: Concise log of meaningful updates.

## Frontend (`src/`)
- `src/main.tsx`: React root mount importing `src/index.css`.
- `src/index.css`: Official `shadcn/ui` + Tailwind CSS v4 theme variables and base styles.
- `src/lib/utils.ts`: Official `cn()` helper from `shadcn/ui`.
- `src/hooks/use-mobile.ts`: Official responsive hook from `shadcn/ui`.
- `src/App.tsx`: Top-level `TermNoxShell` using `SidebarProvider`, `Sidebar`, `SidebarInset`, `TooltipProvider`, `ThemeProvider`, and `Toaster`.
- `src/types/`: `host.ts`, `ssh.ts`, `sftp.ts`, `snippet.ts`.
- `src/services/`: `vault.ts`, `ssh.ts`, `sftp.ts`, `snippets.ts`, `tunnels.ts`.
- `src/features/command/`: `CommandPalette.tsx` (`Ctrl+K` quick launcher).
- `src/features/hosts/`: `HostsView.tsx` (`~/.ssh/config` import, group/tag filters, recent hosts, TCP ping), `HostModal.tsx` (`startupCommand`), `DeleteHostModal.tsx`.
- `src/features/terminal/`: `TerminalView.tsx` (local shell profiles, auto-reconnect, live stats bar, broadcast, save log, vertical/horizontal resizable split panes with explicit focus & secondary tab pairing, SFTP side drawer toggle, search, exit-code banner & local restart), `TerminalPane.tsx` (10k scrollback, bracketed `term.paste()`, copy/paste + viewport-clamped context menu with Select All/Clear/Reset, multi-line paste guard, external link modal, `OSC 0`/`2` title & `OSC 7`/`633` cwd tracking, rAF-coalesced hidden-safe resize), `terminalUtils.ts` + `terminalUtils.test.ts` (pre-mount output buffer, OSC cwd parser, raw-PTY `\r` command formatter, menu clamping, exit formatter, split tab resolver), `TerminalSftpDrawer.tsx` (collapsible SFTP side browser with follow-terminal-path & quick editor), `HostKeyModal.tsx`.
- `src/features/vault/`: `VaultLockModal.tsx` (Master password setup & unlock).
- `src/features/sftp/`: `SftpView.tsx` (dual-pane Local + Remote SFTP, recursive folder transfer, transfer queue, conflict modal, dotfile toggle, Open in Terminal, remote editor, `chmod`, progress).
- `src/features/tunnels/`: `TunnelsView.tsx` (`-L`, `-R`, `-D` SOCKS5 SSH tunnels & encrypted saved profiles).
- `src/features/snippets/`: `SnippetsView.tsx`, `SnippetModal.tsx`, `DeleteSnippetModal.tsx`, `SnippetVarsModal.tsx` (`{{var}}`, `{{var=default}}`, `{{var|opt1,opt2}}`).
- `src/features/settings/`: `SettingsView.tsx` (master password change, encrypted backup export/import, Ed25519 keygen & `ssh-copy-id`, idle auto-lock timeout, `known_hosts`, terminal font size & theme).
- `src/components/data-table.tsx`: Official `shadcn/ui` + `@tanstack/react-table` DataTable (sorting, search filter, column visibility, row selection, pagination).
- `src/components/ui/`: Official `shadcn/ui` CLI components (`badge`, `button`, `card`, `checkbox`, `dialog`, `dropdown-menu`, `input`, `label`, `select`, `separator`, `sheet`, `sidebar`, `skeleton`, `sonner`, `table`, `tabs`, `textarea`, `tooltip`).

## Backend (`src-tauri/`)
- `src-tauri/Cargo.toml`: Rust crate manifest (`tauri`, `aes-gcm`, `argon2`, `zeroize`, `russh`, `russh-keys`, `russh-sftp`, `tokio`, `serde`, `uuid`).
- `src-tauri/tauri.conf.json`: Tauri window, bundle, and strict CSP configuration.
- `src-tauri/src/lib.rs`: Tauri application builder, `VaultState`, `HostKeyPromptManager`, `SshManager`, `LocalShellManager`, `SftpManager`, `TunnelManager` states, and registered commands.
- `src-tauri/src/local_shell.rs`: `portable-pty` local PowerShell/CMD/Git Bash/WSL/Unix terminal sessions (per-session writer thread & master lock, `ChildKiller` cleanup, `TERM`/`COLORTERM`/home `cwd`, 4ms/32KB coalesced output, exit code reporting, `terminal-data`/`terminal-status` events).
- `src-tauri/src/vault.rs`: Argon2id + AES-256-GCM encrypted host vault (`vault_status`, `setup_master_password`, `unlock_vault`, `lock_vault`, `list_hosts`, `save_host`, `delete_host`) + unit tests.
- `src-tauri/src/known_hosts.rs`: SHA-256 SSH host key verification (`known_hosts.json`, `respond_host_key_prompt`) + unit tests.
- `src-tauri/src/ssh.rs`: `russh` async SSH PTY manager (`want_reply` PTY/shell negotiation, `ExitStatus`/`ExitSignal` reporting, 4ms/32KB coalesced output, `ProxyJump` chained connections, `Zeroizing` secrets, live SSH integration test).
- `src-tauri/src/sftp.rs`: `SftpManager` persistent `russh-sftp` session pool (`sftp_list_dir`, `sftp_upload_file`, `sftp_download_file`, `sftp_mkdir`, `sftp_rename`, `sftp_delete`).
- `src-tauri/src/tunnels.rs`: `TunnelManager` local TCP port-forwarding over SSH (`start_tunnel`, `stop_tunnel`, `list_tunnels`).
- `src-tauri/src/snippets.rs`: Encrypted command snippets CRUD (`list_snippets`, `save_snippet`, `delete_snippet`) + unit tests.
- `src-tauri/src/main.rs`: Desktop binary entry point.
