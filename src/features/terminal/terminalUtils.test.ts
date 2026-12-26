import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  clampContextMenuPosition,
  createOutputBuffer,
  formatCommandInput,
  formatExitMessage,
  parseOscCwd,
  resolveSecondaryTabId,
} from "./terminalUtils.ts";

describe("parseOscCwd", () => {
  it("parses OSC 7 file URIs on POSIX and Windows", () => {
    assert.equal(parseOscCwd(7, "file://localhost/home/dev/project"), "/home/dev/project");
    assert.equal(parseOscCwd(7, "file:///C:/Users/dev/My%20Docs"), "C:/Users/dev/My Docs");
    assert.equal(parseOscCwd(7, "https://example.com/nope"), null);
  });

  it("parses OSC 633 Cwd sequences", () => {
    assert.equal(parseOscCwd(633, "P;Cwd=/var/log"), "/var/log");
    assert.equal(parseOscCwd(633, "P;Other=123"), null);
  });
});

describe("formatCommandInput", () => {
  it("normalizes newlines to CR and appends CR for raw PTY Enter", () => {
    assert.equal(formatCommandInput("ls -la"), "ls -la\r");
    assert.equal(formatCommandInput("echo a\necho b"), "echo a\recho b\r");
    assert.equal(formatCommandInput("echo a\r\necho b"), "echo a\recho b\r");
  });
});

describe("createOutputBuffer", () => {
  it("buffers chunks before writer registration and flushes FIFO", () => {
    const buffer = createOutputBuffer();
    const received: string[] = [];

    buffer.push("s1", "Y2h1bmsx");
    buffer.push("s1", "Y2h1bmsy");

    const dispose = buffer.register("s1", (chunk) => received.push(chunk));
    assert.deepEqual(received, ["Y2h1bmsx", "Y2h1bmsy"]);

    buffer.push("s1", "Y2h1bmsz");
    assert.deepEqual(received, ["Y2h1bmsx", "Y2h1bmsy", "Y2h1bmsz"]);

    dispose();
    buffer.push("s1", "Y2h1bms0");
    assert.equal(received.length, 3);
  });

  it("evicts oldest chunks when maxPendingChunks is exceeded", () => {
    const buffer = createOutputBuffer(2);
    const received: string[] = [];
    buffer.push("s2", "a");
    buffer.push("s2", "b");
    buffer.push("s2", "c");
    buffer.register("s2", (chunk) => received.push(chunk));
    assert.deepEqual(received, ["b", "c"]);
  });
});

describe("clampContextMenuPosition", () => {
  it("keeps menus inside viewport bounds", () => {
    assert.deepEqual(clampContextMenuPosition(1190, 750, 176, 188, 1200, 760), {
      left: 1016,
      top: 564,
    });
    assert.deepEqual(clampContextMenuPosition(-20, -10, 176, 188, 1200, 760), {
      left: 8,
      top: 8,
    });
  });
});

describe("formatExitMessage", () => {
  it("formats local and SSH exit messages with optional exit codes", () => {
    assert.equal(formatExitMessage("local", 0), "Local shell exited with code 0.");
    assert.equal(formatExitMessage("ssh", 255), "SSH session exited with code 255.");
    assert.equal(
      formatExitMessage("ssh", 137, "Terminated by signal KILL"),
      "Terminated by signal KILL (exit code 137)."
    );
    assert.equal(formatExitMessage("local"), "Local shell closed.");
  });
});

describe("resolveSecondaryTabId", () => {
  it("keeps preferred secondary tab when still valid", () => {
    const tabs = [{ tabId: "a" }, { tabId: "b" }, { tabId: "c" }];
    assert.equal(resolveSecondaryTabId(tabs, "a", "c"), "c");
    assert.equal(resolveSecondaryTabId(tabs, "a", "a"), "b");
    assert.equal(resolveSecondaryTabId(tabs, "a", "missing"), "b");
    assert.equal(resolveSecondaryTabId([{ tabId: "a" }], "a", null), null);
  });
});
