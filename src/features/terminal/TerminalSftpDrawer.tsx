import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowUp,
  Download,
  FileText,
  Folder,
  FolderPlus,
  Link2,
  Pencil,
  RefreshCw,
  Upload,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  sftpDownloadFile,
  sftpListDir,
  sftpMkdir,
  sftpReadText,
  sftpUploadFile,
  sftpWriteText,
} from "@/services/sftp";
import type { SftpEntry } from "@/types/sftp";

interface TerminalSftpDrawerProps {
  hostId: string;
  terminalCwd?: string;
  onClose: () => void;
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function parentRemotePath(path: string): string {
  const clean = path.replace(/\/+$/, "");
  if (!clean || clean === "/") return "/";
  const idx = clean.lastIndexOf("/");
  return idx <= 0 ? "/" : clean.slice(0, idx);
}

function joinRemotePath(base: string, name: string): string {
  const clean = base.replace(/\/+$/, "");
  return `${clean || ""}/${name}`;
}

export function TerminalSftpDrawer({
  hostId,
  terminalCwd,
  onClose,
}: TerminalSftpDrawerProps) {
  const [currentPath, setCurrentPath] = useState(".");
  const [pathInput, setPathInput] = useState(".");
  const [entries, setEntries] = useState<SftpEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [followTerminal, setFollowTerminal] = useState(true);
  const [editingEntry, setEditingEntry] = useState<SftpEntry | null>(null);
  const [editorText, setEditorText] = useState("");
  const [savingEdit, setSavingEdit] = useState(false);
  const [mkdirOpen, setMkdirOpen] = useState(false);
  const [newFolderName, setNewFolderName] = useState("");
  const uploadInputRef = useRef<HTMLInputElement | null>(null);

  const loadDir = useCallback(
    async (targetPath: string) => {
      if (!hostId || !("__TAURI_INTERNALS__" in window)) return;
      setLoading(true);
      try {
        const res = await sftpListDir(hostId, targetPath);
        const sorted = [...res.entries].sort((a, b) => {
          if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
          return a.name.localeCompare(b.name);
        });
        setCurrentPath(res.currentPath);
        setPathInput(res.currentPath);
        setEntries(sorted);
      } catch (err) {
        toast.error(`SFTP: ${String(err)}`);
      } finally {
        setLoading(false);
      }
    },
    [hostId]
  );

  useEffect(() => {
    void loadDir(terminalCwd || ".");
  }, [hostId, loadDir]);

  useEffect(() => {
    if (!followTerminal || !terminalCwd) return;
    if (terminalCwd !== currentPath) {
      void loadDir(terminalCwd);
    }
  }, [followTerminal, terminalCwd, currentPath, loadDir]);

  const handleOpenEditor = async (entry: SftpEntry) => {
    try {
      const content = await sftpReadText(hostId, entry.path);
      setEditingEntry(entry);
      setEditorText(content);
    } catch (err) {
      toast.error(String(err));
    }
  };

  const handleSaveEditor = async () => {
    if (!editingEntry) return;
    setSavingEdit(true);
    try {
      await sftpWriteText(hostId, editingEntry.path, editorText);
      toast.success(`Saved ${editingEntry.name}.`);
      setEditingEntry(null);
      await loadDir(currentPath);
    } catch (err) {
      toast.error(String(err));
    } finally {
      setSavingEdit(false);
    }
  };

  const handleDownload = async (entry: SftpEntry) => {
    try {
      const savedPath = await sftpDownloadFile(hostId, entry.path, entry.name);
      toast.success(`Downloaded to ${savedPath}`);
    } catch (err) {
      toast.error(String(err));
    }
  };

  const handleUploadFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    try {
      for (const file of Array.from(files)) {
        const buf = new Uint8Array(await file.arrayBuffer());
        await sftpUploadFile(
          hostId,
          joinRemotePath(currentPath, file.name),
          buf
        );
      }
      toast.success(`Uploaded ${files.length} file(s).`);
      await loadDir(currentPath);
    } catch (err) {
      toast.error(String(err));
    }
  };

  const handleMkdir = async () => {
    const name = newFolderName.trim();
    if (!name) return;
    try {
      await sftpMkdir(hostId, joinRemotePath(currentPath, name));
      setMkdirOpen(false);
      setNewFolderName("");
      await loadDir(currentPath);
    } catch (err) {
      toast.error(String(err));
    }
  };

  return (
    <div className="flex h-full w-72 shrink-0 flex-col border-l bg-card text-card-foreground">
      <div className="flex items-center justify-between gap-1 border-b px-2.5 py-1.5">
        <span className="text-xs font-medium">SFTP Browser</span>
        <div className="flex items-center gap-0.5">
          <Button
            size="icon-xs"
            variant={followTerminal ? "secondary" : "ghost"}
            onClick={() => setFollowTerminal((v) => !v)}
            title="Follow terminal cd path (OSC 7 / 633)"
            aria-label="Follow terminal path"
          >
            <Link2 className="size-3.5" />
          </Button>
          <Button
            size="icon-xs"
            variant="ghost"
            onClick={() => uploadInputRef.current?.click()}
            title="Upload files to current folder"
            aria-label="Upload files"
          >
            <Upload className="size-3.5" />
          </Button>
          <input
            ref={uploadInputRef}
            type="file"
            multiple
            className="hidden"
            onChange={(e) => {
              void handleUploadFiles(e.target.files);
              e.target.value = "";
            }}
          />
          <Button
            size="icon-xs"
            variant="ghost"
            onClick={() => setMkdirOpen(true)}
            title="New folder"
            aria-label="New folder"
          >
            <FolderPlus className="size-3.5" />
          </Button>
          <Button
            size="icon-xs"
            variant="ghost"
            onClick={() => void loadDir(currentPath)}
            disabled={loading}
            title="Refresh"
            aria-label="Refresh SFTP"
          >
            <RefreshCw className={`size-3.5 ${loading ? "animate-spin" : ""}`} />
          </Button>
          <Button
            size="icon-xs"
            variant="ghost"
            onClick={onClose}
            title="Close SFTP panel"
            aria-label="Close SFTP panel"
          >
            <X className="size-3.5" />
          </Button>
        </div>
      </div>

      <form
        className="flex items-center gap-1 border-b px-2 py-1.5"
        onSubmit={(e) => {
          e.preventDefault();
          void loadDir(pathInput.trim() || ".");
        }}
      >
        <Button
          type="button"
          size="icon-xs"
          variant="ghost"
          onClick={() => void loadDir(parentRemotePath(currentPath))}
          aria-label="Parent directory"
        >
          <ArrowUp className="size-3.5" />
        </Button>
        <Input
          value={pathInput}
          onChange={(e) => setPathInput(e.target.value)}
          className="h-6 flex-1 font-mono text-xs"
          aria-label="Remote path"
        />
      </form>

      <div className="flex-1 overflow-y-auto p-1">
        {entries.length === 0 ? (
          <div className="px-2 py-6 text-center text-xs text-muted-foreground">
            {loading ? "Loading..." : "Empty directory"}
          </div>
        ) : (
          entries.map((entry) => (
            <div
              key={entry.path}
              className="group flex items-center justify-between gap-1 rounded-sm px-1.5 py-1 text-xs hover:bg-accent"
            >
              <button
                type="button"
                className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
                onClick={() => {
                  if (entry.isDir) {
                    void loadDir(entry.path);
                  } else {
                    void handleOpenEditor(entry);
                  }
                }}
              >
                {entry.isDir ? (
                  <Folder className="size-3.5 shrink-0 text-amber-500" />
                ) : (
                  <FileText className="size-3.5 shrink-0 text-muted-foreground" />
                )}
                <span className="truncate">{entry.name}</span>
              </button>
              <div className="flex shrink-0 items-center gap-0.5">
                {!entry.isDir && (
                  <>
                    <span className="mr-1 text-[10px] text-muted-foreground group-hover:hidden">
                      {formatSize(entry.size)}
                    </span>
                    <Button
                      size="icon-xs"
                      variant="ghost"
                      className="hidden group-hover:inline-flex"
                      onClick={() => void handleOpenEditor(entry)}
                      aria-label={`Edit ${entry.name}`}
                    >
                      <Pencil className="size-3" />
                    </Button>
                    <Button
                      size="icon-xs"
                      variant="ghost"
                      className="hidden group-hover:inline-flex"
                      onClick={() => void handleDownload(entry)}
                      aria-label={`Download ${entry.name}`}
                    >
                      <Download className="size-3" />
                    </Button>
                  </>
                )}
              </div>
            </div>
          ))
        )}
      </div>

      <Dialog
        open={editingEntry !== null}
        onOpenChange={(isOpen) => !isOpen && setEditingEntry(null)}
      >
        <DialogContent className="sm:max-w-[640px]">
          <DialogHeader>
            <DialogTitle className="font-mono text-sm">
              {editingEntry?.path}
            </DialogTitle>
          </DialogHeader>
          <Textarea
            value={editorText}
            onChange={(e) => setEditorText(e.target.value)}
            className="min-h-[300px] font-mono text-xs"
          />
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setEditingEntry(null)}
              disabled={savingEdit}
            >
              Cancel
            </Button>
            <Button onClick={() => void handleSaveEditor()} disabled={savingEdit}>
              {savingEdit ? "Saving..." : "Save"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={mkdirOpen} onOpenChange={setMkdirOpen}>
        <DialogContent className="sm:max-w-[360px]">
          <DialogHeader>
            <DialogTitle>New Folder</DialogTitle>
          </DialogHeader>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleMkdir();
            }}
          >
            <Input
              value={newFolderName}
              onChange={(e) => setNewFolderName(e.target.value)}
              placeholder="folder-name"
              autoFocus
            />
            <DialogFooter className="mt-4">
              <Button
                type="button"
                variant="outline"
                onClick={() => setMkdirOpen(false)}
              >
                Cancel
              </Button>
              <Button type="submit">Create</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
