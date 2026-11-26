# pi-clean-ui

A cleaner terminal UI for [Pi](https://pi.dev).

## Preview

<details open>
<summary>Screenshots: default look and opt-in tool display</summary>

<table>
<tr>
<td align="center" valign="top">
<a href="docs/images/default.png"><img src="docs/images/default.png" alt="Default look: banner, Pi's tool rows, editor frame and Git footer" width="320" /></a>
<br />
Default settings: banner, editor frame and Git footer, with Pi's own tool rows.
</td>
<td align="center" valign="top">
<a href="docs/images/tool-display.png"><img src="docs/images/tool-display.png" alt="Tool display on: folded Bash, numbered write, before/after edit" width="320" /></a>
<br />
With <code>"bash": true, "editWrite": true</code>: folded Bash, numbered write rows and a before/after edit view.
</td>
</tr>
</table>

Click a screenshot for the full size. Both come from a real Pi 1.6.0 session driven by the scripted model in <code>verify/</code>.

</details>

## Switches

One extension, five independent switches:

| Switch | Default | What it changes | When off |
|---|---|---|---|
| `header` | on | Small pixel-mark banner with the Pi version and two key hints | Pi's built-in header |
| `editor` | on | Editor frame with model, provider and thinking level in the top border; a compact `working` spinner | Pi's built-in editor |
| `footer` | on | One-line footer: folder, Git branch, status flags, diff counts, context usage bar | Pi's built-in footer |
| `bash` | **off** | Bash calls show `$ command` with long commands folded to their first and last two rows; output is dimmed | Pi's built-in Bash display |
| `editWrite` | **off** | Numbered edit and write panels, side-by-side before/after for edits on wide terminals | Pi's built-in edit/write display |

The tool display switches only change how calls are drawn. Bash, edit and write still run as Pi's own tools, with the same arguments, errors and results.

## Requirements

- Pi 1.6.0 or newer. The tool display uses `pi.registerToolRenderer`, added in 1.6.0.
- A [Nerd Font](https://www.nerdfonts.com) for the footer's folder and branch icons. Without one they show as blank or box characters.

## Install

From a local checkout:

```bash
pi install /path/to/pi-clean-ui
```

From Git:

```bash
pi install git:github.com/pirayan20/pi-clean-ui
```

Pin a tag or commit with `@<ref>` at the end of the Git source. Add `-l` to install for the current project only (written to `.pi/settings.json`). Pi reads a project's `.pi/settings.json`, including its packages and any `cleanUi` key there, only after you trust that project.

To try it for one run without changing settings:

```bash
pi -e /path/to/pi-clean-ui
```

Remove it with `pi remove <same source>`.

## Configure

Add a `cleanUi` object to `~/.pi/agent/settings.json` (or a project's `.pi/settings.json`). List only the switches you want to change. With no `cleanUi` key you get the banner, editor and footer, and Pi's own tool display.

Turn on the tool display too:

```json
{
  "cleanUi": { "bash": true, "editWrite": true }
}
```

Keep only the footer:

```json
{
  "cleanUi": { "header": false, "editor": false }
}
```

Values that are not `true` or `false` are ignored. Run `/reload` or restart Pi after changing settings.

Extension statuses (from `ctx.ui.setStatus`) follow the footer. With both editor and footer on, they show in the editor's top border. With the editor off, this footer shows them next to the Git state, along with the model. With the footer off, Pi's own footer shows them and the editor frame shows none.

## Notes

- The editor replaces Pi's editor component. If another extension also replaces the editor, the one loaded last wins.
- The footer runs four read-only `git` commands every 5 seconds and on branch changes (`--no-optional-locks`, so it does not take the index lock).

## Develop

```bash
npm test            # node --test against the Pi install on this machine
OLD_UI="..." verify/matrix.sh   # every scenario, then verify/compare.sh
```

The tests load the package through Pi's own `jiti`, found from `PI_PACKAGE_DIR`, the managed install under `~/.pi/agent/install`, or `npm root -g`.

`verify/run.sh` starts a real Pi TUI in tmux with a throwaway profile and fixture project under `/tmp/pcu`, drives Bash, write and edit calls through a scripted model (`verify/scripted-provider.ts`, built on Pi's faux provider), resumes the session, and saves terminal captures and PNG screenshots. It needs tmux, Node and Google Chrome. Modes: `native` (no UI extensions), `baseline` (extensions listed in `OLD_UI`), `local`, and `git` (served from a local `git daemon`). `verify/matrix.sh` runs each switch alone, all on, defaults, all off, native and baseline, then `verify/compare.sh` checks the captures: all-off matches native, tool rows match the baseline byte for byte, each switch changes only its own part, and the tools changed the fixture files the same way with and without the package.

See [PROVENANCE.md](PROVENANCE.md) for where the code came from.

## License

MIT. See [LICENSE](LICENSE).
