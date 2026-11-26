import type { Theme, ToolRenderers } from "@earendil-works/pi-coding-agent";
import { stripTerminalSequences, truncateToWidth, wrapTextWithAnsi, type Component } from "@earendil-works/pi-tui";

const MAX_ROWS = 5; // two leading + marker + two trailing visual command rows
const MAX_CACHED_BYTES = 4 * 1024 * 1024;

function clean(command: string): string {
  return stripTerminalSequences(command).replace(/\r\n?/g, "\n")
    .replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, "").replace(/\t/g, "    ");
}

export class BashCommandPreview {
  private command = "";
  private timeout: number | undefined;
  private expanded = false;
  private hint = "";
  private theme: Theme;
  private cache?: { width: number; style: string; lines: string[] };

  constructor(command: string, timeout: number | undefined, expanded: boolean, theme: Theme, hint: string) {
    this.theme = theme;
    this.update(command, timeout, expanded, theme, hint);
  }

  update(command: string, timeout: number | undefined, expanded: boolean, theme: Theme, hint: string): void {
    if (command !== this.command || timeout !== this.timeout || expanded !== this.expanded
      || theme !== this.theme || hint !== this.hint) {
      this.command = command;
      this.timeout = timeout;
      this.expanded = expanded;
      this.theme = theme;
      this.hint = hint;
      this.cache = undefined;
    }
  }

  invalidate(): void { this.cache = undefined; }

  render(width: number): string[] {
    if (width < 1) return [];
    const theme = this.theme;
    const style = ["toolTitle", "text", "muted"].map(color => theme.getFgAnsi(color as any)).join("|");
    if (this.cache?.width === width && this.cache.style === style) return this.cache.lines;

    const suffix = this.timeout ? theme.fg("muted", ` (timeout ${this.timeout}s)`) : "";
    const title = truncateToWidth(theme.fg("toolTitle", theme.bold("bash")) + suffix, width);
    const command = clean(this.command);
    const visualLines = `$ ${command}`.split("\n").flatMap(line => wrapTextWithAnsi(theme.fg("text", line), width));
    const hidden = visualLines.length - 4;
    const body = this.expanded || visualLines.length <= MAX_ROWS ? visualLines : [
      ...visualLines.slice(0, 2),
      theme.fg("muted", truncateToWidth(`… ${hidden} middle visual ${hidden === 1 ? "row" : "rows"} hidden · ${this.hint}`, width)),
      ...visualLines.slice(-2),
    ];
    const lines = [title, ...body];
    if (2 * (command.length + lines.reduce((sum, line) => sum + line.length, 0)) <= MAX_CACHED_BYTES) {
      this.cache = { width, style, lines };
    }
    return lines;
  }
}

class DimBashOutput {
  original: Component;
  private theme: Theme;
  private cache?: { width: number; color: string; lines: string[] };

  constructor(original: Component, theme: Theme) {
    this.original = original;
    this.theme = theme;
  }

  update(original: Component, theme: Theme): void {
    this.original = original;
    this.theme = theme;
    this.cache = undefined;
  }

  invalidate(): void {
    this.original.invalidate?.();
    this.cache = undefined;
  }

  render(width: number): string[] {
    const from = this.theme.getFgAnsi("toolOutput");
    const to = this.theme.getFgAnsi("dim");
    const color = from + "|" + to;
    if (this.cache?.width === width && this.cache.color === color) return this.cache.lines;
    const lines = this.original.render(width).map(line => (from ? line.replaceAll(from, to) : line));
    this.cache = { width, color, lines };
    return lines;
  }
}

/** Change Bash presentation only. Pi's native renderers still run, so timers, truncation notes and errors stay intact. */
export function wrapBash(base: ToolRenderers): ToolRenderers {
  const { renderCall, renderResult } = base;
  return {
    ...base,
    renderCall: renderCall && ((rawArgs, theme, context) => {
      const args = rawArgs as { command?: unknown; timeout?: unknown };
      const nativeLast = context.lastComponent instanceof BashCommandPreview ? undefined : context.lastComponent;
      const native = renderCall(rawArgs, theme, { ...context, lastComponent: nativeLast });
      if (typeof args?.command !== "string") return native;
      const timeout = typeof args.timeout === "number" ? args.timeout : undefined;
      const hint = context.keyHint("app.tools.expand", "to expand");
      const component = context.lastComponent instanceof BashCommandPreview
        ? context.lastComponent
        : new BashCommandPreview(args.command, timeout, context.expanded, theme, hint);
      component.update(args.command, timeout, context.expanded, theme, hint);
      return component as unknown as Component;
    }),
    renderResult: renderResult && ((result, options, theme, context) => {
      const previous = context.lastComponent instanceof DimBashOutput ? context.lastComponent : undefined;
      const original = renderResult(result, options, theme, {
        ...context, lastComponent: previous?.original ?? context.lastComponent,
      });
      if (context.isError) return original;
      const component = previous ?? new DimBashOutput(original, theme);
      component.update(original, theme);
      return component as unknown as Component;
    }),
  };
}
