import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type {
  LocalListResult,
  SftpListResult,
  SftpProgressPayload,
} from "../types/sftp";

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export async function localListDrives(): Promise<string[]> {
  return invoke<string[]>("local_list_drives");
}

export async function localListDir(path: string): Promise<LocalListResult> {
  return invoke<LocalListResult>("local_list_dir", { path });
}

export async function sftpListDir(
  hostId: string,
  path: string
): Promise<SftpListResult> {
  return invoke<SftpListResult>("sftp_list_dir", { hostId, path });
}

export async function sftpUploadFile(
  hostId: string,
  remotePath: string,
  bytes: Uint8Array
): Promise<void> {
  return invoke<void>("sftp_upload_file", {
    hostId,
    remotePath,
    contentB64: bytesToBase64(bytes),
  });
}

export async function sftpUploadLocalFile(
  hostId: string,
  localPath: string,
  remotePath: string
): Promise<void> {
  return invoke<void>("sftp_upload_local_file", {
    hostId,
    localPath,
    remotePath,
  });
}

export async function sftpDownloadFile(
  hostId: string,
  remotePath: string,
  fileName: string
): Promise<string> {
  return invoke<string>("sftp_download_file", {
    hostId,
    remotePath,
    fileName,
  });
}

export async function sftpExists(
  hostId: string,
  remotePath: string
): Promise<boolean> {
  return invoke<boolean>("sftp_exists", { hostId, remotePath });
}

export async function sftpUploadDirRecursive(
  hostId: string,
  localDir: string,
  remoteDir: string
): Promise<number> {
  return invoke<number>("sftp_upload_dir_recursive", {
    hostId,
    localDir,
    remoteDir,
  });
}

export async function sftpDownloadDirRecursive(
  hostId: string,
  remoteDir: string,
  folderName: string
): Promise<string> {
  return invoke<string>("sftp_download_dir_recursive", {
    hostId,
    remoteDir,
    folderName,
  });
}

export async function sftpReadText(
  hostId: string,
  remotePath: string
): Promise<string> {
  return invoke<string>("sftp_read_text", { hostId, remotePath });
}

export async function sftpWriteText(
  hostId: string,
  remotePath: string,
  content: string
): Promise<void> {
  return invoke<void>("sftp_write_text", { hostId, remotePath, content });
}

export async function sftpChmod(
  hostId: string,
  remotePath: string,
  modeOctal: string
): Promise<void> {
  return invoke<void>("sftp_chmod", { hostId, remotePath, modeOctal });
}

export async function sftpMkdir(hostId: string, path: string): Promise<void> {
  return invoke<void>("sftp_mkdir", { hostId, path });
}

export async function sftpRename(
  hostId: string,
  oldPath: string,
  newPath: string
): Promise<void> {
  return invoke<void>("sftp_rename", { hostId, oldPath, newPath });
}

export async function sftpDelete(
  hostId: string,
  path: string,
  isDir: boolean
): Promise<void> {
  return invoke<void>("sftp_delete", { hostId, path, isDir });
}

export function onSftpProgress(
  handler: (payload: SftpProgressPayload) => void
) {
  return listen<SftpProgressPayload>("sftp-progress", (event) =>
    handler(event.payload)
  );
}
