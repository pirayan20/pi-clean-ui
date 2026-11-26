// Load this package's TypeScript against the Pi install on this machine, the way Pi itself loads extensions.
// Set PI_PACKAGE_DIR to a pi-coding-agent package directory to test against another install.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

function findPi() {
  const candidates = [process.env.PI_PACKAGE_DIR];
  const managed = join(homedir(), ".pi/agent/install");
  if (existsSync(join(managed, "current-version"))) {
    const version = readFileSync(join(managed, "current-version"), "utf8").trim();
    candidates.push(join(managed, "releases", version, "node_modules/@earendil-works/pi-coding-agent"));
  }
  try {
    candidates.push(join(execFileSync("npm", ["root", "-g"], { encoding: "utf8" }).trim(), "@earendil-works/pi-coding-agent"));
  } catch {}
  const found = candidates.find((dir) => dir && existsSync(join(dir, "package.json")));
  if (!found) throw new Error("Pi not found. Set PI_PACKAGE_DIR to the @earendil-works/pi-coding-agent package directory.");
  return realpathSync(found);
}

export const piRoot = findPi();
const require = createRequire(join(piRoot, "package.json"));
const { createJiti } = require("jiti");
const jiti = createJiti(import.meta.url, {
  alias: {
    "@earendil-works/pi-coding-agent": join(piRoot, "dist/index.js"),
    "@earendil-works/pi-tui": require.resolve("@earendil-works/pi-tui"),
  },
});

export const load = (path) => jiti.import(fileURLToPath(new URL(path, import.meta.url)));
export const pi = await import(join(piRoot, "dist/index.js"));
export const tui = await import(require.resolve("@earendil-works/pi-tui"));
export const piVersion = JSON.parse(readFileSync(join(piRoot, "package.json"), "utf8")).version;
pi.initTheme("dark", false);
export const { theme } = await import(join(piRoot, "dist/modes/interactive/theme/theme.js"));
export const keyHint = (_id, description) => `ctrl+o ${description}`;
export const packageRoot = dirname(dirname(fileURLToPath(import.meta.url)));
