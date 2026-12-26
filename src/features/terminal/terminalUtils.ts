export type SessionKind = "ssh" | "local";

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

/**
 * Formats a command line for raw PTY input.
 * Interactive PTYs treat CR (`\r`) as the Enter key across Unix PTYs and Windows ConPTY.
 */
export function formatCommandInput(command: string): string {
  const normalized = command.replace(/\r\n/g, "\r").replace(/\n/g, "\r");
  return `${normalized}\r`;
}

/**
 * Buffers base64 output chunks arriving before a terminal pane mounts its writer,
 * flushing them in exact FIFO order as soon as the writer registers.
 */
export function createOutputBuffer(maxPendingChunks = 512) {
  const writers = new Map<string, (dataB64: string) => void>();
  const pending = new Map<string, string[]>();

  return {
    push(sessionId: string, dataB64: string): void {
      const writer = writers.get(sessionId);
      if (writer) {
        writer(dataB64);
        return;
      }
      let queue = pending.get(sessionId);
      if (!queue) {
        queue = [];
        pending.set(sessionId, queue);
      }
      if (queue.length >= maxPendingChunks) {
        queue.shift();
      }
      queue.push(dataB64);
    },

    register(
      sessionId: string,
      writer: (dataB64: string) => void
    ): () => void {
      writers.set(sessionId, writer);
      const queue = pending.get(sessionId);
      if (queue) {
        pending.delete(sessionId);
        for (const chunk of queue) {
          writer(chunk);
        }
      }
      return () => {
        if (writers.get(sessionId) === writer) {
          writers.delete(sessionId);
        }
      };
    },

    clear(sessionId: string): void {
      pending.delete(sessionId);
      writers.delete(sessionId);
    },

    clearAll(): void {
      pending.clear();
      writers.clear();
    },
  };
}

export function clampContextMenuPosition(
  x: number,
  y: number,
  menuWidth: number,
  menuHeight: number,
  viewportWidth: number,
  viewportHeight: number,
  margin = 8
): { left: number; top: number } {
  const maxLeft = Math.max(margin, viewportWidth - menuWidth - margin);
  const maxTop = Math.max(margin, viewportHeight - menuHeight - margin);
  return {
    left: Math.min(Math.max(margin, x), maxLeft),
    top: Math.min(Math.max(margin, y), maxTop),
  };
}

export function formatExitMessage(
  kind: SessionKind,
  exitCode?: number | null,
  detail?: string
): string {
  const label = kind === "local" ? "Local shell" : "SSH session";
  if (detail && detail.trim()) {
    if (typeof exitCode === "number") {
      return `${detail.trim()} (exit code ${exitCode}).`;
    }
    return detail.trim();
  }
  if (typeof exitCode === "number") {
    return `${label} exited with code ${exitCode}.`;
  }
  return `${label} closed.`;
}

export function resolveSecondaryTabId(
  tabs: ReadonlyArray<{ tabId: string }>,
  primaryTabId: string,
  preferredSecondaryId: string | null
): string | null {
  if (tabs.length < 2) return null;
  if (
    preferredSecondaryId &&
    preferredSecondaryId !== primaryTabId &&
    tabs.some((t) => t.tabId === preferredSecondaryId)
  ) {
    return preferredSecondaryId;
  }
  return tabs.find((t) => t.tabId !== primaryTabId)?.tabId ?? null;
}
