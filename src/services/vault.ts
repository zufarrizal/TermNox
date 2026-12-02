import { invoke } from "@tauri-apps/api/core";
import type { HostInput, HostRecord } from "@/types/host";

export interface VaultStatus {
  initialized: boolean;
  unlocked: boolean;
}

export async function getVaultStatus(): Promise<VaultStatus> {
  return invoke<VaultStatus>("vault_status");
}

export async function setupMasterPassword(password: string): Promise<void> {
  return invoke<void>("setup_master_password", { password });
}

export async function unlockVault(password: string): Promise<void> {
  return invoke<void>("unlock_vault", { password });
}

export async function lockVault(): Promise<void> {
  return invoke<void>("lock_vault");
}

export async function changeMasterPassword(
  currentPassword: string,
  newPassword: string
): Promise<void> {
  return invoke<void>("change_master_password", {
    currentPassword,
    newPassword,
  });
}

export async function exportVault(): Promise<string> {
  return invoke<string>("export_vault");
}

export async function importVault(
  bundleJson: string,
  backupPassword: string
): Promise<void> {
  return invoke<void>("import_vault", { bundleJson, backupPassword });
}

export async function listHosts(): Promise<HostRecord[]> {
  return invoke<HostRecord[]>("list_hosts");
}

export async function saveHost(input: HostInput): Promise<HostRecord> {
  return invoke<HostRecord>("save_host", { input });
}

export async function deleteHost(id: string): Promise<void> {
  return invoke<void>("delete_host", { id });
}

export async function importSshConfig(): Promise<number> {
  return invoke<number>("import_ssh_config");
}
