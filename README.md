# GeaStack Simulator

Web simulator and web target support for Gea applications.

This repo owns the browser-based development loop, app loading/runtime mirror,
framebuffer and input parity tests, and the web target scripts used by examples
and the CLI.

## What Is Here

| Path | Purpose |
| --- | --- |
| `simulator` | Vite app for the browser WASM simulator (its npm scripts live in the repository root `package.json`). |
| `simulator/src` | App loader, manifest parsing, runtime mirror, framebuffer, parity tests, and UI shell. |
| `targets/web` | Build and development scripts for the web target. |
| `docs` | Architecture and development notes. |

## Quick Start

The npm scripts below run from the repository root (the directory holding
`package.json`), not from the `simulator/` subfolder, which holds only the Vite
app.

The WASM simulator shell renders each app from a module compiled by
`targets/web/build-web.sh`. That script needs the Emscripten SDK (`emcc` and
`em++` on `PATH`) and the build configuration the `gea` CLI resolves from the
app manifest, so run it through the CLI, from an app folder (an app in the
[examples](https://github.com/geastack/examples) repo, after `npm install`
at that repo's root):

```sh
npm install
cd <examples checkout>/apps/watch
GEA_SIMULATOR_DIR=<simulator checkout> npx gea simulate --renderer wasm
```

This builds the app with this checkout's scripts, writes the module under the
app's `.gea/build/web/`, and starts this checkout's simulator shell on it.
Run it again after changing app or runtime sources. Running `build-web.sh`
directly stops with "Missing native build configuration".

Build and preview:

```sh
npm run build
npm run start
```

Run checks (no browser installation required):

```sh
npm run check
npm test
```

Run browser tests for hot reload and environment variables when working on those
features. Install Chromium once before the first run:

```sh
npx playwright install chromium
npm run test:browser
```

Browser tests use the `*.browser.test.mjs` suffix and are excluded from
`npm test` and `npm run test:targets`.

Run a specific example through the DOM web target with this checkout's
scripts, from the app's folder:

```sh
GEA_SIMULATOR_DIR=<simulator checkout> npx gea dev
GEA_SIMULATOR_DIR=<simulator checkout> npx gea build --target web
```

Those dispatch to `node targets/web/dev-web.mjs --app-dir <app dir>` and
`node targets/web/build-dom-web.mjs --app-dir <app dir> --out-dir <app dir>/.gea/build/web/site`,
which can also be run directly.

## Documentation

- [CSS conformance developer workflow](docs/CSS-CONFORMANCE.md): establish a
  baseline, diagnose failures, add independent regressions, validate fixes and
  performance, and hand the work to another developer.

- [WPT CSS conformance rig](test/wpt/README.md): run upstream CSS reftests
  against the simulator renderer with automated framebuffer diffs and reports.

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): simulator runtime, target
  scripts, generated apps, and parity tests.

## Maintenance Notes

- Keep simulator behavior close to target behavior. Parity tests exist to catch
  drift in app loading, framebuffer, RTC, media, fetch, and WebSocket behavior.
- Keep generated app output disposable: `build-web.sh` run directly writes to
  `targets/web/generated`, `targets/web/dist` and `simulator/public/apps`; the
  `gea` CLI points the same script at the app's `.gea/build/web/` instead.
- When adding a new app manifest feature, update simulator parsing and the
  examples/core manifest tests together.

## License

Apache-2.0 (see `LICENSE`). You can ship closed-source products
built on it. The only GeaStack code under a different license is
the embedded board support (`targets` and `@geastack/chips`, GPL-3.0-only):
shipping closed-source firmware through those needs a commercial license.
Contact [contact@geastack.com](mailto:contact@geastack.com) for commercial terms, support and hosted builds.

## DOM emulator and web apps

From an app declaring `gea.targets.web`:

```sh
gea dev                         # real DOM + CSS, Vite HMR
gea simulate                    # DOM app inside an adjustable device viewport
gea simulate --width 320 --height 480 --dpr 2 --zoom 1 --no-open
gea simulate --renderer wasm    # embedded C++ renderer; requires Emscripten
gea build --target web          # .gea/build/web/site
```

`simulate` defaults to DOM. Scripts that require framebuffer parity must
explicitly pass `--renderer wasm`. The WASM shell (`npm run dev` in this repo,
after building an app module as in [Quick Start](#quick-start)) does not
provide the DOM app's component HMR.

The DOM emulator uses the same development pipeline as `gea dev`. Its iframe
contains real Gea DOM elements, browser CSS, and native pointer/keyboard input.
Width and height are raw target pixels, as reported by `Display.width` and
`Display.height`. At target scale 2, a 320 × 480 target has a 160 × 240 CSS
viewport. A numeric JSX length `150` occupies 150 target pixels; an explicit
`"150px"` occupies 300 target pixels. Zoom changes only preview magnification.
The DPR control sets this target scale; it does not change the browser's actual
`window.devicePixelRatio`. CSS viewport queries use the iframe's CSS dimensions.
Viewport adjustments preserve the running app and HMR connection.

GeaStack normalizes JSX style lengths before Gea's browser serializer runs.
Reactive styles, style objects/spreads, inline style text and runtime JSX use
the same conversion. Unitless properties such as opacity, flex grow and
line-height keep their scalar meaning; custom-property tokens are preserved.
Authored CSS units and percentages retain their CSS meaning. Gea used on its
own still adds `px` to numeric length properties.

The standalone web target starts at target scale 1, independent of the host
screen's pixel density. Use `Display.getDevicePixelRatio()` for target scale.
GeaStack event handlers receive pointer/touch coordinates in target pixels.
Browser-specific APIs such as `getBoundingClientRect()` and direct CSSOM writes
retain browser semantics (CSS pixels).

### HTML and configuration

An app's `index.html` is used in both development and production. Keep an app
mount element (`#app` for `@geastack/core.mount`) and a module script for your
entry. If HTML is absent, Gea generates it in memory. HTML edits reload the app.

Put web-only Vite settings in `vite.web.config.ts` (also supported: `.mts`, `.js`,
`.mjs`, `.cts`, `.cjs`). Gea scaffolds this file. Legacy `vite.config.*` is left
for existing embedded builds and is never loaded by this DOM pipeline.
Aliases, plugins, base paths, and ordinary Vite options are merged into both
web commands. Gea owns the root, app entry, runtime aliases, JSX transforms,
and CLI output directory. It installs its Gea compiler plugin once even if the
web config also supplies one. Restart after editing the web config.

CSS updates and compatible reactive, static/function, and nested component
edits use HMR. Compatible reactive edits preserve state. Changes to runtime
base classes or modules that cannot be patched fall back to a page reload.
Hardware and embedded layout parity must be checked separately using WASM or
a device; browser layout is the browser's own layout implementation.

### Browser device API contract

| API | DOM behavior |
| --- | --- |
| Display dimensions | Live iframe/window dimensions; emulator DPR as described above |
| Display brightness, orientation setters, panel/refresh/memory tuning | No-ops; no hardware effects |
| Input, CSS, DOM, fetch, local storage | Browser APIs; storage compatibility returns an empty string for missing keys |
| Oscillator audio | Web Audio where available, subject to browser playback policy |
| Device audio volume | Fixed readback, no-op setter |
| Battery, heap/PSRAM/stack, Wi-Fi | Simulated values: battery 87%, memory 0, Wi-Fi `web`/loopback with empty scan results |
| Camera host | Unavailable; opening/recording fail and capture returns -1; no browser-camera bridge |
| `gea.targets.web.preload` files | Read-only HTTP files at the declared device paths, with range reads in dev |
| Device filesystem writes, native image handles | Unsupported; failure/empty results |

### Device storage (`/sdcard`, `/nand`)

A board app often reads its data from the device's storage. Declare which host
folders appear at which device paths for the web target:

```json
"gea": {
  "targets": {
    "web": {
      "preload": [
        { "source": "books", "target": "/sdcard/books" },
        { "source": "../data", "target": "/nand/game/DATA", "exclude": ["*.mov", "cache/**"] }
      ]
    }
  }
}
```

`source` is relative to the app directory (it may lie outside it); `target` is
the absolute device path the app opens. `exclude` patterns match the path
relative to `source` or the bare file name; `*` stays within one segment, `**`
spans segments. Dot files are never served. The older top-level spelling
`gea.webPreload` takes the same entries and is still read.

- `gea simulate --renderer wasm`: by default each entry is packed into the
  module's `module.data` at link time (`exclude` applied), so the built module
  carries its files wherever it is hosted, a static site included. Add
  `"pack": false` to an entry to leave it out of `module.data`: the dev server
  then serves it from `source` and the page writes it into the module's
  filesystem before `main` runs, so data edits need only a page reload instead
  of a relink (this needs the `gea simulate` server). Either way
  `Files.exists('/nand')` and every read behave as on the board; files are
  writable in memory and writes do not reach the host.
- `gea dev` / DOM `gea simulate`: the files are plain HTTP resources at their
  device paths, read by the framework's file API.
- `gea build --target web`: the files are copied into the site at their device
  paths.

### Testing local compiler/runtime changes

The installed dependency artifacts can differ from source checkouts. The DOM
pipeline compiles JSX with `@geajs/vite-plugin` and runs on `@geajs/core`, both
published from the Gea framework repository (packages `packages/vite-plugin-gea`
and `packages/gea` there). Build the plugin in that checkout and explicitly
select both local packages when validating a cross-repository change:

```sh
npm --prefix <gea checkout> run build:vite-plugin
GEA_WEB_PLUGIN_DIR="<gea checkout>/packages/vite-plugin-gea" \
GEA_WEB_RUNTIME_DIR="<gea checkout>/packages/gea" npm run test:browser
```

The same environment variables work with `gea dev`, `gea simulate`, and web
builds. Without them, packages resolve from the app/core installation as before.
Ship corresponding compiler/runtime and simulator changes together; selecting
an older installed artifact does not exercise the modified sources.
