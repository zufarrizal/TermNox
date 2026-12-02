import { useCallback, useEffect, useMemo, useState } from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { ArrowUpDown, Play, Plus, Square, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { DataTable } from "@/components/data-table";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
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
import {
  deleteTunnelProfile,
  listTunnelProfiles,
  listTunnels,
  saveTunnelProfile,
  startTunnel,
  stopTunnel,
  type TunnelInfo,
  type TunnelMode,
  type TunnelProfile,
} from "@/services/tunnels";
import type { HostRecord } from "@/types/host";

interface TunnelsViewProps {
  hosts: HostRecord[];
}

export function TunnelsView({ hosts }: TunnelsViewProps) {
  const [tunnels, setTunnels] = useState<TunnelInfo[]>([]);
  const [profiles, setProfiles] = useState<TunnelProfile[]>([]);
  const [modalOpen, setModalOpen] = useState(false);
  const [profileName, setProfileName] = useState("");
  const [mode, setMode] = useState<TunnelMode>("local");
  const [hostId, setHostId] = useState(hosts[0]?.id ?? "");
  const [localPort, setLocalPort] = useState("5432");
  const [remoteHost, setRemoteHost] = useState("127.0.0.1");
  const [remotePort, setRemotePort] = useState("5432");
  const [starting, setStarting] = useState(false);

  const refreshTunnels = useCallback(async () => {
    if (!("__TAURI_INTERNALS__" in window)) return;
    try {
      const [activeList, savedList] = await Promise.all([
        listTunnels(),
        listTunnelProfiles(),
      ]);
      setTunnels(activeList);
      setProfiles(savedList);
    } catch (err) {
      toast.error(String(err));
    }
  }, []);

  useEffect(() => {
    void refreshTunnels();
  }, [refreshTunnels]);

  useEffect(() => {
    if (!hostId && hosts[0]) {
      setHostId(hosts[0].id);
    }
  }, [hosts, hostId]);

  const handleStart = async (e: React.FormEvent) => {
    e.preventDefault();
    const lp = mode === "remote" ? 0 : Number.parseInt(localPort, 10);
    const rp = mode === "socks5" ? 0 : Number.parseInt(remotePort, 10);
    if (!hostId) return;
    setStarting(true);
    try {
      await startTunnel(hostId, mode, lp, remoteHost.trim(), rp);
      if (profileName.trim()) {
        await saveTunnelProfile({
          name: profileName.trim(),
          mode,
          hostId,
          localPort: lp,
          remoteHost: remoteHost.trim(),
          remotePort: rp,
        });
      }
      setProfileName("");
      setModalOpen(false);
      await refreshTunnels();
      toast.success(`Started ${mode.toUpperCase()} tunnel.`);
    } catch (err) {
      toast.error(String(err));
    } finally {
      setStarting(false);
    }
  };

  const handleStop = useCallback(
    async (id: string) => {
      try {
        await stopTunnel(id);
        await refreshTunnels();
        toast.info("Tunnel stopped.");
      } catch (err) {
        toast.error(String(err));
      }
    },
    [refreshTunnels]
  );

  const columns = useMemo<ColumnDef<TunnelInfo>[]>(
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
        accessorKey: "mode",
        header: "Type",
        cell: ({ row }) => (
          <Badge variant="outline">
            {row.original.mode.toUpperCase()}
          </Badge>
        ),
      },
      {
        accessorKey: "hostLabel",
        header: ({ column }) => (
          <Button
            variant="ghost"
            onClick={() => column.toggleSorting(column.getIsSorted() === "asc")}
          >
            SSH Host
            <ArrowUpDown className="ml-2 size-4" />
          </Button>
        ),
        cell: ({ row }) => (
          <span className="font-medium">{row.original.hostLabel}</span>
        ),
      },
      {
        accessorKey: "localPort",
        header: "Local Endpoint",
        cell: ({ row }) => (
          <span className="font-mono text-xs">
            {row.original.mode === "remote"
              ? "-"
              : `127.0.0.1:${row.original.localPort}`}
          </span>
        ),
      },
      {
        id: "remote",
        accessorFn: (row) => `${row.remoteHost}:${row.remotePort}`,
        header: "Remote Target",
        cell: ({ row }) => (
          <span className="font-mono text-xs">
            {row.original.mode === "socks5"
              ? "Dynamic SOCKS5"
              : `${row.original.remoteHost}:${row.original.remotePort}`}
          </span>
        ),
      },
      {
        id: "status",
        header: "Status",
        cell: () => <Badge>Active</Badge>,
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
              onClick={() => void handleStop(row.original.id)}
            >
              <Square className="size-3.5" />
              Stop
            </Button>
          </div>
        ),
      },
    ],
    [handleStop]
  );

  return (
    <div className="flex flex-col gap-3">
      {profiles.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-md border px-3 py-2 bg-muted/30">
          <span className="text-xs font-medium text-muted-foreground">
            Saved Profiles:
          </span>
          {profiles.map((p) => (
            <div
              key={p.id}
              className="flex items-center gap-1 rounded border bg-background px-2 py-1 text-xs"
            >
              <span className="font-medium">{p.name}</span>
              <Badge variant="outline">{p.mode.toUpperCase()}</Badge>
              <Button
                size="xs"
                variant="ghost"
                onClick={async () => {
                  try {
                    await startTunnel(
                      p.hostId,
                      p.mode,
                      p.localPort,
                      p.remoteHost,
                      p.remotePort
                    );
                    await refreshTunnels();
                    toast.success(`Started ${p.name}.`);
                  } catch (err) {
                    toast.error(String(err));
                  }
                }}
                aria-label={`Start ${p.name}`}
              >
                <Play className="size-3" />
              </Button>
              <Button
                size="xs"
                variant="ghost"
                onClick={async () => {
                  try {
                    await deleteTunnelProfile(p.id);
                    await refreshTunnels();
                    toast.info(`Deleted profile ${p.name}.`);
                  } catch (err) {
                    toast.error(String(err));
                  }
                }}
                aria-label={`Delete ${p.name}`}
              >
                <Trash2 className="size-3" />
              </Button>
            </div>
          ))}
        </div>
      )}
      <DataTable
        columns={columns}
        data={tunnels}
        searchPlaceholder="Filter tunnels..."
        emptyMessage="No active SSH port-forwarding tunnels."
        toolbarExtra={
          <Button
            size="sm"
            disabled={hosts.length === 0}
            onClick={() => setModalOpen(true)}
          >
            <Plus className="size-4" />
            New Tunnel
          </Button>
        }
      />

      <Dialog open={modalOpen} onOpenChange={setModalOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>New SSH Tunnel</DialogTitle>
          </DialogHeader>
          <form
            id="tunnel-form"
            className="grid gap-3 py-2"
            onSubmit={handleStart}
          >
            <div className="grid gap-1.5">
              <Label htmlFor="tunnel-profile-name">
                Save as Profile (optional)
              </Label>
              <Input
                id="tunnel-profile-name"
                value={profileName}
                onChange={(e) => setProfileName(e.target.value)}
                placeholder="e.g. Prod Postgres"
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div className="grid gap-1.5">
                <Label htmlFor="tunnel-mode">Tunnel Mode</Label>
                <Select
                  value={mode}
                  onValueChange={(v) => setMode(v as TunnelMode)}
                >
                  <SelectTrigger id="tunnel-mode" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="local">Local (-L)</SelectItem>
                    <SelectItem value="remote">Remote (-R)</SelectItem>
                    <SelectItem value="socks5">Dynamic SOCKS5 (-D)</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="tunnel-host">SSH Host</Label>
                <Select value={hostId} onValueChange={setHostId}>
                  <SelectTrigger id="tunnel-host" className="w-full">
                    <SelectValue placeholder="Select host" />
                  </SelectTrigger>
                  <SelectContent>
                    {hosts.map((h) => (
                      <SelectItem key={h.id} value={h.id}>
                        {h.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2">
              {mode !== "remote" && (
                <div className="grid gap-1.5">
                  <Label htmlFor="tunnel-local-port">Local Port</Label>
                  <Input
                    id="tunnel-local-port"
                    type="number"
                    min={1}
                    max={65535}
                    value={localPort}
                    onChange={(e) => setLocalPort(e.target.value)}
                    required
                  />
                </div>
              )}
              {mode === "local" && (
                <div className="grid gap-1.5">
                  <Label htmlFor="tunnel-remote-host">Remote Host</Label>
                  <Input
                    id="tunnel-remote-host"
                    value={remoteHost}
                    onChange={(e) => setRemoteHost(e.target.value)}
                    required
                  />
                </div>
              )}
              {mode !== "socks5" && (
                <div className="grid gap-1.5">
                  <Label htmlFor="tunnel-remote-port">Remote Port</Label>
                  <Input
                    id="tunnel-remote-port"
                    type="number"
                    min={1}
                    max={65535}
                    value={remotePort}
                    onChange={(e) => setRemotePort(e.target.value)}
                    required
                  />
                </div>
              )}
            </div>
          </form>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setModalOpen(false)}
              disabled={starting}
            >
              Cancel
            </Button>
            <Button type="submit" form="tunnel-form" disabled={starting}>
              {starting ? "Starting..." : "Start Tunnel"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
