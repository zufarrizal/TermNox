export interface SftpEntry {
  name: string;
  path: string;
  isDir: boolean;
  size: number;
  modified: number | null;
  permissions: number | null;
}

export interface SftpListResult {
  currentPath: string;
  entries: SftpEntry[];
}

export interface LocalEntry {
  name: string;
  path: string;
  isDir: boolean;
  size: number;
}

export interface LocalListResult {
  currentPath: string;
  entries: LocalEntry[];
}

export interface SftpProgressPayload {
  fileName: string;
  percent: number;
}
