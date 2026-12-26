import { type CSSProperties, useCallback, useEffect, useRef, useState } from "react";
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
import type { TerminalSessionKind, TerminalThemeId } from "@/types/ssh";
import { clampContextMenuPosition, parseOscCwd } from "./terminalUtils";

export interface TerminalSearchHandle {
  findNext: (term: string) => void;
  findPrevious: (term: string) => void;
}

export interface TerminalSize {
  cols: number;
  rows: number;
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

const CONTEXT_MENU_WIDTH = 176;
const CONTEXT_MENU_HEIGHT = 188;

interface TerminalPaneProps {
  tabId: string;
  sessionId: string | null;
  sessionKind: TerminalSessionKind;
  active: boolean;
  focused?: boolean;
  showFocusRing?: boolean;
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
  registerSizeGetter?: (tabId: string, getter: () => TerminalSize | null) => () => void;
  onCwdChange?: (tabId: string, cwd: string) => void;
  onTitleChange?: (tabId: string, title: string) => void;
  onActivatePane?: (tabId: string) => void;
  wrapperStyle?: CSSProperties;
}

export function TerminalPane({
  tabId,
  sessionId,
  sessionKind,
  active,
  focused = false,
  showFocusRing = false,
  fontSize,
  terminalTheme,
  broadcastMode,
  onBroadcastInput,
  registerWriter,
  registerSearch,
  registerLogReader,
  registerSizeGetter,
  onCwdChange,
  onTitleChange,
  onActivatePane,
  wrapperStyle,
}: TerminalPaneProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const termRef = useRef<Terminal | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const searchRef = useRef<SearchAddon | null>(null);
  const rafRef = useRef<number | null>(null);
  const sessionIdRef = useRef<string | null>(sessionId);
  const kindRef = useRef<TerminalSessionKind>(sessionKind);
  const activeRef = useRef<boolean>(active);
  const broadcastRef = useRef<boolean>(broadcastMode);
  const onBroadcastRef = useRef(onBroadcastInput);
  const onCwdChangeRef = useRef(onCwdChange);
  const onTitleChangeRef = useRef(onTitleChange);
  const lastSentSizeRef = useRef<{
    sessionId: string;
    cols: number;
    rows: number;
  } | null>(null);

  const [pendingPaste, setPendingPaste] = useState<string | null>(null);
  const [pendingLink, setPendingLink] = useState<string | null>(null);
  const [contextMenu, setContextMenu] = useState<{
    left: number;
    top: number;
    hasSelection: boolean;
  } | null>(null);

  sessionIdRef.current = sessionId;
  kindRef.current = sessionKind;
  activeRef.current = active;
  broadcastRef.current = broadcastMode;
  onBroadcastRef.current = onBroadcastInput;
  onCwdChangeRef.current = onCwdChange;
  onTitleChangeRef.current = onTitleChange;

  const syncPtySize = useCallback((force = false) => {
    const container = hostRef.current;
    const term = termRef.current;
    const fitAddon = fitRef.current;
    if (!container || !term || !fitAddon || !activeRef.current) return;
    if (container.clientWidth === 0 || container.clientHeight === 0) return;

    fitAddon.fit();
    const sid = sessionIdRef.current;
    if (!sid) return;

    const cols = Math.max(2, term.cols);
    const rows = Math.max(2, term.rows);
    const prev = lastSentSizeRef.current;
    if (!force && prev && prev.sessionId === sid && prev.cols === cols && prev.rows === rows) {
      return;
    }

    lastSentSizeRef.current = { sessionId: sid, cols, rows };
    if (kindRef.current === "local") {
      void resizeLocalShell(sid, cols, rows);
    } else {
      void resizeSsh(sid, cols, rows);
    }
  }, []);

  const scheduleFit = useCallback(
    (force = false) => {
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
      }
      rafRef.current = window.requestAnimationFrame(() => {
        rafRef.current = null;
        syncPtySize(force);
      });
    },
    [syncPtySize]
  );

  const pasteIntoTerminal = useCallback((text: string) => {
    if (!text) return;
    const term = termRef.current;
    if (!term) return;
    // xterm's paste() respects bracketed paste mode (\x1b[200~...\x1b[201~)
    // and emits through term.onData so both normal and broadcast modes work identically.
    term.paste(text);
  }, []);

  const handlePasteText = useCallback(
    (text: string) => {
      if (!text) return;
      if (/[\r\n]/.test(text)) {
        setPendingPaste(text);
        return;
      }
      pasteIntoTerminal(text);
    },
    [pasteIntoTerminal]
  );

  const copySelection = useCallback(async () => {
    const selection = termRef.current?.getSelection();
    if (!selection) return;
    try {
      await navigator.clipboard.writeText(selection);
      toast.success("Copied selection.");
    } catch (err) {
      toast.error(`Failed to copy: ${String(err)}`);
    }
  }, []);

  const pasteFromClipboard = useCallback(async () => {
    try {
      const text = await navigator.clipboard.readText();
      handlePasteText(text);
    } catch (err) {
      toast.error(`Clipboard paste failed: ${String(err)}`);
    }
  }, [handlePasteText]);

  useEffect(() => {
    if (!contextMenu) return;
    const close = () => setContextMenu(null);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    window.addEventListener("click", close);
    window.addEventListener("blur", close);
    window.addEventListener("resize", close);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("click", close);
      window.removeEventListener("blur", close);
      window.removeEventListener("resize", close);
      window.removeEventListener("keydown", onKeyDown);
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
      scrollback: 10000,
      convertEol: false,
      macOptionIsMeta: true,
      rightClickSelectsWord: false,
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
        // Let native paste event fire so onContainerPaste routes through term.paste() + multi-line guard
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
      if (!text) return;
      e.preventDefault();
      e.stopPropagation();
      handlePasteText(text);
    };
    container.addEventListener("paste", onContainerPaste, true);

    termRef.current = term;
    fitRef.current = fitAddon;
    searchRef.current = searchAddon;

    const dataDisposable = term.onData((data) => {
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

    const titleDisposable = term.onTitleChange((title) => {
      const trimmed = title.trim();
      if (trimmed) {
        onTitleChangeRef.current?.(tabId, trimmed);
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
      if (!activeRef.current) return;
      scheduleFit(false);
    });
    observer.observe(container);

    let disposed = false;
    if (typeof document !== "undefined" && document.fonts?.ready) {
      void document.fonts.ready.then(() => {
        if (!disposed) scheduleFit(false);
      });
    }

    scheduleFit(false);

    return () => {
      disposed = true;
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      container.removeEventListener("paste", onContainerPaste, true);
      observer.disconnect();
      titleDisposable.dispose();
      osc7Disposable.dispose();
      osc633Disposable.dispose();
      dataDisposable.dispose();
      term.dispose();
      termRef.current = null;
      fitRef.current = null;
      searchRef.current = null;
      lastSentSizeRef.current = null;
    };
  }, [copySelection, handlePasteText, pasteFromClipboard, scheduleFit, tabId]);

  useEffect(() => {
    lastSentSizeRef.current = null;
    if (sessionId && active) {
      scheduleFit(true);
    }
  }, [sessionId, sessionKind, active, scheduleFit]);

  useEffect(() => {
    if (!termRef.current) return;
    termRef.current.options.fontSize = fontSize;
    termRef.current.options.theme = TERMINAL_THEMES[terminalTheme];
    if (active) {
      scheduleFit(false);
    }
  }, [fontSize, terminalTheme, active, scheduleFit]);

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
    if (!registerSizeGetter) return;
    return registerSizeGetter(tabId, () => {
      const term = termRef.current;
      if (!term || term.cols < 2 || term.rows < 2) return null;
      return { cols: term.cols, rows: term.rows };
    });
  }, [tabId, registerSizeGetter]);

  useEffect(() => {
    if (!sessionId) return;
    return registerWriter(sessionId, (dataB64: string) => {
      termRef.current?.write(decodeBase64ToBytes(dataB64));
    });
  }, [sessionId, registerWriter]);

  useEffect(() => {
    if (active && focused) {
      scheduleFit(false);
      termRef.current?.focus();
    }
  }, [active, focused, scheduleFit]);

  const pendingLineCount = pendingPaste
    ? pendingPaste.split(/\r?\n/).length
    : 0;

  return (
    <>
      <div
        ref={hostRef}
        className={`w-full h-full min-w-0 min-h-0 rounded-sm ${
          showFocusRing && focused ? "ring-1 ring-primary/60" : ""
        }`}
        style={{
          ...wrapperStyle,
          display: active ? "block" : "none",
        }}
        onMouseDown={() => onActivatePane?.(tabId)}
        onContextMenu={(e) => {
          e.preventDefault();
          onActivatePane?.(tabId);
          const pos = clampContextMenuPosition(
            e.clientX,
            e.clientY,
            CONTEXT_MENU_WIDTH,
            CONTEXT_MENU_HEIGHT,
            window.innerWidth,
            window.innerHeight
          );
          setContextMenu({
            ...pos,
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
                  pasteIntoTerminal(pendingPaste);
                }
                setPendingPaste(null);
                termRef.current?.focus();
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
          role="menu"
          className="fixed z-50 w-44 rounded-lg bg-popover p-1 text-popover-foreground shadow-md ring-1 ring-foreground/10"
          style={{ left: contextMenu.left, top: contextMenu.top }}
          onClick={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            role="menuitem"
            disabled={!contextMenu.hasSelection}
            className="flex w-full items-center justify-between rounded-md px-2 py-1.5 text-left text-xs hover:bg-accent hover:text-accent-foreground disabled:pointer-events-none disabled:opacity-50"
            onClick={() => {
              setContextMenu(null);
              void copySelection();
              termRef.current?.focus();
            }}
          >
            <span>Copy</span>
            <span className="text-[10px] text-muted-foreground">Ctrl+C</span>
          </button>
          <button
            type="button"
            role="menuitem"
            className="flex w-full items-center justify-between rounded-md px-2 py-1.5 text-left text-xs hover:bg-accent hover:text-accent-foreground"
            onClick={() => {
              setContextMenu(null);
              void pasteFromClipboard();
              termRef.current?.focus();
            }}
          >
            <span>Paste</span>
            <span className="text-[10px] text-muted-foreground">Ctrl+V</span>
          </button>
          <div className="-mx-1 my-1 h-px bg-border" />
          <button
            type="button"
            role="menuitem"
            className="flex w-full items-center justify-between rounded-md px-2 py-1.5 text-left text-xs hover:bg-accent hover:text-accent-foreground"
            onClick={() => {
              setContextMenu(null);
              termRef.current?.selectAll();
              termRef.current?.focus();
            }}
          >
            <span>Select All</span>
          </button>
          <button
            type="button"
            role="menuitem"
            className="flex w-full items-center justify-between rounded-md px-2 py-1.5 text-left text-xs hover:bg-accent hover:text-accent-foreground"
            onClick={() => {
              setContextMenu(null);
              termRef.current?.clear();
              termRef.current?.focus();
            }}
          >
            <span>Clear Scrollback</span>
          </button>
          <button
            type="button"
            role="menuitem"
            className="flex w-full items-center justify-between rounded-md px-2 py-1.5 text-left text-xs hover:bg-accent hover:text-accent-foreground"
            onClick={() => {
              setContextMenu(null);
              termRef.current?.reset();
              termRef.current?.focus();
            }}
          >
            <span>Reset Terminal</span>
          </button>
        </div>
      )}
    </>
  );
}
