import { useCallback, useEffect, useRef, useState } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { relaunch } from "@tauri-apps/plugin-process";
import { check, type Update } from "@tauri-apps/plugin-updater";
import {
  Code2,
  FolderOpen,
  Lock,
  Moon,
  Network,
  Plus,
  Search,
  Server,
  Settings,
  Sun,
  Terminal,
} from "lucide-react";
import { ThemeProvider, useTheme } from "next-themes";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Separator } from "@/components/ui/separator";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarTrigger,
} from "@/components/ui/sidebar";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { CommandPalette } from "@/features/command/CommandPalette";
import { DeleteHostModal } from "@/features/hosts/DeleteHostModal";
import { HostModal } from "@/features/hosts/HostModal";
import { HostsView } from "@/features/hosts/HostsView";
import { SftpView } from "@/features/sftp/SftpView";
import { SettingsView } from "@/features/settings/SettingsView";
import { DeleteSnippetModal } from "@/features/snippets/DeleteSnippetModal";
import { SnippetModal } from "@/features/snippets/SnippetModal";
import { SnippetsView } from "@/features/snippets/SnippetsView";
import {
  extractSnippetVars,
  SnippetVarsModal,
  type SnippetVarSpec,
} from "@/features/snippets/SnippetVarsModal";
import { HostKeyModal } from "@/features/terminal/HostKeyModal";
import type { TerminalSize } from "@/features/terminal/TerminalPane";
import { TerminalView } from "@/features/terminal/TerminalView";
import {
  createOutputBuffer,
  formatCommandInput,
  formatExitMessage,
} from "@/features/terminal/terminalUtils";
import { TunnelsView } from "@/features/tunnels/TunnelsView";
import { VaultLockModal } from "@/features/vault/VaultLockModal";
import {
  deleteSnippet,
  listSnippets,
  saveSnippet,
} from "@/services/snippets";
import {
  closeLocalShell,
  closeSsh,
  connectLocalShell,
  connectSsh,
  onHostKeyPrompt,
  onTerminalData,
  onTerminalStatus,
  respondHostKeyPrompt,
  writeLocalShell,
  writeSsh,
} from "@/services/ssh";
import {
  deleteHost,
  getVaultStatus,
  importSshConfig,
  listHosts,
  lockVault,
  saveHost,
} from "@/services/vault";
import type { HostInput, HostRecord } from "@/types/host";
import type { SnippetInput, SnippetRecord } from "@/types/snippet";
import type {
  HostKeyPromptPayload,
  SshSessionTab,
  TerminalThemeId,
} from "@/types/ssh";

type NavView =
  | "hosts"
  | "terminal"
  | "sftp"
  | "tunnels"
  | "snippets"
  | "settings";

const NAV_ITEMS: { id: NavView; label: string; icon: typeof Server }[] = [
  { id: "hosts", label: "Hosts", icon: Server },
  { id: "terminal", label: "Terminal", icon: Terminal },
  { id: "sftp", label: "SFTP", icon: FolderOpen },
  { id: "tunnels", label: "Tunnels", icon: Network },
  { id: "snippets", label: "Snippets", icon: Code2 },
  { id: "settings", label: "Settings", icon: Settings },
];

const VIEW_TITLES: Record<NavView, string> = {
  hosts: "Hosts",
  terminal: "Terminal",
  sftp: "SFTP Browser",
  tunnels: "SSH Tunnels",
  snippets: "Snippets",
  settings: "Settings",
};

function ThemeToggle() {
  const { resolvedTheme, setTheme } = useTheme();
  const isDark = resolvedTheme !== "light";

  return (
    <Button
      variant="outline"
      size="icon-sm"
      onClick={() => setTheme(isDark ? "light" : "dark")}
      aria-label="Toggle theme"
    >
      {isDark ? <Sun className="size-4" /> : <Moon className="size-4" />}
    </Button>
  );
}

function TermNoxShell() {
  const [activeView, setActiveView] = useState<NavView>("hosts");
  const [vaultReady, setVaultReady] = useState(false);
  const [vaultInitialized, setVaultInitialized] = useState(false);
  const [vaultUnlocked, setVaultUnlocked] = useState(false);
  const [hosts, setHosts] = useState<HostRecord[]>([]);
  const [loadingHosts, setLoadingHosts] = useState(false);
  const [hostModalOpen, setHostModalOpen] = useState(false);
  const [editingHost, setEditingHost] = useState<HostRecord | null>(null);
  const [deletingHost, setDeletingHost] = useState<HostRecord | null>(null);

  const [snippets, setSnippets] = useState<SnippetRecord[]>([]);
  const [loadingSnippets, setLoadingSnippets] = useState(false);
  const [snippetModalOpen, setSnippetModalOpen] = useState(false);
  const [editingSnippet, setEditingSnippet] = useState<SnippetRecord | null>(
    null
  );
  const [deletingSnippet, setDeletingSnippet] = useState<SnippetRecord | null>(
    null
  );
  const [varSnippet, setVarSnippet] = useState<SnippetRecord | null>(null);
  const [varList, setVarList] = useState<SnippetVarSpec[]>([]);
  const [availableUpdate, setAvailableUpdate] = useState<Update | null>(null);
  const [installingUpdate, setInstallingUpdate] = useState(false);

  const [tabs, setTabs] = useState<SshSessionTab[]>([]);
  const [activeTabId, setActiveTabId] = useState<string | null>(null);
  const [restoreSession, setRestoreSession] = useState<boolean>(() => {
    return window.localStorage.getItem("termnox.restoreSession") !== "false";
  });
  const workspaceRestoredRef = useRef(false);
  const [terminalFontSize, setTerminalFontSize] = useState<number>(() => {
    const saved = window.localStorage.getItem("termnox.fontSize");
    const parsed = saved ? Number.parseInt(saved, 10) : 14;
    return Number.isFinite(parsed) && parsed >= 10 && parsed <= 24 ? parsed : 14;
  });
  const [terminalTheme, setTerminalTheme] = useState<TerminalThemeId>(() => {
    const saved = window.localStorage.getItem("termnox.theme");
    if (
      saved === "tokyo-night" ||
      saved === "dracula" ||
      saved === "nord" ||
      saved === "default"
    ) {
      return saved;
    }
    return "default";
  });
  const [autoLockMinutes, setAutoLockMinutes] = useState<number>(() => {
    const saved = window.localStorage.getItem("termnox.autoLockMinutes");
    const parsed = saved ? Number.parseInt(saved, 10) : 10;
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : 10;
  });
  const [commandOpen, setCommandOpen] = useState(false);
  const [hostKeyPrompt, setHostKeyPrompt] =
    useState<HostKeyPromptPayload | null>(null);
  const outputBufferRef = useRef(createOutputBuffer());

  const registerWriter = useCallback(
    (sessionId: string, writer: (dataB64: string) => void) => {
      return outputBufferRef.current.register(sessionId, writer);
    },
    []
  );

  const refreshHosts = useCallback(async () => {
    setLoadingHosts(true);
    try {
      setHosts(await listHosts());
    } catch (err) {
      toast.error(String(err));
    } finally {
      setLoadingHosts(false);
    }
  }, []);

  const refreshSnippets = useCallback(async () => {
    setLoadingSnippets(true);
    try {
      setSnippets(await listSnippets());
    } catch (err) {
      toast.error(String(err));
    } finally {
      setLoadingSnippets(false);
    }
  }, []);

  const checkVaultAndLoad = useCallback(async () => {
    if (!("__TAURI_INTERNALS__" in window)) {
      setVaultUnlocked(true);
      setVaultReady(true);
      return;
    }
    try {
      const status = await getVaultStatus();
      setVaultInitialized(status.initialized);
      setVaultUnlocked(status.unlocked);
      setVaultReady(true);
      if (status.unlocked) {
        await Promise.all([refreshHosts(), refreshSnippets()]);
      }
    } catch {
      setVaultReady(true);
    }
  }, [refreshHosts, refreshSnippets]);

  useEffect(() => {
    void checkVaultAndLoad();
  }, [checkVaultAndLoad]);

  const handleLockVault = useCallback(async () => {
    outputBufferRef.current.clearAll();
    setTabs((prev) => {
      for (const tab of prev) {
        if (tab.sessionId) {
          if (tab.kind === "local") {
            void closeLocalShell(tab.sessionId);
          } else {
            void closeSsh(tab.sessionId);
          }
        }
      }
      return [];
    });
    setActiveTabId(null);
    try {
      await lockVault();
    } catch {
      // Ignore outside Tauri runtime
    }
    setVaultUnlocked(false);
    workspaceRestoredRef.current = false;
    setHosts([]);
    setSnippets([]);
    toast.info("Vault locked.");
  }, []);

  useEffect(() => {
    if (!vaultUnlocked) return;
    const savedTabs = tabs.map((t) => ({
      kind: t.kind,
      hostId: t.hostId,
      shellId: t.shellId,
      label: t.label,
      endpoint: t.endpoint,
    }));
    const activeIndex = Math.max(
      0,
      tabs.findIndex((t) => t.tabId === activeTabId)
    );
    window.localStorage.setItem(
      "termnox.workspace.v1",
      JSON.stringify({ tabs: savedTabs, activeIndex })
    );
  }, [tabs, activeTabId, vaultUnlocked]);

  useEffect(() => {
    if (!vaultUnlocked || autoLockMinutes <= 0) return;
    const ms = autoLockMinutes * 60 * 1000;
    let timer = window.setTimeout(() => {
      void handleLockVault();
    }, ms);

    const resetTimer = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        void handleLockVault();
      }, ms);
    };

    window.addEventListener("mousemove", resetTimer);
    window.addEventListener("keydown", resetTimer);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("mousemove", resetTimer);
      window.removeEventListener("keydown", resetTimer);
    };
  }, [vaultUnlocked, autoLockMinutes, handleLockVault]);

  const checkForUpdates = useCallback(async (manual = false) => {
    if (!("__TAURI_INTERNALS__" in window)) {
      if (manual) toast.info("Auto-update requires the desktop app.");
      return;
    }
    try {
      const update = await check();
      if (update) {
        setAvailableUpdate(update);
      } else if (manual) {
        toast.success(`TermNox v${__APP_VERSION__} is up to date.`);
      }
    } catch (err) {
      if (manual) {
        toast.error(`Update check failed: ${String(err)}`);
      }
    }
  }, []);

  useEffect(() => {
    void checkForUpdates(false);
  }, [checkForUpdates]);

  useEffect(() => {
    const onDocumentClick = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      const anchor = target?.closest("a[href]") as HTMLAnchorElement | null;
      if (!anchor) return;
      const href = anchor.getAttribute("href");
      if (!href || !/^https?:\/\//i.test(href)) return;
      e.preventDefault();
      if ("__TAURI_INTERNALS__" in window) {
        void openUrl(href).catch((err) =>
          toast.error(`Failed to open link: ${String(err)}`)
        );
      } else {
        window.open(href, "_blank", "noopener,noreferrer");
      }
    };
    document.addEventListener("click", onDocumentClick);
    return () => document.removeEventListener("click", onDocumentClick);
  }, []);

  useEffect(() => {
    const unlistenDataPromise = onTerminalData((payload) => {
      outputBufferRef.current.push(payload.sessionId, payload.dataB64);
    });

    const unlistenStatusPromise = onTerminalStatus((payload) => {
      const kindLabel = payload.kind === "local" ? "Local shell" : "SSH session";
      setTabs((prev) =>
        prev.map((tab) =>
          tab.sessionId === payload.sessionId
            ? {
                ...tab,
                status: payload.status,
                errorMessage: payload.message,
                exitCode: payload.exitCode,
              }
            : tab
        )
      );
      if (payload.status === "connected") {
        toast.success(`${kindLabel} connected.`);
      } else if (payload.status === "error") {
        toast.error(payload.message || `${kindLabel} connection failed.`);
      } else if (payload.status === "closed") {
        toast.info(
          formatExitMessage(payload.kind, payload.exitCode, payload.message)
        );
      }
    });

    const unlistenHostKeyPromise = onHostKeyPrompt((payload) => {
      setHostKeyPrompt(payload);
    });

    return () => {
      void unlistenDataPromise.then((fn) => fn());
      void unlistenStatusPromise.then((fn) => fn());
      void unlistenHostKeyPromise.then((fn) => fn());
    };
  }, []);

  const handleSaveHost = async (input: HostInput) => {
    try {
      const saved = await saveHost(input);
      await refreshHosts();
      toast.success(
        input.id ? `Updated ${saved.label}.` : `Added ${saved.label}.`
      );
    } catch (err) {
      toast.error(String(err));
      throw err;
    }
  };

  const handleDeleteHost = async (id: string) => {
    try {
      await deleteHost(id);
      await refreshHosts();
      toast.info("Host removed from vault.");
    } catch (err) {
      toast.error(String(err));
      throw err;
    }
  };

  const handleSaveSnippet = async (input: SnippetInput) => {
    try {
      const saved = await saveSnippet(input);
      await refreshSnippets();
      toast.success(
        input.id ? `Updated ${saved.name}.` : `Added ${saved.name}.`
      );
    } catch (err) {
      toast.error(String(err));
      throw err;
    }
  };

  const handleDeleteSnippet = async (id: string) => {
    try {
      await deleteSnippet(id);
      await refreshSnippets();
      toast.info("Snippet deleted.");
    } catch (err) {
      toast.error(String(err));
      throw err;
    }
  };

  const executeCommandInActiveTab = async (name: string, command: string) => {
    const activeTab =
      tabs.find((t) => t.tabId === activeTabId) ??
      tabs.find((t) => t.status === "connected");
    if (!activeTab?.sessionId || activeTab.status !== "connected") {
      toast.warning("Open an active terminal session first.");
      return;
    }
    try {
      const formatted = formatCommandInput(command);
      if (activeTab.kind === "local") {
        await writeLocalShell(activeTab.sessionId, formatted);
      } else {
        await writeSsh(activeTab.sessionId, formatted);
      }
      setActiveTabId(activeTab.tabId);
      setActiveView("terminal");
      toast.success(`Executed "${name}".`);
    } catch (err) {
      toast.error(String(err));
    }
  };

  const handleRunSnippet = async (snippet: SnippetRecord) => {
    const vars = extractSnippetVars(snippet.command);
    if (vars.length > 0) {
      setVarList(vars);
      setVarSnippet(snippet);
      return;
    }
    await executeCommandInActiveTab(snippet.name, snippet.command);
  };

  const handleImportSshConfig = async () => {
    try {
      const count = await importSshConfig();
      await refreshHosts();
      toast.success(`Imported ${count} host(s) from ~/.ssh/config.`);
    } catch (err) {
      toast.error(String(err));
    }
  };

  const handleOpenSftpInTerminal = async (
    hostId: string,
    remotePath: string
  ) => {
    const existing = tabs.find(
      (t) =>
        t.kind === "ssh" &&
        t.hostId === hostId &&
        t.status === "connected" &&
        t.sessionId
    );
    if (existing?.sessionId) {
      const quoted = `'${remotePath.replace(/'/g, "'\\''")}'`;
      await writeSsh(existing.sessionId, `cd ${quoted}\n`);
      setActiveTabId(existing.tabId);
      setActiveView("terminal");
      return;
    }
    const host = hosts.find((h) => h.id === hostId);
    if (!host) return;
    await openSessionForHost(host);
    toast.info(`Opened SSH terminal for ${host.label} (${remotePath})`);
  };

  const openSessionForHost = async (host: HostRecord, existingTabId?: string) => {
    const tabId =
      existingTabId ?? `tab-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const endpoint = `${host.username}@${host.hostname}:${host.port}`;

    setTabs((prev) => {
      if (existingTabId) {
        return prev.map((t) =>
          t.tabId === existingTabId
            ? {
                ...t,
                sessionId: null,
                status: "connecting",
                errorMessage: undefined,
              }
            : t
        );
      }
      return [
        ...prev,
        {
          tabId,
          sessionId: null,
          kind: "ssh",
          hostId: host.id,
          label: host.label,
          endpoint,
          status: "connecting",
        },
      ];
    });

    setActiveTabId(tabId);
    setActiveView("terminal");

    try {
      const sessionId = await connectSsh(host.id, 100, 30);
      setTabs((prev) =>
        prev.map((t) => (t.tabId === tabId ? { ...t, sessionId } : t))
      );
    } catch (err) {
      const message = String(err);
      setTabs((prev) =>
        prev.map((t) =>
          t.tabId === tabId
            ? { ...t, status: "error", errorMessage: message }
            : t
        )
      );
      toast.error(message);
    }
  };

  const openLocalShell = async (
    shellId?: string,
    shellLabel?: string,
    size?: TerminalSize,
    existingTabId?: string
  ) => {
    const tabId =
      existingTabId ?? `local-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    setTabs((prev) => {
      if (existingTabId) {
        return prev.map((t) =>
          t.tabId === existingTabId
            ? {
                ...t,
                sessionId: null,
                shellId: shellId ?? t.shellId,
                status: "connecting",
                errorMessage: undefined,
                exitCode: null,
              }
            : t
        );
      }
      return [
        ...prev,
        {
          tabId,
          sessionId: null,
          kind: "local",
          hostId: "",
          shellId,
          label: shellLabel || "Local Shell",
          endpoint: "local",
          status: "connecting",
        },
      ];
    });
    setActiveTabId(tabId);
    setActiveView("terminal");
    try {
      const sessionId = await connectLocalShell(
        size?.cols ?? 100,
        size?.rows ?? 30,
        shellId
      );
      setTabs((prev) =>
        prev.map((t) => (t.tabId === tabId ? { ...t, sessionId } : t))
      );
    } catch (err) {
      const message = String(err);
      setTabs((prev) =>
        prev.map((t) =>
          t.tabId === tabId
            ? { ...t, status: "error", errorMessage: message }
            : t
        )
      );
      toast.error(message);
    }
  };

  useEffect(() => {
    if (!vaultUnlocked || loadingHosts || workspaceRestoredRef.current) return;
    workspaceRestoredRef.current = true;
    if (!restoreSession || tabs.length > 0) return;

    const raw = window.localStorage.getItem("termnox.workspace.v1");
    if (!raw) return;
    try {
      const parsed = JSON.parse(raw) as {
        tabs?: Array<{
          kind: "ssh" | "local";
          hostId: string;
          shellId?: string;
          label: string;
        }>;
      };
      const saved = parsed.tabs ?? [];
      if (saved.length === 0) return;

      let restoredCount = 0;
      for (const item of saved) {
        if (item.kind === "local") {
          void openLocalShell(item.shellId, item.label);
          restoredCount++;
        } else if (item.kind === "ssh") {
          const host = hosts.find((h) => h.id === item.hostId);
          if (host) {
            void openSessionForHost(host);
            restoredCount++;
          }
        }
      }
      if (restoredCount > 0) {
        toast.info(`Restored ${restoredCount} workspace tab(s).`);
      }
    } catch {
      // Ignore malformed saved workspace
    }
  }, [vaultUnlocked, loadingHosts, restoreSession, hosts, tabs.length]);

  const handleBroadcastInput = (data: string) => {
    for (const tab of tabs) {
      if (tab.sessionId && tab.status === "connected") {
        if (tab.kind === "local") {
          void writeLocalShell(tab.sessionId, data);
        } else {
          void writeSsh(tab.sessionId, data);
        }
      }
    }
  };

  const handleCloseTab = (tabId: string) => {
    const target = tabs.find((t) => t.tabId === tabId);
    if (target?.sessionId) {
      outputBufferRef.current.clear(target.sessionId);
      if (target.kind === "local") {
        void closeLocalShell(target.sessionId);
      } else {
        void closeSsh(target.sessionId);
      }
    }
    setTabs((prev) => {
      const next = prev.filter((t) => t.tabId !== tabId);
      if (activeTabId === tabId) {
        setActiveTabId(next[0]?.tabId ?? null);
      }
      return next;
    });
  };

  const handleReconnectTab = (tabId: string) => {
    const target = tabs.find((t) => t.tabId === tabId);
    if (!target) return;
    if (target.kind === "local") {
      void openLocalShell(target.shellId, target.label, undefined, tabId);
      return;
    }
    const host = hosts.find((h) => h.id === target.hostId);
    if (host) {
      void openSessionForHost(host, tabId);
    } else {
      toast.error("Host no longer exists in vault.");
    }
  };

  const handleUpdateTabTitle = useCallback((tabId: string, title: string) => {
    setTabs((prev) =>
      prev.map((t) => (t.tabId === tabId && t.title !== title ? { ...t, title } : t))
    );
  }, []);

  return (
    <SidebarProvider>
      <Sidebar collapsible="icon">
        <SidebarHeader>
          <SidebarMenu>
            <SidebarMenuItem>
              <SidebarMenuButton size="lg" onClick={() => setActiveView("hosts")}>
                <div className="flex aspect-square size-8 items-center justify-center bg-primary text-primary-foreground">
                  <Terminal className="size-4" />
                </div>
                <div className="grid flex-1 text-left text-sm leading-tight">
                  <span className="truncate font-semibold">TERMNOX</span>
                  <span className="truncate text-xs text-muted-foreground">
                    SSH & SFTP Client
                  </span>
                </div>
              </SidebarMenuButton>
            </SidebarMenuItem>
          </SidebarMenu>
        </SidebarHeader>
        <SidebarContent>
          <SidebarGroup>
            <SidebarGroupLabel>Workspace</SidebarGroupLabel>
            <SidebarGroupContent>
              <SidebarMenu>
                {NAV_ITEMS.map((item) => {
                  const Icon = item.icon;
                  return (
                    <SidebarMenuItem key={item.id}>
                      <SidebarMenuButton
                        isActive={activeView === item.id}
                        tooltip={item.label}
                        onClick={() => setActiveView(item.id)}
                      >
                        <Icon />
                        <span>{item.label}</span>
                      </SidebarMenuButton>
                    </SidebarMenuItem>
                  );
                })}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        </SidebarContent>
        <SidebarFooter>
          <div className="px-2 py-1 text-xs text-muted-foreground truncate group-data-[collapsible=icon]:hidden">
            TermNox v{__APP_VERSION__}
          </div>
        </SidebarFooter>
      </Sidebar>

      <SidebarInset>
        <header className="flex h-12 shrink-0 items-center justify-between gap-2 border-b px-4">
          <div className="flex items-center gap-2">
            <SidebarTrigger className="-ml-1" />
            <Separator orientation="vertical" className="mr-2 h-4" />
            <h1 className="text-sm font-semibold">{VIEW_TITLES[activeView]}</h1>
          </div>
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setCommandOpen(true)}
            >
              <Search className="size-3.5" />
              <span className="hidden sm:inline">Command</span>
              <kbd className="ml-1 text-[10px] text-muted-foreground">
                Ctrl+K
              </kbd>
            </Button>
            {activeView === "hosts" && (
              <Button
                size="sm"
                onClick={() => {
                  setEditingHost(null);
                  setHostModalOpen(true);
                }}
              >
                <Plus className="size-4" />
                New Host
              </Button>
            )}
            {activeView === "snippets" && (
              <Button
                size="sm"
                onClick={() => {
                  setEditingSnippet(null);
                  setSnippetModalOpen(true);
                }}
              >
                <Plus className="size-4" />
                New Snippet
              </Button>
            )}
            {vaultUnlocked && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => void handleLockVault()}
              >
                <Lock className="size-3.5" />
                Lock
              </Button>
            )}
            <ThemeToggle />
          </div>
        </header>

        <main className="flex-1 overflow-auto p-4">
          {activeView === "hosts" && (
            <HostsView
              hosts={hosts}
              loading={loadingHosts}
              onConnect={(host) => void openSessionForHost(host)}
              onEdit={(host) => {
                setEditingHost(host);
                setHostModalOpen(true);
              }}
              onDelete={(host) => setDeletingHost(host)}
              onImportSshConfig={() => void handleImportSshConfig()}
            />
          )}
          <div className={activeView === "terminal" ? "block" : "hidden"}>
            <TerminalView
              tabs={tabs}
              activeTabId={activeTabId}
              fontSize={terminalFontSize}
              terminalTheme={terminalTheme}
              isViewActive={activeView === "terminal"}
              onSelectTab={setActiveTabId}
              onCloseTab={handleCloseTab}
              onReconnectTab={handleReconnectTab}
              onOpenLocalShell={(shellId, label, size) =>
                void openLocalShell(shellId, label, size)
              }
              onUpdateTabTitle={handleUpdateTabTitle}
              onBroadcastInput={handleBroadcastInput}
              registerWriter={registerWriter}
            />
          </div>
          {activeView === "sftp" && (
            <SftpView
              hosts={hosts}
              onOpenInTerminal={(hostId, remotePath) =>
                void handleOpenSftpInTerminal(hostId, remotePath)
              }
            />
          )}
          {activeView === "tunnels" && <TunnelsView hosts={hosts} />}
          {activeView === "snippets" && (
            <SnippetsView
              snippets={snippets}
              loading={loadingSnippets}
              onRun={(snippet) => void handleRunSnippet(snippet)}
              onEdit={(snippet) => {
                setEditingSnippet(snippet);
                setSnippetModalOpen(true);
              }}
              onDelete={(snippet) => setDeletingSnippet(snippet)}
            />
          )}
          {activeView === "settings" && (
            <SettingsView
              hosts={hosts}
              terminalFontSize={terminalFontSize}
              onChangeTerminalFontSize={(size) => {
                setTerminalFontSize(size);
                window.localStorage.setItem("termnox.fontSize", String(size));
              }}
              terminalTheme={terminalTheme}
              onChangeTerminalTheme={(theme) => {
                setTerminalTheme(theme);
                window.localStorage.setItem("termnox.theme", theme);
              }}
              autoLockMinutes={autoLockMinutes}
              onChangeAutoLockMinutes={(mins) => {
                setAutoLockMinutes(mins);
                window.localStorage.setItem(
                  "termnox.autoLockMinutes",
                  String(mins)
                );
              }}
              restoreSession={restoreSession}
              onChangeRestoreSession={(enabled) => {
                setRestoreSession(enabled);
                window.localStorage.setItem(
                  "termnox.restoreSession",
                  String(enabled)
                );
              }}
              onVaultRestored={() => {
                void refreshHosts();
                void refreshSnippets();
              }}
              onCheckForUpdates={() => void checkForUpdates(true)}
            />
          )}
        </main>
      </SidebarInset>

      <HostModal
        open={hostModalOpen}
        initialHost={editingHost}
        hosts={hosts}
        onClose={() => setHostModalOpen(false)}
        onSave={handleSaveHost}
      />

      <DeleteHostModal
        host={deletingHost}
        onClose={() => setDeletingHost(null)}
        onConfirm={handleDeleteHost}
      />

      <SnippetModal
        open={snippetModalOpen}
        initialSnippet={editingSnippet}
        onClose={() => setSnippetModalOpen(false)}
        onSave={handleSaveSnippet}
      />

      <DeleteSnippetModal
        snippet={deletingSnippet}
        onClose={() => setDeletingSnippet(null)}
        onConfirm={handleDeleteSnippet}
      />

      <SnippetVarsModal
        snippet={varSnippet}
        variables={varList}
        onClose={() => setVarSnippet(null)}
        onExecute={(resolved) => {
          if (varSnippet) {
            void executeCommandInActiveTab(varSnippet.name, resolved);
          }
        }}
      />

      <VaultLockModal
        open={vaultReady && !vaultUnlocked}
        initialized={vaultInitialized}
        onUnlocked={() => {
          setVaultInitialized(true);
          setVaultUnlocked(true);
          void refreshHosts();
          void refreshSnippets();
        }}
      />

      <HostKeyModal
        prompt={hostKeyPrompt}
        onRespond={(trust) => {
          if (hostKeyPrompt) {
            void respondHostKeyPrompt(hostKeyPrompt.promptId, trust);
          }
          setHostKeyPrompt(null);
        }}
      />

      <CommandPalette
        open={commandOpen}
        onOpenChange={setCommandOpen}
        hosts={hosts}
        snippets={snippets}
        onConnectHost={(host) => void openSessionForHost(host)}
        onOpenLocalShell={() => void openLocalShell()}
        onRunSnippet={(snippet) => void handleRunSnippet(snippet)}
        onNavigate={setActiveView}
        onLockVault={() => void handleLockVault()}
      />

      <Dialog
        open={availableUpdate !== null}
        onOpenChange={(isOpen) =>
          !isOpen && !installingUpdate && setAvailableUpdate(null)
        }
      >
        <DialogContent className="sm:max-w-[460px]">
          <DialogHeader>
            <DialogTitle>
              Update available: TermNox v{availableUpdate?.version}
            </DialogTitle>
          </DialogHeader>
          <p className="text-xs text-muted-foreground">
            Current version: v{__APP_VERSION__}
          </p>
          {availableUpdate?.body && (
            <pre className="max-h-48 overflow-auto rounded-md border bg-muted p-3 text-xs whitespace-pre-wrap">
              {availableUpdate.body}
            </pre>
          )}
          <DialogFooter>
            <Button
              variant="outline"
              disabled={installingUpdate}
              onClick={() => setAvailableUpdate(null)}
            >
              Later
            </Button>
            <Button
              disabled={installingUpdate}
              onClick={() => {
                if (!availableUpdate) return;
                setInstallingUpdate(true);
                void (async () => {
                  try {
                    await availableUpdate.downloadAndInstall();
                    toast.success("Update installed. Restarting...");
                    await relaunch();
                  } catch (err) {
                    toast.error(`Update failed: ${String(err)}`);
                    setInstallingUpdate(false);
                  }
                })();
              }}
            >
              {installingUpdate ? "Installing..." : "Download & Install"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </SidebarProvider>
  );
}

export default function App() {
  return (
    <ThemeProvider attribute="class" defaultTheme="dark" enableSystem>
      <TooltipProvider>
        <TermNoxShell />
        <Toaster />
      </TooltipProvider>
    </ThemeProvider>
  );
}
