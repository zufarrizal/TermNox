import { invoke } from "@tauri-apps/api/core";

export type TunnelMode = "local" | "remote" | "socks5";

export interface TunnelInfo {
  id: string;
  mode: TunnelMode;
  hostId: string;
  hostLabel: string;
  localPort: number;
  remoteHost: string;
  remotePort: number;
}

export async function startTunnel(
  hostId: string,
  mode: TunnelMode,
  localPort: number,
  remoteHost: string,
  remotePort: number
): Promise<TunnelInfo> {
  return invoke<TunnelInfo>("start_tunnel", {
    hostId,
    mode,
    localPort,
    remoteHost,
    remotePort,
  });
}

export async function stopTunnel(tunnelId: string): Promise<void> {
  return invoke<void>("stop_tunnel", { tunnelId });
}

export async function listTunnels(): Promise<TunnelInfo[]> {
  return invoke<TunnelInfo[]>("list_tunnels");
}

export interface TunnelProfile {
  id: string;
  name: string;
  mode: TunnelMode;
  hostId: string;
  localPort: number;
  remoteHost: string;
  remotePort: number;
}

export interface TunnelProfileInput {
  id?: string;
  name: string;
  mode: TunnelMode;
  hostId: string;
  localPort: number;
  remoteHost: string;
  remotePort: number;
}

export async function listTunnelProfiles(): Promise<TunnelProfile[]> {
  return invoke<TunnelProfile[]>("list_tunnel_profiles");
}

export async function saveTunnelProfile(
  input: TunnelProfileInput
): Promise<TunnelProfile> {
  return invoke<TunnelProfile>("save_tunnel_profile", { input });
}

export async function deleteTunnelProfile(id: string): Promise<void> {
  return invoke<void>("delete_tunnel_profile", { id });
}
