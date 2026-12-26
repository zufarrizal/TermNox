export type SshSessionStatus = "connecting" | "connected" | "closed" | "error";
export type TerminalSessionKind = "ssh" | "local";
export type TerminalThemeId = "default" | "tokyo-night" | "dracula" | "nord";

export interface SshSessionTab {
  tabId: string;
  sessionId: string | null;
  kind: TerminalSessionKind;
  hostId: string;
  shellId?: string;
  label: string;
  title?: string;
  endpoint: string;
  status: SshSessionStatus;
  errorMessage?: string;
  exitCode?: number | null;
}

export interface TerminalDataPayload {
  sessionId: string;
  kind: TerminalSessionKind;
  dataB64: string;
}

export interface TerminalStatusPayload {
  sessionId: string;
  kind: TerminalSessionKind;
  status: SshSessionStatus;
  message?: string;
  exitCode?: number | null;
}

export interface HostKeyPromptPayload {
  promptId: string;
  hostKey: string;
  fingerprint: string;
  previousFingerprint?: string | null;
  status: "unknown" | "mismatch";
}

export interface KnownHostEntry {
  hostKey: string;
  fingerprint: string;
}
