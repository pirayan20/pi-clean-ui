// Test-only extension: a scripted "model" that drives real bash, write and edit tool calls so the
// display can be checked against actual tool execution. Not part of the published package.
import { fauxAssistantMessage, fauxProvider, fauxText, fauxToolCall } from "@earendil-works/pi-ai";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

const SCRIPT = [
  fauxToolCall("bash", { command: "echo start\nls\ngit status --short\necho fourth\necho fifth\nwc -l src/greet.ts\necho end", timeout: 30 }),
  fauxToolCall("write", { path: "src/config.ts", content: Array.from({ length: 30 }, (_, i) => `export const option${i + 1} = ${i + 1};`).join("\n") + "\n" }),
  fauxToolCall("edit", { path: "src/greet.ts", edits: [{ oldText: "Hello", newText: "Hi there" }] }),
  fauxToolCall("edit", { path: "src/greet.ts", edits: [{ oldText: "not in the file", newText: "x" }] }),
  fauxToolCall("bash", { command: "cat src/greet.ts && exit 3" }),
];

export default function (pi: ExtensionAPI) {
  const faux = fauxProvider({ provider: "scripted", models: [{ id: "demo-model", contextWindow: 200000 }], tokensPerSecond: 400 });
  faux.setResponses([
    ...SCRIPT.map((call) => fauxAssistantMessage(call, { stopReason: "toolUse" })),
    fauxAssistantMessage(fauxText("Done: ran bash, wrote src/config.ts and edited src/greet.ts.")),
  ]);
  pi.registerProvider(faux.provider);
}
