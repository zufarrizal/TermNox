import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ColumnDef } from "@tanstack/react-table";
import {
  ArrowRight,
  ArrowUp,
  ArrowUpDown,
  Copy,
  Download,
  Eye,
  EyeOff,
  File,
  FilePenLine,
  Folder,
  FolderPlus,
  MoreHorizontal,
  RefreshCw,
  Terminal as TerminalIcon,
  Upload,
} from "lucide-react";
import { toast } from "sonner";
import { DataTable } from "@/components/data-table";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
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
  localListDir,
  localListDrives,
  onSftpProgress,
  sftpChmod,
  sftpDelete,
  sftpDownloadDirRecursive,
  sftpDownloadFile,
  sftpExists,
  sftpListDir,
  sftpMkdir,
  sftpReadText,
  sftpRename,
  sftpUploadDirRecursive,
  sftpUploadFile,
  sftpUploadLocalFile,
  sftpWriteText,
} from "@/services/sftp";
import type { HostRecord } from "@/types/host";
import type {
  LocalEntry,
  SftpEntry,
  SftpProgressPayload,
} from "@/types/sftp";

interface SftpViewProps {
  hosts: HostRecord[];
  onOpenInTerminal?: (hostId: string, remotePath: string) => void;
}

interface TransferItem {
  id: string;
  name: string;
  direction: "upload" | "download";
  status: "active" | "done" | "error";
  error?: string;
  retry?: () => Promise<void>;
}

type ConflictChoice = "overwrite" | "skip" | "rename";

interface ConflictPromptState {
  fileName: string;
  resolve: (choice: ConflictChoice) => void;
}

function formatSize(bytes: number, isDir: boolean): string {
  if (isDir) return "-";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatMode(permissions: number | null): string {
  if (permissions === null || permissions === undefined) return "-";
  return (permissions & 0o777).toString(8).padStart(3, "0");
}

function joinRemotePath(base: string, name: string): string {
  return base === "/" ? `/${name}` : `${base.replace(/\/+$/, "")}/${name}`;
}

export function SftpView({ hosts, onOpenInTerminal }: SftpViewProps) {
  const [selectedHostId, setSelectedHostId] = useState<string>(
    hosts[0]?.id ?? ""
  );
  const [drives, setDrives] = useState<string[]>([]);
  const [localPath, setLocalPath] = useState("");
  const [localEntries, setLocalEntries] = useState<LocalEntry[]>([]);
  const [loadingLocal, setLoadingLocal] = useState(false);

  const [currentPath, setCurrentPath] = useState(".");
  const [entries, setEntries] = useState<SftpEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [progress, setProgress] = useState<SftpProgressPayload | null>(null);
  const [showHidden, setShowHidden] = useState(true);
  const [queue, setQueue] = useState<TransferItem[]>([]);
  const [conflict, setConflict] = useState<ConflictPromptState | null>(null);

  const [mkdirOpen, setMkdirOpen] = useState(false);
  const [newFolderName, setNewFolderName] = useState("");
  const [renamingEntry, setRenamingEntry] = useState<SftpEntry | null>(null);
  const [renameTarget, setRenameTarget] = useState("");
  const [deletingEntry, setDeletingEntry] = useState<SftpEntry | null>(null);
  const [editingEntry, setEditingEntry] = useState<SftpEntry | null>(null);
  const [editorContent, setEditorContent] = useState("");
  const [savingEditor, setSavingEditor] = useState(false);
  const [chmodEntry, setChmodEntry] = useState<SftpEntry | null>(null);
  const [chmodMode, setChmodMode] = useState("644");

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const loadLocal = useCallback(async (path: string) => {
    if (!("__TAURI_INTERNALS__" in window)) return;
    setLoadingLocal(true);
    try {
      const res = await localListDir(path);
      setLocalPath(res.currentPath);
      setLocalEntries(res.entries);
    } catch (err) {
      toast.error(String(err));
    } finally {
      setLoadingLocal(false);
    }
  }, []);

  useEffect(() => {
    void loadLocal("");
    if ("__TAURI_INTERNALS__" in window) {
      void localListDrives()
        .then(setDrives)
        .catch(() => {});
    }
  }, [loadLocal]);

  useEffect(() => {
    if (!("__TAURI_INTERNALS__" in window)) return;
    const unlistenPromise = onSftpProgress((payload) => {
      setProgress(payload.percent >= 100 ? null : payload);
    });
    return () => {
      void unlistenPromise.then((fn) => fn());
    };
  }, []);

  const loadDir = useCallback(async (hostId: string, path: string) => {
    if (!hostId) {
      toast.warning("Select a host first.");
      return;
    }
    setLoading(true);
    try {
      const res = await sftpListDir(hostId, path);
      setCurrentPath(res.currentPath);
      setEntries(res.entries);
    } catch (err) {
      toast.error(String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  const handleLocalGoUp = () => {
    if (!localPath) return;
    const trimmed = localPath.replace(/[\\/]+$/, "");
    const idx = Math.max(trimmed.lastIndexOf("\\"), trimmed.lastIndexOf("/"));
    if (idx <= 0) return;
    const parent = trimmed.slice(0, idx) || "/";
    void loadLocal(parent.endsWith(":") ? `${parent}\\` : parent);
  };

  const handleGoUp = () => {
    if (!currentPath || currentPath === "/") return;
    const parts = currentPath.replace(/\/+$/, "").split("/");
    parts.pop();
    const parent = parts.length <= 1 ? "/" : parts.join("/");
    void loadDir(selectedHostId, parent);
  };

  const runQueuedTransfer = useCallback(
    async (
      name: string,
      direction: "upload" | "download",
      task: () => Promise<void>
    ) => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const execute = async () => {
        setQueue((prev) =>
          prev.some((item) => item.id === id)
            ? prev.map((item) =>
                item.id === id
                  ? { ...item, status: "active", error: undefined }
                  : item
              )
            : [
                ...prev.slice(-7),
                { id, name, direction, status: "active", retry: execute },
              ]
        );
        try {
          await task();
          setQueue((prev) =>
            prev.map((item) =>
              item.id === id ? { ...item, status: "done" } : item
            )
          );
        } catch (err) {
          const msg = String(err);
          setQueue((prev) =>
            prev.map((item) =>
              item.id === id ? { ...item, status: "error", error: msg } : item
            )
          );
          toast.error(msg);
        }
      };
      await execute();
    },
    []
  );

  const resolveUploadTarget = useCallback(
    async (hostId: string, baseDir: string, fileName: string) => {
      const initial = joinRemotePath(baseDir, fileName);
      const exists = await sftpExists(hostId, initial).catch(() => false);
      if (!exists) return initial;
      const choice = await new Promise<ConflictChoice>((resolve) => {
        setConflict({ fileName, resolve });
      });
      if (choice === "skip") return null;
      if (choice === "rename") {
        const dot = fileName.lastIndexOf(".");
        const renamed =
          dot > 0
            ? `${fileName.slice(0, dot)}-copy${fileName.slice(dot)}`
            : `${fileName}-copy`;
        return joinRemotePath(baseDir, renamed);
      }
      return initial;
    },
    []
  );

  const uploadFiles = useCallback(
    async (files: FileList | null) => {
      if (!files || files.length === 0 || !selectedHostId) return;
      setLoading(true);
      try {
        for (const file of Array.from(files)) {
          const remotePath = await resolveUploadTarget(
            selectedHostId,
            currentPath,
            file.name
          );
          if (!remotePath) continue;
          const buf = new Uint8Array(await file.arrayBuffer());
          await runQueuedTransfer(file.name, "upload", async () => {
            await sftpUploadFile(selectedHostId, remotePath, buf);
            toast.success(`Uploaded ${file.name}.`);
          });
        }
        await loadDir(selectedHostId, currentPath);
      } catch (err) {
        toast.error(String(err));
        setLoading(false);
      } finally {
        setProgress(null);
      }
    },
    [selectedHostId, currentPath, loadDir, resolveUploadTarget, runQueuedTransfer]
  );

  const handleUploadFromLocalPane = useCallback(
    async (entry: LocalEntry) => {
      if (!selectedHostId) {
        toast.warning("Select a remote host first.");
        return;
      }
      setLoading(true);
      try {
        if (entry.isDir) {
          const remoteDir = joinRemotePath(currentPath, entry.name);
          await runQueuedTransfer(`${entry.name}/`, "upload", async () => {
            const count = await sftpUploadDirRecursive(
              selectedHostId,
              entry.path,
              remoteDir
            );
            toast.success(`Uploaded folder ${entry.name} (${count} files).`);
          });
        } else {
          const remotePath = await resolveUploadTarget(
            selectedHostId,
            currentPath,
            entry.name
          );
          if (remotePath) {
            await runQueuedTransfer(entry.name, "upload", async () => {
              await sftpUploadLocalFile(selectedHostId, entry.path, remotePath);
              toast.success(`Uploaded ${entry.name}.`);
            });
          }
        }
        await loadDir(selectedHostId, currentPath);
      } catch (err) {
        toast.error(String(err));
        setLoading(false);
      } finally {
        setProgress(null);
      }
    },
    [selectedHostId, currentPath, loadDir, resolveUploadTarget, runQueuedTransfer]
  );

  const handleDownload = useCallback(
    async (entry: SftpEntry) => {
      if (!selectedHostId) return;
      await runQueuedTransfer(
        entry.isDir ? `${entry.name}/` : entry.name,
        "download",
        async () => {
          const savedPath = entry.isDir
            ? await sftpDownloadDirRecursive(
                selectedHostId,
                entry.path,
                entry.name
              )
            : await sftpDownloadFile(selectedHostId, entry.path, entry.name);
          toast.success(`Downloaded to ${savedPath}`);
          void loadLocal(localPath);
        }
      );
    },
    [selectedHostId, localPath, loadLocal, runQueuedTransfer]
  );

  const handleOpenEditor = useCallback(
    async (entry: SftpEntry) => {
      if (!selectedHostId) return;
      try {
        const content = await sftpReadText(selectedHostId, entry.path);
        setEditorContent(content);
        setEditingEntry(entry);
      } catch (err) {
        toast.error(String(err));
      }
    },
    [selectedHostId]
  );

  const handleSaveEditor = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingEntry || !selectedHostId) return;
    setSavingEditor(true);
    try {
      await sftpWriteText(selectedHostId, editingEntry.path, editorContent);
      setEditingEntry(null);
      toast.success(`Saved ${editingEntry.name}.`);
      await loadDir(selectedHostId, currentPath);
    } catch (err) {
      toast.error(String(err));
    } finally {
      setSavingEditor(false);
      setProgress(null);
    }
  };

  const handleApplyChmod = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!chmodEntry || !selectedHostId) return;
    try {
      await sftpChmod(selectedHostId, chmodEntry.path, chmodMode);
      setChmodEntry(null);
      toast.success(`Permissions updated to ${chmodMode}.`);
      await loadDir(selectedHostId, currentPath);
    } catch (err) {
      toast.error(String(err));
    }
  };

  const handleCreateFolder = async (e: React.FormEvent) => {
    e.preventDefault();
    const name = newFolderName.trim();
    if (!name || !selectedHostId) return;
    try {
      await sftpMkdir(selectedHostId, joinRemotePath(currentPath, name));
      setMkdirOpen(false);
      setNewFolderName("");
      toast.success(`Created folder ${name}.`);
      await loadDir(selectedHostId, currentPath);
    } catch (err) {
      toast.error(String(err));
    }
  };

  const handleConfirmRename = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!renamingEntry || !renameTarget.trim() || !selectedHostId) return;
    const parentDir =
      renamingEntry.path.slice(0, renamingEntry.path.lastIndexOf("/")) || "/";
    const newPath = joinRemotePath(parentDir, renameTarget.trim());
    try {
      await sftpRename(selectedHostId, renamingEntry.path, newPath);
      setRenamingEntry(null);
      setRenameTarget("");
      toast.success("Renamed successfully.");
      await loadDir(selectedHostId, currentPath);
    } catch (err) {
      toast.error(String(err));
    }
  };

  const handleConfirmDelete = async () => {
    if (!deletingEntry || !selectedHostId) return;
    try {
      await sftpDelete(selectedHostId, deletingEntry.path, deletingEntry.isDir);
      setDeletingEntry(null);
      toast.info(`Deleted ${deletingEntry.name}.`);
      await loadDir(selectedHostId, currentPath);
    } catch (err) {
      toast.error(String(err));
    }
  };

  const localColumns = useMemo<ColumnDef<LocalEntry>[]>(
    () => [
      {
        accessorKey: "name",
        header: ({ column }) => (
          <Button
            variant="ghost"
            onClick={() => column.toggleSorting(column.getIsSorted() === "asc")}
          >
            Name
            <ArrowUpDown className="ml-2 size-4" />
          </Button>
        ),
        cell: ({ row }) => {
          const entry = row.original;
          return (
            <div className="flex items-center gap-2">
              {entry.isDir ? (
                <Folder className="size-4 text-primary" />
              ) : (
                <File className="size-4 text-muted-foreground" />
              )}
              {entry.isDir ? (
                <Button
                  variant="link"
                  className="h-auto p-0 font-medium"
                  onClick={() => void loadLocal(entry.path)}
                >
                  {entry.name}
                </Button>
              ) : (
                <span className="truncate max-w-[180px]">{entry.name}</span>
              )}
            </div>
          );
        },
      },
      {
        accessorKey: "size",
        header: "Size",
        cell: ({ row }) => (
          <span className="font-mono text-xs">
            {formatSize(row.original.size, row.original.isDir)}
          </span>
        ),
      },
      {
        id: "actions",
        enableHiding: false,
        header: () => <div className="text-right">Action</div>,
        cell: ({ row }) => {
          const entry = row.original;
          return (
            <div className="flex items-center justify-end gap-1">
              {entry.isDir && (
                <Button
                  size="xs"
                  variant="outline"
                  onClick={() => void loadLocal(entry.path)}
                >
                  Open
                </Button>
              )}
              <Button
                size="xs"
                variant="outline"
                disabled={!selectedHostId || loading}
                onClick={() => void handleUploadFromLocalPane(entry)}
                title={entry.isDir ? "Upload folder recursively" : "Upload file"}
              >
                <ArrowRight className="size-3" />
                Send
              </Button>
            </div>
          );
        },
      },
    ],
    [selectedHostId, loading, loadLocal, handleUploadFromLocalPane]
  );

  const columns = useMemo<ColumnDef<SftpEntry>[]>(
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
        accessorKey: "name",
        header: ({ column }) => (
          <Button
            variant="ghost"
            onClick={() => column.toggleSorting(column.getIsSorted() === "asc")}
          >
            Name
            <ArrowUpDown className="ml-2 size-4" />
          </Button>
        ),
        cell: ({ row }) => {
          const entry = row.original;
          return (
            <div className="flex items-center gap-2">
              {entry.isDir ? (
                <Folder className="size-4 text-primary" />
              ) : (
                <File className="size-4 text-muted-foreground" />
              )}
              {entry.isDir ? (
                <Button
                  variant="link"
                  className="h-auto p-0 font-medium"
                  onClick={() => void loadDir(selectedHostId, entry.path)}
                >
                  {entry.name}
                </Button>
              ) : (
                <span>{entry.name}</span>
              )}
            </div>
          );
        },
      },
      {
        accessorKey: "size",
        header: "Size",
        cell: ({ row }) => (
          <span className="font-mono text-xs">
            {formatSize(row.original.size, row.original.isDir)}
          </span>
        ),
      },
      {
        accessorKey: "permissions",
        header: "Mode",
        cell: ({ row }) => (
          <Badge variant="outline" className="font-mono text-xs">
            {formatMode(row.original.permissions)}
          </Badge>
        ),
      },
      {
        id: "actions",
        enableHiding: false,
        header: () => <div className="text-right">Actions</div>,
        cell: ({ row }) => {
          const entry = row.original;
          return (
            <div className="flex items-center justify-end gap-1">
              {entry.isDir && (
                <Button
                  size="xs"
                  variant="outline"
                  onClick={() => void loadDir(selectedHostId, entry.path)}
                >
                  Open
                </Button>
              )}
              <Button
                size="xs"
                variant="outline"
                onClick={() => {
                  void navigator.clipboard.writeText(entry.path);
                  toast.success(`Copied: ${entry.path}`);
                }}
                title="Copy full path"
                aria-label={`Copy full path for ${entry.name}`}
              >
                <Copy className="size-3" />
              </Button>
              <Button
                size="xs"
                variant="outline"
                onClick={() => void handleDownload(entry)}
                title={entry.isDir ? "Download folder recursively" : "Download file"}
              >
                <Download className="size-3" />
              </Button>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" className="size-7 p-0">
                    <span className="sr-only">Open menu</span>
                    <MoreHorizontal className="size-4" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuLabel>File Actions</DropdownMenuLabel>
                  <DropdownMenuItem
                    onClick={() => {
                      void navigator.clipboard.writeText(entry.path);
                      toast.success(`Copied: ${entry.path}`);
                    }}
                  >
                    <Copy className="mr-2 size-3.5" />
                    Copy Full Path
                  </DropdownMenuItem>
                  {!entry.isDir && (
                    <DropdownMenuItem
                      onClick={() => void handleOpenEditor(entry)}
                    >
                      <FilePenLine className="mr-2 size-3.5" />
                      Edit Text
                    </DropdownMenuItem>
                  )}
                  <DropdownMenuItem
                    onClick={() => {
                      setChmodEntry(entry);
                      setChmodMode(formatMode(entry.permissions) || "644");
                    }}
                  >
                    Permissions (chmod)
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onClick={() => {
                      setRenamingEntry(entry);
                      setRenameTarget(entry.name);
                    }}
                  >
                    Rename
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    variant="destructive"
                    onClick={() => setDeletingEntry(entry)}
                  >
                    Delete
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          );
        },
      },
    ],
    [selectedHostId, loadDir, handleDownload, handleOpenEditor]
  );

  const visibleLocalEntries = useMemo(
    () =>
      showHidden
        ? localEntries
        : localEntries.filter((e) => !e.name.startsWith(".")),
    [localEntries, showHidden]
  );

  const visibleRemoteEntries = useMemo(
    () =>
      showHidden ? entries : entries.filter((e) => !e.name.startsWith(".")),
    [entries, showHidden]
  );

  return (
    <div className="flex flex-col gap-3">
      {queue.length > 0 && (
        <div className="border bg-muted/40 px-3 py-2 text-xs grid gap-1.5 rounded-md">
          <div className="flex items-center justify-between">
            <span className="font-medium">
              Transfer Queue ({queue.length})
            </span>
            <Button
              size="xs"
              variant="ghost"
              onClick={() =>
                setQueue((prev) => prev.filter((q) => q.status === "active"))
              }
            >
              Clear Done
            </Button>
          </div>
          <div className="flex flex-wrap gap-2">
            {queue.map((item) => (
              <div
                key={item.id}
                className="flex items-center gap-1.5 rounded border bg-background px-2 py-1"
              >
                <span>
                  {item.direction === "upload" ? "↑" : "↓"} {item.name}
                </span>
                <Badge
                  variant={
                    item.status === "error"
                      ? "destructive"
                      : item.status === "done"
                        ? "secondary"
                        : "outline"
                  }
                >
                  {item.status}
                </Badge>
                {item.status === "error" && item.retry && (
                  <Button
                    size="xs"
                    variant="ghost"
                    onClick={() => void item.retry?.()}
                  >
                    Retry
                  </Button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
      {progress && (
        <div className="border bg-muted px-3 py-2 text-xs">
          <div className="flex justify-between mb-1">
            <span>Transferring {progress.fileName}</span>
            <span>{progress.percent}%</span>
          </div>
          <div className="h-1.5 w-full bg-background overflow-hidden">
            <div
              className="h-full bg-primary transition-all"
              style={{ width: `${progress.percent}%` }}
            />
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        <Card>
          <CardHeader className="pb-2 flex flex-row items-center justify-between">
            <CardTitle className="text-sm">Local PC</CardTitle>
            <Button
              size="xs"
              variant="ghost"
              onClick={() => setShowHidden((v) => !v)}
              aria-label="Toggle hidden dotfiles"
            >
              {showHidden ? (
                <Eye className="size-3.5" />
              ) : (
                <EyeOff className="size-3.5" />
              )}
              {showHidden ? "Hidden: On" : "Hidden: Off"}
            </Button>
          </CardHeader>
          <CardContent className="grid gap-3">
            <div className="flex items-center gap-2">
              {drives.length > 0 && (
                <div className="w-[82px]">
                  <Select
                    value={
                      drives.find((d) =>
                        localPath
                          .replace(/^\\\\\?\\/, "")
                          .replace(/\//g, "\\")
                          .toUpperCase()
                          .startsWith(d.toUpperCase())
                      ) ?? drives[0]
                    }
                    onValueChange={(drive) => void loadLocal(drive)}
                  >
                    <SelectTrigger id="local-drive-select" className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {drives.map((d) => (
                        <SelectItem key={d} value={d}>
                          {d}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              )}
              <Input
                value={localPath}
                onChange={(e) => setLocalPath(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    void loadLocal(localPath);
                  }
                }}
                placeholder="C:\Users\..."
              />
              <Button
                size="sm"
                variant="outline"
                disabled={loadingLocal}
                onClick={() => void loadLocal(localPath)}
              >
                <RefreshCw className="size-3.5" />
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={loadingLocal}
                onClick={handleLocalGoUp}
              >
                <ArrowUp className="size-3.5" />
              </Button>
            </div>
            <DataTable
              columns={localColumns}
              data={visibleLocalEntries}
              searchPlaceholder="Filter local files..."
              emptyMessage={
                loadingLocal ? "Loading local files..." : "Empty folder."
              }
              scrollable
            />
          </CardContent>
        </Card>

        <Card
          className={dragging ? "ring-2 ring-primary" : ""}
          onDragOver={(e) => {
            e.preventDefault();
            if (selectedHostId) setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            void uploadFiles(e.dataTransfer.files);
          }}
        >
          <CardHeader className="pb-2">
            <CardTitle className="text-sm">Remote SFTP</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <div className="min-w-[160px]">
                <Select
                  value={selectedHostId}
                  onValueChange={(val) => {
                    setSelectedHostId(val);
                    setEntries([]);
                  }}
                  disabled={hosts.length === 0}
                >
                  <SelectTrigger id="sftp-host" className="w-full">
                    <SelectValue placeholder="No hosts" />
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
              <Input
                id="sftp-path"
                className="flex-1 min-w-[120px]"
                value={currentPath}
                onChange={(e) => setCurrentPath(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && selectedHostId) {
                    e.preventDefault();
                    void loadDir(selectedHostId, currentPath);
                  }
                }}
                placeholder="/home/user"
              />
              <Button
                size="sm"
                disabled={loading || !selectedHostId}
                onClick={() => void loadDir(selectedHostId, currentPath)}
              >
                <RefreshCw className="size-3.5" />
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={loading || !selectedHostId}
                onClick={handleGoUp}
              >
                <ArrowUp className="size-3.5" />
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={loading || !selectedHostId}
                onClick={() => setMkdirOpen(true)}
              >
                <FolderPlus className="size-3.5" />
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={loading || !selectedHostId}
                onClick={() => fileInputRef.current?.click()}
              >
                <Upload className="size-3.5" />
              </Button>
              {onOpenInTerminal && (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={!selectedHostId}
                  onClick={() => onOpenInTerminal(selectedHostId, currentPath)}
                  title="Open current directory in SSH Terminal"
                  aria-label="Open in Terminal"
                >
                  <TerminalIcon className="size-3.5" />
                </Button>
              )}
              <input
                ref={fileInputRef}
                type="file"
                multiple
                className="hidden"
                onChange={(e) => {
                  const files = e.target.files;
                  void uploadFiles(files);
                  e.target.value = "";
                }}
              />
            </div>

            <DataTable
              columns={columns}
              data={visibleRemoteEntries}
              searchPlaceholder="Filter remote files..."
              emptyMessage={
                hosts.length === 0
                  ? "Add a host in Hosts first."
                  : "Select a host and click refresh (or drop files here)."
              }
              scrollable
            />
          </CardContent>
        </Card>
      </div>

      <Dialog open={mkdirOpen} onOpenChange={setMkdirOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>New Folder</DialogTitle>
          </DialogHeader>
          <form
            id="mkdir-form"
            className="grid gap-2 py-2"
            onSubmit={handleCreateFolder}
          >
            <Label htmlFor="mkdir-name">Folder Name</Label>
            <Input
              id="mkdir-name"
              value={newFolderName}
              onChange={(e) => setNewFolderName(e.target.value)}
              placeholder="logs"
              required
            />
          </form>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setMkdirOpen(false)}
            >
              Cancel
            </Button>
            <Button type="submit" form="mkdir-form">
              Create
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={Boolean(editingEntry)}
        onOpenChange={(isOpen) => !isOpen && setEditingEntry(null)}
      >
        <DialogContent className="sm:max-w-[700px]">
          <DialogHeader>
            <DialogTitle>Edit {editingEntry?.name}</DialogTitle>
            <DialogDescription className="font-mono text-xs">
              {editingEntry?.path}
            </DialogDescription>
          </DialogHeader>
          <form id="editor-form" onSubmit={handleSaveEditor}>
            <Textarea
              className="font-mono text-xs"
              rows={16}
              value={editorContent}
              onChange={(e) => setEditorContent(e.target.value)}
            />
          </form>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setEditingEntry(null)}
              disabled={savingEditor}
            >
              Cancel
            </Button>
            <Button type="submit" form="editor-form" disabled={savingEditor}>
              {savingEditor ? "Saving..." : "Save Remote File"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={Boolean(chmodEntry)}
        onOpenChange={(isOpen) => !isOpen && setChmodEntry(null)}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Permissions — {chmodEntry?.name}</DialogTitle>
          </DialogHeader>
          <form
            id="chmod-form"
            className="grid gap-2 py-2"
            onSubmit={handleApplyChmod}
          >
            <Label htmlFor="chmod-mode">Octal Mode (e.g. 755 or 644)</Label>
            <Input
              id="chmod-mode"
              className="font-mono"
              value={chmodMode}
              onChange={(e) => setChmodMode(e.target.value)}
              required
            />
          </form>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setChmodEntry(null)}
            >
              Cancel
            </Button>
            <Button type="submit" form="chmod-form">
              Apply
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={Boolean(renamingEntry)}
        onOpenChange={(isOpen) => !isOpen && setRenamingEntry(null)}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Rename {renamingEntry?.name}</DialogTitle>
          </DialogHeader>
          <form
            id="rename-form"
            className="grid gap-2 py-2"
            onSubmit={handleConfirmRename}
          >
            <Label htmlFor="rename-target">New Name</Label>
            <Input
              id="rename-target"
              value={renameTarget}
              onChange={(e) => setRenameTarget(e.target.value)}
              required
            />
          </form>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setRenamingEntry(null)}
            >
              Cancel
            </Button>
            <Button type="submit" form="rename-form">
              Rename
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={Boolean(deletingEntry)}
        onOpenChange={(isOpen) => !isOpen && setDeletingEntry(null)}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete {deletingEntry?.name}</DialogTitle>
            <DialogDescription>
              Permanently delete <strong>{deletingEntry?.path}</strong> from the
              remote server?
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setDeletingEntry(null)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              onClick={() => void handleConfirmDelete()}
            >
              Delete
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={Boolean(conflict)}
        onOpenChange={(isOpen) => {
          if (!isOpen && conflict) {
            conflict.resolve("skip");
            setConflict(null);
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>File Already Exists</DialogTitle>
            <DialogDescription>
              <strong>{conflict?.fileName}</strong> already exists on the
              remote server. Choose how to proceed.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                conflict?.resolve("skip");
                setConflict(null);
              }}
            >
              Skip
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                conflict?.resolve("rename");
                setConflict(null);
              }}
            >
              Keep Both (-copy)
            </Button>
            <Button
              type="button"
              onClick={() => {
                conflict?.resolve("overwrite");
                setConflict(null);
              }}
            >
              Overwrite
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
