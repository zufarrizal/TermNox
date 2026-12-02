import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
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
import type { AuthType, HostInput, HostRecord } from "@/types/host";

interface HostModalProps {
  open: boolean;
  initialHost: HostRecord | null;
  hosts: HostRecord[];
  onClose: () => void;
  onSave: (input: HostInput) => Promise<void>;
}

export function HostModal({
  open,
  initialHost,
  hosts,
  onClose,
  onSave,
}: HostModalProps) {
  const [label, setLabel] = useState("");
  const [hostname, setHostname] = useState("");
  const [port, setPort] = useState("22");
  const [username, setUsername] = useState("root");
  const [group, setGroup] = useState("Default");
  const [tagsRaw, setTagsRaw] = useState("");
  const [authType, setAuthType] = useState<AuthType>("password");
  const [password, setPassword] = useState("");
  const [privateKey, setPrivateKey] = useState("");
  const [passphrase, setPassphrase] = useState("");
  const [jumpHostId, setJumpHostId] = useState("NONE");
  const [startupCommand, setStartupCommand] = useState("");
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!open) return;
    if (initialHost) {
      setLabel(initialHost.label);
      setHostname(initialHost.hostname);
      setPort(String(initialHost.port));
      setUsername(initialHost.username);
      setGroup(initialHost.group || "Default");
      setTagsRaw(initialHost.tags.join(", "));
      setAuthType(initialHost.authType);
      setPassword(initialHost.password ?? "");
      setPrivateKey(initialHost.privateKey ?? "");
      setPassphrase(initialHost.passphrase ?? "");
      setJumpHostId(initialHost.jumpHostId || "NONE");
      setStartupCommand(initialHost.startupCommand ?? "");
    } else {
      setLabel("");
      setHostname("");
      setPort("22");
      setUsername("root");
      setGroup("Default");
      setTagsRaw("");
      setAuthType("password");
      setPassword("");
      setPrivateKey("");
      setPassphrase("");
      setJumpHostId("NONE");
      setStartupCommand("");
    }
  }, [open, initialHost]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsedPort = Number.parseInt(port, 10);
    if (!Number.isFinite(parsedPort) || parsedPort < 1 || parsedPort > 65535) {
      return;
    }

    setSubmitting(true);
    try {
      await onSave({
        id: initialHost?.id,
        label: label.trim(),
        hostname: hostname.trim(),
        port: parsedPort,
        username: username.trim(),
        group: group.trim() || "Default",
        tags: tagsRaw
          .split(",")
          .map((t) => t.trim())
          .filter(Boolean),
        authType,
        password: authType === "password" ? password : "",
        privateKey: authType === "key" ? privateKey : "",
        passphrase: authType === "key" ? passphrase : "",
        jumpHostId: jumpHostId === "NONE" ? "" : jumpHostId,
        startupCommand: startupCommand.trim(),
      });
      onClose();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(isOpen) => !isOpen && onClose()}>
      <DialogContent className="sm:max-w-[520px]">
        <DialogHeader>
          <DialogTitle>{initialHost ? "Edit Host" : "New Host"}</DialogTitle>
        </DialogHeader>
        <form id="host-form" className="grid gap-4 py-2" onSubmit={handleSubmit}>
          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-1.5">
              <Label htmlFor="host-label">Label</Label>
              <Input
                id="host-label"
                placeholder="Production Web"
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                required
              />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="host-group">Group</Label>
              <Input
                id="host-group"
                placeholder="Production"
                value={group}
                onChange={(e) => setGroup(e.target.value)}
              />
            </div>
          </div>
          <div className="grid grid-cols-[1fr_110px] gap-3">
            <div className="grid gap-1.5">
              <Label htmlFor="host-address">Hostname / IP</Label>
              <Input
                id="host-address"
                placeholder="192.168.1.10"
                value={hostname}
                onChange={(e) => setHostname(e.target.value)}
                required
              />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="host-port">Port</Label>
              <Input
                id="host-port"
                type="number"
                min={1}
                max={65535}
                value={port}
                onChange={(e) => setPort(e.target.value)}
                required
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-1.5">
              <Label htmlFor="host-username">Username</Label>
              <Input
                id="host-username"
                placeholder="root"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                required
              />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="host-auth-type">Authentication</Label>
              <Select
                value={authType}
                onValueChange={(v) => setAuthType(v as AuthType)}
              >
                <SelectTrigger id="host-auth-type" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="password">Password</SelectItem>
                  <SelectItem value="key">SSH Private Key</SelectItem>
                  <SelectItem value="agent">SSH Agent (Pageant)</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
          {authType === "password" ? (
            <div className="grid gap-1.5">
              <Label htmlFor="host-password">Password</Label>
              <Input
                id="host-password"
                type="password"
                placeholder="SSH password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </div>
          ) : authType === "key" ? (
            <>
              <div className="grid gap-1.5">
                <Label htmlFor="host-private-key">
                  Private Key (PEM / OpenSSH)
                </Label>
                <Textarea
                  id="host-private-key"
                  className="font-mono text-xs"
                  rows={4}
                  placeholder="-----BEGIN OPENSSH PRIVATE KEY-----"
                  value={privateKey}
                  onChange={(e) => setPrivateKey(e.target.value)}
                />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="host-passphrase">
                  Key Passphrase (optional)
                </Label>
                <Input
                  id="host-passphrase"
                  type="password"
                  placeholder="Passphrase"
                  value={passphrase}
                  onChange={(e) => setPassphrase(e.target.value)}
                />
              </div>
            </>
          ) : (
            <p className="text-xs text-muted-foreground">
              Uses keys loaded in your active SSH Agent / Pageant.
            </p>
          )}
          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-1.5">
              <Label htmlFor="host-tags">Tags (comma-separated)</Label>
              <Input
                id="host-tags"
                placeholder="linux, web, prod"
                value={tagsRaw}
                onChange={(e) => setTagsRaw(e.target.value)}
              />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="host-jump">Jump Host (Bastion)</Label>
              <Select value={jumpHostId} onValueChange={setJumpHostId}>
                <SelectTrigger id="host-jump" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="NONE">Direct (None)</SelectItem>
                  {hosts
                    .filter((h) => h.id !== initialHost?.id)
                    .map((h) => (
                      <SelectItem key={h.id} value={h.id}>
                        {h.label}
                      </SelectItem>
                    ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="host-startup-command">
              Startup Command (optional)
            </Label>
            <Input
              id="host-startup-command"
              className="font-mono text-xs"
              placeholder="e.g. tmux attach || tmux"
              value={startupCommand}
              onChange={(e) => setStartupCommand(e.target.value)}
            />
          </div>
        </form>
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            onClick={onClose}
            disabled={submitting}
          >
            Cancel
          </Button>
          <Button type="submit" form="host-form" disabled={submitting}>
            {submitting
              ? "Saving..."
              : initialHost
                ? "Save Changes"
                : "Create Host"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
