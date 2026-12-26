import { useCallback, useEffect, useRef, useState } from "react";
import {
  Activity,
  ChevronDown,
  ChevronUp,
  Columns2,
  Download,
  FolderOpen,
  Plus,
  Radio,
  RotateCw,
  Rows2,
  Search,
  Terminal as TerminalIcon,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import {
  fetchServerStats,
  listLocalShells,
  type LocalShellProfile,
  type ServerStats,
} from "@/services/ssh";
import type { SshSessionTab, TerminalThemeId } from "@/types/ssh";
import {
  TERMINAL_THEMES,
  TerminalPane,
  type TerminalSearchHandle,
  type TerminalSize,
} from "./TerminalPane";
import { TerminalSftpDrawer } from "./TerminalSftpDrawer";
import { formatExitMessage, resolveSecondaryTabId } from "./terminalUtils";

interface TerminalViewProps {
  tabs: SshSessionTab[];
  activeTabId: string | null;
  fontSize: number;
  terminalTheme: TerminalThemeId;
  isViewActive: boolean;
  onSelectTab: (tabId: string) => void;
  onCloseTab: (tabId: string) => void;
  onReconnectTab: (tabId: string) => void;
  onOpenLocalShell: (
    shellId?: string,
    shellLabel?: string,
    size?: TerminalSize
  ) => void;
  onUpdateTabTitle?: (tabId: string, title: string) => void;
  onBroadcastInput: (data: string) => void;
  registerWriter: (
    sessionId: string,
    writer: (dataB64: string) => void
  ) => () => void;
}

export function TerminalView({
  tabs,
  activeTabId,
  fontSize,
  terminalTheme,
  isViewActive,
  onSelectTab,
  onCloseTab,
  onReconnectTab,
  onOpenLocalShell,
  onUpdateTabTitle,
  onBroadcastInput,
  registerWriter,
}: TerminalViewProps) {
  const [splitLayout, setSplitLayout] = useState<
    "single" | "vertical" | "horizontal"
  >("single");
  const [splitRatio, setSplitRatio] = useState(50);
  const [secondaryTabId, setSecondaryTabId] = useState<string | null>(null);
  const [focusedPaneId, setFocusedPaneId] = useState<string | null>(null);
  const [sftpDrawerOpen, setSftpDrawerOpen] = useState(false);
  const [cwdByTab, setCwdByTab] = useState<Record<string, string>>({});
  const splitContainerRef = useRef<HTMLDivElement | null>(null);
  const [broadcastMode, setBroadcastMode] = useState(false);
  const [autoReconnect, setAutoReconnect] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [statsOpen, setStatsOpen] = useState(false);
  const [statsLoading, setStatsLoading] = useState(false);
  const [serverStats, setServerStats] = useState<ServerStats | null>(null);
  const [shells, setShells] = useState<LocalShellProfile[]>([]);
  const searchHandlesRef = useRef<Map<string, TerminalSearchHandle>>(new Map());
  const logReadersRef = useRef<Map<string, () => string>>(new Map());
  const sizeGettersRef = useRef<Map<string, () => TerminalSize | null>>(
    new Map()
  );
  const autoRetriedRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    if (!("__TAURI_INTERNALS__" in window)) {
      setShells([
        { id: "powershell", label: "Windows PowerShell", command: "powershell.exe" },
        { id: "cmd", label: "Command Prompt (CMD)", command: "cmd.exe" },
      ]);
      return;
    }
    void listLocalShells()
      .then(setShells)
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (!autoReconnect) return;
    const closedTab = tabs.find(
      (t) =>
        t.kind === "ssh" &&
        t.status === "closed" &&
        t.sessionId &&
        !autoRetriedRef.current.has(`${t.tabId}:${t.sessionId}`)
    );
    if (!closedTab || !closedTab.sessionId) return;
    autoRetriedRef.current.add(`${closedTab.tabId}:${closedTab.sessionId}`);
    const timer = window.setTimeout(() => {
      toast.info(`Reconnecting to ${closedTab.label}...`);
      onReconnectTab(closedTab.tabId);
    }, 1500);
    return () => window.clearTimeout(timer);
  }, [autoReconnect, tabs, onReconnectTab]);

  useEffect(() => {
    if (!isViewActive || tabs.length === 0) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const key = e.key.toLowerCase();
      if ((e.ctrlKey || e.metaKey) && key === "tab" && tabs.length > 1) {
        e.preventDefault();
        const idx = tabs.findIndex((t) => t.tabId === activeTabId);
        const cur = idx >= 0 ? idx : 0;
        const next = e.shiftKey
          ? (cur - 1 + tabs.length) % tabs.length
          : (cur + 1) % tabs.length;
        onSelectTab(tabs[next].tabId);
        return;
      }
      if (e.ctrlKey && e.shiftKey && key === "f") {
        e.preventDefault();
        setSearchOpen((v) => !v);
        return;
      }
      if (e.ctrlKey && e.shiftKey && key === "d" && tabs.length > 1) {
        e.preventDefault();
        setSplitLayout((v) =>
          v === "single" ? "vertical" : v === "vertical" ? "horizontal" : "single"
        );
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [isViewActive, tabs, activeTabId, onSelectTab]);

  const registerSearch = useCallback(
    (tabId: string, handle: TerminalSearchHandle) => {
      searchHandlesRef.current.set(tabId, handle);
      return () => {
        searchHandlesRef.current.delete(tabId);
      };
    },
    []
  );

  const registerLogReader = useCallback(
    (tabId: string, reader: () => string) => {
      logReadersRef.current.set(tabId, reader);
      return () => {
        logReadersRef.current.delete(tabId);
      };
    },
    []
  );

  const registerSizeGetter = useCallback(
    (tabId: string, getter: () => TerminalSize | null) => {
      sizeGettersRef.current.set(tabId, getter);
      return () => {
        sizeGettersRef.current.delete(tabId);
      };
    },
    []
  );

  const activeTab = tabs.find((t) => t.tabId === activeTabId) ?? tabs[0];
  const resolvedSecondaryId =
    splitLayout !== "single" && activeTab
      ? resolveSecondaryTabId(tabs, activeTab.tabId, secondaryTabId)
      : null;
  const secondaryTab = resolvedSecondaryId
    ? tabs.find((t) => t.tabId === resolvedSecondaryId) ?? null
    : null;
  const focusedTabId =
    focusedPaneId &&
    (focusedPaneId === activeTab?.tabId ||
      focusedPaneId === secondaryTab?.tabId)
      ? focusedPaneId
      : activeTab?.tabId ?? null;
  const openLocalWithSize = (shellId?: string, shellLabel?: string) => {
    const measured = activeTab
      ? sizeGettersRef.current.get(activeTab.tabId)?.() ?? undefined
      : undefined;
    onOpenLocalShell(shellId, shellLabel, measured);
  };

  useEffect(() => {
    if (splitLayout !== "single" && resolvedSecondaryId !== secondaryTabId) {
      setSecondaryTabId(resolvedSecondaryId);
    }
  }, [splitLayout, resolvedSecondaryId, secondaryTabId]);

  const activeHostId = activeTab?.kind === "ssh" ? activeTab.hostId : "";
  const activeConnected = activeTab?.status === "connected";

  const refreshStats = useCallback(async () => {
    if (!statsOpen || !activeHostId || !activeConnected) return;
    if (!("__TAURI_INTERNALS__" in window)) return;
    setStatsLoading(true);
    try {
      const data = await fetchServerStats(activeHostId);
      setServerStats(data);
    } catch {
      // keep previous stats on transient polling error
    } finally {
      setStatsLoading(false);
    }
  }, [statsOpen, activeHostId, activeConnected]);

  useEffect(() => {
    if (!statsOpen || !isViewActive || !activeHostId || !activeConnected) {
      return;
    }
    void refreshStats();
    const timer = window.setInterval(() => {
      void refreshStats();
    }, 10000);
    return () => window.clearInterval(timer);
  }, [statsOpen, isViewActive, activeHostId, activeConnected, refreshStats]);

  const handleCwdChange = useCallback((tabId: string, cwd: string) => {
    setCwdByTab((prev) => (prev[tabId] === cwd ? prev : { ...prev, [tabId]: cwd }));
  }, []);

  if (tabs.length === 0) {
    return (
      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <CardTitle>Terminal</CardTitle>
          <div className="flex items-center gap-1">
            <Button size="sm" onClick={() => openLocalWithSize()}>
              <Plus className="size-4" />
              Local Shell
            </Button>
            {shells.length > 1 && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    size="sm"
                    variant="outline"
                    aria-label="Choose shell profile"
                  >
                    <ChevronDown className="size-3.5" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuLabel>Shell Profiles</DropdownMenuLabel>
                  {shells.map((sh) => (
                    <DropdownMenuItem
                      key={sh.id}
                      onClick={() => openLocalWithSize(sh.id, sh.label)}
                    >
                      {sh.label}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </div>
        </CardHeader>
        <CardContent>
          <p className="text-sm text-muted-foreground">
            No active sessions. Connect to a host from Hosts or open a Local
            PowerShell tab.
          </p>
        </CardContent>
      </Card>
    );
  }

  const startSplitResize = (e: React.MouseEvent) => {
    e.preventDefault();
    const container = splitContainerRef.current;
    if (!container) return;
    const onMove = (moveEvent: MouseEvent) => {
      const rect = container.getBoundingClientRect();
      const raw =
        splitLayout === "vertical"
          ? ((moveEvent.clientX - rect.left) / rect.width) * 100
          : ((moveEvent.clientY - rect.top) / rect.height) * 100;
      const clamped = Math.min(80, Math.max(20, raw));
      setSplitRatio(clamped);
    };
    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  const isVisible = (tabId: string) =>
    tabId === activeTab.tabId || tabId === secondaryTab?.tabId;

  const handleSaveLog = () => {
    const reader = logReadersRef.current.get(activeTab.tabId);
    const content = reader?.() ?? "";
    if (!content) {
      toast.warning("Terminal buffer is empty.");
      return;
    }
    const blob = new Blob([content], { type: "text/plain" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${activeTab.label.replace(/[^a-zA-Z0-9_-]/g, "_")}-${new Date().toISOString().slice(0, 19).replace(/:/g, "-")}.log`;
    a.click();
    URL.revokeObjectURL(url);
    toast.success("Session log downloaded.");
  };

  return (
    <Card className="flex flex-col h-[calc(100vh-8rem)] p-0 overflow-hidden">
      <div className="flex items-center justify-between border-b bg-muted/40 shrink-0">
        <div className="flex items-center overflow-x-auto" role="tablist">
          {tabs.map((tab) => {
            const isActive = tab.tabId === activeTab.tabId;
            return (
              <div
                key={tab.tabId}
                className={`flex items-center gap-2 px-3 py-2 border-r text-sm cursor-pointer whitespace-nowrap ${
                  isActive
                    ? "bg-background text-foreground font-medium"
                    : "text-muted-foreground hover:bg-muted"
                }`}
                title={tab.title || tab.endpoint}
                onClick={() => {
                  onSelectTab(tab.tabId);
                  setFocusedPaneId(tab.tabId);
                }}
                role="tab"
                aria-selected={isActive}
              >
                <Badge
                  variant={
                    tab.status === "connected"
                      ? "default"
                      : tab.status === "error"
                        ? "destructive"
                        : "secondary"
                  }
                >
                  {tab.status === "closed" && typeof tab.exitCode === "number"
                    ? `exit ${tab.exitCode}`
                    : tab.status}
                </Badge>
                <span className="max-w-44 truncate">
                  {tab.label}
                </span>
                <Button
                  size="icon-xs"
                  variant="ghost"
                  onClick={(e) => {
                    e.stopPropagation();
                    onCloseTab(tab.tabId);
                  }}
                  aria-label={`Close ${tab.label}`}
                >
                  <X className="size-3" />
                </Button>
              </div>
            );
          })}
          <Button
            size="icon-xs"
            variant="ghost"
            className="mx-1"
            onClick={() => openLocalWithSize()}
            aria-label="New local shell tab"
          >
            <TerminalIcon className="size-3.5" />
          </Button>
          {shells.length > 1 && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  size="icon-xs"
                  variant="ghost"
                  aria-label="Select local shell profile"
                >
                  <ChevronDown className="size-3" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start">
                <DropdownMenuLabel>Open Local Shell</DropdownMenuLabel>
                {shells.map((sh) => (
                  <DropdownMenuItem
                    key={sh.id}
                    onClick={() => openLocalWithSize(sh.id, sh.label)}
                  >
                    {sh.label}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
        <div className="flex items-center gap-1 px-2">
          {activeTab.kind === "ssh" && (
            <Button
              size="xs"
              variant={statsOpen ? "secondary" : "ghost"}
              onClick={() => setStatsOpen((v) => !v)}
              aria-label="Toggle live server stats"
              title="Show live server CPU, RAM, Disk, and Uptime"
            >
              <Activity className="size-3.5" />
              Stats
            </Button>
          )}
          <Button
            size="xs"
            variant={autoReconnect ? "secondary" : "ghost"}
            onClick={() => setAutoReconnect((v) => !v)}
            aria-label="Toggle auto-reconnect"
            title="Auto-reconnect dropped SSH tabs"
          >
            <RotateCw className="size-3.5" />
            Auto-Reconnect
          </Button>
          {tabs.length > 1 && (
            <Button
              size="xs"
              variant={broadcastMode ? "destructive" : "ghost"}
              onClick={() => setBroadcastMode((v) => !v)}
              aria-label="Toggle broadcast input"
            >
              <Radio className="size-3.5" />
              Broadcast
            </Button>
          )}
          <Button
            size="icon-xs"
            variant="ghost"
            onClick={handleSaveLog}
            aria-label="Save session log"
          >
            <Download className="size-3.5" />
          </Button>
          {activeTab.kind === "ssh" && activeTab.status === "connected" && (
            <Button
              size="xs"
              variant={sftpDrawerOpen ? "secondary" : "ghost"}
              onClick={() => setSftpDrawerOpen((v) => !v)}
              aria-label="Toggle SFTP side panel"
              title="Toggle SFTP side panel"
            >
              <FolderOpen className="size-3.5" />
              SFTP
            </Button>
          )}
          <Button
            size="icon-xs"
            variant={searchOpen ? "secondary" : "ghost"}
            onClick={() => setSearchOpen((v) => !v)}
            aria-label="Search terminal"
          >
            <Search className="size-3.5" />
          </Button>
          {tabs.length > 1 && (
            <>
              <Button
                size="icon-xs"
                variant={splitLayout === "vertical" ? "secondary" : "ghost"}
                onClick={() =>
                  setSplitLayout((v) =>
                    v === "vertical" ? "single" : "vertical"
                  )
                }
                aria-label="Split vertical"
                title="Split side by side"
              >
                <Columns2 className="size-3.5" />
              </Button>
              <Button
                size="icon-xs"
                variant={splitLayout === "horizontal" ? "secondary" : "ghost"}
                onClick={() =>
                  setSplitLayout((v) =>
                    v === "horizontal" ? "single" : "horizontal"
                  )
                }
                aria-label="Split horizontal"
                title="Split top and bottom"
              >
                <Rows2 className="size-3.5" />
              </Button>
            </>
          )}
        </div>
      </div>

      {statsOpen && activeTab.kind === "ssh" && (
        <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 bg-muted/50 border-b text-xs">
          <div className="flex flex-wrap items-center gap-3 font-mono">
            <span>
              <strong>Load:</strong> {serverStats?.loadAvg ?? "-"}
            </span>
            <span>
              <strong>Mem:</strong> {serverStats?.memSummary ?? "-"}
            </span>
            <span>
              <strong>Disk:</strong> {serverStats?.diskSummary ?? "-"}
            </span>
            <span>
              <strong>Up:</strong> {serverStats?.uptime ?? "-"}
            </span>
          </div>
          <Button
            size="xs"
            variant="ghost"
            disabled={statsLoading || !activeConnected}
            onClick={() => void refreshStats()}
          >
            <RotateCw
              className={`size-3 ${statsLoading ? "animate-spin" : ""}`}
            />
            Refresh
          </Button>
        </div>
      )}

      {searchOpen && (
        <div className="flex items-center gap-2 px-3 py-1.5 bg-muted border-b">
          <Input
            className="h-7 max-w-xs text-xs"
            placeholder="Find in terminal..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                searchHandlesRef.current
                  .get(activeTab.tabId)
                  ?.findNext(searchQuery);
              }
            }}
          />
          <Button
            size="icon-xs"
            variant="outline"
            onClick={() =>
              searchHandlesRef.current
                .get(activeTab.tabId)
                ?.findPrevious(searchQuery)
            }
            aria-label="Previous match"
          >
            <ChevronUp className="size-3.5" />
          </Button>
          <Button
            size="icon-xs"
            variant="outline"
            onClick={() =>
              searchHandlesRef.current
                .get(activeTab.tabId)
                ?.findNext(searchQuery)
            }
            aria-label="Next match"
          >
            <ChevronDown className="size-3.5" />
          </Button>
          <Button
            size="icon-xs"
            variant="ghost"
            onClick={() => setSearchOpen(false)}
            aria-label="Close search"
          >
            <X className="size-3.5" />
          </Button>
        </div>
      )}

      {activeTab.status !== "connected" && (
        <div className="flex items-center justify-between gap-3 px-3 py-2 bg-muted border-b text-xs text-muted-foreground">
          <span>
            {activeTab.status === "connecting"
              ? `Connecting to ${activeTab.endpoint}...`
              : formatExitMessage(
                  activeTab.kind,
                  activeTab.exitCode,
                  activeTab.errorMessage
                )}
          </span>
          {(activeTab.status === "closed" || activeTab.status === "error") && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => onReconnectTab(activeTab.tabId)}
            >
              <RotateCw className="size-3.5" />
              {activeTab.kind === "local" ? "Restart" : "Reconnect"}
            </Button>
          )}
        </div>
      )}

      <div className="flex flex-1 min-h-0">
        <div
          ref={splitContainerRef}
          className={`flex-1 min-h-0 min-w-0 p-2 flex ${
            secondaryTab
              ? splitLayout === "horizontal"
                ? "flex-col"
                : "flex-row"
              : ""
          }`}
          style={{ backgroundColor: TERMINAL_THEMES[terminalTheme].background }}
        >
          {tabs.map((tab) => {
            const isPrimary = tab.tabId === activeTab.tabId;
            const isSecondary = tab.tabId === secondaryTab?.tabId;
            const paneStyle = secondaryTab
              ? isPrimary
                ? {
                    order: 1,
                    flexBasis: `${splitRatio}%`,
                    flexGrow: 0,
                    flexShrink: 0,
                  }
                : isSecondary
                  ? { order: 3, flex: 1 }
                  : undefined
              : isPrimary
                ? { flex: 1 }
                : undefined;

            return (
              <TerminalPane
                key={tab.tabId}
                tabId={tab.tabId}
                sessionId={tab.sessionId}
                sessionKind={tab.kind}
                active={isViewActive && isVisible(tab.tabId)}
                focused={tab.tabId === focusedTabId}
                showFocusRing={Boolean(secondaryTab)}
                fontSize={fontSize}
                terminalTheme={terminalTheme}
                broadcastMode={broadcastMode}
                onBroadcastInput={onBroadcastInput}
                registerWriter={registerWriter}
                registerSearch={registerSearch}
                registerLogReader={registerLogReader}
                registerSizeGetter={registerSizeGetter}
                onCwdChange={handleCwdChange}
                onTitleChange={onUpdateTabTitle}
                onActivatePane={setFocusedPaneId}
                wrapperStyle={paneStyle}
              />
            );
          })}
          {secondaryTab && (
            <div
              role="separator"
              aria-orientation={
                splitLayout === "horizontal" ? "horizontal" : "vertical"
              }
              onMouseDown={startSplitResize}
              style={{ order: 2 }}
              className={`shrink-0 bg-border/60 hover:bg-primary/60 transition-colors ${
                splitLayout === "horizontal"
                  ? "my-1 h-1.5 w-full cursor-row-resize"
                  : "mx-1 w-1.5 h-full cursor-col-resize"
              }`}
            />
          )}
        </div>
        {sftpDrawerOpen &&
          activeTab.kind === "ssh" &&
          activeTab.status === "connected" && (
            <TerminalSftpDrawer
              hostId={activeTab.hostId}
              terminalCwd={cwdByTab[activeTab.tabId]}
              onClose={() => setSftpDrawerOpen(false)}
            />
          )}
      </div>
    </Card>
  );
}
