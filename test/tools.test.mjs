import assert from "node:assert/strict";
import test from "node:test";
import { load, pi, theme, tui } from "./pi.mjs";

const { default: extension, readConfig } = await load("../index.ts");
const { BashCommandPreview } = await load("../src/bash.ts");
const definitionsWrappers = await load("../src/edit-write.ts");
const { DiffPanel } = definitionsWrappers;
const { stripTerminalSequences, visibleWidth } = tui;

const definitions = {
  bash: pi.createBashToolDefinition("/tmp"),
  edit: pi.createEditToolDefinition("/tmp"),
  write: pi.createWriteToolDefinition("/tmp"),
};

/** Load the extension with `cleanUi` settings and return Pi's view of each tool definition after its resolver. */
function resolverFor(cleanUi) {
  let resolver;
  extension({
    registerToolRenderer: (r) => { resolver = r; },
    getSettings: () => ({ cleanUi }),
    on() {},
  });
  return (name) => resolver(name, () => definitions[name]);
}
const make = (resolve, name, args) => new pi.ToolExecutionComponent(name, "t", args, { showImages: false },
  resolve(name), { requestRender() {} }, "/tmp");
const plain = (row, width = 90) => row.render(width).map(stripTerminalSequences).join("\n");
const multi = "echo start\necho second\necho third\necho fourth\necho fifth\necho sixth\necho end";
const all = resolverFor({ bash: true, editWrite: true });

test("config: defaults keep tool display off, non-booleans are ignored", () => {
  assert.deepEqual(readConfig({}), { header: true, editor: true, footer: true, bash: false, editWrite: false });
  assert.deepEqual(readConfig({ cleanUi: { footer: "no", bash: true } }),
    { header: true, editor: true, footer: true, bash: true, editWrite: false });
  assert.deepEqual(readConfig({ cleanUi: null }), readConfig(undefined));
});

test("tool display is opt-in: default settings return Pi's own definitions", () => {
  const resolve = resolverFor(undefined);
  for (const name of ["bash", "edit", "write", "read"]) assert.equal(resolve(name), definitions[name]);
  const bashOnly = resolverFor({ bash: true });
  assert.notEqual(bashOnly("bash"), definitions.bash);
  assert.equal(bashOnly("edit"), definitions.edit);
  assert.equal(resolverFor({ editWrite: true })("bash"), definitions.bash);
});

test("wrapped definitions keep execution and schema untouched", () => {
  for (const name of ["bash", "edit", "write"]) {
    const wrapped = all(name);
    assert.equal(wrapped.execute, definitions[name].execute);
    assert.equal(wrapped.parameters, definitions[name].parameters);
    assert.equal(wrapped.name, name);
  }
});

test("bash: bookends keep first and last two visual rows; expansion shows all", () => {
  const row = make(all, "bash", { command: multi });
  const collapsed = plain(row);
  assert.match(collapsed, /\$ echo start/);
  assert.match(collapsed, /3 middle visual rows hidden/);
  assert.doesNotMatch(collapsed, /echo third/);
  assert.match(collapsed, /echo end/);
  row.setExpanded(true);
  assert.match(plain(row), /echo third/);
  assert.doesNotMatch(plain(row), /middle visual rows hidden/);
});

test("bash: long command fits narrow panes; results and errors still render", () => {
  const row = make(all, "bash", { command: "printf 'abc' | ".repeat(35), timeout: 30 });
  for (const width of [12, 28, 90]) {
    const rendered = row.render(width);
    assert.ok(rendered.every((line) => visibleWidth(line) <= width), `overflow at ${width}`);
  }
  assert.match(plain(row), /timeout 30s/);
  row.updateResult({ content: [{ type: "text", text: "one\ntwo\nthree" }], details: {} });
  assert.match(plain(row), /one\s+two\s+three/);
  row.updateResult({ content: [{ type: "text", text: "command failed" }], isError: true });
  assert.match(plain(row), /command failed/);
});

test("bash: output dims, warnings and errors keep native colors, native timer still runs", () => {
  const row = make(all, "bash", { command: "echo bright" });
  row.markExecutionStarted();
  row.updateResult({ content: [{ type: "text", text: "output dim" }], details: { fullOutputPath: "/tmp/full.log" } });
  const colored = row.render(90).join("\n");
  assert.ok(colored.includes(theme.getFgAnsi("text") + "$ echo bright"), "command is normal text color");
  assert.ok(colored.includes(theme.getFgAnsi("dim") + "output dim"), "output is dim");
  assert.ok(colored.includes(theme.getFgAnsi("warning") + "[Full output:"), "warning keeps warning color");
  assert.match(stripTerminalSequences(colored), /Took \d/, "native timing line survives the custom call row");
  const failed = make(all, "bash", { command: "exit 1" });
  failed.updateResult({ content: [{ type: "text", text: "fatal error" }], isError: true });
  assert.ok(failed.render(90).join("\n").includes(theme.getFgAnsi("toolOutput") + "fatal error"), "errors keep native color");
});

test("bash: missing command falls back to the native call row", () => {
  assert.match(plain(make(all, "bash", {})), /invalid|\$/);
});

test("bash: repaint reuses layout; width, command and theme changes invalidate", () => {
  const component = new BashCommandPreview(multi, undefined, false, theme, "to expand");
  const first = component.render(80);
  assert.strictEqual(component.render(80), first);
  assert.notStrictEqual(component.render(40), first);
  component.update("echo changed", undefined, false, theme, "to expand");
  assert.match(component.render(80).map(stripTerminalSequences).join("\n"), /echo changed/);
});

test("write: numbered additions, collapsed at 24 rows, expandable", () => {
  const content = Array.from({ length: 45 }, (_, i) => `const line${i + 1} = ${i + 1};`).join("\n");
  const row = make(all, "write", { path: "sample.ts", content });
  row.updateResult({ content: [{ type: "text", text: "Successfully wrote" }], details: {} });
  const collapsed = plain(row);
  assert.match(collapsed, /1 │ \+ const line1/);
  assert.match(collapsed, /to expand/);
  assert.doesNotMatch(collapsed, /line45/);
  row.setExpanded(true);
  assert.match(plain(row), /45 │ \+ const line45/);
  assert.ok(row.render(90).every((line) => visibleWidth(line) <= 90));
});

test("edit: settled diff uses numbered rows; errors stay native", () => {
  const row = make(all, "edit", { path: "sample.ts", edits: [{ oldText: "old", newText: "new" }] });
  row.updateResult({ content: [{ type: "text", text: "Successfully replaced 1 block" }], details: {
    diff: " 10 const before = true;\n-11 const label = 'old';\n+11 const label = 'new';\n 12 return label;",
  } });
  assert.match(plain(row), /11 │ - const label/);
  assert.match(plain(row), /11 │ \+ const label/);
  row.setExpanded(true);
  assert.match(plain(row), /12 │   return label/, "expand toggle keeps the custom panel");
  const failed = make(all, "edit", { path: "sample.ts", edits: [{ oldText: "missing", newText: "new" }] });
  failed.updateResult({ content: [{ type: "text", text: "oldText not found" }], isError: true });
  assert.match(plain(failed), /oldText not found/);
});

test("edit: before/after split only when both panes fit", () => {
  const row = make(all, "edit", { path: "sample.ts", edits: [{ oldText: "old", newText: "new" }] });
  row.updateResult({ content: [{ type: "text", text: "Done" }], details: {
    diff: " 10 const before = true;\n-11 const label = 'old';\n+11 const label = 'new';\n 12 return label;",
  } });
  assert.match(plain(row, 140), /BEFORE\s+│ AFTER/);
  assert.ok(row.render(140).every((line) => visibleWidth(line) <= 140));
  assert.doesNotMatch(plain(row, 90), /BEFORE/);
});

test("panel: width limits hold at any width and collapsed panels cap at 24 rows", () => {
  const rows = Array.from({ length: 40 }, (_, i) => ({ sign: "+", number: i + 1, text: "abc".repeat(25) }));
  const panel = new DiffPanel("sample.ts", rows, false, theme);
  assert.ok(panel.render(28).length <= 24);
  for (const width of [1, 2, 8, 28, 90]) {
    assert.ok(panel.render(width).every((line) => visibleWidth(line) <= width), `overflow at ${width}`);
  }
});

test("unrelated tools and unknown tools pass through", () => {
  let resolver;
  extension({ registerToolRenderer: (r) => { resolver = r; }, getSettings: () => ({ cleanUi: { bash: true, editWrite: true } }), on() {} });
  assert.equal(resolver("mcp__x", () => undefined), undefined);
  const read = { renderCall() {} };
  assert.equal(resolver("read", () => read), read);
});

test("edit/write wrappers compose with another resolver's renderers without throwing", () => {
  const { wrapEdit } = definitionsWrappers;
  const foreign = {
    renderCall: () => new tui.Text("foreign call", 0, 0),
    renderResult: () => new tui.Text("foreign result", 0, 0),
  };
  const row = new pi.ToolExecutionComponent("edit", "t", { path: "a.ts", edits: [] }, { showImages: false },
    wrapEdit(foreign), { requestRender() {} }, "/tmp");
  row.updateResult({ content: [{ type: "text", text: "ok" }], details: { diff: "+1 x" } });
  const text = plain(row);
  assert.match(text, /foreign call/, "foreign call renderer kept, not replaced by Pi's text fallback");
  assert.match(text, /foreign result/);
});

test("write: streaming call without content yet shows no error; a finished call without content does", () => {
  const streaming = make(all, "write", { path: "a.ts" });
  assert.doesNotMatch(plain(streaming), /invalid content/);
  streaming.setArgsComplete();
  assert.match(plain(streaming), /invalid content/);
});
