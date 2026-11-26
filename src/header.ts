import {
  CustomEditor,
  VERSION,
  rawKeyHint,
  type ExtensionAPI,
  type ExtensionContext,
  type KeybindingsManager,
  type Theme,
  type ThemeColor,
} from "@earendil-works/pi-coding-agent";
import type { EditorTheme, TUI } from "@earendil-works/pi-tui";
import { rgbColor, stripTerminalSequences, truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import { footerStatuses } from "./footer.ts";

function thinkingColor(level: string): ThemeColor {
  switch (level.toLowerCase()) {
    case "minimal": return "thinkingMinimal";
    case "low": return "thinkingLow";
    case "medium": return "thinkingMedium";
    case "high": return "thinkingHigh";
    case "xhigh": return "thinkingXhigh";
    case "max": return "thinkingMax";
    default: return "muted";
  }
}

export function providerLabel(provider: string | undefined): string {
  if (!provider) return "Unknown";
  return ({
    anthropic: "Anthropic",
    gemini: "Google",
    google: "Google",
    ollama: "Ollama",
    openai: "OpenAI",
  } as Record<string, string>)[provider]
    ?? provider.replace(/[-_]/g, " ").replace(/\b\w/g, (char) => char.toUpperCase());
}

/** Add right-aligned metadata without discarding Pi's left-side working indicator. */
export function fitEditorTopBorder(
  current: string,
  label: string,
  width: number,
  border: (text: string) => string,
): string {
  if (width <= 0) return "";
  if (width < 5) return border("─".repeat(width));

  const fittedLabel = truncateToWidth(label, width - 5, "");
  if (!fittedLabel) return truncateToWidth(current, width, "");
  const suffix = ` ${fittedLabel} ${border("─")}`;
  const prefixWidth = Math.max(0, width - visibleWidth(suffix));
  return `${truncateToWidth(current, prefixWidth, "")}${suffix}`;
}

class CleanEditor extends CustomEditor {
  constructor(
    tui: TUI,
    theme: EditorTheme,
    keybindings: KeybindingsManager,
    private readonly ctx: ExtensionContext,
    private readonly pi: ExtensionAPI,
  ) {
    super(tui, theme, keybindings, { paddingX: 2, embedWorkingStatus: true });
  }

  override setWorkingStatusIndicator(indicator: Parameters<CustomEditor["setWorkingStatusIndicator"]>[0]): void {
    // Keep Pi's animation and lifecycle, but collapse the verbose status to one stable label.
    const ui = this.ctx.ui;
    super.setWorkingStatusIndicator(indicator && new Proxy(indicator, {
      get(target, property) {
        if (property === "renderInBorder" || property === "renderSpinnerInBorder") {
          return (width: number) => {
            const spinner = stripTerminalSequences(target.renderSpinnerInBorder(width));
            const text = property === "renderInBorder" ? `${spinner}${spinner ? " " : ""}working` : spinner;
            return ui.theme.fg("text", truncateToWidth(text, width, ""));
          };
        }
        return Reflect.get(target, property, target);
      },
    }));
  }

  override setPaddingX(padding: number): void {
    super.setPaddingX(Math.max(2, padding));
  }

  override render(width: number): string[] {
    const theme = this.ctx.ui.theme;
    const shellMode = this.getText().trimStart().startsWith("!");
    const frameColor: ThemeColor = shellMode ? "success" : "muted";
    this.borderColor = (text) => theme.fg(frameColor, text);

    const lines = super.render(width);
    if (lines.length === 0) return lines;

    if (lines.length > 2 && width >= 5) {
      lines[1] = `${theme.fg("text", "❯")} ${lines[1]?.slice(2) ?? ""}`;
    }

    const thinking = this.pi.getThinkingLevel();
    const parts = [
      theme.fg("accent", this.ctx.model?.id ?? "no-model"),
      theme.fg("text", providerLabel(this.ctx.model?.provider)),
      thinking !== "off" ? theme.fg(thinkingColor(thinking), thinking) : "",
      ...footerStatuses.map((status) => theme.fg("muted", status)),
    ].filter(Boolean);
    const label = parts.join(theme.fg("borderMuted", "──"));
    lines[0] = fitEditorTopBorder(lines[0] ?? "", label, width, this.borderColor);
    return lines;
  }
}

/** A 4×4 pixel mark (two columns per pixel) beside the app name and two fixed key hints. */
export function buildHeader(theme: Theme): string[] {
  const coral = (text: string) => theme.style(text, { fg: rgbColor(239, 143, 130) });
  const blue = (text: string) => theme.style(text, { fg: rgbColor(77, 155, 184) });
  const gold = (text: string) => theme.style(text, { fg: rgbColor(239, 192, 90) });
  const hints = [rawKeyHint("/", "for commands"), rawKeyHint("!", "to run bash")].join(theme.fg("dim", " · "));

  return [
    "",
    `  ${coral("██████")}    ${theme.bold(theme.fg("text", "pi"))}${theme.fg("dim", ` v${VERSION}`)}`,
    `  ${blue("██")}  ${coral("██")}    ${hints}`,
    `  ${blue("████")}  ${gold("██")}`,
    `  ${blue("██")}    ${gold("██")}`,
    "",
  ];
}

export function installHeader(ctx: ExtensionContext): void {
  ctx.ui.setHeader((_tui, theme) => ({
    render: (width: number) => buildHeader(theme).map((line) => truncateToWidth(line, width, "")),
    invalidate() {},
  }));
}

export function installEditor(ctx: ExtensionContext, pi: ExtensionAPI): void {
  ctx.ui.setEditorComponent((tui, theme, keybindings) => new CleanEditor(tui, theme, keybindings, ctx, pi));
}
