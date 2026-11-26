import {
  getLanguageFromPath,
  highlightCode,
  type Theme,
  type ToolRenderers,
} from "@earendil-works/pi-coding-agent";
import {
  Container,
  Spacer,
  Text,
  stripTerminalSequences,
  truncateToWidth,
  visibleWidth,
  wrapTextWithAnsi,
} from "@earendil-works/pi-tui";


type DiffRow = { sign: "+" | "-" | " "; number: number; text: string };
type PanelSlot = { path: string; source: string; expanded: boolean; panel: DiffPanel };
type PanelCacheEntry = { width: number; style: string; lines: string[]; bytes: number };
const MAX_COLLAPSED_ROWS = 24;
const CACHE_BYTES = 4 * 1024 * 1024;
const CACHE_PANELS = 512;
const PANEL_SLOT = Symbol("edit-write-renderer.panel");
const panelCache = new Map<DiffPanel, PanelCacheEntry>();
let cachedBytes = 0;
const styleColors = ["muted", "toolDiffAdded", "toolDiffRemoved", "toolDiffContext", "mdCodeBlock",
  "syntaxComment", "syntaxKeyword", "syntaxFunction", "syntaxVariable", "syntaxString",
  "syntaxNumber", "syntaxType", "syntaxOperator", "syntaxPunctuation"] as const;

function dropCached(panel: DiffPanel): void {
  cachedBytes -= panelCache.get(panel)?.bytes ?? 0;
  panelCache.delete(panel);
}

function panelStyle(theme: Theme, hint: string): string {
  return styleColors.map(color => theme.getFgAnsi(color)).join("|") + theme.getBgAnsi("toolSuccessBg") + hint;
}


function value(args: unknown, key: string): string | undefined {
  const field = (args as Record<string, unknown> | undefined)?.[key];
  return typeof field === "string" ? field : undefined;
}

function pathOf(args: unknown): string {
  return value(args, "path") ?? value(args, "file_path") ?? "";
}

function clean(text: string): string {
  return stripTerminalSequences(text).replace(/\r\n?/g, "\n")
    .replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, "").replace(/\t/g, "    ");
}

function parseDiff(diff: string): DiffRow[] {
  const rows: DiffRow[] = [];
  for (const line of clean(diff).split("\n")) {
    const match = /^([+ -])\s*(\d+) (.*)$/.exec(line);
    if (match) rows.push({ sign: match[1] as DiffRow["sign"], number: Number(match[2]), text: match[3] });
  }
  return rows;
}

function writeRows(content: string): DiffRow[] {
  if (!content) return [];
  return clean(content).replace(/\n$/, "").split("\n")
    .map((text, index) => ({ sign: "+", number: index + 1, text }));
}

function rowBackground(theme: Theme, sign: DiffRow["sign"]): string {
  if (sign === " ") return "";
  const fg = /38;2;(\d+);(\d+);(\d+)/.exec(theme.getFgAnsi(sign === "+" ? "toolDiffAdded" : "toolDiffRemoved"));
  const bg = /48;2;(\d+);(\d+);(\d+)/.exec(theme.getBgAnsi("toolSuccessBg"));
  if (!fg || !bg) return ""; // 256-color terminals still get colored +/- markers.
  const channels = [1, 2, 3].map(i => Math.round(Number(bg[i]) * .82 + Number(fg[i]) * .18));
  return `\x1b[48;2;${channels.join(";")}m`;
}

export class DiffPanel {
  readonly path: string;
  readonly rows: DiffRow[];
  readonly expanded: boolean;
  readonly theme: Theme;
  readonly sourceLength: number;
  readonly kind: "edit" | "write";
  readonly hint: string;

  constructor(path: string, rows: DiffRow[], expanded: boolean, theme: Theme, sourceLength = 0,
    kind: "edit" | "write" = "write", hint = "to expand") {
    this.path = path;
    this.rows = rows;
    this.expanded = expanded;
    this.theme = theme;
    this.sourceLength = sourceLength;
    this.kind = kind;
    this.hint = hint;
  }

  invalidate(): void {}

  render(width: number): string[] {
    if (width < 1) return [];
    const { rows, theme } = this;
    const style = panelStyle(theme, this.hint);
    const cached = panelCache.get(this);
    if (cached && cached.width === width && cached.style === style) {
      panelCache.delete(this);
      panelCache.set(this, cached);
      return cached.lines;
    }
    if (cached) dropCached(this);
    const output = this.renderSplit(width) ?? this.renderUnified(width);
    // Count keys/source and formatted ANSI lines; never retain oversized layouts.
    const bytes = 2 * (this.sourceLength + this.path.length + style.length
      + output.reduce((sum, line) => sum + line.length, 0));
    if (bytes <= CACHE_BYTES) {
      while (panelCache.size && (cachedBytes + bytes > CACHE_BYTES || panelCache.size >= CACHE_PANELS)) {
        dropCached(panelCache.keys().next().value!);
      }
      panelCache.set(this, { width, style, lines: output, bytes });
      cachedBytes += bytes;
    }
    return output;
  }

  private renderUnified(width: number): string[] {
    const { rows, theme } = this;
    if (!rows.length) return [theme.fg("muted", "No changes")];
    const numberWidth = Math.max(2, String(rows[rows.length - 1]?.number ?? 0).length);
    // Collapsed view needs only a prefix, not syntax highlighting a huge file.
    const source = this.expanded ? rows : rows.slice(0, MAX_COLLAPSED_ROWS);
    const text = source.map(row => row.text).join("\n");
    const highlighted = text.length <= 100_000
      ? highlightCode(text, getLanguageFromPath(this.path))
      : source.map(row => row.text);
    const output: string[] = [];
    let omitted = false;
    for (let i = 0; i < rows.length; i++) {
      if (!this.expanded && output.length >= MAX_COLLAPSED_ROWS - 1) {
        omitted = true;
        break;
      }
      const row = rows[i];
      const sign = row.sign === " " ? theme.fg("toolDiffContext", " ") : theme.fg(row.sign === "+" ? "toolDiffAdded" : "toolDiffRemoved", row.sign);
      const gutter = theme.fg("muted", String(row.number).padStart(numberWidth) + " │ ");
      const body = i < highlighted.length ? highlighted[i] : row.text;
      const wrapped = wrapTextWithAnsi(`${gutter}${sign} ${body}`, width);
      const background = this.kind === "write" ? "" : rowBackground(theme, row.sign);
      for (const segment of wrapped) {
        if (!this.expanded && output.length >= MAX_COLLAPSED_ROWS - 1) {
          omitted = true;
          break;
        }
        output.push(background ? `${background}${segment}${" ".repeat(Math.max(0, width - visibleWidth(segment)))}\x1b[49m` : segment);
      }
    }
    if (!this.expanded && omitted) {
      output.push(theme.fg("muted", truncateToWidth(`… ${rows.length} total lines · ${this.hint}`, width)));
    }
    return output;
  }

  private renderSplit(width: number): string[] | undefined {
    if (this.kind !== "edit" || width < 110 || !this.rows.length) return;
    const { rows, theme } = this;
    const numberWidth = rows.reduce((max, row) => Math.max(max, String(row.number).length), 2);
    const leftWidth = Math.floor((width - 3) / 2);
    const rightWidth = width - 3 - leftWidth;
    const codeWidth = leftWidth - numberWidth - 5;
    // Side-by-side only if every code line fits; otherwise keep full unified diff.
    if (rows.some(row => visibleWidth(row.text) > codeWidth)) return;

    const pairs: Array<[DiffRow | undefined, DiffRow | undefined]> = [];
    for (let i = 0; i < rows.length;) {
      if (rows[i].sign === " ") {
        pairs.push([rows[i], rows[i]]);
        i++;
        continue;
      }
      const removed: DiffRow[] = [];
      const added: DiffRow[] = [];
      while (rows[i]?.sign === "-") removed.push(rows[i++]);
      while (rows[i]?.sign === "+") added.push(rows[i++]);
      for (let j = 0; j < Math.max(removed.length, added.length); j++) {
        pairs.push([removed[j], added[j]]);
      }
    }
    const shown = this.expanded ? pairs : pairs.slice(0, MAX_COLLAPSED_ROWS - 2);
    const colorSide = (side: 0 | 1): string[] => {
      const text = shown.map(pair => pair[side]?.text ?? "").join("\n");
      return text.length <= 100_000
        ? highlightCode(text, getLanguageFromPath(this.path))
        : shown.map(pair => pair[side]?.text ?? "");
    };
    const left = colorSide(0);
    const right = colorSide(1);
    const half = (row: DiffRow | undefined, body: string, halfWidth: number): string => {
      if (!row) return " ".repeat(halfWidth);
      const sign = theme.fg(row.sign === "+" ? "toolDiffAdded" : row.sign === "-" ? "toolDiffRemoved" : "toolDiffContext", row.sign);
      const text = `${theme.fg("muted", String(row.number).padStart(numberWidth) + " │ ")}${sign} ${body}`;
      const padding = " ".repeat(Math.max(0, halfWidth - visibleWidth(text)));
      const background = rowBackground(theme, row.sign);
      return background ? `${background}${text}${padding}\x1b[49m` : text + padding;
    };
    const divider = theme.fg("dim", " │ ");
    const header = theme.fg("muted", "BEFORE".padEnd(leftWidth) + " │ " + "AFTER");
    const output = [header];
    for (let i = 0; i < shown.length; i++) {
      output.push(half(shown[i][0], left[i] ?? "", leftWidth) + divider
        + half(shown[i][1], right[i] ?? "", rightWidth));
    }
    if (!this.expanded && shown.length < pairs.length) {
      output.push(theme.fg("muted", truncateToWidth(`… ${pairs.length} total rows · ${this.hint}`, width)));
    }
    return output;
  }
}

function getPanel(state: Record<string | symbol, unknown>, path: string, source: string,
  expanded: boolean, theme: Theme, kind: "edit" | "write", hint: string): DiffPanel {
  const slot = state[PANEL_SLOT] as (PanelSlot & { kind: string }) | undefined;
  if (slot?.path === path && slot.source === source && slot.expanded === expanded && slot.kind === kind) {
    return slot.panel;
  }
  if (slot) dropCached(slot.panel);
  const rows = kind === "edit" ? parseDiff(source) : writeRows(source);
  const panel = new DiffPanel(path, rows, expanded, theme, source.length, kind, hint);
  state[PANEL_SLOT] = { path, source, expanded, kind, panel };
  return panel;
}

type Context = Parameters<NonNullable<ToolRenderers["renderCall"]>>[2];

/** Swap the native edit body for the numbered panel once a diff exists. Pending and error displays stay native. */
function replaceEditPreview(component: any, theme: Theme, context: Context, resultDiff?: string): void {
  // Only Pi's own edit call component (a Box carrying `preview`) is rewritten; another resolver's output is left alone.
  if (typeof component?.clear !== "function" || typeof component.addChild !== "function" || !("preview" in component)) return;
  const diff = resultDiff ?? (component?.preview && !("error" in component.preview) ? component.preview.diff : undefined);
  if (typeof diff !== "string") return;
  const path = pathOf(context.args);
  component.clear();
  component.addChild(new Text(`${theme.fg("toolTitle", theme.bold("edit"))} ${theme.fg("muted", path)}`, 0, 0));
  component.addChild(new Spacer(1));
  component.addChild(getPanel(context.state, path, diff, context.expanded, theme, "edit",
    context.keyHint("app.tools.expand", "to expand")));
}

export function wrapEdit(base: ToolRenderers): ToolRenderers {
  const { renderCall, renderResult } = base;
  return {
    ...base,
    renderCall: renderCall && ((args, theme, context) => {
      const component = renderCall(args, theme, context);
      replaceEditPreview(component, theme, context);
      return component;
    }),
    renderResult: renderResult && ((result, options, theme, context) => {
      const component = renderResult(result, options, theme, context);
      if (!context.isError) {
        replaceEditPreview(context.state.callComponent, theme, context, (result.details as { diff?: unknown })?.diff as string | undefined);
      }
      return component;
    }),
  };
}

export function wrapWrite(base: ToolRenderers): ToolRenderers {
  return {
    ...base,
    renderCall(args, theme, context) {
      const container = new Container();
      container.addChild(new Text(`${theme.fg("toolTitle", theme.bold("write"))} ${theme.fg("muted", pathOf(args))}`, 0, 0));
      const content = value(args, "content");
      // While arguments stream, content may not exist yet; Pi's own write row shows nothing then too.
      if (content === undefined && context.argsComplete) {
        container.addChild(new Text(theme.fg("error", "[invalid content arg - expected string]"), 0, 0));
      } else if (content) {
        container.addChild(new Spacer(1));
        container.addChild(getPanel(context.state, pathOf(args), content, context.expanded, theme, "write",
          context.keyHint("app.tools.expand", "to expand")));
      }
      return container;
    },
  };
}

export function clearPanelCache(): void {
  panelCache.clear();
  cachedBytes = 0;
}
