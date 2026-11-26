import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { wrapBash } from "./src/bash.ts";
import { clearPanelCache, wrapEdit, wrapWrite } from "./src/edit-write.ts";
import { installFooter, stopFooter } from "./src/footer.ts";
import { installEditor, installHeader } from "./src/header.ts";

export type CleanUiConfig = {
  header: boolean;
  editor: boolean;
  footer: boolean;
  bash: boolean;
  editWrite: boolean;
};

const DEFAULTS: CleanUiConfig = { header: true, editor: true, footer: true, bash: false, editWrite: false };

/** Read the `cleanUi` settings key. Anything that is not a boolean keeps its default. */
export function readConfig(settings: unknown): CleanUiConfig {
  const raw = (settings as { cleanUi?: unknown } | undefined)?.cleanUi;
  const config = { ...DEFAULTS };
  if (raw && typeof raw === "object") {
    for (const key of Object.keys(DEFAULTS) as Array<keyof CleanUiConfig>) {
      const value = (raw as Record<string, unknown>)[key];
      if (typeof value === "boolean") config[key] = value;
    }
  }
  return config;
}

export default function (pi: ExtensionAPI): void {
  const config = (): CleanUiConfig => {
    try {
      return readConfig(pi.getSettings());
    } catch {
      return DEFAULTS;
    }
  };

  // Registered at load so resumed rows, drawn before session_start, use it too.
  pi.registerToolRenderer((toolName, next) => {
    const base = next();
    if (!base) return base;
    const { bash, editWrite } = config();
    if (toolName === "bash" && bash) return wrapBash(base);
    if (toolName === "edit" && editWrite) return wrapEdit(base);
    if (toolName === "write" && editWrite) return wrapWrite(base);
    return base;
  });

  pi.on("session_start", async (_event, ctx) => {
    if (!ctx.hasUI) return;
    const { header, editor, footer } = config();
    if (header) installHeader(ctx);
    if (editor) installEditor(ctx, pi);
    if (footer) installFooter(ctx, pi, { withoutEditor: !editor });
  });

  pi.on("session_shutdown", async () => {
    stopFooter();
    clearPanelCache();
  });
}
