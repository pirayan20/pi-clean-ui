import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { truncateToWidth, visibleWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";

/** Extension statuses the footer collected on its last render; the editor frame shows them. */
export let footerStatuses: string[] = [];

export interface GitInfo {
  branch?: string;
  ahead: number;
  behind: number;
  changed: number;
  insertions: number;
  deletions: number;
  conflicted: number;
  untracked: number;
  stashed: boolean;
  modified: number;
  staged: number;
  renamed: number;
  deleted: number;
  typechanged: number;
}

function emptyGitInfo(): GitInfo {
  return {
    ahead: 0, behind: 0, changed: 0, insertions: 0, deletions: 0, conflicted: 0, untracked: 0,
    stashed: false, modified: 0, staged: 0, renamed: 0, deleted: 0, typechanged: 0,
  };
}

function sumMatches(text: string, pattern: RegExp): number {
  return [...text.matchAll(pattern)].reduce((sum, match) => sum + Number(match[1]), 0);
}

export function parseShortstat(text: string): Pick<GitInfo, "changed" | "insertions" | "deletions"> {
  return {
    changed: sumMatches(text, /(\d+) files? changed/g),
    insertions: sumMatches(text, /(\d+) insertion/g),
    deletions: sumMatches(text, /(\d+) deletion/g),
  };
}

/** Parse `git status --porcelain=2 --branch`. */
export function parseGitStatus(stdout: string, stashed: boolean): GitInfo {
  const status = emptyGitInfo();
  status.stashed = stashed;

  for (const line of stdout.split(/\r?\n/)) {
    if (!line) continue;
    if (line.startsWith("# branch.head ")) {
      const branch = line.slice("# branch.head ".length).trim();
      status.branch = branch && branch !== "(detached)" ? branch : undefined;
      continue;
    }
    if (line.startsWith("# branch.ab ")) {
      const match = line.match(/\+(\d+)\s+-(\d+)/);
      if (match) {
        status.ahead = Number(match[1]);
        status.behind = Number(match[2]);
      }
      continue;
    }
    if (line.startsWith("#") || line.startsWith("! ")) continue;

    status.changed += 1;
    if (line.startsWith("? ")) {
      status.untracked += 1;
      continue;
    }
    if (line.startsWith("u ")) {
      status.conflicted += 1;
      continue;
    }
    if (!(line.startsWith("1 ") || line.startsWith("2 "))) continue;

    const xy = line.split(" ")[1] ?? "..";
    const x = xy[0] ?? ".";
    const y = xy[1] ?? ".";

    if (x === "R") status.renamed += 1;
    else if (x === "D") status.deleted += 1;
    else if (x === "T") status.typechanged += 1;
    else if (x !== "." && x !== " ") status.staged += 1;

    if (y === "M") status.modified += 1;
    else if (y === "D") status.deleted += 1;
    else if (y === "T") status.typechanged += 1;
  }

  return status;
}

export function formatGitStatusIcons(status: GitInfo): string {
  const flags = [
    status.conflicted > 0 ? "=" : "",
    status.stashed ? "$" : "",
    status.deleted > 0 ? "✘" : "",
    status.renamed > 0 ? "»" : "",
    status.modified > 0 ? "!" : "",
    status.typechanged > 0 ? "T" : "",
    status.staged > 0 ? "+" : "",
    status.untracked > 0 ? "?" : "",
  ].join("");
  const aheadBehind = status.ahead > 0 && status.behind > 0 ? "⇕"
    : status.ahead > 0 ? "↑"
      : status.behind > 0 ? "↓" : "";
  return flags || aheadBehind ? `[${flags}${aheadBehind}]` : "";
}

/** Left and right on one line when both fit; otherwise wrap the left and put the right below. */
export function composeFooterLines(width: number, left: string, right: string): string[] {
  if (width <= 0) return [""];
  if (!right) return wrapTextWithAnsi(left, width);

  const fittedRight = truncateToWidth(right, width, "");
  const rightWidth = visibleWidth(fittedRight);
  const leftWidth = visibleWidth(left);
  if (leftWidth + 1 + rightWidth <= width) {
    return [`${left}${" ".repeat(Math.max(1, width - leftWidth - rightWidth))}${fittedRight}`];
  }
  return [...wrapTextWithAnsi(left, width), truncateToWidth(` ${fittedRight}`, width, "")];
}

/** Shave the branch name char by char (trailing "…") so the footer stays one line. */
export function fitBranch(branch: string, leftWidth: number, budget: number): string {
  const overflow = leftWidth - budget;
  if (overflow <= 0) return branch;
  return truncateToWidth(branch, visibleWidth(branch) - overflow, "…");
}

export function formatTokenCount(n: number): string {
  if (n < 1000) return `${n}`;
  if (n < 10000) return `${(n / 1000).toFixed(1)}k`;
  if (n < 1000000) return `${Math.round(n / 1000)}k`;
  return `${(n / 1000000).toFixed(1)}M`;
}

function contextBar(percent: number | null, width: number, theme: any): string {
  const value = percent ?? 0;
  const filled = value > 0 ? Math.max(1, Math.round(Math.min(1, value / 100) * width)) : 0;
  const label = percent === null ? "?" : `${Math.round(percent)}%`;
  return theme.fg("success", "━".repeat(filled))
    + theme.fg("dim", "━".repeat(Math.max(0, width - filled)))
    + " "
    + theme.fg("success", label);
}

let generation = 0;
let timer: ReturnType<typeof setInterval> | undefined;

/** Stop polling Git. A refresh already queued for an older session sees a newer generation and returns. */
export function stopFooter(): void {
  generation += 1;
  if (timer) clearInterval(timer);
  timer = undefined;
  footerStatuses = [];
}

export function installFooter(ctx: ExtensionContext, pi: ExtensionAPI, options: { withoutEditor: boolean }): void {
  stopFooter();
  const mine = generation;
  const cwd = ctx.cwd;
  let gitInfo = emptyGitInfo();
  let requestRender = () => {};
  // Redraw only when Git state changed; nothing else repaints the footer while Pi is idle.
  const setGitInfo = (next: GitInfo) => {
    if (generation !== mine || JSON.stringify(next) === JSON.stringify(gitInfo)) return;
    gitInfo = next;
    requestRender();
  };

  const refresh = async () => {
    const git = (args: string[], timeout: number) => pi.exec("git", args, { cwd, timeout });
    try {
      const [status, stash, unstaged, staged] = await Promise.all([
        git(["--no-optional-locks", "status", "--porcelain=2", "--branch"], 3000),
        git(["rev-parse", "--verify", "--quiet", "refs/stash"], 3000),
        git(["--no-optional-locks", "diff", "--shortstat"], 5000),
        git(["--no-optional-locks", "diff", "--cached", "--shortstat"], 5000),
      ]);
      if (generation !== mine) return;
      if (status.code !== 0) {
        setGitInfo(emptyGitInfo());
        return;
      }
      const next = parseGitStatus(status.stdout, stash.code === 0 && stash.stdout.trim().length > 0);
      const diff = parseShortstat(`${unstaged.stdout}\n${staged.stdout}`);
      setGitInfo({ ...next, changed: Math.max(next.changed, diff.changed), insertions: diff.insertions, deletions: diff.deletions });
    } catch {
      setGitInfo(emptyGitInfo());
    }
  };

  ctx.ui.setFooter((tui, theme, footerData) => {
    requestRender = () => tui.requestRender();
    const unsubscribe = footerData.onBranchChange(() => {
      if (generation !== mine) return;
      void refresh().then(() => tui.requestRender());
    });

    return {
      dispose() {
        unsubscribe();
        if (generation === mine) stopFooter();
      },
      invalidate() {},
      render(width: number): string[] {
        if (generation !== mine) return [""];
        const branch = gitInfo.branch ?? footerData.getGitBranch() ?? undefined;
        const usage = ctx.getContextUsage();
        const percent = usage?.percent ?? null;
        const contextWindow = usage?.contextWindow ?? ctx.model?.contextWindow ?? 0;
        const dir = cwd.split(/[\\/]/).pop() || cwd;

        const statuses = [...footerData.getExtensionStatuses().entries()]
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([, text]) => text);
        footerStatuses = statuses;

        const buildLeft = (branchLabel?: string): string => {
          const parts = [theme.fg("text", `󰝰 ${dir}`)];
          if (branchLabel === "detached") parts.push(theme.fg("dim", " on "), theme.fg("warning", " detached"));
          else if (branchLabel) parts.push(theme.fg("dim", " on "), theme.fg("accent", ` ${branchLabel}`));
          const icons = formatGitStatusIcons(gitInfo);
          if (icons) parts.push(theme.fg("warning", ` ${icons}`));
          if (gitInfo.changed > 0) {
            parts.push(" ", theme.fg("warning", `${gitInfo.changed}Δ`));
            if (gitInfo.insertions > 0) parts.push(theme.fg("success", `+${gitInfo.insertions}`));
            if (gitInfo.deletions > 0) parts.push(theme.fg("error", `-${gitInfo.deletions}`));
          }
          if (options.withoutEditor && statuses.length) parts.push(theme.fg("dim", " | "), statuses.join(theme.fg("dim", " | ")));
          return ` ${parts.join("")}`;
        };

        let right = "";
        if (contextWindow > 0) {
          const tokens = usage?.tokens ?? (percent !== null ? (contextWindow * percent) / 100 : null);
          const used = tokens === null ? "?" : formatTokenCount(Math.round(tokens));
          right = `${theme.fg("dim", `${used}/${formatTokenCount(contextWindow)}`)} ${contextBar(percent, 20, theme)}`;
        }
        // Without the editor frame, the footer is the only place left to show the model.
        if (options.withoutEditor && ctx.model) right = [right, theme.fg("accent", ctx.model.id)].filter(Boolean).join("  ");

        // Keep the footer on one line: shave the branch name first, then truncate whatever still overflows.
        const budget = Math.max(0, width - visibleWidth(right) - 1);
        let left = buildLeft(branch);
        if (branch && branch !== "detached") {
          const fitted = fitBranch(branch, visibleWidth(left), budget);
          if (fitted !== branch) left = buildLeft(fitted);
        }
        return [...composeFooterLines(width, truncateToWidth(left, budget, "…"), right), ""];
      },
    };
  });

  void refresh();
  timer = setInterval(() => {
    if (generation === mine) void refresh();
  }, 5000);
  timer.unref?.();
}
