// Render a `tmux capture-pane -e -p` dump (the real terminal cells) as an HTML page for a headless-browser screenshot.
// Usage: node ansi-to-html.mjs <capture.ansi> <out.html> [title]
import { readFileSync, writeFileSync } from "node:fs";

const [input, output, title = ""] = process.argv.slice(2);
const base16 = ["#1e1e1e", "#cd3131", "#0dbc79", "#e5e510", "#2472c8", "#bc3fbc", "#11a8cd", "#e5e5e5",
  "#666666", "#f14c4c", "#23d18b", "#f5f543", "#3b8eea", "#d670d6", "#29b8db", "#ffffff"];
const xterm = (n) => {
  if (n < 16) return base16[n];
  if (n >= 232) { const v = 8 + (n - 232) * 10; return `rgb(${v},${v},${v})`; }
  const i = n - 16, c = (x) => (x ? 55 + x * 40 : 0);
  return `rgb(${c(Math.floor(i / 36))},${c(Math.floor(i / 6) % 6)},${c(i % 6)})`;
};
const escape = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

let state = {};
function apply(codes) {
  const p = codes.length ? codes.map(Number) : [0];
  for (let i = 0; i < p.length; i++) {
    const c = p[i];
    if (c === 0) state = {};
    else if (c === 1) state.bold = true;
    else if (c === 2) state.dim = true;
    else if (c === 3) state.italic = true;
    else if (c === 4) state.underline = true;
    else if (c === 7) state.inverse = true;
    else if (c === 9) state.strike = true;
    else if (c === 22) { state.bold = false; state.dim = false; }
    else if (c === 23) state.italic = false;
    else if (c === 24) state.underline = false;
    else if (c === 27) state.inverse = false;
    else if (c === 29) state.strike = false;
    else if (c >= 30 && c <= 37) state.fg = base16[c - 30];
    else if (c >= 90 && c <= 97) state.fg = base16[c - 82];
    else if (c === 39) state.fg = undefined;
    else if (c >= 40 && c <= 47) state.bg = base16[c - 40];
    else if (c >= 100 && c <= 107) state.bg = base16[c - 92];
    else if (c === 49) state.bg = undefined;
    else if (c === 38 || c === 48) {
      const key = c === 38 ? "fg" : "bg";
      if (p[i + 1] === 5) { state[key] = xterm(p[i + 2]); i += 2; }
      else if (p[i + 1] === 2) { state[key] = `rgb(${p[i + 2]},${p[i + 3]},${p[i + 4]})`; i += 4; }
    }
  }
}
function style() {
  let fg = state.fg, bg = state.bg;
  if (state.inverse) [fg, bg] = [bg ?? "var(--bg)", fg ?? "var(--fg)"];
  const css = [];
  if (fg) css.push(`color:${fg}`);
  if (bg) css.push(`background:${bg}`);
  if (state.bold) css.push("font-weight:bold");
  if (state.dim) css.push("opacity:.6");
  if (state.italic) css.push("font-style:italic");
  const lines = [state.underline && "underline", state.strike && "line-through"].filter(Boolean);
  if (lines.length) css.push(`text-decoration:${lines.join(" ")}`);
  return css.join(";");
}

let html = "";
for (const line of readFileSync(input, "utf8").replace(/\n$/, "").split("\n")) {
  let out = "";
  for (const part of line.split(/(\x1b\[[0-9;:]*[A-Za-z]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\))/)) {
    if (!part) continue;
    if (part.startsWith("\x1b[")) { if (part.endsWith("m")) apply(part.slice(2, -1).split(/[;:]/).filter((x) => x !== "")); continue; }
    if (part.startsWith("\x1b]")) continue;
    const css = style();
    out += css ? `<span style="${css}">${escape(part)}</span>` : escape(part);
  }
  html += `<div class="l">${out || " "}</div>`;
}

writeFileSync(output, `<!doctype html><meta charset="utf-8"><title>${escape(title)}</title><style>
:root{--bg:#1a1b26;--fg:#d4d4d4}
body{margin:0;background:var(--bg);color:var(--fg);font:14px/1.25 "JetBrainsMono Nerd Font Mono","Hack Nerd Font Mono",Menlo,monospace}
.t{padding:6px 12px;background:#000;color:#999;font:12px system-ui}
.s{padding:8px 12px}.l{white-space:pre;height:17.5px}
</style>${title ? `<div class="t">${escape(title)}</div>` : ""}<div class="s">${html}</div>`);
