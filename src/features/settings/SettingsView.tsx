import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ColumnDef } from "@tanstack/react-table";
import {
  ArrowUpDown,
  Copy,
  Download,
  KeyRound,
  Send,
  Trash2,
  Upload,
} from "lucide-react";
import { toast } from "sonner";
import { DataTable } from "@/components/data-table";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import {
  deploySshPublicKey,
  generateEd25519Keypair,
  listKnownHosts,
  removeKnownHost,
  type GeneratedKeypair,
} from "@/services/ssh";
import {
  changeMasterPassword,
  exportVault,
  importVault,
} from "@/services/vault";
import type { HostRecord } from "@/types/host";
import type { KnownHostEntry, TerminalThemeId } from "@/types/ssh";

interface SettingsViewProps {
  hosts: HostRecord[];
  terminalFontSize: number;
  onChangeTerminalFontSize: (size: number) => void;
  terminalTheme: TerminalThemeId;
  onChangeTerminalTheme: (theme: TerminalThemeId) => void;
  autoLockMinutes: number;
  onChangeAutoLockMinutes: (minutes: number) => void;
  restoreSession: boolean;
  onChangeRestoreSession: (enabled: boolean) => void;
  onVaultRestored: () => void;
  onCheckForUpdates?: () => void;
}

export function SettingsView({
  hosts,
  terminalFontSize,
  onChangeTerminalFontSize,
  terminalTheme,
  onChangeTerminalTheme,
  autoLockMinutes,
  onChangeAutoLockMinutes,
  restoreSession,
  onChangeRestoreSession,
  onVaultRestored,
  onCheckForUpdates,
}: SettingsViewProps) {
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmNewPassword, setConfirmNewPassword] = useState("");
  const [changingPwd, setChangingPwd] = useState(false);

  const [knownHosts, setKnownHosts] = useState<KnownHostEntry[]>([]);
  const [loadingKnownHosts, setLoadingKnownHosts] = useState(false);

  const [importBundleJson, setImportBundleJson] = useState<string | null>(null);
  const [backupPassword, setBackupPassword] = useState("");
  const [importing, setImporting] = useState(false);
  const importInputRef = useRef<HTMLInputElement | null>(null);

  const [keyComment, setKeyComment] = useState("termnox");
  const [generatedKey, setGeneratedKey] = useState<GeneratedKeypair | null>(
    null
  );
  const [generatingKey, setGeneratingKey] = useState(false);
  const [deployHostId, setDeployHostId] = useState<string>(hosts[0]?.id ?? "");
  const [deployingKey, setDeployingKey] = useState(false);

  const refreshKnownHosts = useCallback(async () => {
    if (!("__TAURI_INTERNALS__" in window)) return;
    setLoadingKnownHosts(true);
    try {
      setKnownHosts(await listKnownHosts());
    } catch (err) {
      toast.error(String(err));
    } finally {
      setLoadingKnownHosts(false);
    }
  }, []);

  useEffect(() => {
    void refreshKnownHosts();
  }, [refreshKnownHosts]);

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newPassword !== confirmNewPassword) {
      toast.error("New passwords do not match.");
      return;
    }
    setChangingPwd(true);
    try {
      await changeMasterPassword(currentPassword, newPassword);
      setCurrentPassword("");
      setNewPassword("");
      setConfirmNewPassword("");
      toast.success("Master password updated.");
    } catch (err) {
      toast.error(String(err));
    } finally {
      setChangingPwd(false);
    }
  };

  const handleExport = async () => {
    try {
      const json = await exportVault();
      const blob = new Blob([json], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `termnox-vault-backup-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      toast.success("Encrypted vault backup exported.");
    } catch (err) {
      toast.error(String(err));
    }
  };

  const handleSelectImportFile = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    try {
      const text = await file.text();
      setImportBundleJson(text);
    } catch (err) {
      toast.error(String(err));
    }
  };

  const handleConfirmImport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!importBundleJson) return;
    setImporting(true);
    try {
      await importVault(importBundleJson, backupPassword);
      setImportBundleJson(null);
      setBackupPassword("");
      onVaultRestored();
      toast.success("Encrypted vault backup imported.");
    } catch (err) {
      toast.error(String(err));
    } finally {
      setImporting(false);
    }
  };

  const handleGenerateKeypair = async () => {
    if (!("__TAURI_INTERNALS__" in window)) {
      toast.error("Key generation requires Tauri desktop runtime.");
      return;
    }
    setGeneratingKey(true);
    try {
      const kp = await generateEd25519Keypair(keyComment.trim() || undefined);
      setGeneratedKey(kp);
      toast.success("Generated Ed25519 keypair.");
    } catch (err) {
      toast.error(String(err));
    } finally {
      setGeneratingKey(false);
    }
  };

  const handleDeployPublicKey = async () => {
    if (!deployHostId || !generatedKey?.publicKey) return;
    setDeployingKey(true);
    try {
      await deploySshPublicKey(deployHostId, generatedKey.publicKey);
      toast.success("Public key deployed to ~/.ssh/authorized_keys.");
    } catch (err) {
      toast.error(String(err));
    } finally {
      setDeployingKey(false);
    }
  };

  const handleRemoveKnownHost = useCallback(
    async (hostKey: string) => {
      try {
        await removeKnownHost(hostKey);
        await refreshKnownHosts();
        toast.info(`Removed ${hostKey} from known_hosts.`);
      } catch (err) {
        toast.error(String(err));
      }
    },
    [refreshKnownHosts]
  );

  const columns = useMemo<ColumnDef<KnownHostEntry>[]>(
    () => [
      {
        id: "select",
        header: ({ table }) => (
          <Checkbox
            checked={
              table.getIsAllPageRowsSelected() ||
              (table.getIsSomePageRowsSelected() && "indeterminate")
            }
            onCheckedChange={(value) =>
              table.toggleAllPageRowsSelected(!!value)
            }
            aria-label="Select all"
          />
        ),
        cell: ({ row }) => (
          <Checkbox
            checked={row.getIsSelected()}
            onCheckedChange={(value) => row.toggleSelected(!!value)}
            aria-label="Select row"
          />
        ),
        enableSorting: false,
        enableHiding: false,
      },
      {
        accessorKey: "hostKey",
        header: ({ column }) => (
          <Button
            variant="ghost"
            onClick={() => column.toggleSorting(column.getIsSorted() === "asc")}
          >
            Host
            <ArrowUpDown className="ml-2 size-4" />
          </Button>
        ),
        cell: ({ row }) => (
          <span className="font-mono text-xs">{row.original.hostKey}</span>
        ),
      },
      {
        accessorKey: "fingerprint",
        header: "SHA-256 Fingerprint",
        cell: ({ row }) => (
          <span className="font-mono text-xs break-all">
            {row.original.fingerprint}
          </span>
        ),
      },
      {
        id: "actions",
        enableHiding: false,
        header: () => <div className="text-right">Actions</div>,
        cell: ({ row }) => (
          <div className="text-right">
            <Button
              size="sm"
              variant="destructive"
              onClick={() => void handleRemoveKnownHost(row.original.hostKey)}
            >
              <Trash2 className="size-3.5" />
              Revoke
            </Button>
          </div>
        ),
      },
    ],
    [handleRemoveKnownHost]
  );

  return (
    <div className="grid gap-4">
      <Card>
        <CardHeader className="flex flex-row items-center justify-between gap-4">
          <div>
            <CardTitle>Application Updates</CardTitle>
            <CardDescription>
              TermNox v{__APP_VERSION__} — checks GitHub Releases for signed
              updates.
            </CardDescription>
          </div>
          {onCheckForUpdates && (
            <Button variant="outline" size="sm" onClick={onCheckForUpdates}>
              Check for Updates
            </Button>
          )}
        </CardHeader>
      </Card>
      <div className="grid gap-4 md:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <KeyRound className="size-4" />
              Master Password
            </CardTitle>
            <CardDescription>
              Re-encrypt your local vault and snippets with a new Argon2id
              master password.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form className="grid gap-3" onSubmit={handleChangePassword}>
              <div className="grid gap-1.5">
                <Label htmlFor="current-master-pwd">Current Password</Label>
                <Input
                  id="current-master-pwd"
                  type="password"
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  required
                />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="new-master-pwd">New Password</Label>
                <Input
                  id="new-master-pwd"
                  type="password"
                  minLength={6}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  required
                />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="confirm-new-master-pwd">
                  Confirm New Password
                </Label>
                <Input
                  id="confirm-new-master-pwd"
                  type="password"
                  minLength={6}
                  value={confirmNewPassword}
                  onChange={(e) => setConfirmNewPassword(e.target.value)}
                  required
                />
              </div>
              <Button type="submit" disabled={changingPwd}>
                {changingPwd ? "Updating..." : "Update Master Password"}
              </Button>
            </form>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Encrypted Vault Backup</CardTitle>
            <CardDescription>
              Export or import an AES-256-GCM encrypted backup of your hosts and
              snippets.
            </CardDescription>
          </CardHeader>
          <CardContent className="grid gap-4">
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" onClick={() => void handleExport()}>
                <Download className="size-4" />
                Export Encrypted Backup
              </Button>
              <Button
                variant="outline"
                onClick={() => importInputRef.current?.click()}
              >
                <Upload className="size-4" />
                Import Encrypted Backup
              </Button>
              <input
                ref={importInputRef}
                type="file"
                accept=".json"
                className="hidden"
                onChange={(e) => void handleSelectImportFile(e)}
              />
            </div>
            <div className="grid grid-cols-2 gap-3 max-w-md">
              <div className="grid gap-1.5">
                <Label htmlFor="terminal-font-size">
                  Terminal Font Size (px)
                </Label>
                <Input
                  id="terminal-font-size"
                  type="number"
                  min={10}
                  max={24}
                  value={terminalFontSize}
                  onChange={(e) => {
                    const val = Number.parseInt(e.target.value, 10);
                    if (Number.isFinite(val) && val >= 10 && val <= 24) {
                      onChangeTerminalFontSize(val);
                    }
                  }}
                />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="terminal-theme">Terminal Theme</Label>
                <Select
                  value={terminalTheme}
                  onValueChange={(v) =>
                    onChangeTerminalTheme(v as TerminalThemeId)
                  }
                >
                  <SelectTrigger id="terminal-theme" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="default">Default Dark</SelectItem>
                    <SelectItem value="tokyo-night">Tokyo Night</SelectItem>
                    <SelectItem value="dracula">Dracula</SelectItem>
                    <SelectItem value="nord">Nord</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="auto-lock-timeout">Idle Auto-Lock</Label>
                <Select
                  value={String(autoLockMinutes)}
                  onValueChange={(v) =>
                    onChangeAutoLockMinutes(Number.parseInt(v, 10))
                  }
                >
                  <SelectTrigger id="auto-lock-timeout" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="1">1 minute</SelectItem>
                    <SelectItem value="5">5 minutes</SelectItem>
                    <SelectItem value="10">10 minutes</SelectItem>
                    <SelectItem value="30">30 minutes</SelectItem>
                    <SelectItem value="0">Never</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="restore-session-select">
                  Workspace Session Restore
                </Label>
                <Select
                  value={restoreSession ? "on" : "off"}
                  onValueChange={(v) => onChangeRestoreSession(v === "on")}
                >
                  <SelectTrigger id="restore-session-select" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="on">
                      Restore open tabs on unlock
                    </SelectItem>
                    <SelectItem value="off">Start with empty workspace</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>SSH Key Generator &amp; Deploy (ssh-copy-id)</CardTitle>
          <CardDescription>
            Generate an Ed25519 keypair and deploy the public key to a host.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4">
          <div className="flex flex-wrap items-end gap-2">
            <div className="grid gap-1.5 flex-1 min-w-[180px]">
              <Label htmlFor="keygen-comment">Key Comment</Label>
              <Input
                id="keygen-comment"
                value={keyComment}
                onChange={(e) => setKeyComment(e.target.value)}
                placeholder="termnox"
              />
            </div>
            <Button
              type="button"
              onClick={() => void handleGenerateKeypair()}
              disabled={generatingKey}
            >
              <KeyRound className="size-4" />
              {generatingKey ? "Generating..." : "Generate Ed25519 Keypair"}
            </Button>
          </div>
          {generatedKey && (
            <div className="grid gap-3">
              <div className="grid gap-1.5">
                <div className="flex items-center justify-between">
                  <Label htmlFor="generated-public-key">Public Key</Label>
                  <Button
                    size="xs"
                    variant="ghost"
                    onClick={() => {
                      void navigator.clipboard.writeText(generatedKey.publicKey);
                      toast.success("Public key copied.");
                    }}
                  >
                    <Copy className="size-3.5" />
                    Copy
                  </Button>
                </div>
                <Input
                  id="generated-public-key"
                  readOnly
                  className="font-mono text-xs"
                  value={generatedKey.publicKey}
                />
              </div>
              <div className="grid gap-1.5">
                <div className="flex items-center justify-between">
                  <Label htmlFor="generated-private-key">
                    Private Key (OpenSSH)
                  </Label>
                  <Button
                    size="xs"
                    variant="ghost"
                    onClick={() => {
                      void navigator.clipboard.writeText(
                        generatedKey.privateKey
                      );
                      toast.success("Private key copied.");
                    }}
                  >
                    <Copy className="size-3.5" />
                    Copy
                  </Button>
                </div>
                <Textarea
                  id="generated-private-key"
                  readOnly
                  rows={4}
                  className="font-mono text-xs"
                  value={generatedKey.privateKey}
                />
              </div>
              {hosts.length > 0 && (
                <div className="flex flex-wrap items-end gap-2 pt-1">
                  <div className="grid gap-1.5 flex-1 min-w-[200px]">
                    <Label htmlFor="deploy-key-host">
                      Deploy Public Key to Host
                    </Label>
                    <Select
                      value={deployHostId || hosts[0].id}
                      onValueChange={setDeployHostId}
                    >
                      <SelectTrigger id="deploy-key-host" className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {hosts.map((h) => (
                          <SelectItem key={h.id} value={h.id}>
                            {h.label} ({h.username}@{h.hostname})
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={deployingKey}
                    onClick={() => void handleDeployPublicKey()}
                  >
                    <Send className="size-4" />
                    {deployingKey ? "Deploying..." : "Deploy Key (ssh-copy-id)"}
                  </Button>
                </div>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Trusted SSH Hosts (known_hosts)</CardTitle>
          <CardDescription>
            Verified server public key fingerprints. Revoke an entry to require
            re-verification on next connection.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <DataTable
            columns={columns}
            data={knownHosts}
            searchPlaceholder="Filter trusted hosts..."
            emptyMessage={
              loadingKnownHosts
                ? "Loading known hosts..."
                : "No trusted SSH host keys recorded yet."
            }
          />
        </CardContent>
      </Card>

      <Dialog
        open={Boolean(importBundleJson)}
        onOpenChange={(isOpen) => !isOpen && setImportBundleJson(null)}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Import Encrypted Backup</DialogTitle>
            <DialogDescription>
              Enter the master password that was used to encrypt this backup
              file.
            </DialogDescription>
          </DialogHeader>
          <form
            id="import-backup-form"
            className="grid gap-2 py-2"
            onSubmit={handleConfirmImport}
          >
            <Label htmlFor="backup-password">Backup Master Password</Label>
            <Input
              id="backup-password"
              type="password"
              value={backupPassword}
              onChange={(e) => setBackupPassword(e.target.value)}
              required
            />
          </form>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setImportBundleJson(null)}
              disabled={importing}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              form="import-backup-form"
              disabled={importing}
            >
              {importing ? "Importing..." : "Import"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
