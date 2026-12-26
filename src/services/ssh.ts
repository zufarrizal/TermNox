import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type {
  HostKeyPromptPayload,
  KnownHostEntry,
  TerminalDataPayload,
  TerminalStatusPayload,
} from "../types/ssh";

export function encodeBase64Utf8(text: string): string {
  const bytes = new TextEncoder().encode(text);
  const chunkSize = 0x8000;
  let binary = "";
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

export function decodeBase64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export async function connectSsh(
  hostId: string,
  cols: number,
  rows: number
): Promise<string> {
  return invoke<string>("connect_ssh", { hostId, cols, rows });
}

export async function pingHost(
  hostname: string,
  port: number
): Promise<number> {
  return invoke<number>("ping_host", { hostname, port });
}

export interface ServerStats {
  uptime: string;
  loadAvg: string;
  memSummary: string;
  diskSummary: string;
}

export async function fetchServerStats(hostId: string): Promise<ServerStats> {
  return invoke<ServerStats>("fetch_server_stats", { hostId });
}

export interface GeneratedKeypair {
  privateKey: string;
  publicKey: string;
}

export async function generateEd25519Keypair(
  comment?: string
): Promise<GeneratedKeypair> {
  return invoke<GeneratedKeypair>("generate_ed25519_keypair", { comment });
}

export async function deploySshPublicKey(
  hostId: string,
  publicKey: string
): Promise<void> {
  return invoke<void>("deploy_ssh_public_key", { hostId, publicKey });
}

export async function writeSsh(
  sessionId: string,
  data: string
): Promise<void> {
  return invoke<void>("write_ssh", {
    sessionId,
    dataB64: encodeBase64Utf8(data),
  });
}

export async function resizeSsh(
  sessionId: string,
  cols: number,
  rows: number
): Promise<void> {
  return invoke<void>("resize_ssh", { sessionId, cols, rows });
}

export async function closeSsh(sessionId: string): Promise<void> {
  return invoke<void>("close_ssh", { sessionId });
}

export interface LocalShellProfile {
  id: string;
  label: string;
  command: string;
}

export async function listLocalShells(): Promise<LocalShellProfile[]> {
  return invoke<LocalShellProfile[]>("list_local_shells");
}

export async function connectLocalShell(
  cols: number,
  rows: number,
  shellId?: string,
  cwd?: string
): Promise<string> {
  return invoke<string>("connect_local_shell", { cols, rows, shellId, cwd });
}

export async function writeLocalShell(
  sessionId: string,
  data: string
): Promise<void> {
  return invoke<void>("write_local_shell", {
    sessionId,
    dataB64: encodeBase64Utf8(data),
  });
}

export async function resizeLocalShell(
  sessionId: string,
  cols: number,
  rows: number
): Promise<void> {
  return invoke<void>("resize_local_shell", { sessionId, cols, rows });
}

export async function closeLocalShell(sessionId: string): Promise<void> {
  return invoke<void>("close_local_shell", { sessionId });
}

export function onTerminalData(
  handler: (payload: TerminalDataPayload) => void
) {
  return listen<TerminalDataPayload>("terminal-data", (event) =>
    handler(event.payload)
  );
}

export function onTerminalStatus(
  handler: (payload: TerminalStatusPayload) => void
) {
  return listen<TerminalStatusPayload>("terminal-status", (event) =>
    handler(event.payload)
  );
}

export function onHostKeyPrompt(
  handler: (payload: HostKeyPromptPayload) => void
) {
  return listen<HostKeyPromptPayload>("ssh-host-key-prompt", (event) =>
    handler(event.payload)
  );
}

export async function respondHostKeyPrompt(
  promptId: string,
  trust: boolean
): Promise<void> {
  return invoke<void>("respond_host_key_prompt", { promptId, trust });
}

export async function listKnownHosts(): Promise<KnownHostEntry[]> {
  return invoke<KnownHostEntry[]>("list_known_hosts");
}

export async function removeKnownHost(hostKey: string): Promise<void> {
  return invoke<void>("remove_known_host", { hostKey });
}
