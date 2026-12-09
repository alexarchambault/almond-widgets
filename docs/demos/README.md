# README demos

The animations embedded in the [README](../../README.md) are recorded from a real JupyterLab
session by [`record.mjs`](record.mjs), adapted from Almond's front-page demo recorder. It types
and runs the cells of the `*.sc` demo scripts in this directory, drives widget interactions with
[Playwright](https://playwright.dev), and encodes the captured frames with ffmpeg.

## Demo scripts

Each `*.sc` file defines one demo whose output name is the file stem (e.g. `hero.sc` produces
`docs/media/hero.webp` and `docs/media/hero-dark.webp`).

Before the first cell, a `// %demo` line can configure demo-level options:

- `width=640` / `height=420`: viewport size in CSS pixels,
- `warmup=true`: run the demo once before recording so dependency downloads and JIT warm-up don't
  show up in the recording,
- `kernel=scala213`: kernel name to use (overrides `--kernel`).

Each `// %%` line starts a cell and accepts ordered options / interactions:

- `setup`: run the cell silently before recording starts, then remove it from the notebook (used to
  load `sh.almond::widgets` and `import almond.widgets._` in focused section demos),
- `wait=<selector>`: wait for a CSS selector to appear in the cell's output,
- `drag=<selector>:<dx>,<dx>,…`: drag the matched element horizontally by each comma-separated
  offset in CSS pixels,
- `click=<selector>`: move the pointer to the matched element and click it (append `@<n>` to pick
  the *n*-th match, 0-based),
- `select=<selector>:<label>`: move the pointer to a `<select>` element and select an option by
  label,
- `type="<selector>:<text>"`: click an input element, type text into it, and press Enter,
- `upload=<selector>:<filename>`: move the pointer to the upload button and attach
  `docs/demos/assets/<filename>` to the file input,
- `pause=<ms>`: wait `<ms>` milliseconds (1200 ms by default after a cell).

## Recording

[`record.sh`](record.sh) installs an Almond kernel in a temporary directory and records all demos
in both light and dark JupyterLab themes:

```sh
docs/demos/record.sh
```

Record a single demo or only one theme:

```sh
THEMES=light docs/demos/record.sh docs/demos/hero.sc
```

Record against unreleased local changes in this repository (publishing locally under `0.1.0`):

```sh
LOCAL_WIDGETS=1 ALMOND_VERSION=0.15.1-20261209.121402-166 docs/demos/record.sh
```

On GitHub Actions, the [README demos workflow](../../.github/workflows/demos.yml) runs `record.sh`
on demand (`workflow_dispatch`) and opens a pull request with the updated recordings:

```sh
gh workflow run demos.yml -f almond-version=0.16.0
```

### Requirements

- [coursier](https://get-coursier.io) (`cs`), [uv](https://docs.astral.sh/uv), and Node.js,
- Chrome or Chromium (Playwright's headless shell via
  `cd docs/demos && npx playwright-core install chromium-headless-shell`, or `--chrome /path/to/chrome`),
- ffmpeg with `libwebp_anim` (and `libx264` / `libvpx-vp9` if exporting `mp4` / `webm`).

Run `node docs/demos/record.mjs --help` for all options (`--formats`, `--theme`, `--width`,
`--height`, `--scale`, `--fps`, `--max-idle`, `--keep-frames`, etc.).
