import { useEffect } from "react";
import {
  Code2,
  FolderOpen,
  Lock,
  Network,
  Server,
  Settings,
  Terminal,
} from "lucide-react";
import {
  Command,
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
} from "@/components/ui/command";
import type { HostRecord } from "@/types/host";
import type { SnippetRecord } from "@/types/snippet";

interface CommandPaletteProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  hosts: HostRecord[];
  snippets: SnippetRecord[];
  onConnectHost: (host: HostRecord) => void;
  onOpenLocalShell: () => void;
  onRunSnippet: (snippet: SnippetRecord) => void;
  onNavigate: (
    view: "hosts" | "terminal" | "sftp" | "tunnels" | "snippets" | "settings"
  ) => void;
  onLockVault: () => void;
}

export function CommandPalette({
  open,
  onOpenChange,
  hosts,
  snippets,
  onConnectHost,
  onOpenLocalShell,
  onRunSnippet,
  onNavigate,
  onLockVault,
}: CommandPaletteProps) {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        onOpenChange(!open);
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [open, onOpenChange]);

  const runAndClose = (fn: () => void) => {
    onOpenChange(false);
    fn();
  };

  return (
    <CommandDialog open={open} onOpenChange={onOpenChange}>
      <Command>
        <CommandInput placeholder="Type a command, host, or snippet..." />
        <CommandList>
        <CommandEmpty>No matching commands.</CommandEmpty>
        <CommandGroup heading="Quick Actions">
          <CommandItem onSelect={() => runAndClose(onOpenLocalShell)}>
            <Terminal className="size-4" />
            <span>New Local PowerShell Tab</span>
          </CommandItem>
          <CommandItem onSelect={() => runAndClose(onLockVault)}>
            <Lock className="size-4" />
            <span>Lock Vault</span>
          </CommandItem>
        </CommandGroup>
        {hosts.length > 0 && (
          <>
            <CommandSeparator />
            <CommandGroup heading="Connect to Host">
              {hosts.map((h) => (
                <CommandItem
                  key={h.id}
                  onSelect={() => runAndClose(() => onConnectHost(h))}
                >
                  <Server className="size-4" />
                  <span>{h.label}</span>
                  <span className="ml-auto font-mono text-xs text-muted-foreground">
                    {h.username}@{h.hostname}
                  </span>
                </CommandItem>
              ))}
            </CommandGroup>
          </>
        )}
        {snippets.length > 0 && (
          <>
            <CommandSeparator />
            <CommandGroup heading="Run Snippet">
              {snippets.map((s) => (
                <CommandItem
                  key={s.id}
                  onSelect={() => runAndClose(() => onRunSnippet(s))}
                >
                  <Code2 className="size-4" />
                  <span>{s.name}</span>
                  <span className="ml-auto font-mono text-xs text-muted-foreground">
                    {s.command}
                  </span>
                </CommandItem>
              ))}
            </CommandGroup>
          </>
        )}
        <CommandSeparator />
        <CommandGroup heading="Navigation">
          <CommandItem onSelect={() => runAndClose(() => onNavigate("hosts"))}>
            <Server className="size-4" />
            <span>Hosts</span>
          </CommandItem>
          <CommandItem
            onSelect={() => runAndClose(() => onNavigate("terminal"))}
          >
            <Terminal className="size-4" />
            <span>Terminal</span>
          </CommandItem>
          <CommandItem onSelect={() => runAndClose(() => onNavigate("sftp"))}>
            <FolderOpen className="size-4" />
            <span>SFTP Browser</span>
          </CommandItem>
          <CommandItem
            onSelect={() => runAndClose(() => onNavigate("tunnels"))}
          >
            <Network className="size-4" />
            <span>SSH Tunnels</span>
          </CommandItem>
          <CommandItem
            onSelect={() => runAndClose(() => onNavigate("snippets"))}
          >
            <Code2 className="size-4" />
            <span>Snippets</span>
          </CommandItem>
          <CommandItem
            onSelect={() => runAndClose(() => onNavigate("settings"))}
          >
            <Settings className="size-4" />
            <span>Settings</span>
          </CommandItem>
        </CommandGroup>
      </CommandList>
      </Command>
    </CommandDialog>
  );
}
