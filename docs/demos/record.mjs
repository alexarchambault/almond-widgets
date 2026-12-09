#!/usr/bin/env node
// Records the README demo animations by typing and running the cells of the demo scripts in this
// directory (*.sc files, where "// %%" lines start cells) in a real JupyterLab, driven by
// Playwright.
//
// Adapted from Almond's front-page demo recorder (almond-sh/almond/docs/website/demos/record.mjs).
//
// Frames are captured with Chrome's screencast API along with their timestamps. Time spent waiting
// for the kernel with nothing changing on screen (kernel start-up, compilation, …) is cut down to
// at most --max-idle milliseconds, so recordings don't depend on how fast the machine is. Frames
// are then cropped to the notebook and encoded with ffmpeg.
//
// Usage (see README.md):
//   node record.mjs --jupyter-cmd "uv run --project docs/demos jupyter lab" [options] [demo.sc…]

import { chromium } from 'playwright-core';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const demosDir = path.dirname(fileURLToPath(import.meta.url));

const { values: opts, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    'jupyter-cmd': { type: 'string' },
    port: { type: 'string', default: '8899' },
    kernel: { type: 'string', default: 'scala213' },
    chrome: { type: 'string' },
    ffmpeg: { type: 'string', default: 'ffmpeg' },
    out: { type: 'string', default: path.join(demosDir, '..', 'media') },
    formats: { type: 'string', default: 'webp' },
    theme: { type: 'string', default: 'light' },
    width: { type: 'string', default: '640' },
    height: { type: 'string', default: '420' },
    scale: { type: 'string', default: '2' },
    fps: { type: 'string', default: '20' },
    'char-delay': { type: 'string', default: '36' },
    'max-idle': { type: 'string', default: '350' },
    'keep-frames': { type: 'boolean', default: false },
    help: { type: 'boolean', short: 'h', default: false },
  },
});

if (opts.help || !opts['jupyter-cmd']) {
  console.error(
    'Usage: node record.mjs --jupyter-cmd <shell command starting JupyterLab> [options] [demo.sc…]\n' +
      'Options: --port --kernel --chrome --ffmpeg --out --formats (webp,mp4,webm,gif,png) --theme (light|dark)\n' +
      '         --width --height --scale --fps --char-delay --max-idle --keep-frames'
  );
  process.exit(opts.help ? 0 : 1);
}

const width = Number(opts.width);
const height = Number(opts.height);
const scale = Number(opts.scale);
const fps = Number(opts.fps);
const charDelay = Number(opts['char-delay']);
const maxIdle = Number(opts['max-idle']);
const formats = opts.formats.split(',').filter(Boolean);
const dark = opts.theme === 'dark';
const token = 'almond-widgets-demos';
const baseUrl = `http://127.0.0.1:${opts.port}`;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Demo script parsing

/** Tokenizes a directive line into [key, value] pairs, supporting quoted values (e.g.
 * `type="input:Hello world"` or bare flags like `setup`). */
function parseOptionPairs(s) {
  const pairs = [];
  const re = /([^\s="']+)(?:=(?:"([^"]*)"|'([^']*)'|(\S+)))?/g;
  let m;
  while ((m = re.exec(s)) !== null) {
    const key = m[1];
    const value = m[2] ?? m[3] ?? m[4] ?? 'true';
    pairs.push([key, value]);
  }
  return pairs;
}

const parseOptions = (s) => Object.fromEntries(parseOptionPairs(s));

/** Parses a demo script: a header, then cells, each starting with a "// %%" line, optionally
 * followed by key=value options (like "// %% drag=.noUi-handle:140,-80 pause=1800"). In the header,
 * a "// %demo" line can set options for the whole demo (like "// %demo height=380 warmup=true"). */
function parseDemo(file) {
  const cells = [];
  let options = {};
  let current = null;
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    const m = /^\/\/ %%(.*)$/.exec(line);
    const demo = /^\/\/ %demo(.*)$/.exec(line);
    if (m) {
      const pairs = parseOptionPairs(m[1]);
      current = { lines: [], pairs, options: Object.fromEntries(pairs) };
      cells.push(current);
    } else if (demo && !current) options = { ...options, ...parseOptions(demo[1]) };
    else if (current) current.lines.push(line);
  }
  for (const cell of cells) {
    while (cell.lines.length && !cell.lines[cell.lines.length - 1].trim()) cell.lines.pop();
    while (cell.lines.length && !cell.lines[0].trim()) cell.lines.shift();
    cell.source = cell.lines.join('\n');
    cell.setup = cell.options.setup === 'true';
  }
  return {
    name: path.basename(file).replace(/\.[^.]*$/, ''),
    kernel: options.kernel ?? opts.kernel,
    width: Number(options.width ?? width),
    height: Number(options.height ?? height),
    warmUp: options.warmup === 'true',
    cells,
  };
}

// JupyterLab server

function findChrome() {
  if (opts.chrome) return opts.chrome;
  const cache = path.join(os.homedir(), '.cache', 'ms-playwright');
  const candidates = fs.existsSync(cache) ? fs.readdirSync(cache).sort().reverse() : [];
  for (const dir of candidates) {
    for (const rel of [
      'chrome-headless-shell-linux64/chrome-headless-shell',
      'chrome-linux64/chrome',
      'chrome-linux/chrome',
    ]) {
      const p = path.join(cache, dir, rel);
      if (fs.existsSync(p)) return p;
    }
  }
  return undefined;
}

function writeSettings(settingsDir) {
  const settings = {
    '@jupyterlab/apputils-extension/themes': {
      theme: dark ? 'JupyterLab Dark' : 'JupyterLab Light',
      'adaptive-theme': false,
      'theme-scrollbars': true,
      overrides: { 'code-font-size': '15px', 'content-font-size1': '15px' },
    },
    '@jupyterlab/apputils-extension/notification': { checkForUpdates: false, fetchNews: 'false' },
    '@jupyterlab/completer-extension/manager': { autoCompletion: false },
    '@jupyterlab/codemirror-extension/plugin': {
      defaultConfig: { autoClosingBrackets: false, indentUnit: '2' },
    },
    '@jupyterlab/notebook-extension/tracker': {
      codeCellConfig: { autoClosingBrackets: false, lineNumbers: false, lineWrap: false },
      windowingMode: 'none',
    },
  };
  for (const [id, value] of Object.entries(settings)) {
    const file = path.join(settingsDir, `${id}.jupyterlab-settings`);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(value, null, 2));
  }
}

const disabledExtensions = ['@lckr/jupyterlab_variableinspector', '@jupyter-ai/core'];

async function startJupyter(workDir) {
  const rootDir = path.join(workDir, 'notebooks');
  const settingsDir = path.join(workDir, 'settings');
  const configDir = path.join(workDir, 'config');
  fs.mkdirSync(rootDir, { recursive: true });
  writeSettings(settingsDir);
  fs.mkdirSync(path.join(configDir, 'labconfig'), { recursive: true });
  fs.writeFileSync(
    path.join(configDir, 'labconfig', 'page_config.json'),
    JSON.stringify({ disabledExtensions: Object.fromEntries(disabledExtensions.map((e) => [e, true])) })
  );
  const args = [
    '--no-browser',
    `--port=${opts.port}`,
    '--ip=127.0.0.1',
    `--IdentityProvider.token=${token}`,
    `--ServerApp.root_dir=${rootDir}`,
    '--LabApp.expose_app_in_browser=True',
    '--FileContentsManager.delete_to_trash=False',
  ];
  const logFile = path.join(workDir, 'jupyter.log');
  const log = fs.openSync(logFile, 'w');
  const proc = spawn('sh', ['-c', `${opts['jupyter-cmd']} "$@"`, 'sh', ...args], {
    env: {
      ...process.env,
      JUPYTER_CONFIG_DIR: configDir,
      JUPYTERLAB_SETTINGS_DIR: settingsDir,
      JUPYTERLAB_WORKSPACES_DIR: path.join(workDir, 'workspaces'),
      COURSIER_CACHE: coursierCache.dir,
    },
    stdio: ['ignore', log, log],
    detached: true,
  });
  const deadline = Date.now() + 180_000;
  for (;;) {
    if (proc.exitCode !== null) throw new Error(`JupyterLab exited, see ${logFile}`);
    try {
      const resp = await fetch(`${baseUrl}/api/status?token=${token}`);
      if (resp.ok) break;
    } catch {}
    if (Date.now() > deadline) throw new Error(`JupyterLab didn't start, see ${logFile}`);
    await sleep(500);
  }
  return {
    stop: async () => {
      const exited = new Promise((resolve) => proc.once('exit', resolve));
      const kill = (signal) => {
        try {
          process.kill(-proc.pid, signal);
        } catch {}
      };
      if (proc.exitCode === null && proc.signalCode === null) {
        kill('SIGTERM');
        if ((await Promise.race([exited, sleep(10_000).then(() => 'timeout')])) === 'timeout') {
          kill('SIGKILL');
          await exited;
        }
      }
      kill('SIGKILL');
    },
  };
}

async function api(method, p, body) {
  const resp = await fetch(`${baseUrl}/api/${p}?token=${token}`, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body && JSON.stringify(body),
  });
  if (!resp.ok) throw new Error(`${method} /api/${p}: ${resp.status} ${await resp.text()}`);
  return resp.status === 204 ? null : resp.json();
}

// Coursier cache

class CoursierCache {
  constructor(dir) {
    this.dir = dir;
    this.kept = new Set();
  }
  list() {
    return fs.existsSync(this.dir) ? fs.readdirSync(this.dir, { recursive: true }) : [];
  }
  keep() {
    this.kept = new Set(this.list());
  }
  reset() {
    const added = this.list()
      .filter((p) => !this.kept.has(p))
      .sort((a, b) => b.length - a.length);
    for (const p of added) fs.rmSync(path.join(this.dir, p), { recursive: true, force: true });
    if (added.length) console.error(`  removed ${added.length} entries from the coursier cache`);
  }
}

// Recording

class Recorder {
  constructor(cdp) {
    this.cdp = cdp;
    this.frames = [];
    this.idleSpans = [];
    this.lastFrameTime = 0;
    cdp.on('Page.screencastFrame', ({ data, sessionId }) => {
      cdp.send('Page.screencastFrameAck', { sessionId }).catch(() => {});
      if (this.frames.length && this.frames[this.frames.length - 1].data === data) return;
      const t = performance.now();
      this.frames.push({ t, data });
      this.lastFrameTime = t;
    });
  }
  async start() {
    await this.cdp.send('Page.startScreencast', {
      format: 'png',
      maxWidth: 8192,
      maxHeight: 8192,
      everyNthFrame: 1,
    });
    await this.waitForQuiet(300, 5000);
    this.t0 = performance.now();
  }
  async stop() {
    this.t1 = performance.now();
    await this.cdp.send('Page.stopScreencast');
  }
  async waitForQuiet(quiet, timeout) {
    const deadline = performance.now() + timeout;
    while (performance.now() - this.lastFrameTime < quiet && performance.now() < deadline)
      await sleep(50);
  }
  async idle(f) {
    const start = performance.now();
    try {
      return await f();
    } finally {
      this.idleSpans.push([start, performance.now()]);
    }
  }

  timeline() {
    const times = this.frames.map((f) => f.t);
    const cuts = [];
    for (const [a, b] of this.idleSpans) {
      const points = [a, ...times.filter((t) => t > a && t < b), b];
      for (let i = 1; i < points.length; i++)
        if (points[i] - points[i - 1] > maxIdle) cuts.push([points[i - 1] + maxIdle, points[i]]);
    }
    return (t) => {
      let cut = 0;
      for (const [a, b] of cuts) if (t >= b) cut += b - a;
        else if (t > a) cut += t - a;
      return t - this.t0 - cut;
    };
  }

  writeFrames(dir) {
    fs.mkdirSync(dir, { recursive: true });
    const warp = this.timeline();
    const startIdx = Math.max(0, this.frames.findLastIndex((f) => f.t <= this.t0));
    const frames = this.frames
      .slice(startIdx)
      .filter((f) => f.t <= this.t1)
      .map((f, i) => ({ ...f, vt: i === 0 ? 0 : warp(f.t) }));
    const end = warp(this.t1);
    const lines = ['ffconcat version 1.0'];
    frames.forEach((f, i) => {
      const file = `frame-${String(i).padStart(5, '0')}.png`;
      fs.writeFileSync(path.join(dir, file), Buffer.from(f.data, 'base64'));
      const next = i + 1 < frames.length ? frames[i + 1].vt : end;
      lines.push(`file '${file}'`, `duration ${(Math.max(next - f.vt, 0) / 1000).toFixed(4)}`);
    });
    lines.push(`file 'frame-${String(frames.length - 1).padStart(5, '0')}.png'`);
    fs.writeFileSync(path.join(dir, 'frames.ffconcat'), lines.join('\n') + '\n');
    return { count: frames.length, duration: end / 1000 };
  }
}

function encode(framesDir, duration, crop, outBase) {
  const input = [
    '-y', '-loglevel', 'error',
    '-f', 'concat', '-safe', '0', '-i', path.join(framesDir, 'frames.ffconcat'),
    '-t', duration.toFixed(3),
  ];
  const cropF = `crop=${crop.w}:${crop.h}:${crop.x}:${crop.y}`;
  const outputs = {
    webp: [
      '-vf', `${cropF},fps=${fps}`,
      '-c:v', 'libwebp_anim', '-lossless', '0', '-compression_level', '6', '-q:v', '78',
      '-loop', '0', '-an',
    ],
    mp4: [
      '-vf', `${cropF},fps=${fps},format=yuv420p`,
      '-c:v', 'libx264', '-preset', 'veryslow', '-crf', '26', '-tune', 'animation',
      '-movflags', '+faststart', '-an',
    ],
    webm: [
      '-vf', `${cropF},fps=${fps},format=yuv420p`,
      '-c:v', 'libvpx-vp9', '-crf', '38', '-b:v', '0', '-row-mt', '1', '-an',
    ],
    gif: [
      '-vf',
      `${cropF},fps=15,scale=iw/2:-1:flags=lanczos,split[a][b];` +
        '[a]palettegen=stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=5:diff_mode=rectangle',
    ],
  };
  for (const format of formats) {
    const out = `${outBase}.${format}`;
    if (format === 'png') {
      const last = fs.readdirSync(framesDir).filter((f) => f.endsWith('.png')).sort().pop();
      run(opts.ffmpeg, ['-y', '-loglevel', 'error', '-i', path.join(framesDir, last), '-vf', cropF, out]);
    } else if (outputs[format]) run(opts.ffmpeg, [...input, ...outputs[format], out]);
    else throw new Error(`Unsupported format: ${format}`);
    console.error(`  wrote ${path.relative(process.cwd(), out)} (${(fs.statSync(out).size / 1024).toFixed(0)} KiB)`);
  }
}

function run(cmd, args) {
  const res = spawnSync(cmd, args, { stdio: 'inherit' });
  if (res.status !== 0) throw new Error(`${cmd} ${args.join(' ')} failed (${res.status ?? res.error})`);
}

// Driving JupyterLab

async function waitForCellDone(page, idx, demoName) {
  await page.waitForFunction(
    (idx) => {
      const cell = window.jupyterapp.shell.currentWidget.content.widgets[idx];
      return cell.model.executionCount !== null && cell.model.executionState !== 'running';
    },
    idx,
    { timeout: 600_000, polling: 50 }
  );
  const reply = await page.evaluate(() => window.demoExecuteReplies.at(-1));
  if (reply?.status !== 'ok')
    throw new Error(
      `Cell ${idx} of ${demoName} failed: ${reply?.ename ?? ''} ${reply?.evalue ?? reply?.status}`
    );
}

async function recordDemo(browser, demo, workDir, { warmUp = false } = {}) {
  const nbPath = `${demo.name}.ipynb`;
  const spec = (await api('GET', 'kernelspecs')).kernelspecs[demo.kernel]?.spec;
  if (!spec) throw new Error(`Kernel ${demo.kernel} of ${demo.name} not found`);
  const kernelspec = { name: demo.kernel, display_name: spec.display_name, language: spec.language };
  await api('PUT', `contents/${nbPath}`, {
    type: 'notebook',
    format: 'json',
    content: {
      cells: [{ id: 'cell-0', cell_type: 'code', source: '', metadata: {}, outputs: [], execution_count: null }],
      metadata: { kernelspec },
      nbformat: 4,
      nbformat_minor: 5,
    },
  });

  const context = await browser.newContext({
    viewport: { width: demo.width, height: demo.height },
    deviceScaleFactor: scale,
    colorScheme: dark ? 'dark' : 'light',
  });
  const page = await context.newPage();
  try {
    await page.goto(`${baseUrl}/lab/tree/${nbPath}?token=${token}&reset`);
    await page.waitForFunction(
      () => {
        const w = window.jupyterapp?.shell?.currentWidget;
        const kernel = w?.sessionContext?.session?.kernel;
        return w?.content?.widgets?.length > 0 && w.sessionContext.isReady && kernel?.status === 'idle';
      },
      null,
      { timeout: 300_000, polling: 250 }
    );

    await page.evaluate(async () => {
      const app = window.jupyterapp;
      app.shell.mode = 'single-document';
      app.shell.collapseLeft();
      app.shell.collapseRight();
      if (app.shell.isTopInSimpleModeVisible()) app.shell.toggleTopInSimpleModeVisibility();
      for (const side of ['left', 'right'])
        if (app.shell.isSideTabBarVisible(side)) app.shell.toggleSideTabBarVisibility(side);
      if (app.commands.isToggled('statusbar:toggle')) await app.commands.execute('statusbar:toggle');
      const w = app.shell.currentWidget;
      window.demoExecuteReplies = [];
      const listen = (kernel) =>
        kernel?.anyMessage.connect((_, { msg, direction }) => {
          if (direction !== 'recv') return;
          if (msg.header.msg_type === 'execute_reply') window.demoExecuteReplies.push(msg.content);
        });
      listen(w.sessionContext.session.kernel);
      w.sessionContext.kernelChanged.connect((_, change) => listen(change.newValue));
      w.toolbar.setHidden(true);
      w.content.activeCellIndex = 0;
      w.content.mode = 'edit';
      w.content.activeCell.editor.focus();
    });
    await page.addStyleTag({
      content: `
        .cm-cursorLayer { animation: none !important; }
        .jp-cell-toolbar, .jp-Notebook-footer, .lm-DockPanel-tabBar, .jp-toast-container,
        .jp-Notebook-cellPlaceholder { display: none !important; }
      `,
    });
    await sleep(400);

    // Run setup cells silently before recording starts, then remove them so the recorded notebook
    // starts cleanly with the visible demo cells.
    const setupCells = demo.cells.filter((c) => c.setup);
    const visibleCells = demo.cells.filter((c) => !c.setup);
    if (setupCells.length > 0) {
      for (const [i, cell] of setupCells.entries()) {
        await page.evaluate(
          ([idx, source]) => {
            const nb = window.jupyterapp.shell.currentWidget.content;
            nb.activeCellIndex = idx;
            nb.widgets[idx].model.sharedModel.setSource(source);
          },
          [i, cell.source]
        );
        await page.keyboard.press('Shift+Enter');
        await waitForCellDone(page, i, demo.name);
      }
      await page.evaluate((count) => {
        const nb = window.jupyterapp.shell.currentWidget.content;
        const shared = nb.model.sharedModel;
        // Delete all executed setup cells, leaving the trailing empty cell at index 0.
        for (let i = count - 1; i >= 0; i--) shared.deleteCell(i);
        nb.activeCellIndex = 0;
        nb.mode = 'edit';
        nb.activeCell.editor.focus();
      }, setupCells.length);
      await sleep(300);
    }

    const box = await page.evaluate(() => {
      const node = window.jupyterapp.shell.currentWidget.content.node;
      const r = node.getBoundingClientRect();
      return { x: r.x, y: r.y, w: r.width, h: r.height };
    });
    const even = (v) => 2 * Math.floor((v * scale) / 2);
    const crop = { x: even(box.x), y: even(box.y), w: even(box.w), h: even(box.h) };

    const cdp = await context.newCDPSession(page);
    const rec = new Recorder(cdp);
    await rec.start();
    await sleep(500);

    const pointer = new Pointer(page);

    for (const [idx, cell] of visibleCells.entries()) {
      await typeCell(page, cell.source);
      const actual = await page.evaluate(
        (idx) => window.jupyterapp.shell.currentWidget.content.widgets[idx].model.sharedModel.getSource(),
        idx
      );
      if (actual !== cell.source)
        throw new Error(`Cell ${idx} of ${demo.name}: typed ${JSON.stringify(cell.source)} but got ${JSON.stringify(actual)}`);
      const overflow = await page.evaluate((idx) => {
        const scroller = window.jupyterapp.shell.currentWidget.content.widgets[idx].node.querySelector('.cm-scroller');
        return scroller.scrollWidth - scroller.clientWidth;
      }, idx);
      if (overflow > 1)
        throw new Error(
          `Cell ${idx} of ${demo.name} is ${overflow} pixels too wide for the viewport, shorten its lines`
        );
      const isLast = idx === visibleCells.length - 1;
      await sleep(250);
      await page.keyboard.press(isLast ? 'Control+Enter' : 'Shift+Enter');
      await rec.idle(async () => {
        await waitForCellDone(page, idx, demo.name);
        if (cell.options.wait)
          await page.waitForFunction(
            ([idx, sel]) =>
              window.jupyterapp.shell.currentWidget.content.widgets[idx].node.querySelector(sel),
            [idx, cell.options.wait],
            { timeout: 120_000, polling: 50 }
          );
        await rec.waitForQuiet(250, 10_000);
      });

      let usedPointer = false;
      let hadTrailingPause = false;
      for (const [key, value] of cell.pairs) {
        if (key === 'drag') {
          usedPointer = true;
          hadTrailingPause = false;
          await drag(page, rec, pointer, idx, value);
        } else if (key === 'click') {
          usedPointer = true;
          hadTrailingPause = false;
          await clickInCell(page, rec, pointer, idx, value);
        } else if (key === 'select') {
          usedPointer = true;
          hadTrailingPause = false;
          await selectInCell(page, rec, pointer, idx, value);
        } else if (key === 'type') {
          usedPointer = true;
          hadTrailingPause = false;
          await typeInWidget(page, rec, pointer, idx, value);
        } else if (key === 'upload') {
          usedPointer = true;
          hadTrailingPause = false;
          await uploadInCell(page, rec, pointer, idx, value);
        } else if (key === 'pause') {
          await sleep(Number(value));
          hadTrailingPause = true;
        }
      }
      if (usedPointer) {
        await pointer.hide();
        if (!isLast) await focusCell(page, idx + 1);
      }
      if (isLast) {
        // Leave command mode without highlighting a trailing empty cell
        await page.evaluate(() => {
          const nb = window.jupyterapp.shell.currentWidget.content;
          nb.mode = 'command';
          if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
        });
      }
      if (!hadTrailingPause) await sleep(1200);
    }
    const scrolled = await page.evaluate(() => {
      const nb = window.jupyterapp.shell.currentWidget.content.node;
      return { scrollTop: nb.scrollTop, scrollHeight: nb.scrollHeight, clientHeight: nb.clientHeight };
    });
    if (scrolled.scrollTop > 0)
      console.error(
        `  warning: ${demo.name} scrolled vertically (scrollTop=${scrolled.scrollTop}, content=${scrolled.scrollHeight}px > viewport=${scrolled.clientHeight}px)`
      );
    await sleep(1800);
    await rec.stop();
    if (warmUp) return;

    const framesDir = path.join(workDir, `frames-${demo.name}${dark ? '-dark' : ''}`);
    const { count, duration } = rec.writeFrames(framesDir);
    console.error(`  ${count} frames, ${duration.toFixed(1)} s`);
    fs.mkdirSync(opts.out, { recursive: true });
    encode(framesDir, duration, crop, path.join(opts.out, `${demo.name}${dark ? '-dark' : ''}`));
    if (!opts['keep-frames']) fs.rmSync(framesDir, { recursive: true, force: true });
    else console.error(`  frames kept in ${framesDir}`);
  } catch (e) {
    const screenshot = path.join(workDir, `${demo.name}-failure.png`);
    await page.screenshot({ path: screenshot }).catch(() => {});
    console.error(`  failed, screenshot of the page in ${screenshot}`);
    throw e;
  } finally {
    await context.close();
    for (const session of await api('GET', 'sessions').catch(() => []))
      if (session.path === nbPath) await api('DELETE', `sessions/${session.id}`).catch(() => {});
    await api('DELETE', `contents/${nbPath}`).catch(() => {});
  }
}

// Mouse pointer, drawn in the page, as screencast frames don't show the browser cursor
const pointerSvg =
  '<svg xmlns="http://www.w3.org/2000/svg" width="18" height="26" viewBox="0 0 18 26">' +
  '<path d="M1 1 L1 20 L6 15.5 L9.5 23.5 L12.5 22.2 L9 14.5 L15.5 14.5 Z" ' +
  'fill="black" stroke="white" stroke-width="1.5" stroke-linejoin="round"/></svg>';

class Pointer {
  constructor(page) {
    this.page = page;
    this.pos = null;
  }
  async moveTo(x, y) {
    if (!this.pos) {
      await this.page.evaluate((svg) => {
        if (document.getElementById('demo-pointer')) return;
        const pointer = document.createElement('div');
        pointer.id = 'demo-pointer';
        pointer.innerHTML = svg;
        pointer.style.cssText =
          'position: fixed; left: 0; top: 0; z-index: 100000; pointer-events: none; ' +
          'opacity: 0; transition: opacity 250ms; filter: drop-shadow(0 1px 1px rgba(0, 0, 0, 0.3));';
        document.body.appendChild(pointer);
        const follow = (e) => {
          pointer.style.transform = `translate(${e.clientX}px, ${e.clientY}px)`;
          pointer.style.opacity = '1';
        };
        window.addEventListener('pointermove', follow, true);
        window.addEventListener('mousemove', follow, true);
        window.demoPointerRemove = () => {
          window.removeEventListener('pointermove', follow, true);
          window.removeEventListener('mousemove', follow, true);
          pointer.remove();
        };
      }, pointerSvg);
      this.pos = { x: x + 55, y: y + 60 };
      await this.page.mouse.move(this.pos.x, this.pos.y);
      await sleep(300);
    }
    const from = this.pos;
    const steps = Math.max(2, Math.round(Math.hypot(x - from.x, y - from.y) / 3.5));
    for (let i = 1; i <= steps; i++) {
      const t = (1 - Math.cos((Math.PI * i) / steps)) / 2;
      await this.page.mouse.move(from.x + (x - from.x) * t, from.y + (y - from.y) * t);
      await sleep(16);
    }
    this.pos = { x, y };
  }
  async click(x, y) {
    await this.moveTo(x, y);
    await sleep(220);
    await this.page.mouse.down();
    await sleep(100);
    await this.page.mouse.up();
  }
  async hide() {
    if (!this.pos) return;
    await this.moveTo(this.pos.x + 35, this.pos.y + 45);
    await this.page.evaluate(() => {
      const el = document.getElementById('demo-pointer');
      if (el) el.style.opacity = '0';
    });
    this.pos = null;
    await sleep(260);
    await this.page.evaluate(() => window.demoPointerRemove?.());
    await this.page.mouse.move(0, 0);
  }
}

async function focusCell(page, idx) {
  await page.evaluate((idx) => {
    const notebook = window.jupyterapp.shell.currentWidget.content;
    if (idx < notebook.widgets.length) {
      notebook.activeCellIndex = idx;
      notebook.mode = 'edit';
      notebook.activeCell.editor.focus();
    }
  }, idx);
}

/** Finds an element inside the output area of cell `idx`. Supports an optional `@<n>` suffix
 * (0-based) to select the nth matching element. */
async function findInCell(page, idx, selectorSpec) {
  const match = /^(.*)@(\d+)$/.exec(selectorSpec);
  const selector = match ? match[1] : selectorSpec;
  const nth = match ? Number(match[2]) : 0;
  const handle = await page.evaluateHandle(
    ([idx, sel, nth]) => {
      const output = window.jupyterapp.shell.currentWidget.content.widgets[idx].node.querySelector(
        '.jp-Cell-outputArea'
      );
      const list = output ? output.querySelectorAll(sel) : [];
      return list[nth] ?? null;
    },
    [idx, selector, nth]
  );
  const el = handle.asElement();
  if (!el) throw new Error(`No ${selectorSpec} element in cell ${idx}`);
  return el;
}

/** Drags an element of the output of a cell, like the handle of a slider. `spec` is
 * "<CSS selector>:<dx>,<dx>,…". */
async function drag(page, rec, pointer, idx, spec) {
  const sep = spec.lastIndexOf(':');
  const [selector, moves] = [spec.slice(0, sep), spec.slice(sep + 1).split(',').map(Number)];
  const el = await findInCell(page, idx, selector);
  const box = await el.boundingBox();
  if (!box) throw new Error(`Element ${selector} has no bounding box in cell ${idx}`);
  let pos = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  await pointer.moveTo(pos.x, pos.y);
  await sleep(250);
  await page.mouse.down();
  for (const dx of moves) {
    pos = { x: pos.x + dx, y: pos.y };
    await pointer.moveTo(pos.x, pos.y);
    await sleep(450);
  }
  await page.mouse.up();
  await rec.waitForQuiet(250, 5000);
}

/** Clicks an element in the output of cell `idx`. */
async function clickInCell(page, rec, pointer, idx, selectorSpec) {
  const el = await findInCell(page, idx, selectorSpec);
  const box = await el.boundingBox();
  if (!box) throw new Error(`Element ${selectorSpec} has no bounding box in cell ${idx}`);
  await pointer.click(box.x + box.width / 2, box.y + box.height / 2);
  await rec.waitForQuiet(250, 5000);
}

/** Selects an option of a `<select>` widget in the output of cell `idx`. `spec` is
 * "<CSS selector>:<label>". */
async function selectInCell(page, rec, pointer, idx, spec) {
  const sep = spec.lastIndexOf(':');
  const [selector, label] = [spec.slice(0, sep), spec.slice(sep + 1)];
  const el = await findInCell(page, idx, selector);
  const box = await el.boundingBox();
  if (!box) throw new Error(`Element ${selector} has no bounding box in cell ${idx}`);
  await pointer.moveTo(box.x + box.width / 2, box.y + box.height / 2);
  await sleep(250);
  await el.selectOption({ label });
  await rec.waitForQuiet(250, 5000);
}

/** Clicks a text input inside a widget and types text into it. `spec` is "<CSS selector>:<text>". */
async function typeInWidget(page, rec, pointer, idx, spec) {
  const sep = spec.indexOf(':');
  const [selector, text] = [spec.slice(0, sep), spec.slice(sep + 1)];
  const el = await findInCell(page, idx, selector);
  const box = await el.boundingBox();
  if (!box) throw new Error(`Element ${selector} has no bounding box in cell ${idx}`);
  await pointer.click(box.x + box.width / 2, box.y + box.height / 2);
  await sleep(150);
  for (const ch of text) {
    await page.keyboard.type(ch);
    await sleep(charDelay * (0.7 + 0.6 * Math.random()));
  }
  await page.keyboard.press('Enter');
  await rec.waitForQuiet(250, 5000);
}

/** Clicks a FileUpload widget button and supplies a file from `assets/` to the file chooser.
 * `spec` is "<CSS selector>:<filename>". */
async function uploadInCell(page, rec, pointer, idx, spec) {
  const sep = spec.lastIndexOf(':');
  const [selector, filename] = [spec.slice(0, sep), spec.slice(sep + 1)];
  const filePath = path.resolve(demosDir, 'assets', filename);
  if (!fs.existsSync(filePath)) throw new Error(`Upload asset not found: ${filePath}`);
  const button = await findInCell(page, idx, selector);
  const box = await button.boundingBox();
  if (!box) throw new Error(`Element ${selector} has no bounding box in cell ${idx}`);
  const [fileChooser] = await Promise.all([
    page.waitForEvent('filechooser', { timeout: 15_000 }),
    pointer.click(box.x + box.width / 2, box.y + box.height / 2),
  ]);
  await fileChooser.setFiles(filePath);
  await rec.waitForQuiet(400, 5000);
}

/** Types code like a human would, working around CodeMirror auto-indentation. */
async function typeCell(page, source) {
  const lines = source.split('\n');
  for (const [i, line] of lines.entries()) {
    const indent = /^\s*/.exec(line)[0];
    if (i > 0) {
      await page.evaluate((text) => {
        const view = window.jupyterapp.shell.currentWidget.content.activeCell.editor.editor;
        view.dispatch(view.state.replaceSelection(text));
      }, '\n' + indent);
      await sleep(charDelay * 2.5);
    }
    for (const ch of line.slice(indent.length)) {
      await page.keyboard.type(ch);
      await sleep(charDelay * (0.6 + 0.8 * Math.random()));
    }
  }
}

// Main

const demoFiles = positionals.length
  ? positionals
  : fs.readdirSync(demosDir).filter((f) => f.endsWith('.sc')).sort().map((f) => path.join(demosDir, f));

const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'almond-widgets-demos-'));
const coursierCache = new CoursierCache(path.join(workDir, 'coursier-cache'));
console.error(`Starting JupyterLab (logs in ${workDir}/jupyter.log)`);
const server = await startJupyter(workDir);
const browser = await chromium.launch({
  executablePath: findChrome(),
  args: [`--force-device-scale-factor=${scale}`],
});
let failed = false;
try {
  const demos = demoFiles.map(parseDemo);
  for (const kernel of new Set(demos.map((demo) => demo.kernel))) {
    console.error(`Starting kernel ${kernel} once`);
    const cells = [{ source: '1', setup: false, pairs: [['pause', '0']], options: { pause: '0' } }];
    await recordDemo(
      browser,
      { name: `prime-${kernel}`, kernel, width, height, cells },
      workDir,
      { warmUp: true }
    );
  }
  coursierCache.keep();
  for (const demo of demos) {
    const hasSetup = demo.cells.some((c) => c.setup);
    if (!demo.warmUp && !hasSetup) coursierCache.reset();
    if (demo.warmUp) {
      console.error(`Warming up ${demo.name}`);
      await recordDemo(browser, demo, workDir, { warmUp: true });
    }
    console.error(`Recording ${demo.name}`);
    await recordDemo(browser, demo, workDir);
  }
} catch (e) {
  failed = true;
  console.error(e);
} finally {
  await browser.close();
  await server.stop();
  if (!failed && !opts['keep-frames']) fs.rmSync(workDir, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);
