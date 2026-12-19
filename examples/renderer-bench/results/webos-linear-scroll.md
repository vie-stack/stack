# webOS: linear-scroll on TV_KH

LG 55UM7300PTA, webOS 4.5 (firmware 05.40.97), Chrome 53. Code: `toiladoong/linear-scroll` 7ccc92f with the webOS scripts of PR #24 merged locally. Numbers and every run are in `webos-linear-scroll.json`.

Mixed scene, 30 rows, apps viestack, viestack-glide (`viestack.html?glide`, default `?glide=90`) and solidtv; Lightning was not measured. Cold is the first pass after a launch, warm the second pass in the same launch. The number after each app is the launch count. Generated, real-local and the local vertical runs have 5 launches with cold and warm. After the matrix was cut, the CDN vertical runs have 3 launches, cold only, and the only `vvirtual=0` set is the real-local hold. p5 fps is 1000 / frame p95. ">33 / >50 ms" counts the frame gaps over those limits. Chrome 53 has no long-task API and its protocol gives no GC events, so long tasks and GC are not listed.

The vertical runs use only the vertical pass of the mixed script. "hold" moves Down from the top to the bottom and back Up, one key every 100 ms (key-repeat rate). "tap" does the same with one key every 300 ms. "hold-allrows" is hold with `&vvirtual=0` (every row made).

## Summary

- viestack and viestack-glide run at about twice solidtv's frame rate in every set: 52-54 vs 23-24 fps in the mixed scene, 36 vs 16 fps on a cold vertical hold, and 47 vs 23 fps on CDN taps. solidtv's frame p95 is 133-183 ms in every set; viestack's is 33-83 ms.
- Images: real-local and CDN change little against generated. No run had a blank card, including CDN cold, where the probe checks that content was drawn before each next key. Images were all in at 1.9-2.7 s after start (CDN viestack 2.7 s, local 2.3 s; solidtv 1.9 s CDN, 2.2 s local).
- Vertical hold is viestack's weakest case: 36 fps cold, 44 warm, against 49-52 for taps. With every row made (`vvirtual=0`) it rises to 48 cold and 58 warm, so mounting rows during a fast Down costs viestack about 12 fps. For solidtv it changes nothing (16.5 vs 18.4 fps).
- solidtv's warm pass with real-local images stalled in 2 of 5 launches (no result; the collector's watchdog restarted the app), so its real-local warm row has 3 launches.

## Likely causes of the slow vertical frames

1. viestack, first entry into each row kind: the 250-420 ms frames are almost all GPU draw time. The renderer reports `drawMs` 246-351 ms, with `updateMs` under 15 ms and uploads under 20 KB in that frame. They come on the first Down into poster row 1/3, wide row 2, featured row 4 and list row 5, cold and CDN alike, and repeat at the same rows in every launch. That is a first-use cost in the GL driver (a program or texture's first draw), not page JS. Warm passes in the same launch drop most of them (warm hold-allrows: worst 317 ms once, 1-3 frames over 33 ms).
2. viestack, rows mounted during a held Down: the virtual page uploads 270 MB of textures in a cold vertical hold, against 56 MB with every row made up front. rAF JS is 10.7-11.6 ms per frame against 4-6 ms for taps, and 92-104 frames go over 33 ms. With `vvirtual=0`, the same script drops to 25-28 frames over 33 ms.
3. solidtv, every frame: rAF JS is only 5-14 ms, but frame p95 is 150-183 ms and the worst frames (200-650 ms) have 7-16 ms of JS. So the time is in the GPU side of its renderer, at 36-43 draw calls per frame against viestack's 17-20. Its worst frames are where many nodes are in view: grid row 28 (every tile of the grid is made) and list rows 25 and 5.

## Mixed scene

| Mixed, real-local, cold | fps   | p5 fps | p95 / p99 / worst ms      | >33 / >50 ms | key to frame p50 / p95 | rAF JS ms | draw calls | upload MB | blank |
| ----------------------- | ----- | ------ | ------------------------- | ------------ | ---------------------- | --------- | ---------- | --------- | ----- |
| viestack (5)            | 53.74 | 30     | 33.33 / 50 / 299.99       | 59 / 25      | 13.69 / 46.96          | 4.4       | 18.87      | 491.8     | 0     |
| viestack-glide (5)      | 52.63 | 30     | 33.33 / 50 / 316.65       | 81 / 23      | 13.49 / 48.81          | 4.42      | 19         | 509.4     | 0     |
| solidtv (5)             | 23.23 | 7.5    | 133.33 / 216.66 / 1016.63 | 543 / 384    | 24.3 / 89.7            | 6.15      | 42.44      | 237.6     | 0     |

| Mixed, real-local, warm | fps   | p5 fps | p95 / p99 / worst ms     | >33 / >50 ms | key to frame p50 / p95 | rAF JS ms | draw calls | upload MB | blank |
| ----------------------- | ----- | ------ | ------------------------ | ------------ | ---------------------- | --------- | ---------- | --------- | ----- |
| viestack (5)            | 52.03 | 30     | 33.33 / 50 / 2699.89     | 47 / 15      | 13.35 / 35.21          | 3.87      | 20.63      | 511.6     | 0     |
| viestack-glide (5)      | 53.02 | 30     | 33.33 / 50 / 2349.91     | 56 / 13      | 13.24 / 33.23          | 3.83      | 20.87      | 528.9     | 0     |
| solidtv (3)             | 23.42 | 7.5    | 133.33 / 199.99 / 499.98 | 531 / 371    | 24.06 / 86.88          | 5.55      | 42.28      | 184.6     | 0     |

| Mixed, generated, cold | fps   | p5 fps | p95 / p99 / worst ms | >33 / >50 ms | key to frame p50 / p95 | rAF JS ms | draw calls | upload MB | blank |
| ---------------------- | ----- | ------ | -------------------- | ------------ | ---------------------- | --------- | ---------- | --------- | ----- |
| viestack (5)           | 52.52 | 30     | 33.33 / - / 366.65   | - / -        | 13.5 / 50.84           | 4.9       | 19.83      | 378.9     | 0     |
| viestack-glide (5)     | 53.27 | 30     | 33.33 / - / 349.99   | - / -        | 13.65 / 47.58          | 4.15      | 19.68      | 379.4     | 0     |
| solidtv (5)            | 24.14 | 7.5    | 133.33 / - / 283.32  | - / -        | 23.36 / 84.08          | 5.33      | 43.12      | 180.6     | 0     |

| Mixed, generated, warm | fps   | p5 fps | p95 / p99 / worst ms | >33 / >50 ms | key to frame p50 / p95 | rAF JS ms | draw calls | upload MB | blank |
| ---------------------- | ----- | ------ | -------------------- | ------------ | ---------------------- | --------- | ---------- | --------- | ----- |
| viestack (5)           | 56.58 | 60     | 16.67 / - / 283.32   | - / -        | 12.94 / 30.88          | 3.38      | 24.02      | 300.1     | 0     |
| viestack-glide (5)     | 56.77 | 60     | 16.67 / - / 133.33   | - / -        | 13.62 / 31.96          | 3.64      | 23.83      | 307.2     | 0     |
| solidtv (5)            | 24.86 | 7.5    | 133.33 / - / 266.66  | - / -        | 23.13 / 75.54          | 4.57      | 43.3       | 107.9     | 0     |

## Vertical only

| Vertical hold, real-local, cold | fps   | p5 fps | p95 / p99 / worst ms     | >33 / >50 ms | key to frame p50 / p95 | rAF JS ms | draw calls | upload MB | blank |
| ------------------------------- | ----- | ------ | ------------------------ | ------------ | ---------------------- | --------- | ---------- | --------- | ----- |
| viestack (5)                    | 36.2  | 15     | 66.66 / 116.66 / 349.99  | 92 / 40      | 25.41 / 73.36          | 10.66     | 17.04      | 271.6     | 0     |
| viestack-glide (5)              | 33.07 | 12     | 83.33 / 149.99 / 416.65  | 104 / 61     | 25.91 / 78.22          | 11.61     | 17.4       | 271.5     | 0     |
| solidtv (5)                     | 16.48 | 6      | 166.66 / 216.66 / 699.97 | 190 / 143    | 33.82 / 111.26         | 13.78     | 35.7       | 138.8     | 0     |

| Vertical hold, real-local, warm | fps   | p5 fps | p95 / p99 / worst ms     | >33 / >50 ms | key to frame p50 / p95 | rAF JS ms | draw calls | upload MB | blank |
| ------------------------------- | ----- | ------ | ------------------------ | ------------ | ---------------------- | --------- | ---------- | --------- | ----- |
| viestack (5)                    | 44.5  | 20     | 50 / 66.66 / 299.99      | 53 / 19      | 17.72 / 52.68          | 6.73      | 18.96      | 226.4     | 0     |
| viestack-glide (5)              | 45.21 | 20     | 50 / 83.33 / 133.33      | 48 / 19      | 18.97 / 55.06          | 7.34      | 19.11      | 222       | 0     |
| solidtv (5)                     | 18.06 | 5.5    | 183.33 / 216.66 / 499.98 | 184 / 135    | 27.11 / 69.22          | 9.8       | 40.47      | 74.2      | 0     |

| Vertical tap, real-local, cold | fps   | p5 fps | p95 / p99 / worst ms     | >33 / >50 ms | key to frame p50 / p95 | rAF JS ms | draw calls | upload MB | blank |
| ------------------------------ | ----- | ------ | ------------------------ | ------------ | ---------------------- | --------- | ---------- | --------- | ----- |
| viestack (5)                   | 49.09 | 30     | 33.33 / 66.66 / 349.99   | 72 / 28      | 18.03 / 52.56          | 5.89      | 19.64      | 546.2     | 0     |
| viestack-glide (5)             | 50.64 | 30     | 33.33 / 66.66 / 333.32   | 63 / 25      | 18.26 / 56.47          | 5.74      | 19.48      | 539.7     | 0     |
| solidtv (5)                    | 23.18 | 6.7    | 149.99 / 216.66 / 516.65 | 356 / 248    | 21.68 / 94.44          | 7.03      | 40.17      | 179.3     | 0     |

| Vertical tap, real-local, warm | fps   | p5 fps | p95 / p99 / worst ms     | >33 / >50 ms | key to frame p50 / p95 | rAF JS ms | draw calls | upload MB | blank |
| ------------------------------ | ----- | ------ | ------------------------ | ------------ | ---------------------- | --------- | ---------- | --------- | ----- |
| viestack (5)                   | 51.75 | 30     | 33.33 / 50 / 1166.62     | 41 / 14      | 16.83 / 37.14          | 4.52      | 20.11      | 534       | 0     |
| viestack-glide (5)             | 52.41 | 30     | 33.33 / 50 / 1199.95     | 33 / 10      | 16.76 / 37.24          | 4.6       | 20.33      | 503.4     | 0     |
| solidtv (5)                    | 24.54 | 6.7    | 149.99 / 216.66 / 499.98 | 331 / 239    | 18.87 / 72.74          | 5.12      | 41.61      | 90.6      | 0     |

| Vertical hold-allrows, real-local, cold | fps   | p5 fps | p95 / p99 / worst ms     | >33 / >50 ms | key to frame p50 / p95 | rAF JS ms | draw calls | upload MB | blank |
| --------------------------------------- | ----- | ------ | ------------------------ | ------------ | ---------------------- | --------- | ---------- | --------- | ----- |
| viestack (5)                            | 47.57 | 30     | 33.33 / 66.66 / 383.32   | 28 / 13      | 14.73 / 35.41          | 11.72     | 18         | 56.1      | 0     |
| viestack-glide (5)                      | 48.67 | 30     | 33.33 / 66.66 / 383.32   | 25 / 12      | 14.72 / 35.24          | 10.96     | 18.01      | 56.1      | 0     |
| solidtv (5)                             | 18.43 | 6      | 166.66 / 199.99 / 549.98 | 200 / 141    | 19.63 / 61.36          | 12.63     | 36.76      | 159.3     | 0     |

| Vertical hold-allrows, real-local, warm | fps   | p5 fps | p95 / p99 / worst ms     | >33 / >50 ms | key to frame p50 / p95 | rAF JS ms | draw calls | upload MB | blank |
| --------------------------------------- | ----- | ------ | ------------------------ | ------------ | ---------------------- | --------- | ---------- | --------- | ----- |
| viestack (5)                            | 57.75 | 60     | 16.67 / 33.33 / 316.65   | 3 / 2        | 13.18 / 21.07          | 8.9       | 18.18      | 11        | 0     |
| viestack-glide (5)                      | 58.56 | 60     | 16.67 / 16.67 / 349.99   | 1 / 1        | 12.88 / 19.93          | 8.09      | 18.19      | 11        | 0     |
| solidtv (5)                             | 18.58 | 5.5    | 183.33 / 233.32 / 466.65 | 172 / 130    | 12.97 / 60.75          | 8.35      | 41.78      | 65.8      | 0     |

| Vertical hold, CDN, cold | fps   | p5 fps | p95 / p99 / worst ms     | >33 / >50 ms | key to frame p50 / p95 | rAF JS ms | draw calls | upload MB | blank |
| ------------------------ | ----- | ------ | ------------------------ | ------------ | ---------------------- | --------- | ---------- | --------- | ----- |
| viestack (3)             | 31.76 | 12     | 83.33 / 133.33 / 416.65  | 111 / 59     | 31.36 / 82.58          | 12.7      | 17.51      | 268.7     | 0     |
| viestack-glide (3)       | 32.39 | 15     | 66.66 / 133.33 / 383.32  | 111 / 51     | 28.94 / 82.77          | 11.74     | 17.48      | 274.1     | 0     |
| solidtv (3)              | 16.74 | 6      | 166.66 / 233.32 / 683.31 | 201 / 146    | 35.1 / 101.4           | 14.05     | 36.43      | 135       | 0     |

| Vertical tap, CDN, cold | fps   | p5 fps | p95 / p99 / worst ms     | >33 / >50 ms | key to frame p50 / p95 | rAF JS ms | draw calls | upload MB | blank |
| ----------------------- | ----- | ------ | ------------------------ | ------------ | ---------------------- | --------- | ---------- | --------- | ----- |
| viestack (3)            | 46.95 | 30     | 33.33 / 83.33 / 366.65   | 96 / 44      | 18.88 / 66.61          | 6.59      | 20.06      | 568.8     | 0     |
| viestack-glide (3)      | 49.06 | 30     | 33.33 / 66.66 / 333.32   | 68 / 22      | 18.24 / 50.57          | 5.82      | 20.46      | 543.9     | 0     |
| solidtv (3)             | 23.07 | 6.7    | 149.99 / 233.32 / 949.96 | 347 / 249    | 24.03 / 99.89          | 7.06      | 40.27      | 180.8     | 0     |

## Glide test page, hold Right 1.5 s then release, 3 times (median)

Each cell: fps / worst frame ms / frames over 33 ms / blank frames / items the rail is behind focus at release / ms it keeps moving after release. Glide page on TV_KH with generated images, no errors.

| Layout                  | Eased 250 ms                 | Glide 1500                    | Glide 2500                   | Glide 4000                   | Glide catch-up               |
| ----------------------- | ---------------------------- | ----------------------------- | ---------------------------- | ---------------------------- | ---------------------------- |
| Posters                 | 61 / 17 / 0 / 0 / 1.42 / 250 | 60 / 17 / 0 / 0 / 5.23 / 933  | 60 / 33 / 1 / 0 / 1.38 / 150 | 60 / 17 / 0 / 0 / 1 / 83     | 60 / 33 / 1 / 0 / 1 / 100    |
| Landscape 16:9          | 61 / 17 / 0 / 0 / 1.42 / 250 | 60 / 33 / 1 / 0 / 7.41 / 2100 | 60 / 17 / 0 / 0 / 4.91 / 833 | 61 / 17 / 0 / 0 / 1.42 / 167 | 61 / 17 / 0 / 0 / 1.01 / 117 |
| Banners                 | 61 / 17 / 0 / 0 / 0 / 0      | 60 / 33 / 1 / 0 / 5 / 4383    | 60 / 33 / 1 / 0 / 3.9 / 2050 | 60 / 17 / 0 / 0 / 2.56 / 850 | 61 / 17 / 0 / 0 / 0 / 0      |
| Circles                 | 61 / 17 / 0 / 0 / 1.42 / 250 | 61 / 17 / 0 / 0 / 2.44 / 300  | 61 / 17 / 0 / 0 / 1 / 83     | 61 / 17 / 0 / 0 / 1 / 50     | 61 / 17 / 0 / 0 / 1 / 83     |
| Long virtual rail (200) | 60 / 33 / 2 / 0 / 1.3 / 250  | 60 / 50 / 1 / 0 / 5.11 / 967  | 61 / 17 / 0 / 0 / 1.33 / 150 | 61 / 17 / 0 / 0 / 1 / 83     | 61 / 17 / 0 / 0 / 1 / 100    |
| Grid 6 x 8              | 61 / 17 / 0 / 0 / 0.58 / 250 | 61 / 17 / 0 / 0 / 0.58 / 83   | 61 / 17 / 0 / 0 / 0.58 / 50  | 61 / 17 / 0 / 0 / 0.58 / 33  | 61 / 17 / 0 / 0 / 0.58 / 67  |
| Column (20)             | 61 / 17 / 0 / 0 / 1.39 / 250 | 61 / 17 / 0 / 0 / 1 / 83      | 61 / 17 / 0 / 0 / 1 / 50     | 61 / 17 / 0 / 0 / 1 / 33     | 61 / 17 / 0 / 0 / 1 / 67     |

## Why viestack feels smoother than solidtv on held keys

### Measured on the TV

Real key events over the inspector (a press, then a repeat every 100 ms after 400 ms), 3 s per hold, 3 runs per page, real-local images, bench app pages `viestack.html` and `solidtv.html` (medians of the runs):

| Hold              | Page     | keys | key handler ms p50 / p95 / max | fps median | frame p95 ms | worst ms | >33 / >50 ms | draw calls per drawn frame | texture upload      |
| ----------------- | -------- | ---- | ------------------------------ | ---------- | ------------ | -------- | ------------ | -------------------------- | ------------------- |
| Right on rail 1   | viestack | 24   | 5.9 / 34.0 / 45.0              | 60         | 16.7         | 350      | 4 / 3        | 19.3                       | 3.9 MB, 39 calls    |
| Right on rail 1   | solidtv  | 25   | 0.5 / 4.7 / 17.2               | 60         | 16.7         | 183      | 9 / 6        | 22.6                       | 10.5 MB, 3 calls    |
| Down through rows | viestack | 23   | 18.6 / 74.0 / 76.4             | 60         | 66.7         | 317      | 27 / 15      | 15.8                       | 108.5 MB, 217 calls |
| Down through rows | solidtv  | 24   | 21.0 / 100.2 / 112.3           | 60         | 83.3         | 133      | 37 / 18      | 24.9                       | 46.9 MB, 62 calls   |

Key-to-frame latency comes from the scripted runs above (keydown to the next drawn frame). In the mixed scene it is p50 13.5 / p95 50.8 ms (viestack) against 23.4 / 84.1 ms (solidtv). On a cold vertical hold it is 25.4 / 73.4 against 33.8 / 111.3 ms. On CDN hold it is 31.4 / 82.6 against 35.1 / 101.4 ms. Neither page lost keys: the median launch had 0 focus mismatches on both pages (one viestack warm launch with generated images was off the script 21 times), so neither page queues or drops repeats at 100 ms. The hold test's focus logpoint (a conditional breakpoint on the bench's `focusLabel`) bound but never fired on Chrome 53, so keys handled per hold could not be counted there.

### What the code does

- New key during a running scroll: both pages retarget. viestack's `animator.tween` (`packages/renderer/src/animation.ts:153-188`) drops the running track and starts a new 250 ms ease-out from the current position. It keeps the running tween only when the target is unchanged. solidtv's `transition` prop goes to `Node.animateProp` (`@solidtv/renderer/dist/src/core/nodes/Node.js:957-984`), which retargets the running animation from where it is (`retarget(value)`, `progress = 0`). Neither restarts from the start, queues or waits, and solidtv sets no `throttleInput` (`@solidtv/solid/dist/src/core/config.js`). The animation model is the same, so it is not the cause.
- Key handling: viestack calls `focus.handleKey` from one `keydown` listener (`src/viestack/main.tsx:59-60`). solidtv uses `useFocusManager()` (`src/solidtv/main.tsx:39`), which walks the focus path and calls the `onLeft`/`onRight`/`onUp`/`onDown` handlers (`@solidtv/solid/dist/src/core/focusManager.js`). Both run once per repeat. On Right, solidtv's handler is cheaper (0.5 vs 5.9 ms p50), because viestack's virtual rail mounts the incoming card there.
- Nodes per row: viestack rails are virtual lists (`createVirtualList`, `src/viestack/Mixed.tsx:168-186`, preload 8), so only the cards near the screen exist. solidtv makes every card of a row (`<For each={row.items}>`, `src/solidtv/Mixed.tsx:154`), every list item (`:210`) and every grid tile (`:224-227`). Both pages mount only the rows near focus (`rowWindow`, `src/viestack/Mixed.tsx:339` and `src/solidtv/Mixed.tsx` `MixedApp`).
- Text: viestack draws `<text>` from a Canvas2D glyph atlas. solidtv uses the MSDF font (`src/solidtv/main.tsx:30-31`, `contain="width"` text in every card), a heavier shader per glyph.

### Causes, ranked by contribution

1. GPU work per frame (largest). solidtv spends 133-183 ms at frame p95 with only 5-14 ms of rAF JS, in every set including the warm mixed scene, where nothing new mounts. It draws 36-43 calls per frame against 17-20, because it keeps every card of every mounted row and draws MSDF text. This one cause accounts for most of the gap: 24 against 53 fps in the mixed scene, and 2360-2570 against 340-530 dropped vsyncs.
2. Long frames when a new row enters on a held Down (both pages, larger on solidtv): during a 3 s Down hold, 37 frames went over 33 ms on solidtv against 27 on viestack, and the key handler took 100 vs 74 ms at p95. On viestack, the first entry into each row kind costs one 250-420 ms draw (see the causes above). viestack's worst single frame is longer, but its frames between are at vsync.
3. Key-to-frame latency: viestack shows a key's effect in 13.5 ms at p50 and 51 ms at p95, against 23 and 84 ms on solidtv (mixed, cold). That follows from cause 1: a key waits for the next frame, and solidtv's frames are long.
4. Not causes: the scroll animation model (both retarget), dropped or queued keys (0 mismatches on both), and images (no blank cards local or CDN, similar upload times).
