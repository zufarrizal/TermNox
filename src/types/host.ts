export type AuthType = "password" | "key" | "agent";

export interface HostRecord {
  id: string;
  label: string;
  hostname: string;
  port: number;
  username: string;
  group: string;
  tags: string[];
  authType: AuthType;
  password: string | null;
  privateKey: string | null;
  passphrase: string | null;
  jumpHostId: string | null;
  startupCommand?: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface HostInput {
  id?: string;
  label: string;
  hostname: string;
  port: number;
  username: string;
  group: string;
  tags: string[];
  authType: AuthType;
  password?: string;
  privateKey?: string;
  passphrase?: string;
  jumpHostId?: string;
  startupCommand?: string;
}
