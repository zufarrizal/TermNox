import { useCallback, useMemo, useState } from "react";
import type { ColumnDef } from "@tanstack/react-table";
import {
  Activity,
  ArrowUpDown,
  Clock,
  FileInput,
  MoreHorizontal,
  Play,
} from "lucide-react";
import { toast } from "sonner";
import { DataTable } from "@/components/data-table";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { pingHost } from "@/services/ssh";
import type { HostRecord } from "@/types/host";

const RECENT_HOSTS_KEY = "termnox_recent_host_ids";

function readRecentHostIds(): string[] {
  try {
    const raw = localStorage.getItem(RECENT_HOSTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((id): id is string => typeof id === "string")
      : [];
  } catch {
    return [];
  }
}

type PingState =
  | { status: "checking" }
  | { status: "ok"; ms: number }
  | { status: "error"; message: string };

interface HostsViewProps {
  hosts: HostRecord[];
  loading: boolean;
  onConnect: (host: HostRecord) => void;
  onEdit: (host: HostRecord) => void;
  onDelete: (host: HostRecord) => void;
  onImportSshConfig: () => void;
}

export function HostsView({
  hosts,
  loading,
  onConnect,
  onEdit,
  onDelete,
  onImportSshConfig,
}: HostsViewProps) {
  const [groupFilter, setGroupFilter] = useState("ALL");
  const [tagFilter, setTagFilter] = useState("ALL");
  const [recentIds, setRecentIds] = useState<string[]>(() =>
    readRecentHostIds()
  );
  const [pings, setPings] = useState<Record<string, PingState>>({});

  const groups = useMemo(
    () => Array.from(new Set(hosts.map((h) => h.group || "Default"))).sort(),
    [hosts]
  );

  const tags = useMemo(
    () => Array.from(new Set(hosts.flatMap((h) => h.tags))).sort(),
    [hosts]
  );

  const filteredHosts = useMemo(() => {
    return hosts.filter((h) => {
      if (groupFilter !== "ALL" && (h.group || "Default") !== groupFilter) {
        return false;
      }
      if (tagFilter !== "ALL" && !h.tags.includes(tagFilter)) {
        return false;
      }
      return true;
    });
  }, [hosts, groupFilter, tagFilter]);

  const recentHosts = useMemo(() => {
    const byId = new Map(hosts.map((h) => [h.id, h]));
    return recentIds
      .map((id) => byId.get(id))
      .filter((h): h is HostRecord => Boolean(h));
  }, [hosts, recentIds]);

  const handleConnect = useCallback(
    (host: HostRecord) => {
      const next = [host.id, ...recentIds.filter((id) => id !== host.id)].slice(
        0,
        5
      );
      setRecentIds(next);
      try {
        localStorage.setItem(RECENT_HOSTS_KEY, JSON.stringify(next));
      } catch {
        // ignore storage quota errors
      }
      onConnect(host);
    },
    [onConnect, recentIds]
  );

  const handlePing = useCallback(async (host: HostRecord) => {
    if (!("__TAURI_INTERNALS__" in window)) {
      toast.error("Ping requires Tauri desktop runtime.");
      return;
    }
    setPings((prev) => ({ ...prev, [host.id]: { status: "checking" } }));
    try {
      const ms = await pingHost(host.hostname, host.port);
      setPings((prev) => ({ ...prev, [host.id]: { status: "ok", ms } }));
    } catch (err) {
      setPings((prev) => ({
        ...prev,
        [host.id]: { status: "error", message: String(err) },
      }));
    }
  }, []);

  const handlePingAll = useCallback(async () => {
    if (!("__TAURI_INTERNALS__" in window)) {
      toast.error("Ping requires Tauri desktop runtime.");
      return;
    }
    await Promise.all(filteredHosts.map((h) => handlePing(h)));
  }, [filteredHosts, handlePing]);

  const columns = useMemo<ColumnDef<HostRecord>[]>(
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
        accessorKey: "label",
        header: ({ column }) => (
          <Button
            variant="ghost"
            onClick={() => column.toggleSorting(column.getIsSorted() === "asc")}
          >
            Label
            <ArrowUpDown className="ml-2 size-4" />
          </Button>
        ),
        cell: ({ row }) => {
          const host = row.original;
          return (
            <div>
              <div className="font-medium">{host.label}</div>
              {host.tags.length > 0 && (
                <div className="flex flex-wrap gap-1 mt-1">
                  {host.tags.map((tag) => (
                    <Badge key={tag} variant="secondary">
                      {tag}
                    </Badge>
                  ))}
                </div>
              )}
            </div>
          );
        },
      },
      {
        id: "endpoint",
        accessorFn: (row) => `${row.username}@${row.hostname}:${row.port}`,
        header: ({ column }) => (
          <Button
            variant="ghost"
            onClick={() => column.toggleSorting(column.getIsSorted() === "asc")}
          >
            Endpoint
            <ArrowUpDown className="ml-2 size-4" />
          </Button>
        ),
        cell: ({ row }) => {
          const host = row.original;
          const ping = pings[host.id];
          return (
            <div className="flex flex-col gap-1">
              <div className="flex items-center gap-2">
                <span className="font-mono text-xs">
                  {row.getValue("endpoint")}
                </span>
                {ping?.status === "checking" && (
                  <Badge variant="outline">Checking...</Badge>
                )}
                {ping?.status === "ok" && (
                  <Badge variant="secondary">{ping.ms} ms</Badge>
                )}
                {ping?.status === "error" && (
                  <Badge variant="destructive" title={ping.message}>
                    Unreachable
                  </Badge>
                )}
              </div>
              {host.startupCommand && (
                <span className="font-mono text-[11px] text-muted-foreground truncate max-w-[260px]">
                  $ {host.startupCommand}
                </span>
              )}
            </div>
          );
        },
      },
      {
        accessorKey: "group",
        header: ({ column }) => (
          <Button
            variant="ghost"
            onClick={() => column.toggleSorting(column.getIsSorted() === "asc")}
          >
            Group
            <ArrowUpDown className="ml-2 size-4" />
          </Button>
        ),
        cell: ({ row }) => row.original.group || "Default",
      },
      {
        accessorKey: "authType",
        header: "Auth",
        cell: ({ row }) => (
          <Badge variant="outline">
            {row.original.authType === "key"
              ? "SSH Key"
              : row.original.authType === "agent"
                ? "SSH Agent"
                : "Password"}
          </Badge>
        ),
      },
      {
        id: "actions",
        enableHiding: false,
        header: () => <div className="text-right">Actions</div>,
        cell: ({ row }) => {
          const host = row.original;
          return (
            <div className="flex items-center justify-end gap-1.5">
              <Button
                size="sm"
                variant="outline"
                onClick={() => void handlePing(host)}
                title="Check TCP reachability"
              >
                <Activity className="size-3.5" />
                Ping
              </Button>
              <Button size="sm" onClick={() => handleConnect(host)}>
                <Play className="size-3.5" />
                Connect
              </Button>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" className="size-8 p-0">
                    <span className="sr-only">Open menu</span>
                    <MoreHorizontal className="size-4" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuLabel>Host Actions</DropdownMenuLabel>
                  <DropdownMenuItem onClick={() => handleConnect(host)}>
                    Connect SSH
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={() => void handlePing(host)}>
                    Ping Host
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={() => onEdit(host)}>
                    Edit Host
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    variant="destructive"
                    onClick={() => onDelete(host)}
                  >
                    Delete Host
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          );
        },
      },
    ],
    [pings, handlePing, handleConnect, onEdit, onDelete]
  );

  return (
    <div className="grid gap-3">
      {recentHosts.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-md border px-3 py-2 bg-muted/30">
          <span className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
            <Clock className="size-3.5" />
            Recent:
          </span>
          {recentHosts.map((host) => (
            <Button
              key={host.id}
              size="sm"
              variant="outline"
              onClick={() => handleConnect(host)}
            >
              <Play className="size-3" />
              {host.label}
            </Button>
          ))}
        </div>
      )}
      <DataTable
        columns={columns}
        data={filteredHosts}
        searchPlaceholder="Search label, host, user, or tag..."
        emptyMessage={
          loading
            ? "Loading hosts..."
            : "No hosts in vault. Click 'New Host' to add one."
        }
        toolbarExtra={
          <div className="flex flex-wrap items-center gap-2">
            <div className="w-[150px]">
              <Select value={groupFilter} onValueChange={setGroupFilter}>
                <SelectTrigger id="hosts-group-filter" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="ALL">All Groups</SelectItem>
                  {groups.map((g) => (
                    <SelectItem key={g} value={g}>
                      {g}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="w-[140px]">
              <Select value={tagFilter} onValueChange={setTagFilter}>
                <SelectTrigger id="hosts-tag-filter" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="ALL">All Tags</SelectItem>
                  {tags.map((t) => (
                    <SelectItem key={t} value={t}>
                      #{t}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <Button
              variant="outline"
              size="sm"
              disabled={filteredHosts.length === 0}
              onClick={() => void handlePingAll()}
            >
              <Activity className="size-3.5" />
              Ping All
            </Button>
            <Button variant="outline" size="sm" onClick={onImportSshConfig}>
              <FileInput className="size-3.5" />
              Import ~/.ssh/config
            </Button>
          </div>
        }
      />
    </div>
  );
}
