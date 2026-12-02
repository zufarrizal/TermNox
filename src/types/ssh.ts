export type SshSessionStatus = "connecting" | "connected" | "closed" | "error";
export type TerminalThemeId = "default" | "tokyo-night" | "dracula" | "nord";

export interface SshSessionTab {
  tabId: string;
  sessionId: string | null;
  kind: "ssh" | "local";
  hostId: string;
  label: string;
  endpoint: string;
  status: SshSessionStatus;
  errorMessage?: string;
}

export interface SshDataPayload {
  sessionId: string;
  dataB64: string;
}

export interface SshStatusPayload {
  sessionId: string;
  status: SshSessionStatus;
  message?: string;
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
