import assert from "node:assert/strict";
import test from "node:test";
import { load, piVersion, tui } from "./pi.mjs";

const { default: extension } = await load("../index.ts");
const { buildHeader } = await load("../src/header.ts");
const footer = await load("../src/footer.ts");
const { stripTerminalSequences, visibleWidth } = tui;
const identity = { fg: (_c, t) => t, bold: (t) => t, style: (t) => t };

function start(cleanUi, extra = {}) {
  const handlers = new Map();
  const calls = { header: 0, editor: undefined, footer: undefined };
  const ctx = {
    hasUI: true,
    cwd: "/work/demo-project",
    model: { id: "demo-model", provider: "openai", contextWindow: 200000 },
    getContextUsage: () => ({ tokens: 50000, percent: 25, contextWindow: 200000 }),
    ui: {
      theme: identity,
      setHeader() { calls.header += 1; },
      setEditorComponent(factory) {
        calls.editor = factory({ requestRender() {}, terminal: { rows: 40, columns: 100 } },
          { borderColor: (t) => t }, { matches: () => false });
      },
      setFooter(factory) { calls.footer = factory; },
    },
    ...extra,
  };
  extension({
    registerToolRenderer() {},
    getSettings: () => ({ cleanUi }),
    on: (event, handler) => handlers.set(event, handler),
    getThinkingLevel: () => "high",
    exec: async () => ({ code: 1, stdout: "", stderr: "" }),
  });
  return { handlers, calls, ctx };
}

test("header: generic pixel mark, name and version, no personal text", () => {
  const lines = buildHeader(identity);
  assert.deepEqual(lines.slice(1, 5).map((line) => line.slice(2, 10).padEnd(8)),
    ["██████  ", "██  ██  ", "████  ██", "██    ██"]);
  assert.match(lines[1], new RegExp(`pi v${piVersion.replaceAll(".", "\\.")}`));
});

test("each UI switch installs only its own component; off means Pi's native one stays", async () => {
  for (const [key, field] of [["header", "header"], ["editor", "editor"], ["footer", "footer"]]) {
    const off = start({ [key]: false });
    await off.handlers.get("session_start")({}, off.ctx);
    assert.ok(!off.calls[field], `${key}: false leaves native ${key}`);
    const others = ["header", "editor", "footer"].filter((k) => k !== key);
    for (const other of others) assert.ok(off.calls[other], `${key}: false keeps ${other}`);
    await off.handlers.get("session_shutdown")?.();
  }
  const none = start({ header: false, editor: false, footer: false });
  await none.handlers.get("session_start")({}, none.ctx);
  assert.deepEqual(none.calls, { header: 0, editor: undefined, footer: undefined });
});

test("no UI (print/RPC mode) installs nothing", async () => {
  const run = start(undefined, { hasUI: false });
  await run.handlers.get("session_start")({}, run.ctx);
  assert.deepEqual(run.calls, { header: 0, editor: undefined, footer: undefined });
});

test("editor frame: model, provider, thinking and extension statuses, exact width, compact working label", async () => {
  const run = start(undefined);
  await run.handlers.get("session_start")({}, run.ctx);
  const footerComponent = run.calls.footer({ requestRender() {} }, identity, {
    onBranchChange: () => () => {}, getGitBranch: () => "main",
    getExtensionStatuses: () => new Map([["demo", "status: ok"]]),
  });
  const footerLine = stripTerminalSequences(footerComponent.render(100)[0]);
  assert.match(footerLine, /demo-project on \uf418 main/, "Nerd Font branch glyph");
  assert.match(footerLine, /50k\/200k/);
  assert.doesNotMatch(footerLine, /status: ok/, "statuses move to the editor frame when it is on");
  assert.doesNotMatch(footerLine, /demo-model/, "model shows in the editor frame, not twice");
  const editor = run.calls.editor;
  const idle = stripTerminalSequences(editor.render(100)[0]);
  assert.match(idle, /demo-model──OpenAI──high──status: ok ─$/);
  assert.equal(visibleWidth(idle), 100);
  editor.setWorkingStatusIndicator({
    renderInBorder: () => "⠋ Thinking (320 tokens · 12s)",
    renderSpinnerInBorder: () => "\x1b[33m⠋\x1b[0m",
  });
  const active = stripTerminalSequences(editor.render(100)[0]);
  assert.match(active, /^── ⠋ working /);
  assert.equal(visibleWidth(active), 100);
  footerComponent.dispose();
  await run.handlers.get("session_shutdown")();
});

test("footer without the editor shows extension statuses and the model itself", async () => {
  const run = start({ editor: false });
  await run.handlers.get("session_start")({}, run.ctx);
  const component = run.calls.footer({ requestRender() {} }, identity, {
    onBranchChange: () => () => {}, getGitBranch: () => null,
    getExtensionStatuses: () => new Map([["demo", "status: ok"]]),
  });
  const line = stripTerminalSequences(component.render(100)[0]);
  assert.match(line, /status: ok/);
  assert.match(line, /demo-model$/);
  component.dispose();
});

test("footer: git status parsing, icons and one-line fitting", () => {
  const info = footer.parseGitStatus([
    "# branch.head feature/x", "# branch.ab +2 -1", "1 .M N... 100644 100644 100644 a b src/a.ts",
    "1 A. N... 000000 100644 100644 a b src/b.ts", "? notes.txt", "u UU N... 1 2 3 4 a b c conflict.ts",
  ].join("\n"), true);
  assert.equal(info.branch, "feature/x");
  assert.deepEqual([info.ahead, info.behind, info.modified, info.staged, info.untracked, info.conflicted, info.changed], [2, 1, 1, 1, 1, 1, 4]);
  assert.equal(footer.formatGitStatusIcons(info), "[=$!+?⇕]");
  assert.deepEqual(footer.parseShortstat(" 2 files changed, 5 insertions(+), 1 deletion(-)"), { changed: 2, insertions: 5, deletions: 1 });
  assert.equal(footer.fitBranch("try-something", 40, 80), "try-something");
  assert.equal(stripTerminalSequences(footer.fitBranch("try-something", 85, 80)), "try-som…");
  assert.equal(footer.composeFooterLines(40, `  ${"x".repeat(200)}`, "12k/1.0M").length > 1, true);
  assert.equal(footer.formatTokenCount(1500), "1.5k");
});

test("footer: a refresh queued before shutdown does not touch the stale session", async () => {
  let tick;
  const realSetInterval = globalThis.setInterval;
  globalThis.setInterval = (callback) => { tick = callback; return 1; };
  try {
    let stale = false;
    let execs = 0;
    const run = start(undefined);
    const ctx = { ...run.ctx, get cwd() { if (stale) throw new Error("stale ctx"); return "/work/demo"; } };
    await run.handlers.get("session_start")({}, ctx);
    const handlers = new Map();
    extension({ registerToolRenderer() {}, getSettings: () => ({}), on: (e, h) => handlers.set(e, h), getThinkingLevel: () => "off",
      exec: async () => { execs += 1; return { code: 1, stdout: "", stderr: "" }; } });
    await handlers.get("session_start")({}, ctx);
    await handlers.get("session_shutdown")();
    stale = true;
    const before = execs;
    assert.ok(tick);
    assert.doesNotThrow(() => tick());
    assert.equal(execs, before, "no git polling after shutdown");
  } finally {
    globalThis.setInterval = realSetInterval;
  }
});
