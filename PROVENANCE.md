# Provenance

This package was ported from four extensions in the author's personal Pi configuration. The author confirmed they hold the rights to publish this code. That configuration repository is private and is not part of this package.

| Package file | Ported from | Changes in the port |
|---|---|---|
| `src/header.ts` | `custom-header.ts` (including uncommitted local changes at port time) | Personal banner text replaced with `pi v<version>` and two key hints. Removed the fast-mode marker that depended on another private extension, the unused key-hint list and the `/builtin-header` command. Editor statuses now come from this package's footer. |
| `src/footer.ts` | `git-footer.ts` | Removed the bridge that moved another extension's widgets below the footer, the list of hidden statuses named after private extensions, and the `/git-footer` toggle. Statuses show in the footer when the editor is off. Polling stops on session shutdown. |
| `src/bash.ts` | `bash-renderer/renderer.ts` | Prototype patching of `ToolExecutionComponent` replaced by a wrapper used from `pi.registerToolRenderer`. Pi's native call renderer still runs so its timer works. Key hints come from the render context. |
| `src/edit-write.ts` | `edit-write-renderer/renderer.ts` | Same move to `pi.registerToolRenderer`. Key hints come from the render context. Panel layout and caching unchanged. |
| `index.ts`, `test/`, `verify/` | New | Config, wiring, tests and the screenshot harness were written for this package. Tests reuse cases from the original extensions' tests. |

Source state at port time: configuration repository commit `444d970`, plus the uncommitted edits to `custom-header.ts` and its test. The original files' Git history lists one author.

## Related upstream material

- The original `custom-header.ts` began from the shape of Pi's `examples/extensions/custom-header.ts` (a doc comment and a `/builtin-header` command). Neither survives in this package. The banner mark and the editor frame code come from the author's configuration; no Pi example uses `embedWorkingStatus` or the border-label fitting found here (checked against the Pi 1.6.0 examples).
- `src/edit-write.ts` and `src/bash.ts` call Pi's public APIs (`highlightCode`, `getLanguageFromPath`, the built-in tool renderers through `next()`) and copy no Pi source.
- `verify/scripted-provider.ts` uses Pi's exported faux provider from `@earendil-works/pi-ai`.

This package is released under the MIT licence (see LICENSE), chosen by the author for their own cleared code. Pi is also MIT licensed, but Pi's licence covers Pi, not this package. No third-party source is copied into this package, so no third-party notices are bundled. The footer uses Nerd Font icon code points as plain characters; no font files are included.
