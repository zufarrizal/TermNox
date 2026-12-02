import { type CSSProperties, useEffect, useRef, useState } from "react";
import { Terminal, type ITheme } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { SearchAddon } from "@xterm/addon-search";
import { WebLinksAddon } from "@xterm/addon-web-links";
import "@xterm/xterm/css/xterm.css";
import { openUrl } from "@tauri-apps/plugin-opener";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  decodeBase64ToBytes,
  resizeLocalShell,
  resizeSsh,
  writeLocalShell,
  writeSsh,
} from "@/services/ssh";
import type { TerminalThemeId } from "@/types/ssh";

export function parseOscCwd(code: number, data: string): string | null {
  if (code === 7) {
    try {
      const url = new URL(data.trim());
      if (url.protocol !== "file:") return null;
      let decoded = decodeURIComponent(url.pathname);
      if (/^\/[A-Za-z]:/.test(decoded)) {
        decoded = decoded.slice(1);
      }
      return decoded || null;
    } catch {
      return null;
    }
  }
  if (code === 633 && data.startsWith("P;Cwd=")) {
    const raw = data.slice("P;Cwd=".length).trim();
    return raw || null;
  }
  return null;
}

export interface TerminalSearchHandle {
  findNext: (term: string) => void;
  findPrevious: (term: string) => void;
}

export const TERMINAL_THEMES: Record<TerminalThemeId, ITheme> = {
  default: {
    background: "#09090b",
    foreground: "#fafafa",
    cursor: "#fafafa",
    selectionBackground: "#27272a",
    black: "#18181b",
    red: "#ef4444",
    green: "#22c55e",
    yellow: "#eab308",
    blue: "#3b82f6",
    magenta: "#a855f7",
    cyan: "#06b6d4",
    white: "#f4f4f5",
    brightBlack: "#52525b",
    brightRed: "#f87171",
    brightGreen: "#4ade80",
    brightYellow: "#facc15",
    brightBlue: "#60a5fa",
    brightMagenta: "#c084fc",
    brightCyan: "#22d3ee",
    brightWhite: "#ffffff",
  },
  "tokyo-night": {
    background: "#1a1b26",
    foreground: "#c0caf5",
    cursor: "#7aa2f7",
    selectionBackground: "#33467c",
    black: "#15161e",
    red: "#f7768e",
    green: "#9ece6a",
    yellow: "#e0af68",
    blue: "#7aa2f7",
    magenta: "#bb9af7",
    cyan: "#7dcfff",
    white: "#a9b1d6",
    brightBlack: "#414868",
    brightRed: "#f7768e",
    brightGreen: "#9ece6a",
    brightYellow: "#e0af68",
    brightBlue: "#7aa2f7",
    brightMagenta: "#bb9af7",
    brightCyan: "#7dcfff",
    brightWhite: "#c0caf5",
  },
  dracula: {
    background: "#282a36",
    foreground: "#f8f8f2",
    cursor: "#ff79c6",
    selectionBackground: "#44475a",
    black: "#21222c",
    red: "#ff5555",
    green: "#50fa7b",
    yellow: "#f1fa8c",
    blue: "#bd93f9",
    magenta: "#ff79c6",
    cyan: "#8be9fd",
    white: "#f8f8f2",
    brightBlack: "#6272a4",
    brightRed: "#ff6e6e",
    brightGreen: "#69ff94",
    brightYellow: "#ffffa5",
    brightBlue: "#d6acff",
    brightMagenta: "#ff92df",
    brightCyan: "#a4ffff",
    brightWhite: "#ffffff",
  },
  nord: {
    background: "#2e3440",
    foreground: "#d8dee9",
    cursor: "#88c0d0",
    selectionBackground: "#434c5e",
    black: "#3b4252",
    red: "#bf616a",
    green: "#a3be8c",
    yellow: "#ebcb8b",
    blue: "#81a1c1",
    magenta: "#b48ead",
    cyan: "#88c0d0",
    white: "#e5e9f0",
    brightBlack: "#4c566a",
    brightRed: "#bf616a",
    brightGreen: "#a3be8c",
    brightYellow: "#ebcb8b",
    brightBlue: "#81a1c1",
    brightMagenta: "#b48ead",
    brightCyan: "#8fbcbb",
    brightWhite: "#eceff4",
  },
};

interface TerminalPaneProps {
  tabId: string;
  sessionId: string | null;
  sessionKind: "ssh" | "local";
  active: boolean;
  fontSize: number;
  terminalTheme: TerminalThemeId;
  broadcastMode: boolean;
  onBroadcastInput: (data: string) => void;
  registerWriter: (
    sessionId: string,
    writer: (dataB64: string) => void
  ) => () => void;
  registerSearch: (tabId: string, handle: TerminalSearchHandle) => () => void;
  registerLogReader: (tabId: string, reader: () => string) => () => void;
  onCwdChange?: (tabId: string, cwd: string) => void;
  wrapperStyle?: CSSProperties;
}

export function TerminalPane({
  tabId,
  sessionId,
  sessionKind,
  active,
  fontSize,
  terminalTheme,
  broadcastMode,
  onBroadcastInput,
  registerWriter,
  registerSearch,
  registerLogReader,
  onCwdChange,
  wrapperStyle,
}: TerminalPaneProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const termRef = useRef<Terminal | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const searchRef = useRef<SearchAddon | null>(null);
  const sessionIdRef = useRef<string | null>(sessionId);
  const kindRef = useRef<"ssh" | "local">(sessionKind);
  const broadcastRef = useRef<boolean>(broadcastMode);
  const onBroadcastRef = useRef(onBroadcastInput);
  const onCwdChangeRef = useRef(onCwdChange);
  const [pendingPaste, setPendingPaste] = useState<string | null>(null);
  const [pendingLink, setPendingLink] = useState<string | null>(null);
  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    hasSelection: boolean;
  } | null>(null);

  sessionIdRef.current = sessionId;
  kindRef.current = sessionKind;
  broadcastRef.current = broadcastMode;
  onBroadcastRef.current = onBroadcastInput;
  onCwdChangeRef.current = onCwdChange;

  const sendTextToSession = (text: string) => {
    if (!text) return;
    if (broadcastRef.current) {
      onBroadcastRef.current(text);
      return;
    }
    const sid = sessionIdRef.current;
    if (!sid) return;
    if (kindRef.current === "local") {
      void writeLocalShell(sid, text);
    } else {
      void writeSsh(sid, text);
    }
  };

  const handlePasteText = (text: string) => {
    if (!text) return;
    if (/[\r\n]/.test(text)) {
      setPendingPaste(text);
      return;
    }
    sendTextToSession(text);
  };

  const copySelection = async () => {
    const selection = termRef.current?.getSelection();
    if (!selection) return;
    try {
      await navigator.clipboard.writeText(selection);
      toast.success("Copied selection.");
    } catch (err) {
      toast.error(`Failed to copy: ${String(err)}`);
    }
  };

  const pasteFromClipboard = async () => {
    try {
      const text = await navigator.clipboard.readText();
      handlePasteText(text);
    } catch (err) {
      toast.error(`Clipboard paste failed: ${String(err)}`);
    }
  };

  useEffect(() => {
    if (!contextMenu) return;
    const close = () => setContextMenu(null);
    window.addEventListener("click", close);
    window.addEventListener("blur", close);
    return () => {
      window.removeEventListener("click", close);
      window.removeEventListener("blur", close);
    };
  }, [contextMenu]);

  useEffect(() => {
    const container = hostRef.current;
    if (!container) return;

    const openExternalUri = (uri: string) => {
      if ("__TAURI_INTERNALS__" in window) {
        void openUrl(uri).catch((err) =>
          toast.error(`Failed to open URL: ${String(err)}`)
        );
      } else {
        window.open(uri, "_blank", "noopener,noreferrer");
      }
    };

    const term = new Terminal({
      cursorBlink: true,
      fontFamily:
        "'Cascadia Mono', 'Cascadia Code', 'JetBrains Mono', Consolas, 'Courier New', monospace",
      fontSize,
      lineHeight: 1.25,
      theme: TERMINAL_THEMES[terminalTheme],
      linkHandler: {
        activate: (_event, uri) => {
          if (/^https?:\/\//i.test(uri)) {
            setPendingLink(uri);
          } else {
            openExternalUri(uri);
          }
        },
      },
    });
    const fitAddon = new FitAddon();
    const searchAddon = new SearchAddon();
    const webLinksAddon = new WebLinksAddon((_event, uri) => {
      setPendingLink(uri);
    });
    term.loadAddon(fitAddon);
    term.loadAddon(searchAddon);
    term.loadAddon(webLinksAddon);
    term.open(container);
    fitAddon.fit();
    term.attachCustomKeyEventHandler((e) => {
      const key = e.key.toLowerCase();
      if ((e.ctrlKey || e.metaKey) && key === "k") {
        return false;
      }
      if ((e.ctrlKey || e.metaKey) && key === "tab") {
        return false;
      }
      if (e.ctrlKey && e.shiftKey && (key === "f" || key === "d")) {
        return false;
      }
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && key === "c") {
        if (term.hasSelection()) {
          if (e.type === "keydown") {
            e.preventDefault();
            void copySelection();
          }
          return false;
        }
        return true;
      }
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && key === "v") {
        // Let the browser's native paste event fire so onContainerPaste handles plain text paste
        return false;
      }
      if (e.shiftKey && !e.ctrlKey && !e.altKey && e.key === "Insert") {
        return false;
      }
      if (e.ctrlKey && e.shiftKey && key === "c") {
        if (e.type === "keydown") {
          e.preventDefault();
          void copySelection();
        }
        return false;
      }
      if (e.ctrlKey && e.shiftKey && key === "v") {
        if (e.type === "keydown") {
          e.preventDefault();
          void pasteFromClipboard();
        }
        return false;
      }
      return true;
    });

    const onContainerPaste = (e: ClipboardEvent) => {
      const text = e.clipboardData?.getData("text/plain");
      if (text && /[\r\n]/.test(text)) {
        e.preventDefault();
        e.stopPropagation();
        setPendingPaste(text);
      }
    };
    container.addEventListener("paste", onContainerPaste, true);

    termRef.current = term;
    fitRef.current = fitAddon;
    searchRef.current = searchAddon;

    const disposable = term.onData((data) => {
      if (broadcastRef.current) {
        onBroadcastRef.current(data);
        return;
      }
      const sid = sessionIdRef.current;
      if (!sid) return;
      if (kindRef.current === "local") {
        void writeLocalShell(sid, data);
      } else {
        void writeSsh(sid, data);
      }
    });

    const osc7Disposable = term.parser.registerOscHandler(7, (data) => {
      const cwd = parseOscCwd(7, data);
      if (cwd) onCwdChangeRef.current?.(tabId, cwd);
      return false;
    });
    const osc633Disposable = term.parser.registerOscHandler(633, (data) => {
      const cwd = parseOscCwd(633, data);
      if (cwd) onCwdChangeRef.current?.(tabId, cwd);
      return false;
    });

    const observer = new ResizeObserver(() => {
      fitAddon.fit();
      const sid = sessionIdRef.current;
      if (!sid) return;
      if (kindRef.current === "local") {
        void resizeLocalShell(sid, term.cols, term.rows);
      } else {
        void resizeSsh(sid, term.cols, term.rows);
      }
    });
    observer.observe(container);

    return () => {
      container.removeEventListener("paste", onContainerPaste, true);
      observer.disconnect();
      osc7Disposable.dispose();
      osc633Disposable.dispose();
      disposable.dispose();
      term.dispose();
      termRef.current = null;
      fitRef.current = null;
      searchRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!termRef.current || !fitRef.current) return;
    termRef.current.options.fontSize = fontSize;
    termRef.current.options.theme = TERMINAL_THEMES[terminalTheme];
    fitRef.current.fit();
    if (sessionId) {
      if (sessionKind === "local") {
        void resizeLocalShell(
          sessionId,
          termRef.current.cols,
          termRef.current.rows
        );
      } else {
        void resizeSsh(sessionId, termRef.current.cols, termRef.current.rows);
      }
    }
  }, [fontSize, terminalTheme, sessionId, sessionKind]);

  useEffect(() => {
    return registerSearch(tabId, {
      findNext: (query: string) => {
        if (query) searchRef.current?.findNext(query);
      },
      findPrevious: (query: string) => {
        if (query) searchRef.current?.findPrevious(query);
      },
    });
  }, [tabId, registerSearch]);

  useEffect(() => {
    return registerLogReader(tabId, () => {
      const term = termRef.current;
      if (!term) return "";
      const lines: string[] = [];
      const buf = term.buffer.active;
      for (let i = 0; i < buf.length; i++) {
        const line = buf.getLine(i);
        if (line) lines.push(line.translateToString(true));
      }
      return lines.join("\n").trimEnd();
    });
  }, [tabId, registerLogReader]);

  useEffect(() => {
    if (!sessionId) return;
    return registerWriter(sessionId, (dataB64: string) => {
      termRef.current?.write(decodeBase64ToBytes(dataB64));
    });
  }, [sessionId, registerWriter]);

  useEffect(() => {
    if (active && fitRef.current && termRef.current) {
      fitRef.current.fit();
      termRef.current.focus();
      if (sessionId) {
        if (sessionKind === "local") {
          void resizeLocalShell(
            sessionId,
            termRef.current.cols,
            termRef.current.rows
          );
        } else {
          void resizeSsh(
            sessionId,
            termRef.current.cols,
            termRef.current.rows
          );
        }
      }
    }
  }, [active, sessionId, sessionKind]);

  const pendingLineCount = pendingPaste
    ? pendingPaste.split(/\r?\n/).length
    : 0;

  return (
    <>
      <div
        ref={hostRef}
        className="w-full h-full min-w-0 min-h-0"
        style={{
          ...wrapperStyle,
          display: active ? "block" : "none",
        }}
        onContextMenu={(e) => {
          e.preventDefault();
          setContextMenu({
            x: e.clientX,
            y: e.clientY,
            hasSelection: termRef.current?.hasSelection() ?? false,
          });
        }}
      />
      <Dialog
        open={pendingPaste !== null}
        onOpenChange={(isOpen) => !isOpen && setPendingPaste(null)}
      >
        <DialogContent className="sm:max-w-[520px]">
          <DialogHeader>
            <DialogTitle>
              Paste {pendingLineCount} lines into terminal?
            </DialogTitle>
          </DialogHeader>
          <pre className="max-h-56 overflow-auto rounded-md border bg-muted p-3 font-mono text-xs whitespace-pre-wrap break-all">
            {pendingPaste}
          </pre>
          <DialogFooter>
            <Button variant="outline" onClick={() => setPendingPaste(null)}>
              Cancel
            </Button>
            <Button
              onClick={() => {
                if (pendingPaste) {
                  sendTextToSession(pendingPaste);
                }
                setPendingPaste(null);
              }}
            >
              Paste
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog
        open={pendingLink !== null}
        onOpenChange={(isOpen) => !isOpen && setPendingLink(null)}
      >
        <DialogContent className="sm:max-w-[520px]">
          <DialogHeader>
            <DialogTitle>Open external link?</DialogTitle>
          </DialogHeader>
          <p className="text-xs text-muted-foreground">
            This will open the URL below in your default system browser:
          </p>
          <div className="max-h-40 overflow-auto rounded-md border bg-muted p-3 font-mono text-xs break-all">
            {pendingLink}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setPendingLink(null)}>
              Cancel
            </Button>
            <Button
              onClick={() => {
                const uri = pendingLink;
                setPendingLink(null);
                if (!uri) return;
                if ("__TAURI_INTERNALS__" in window) {
                  void openUrl(uri).catch((err) =>
                    toast.error(`Failed to open URL: ${String(err)}`)
                  );
                } else {
                  window.open(uri, "_blank", "noopener,noreferrer");
                }
              }}
            >
              Open Link
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {contextMenu && (
        <div
          className="fixed z-50 min-w-36 rounded-md border bg-popover p-1 text-popover-foreground shadow-md"
          style={{ left: contextMenu.x, top: contextMenu.y }}
          onClick={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            disabled={!contextMenu.hasSelection}
            className="flex w-full items-center justify-between rounded-sm px-2 py-1.5 text-left text-xs hover:bg-accent hover:text-accent-foreground disabled:pointer-events-none disabled:opacity-50"
            onClick={() => {
              setContextMenu(null);
              void copySelection();
              termRef.current?.focus();
            }}
          >
            <span>Copy</span>
            <span className="ml-4 text-[10px] text-muted-foreground">Ctrl+C</span>
          </button>
          <button
            type="button"
            className="flex w-full items-center justify-between rounded-sm px-2 py-1.5 text-left text-xs hover:bg-accent hover:text-accent-foreground"
            onClick={() => {
              setContextMenu(null);
              void pasteFromClipboard();
              termRef.current?.focus();
            }}
          >
            <span>Paste</span>
            <span className="ml-4 text-[10px] text-muted-foreground">Ctrl+V</span>
          </button>
        </div>
      )}
    </>
  );
}
