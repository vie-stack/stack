# Renderer bench

The benchmark of `@js-stack/renderer` against `@solidtv/renderer` 2.1.0 with `@solidtv/solid`
2.0.0-1 and against `@lightningjs/renderer` 3.15.0: the same screen built three times
(`viestack.html`, `src/viestack/`; `solidtv.html`, `src/solidtv/`; `lightning.html`,
`src/lightning/`) and the same scripted remote keys run on each. The three-way results are under
[Three renderers](#three-renderers). How to run it on a desktop and on a
TV, and the home scene's results: the Benchmark section of
[`packages/renderer/README.md`](../../packages/renderer/README.md#benchmark).

Two scenes, picked by a parameter of the page:

- **home** (the default, so earlier numbers stay comparable): a hero with buttons, a top nav and 6
  rails of 20 posters; a focused card gets a border (`?scale`: it also scales up).
- **mixed** (`?scene=mixed&rows=<n>`, default 30 rows, 10 to 60): rows of different kinds, to see
  how the render work changes with the mix.

## The mixed scene

`src/mixed/scene.ts` holds the data, the sizes and the key script; `src/viestack/Mixed.tsx` and
`src/solidtv/Mixed.tsx` draw it; `src/mixed/run.ts` runs and measures it.

- A **side menu** on the left (a vertical list of 8 items), fixed while the page scrolls.
- A page of `rows` rows in a cycle of 10: banner rail (6 items of 1280x480), poster rail (20 of
  240x360), rail of wide 16:9 cards (15 of 400x225), poster rail, featured posters (12 of 360x540),
  a **vertical list** (10 rows of a 1200x120 thumbnail and two lines, 4 shown in a clip, scrolled
  inside), poster rail, wide rail, a **grid** (6 columns by 3 rows of 240x135 tiles), poster rail.
  Every item has a caption under it.
- Focus: a ring drawn outside the item and a change of its background; nothing scales.
- Images: the 120 posters of `scripts/images.mjs`, and `scripts/mixed-images.mjs` adds 60 wide
  images (640x360, for wide cards, list thumbnails and grid tiles) and 8 banners (1280x480) to
  `public/img/` (git-ignored). Rows reuse the pools, offset per row.
- Ours: rails are virtual (`./virtual`, `?virtual=0` makes every card), the page and each rail
  are layers, lists and grids are plain nodes; groups with `memory`, the grid a `grid` group.
  Solidtv: rails are `Row`s with every card made, lists `Column`s in a clipping view, the grid a
  `Column` of `Row`s with `plinko`, the menu a `Column`.
- **Rows made around the screen** (both pages, the default; `?vvirtual=0` makes every row):
  `rowWindow` keeps the rows within a screen's height above and below what the page shows for the
  focused row, and the page's `For` makes and drops the others. One key moves
  the page by less than a screen, so a row leaves while it is off the screen. The rows are 381 to
  704 px tall (wide rail 381, poster rail 516, list 636, banner 644, grid 681, featured 704). The
  bench windows them itself, the same way on both pages, so both make and drop the same rows at the
  same keys; `createVirtualList` of `@js-stack/renderer/virtual` now takes `itemSize` as a function
  of the index and could make the rows of our page instead. `@solidtv/solid` offers
  `VirtualColumn` (a fixed number of items around the selection, re-sliced as it moves) and
  `LazyColumn` (mounts items ahead as focus goes down, never removes them); neither places rows of
  different heights at the page's own scroll, so its page is a plain view with the same window
  and its own Up/Down (a `Column`'s `selected` is an index into its children, which change as rows
  come and go). A row made again is a new one: focus enters it as a group it has not been in.
- A rail that gets focus from Up or Down (from another row) jumps to its offset; Left and Right
  animate it. Otherwise the next fast Up or Down would pick its entry item from a rail still moving
  (`@vie-stack/focus` uses the live position on the screen), and the two pages would part.
- **Images** (`src/images.ts`, both scenes): `?images=generated` (the default: the PNGs above),
  `?images=real` (movie posters and backdrops as JPEG from the TMDB image CDN,
  `https://image.tmdb.org/t/p/<size><path>`, at the size nearest to the drawn one: w342 posters,
  w500 featured, w780 wide cards, w300 thumbnails and grid tiles, w1280 banners and the hero) or
  `?images=real-local` (the same files from `public/tmdb/`, so the network is left out). The paths
  are a fixed list in `src/tmdb-images.json` (120 posters, 80 backdrops) written by
  `TMDB_API_KEY=<token> node scripts/tmdb.mjs collect` (the key is read from the environment of that
  run only and never written); `node scripts/tmdb.mjs download` fetches the files into
  `public/tmdb/` (git-ignored, about 37 MB). No image file is committed. A 16:9 backdrop drawn in a
  1280x480 banner or the 1920x600 hero is stretched. This product uses the TMDB API but is not
  endorsed or certified by TMDB.

The **key script** (`mixedScript`, about 300 keys and 54 s with 30 rows): along the first cycle,
right along each rail (150 ms a key) and back fast (60 ms), down through the vertical list and back
up a little, around the grid; left into the menu, down it, up it, right back; down through every
row to the last (300 ms a key: lists and grids take a key per item or line), then up to the top at
120 ms a key (a held key). It simulates the moves of `@vie-stack/focus` (memory, else the item
nearest to the last focus; a column entered along it, its near end), so every key knows where
focus lands. `@solidtv/solid` enters a `Row` or `Column` at its `selected` child: its app sets
`selected` as `@vie-stack/focus` would pick before Up, Down or Left moves into a row it has not
been in. The run checks each key's landing against the script (`mismatches`): both apps make the
same moves. It also checks that they draw them: after each Up and Down, right after a frame the
renderer drew, one column of pixels through the content area (x 600) is read back with
`readPixels`; if it is one color from top to bottom, the content area drew nothing and the key
counts in `blank`. `bench` prints those runs and exits with 1, `tizen` marks them in its lines.
The read-back costs one small `readPixels` per Up or Down on both pages.

**What it measures** (`MixedResult` in `src/mixed/run.ts`): the home scene's numbers for the whole
run, plus key-to-frame latency (from a key press to the first draw call after it; p50, p95, max),
and the same numbers for each part of the script (`phases`: each row kind visited along, the menu,
scrolling down, scrolling up) and for the scroll keys by the kind of row they land in (`kinds`).
For the images: `imagesInMs` (from navigation start to the upload of the last of the first
screen's 9 images, counting uploads of an `ImageBitmap` or `<img>`, not text), `uploadMsLoad` and
`uploadMsRun` (main-thread time inside `texImage2D`/`texSubImage2D`, before and during the run,
`src/mixed/gl-time.ts`), `decodeMsAvg` (after the run, the first screen's files decoded again one
by one with `createImageBitmap` at their drawn size: the cost of the format, the same for both
pages; both renderers decode off the main thread), and `nodes` (renderer nodes alive at the end).
Both scenes also report `contextLost` (`webglcontextlost` events since the page loaded, as a GPU
out of memory would show) and `glError` (`gl.getError()` read once at the end of the run, 0 when
nothing failed). `uploadBytes` counts every `texImage2D` too, so a new atlas page counts its whole
size (16 MB) there even though no pixels are sent with it.

## The Lightning page

`src/lightning/` draws both scenes on `@lightningjs/renderer` 3.15.0 used directly, with no
framework: `RendererMain` with `WebGlRenderer`, `SdfTextRenderer` with the same MSDF Roboto atlas
the solidtv page loads (`public/fonts/`), the renderer's own `Rounded`, `RoundedWithBorder` and
`RoundedWithBorderAndShadow` shaders for corners, the home card's border and the ring of the mixed
scene, and nodes made with `createNode` and `createTextNode`. The page handles the keys and moves
focus itself, by the same rules the script simulates (`src/mixed/scene.ts`: memory, else the item
nearest to the last focus; `entryIndex`, `menuEntry`), and tweens with `node.animate` (the same
durations and ease-out as the other pages; a new tween on a node stops the old one where it is,
`src/lightning/util.ts`). The row window is the same `rowWindow`: rows are made with
`createNode` and dropped with `destroy()`. Every setting is the renderer's default but the stage
size, the pixel ratio of 1 and the clear color. Its texture memory manager then frees the
textures no node shows every 5 s once they pass 62 MB (half of its 124 MB critical threshold), and
at once past 124 MB (`@solidtv/renderer`'s default threshold is 200 MB): it holds fewer textures
than the others and uploads more, as rows come back.

Why directly: the bench measures renderers, and the renderer's own API is the thinnest layer there
is. A framework on top would add its own reactivity and component tree to the numbers; the
solidtv page already measures Solid on a renderer of this lineage.

Culling: like `@solidtv/renderer`, it skips a node whose box is off the screen with every node
under it. A container that scrolls (the page, a rail's track, a list's column) is made with no
width and height, so it is never culled itself and each child is tested on its own; a row gets its
real width and height, so rows off the screen are skipped as a whole. A container given the
screen's size while its children reach further would be culled once it scrolls away, and the
content area would draw nothing: the read-back after every Up and Down (`blank`) is 0 in every run
of this page, on the desktop and on the TV.

## The glide test page

`glide.html` (`src/glide/main.tsx`) is for trying `@js-stack/renderer/glide` with a remote. It
puts seven layouts one under the other, and the page scrolls between them:

- a row of posters (240x360);
- a row of 16:9 cards (400x225);
- a row of banners (1280x480, about one and a half per screen);
- a row of circles (150);
- a virtual rail of 200 items;
- a `Grid` of 6 x 8;
- a `Column` of 20.

The images are the bench's movie images from `public/tmdb/` (`?images=generated` or `real` for the
others). Every layout scrolls with one mode:

| Key                      | Mode                        |
| ------------------------ | --------------------------- |
| 1, Red                   | Eased 250 ms (the animator) |
| 2 (Green cycles 2, 3, 4) | Glide 1500 px/s             |
| 3                        | Glide 2500 px/s             |
| 4                        | Glide 4000 px/s             |
| 5, Yellow                | Glide catch-up              |
| Blue                     | The next mode               |

Up from the first row reaches a top bar with the same modes (OK picks one). `?mode=` picks the
mode to start with, otherwise the page starts with glide 2500. Catch-up is built in the page on
`glide.speed` only. Each frame, it sets a moving row's speed to 2.5 (`?catch=`) times the key rate
(the step between its last two targets over the time between them) times the distance left in
steps, and never below 1500 px/s. While a key repeats, the row keeps up with focus; once the keys
stop, the speed falls back to 1500 px/s and the row ends linearly. The overlay at the top right
shows the mode, the frames drawn per second ("idle" when nothing is drawn), the frames that came
more than 25 ms after the one before since the last mode change, and the focused item.

```bash
pnpm build
pnpm --filter example-renderer-bench tmdb download  # once
pnpm --filter example-renderer-bench glide-build    # dist-glide/: static files for Chrome 53 engines (webOS 4.5)
pnpm --filter example-renderer-bench glide -- --dist dist-glide --throttle 4 [--repeat 50]
```

`dist-glide/` is a plain static folder: `glide.html`, one classic script lowered to Chrome 53
syntax with the legacy polyfills first, the images and the font. Open it from any web server or
put it in a packaged TV app; no dev server is needed. `glide-build` fails when the script does not
parse as ES2016, or when it calls a built-in newer than Chrome 53 that the script does not guard.
The two guarded ones in there are the object spread helper's `Object.getOwnPropertyDescriptors`
and Solid's read of `Symbol.asyncIterator`.

`glide` runs `window.__glide.check()` in headless Chrome. For each layout and mode, it holds the
arrow along the layout for 2 s: one press, then a repeat every `--repeat` ms (default 100) after
400 ms. It then holds the arrow back the other way. It writes `results/glide*.{json,md}`. The
columns:

- **out**: the most pixels, and the number of frames, that the focused card was outside its
  layout's visible area (the screen for a row, the clip for the grid and the column).
- **gone**: the frames in which it was wholly outside. Every move costs at least one such frame,
  because focus moves before the layout does.
- **behind at release**: how far the layout still had to go after the last key, in items.
- **moving after release**: how long, in ms, the layout kept moving after the last key.
- **blank**: frames that showed an image not loaded yet.
- **fps**, slow frames and the worst gap.

A hold that leaves the layout, for example Down past the grid's last row, is marked "left it", and
its frames outside the layout are not counted.

What it showed on the desktop (Apple M2, headless Chrome 158, the `dist-glide` build; CPU 1x and
4x, a repeat every 100 ms; 4x also with a repeat every 50 ms):

- **Frames and blanks:** every hold in every mode ran at 60 fps with at most one slow frame, and
  no frame showed a blank card. The one exception is the eased banners, where the next banner
  showed unloaded for 2 to 10 frames.
- **Glide 1500 px/s** cannot keep up with keys every 100 ms on wide steps. At release it was 7 items
  behind on the posters, 10.6 on the 16:9 cards, 4.4 on the banners and 7.8 on the long rail. It then
  kept moving for 1.3 s, 3 s, 3.9 s and 1.5 s, and the focused card was off the screen for 145 to 270
  frames of a hold.
- **Glide 2500 px/s** keeps up on the posters and the circles (1.5 items behind, about 170 ms after
  release). It still falls 7 items behind on the 16:9 cards (1.2 s after release) and 3 on the
  banners (1.6 s).
- **Glide 4000 px/s** keeps up everywhere at a 100 ms repeat except on the banners (1 to 1.4 items,
  0.3 to 0.5 s). At a 50 ms repeat it falls 3 to 12 items behind on the posters, the 16:9 cards and
  the long rail.
- **Catch-up** was one item behind at release (the item of the last key itself) on every row, at
  both repeat rates. It stopped 50 to 117 ms after release, and the focused card was wholly off the
  screen for at most one frame per hold. The ease, for comparison, takes 250 ms after release, and
  its focused card is off the screen for about 30 frames of a Left hold.
- **Banners:** a step of 1312 px is longer than any fixed speed covers between keys every 100 ms.
  Only catch-up and the ease keep the focused banner on the screen.
- **Grid and column:** their steps are short, so every mode keeps up. Catch-up and the fixed
  glides stop 33 to 83 ms after release, the ease 250 ms.

## Run it

```bash
pnpm build
pnpm --filter example-renderer-bench tmdb download        # for --images real-local
pnpm --filter example-renderer-bench bench -- --scene mixed --rows 30 --throttle 1,4,6 --runs 3
pnpm --filter example-renderer-bench bench -- --scene mixed --rows 30 --vvirtual 0 --apps viestack,solidtv,lightning
pnpm --filter example-renderer-bench bench -- --scene mixed --rows 30 --images real-local --apps viestack,solidtv,lightning
pnpm --filter example-renderer-bench bench -- --scene mixed --rows 30 --apps lightning --merge
pnpm --filter example-renderer-bench tizen -- <TV_IP> --scene mixed --rows 30 --runs 5
pnpm --filter example-renderer-bench tizen -- <TV_IP> --scene mixed --rows 30 --runs 5 --warm
pnpm --filter example-renderer-bench tizen -- <TV_IP> --scene mixed --rows 30 --runs 5 --images real
pnpm --filter example-renderer-bench tizen -- <TV_IP> --scene mixed --rows 30 --runs 5 --apps lightning
pnpm --filter example-renderer-bench webos -- <DEVICE> --scene mixed --rows 30 --runs 5
pnpm --filter example-renderer-bench webos -- <DEVICE> --scene mixed --rows 30 --runs 5 --warm
```

`webos` is `tizen` for an LG webOS TV, with the same flags, writing `results/webos-<app>*.json` where `tizen` writes `results/tv-<app>*.json`: it packages the
pages as an `.ipk` (`ares-package`), installs and starts it with `ares-install` and `ares-launch` on
`<DEVICE>`, a TV registered with `ares-setup-device` (Developer Mode on, its key fetched with
`ares-novacom --getkey`), and closes it between launches. The build is lowered to `chrome53` for
the Chromium 53 of webOS 4.x (`--target` for another); `--inspect` prints the Web Inspector address
of the app on the TV (`ares-inspect`). Both scripts share `scripts/tv.mjs`: the flags, the build
into `dist-tv/` and the collector on port 5191, which the TV must reach.

`--apps` picks the pages (`bench`: `viestack,viestack-all,solidtv,lightning` by default; `tizen`:
`viestack,solidtv,lightning`, a different one first in each launch). `bench --merge` keeps the
results of the other pages in the file it writes and replaces those of `--apps`.

The desktop run writes `results/mixed[-allrows][-real|-real-local].{json,md}`; the TV run
`results/tv-<app>-mixed[-allrows][-real|-real-local][-warm].json`. `--warm` writes the first pass
to the same file as a run without it: keep a copy of that one first. When no result comes for 5
minutes (a page stalled on the TV), `tizen` starts the app again. In a browser:
`viestack.html?scene=mixed&rows=30&run&fps` (add `&vvirtual=0`, `&images=real`; the same on
`solidtv.html` and `lightning.html`). `&glide` (ours) scrolls each rail at a constant speed (`@js-stack/renderer/glide`) of one item per
90 ms (`&glide=<ms>` for another) instead of the 250 ms ease. A constant speed falls behind keys that
come faster than it moves, and the key script presses Left every 60 ms, ten times, then waits 400
ms: at about 94 ms per item or slower a rail is still moving at the next Down, which then enters the
row below from the moving card (a key off the script);
`bench -- --scene mixed --apps viestack,viestack-glide` runs both (`viestack-glide` is not in the
default `--apps`). On the desktop (headless Chrome 158, Apple M2, median of 3 runs,
CPU 1x, 4x, 6x) both kept 60 fps with 0 dropped frames, frame p95 16.7 ms, 0 keys off the script
and 0 blank reads; rAF work avg / p95 was 0.27 / 0.70, 0.24 / 1.10, 0.31 / 1.40 ms eased and 0.29 /
0.80, 0.13 / 0.70, 0.17 / 0.90 ms at a constant speed, and the main thread at 4x was busy 1480 and
1517 ms of the 55 s run (one profile each).

## As a desktop app

`desktop/` is the bench as a desktop app for macOS, Windows and Linux: the unchanged `src/` in a
Tauri 2 window, through `tvs` (`@vie-stack/cli`). `tvs.config.ts` holds the `desktop` section;
`desktop/src-tauri/` is the project `tvs init desktop` wrote (the minimal `main.rs`, `Cargo.toml`,
the icons, and the `tauri.conf.json` that `tvs` writes from the config on every run). It needs Rust
and the OS's web engine tools (`tvs doctor` lists them); `@tauri-apps/cli` is a devDependency.

```bash
pnpm build
cd examples/renderer-bench
pnpm exec tvs doctor
pnpm exec tvs run desktop      # a window on the dev server (port 5190), home screen of viestack.html
pnpm exec tvs build desktop    # the release build and the package of this OS, in dist-tv/<platform>/
```

The window opens `viestack.html`; Back (Escape) goes to the launcher with the other pages. Each OS
builds its own package: a `.dmg` on macOS, a setup `.exe` on Windows, a `.deb` and an `.AppImage`
on Linux. Not run in CI.

## Results

Samsung Tizen 5.5 TV (2020, Chromium 69 engine, 1920x1080): the median of 5 launches of the packaged
app, both renderers in each launch, in turn first. Desktop: headless Chrome 158 on an Apple M2,
ANGLE Metal, median of 3 runs. 30 rows, rows made around the screen unless the table says
otherwise; generated images unless it says otherwise; 0 keys off the script in every run.

### Three renderers

The same TV and desktop as below, every mode of both scenes, 0 keys off the script and 0 blank
reads of the content area on every page. Ours and solidtv are the runs below (both pages in each
launch, in turn first); lightning was measured on the same TV the same day, alone in each launch
(`--apps lightning`, 5 launches per mode), and on the same desktop with `--apps lightning --merge`.
The home scene has no key-to-frame or node count.

TV, median of 5 launches:

| Run                      | Renderer  | fps  | dropped | frame p50 / p95 (ms) | draw calls | textures (MB) | uploads (MB) | first frame (ms) | key to frame p50 / p95 (ms) | rAF work avg / p95 (ms) | nodes |
| ------------------------ | --------- | ---- | ------- | -------------------- | ---------- | ------------- | ------------ | ---------------- | --------------------------- | ----------------------- | ----- |
| mixed, cold              | ours      | 55.8 | 168     | 17.3 / 24.2          | 18         | 97.1          | 180.2        | 506              | 12.3 / 28.7                 | 1.7 / 5.8               | 274   |
| mixed, cold              | solidtv   | 54.9 | 223     | 17.7 / 26.3          | 43         | 128.1         | 220.8        | 749              | 11.0 / 26.5                 | 1.3 / 4.8               | 418   |
| mixed, cold              | lightning | 45.5 | 809     | 17.7 / 43.6          | 77         | 84.8          | 375.0        | 744              | 14.9 / 38.2                 | 4.6 / 12.9              | 416   |
| mixed, warm              | ours      | 55.5 | 163     | 17.4 / 23.8          | 19         | 97.1          | 146.5        | 506              | 11.5 / 21.1                 | 1.3 / 3.3               | 274   |
| mixed, warm              | solidtv   | 54.9 | 148     | 18.4 / 24.2          | 43         | 128.1         | 151.1        | 1617             | 10.9 / 18.3                 | 1.1 / 2.7               | 418   |
| mixed, warm              | lightning | 44.9 | 840     | 17.6 / 44.7          | 77         | 84.4          | 213.4        | 744              | 14.5 / 37.0                 | 3.6 / 8.7               | 416   |
| mixed, every row made    | ours      | 55.5 | 152     | 17.3 / 24.2          | 18         | 101.8         | 66.1         | 873              | 13.2 / 20.2                 | 3.3 / 8.5               | 1790  |
| mixed, every row made    | solidtv   | 55.0 | 183     | 18.1 / 25.4          | 43         | 115.5         | 220.0        | 1169             | 9.8 / 17.4                  | 1.3 / 4.6               | 2510  |
| mixed, every row made    | lightning | 45.5 | 811     | 17.7 / 43.3          | 77         | 84.2          | 385.1        | 1392             | 12.8 / 34.9                 | 4.7 / 12.9              | 2496  |
| mixed, real-local images | ours      | 55.0 | 233     | 17.2 / 25.2          | 18         | 97.1          | 244.1        | 527              | 12.7 / 30.8                 | 1.8 / 6.0               | 274   |
| mixed, real-local images | solidtv   | 55.1 | 239     | 17.4 / 27.1          | 43         | 147.8         | 281.0        | 899              | 11.3 / 27.1                 | 1.6 / 5.5               | 418   |
| mixed, real-local images | lightning | 45.2 | 837     | 17.8 / 43.9          | 77         | 84.1          | 393.5        | 759              | 14.7 / 39.5                 | 4.8 / 13.7              | 416   |
| mixed, real images (CDN) | ours      | 55.6 | 192     | 17.2 / 24.8          | 18         | 97.1          | 241.9        | 469              | 12.8 / 31.1                 | 1.8 / 5.8               | 274   |
| mixed, real images (CDN) | solidtv   | 54.8 | 224     | 17.5 / 26.5          | 43         | 147.8         | 280.8        | 709              | 11.4 / 26.1                 | 1.5 / 5.3               | 418   |
| mixed, real images (CDN) | lightning | 45.1 | 856     | 18.0 / 44.7          | 77         | 84.1          | 393.3        | 779              | 14.5 / 40.2                 | 4.9 / 14.0              | 416   |
| home, cold               | ours      | 54.9 | 19      | 18.7 / 23.3          | 13         | 53.8          | 11.2         | 415              | -                           | 1.6 / 5.3               | -     |
| home, cold               | solidtv   | 53.3 | 43      | 18.4 / 26.5          | 42         | 58.3          | 55.2         | 721              | -                           | 1.5 / 5.1               | -     |
| home, cold               | lightning | 42.6 | 188     | 17.9 / 49.2          | 64         | 56.1          | 74.3         | 850              | -                           | 5.7 / 17.6              | -     |
| home, warm               | ours      | 55.9 | 14      | 17.0 / 22.7          | 13         | 53.8          | 7.3          | 430              | -                           | 0.9 / 2.6               | -     |
| home, warm               | solidtv   | 56.6 | 14      | 16.9 / 21.4          | 48         | 58.3          | 7.1          | 691              | -                           | 0.3 / 1.2               | -     |
| home, warm               | lightning | 51.8 | 87      | 16.9 / 39.5          | 73         | 49.4          | 31.1         | 850              | -                           | 1.6 / 7.3               | -     |

LG webOS TV (TV_KH: 55UM7300PTA, 2019, webOS 4.5, firmware 05.40.97, Chromium 53 engine,
1920x1080), median of 5 launches of the packaged app (`webos -- <DEVICE> --apps viestack,solidtv`),
both pages in each launch, in turn first; 0 keys off the script and 0 blank reads of the content
area in every run of both pages. Lightning was not measured on LG yet (its page runs there: in a
run stopped early it drew the mixed scene in 5 launches with 0 blank reads, and the home scene in 1). Measured on main at 2ba53ee (the 128 MB `imageBudget`
of #19 included) with this script, so ours' texture and upload numbers are not those of the
Samsung table above, which was measured before #19.

| Run                      | Renderer | fps  | dropped | frame p50 / p95 (ms) | draw calls | textures (MB) | uploads (MB) | first frame (ms) | key to frame p50 / p95 (ms) | rAF work avg / p95 (ms) | nodes |
| ------------------------ | -------- | ---- | ------- | -------------------- | ---------- | ------------- | ------------ | ---------------- | --------------------------- | ----------------------- | ----- |
| mixed, cold              | ours     | 53.2 | 404     | 16.7 / 33.3          | 20         | 129.1         | 377.4        | 654              | 13.5 / 49.6                 | 4.6 / 12.0              | 274   |
| mixed, cold              | solidtv  | 24.2 | 2413    | 16.7 / 133.3         | 43         | 126.6         | 180.7        | 1444             | 25.5 / 86.5                 | 5.5 / 14.3              | 418   |
| mixed, warm              | ours     | 56.4 | 208     | 16.7 / 16.7          | 24         | 129.1         | 300.3        | 766              | 13.1 / 31.1                 | 3.6 / 9.3               | 274   |
| mixed, warm              | solidtv  | 24.5 | 2375    | 16.7 / 133.3         | 43         | 126.6         | 106.7        | 1388             | 21.1 / 75.2                 | 4.6 / 12.2              | 418   |
| mixed, every row made    | ours     | 54.9 | 308     | 16.7 / 16.7          | 19         | 229.8         | 230.5        | 1622             | 14.7 / 27.4                 | 7.3 / 14.8              | 1790  |
| mixed, every row made    | solidtv  | 24.1 | 2429    | 16.7 / 133.3         | 43         | 115.5         | 194.4        | 2548             | 17.4 / 82.0                 | 5.6 / 13.7              | 2510  |
| mixed, real-local images | ours     | 52.2 | 470     | 16.7 / 33.3          | 19         | 129.1         | 502.2        | 1037             | 13.3 / 53.9                 | 4.9 / 13.4              | 274   |
| mixed, real-local images | solidtv  | 22.8 | 2542    | 16.7 / 133.3         | 42         | 121.5         | 237.2        | 1374             | 23.8 / 91.8                 | 6.5 / 18.6              | 418   |
| mixed, real images (CDN) | ours     | 52.4 | 453     | 16.7 / 33.3          | 19         | 129.1         | 501.4        | 808              | 13.6 / 49.1                 | 4.8 / 12.9              | 274   |
| mixed, real images (CDN) | solidtv  | 23.1 | 2482    | 16.7 / 133.3         | 42         | 138.1         | 232.9        | 2061             | 26.4 / 91.7                 | 6.3 / 17.9              | 418   |
| home, cold               | ours     | 57.6 | 26      | 16.7 / 16.7          | 12         | 117.4         | 9.6          | 626              | -                           | 2.5 / 8.4               | -     |
| home, cold               | solidtv  | 23.8 | 392     | 16.7 / 133.3         | 40         | 58.3          | 46.2         | 1241             | -                           | 5.1 / 15.9              | -     |

- **solidtv holds about 24 fps on this TV in every mode, the home scene included**, with a frame
  p95 of 133 ms and about 2,400 frames dropped in the mixed scene, against 52 to 56 fps and 200 to
  470 dropped for ours. Its rAF work is 5 to 6 ms a frame, close to ours (4.6 to 7.3 ms), so the
  time is not in the page's JavaScript.
- **Ours** keeps a frame p50 of 16.7 ms everywhere and a p95 of 16.7 to 33.3 ms; key to frame p50
  is 13 to 15 ms against 17 to 26 for solidtv, p95 27 to 54 against 75 to 92.
- **Against the 2020 Samsung** (Chromium 69): ours drops more on the older LG (404 against 168
  cold) and works about 3 times as long per frame (4.6 against 1.7 ms), but stays near 53 fps;
  solidtv falls from 55 to 24 fps. First frames are slower on LG (654 against 506 ms for ours, 1444
  against 749 for solidtv).
- **Textures**: with the 128 MB budget ours holds 129 MB in the mixed scene (230 MB with every row
  made) and uploads 377 MB cold; solidtv 127 MB and 181 MB.

Desktop (headless Chrome, Apple M2; median of 3 runs, 5 for home):

| Run                      | CPU | Renderer  | dropped | draw calls | textures (MB) | uploads (MB) | first frame (ms) | key to frame p50 / p95 (ms) | rAF work avg / p95 (ms) | nodes | JS heap (MB) |
| ------------------------ | --- | --------- | ------- | ---------- | ------------- | ------------ | ---------------- | --------------------------- | ----------------------- | ----- | ------------ |
| mixed                    | 1x  | ours      | 0       | 18         | 97.1          | 175.6        | 51               | 9.7 / 18.1                  | 0.06 / 0.20             | 274   | 4.3          |
| mixed                    | 1x  | solidtv   | 1       | 43         | 128.1         | 231.5        | 80               | 10.3 / 17.9                 | 0.06 / 0.20             | 418   | 5.2          |
| mixed                    | 1x  | lightning | 2       | 77         | 84.2          | 405.2        | 136              | 11.3 / 29.2                 | 0.28 / 0.70             | 416   | 5.8          |
| mixed                    | 4x  | ours      | 0       | 18         | 97.1          | 180.9        | 133              | 9.6 / 17.6                  | 0.15 / 0.80             | 274   | 4.3          |
| mixed                    | 4x  | solidtv   | 0       | 43         | 128.1         | 230.7        | 174              | 9.8 / 17.3                  | 0.14 / 0.70             | 418   | 5.2          |
| mixed                    | 4x  | lightning | 2       | 77         | 84.2          | 405.4        | 195              | 10.4 / 28.2                 | 1.04 / 2.70             | 416   | 5.8          |
| mixed                    | 6x  | ours      | 0       | 18         | 97.1          | 181.6        | 196              | 9.4 / 18.0                  | 0.20 / 1.10             | 274   | 4.3          |
| mixed                    | 6x  | solidtv   | 0       | 43         | 128.1         | 230.9        | 262              | 8.6 / 17.6                  | 0.19 / 1.00             | 418   | 5.2          |
| mixed                    | 6x  | lightning | 10      | 77         | 84.7          | 405.6        | 292              | 11.2 / 28.6                 | 1.12 / 3.40             | 416   | 5.8          |
| mixed, every row made    | 1x  | ours      | 0       | 18         | 101.8         | 68.1         | 66               | 10.0 / 18.3                 | 0.12 / 0.30             | 1790  | 6.1          |
| mixed, every row made    | 1x  | solidtv   | 0       | 44         | 115.5         | 230.7        | 74               | 10.9 / 18.0                 | 0.16 / 0.50             | 2510  | 7.1          |
| mixed, every row made    | 1x  | lightning | 2       | 77         | 84.3          | 409.2        | 113              | 11.4 / 29.8                 | 0.32 / 0.80             | 2496  | 12.6         |
| mixed, every row made    | 4x  | ours      | 0       | 18         | 101.8         | 68.6         | 169              | 8.9 / 17.6                  | 0.33 / 1.10             | 1790  | 6.1          |
| mixed, every row made    | 4x  | solidtv   | 0       | 44         | 115.5         | 230.1        | 213              | 10.0 / 17.4                 | 0.11 / 0.50             | 2510  | 7.1          |
| mixed, every row made    | 4x  | lightning | 3       | 77         | 84.4          | 409.6        | 299              | 11.2 / 28.3                 | 1.55 / 4.00             | 2496  | 12.6         |
| mixed, every row made    | 6x  | ours      | 0       | 18         | 117.8         | 83.9         | 244              | 9.6 / 18.4                  | 0.49 / 1.80             | 1790  | 6.0          |
| mixed, every row made    | 6x  | solidtv   | 0       | 44         | 115.5         | 230.1        | 323              | 8.8 / 17.0                  | 0.17 / 0.90             | 2510  | 7.1          |
| mixed, every row made    | 6x  | lightning | 11      | 77         | 84.4          | 409.5        | 452              | 11.4 / 29.8                 | 2.29 / 6.00             | 2496  | 12.6         |
| mixed, real-local images | 1x  | ours      | 0       | 18         | 97.1          | 225.5        | 51               | 10.7 / 18.5                 | 0.25 / 0.70             | 274   | 4.3          |
| mixed, real-local images | 1x  | solidtv   | 0       | 43         | 116.1         | 292.3        | 91               | 10.3 / 18.2                 | 0.06 / 0.20             | 418   | 5.2          |
| mixed, real-local images | 1x  | lightning | 1       | 77         | 84.2          | 422.6        | 154              | 12.1 / 30.9                 | 0.53 / 1.60             | 416   | 5.9          |
| mixed, real-local images | 4x  | ours      | 0       | 18         | 97.1          | 228.7        | 134              | 8.5 / 17.2                  | 0.18 / 0.90             | 274   | 4.3          |
| mixed, real-local images | 4x  | solidtv   | 0       | 43         | 116.1         | 291.8        | 172              | 8.1 / 17.0                  | 0.14 / 0.70             | 418   | 5.2          |
| mixed, real-local images | 4x  | lightning | 11      | 77         | 84.2          | 422.6        | 276              | 11.4 / 29.1                 | 1.39 / 3.50             | 416   | 5.9          |
| mixed, real images (CDN) | 1x  | ours      | 0       | 18         | 97.1          | 227.1        | 48               | 11.0 / 18.5                 | 0.27 / 0.80             | 274   | 4.3          |
| mixed, real images (CDN) | 1x  | solidtv   | 0       | 43         | 147.8         | 289.7        | 142              | 10.1 / 16.8                 | 0.21 / 0.50             | 418   | 5.3          |
| mixed, real images (CDN) | 1x  | lightning | 2       | 76         | 84.3          | 423.9        | 194              | 12.0 / 30.1                 | 0.65 / 2.00             | 416   | 5.9          |
| mixed, real images (CDN) | 4x  | ours      | 0       | 18         | 97.1          | 227.5        | 115              | 8.7 / 17.8                  | 0.16 / 0.80             | 274   | 4.3          |
| mixed, real images (CDN) | 4x  | solidtv   | 57      | 43         | 147.8         | 292.3        | 337              | 8.6 / 16.5                  | 0.54 / 1.60             | 418   | 5.3          |
| mixed, real images (CDN) | 4x  | lightning | 2       | 76         | 84.2          | 423.2        | 189              | 11.0 / 28.3                 | 1.39 / 3.60             | 416   | 5.9          |
| home                     | 1x  | ours      | 0       | 13         | 53.8          | 11.4         | 48               | -                           | 0.34 / 0.80             | -     | 3.3          |
| home                     | 1x  | solidtv   | 0       | 42         | 58.3          | 57.7         | 78               | -                           | 0.27 / 0.70             | -     | 4.2          |
| home                     | 1x  | lightning | 0       | 65         | 56.1          | 79.7         | 137              | -                           | 0.24 / 0.60             | -     | 5.2          |
| home                     | 4x  | ours      | 0       | 13         | 53.8          | 11.2         | 122              | -                           | 0.13 / 0.70             | -     | 3.3          |
| home                     | 4x  | solidtv   | 0       | 42         | 58.3          | 57.4         | 166              | -                           | 0.11 / 0.60             | -     | 4.1          |
| home                     | 4x  | lightning | 0       | 65         | 56.1          | 79.6         | 195              | -                           | 1.05 / 2.80             | -     | 5.2          |

- **On the TV, `@lightningjs/renderer` drops 4 to 5 times as many frames** as the other two in
  every mode of the mixed scene (809 against 168 and 223 cold; 837 against 233 and 239 with
  real-local JPEGs; 856 against 192 and 224 from the CDN), and holds about 45 fps against 55,
  with a frame p95 of 43 to 45 ms against 24 to 27. Its rAF work is 4.6 ms a frame (p95 12.9)
  against 1.7 and 1.3. It drops the most along the rails (231 frames in the poster part against
  27 and 60) and while scrolling (185 down, 158 up). The home scene shows the same: 188 dropped
  against 19 and 43, and 87 against 14 and 14 in a second pass.
- **Where its time goes** (desktop CPU profile at 4x, the same key script): 7.3 s of main-thread
  work (the median of 3 profiles, 6.5 to 9.7 s) against 2.4 s for ours and 2.0 s for solidtv, most of it inside the renderer: its update
  pass over the nodes, `addQuad`, and a render operation per text node (SDF text is drawn
  node by node, which is also why it makes 77 draw calls a frame against 18 and 43). Nothing in
  the page's own code shows in the profile.
- **Textures and uploads.** It holds the fewest textures (84 MB, against 97 and 128) and uploads
  the most (375 MB cold, against 180 and 221): its memory manager frees textures past 62 MB every
  5 s, and rows that come back are uploaded again. With every row made it uploads as much
  (385 MB): the textures are freed while their nodes stay.
- **First frame** on the TV is 744 ms (ours 506, solidtv 749); 1392 ms with every row made.
- **Desktop**: no page drops more than a handful of frames at any CPU rate; lightning's rAF work
  is 4 to 7 times the others' at 4x (1.04 ms against 0.15 and 0.14), and its key to frame p95
  about 29 ms against 18.
- **Size**: the lightning page is 77.6 KB gzip of JavaScript (59.4 KB of it the renderer), ours
  59.2 KB, solidtv 114.9 KB (the sizes tables in `results/`).

### What changed in solidtv's numbers

The first results of this scene measured a solidtv page that drew nothing but its menu once it had
scrolled past the first screen. Its page view had no height, so `@solidtv/solid` gave it its
parent's 1080 px, and `@solidtv/renderer` culls a view that leaves the screen (plus a 100 px margin)
with every node under it: after about three Down keys the content area was empty. The page view now
has the height of all its rows (`pageHeight`), and the run reads the content area back after every
Up and Down (`blank`, 0 in every run below). Drawing the whole screen, solidtv's numbers on the TV
went from 10 to 43 draw calls a frame, from 46.8 to 128.1 MB of textures, from 54 to 221 MB
uploaded, from 0.6 to 1.3 ms of rAF work, and from a frame p95 of 29.3 to 26.3 ms (204 to 223
dropped frames). Our page was not affected: its numbers are the same within the noise of a run.

### TV

| Run               | Renderer | fps  | dropped | frame p50 / p95 (ms) | draw calls | textures (MB) | uploads (MB) | first frame (ms) | key to frame p50 / p95 (ms) | rAF work avg / p95 (ms) | nodes |
| ----------------- | -------- | ---- | ------- | -------------------- | ---------- | ------------- | ------------ | ---------------- | --------------------------- | ----------------------- | ----- |
| cold              | ours     | 55.8 | 168     | 17.3 / 24.2          | 18         | 97.1          | 180.2        | 507              | 12.3 / 28.7                 | 1.7 / 5.8               | 274   |
| cold              | solidtv  | 54.9 | 223     | 17.7 / 26.3          | 43         | 128.1         | 220.8        | 749              | 11.0 / 26.5                 | 1.3 / 4.8               | 418   |
| warm              | ours     | 55.5 | 163     | 17.4 / 23.8          | 19         | 97.1          | 146.5        | 507              | 11.5 / 21.1                 | 1.3 / 3.3               | 274   |
| warm              | solidtv  | 54.9 | 148     | 18.4 / 24.3          | 43         | 128.1         | 151.1        | 1617             | 10.9 / 18.3                 | 1.1 / 2.7               | 418   |
| every row made    | ours     | 55.5 | 152     | 17.3 / 24.2          | 18         | 101.8         | 66.1         | 873              | 13.2 / 20.2                 | 3.3 / 8.5               | 1790  |
| every row made    | solidtv  | 55.0 | 183     | 18.1 / 25.4          | 43         | 115.5         | 220.0        | 1169             | 9.8 / 17.4                  | 1.3 / 4.6               | 2510  |
| real-local images | ours     | 55.0 | 233     | 17.2 / 25.2          | 18         | 97.1          | 244.1        | 527              | 12.7 / 30.8                 | 1.8 / 6.0               | 274   |
| real-local images | solidtv  | 55.1 | 239     | 17.4 / 27.1          | 43         | 147.8         | 281.0        | 899              | 11.3 / 27.1                 | 1.6 / 5.5               | 418   |
| real images (CDN) | ours     | 55.6 | 192     | 17.2 / 24.8          | 18         | 97.1          | 241.9        | 469              | 12.8 / 31.1                 | 1.8 / 5.8               | 274   |
| real images (CDN) | solidtv  | 54.8 | 224     | 17.5 / 26.5          | 43         | 147.8         | 280.8        | 709              | 11.4 / 26.1                 | 1.5 / 5.3               | 418   |

Warm is the second pass of the key script in the same page (`--warm`). A cold launch is the first
pass of the warm runs: each launch starts the app afresh.

By part of the script (cold; each cell ours / solidtv):

| Part        | keys | dropped | frame p95 (ms) | key to frame p50 (ms) | key to frame p95 (ms) | draw calls | uploads (MB) | rAF work (ms) |
| ----------- | ---- | ------- | -------------- | --------------------- | --------------------- | ---------- | ------------ | ------------- |
| banner      | 10   | 6 / 7   | 23.8 / 28.0    | 14.8 / 11.2           | 22.5 / 21.6           | 13 / 22    | 0.1 / 5.8    | 2.1 / 2.3     |
| poster      | 84   | 27 / 60 | 23.7 / 26.7    | 11.4 / 10.1           | 20.2 / 17.9           | 18 / 41    | 6.4 / 66.0   | 1.7 / 1.6     |
| wide        | 42   | 7 / 20  | 23.2 / 25.1    | 11.7 / 10.5           | 18.4 / 17.3           | 18 / 62    | 4.0 / 28.5   | 1.9 / 1.6     |
| featured    | 21   | 4 / 19  | 23.0 / 27.2    | 11.1 / 11.4           | 18.6 / 20.0           | 16 / 34    | 7.8 / 17.8   | 1.7 / 1.6     |
| list        | 16   | 4 / 12  | 22.5 / 25.0    | 8.6 / 6.8             | 18.0 / 17.2           | 16 / 40    | 3.5 / 12.8   | 1.3 / 1.2     |
| grid        | 13   | 7 / 3   | 17.9 / 19.7    | 12.4 / 10.1           | 26.2 / 16.8           | 16 / 61    | 33.4 / 3.7   | 0.7 / 0.3     |
| menu        | 16   | 0 / 0   | 17.0 / 17.1    | 9.6 / 9.3             | 16.7 / 15.8           | 18 / 36    | 2.1 / 0.5    | 0.1 / 0.1     |
| scroll down | 42   | 54 / 58 | 25.6 / 27.5    | 14.5 / 13.9           | 33.5 / 31.2           | 20 / 42    | 81.3 / 58.3  | 2.1 / 1.4     |
| scroll up   | 62   | 51 / 38 | 27.4 / 27.3    | 13.6 / 12.5           | 26.1 / 23.4           | 18 / 42    | 34.7 / 27.3  | 2.1 / 1.5     |

### TV: rows made around the screen, or every row made

|                   | Renderer | nodes alive | textures (MB) | uploads (MB) | first frame (ms) | fps  | dropped | rAF work avg / p95 (ms) | scroll down: uploads (MB), key to frame p95 (ms) |
| ----------------- | -------- | ----------- | ------------- | ------------ | ---------------- | ---- | ------- | ----------------------- | ------------------------------------------------ |
| around the screen | ours     | 274         | 97.1          | 180.2        | 507              | 55.8 | 168     | 1.7 / 5.8               | 81.3, 33.5                                       |
| around the screen | solidtv  | 418         | 128.1         | 220.8        | 749              | 54.9 | 223     | 1.3 / 4.8               | 58.3, 31.2                                       |
| every row         | ours     | 1790        | 101.8         | 66.1         | 873              | 55.5 | 152     | 3.3 / 8.5               | 15.8, 20.2                                       |
| every row         | solidtv  | 2510        | 115.5         | 220.0        | 1169             | 55.0 | 183     | 1.3 / 4.6               | 58.4, 16.9                                       |

### Images

TV, cold. "First screen in" is from navigation start to the upload of the last of the 9 images of
the first screen; "decode" is `createImageBitmap` of one of those files at its drawn size.

| Images          | Renderer | first frame (ms) | first screen in (ms) | upload ms load / run | decode ms per image | textures (MB) | uploads (MB) | fps  | dropped | scroll down: dropped, frame p95 (ms) | scroll up: dropped, frame p95 (ms) |
| --------------- | -------- | ---------------- | -------------------- | -------------------- | ------------------- | ------------- | ------------ | ---- | ------- | ------------------------------------ | ---------------------------------- |
| generated PNG   | ours     | 507              | 1110                 | 233 / 299            | 40.8                | 97.1          | 180.2        | 55.8 | 168     | 54, 25.6                             | 51, 27.4                           |
| generated PNG   | solidtv  | 749              | 957                  | 118 / 624            | 36.4                | 128.1         | 220.8        | 54.9 | 223     | 58, 27.5                             | 38, 27.3                           |
| real-local JPEG | ours     | 527              | 939                  | 27 / 190             | 46.9                | 97.1          | 244.1        | 55.0 | 233     | 58, 26.4                             | 108, 30.4                          |
| real-local JPEG | solidtv  | 899              | 1188                 | 184 / 1097           | 45.0                | 147.8         | 281.0        | 55.1 | 239     | 53, 26.4                             | 46, 31.1                           |
| real JPEG (CDN) | ours     | 469              | 942                  | 26 / 161             | 46.7                | 97.1          | 241.9        | 55.6 | 192     | 60, 26.2                             | 48, 28.1                           |
| real JPEG (CDN) | solidtv  | 709              | 1462                 | 181 / 1073           | 44.5                | 147.8         | 280.8        | 54.8 | 224     | 55, 26.5                             | 48, 30.9                           |

First frames differ from launch to launch, solidtv's most, and in alternate launches, as the two
pages take turns running first: with the row window solidtv's first frame is 679 to 899 ms in one
half of the launches and 1567 to 2805 ms in the other; ours is 429 to 775 ms. The tables give the
medians; each launch is in the JSON files (`runs`).

Desktop at 1x and 4x CPU:

| CPU | Images          | Renderer | first frame (ms) | first screen in (ms) | upload ms load / run | decode ms per image | textures (MB) | uploads (MB) | fps  | dropped | scroll down: dropped, frame p95 (ms) | scroll up: dropped, frame p95 (ms) |
| --- | --------------- | -------- | ---------------- | -------------------- | -------------------- | ------------------- | ------------- | ------------ | ---- | ------- | ------------------------------------ | ---------------------------------- |
| 1x  | generated PNG   | ours     | 51               | 82                   | 13 / 33              | 1.4                 | 97.1          | 175.6        | 60.0 | 0       | 0, 16.7                              | 0, 16.8                            |
| 4x  | generated PNG   | ours     | 133              | 192                  | 47 / 129             | 5.1                 | 97.1          | 180.9        | 60.0 | 0       | 0, 16.7                              | 0, 16.7                            |
| 1x  | generated PNG   | solidtv  | 80               | 100                  | 3 / 18               | 1.8                 | 128.1         | 231.5        | 60.0 | 1       | 0, 16.8                              | 0, 16.7                            |
| 4x  | generated PNG   | solidtv  | 174              | 212                  | 14 / 56              | 4.8                 | 128.1         | 230.7        | 60.0 | 0       | 0, 16.7                              | 0, 16.7                            |
| 1x  | real-local JPEG | ours     | 51               | 84                   | 22 / 103             | 5.5                 | 97.1          | 225.5        | 60.0 | 0       | 0, 16.7                              | 0, 16.7                            |
| 4x  | real-local JPEG | ours     | 134              | 207                  | 53 / 158             | 9.4                 | 97.1          | 228.7        | 60.0 | 0       | 0, 16.7                              | 0, 16.7                            |
| 1x  | real-local JPEG | solidtv  | 91               | 110                  | 5 / 33               | 3.3                 | 116.1         | 292.3        | 60.0 | 0       | 0, 16.7                              | 0, 16.7                            |
| 4x  | real-local JPEG | solidtv  | 172              | 206                  | 18 / 116             | 9.7                 | 116.1         | 291.8        | 60.0 | 0       | 0, 16.7                              | 0, 16.7                            |
| 1x  | real JPEG (CDN) | ours     | 48               | 632                  | 17 / 108             | 5.4                 | 97.1          | 227.1        | 60.0 | 0       | 0, 16.7                              | 0, 16.7                            |
| 4x  | real JPEG (CDN) | ours     | 115              | 811                  | 38 / 149             | 9.4                 | 97.1          | 227.5        | 60.0 | 0       | 0, 16.7                              | 0, 16.7                            |
| 1x  | real JPEG (CDN) | solidtv  | 142              | 839                  | 5 / 82               | 9.3                 | 147.8         | 289.7        | 60.0 | 0       | 0, 16.8                              | 0, 16.7                            |
| 4x  | real JPEG (CDN) | solidtv  | 337              | 971                  | 22 / 296             | 11.4                | 147.8         | 292.3        | 59.0 | 57      | 19, 16.8                             | 0, 16.8                            |

### Desktop

No desktop run drops a frame, even at 6x CPU: there the two differ in uploads, CPU work per
frame and first frame.

Rows made around the screen:

| CPU | Renderer               | fps  | dropped | frame p50 / p95 (ms) | draw calls | textures (MB) | uploads (MB) | first frame (ms) | key to frame p50 / p95 (ms) | rAF work avg / p95 (ms) | nodes | JS heap (MB) |
| --- | ---------------------- | ---- | ------- | -------------------- | ---------- | ------------- | ------------ | ---------------- | --------------------------- | ----------------------- | ----- | ------------ |
| 1x  | ours                   | 60.0 | 0       | 16.7 / 16.7          | 18         | 97.1          | 175.6        | 51               | 9.7 / 18.1                  | 0.1 / 0.2               | 274   | 4.3          |
| 4x  | ours                   | 60.0 | 0       | 16.7 / 16.7          | 18         | 97.1          | 180.9        | 133              | 9.6 / 17.6                  | 0.1 / 0.8               | 274   | 4.3          |
| 6x  | ours                   | 60.0 | 0       | 16.7 / 16.8          | 18         | 97.1          | 181.6        | 196              | 9.4 / 18.0                  | 0.2 / 1.1               | 274   | 4.3          |
| 1x  | ours, no virtual rails | 60.0 | 0       | 16.7 / 16.7          | 18         | 83.4          | 212.4        | 52               | 10.2 / 17.7                 | 0.1 / 0.2               | 423   | 4.4          |
| 4x  | ours, no virtual rails | 60.0 | 0       | 16.7 / 16.7          | 18         | 83.4          | 213.1        | 127              | 8.3 / 17.5                  | 0.2 / 0.8               | 423   | 4.4          |
| 6x  | ours, no virtual rails | 60.0 | 0       | 16.7 / 16.7          | 18         | 83.4          | 213.2        | 167              | 8.4 / 17.3                  | 0.2 / 1.3               | 423   | 4.4          |
| 1x  | solidtv                | 60.0 | 1       | 16.7 / 16.7          | 43         | 128.1         | 231.5        | 80               | 10.3 / 17.9                 | 0.1 / 0.2               | 418   | 5.2          |
| 4x  | solidtv                | 60.0 | 0       | 16.7 / 16.7          | 43         | 128.1         | 230.7        | 174              | 9.8 / 17.3                  | 0.1 / 0.7               | 418   | 5.2          |
| 6x  | solidtv                | 60.0 | 0       | 16.7 / 16.7          | 43         | 128.1         | 230.9        | 262              | 8.6 / 17.6                  | 0.2 / 1.0               | 418   | 5.2          |

Every row made:

| CPU | Renderer | fps  | dropped | frame p50 / p95 (ms) | draw calls | textures (MB) | uploads (MB) | first frame (ms) | key to frame p50 / p95 (ms) | rAF work avg / p95 (ms) | nodes | JS heap (MB) |
| --- | -------- | ---- | ------- | -------------------- | ---------- | ------------- | ------------ | ---------------- | --------------------------- | ----------------------- | ----- | ------------ |
| 1x  | ours     | 60.0 | 0       | 16.7 / 16.7          | 18         | 101.8         | 68.1         | 66               | 10.0 / 18.3                 | 0.1 / 0.3               | 1790  | 6.1          |
| 4x  | ours     | 60.0 | 0       | 16.7 / 16.8          | 18         | 101.8         | 68.6         | 169              | 8.9 / 17.6                  | 0.3 / 1.1               | 1790  | 6.1          |
| 6x  | ours     | 60.0 | 0       | 16.7 / 16.7          | 18         | 117.8         | 83.9         | 244              | 9.6 / 18.4                  | 0.5 / 1.8               | 1790  | 6.0          |
| 1x  | solidtv  | 60.0 | 0       | 16.7 / 16.7          | 44         | 115.5         | 230.7        | 74               | 10.9 / 18.0                 | 0.2 / 0.5               | 2510  | 7.1          |
| 4x  | solidtv  | 60.0 | 0       | 16.7 / 16.7          | 44         | 115.5         | 230.1        | 213              | 10.0 / 17.4                 | 0.1 / 0.5               | 2510  | 7.1          |
| 6x  | solidtv  | 60.0 | 0       | 16.7 / 16.7          | 44         | 115.5         | 230.1        | 323              | 8.8 / 17.0                  | 0.2 / 0.9               | 2510  | 7.1          |

### TV: the image cache and its budget

The tables above were measured before #19, with the plain LRU image cache and the 96 MB
`imageBudget`. #19 makes a new image take the place of the least recently drawn one of its size
and raises the default budget to 128 MB. Ours only, mixed scene, rows made around the screen,
median of 5 launches; the plain LRU rows are the ones above, the others one session (14 December).
Images uploaded again: image pixels uploaded during the whole run less the scene's distinct images
(122.2 MB with JPEGs, 106.4 MB generated), measured on the desktop.

| Images          | Cache            | uploads (MB) | scroll down / up (MB) | images uploaded again (MB) | dropped (down / up) | frame p95 (ms) | first frame (ms) | textures (MB) | context lost / GL error |
| --------------- | ---------------- | ------------ | --------------------- | -------------------------- | ------------------- | -------------- | ---------------- | ------------- | ----------------------- |
| generated PNG   | plain LRU, 96 MB | 180.2        | 81.3 / 34.7           |                            | 168 (54 / 51)       | 24.2           | 507              | 97.1          |                         |
| generated PNG   | #19, 96 MB       | 142.9        | 53.6 / 30.1           | 27.0                       | 155 (49 / 38)       | 24.1           | 492              | 85.8          | 0 / 0                   |
| generated PNG   | #19, 128 MB      | 149.9        | 81.0 / 11.9           | 2.7                        | 137 (59 / 22)       | 23.8           | 441              | 117.8         | 0 / 0                   |
| real-local JPEG | plain LRU, 96 MB | 244.1        | 103.6 / 65.0          | 58.9                       | 233 (58 / 108)      | 25.2           | 527              | 97.1          |                         |
| real-local JPEG | #19, 96 MB       | 172.7        | 68.4 / 36.4           | 32.6                       | 154 (46 / 40)       | 24.2           | 490              | 95.1          | 0 / 0                   |
| real-local JPEG | #19, 128 MB      | 180.3        | 78.4 / 18.1           | 10.1                       | 164 (56 / 45)       | 24.3           | 511              | 127.1         | 0 / 0                   |
| real JPEG (CDN) | plain LRU, 96 MB | 241.9        | 102.7 / 63.5          |                            | 192 (60 / 48)       | 24.8           | 469              | 97.1          |                         |
| real JPEG (CDN) | #19, 96 MB       | 173.1        | 68.5 / 36.9           | 32.6                       | 173 (49 / 47)       | 24.7           | 474              | 95.1          | 0 / 0                   |
| real JPEG (CDN) | #19, 128 MB      | 180.9        | 78.6 / 18.2           | 8.9                        | 190 (70 / 42)       | 24.5           | 483              | 127.1         | 0 / 0                   |

`uploads` counts a new 16 MB atlas page as uploaded: at 128 MB the cache makes two more pages
while scrolling down, so the uploads there go up although fewer images are sent. Dropped frames
move by about 20 between launches (generated at 128 MB: 129 to 180).

### Where `@js-stack/renderer` is weaker here

- **CPU work per frame grows with nodes.** rAF work on the TV is 1.7 ms average (p95 5.8) for 274
  nodes against solidtv's 1.3 (4.8) for 418, and 3.3 ms (p95 8.5) with every row made (1790 nodes)
  while solidtv stays at 1.3 with 2510. It costs no frames yet, but it is the part that grows with
  the screen.
- **Images uploaded again when rows come back.** Ours holds its images to the default
  `imageBudget` of 128 MB (96 MB until #19), counted in whole textures (a 2048x2048 atlas page is
  16 MB). The scene draws more images at their drawn sizes than the budget holds in pages (with
  real-local JPEGs 305 images, 122 MB, which take 140 MB of pages; with the generated images
  106 MB in 131 MB of pages), so at the budget it evicts the images of rows that left the window
  and uploads them again when the rows come back. Until #19 the cache evicted the least recently
  drawn image of any size, whose hole rarely took the new one, so it evicted dozens for each new
  image (180 MB uploaded with the row window against 66 MB with every row made, the numbers
  above); now a new image takes the place of the least recently drawn one of its size. With that,
  on the TV with real-local JPEGs (5 launches) ours uploads 173 MB against 242 before and drops
  140 frames against 279 (solidtv 239); from the CDN 173 against 227 MB, 169 dropped frames
  against 240 (solidtv 224). Images uploaded again (image pixels, desktop): 59 MB with plain LRU,
  33 MB with the change at 96 MB, 10 MB at 128 MB (generated images: 27 and 3 MB). They do not
  reach 0 here: that takes about 140 MB. 128 MB against 96 MB on the TV, one session, 5 launches
  each: uploads while scrolling up 18 against 36 MB (generated 12 against 30), but more frames
  dropped with JPEGs (164 against 154 real-local, 190 against 173 from the CDN, mostly while
  scrolling down, where the larger budget makes new 16 MB pages instead of reusing places) and
  fewer with the generated images (137 against 155); frame p95 within 0.2 ms; textures 127 MB
  against 95; no context loss or GL error in any launch. Preloading is not the cause: with
  `?preload=0` the desktop run uploads more.
- **Key to frame.** p50 / p95 12.3 / 28.7 ms against 11.0 / 26.5 cold, and on entering the grid row
  26.2 against 16.8 ms p95, when ours uploads its tiles (33 MB in that part; solidtv had them
  already).

Where it is ahead on the TV: fewer dropped frames (168 against 223 cold, 233 against 239 with
real-local JPEGs, 192 against 224 from the CDN) and a lower frame p95 (24.2 against 26.3 ms); 18
draw calls a frame against 43; 97 MB of textures against 128 (148 with JPEGs); less uploaded (180
against 221 MB, 242 against 281 from the CDN) and much less main-thread time uploading during the
run (299 against 624 ms, 161 against 1073 ms from the CDN); first frame (507 against 749 ms, 873
against 1169 with every row made); fewer nodes for the same screen.
