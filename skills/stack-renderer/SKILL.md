---
name: stack-renderer
description: Work on @js-stack/renderer (a WebGL1 renderer for TV apps - node tree with dirty flags, frame loop on demand, quads drawn by a small program per kind, image and text atlases, Row/Column layout, image fit and events, onLayout, animation, virtual lists and grids, the fps overlay, the Solid 2 binding) and @vie-stack/focus (the focus engine), and run the renderer benchmark (examples/renderer-bench) against @solidtv/renderer. Use when changing either package, when a frame drops or a texture goes missing, or when asked for renderer numbers.
---

# Renderer and focus

Read `AGENTS.md`, then `packages/renderer/README.md` and `packages/focus/README.md`. The goal of
the renderer is a steady 60 fps on TV hardware: every change is judged by what it costs per frame
on a slow CPU, and by the benchmark.

The renderer also runs on Apple TV through `@vie-stack/nativescript` (see the `stack-nativescript`
skill): there `document.createElement("canvas")` returns a native WebGL view and image workers
from `blob:` are refused, so a change must keep the main-thread fallback of the image decoder and
create its canvas through `document`.

## How a frame works (`packages/renderer/src/renderer.ts`)

- Nothing changed, nothing happens: `renderFrame` returns before any GL call when no node is
  dirty (`root.flags`), the draw order is valid (`displayDirty`), and no upload or text waits.
  Something that should redraw must `mark()` a node or call `invalidateDisplay`/`requestFrame`.
- A frame that ran but changed nothing on the screen is not drawn (`shown`): `writeQuad`,
  `shiftSlot` and `release` call `see()` with the quad's old and new bounds plus its layer's
  offset; `rebuild` hashes the on-screen slots of the new order; a change of a layer's offset
  counts. A layer that moved this frame has its exact (fractional) canvas offset; one that holds
  still or was just placed is rounded, each axis on its own (`layerOrigin`: a line that runs sideways
  keeps its height on a whole pixel), from where the layer around it is drawn. `unrounded` keeps one
  more frame coming to round a layer that stopped between pixels. On a TV every presented frame costs (below), so keep new changes going through
  `see()` or setting `shown`.
- The walks of every frame (`update`, `collect`, the batches of `rebuild`) use indexed `for` loops:
  `for...of` runs far slower on the TVs' old engines (Chromium 53 on webOS 4.5).
- Order: tickers (animations) → uploads of decoded images (within `uploadBudget` ms and `uploadByteBudget` bytes, 2 MB by default, since a WebGL upload
  returns before the GPU has copied it and the time does not see its cost; at least one; a picture of
  more bytes comes from the decoder in bands of at most that many (`Decoded.bands`, cut in the worker,
  where a cut costs a tenth of one on the main thread in WebKit), one upload each, its atlas entry
  `loading` and not drawn until the last; a picture is never decoded larger than its file; a decoded image no node draws any more, as a reused card took another `src`, is closed, not uploaded) → `runLayout` (dirty containers only, deepest first) → `update` (world transforms down the
  dirty paths; `writeNode` for nodes whose look changed; `shiftNode` for nodes that only moved,
  which adds the move to the positions of their quads; a layer that only moved updates its
  offset and stops there) → atlas `trim` → `rebuild` (only when the
  draw order changed) → `flushVertices` (`bufferSubData` of merged dirty slot ranges) → one
  `drawElements` per batch.
- A node's quads live in fixed **slots** of one `Float32Array` (4 vertices × 14 floats). Each slot
  has a program (`PROGRAM_*` in `gl.ts`, chosen in `writeNode`: a fill or image with a radius or
  border is `SHAPE`/`SHAPE_IMAGE`, without one `FILL`/`IMAGE`; `TEXT`; `SHADOW`) and a layer. A
  new program for a slot rebuilds the draw order. The index buffer gives the draw order.
- `rebuild` batches by program, texture (one per batch, unit 0), clip and layer: a quad joins the
  latest batch with its key unless a batch after it overlaps the quad (same layer, by bounds;
  quads of other layers never pass each other), looking back 32 batches. Empty quads are batched
  like the others, so a look that comes back (a fill, a ring, an image that waits for its file, a
  text line, a leaf at alpha 0: all kept as empty quads) draws without a rebuild. A quad given
  another texture on the same atlas page keeps its batch (`setEntry`). A node
  with no clip or layer in it, moved to another parent within a frame (`NodeOwner.moved`), keeps its
  quads; the frame rebuilds only if `movesKeepOrder` finds a quad of its layer that it overlaps
  drawn between its old and new place (`orderBefore`). The bounds each quad had then are kept (`orderBounds`): a quad that grows out of them
  (`outgrown`) is checked against the quads it was batched past (`orderIndex`, `slotBatch`), and
  only an overlap rebuilds the order, so a focus scale animation does not rebuild every frame.
  A batch's `box` covers its quads (`outgrown` grows it when a quad moves without a rebuild; it
  may be bigger, never smaller): `GLBackend.draw` skips a batch whose box plus its layer's offset
  is wholly off the screen (the rails a page scrolled away), which halves the bench's draw calls.
  A new way to move a quad must keep calling `outgrown`, or a batch on the screen goes missing.
- Clips in a layer are **live** (`LiveClip`: the scissor object with its node and parent clip,
  listed in `liveClips` by `collect`, parents first): a move of a layer, or of the clip node
  itself (`clipsMoved`), works their rects out again in place (`moveClips`, the same rounding as
  `collect`) instead of a `rebuild`; batches hold the same objects, so `sameClip` matches a live
  clip only to itself. A clip outside layers that moves still rebuilds (it culls the quads under
  it). Tests: "clips in translate layers" in `test/renderer.test.ts` (`scissors()` of
  `fake-gl.ts`, and a scene that rebuilds every frame drawing the same).
- Dirty flags (`src/node.ts`): `TRANSFORM`, `ALPHA`, `VISUAL`, `TEXT`, `SIZE`, `LAYOUT`, and
  `CHILD` up the path to the root. A setter that changes the look marks `VISUAL`; a size change
  marks the parent's layout. Changing what is drawn at all (alpha to or from 0, hidden, remove)
  invalidates the draw order. A border, shadow or fill that comes or goes does not: `writeNode`
  sees a new quad (`kinds`) or program and sets `displayDirty` itself, and a look that goes keeps
  its quad, empty. An insert only asks for a frame (its quads join the order when written). A remove frees the quads
  of the whole subtree (`detach`, `freeNode`), so `detachTree` marks each node of it `VISUAL`
  (and `CHILD` over its children): inserted again (anywhere, or moved to another parent or place,
  which is a remove and an insert), all of it is written, not only the node inserted. So a
  focus change (border on, border off) writes two nodes and rebuilds nothing; keep it so, it is
  most of a key press's frame on a TV.
- In the first frame after a rest (`fromRest`: nothing animated for `REST_MS`, 50 ms), a new
  node of a layer that is off the screen (a virtual list's item made ahead of a scroll) waits one
  frame for its first write (`st.waited`, `writeLater`): the frame of a tap does not raster its
  text or build the order again, and the next frame writes it before the layer can bring it in.
  While things move (held keys) it is written at once: waiting there only stacked the work on the
  next move's frame (held p95 on the TV went up 1 to 3 ms when it always waited).
- **Layers** (`layer: true`, the virtual list's content): quads under a layer are written in its
  space and carry its index in `params.w`; the vertex shader adds `u_offset[layer]` (a uniform per
  program: `GLBackend` uploads the offsets to a program when they changed since it last had them). `wx`/`wy` are positions in the nearest layer's space (`screenRect()`
  adds the layer's `ox`/`oy`). Quads in a layer are not culled; their missing textures wait in
  `needy` and are checked every 4th frame of a move, and in the first frame after it whatever else
  animates (`needyLate`). 63 layers at most (`MAX_LAYERS` in `gl.ts`):
  a layer made past that has no index and its children are written in the outer space; when one
  comes free it takes it and its children move to its space. A shift keeps each quad's layer
  (`params.w`, `slotLayer`), so `shiftNode` writes a node whose quads are in another layer than its
  own: shifted, a row's labels drew at the page's offset, over another row (a webOS 4.5 TV whose
  pages kept 61 layers). Test "a layer that gets its index late" (`onScreen()` of `fake-gl.ts`).
- Text groups (`textGroup` on a node): its text nodes at any depth show together. `writeNode` of a
  text node finds its lines' entries first, then holds them empty (`DrawState.held`) unless it and
  every other text node of the group (`linesIn`: their keys on the atlas; hidden ones do not
  count) have them; when its state differs from another member's, that member is written in the
  same frame (`follow`), so no frame shows one line alone. A plain field, read when text is written:
  set it before the node is drawn. Test "text groups" (the clock mocked past the
  upload budget, which defers new lines).
- Images: `createImageDecoder` (`src/images.ts`) runs a worker made from the text of
  `workerMain` (so that function must use nothing from outside it) that loads with
  XMLHttpRequest, decodes and resizes with `createImageBitmap`, and transfers the bitmap back.
  Resizing on the main thread stalled frames in Chrome; keep it in the worker. Chromium 69
  (Tizen 5.5) takes the resize options and ignores them: the worker checks the bitmap's size and
  scales it on an `OffscreenCanvas` when it is wrong. Keep that check. The worker also reads
  whether the file is opaque (`opaqueFile`: JPEG, PNG without alpha or `tRNS`, passed to the
  worker as an argument); `writeNode` drops the fill under an opaque image at full alpha.
  The `imageDecoder` option replaces the decoder (8 bytes in the root: keep new decoder features
  out of it); `./image-url`'s `createImageUrlDecoder(imageUrl)` loads each image from
  `imageUrl(src, w, h)` (a resizing CDN). The key stays `src|wxh`, so it changes only where the
  bytes come from.
- Image sharpness: the image quad's UVs put its first and last pixel centres on the first and
  last texel centres, so at its own size an image maps texel on pixel (an inset of half a texel
  at both ends, as there was before, blurs every poster). A node drawn bigger than its image
  (`ws > 1`, a focused card) is put in `settling` when written; the first frame that does not
  write it again asks for the image at the drawn size (a variant: `variantKey`,
  `variantUsers`, `Pending.variant`), drawn on whole pixels only when it came at that size: an
  engine that cannot resize (Chrome 53: no resize options, no `OffscreenCanvas`) gives the file's size,
  larger or smaller, which is fitted to the box as any image, and is not asked for again when the
  picture it has holds enough pixels (`enough`). `dropVariant` frees it as soon as
  the node's size changes; `TextureCache.add(..., shortLived)` puts it where a page has room, else
  on its own small page, never on a new 2048 page. Check sharpness with the variance of the
  Laplacian of a poster in a canvas capture (a good downscale of the bench's posters is about
  135-150).
- Atlas padding: an entry's upload writes only its own texels, and bilinear filtering reads up to half
  a texel past its edge (a quad at a fractional place, a contained icon centered in a button). A page
  is transparent when made; once an entry left it (`Page.reused`, set by `evict`), a place may still
  hold a freed picture's texels in the new entry's padding, which drew a thin line or box around
  transparent logos and icons. So an upload to a reused page clears its 1-texel ring
  (`GLBackend.clearPadding`: four strips, only on reused pages, for images and text). Check: the
  "icons in a reused atlas place" part of `pnpm subpixel:check` (WebGL 1 and 2, white and dark fills).
- Preloading: `renderer.preload(src, w, h)` puts the image's key (`imageKeyFor`: the same key a
  node of that size uses) in `preloadQueue`; `pumpPreloads` sends at most 2 to the decoder, none
  while a node's image decodes (`nodeDecodes`) and none before the first frame (it cost 120 ms of
  first frame on the TV). A `Pending` knows whether a node asked for it (`forNode`) and how many
  preloads hold it (`holders`); a preload-only one no one holds is dropped on arrival.
  `uploadReady` uploads one of `readyPreloads` a frame, after the nodes' images, only once nothing
  has animated for `PRELOAD_QUIET` (200 ms): an upload can stall the TV's GPU. A preloaded upload
  touches no node, so it draws no frame. `./virtual`'s `preload`/`preloadItem` preload the made
  items too (a made item in a rail far down asks only once within `preloadMargin`) and cancel
  what leaves the range. Measure it with the second pass (`tizen --warm`).
- Image fit (`fit`: `fill`, `contain`, `cover`): the decoder gets the fit (`decodeFile` in
  `images.ts`, shared by the worker and the main thread; the worker gets it, `opaqueFile` and
  `imageSize` as text, so they use nothing from outside) and reads the file's size from its bytes
  (`imageSize`: PNG, JPEG, GIF, WebP). `contain` is decoded at its own shape inside the box,
  `cover` cropped (`createImageBitmap`'s crop) to the box's shape; the key gets `|1`/`|2`.
  `writeNode` works the same from the texture's shape, so `resizeImages: false` and the `<img>`
  fallback fit by quad and UVs. A contained image does not hide the fill and takes no border.
- Events: `onLoad`/`onError` are queued in `writeNode` once per `src` (`DrawState.event`; a failed
  decode touches its users so they write again and see `Pending.failed`), `onLayout` nodes are
  queued in `update` when their own flags have `TRANSFORM` or `SIZE`; `sendEvents` calls them after
  the frame, before `onFrame` listeners (`onLayout` only when the box string changed). Every callback
  the renderer calls (events, `onFrame` listeners, tickers, `onContextLost`) goes through `attempt`:
  what it throws goes to the `onError` option (default: thrown again in a `setTimeout`) and the frame
  goes on; `sendEvents` takes its queues out before it calls anything, and a ticker that threw is taken
  out. One app callback that threw used to be sent again every frame, and no event after it ever was.
  `attempt` is its own function so `renderFrame` holds no try/catch (Chromium 53 would not optimise
  it). Tests "callbacks that throw" in `renderer.test.ts`.
- Layout places a child with `node.place(x, y)` (`_lx`/`_ly`); the world transform adds the
  child's own `_x`/`_y`, so an offset in a row or column moves only that child. Anything that
  computes a position from the tree (`liveRect` in `solid.ts`) adds `_lx`/`_ly`.
- A `grow` child grows from its own size on every pass: `layoutChildren` keeps what it gave the
  child (`_grown`, NaN for nothing) and the child's size before (`_ownMain`); a size still equal to
  `_grown` counts as `_ownMain`, any other size was set since and is the child's own. With no room
  left, or no `grow`, it goes back to its own size. Never grow from the current size: a spacer grown
  before its siblings were measured would keep that size and push them out of the row. Test "grow
  starts from the child's own size each pass" in `layout.test.ts`.
- `./virtual`: lines of `lanes` items; a fixed `itemSize` places by arithmetic, a function or
  measured items by `starts` (prefix sums, rebuilt when a size changes; binary search for the
  line at an offset). `place()` syncs the path of an animated scroll (only the landing of a jump),
  keeps the top line put when sizes before it change, and `settle()` drops what was passed. With
  `reuse`, nodes that leave go to `pool` and the next items take them; the pool keeps up to
  `lanes * (2 * margin + 1)` nodes in the content. Measure a change with the grid page (below).
- Tweens end once what is left moves less than a quarter pixel (`unit` in `animation.ts`).
- `maxStep` (tween and spring, opt-in on a tween) caps the time one frame moves an animation on: a long
  frame does not make it jump, the animation ends later. A given `maxStep` follows the device (the cap
  is at least twice the animator's average frame interval, `pace`, updated after each frame's caps are
  read), so a device whose every frame is long keeps real time. A spring that replaces a running one
  on the same property takes its velocity and its last frame time (`make`'s `last`), so a new target
  every frame does not restart its clock. `overshoot: false` stops a spring on its target.
  Both are options of one animation: an animation that does not ask keeps today's motion.
- `./glide` (`src/glide.ts`, `createGlide(renderer, { speed })`): constant-speed scrolling for the
  `animator` of a virtual list or `Row`/`Column`/`Grid` (typed `ScrollAnimator`: `tween`, `stop`,
  `target`). A tween of a property already moving only changes its target and keeps `last` (the
  time of its last frame), so held keys keep one speed; the step is `speed` times the frame time
  (16 ms on the first frame, 100 ms at most) and the last step is the target itself (no
  overshoot; whole-pixel targets end on whole pixels). Keep it its own subpath: neither the root
  nor `./animation` imports it. Try it with the mixed scene's `?glide[=<ms per item>]` (`bench -- --scene
mixed --apps viestack,viestack-glide`).
- The fragment shaders (`FRAGMENTS` in `gl.ts`, after `HEAD`) are the cost on a TV: on the 2020
  Samsung (Mali) a full-screen layer of a plain texture or color costs well under 2 ms, one with
  the rounded-rect distance about 5 ms. They run in `mediump` (texture coordinates `highp`); the
  distance is computed from the quad's center (`v_p`, `v_hs`). Keep the distance out of the
  programs of quads without a radius, border or shadow, and no texture choice by branch. Time a
  shader change on a TV (below), not on a desktop.
- A TV presents a WebGL canvas that changes every frame at about 50 fps whatever the drawing
  costs (a bare `clear` at 960x540 too): frames are lost by presenting more often, not only by
  drawing slowly. Count drawn frames (the bench's `counters.draws` per `requestAnimationFrame`)
  when comparing on a TV.
- Transforms are translate plus uniform scale only, so clips stay scissor rectangles. Do not add
  rotation without a plan for clips, culling and batching bounds (a rotated quad's box), the
  `shiftNode` fast path and the vertex format (a 15th float per vertex, or a packed one).
- Textures are described on the CPU (image URL and size, text line and font, or a `DynamicTexture`'s
  `source`), so a lost context is rebuilt from the tree (`webglcontextrestored`).
- Opt-in parts that reach inside (`src/dynamic-texture.ts`, `src/resize.ts`) use `RendererOwner`
  (`renderer.root.owner`): the renderer, its `GLBackend`, the `screen` rect, `redraw(x, y, w, h, ratio)`
  (draw a part of the screen again though no quad changed; also sets the pixel ratio) and `DrawState`
  (`node.draw`). Keep these hooks few and general. What one part alone needs goes in that part: it may
  wrap an owner's method (`detach`, also called with the root by `renderer.destroy()`), add a ticker, or
  listen to the canvas. The core imports nothing of them, not even a type.
- Dynamic textures (`createDynamicTexture`, `@js-stack/renderer/dynamic-texture`): `node.texture` is a
  `NodeTexture`, an object `writeNode` asks for an `Entry` to draw (`_entry`). A `DynamicTexture` answers
  with an entry on a `Page` of its own, so batches, `fit`, `radius`, `border` and layers treat it like
  an atlas image. It is `LINEAR`, `CLAMP_TO_EDGE`, with no mipmaps (any size in WebGL1). `update()`
  queues a one-time ticker: the same size uploads with `texSubImage2D` and calls `redraw` (no quad
  written, no new order); another size uses `texImage2D` and marks its nodes `DIRTY_VISUAL`. The GL
  texture is deleted when its last node is freed or takes another texture, when `source` is `null`, or
  on `destroy()`: then the page's `texture` is `null` and the order is built again, so the quad kept
  empty in it binds nothing deleted. A texture first uploaded in `_entry` marks its other nodes. One
  renderer at a time: `_entry` throws for a second one, after marking that whole tree to be walked again.
- Backdrops (`createBackdrop`, `@js-stack/renderer/backdrop`, `src/backdrop.ts`): a `NodeTexture` whose
  entry is the last pass's texture on a page of its own (opaque, so `writeNode` drops the fill). It
  touches no core code: per renderer it wraps the backend's `uploadIndices` (each slot's place in the
  order: `pos`), `uploadVertices` (a written slot before the node that is under it, or was: `_inside`
  stamps and the vertices kept in `_seen`, since the ranges merge clean slots in), `draw` (before the
  real draw: the node's batch and place in it, a layer offset that moved under it, its box; then
  `_render`) and the owner's `redraw` (a dynamic texture under it) and `detach`. `_render` draws the
  batches before the node into its first target with `u_res` and the layer offsets shifted to the node's
  corner (`b.version++` so the real draw gives every program its own again), then the passes on a quad
  of its own (attribute 0 pointed at its buffer and back to `vbo`, blending off and on). The targets are
  sized for the canvas (the same textures when it changes, so batches keep them). The first three
  blurs are timed with a 1-pixel `readPixels` (`maxMs`). Not with `subpixel` (`Object.getPrototypeOf`
  of the backend). Check: `pnpm backdrop:check`, `test/backdrop.test.ts`.
- Text lines go on the atlas after the frame's pictures, with time of their own (`textEnd`: `uploadBudget`
  from the end of the layout, three times as much while no ticker runs, and one line at least): shared with
  the pictures' time (`budgetEnd`), a slow TV left a page's text blank for up to 0.3 s. That is for the lines
  on the screen; those in the preload margin keep to `budgetEnd`. A line past it waits in `writeLater`.
- Text skeletons (`createTextSkeleton`, `@js-stack/renderer/text-skeleton`): the core's one hook is
  `owner.textBar`, which `writeNode` calls for a line asked for (`near`, alpha above 0) and not drawn, or held
  by its text group, in the place of `emptyText`: it writes the line's own slot with `PROGRAM_SHAPE`, so the
  swap is another batch and no other node. The sheen writes the waiting nodes again from `onFrame`, not from
  a ticker, which would count as motion and cut the text's time. Tests: `test/text-skeleton.test.ts`.
- `resize(renderer, width, height, ratio?)` (`@js-stack/renderer/resize`): sets the canvas, `screen`,
  `renderer.width`/`height`/`ratio` and `root.setSize`, and deletes no GL texture. Each node's `clip` is
  set to the new screen, an object no node is clipped by, so `collect` works out `inView` again. Another
  `ratio` also sets `keysFor` to `null` and marks every node `DIRTY_VISUAL | DIRTY_TRANSFORM`; a new
  size alone marks the nodes that were culled or waited for a texture.
- The DOM output (`src/dom.ts`, `@js-stack/renderer/dom`, `createDomRenderer`) is optional and never the
  default: the WebGL renderer stays every app's output (on a Tizen 5.5 TV the DOM drew 12 to 27 frames a
  second on a held key against 44 to 52). It reuses the node tree, the dirty flags, `runLayout` and
  `layoutText` and writes each dirty node into an absolutely placed element once a frame (`walk`, `write`:
  `transform`/`width`/`height`, `opacity`, the fill, gradient, radius, shadow and border, an `<img>` shown
  once decoded, one `<span>` a text line placed on the WebGL renderer's baseline by a probe read once per
  font). Its owner is a `NodeOwner` of its own (`detach` takes out only the top of what leaves, so a subtree
  put back is one insert). Fixed CSS only through StyleX (`stylex.create` in `dom.ts`), compiled at the
  build by `dom-stylex.js` (`runtimeInjection: false`, `useLayers: false` for Chrome 53, no StyleX import
  left: the build throws if one is), a string (`DOM_CSS`) and `dist/dom.css`; values that change are
  written to `el.style`. It imports nothing of `./backdrop`: it reads a backdrop's fields and wraps the
  instance's `_changed`, so `./backdrop` and every other module stay the same bytes. Keep it that way: a
  change for the DOM goes in `dom.ts`, never in a module a WebGL app holds (the size check fails any app
  but `dom` that holds it; compare `dist` with main's: only `dom.*` may differ). Check: `test/dom.test.ts`
  (happy-dom), and the size app `dom`.
- `subpixel` (`src/subpixel.ts`, `@js-stack/renderer/subpixel`, passed as the option `subpixel`) is a
  subclass of `GLBackend`. The core calls it `sub` (null without the option). It rounds with `px`:
  `Math`, or with the option the backend, whose `round`, `floor` and `ceil` do nothing: text, layer offsets (`layerOrigin`) and clips
  (`clipRect`, fractional scissors) then stay where they are. It also grows each quad by a pixel (`pad`), writes a node that
  moved instead of shifting its quads (shifts add up, and a frame must depend on the scene alone). All the rest is in the subclass: shaders that work out
  how much of each pixel a quad, its clip and its corners cover, a second vertex buffer with what they
  need (`LAYOUT`), `join` (boxes that share an edge between two pixels: the one drawn first covers more,
  by how opaque the other is, so nothing under them shows) and `attach` (alignment adds no fraction).
  - The vertex shader puts each corner on a whole pixel and the place in the quad says where the edges
    are: a software GPU moves corners to 1/16 of a pixel, which made steps 0.025 px uneven in CI.
  - Rules: nothing in it may depend on an earlier frame (no "moving" or "still" state: snapping text when
    it stops would be a jump, and a video seeks to any frame). On whole pixels it draws exactly what the
    default does. The default must not change: `capture --diff` at 0 pixels, `plain-renderer` in its budget.
  - Tried and dropped: text rastered at quarter-pixel offsets (Chrome's canvas puts each glyph on
    whole pixels, so a line shifted by 0.25 moves by -0.2 to 0.7), cubic filters (0.63 of the sharpness
    at half a pixel both ways against 0.51, and the clamping moves the text by up to 0.1 px).
  - Check: `pnpm subpixel:check` (real pixels; `--cost` for frame times), `test/subpixel.test.ts`.

## Rules

- No allocation in the per-frame paths (`update`, `shiftNode`, `collect`, `rebuild`,
  `flushVertices`): no closures, `concat`, `filter`, template strings per node per frame.
  `writeNode` may allocate (it runs when a look changes).
- The texture caches never evict what was drawn in the last 2 frames (`keepFrames`); they go over
  the budget instead and say so (`over`). Keep that rule and its test in `atlas.test.ts`.
- A quad kept empty while its next picture loads (a reused card) keeps its last picture's page in the
  draw order (`slotPage`), so the picture that comes on the same page needs no new order. When a page
  is deleted (`Page.deleted`), the backend's `delete` builds the order again if a batch was on it, and
  `rebuild` drops a deleted page from its slots: a draw never binds a deleted texture (WebGL warns
  "bindTexture: attempt to bind a deleted texture"). After a context loss the caches let their pages
  go before `gl.init()`, while `lost` keeps their deletes away from the new context. Tests "a deleted
  texture page" in `renderer.test.ts` (the fake GL's `drawTextures` and `deletedTextures`).
- A GPU may have no memory for a new page (a TV's holds far less than a desktop's): `createTexture`
  reads `gl.getError()` after `texImage2D` and gives `null` for `OUT_OF_MEMORY`, and `tryAdd` then
  brings the budget down to what the cache holds (`refused` counts it, `refusedAt` keeps the frame;
  `retryFrames`, 120, later it is tried again up to `limit`, the budget asked for: a budget that only
  went down held fewer pictures after each video until a screen's no longer fit; `stats.imageBudget`,
  `imageRefused` and the text ones show it), makes room by eviction in
  the pages it has, or gives `undefined`: the image waits in `noRoom` (tried again after
  `NO_ROOM_RETRY` ms, its node showing its placeholder), a text line in `writeLater`. Never use a
  page without storage: every texSubImage2D to it fails without a word and its images draw black,
  cards with their titles and no picture (seen on an LG webOS 4.5 TV past about 54 MB of pictures).
- A layer's quads are never culled, so their entries stay in the draw order (`inList`) and cannot
  be evicted however far the layer moved them. When an image finds no room, `squeeze` marks the
  layer quads past the preload margin that still hold an image; for `TIGHT_MS` (2 s) after the last
  such time, `writeNode` gives a far layer quad no image (`givenUp`, then the draw order is built
  again and those entries go first), and `needy` asks for it again near the screen. It runs only
  when there is no room: a GPU with memory to spare does none of it. Test "a GPU short of memory"
  in `renderer.test.ts` (`fakeRenderer(options, { imagePages, textPages, bufferBytes })`: past them,
  `OUT_OF_MEMORY`; `gpu` changes them as the test goes). Text lines take the same path: a line with no
  room waits in `noRoomText` and is written again with the images (never every frame), and far layer
  lines give their entries up under `squeeze`.
- A node in a subtree the draw order leaves out (`DrawState.hid`: `hidden`, or under a parent at alpha
  0 with children, `collect`'s rule; set by `update`, which writes the whole subtree again, layers
  included, when it turns) is never `near`: it loads no picture and rasters no text, unless
  `loadAll` (an offline render: what is on the atlas, and where, then follows the tree, not the
  frames drawn before, and a restored context puts it back in the same order). Shown again where
  it was, it moves by nothing, so `shiftNode` checks `near` and a missing texture before it returns on
  a zero move: a node that lost its picture while hidden is written again then, not left blank (the
  `needy` sweep runs only while layers move, every 4th frame while something animates, and in the first frame after, and never
  for a node outside a layer; a genre grid stayed blank after Back on an LG webOS 4.5 TV). Its entry would
  not be `inList`, so the next upload would evict it and `onEvict` would ask again: a page kept
  hidden behind the one shown asked for its pictures 400 times each in a minute on a full 48 MB TV
  atlas. The decoder keeps the files it loaded (`keepFiles` in `images.ts`, `imageFiles` bytes, 32 MB
  by default; passed to the worker as text like `decodeFile`, so it uses nothing from outside and no
  `for...of`; every function of the worker text is joined with `+`, never through an array or `join`:
  tv-ui's `oldTv()` keeps the text only of functions it sees made a string that way, and lowered ones
  need helpers the worker lacks, `_slicedToArray is not defined`): a picture decoded again is never downloaded again. A failed load or decode is not left in `pending`
  for good (a card blank forever on a TV that refused a decode): `decodeFor` asks again on the same
  `Pending` after each `imageRetry` delay (1, 3, 9 s), while a node, a variant or a preload wants it, and
  sets `failed` (the error event) only after the last; a decode retry finds the bytes in `keepFiles`.
  A picture given up is not given up for good either: it is forgotten when its last node goes (`unuse`),
  and `requestImage` asks anew for a node written `FAILED_MS` (30 s) after it (a page kept hidden, shown
  again), clearing its nodes' `event` so they get their event again. A download that never answers
  fails at the XHR's `timeout` (`IMAGE_TIMEOUT`, 30 s, passed to the worker as an argument): without it
  a socket left half open held its `Pending` (and, through `keepFiles`, every later ask for that URL)
  for good, and `nodeDecodes` above 0 kept every preload waiting. Tests "pictures after the network failed".
  Tests "each picture is downloaded
  once" in `renderer.test.ts` (`fakeImages(...).loads`, every request sent) and `keepFiles` in
  `images.test.ts`.
- Anything deferred or refused must come back by itself: the renderer draws only on a change, so a
  retry that changes nothing visible sets `shown` itself. `uploadVertices` and `uploadIndices` read
  `OUT_OF_MEMORY` after `bufferData` and keep no size the GPU did not take (`-1`); `retryBuffers`
  sends both again whole after `NO_ROOM_RETRY` ms (frames in between send no vertices) and draws that
  frame. Without it, every quad written before a failed grow stayed lost until something rewrote it
  (seen on a TV as menu items, the wordmark and chips missing until focus moved onto them). Tests "a
  GPU short of memory: what waits comes back by itself" (the fake's store keeps what was uploaded,
  zeros past `bufferBytes`, and `gl.frames` counts the frames drawn).
- The GPU's limits: no texture past `MAX_TEXTURE_SIZE` (`maxTexture`; one past it gets `INVALID_VALUE`, not
  `OUT_OF_MEMORY`, so it would have no storage and draw nothing for good): `imageKeyFor` decodes at most
  that big (no drawn-size variant past it), `addEntry` gives up a decoded file past it (`failedAt`
  Infinity: not asked again while its nodes draw it), `raster` cuts a text line there. Without
  `OES_element_index_uint`, `collect` leaves out the slots past 16384 (`slotLimit`) and `onError` hears it
  once, rather than `rebuild` throwing every frame. Tests "the GPU's limits" (`fakeRenderer(options, {
maxTexture, noUint })`).
- The budget counts whole textures (pages), not the images on them. When an image needs room and
  a new page would go past the budget, the cache evicts (`evictor`: the entries walked and sorted
  once per `tryAdd` or `trim`, not once per eviction; test "TextureCache eviction cost") the least recently drawn entry of the
  same height and at least the same width (its hole takes the new image), and only when there is
  none the least recently drawn of any size. Plain LRU there freed holes of other sizes, so it
  evicted dozens of images (until a page emptied) for each new one, and the mixed scene uploaded
  rows again when they scrolled back. Check a change to it with the mixed scene's uploads while
  scrolling (`bench -- --scene mixed --images real-local`).
- `imageBudget` defaults to 128 MB (96 MB until #19): on the 2020 Samsung it removed most images
  uploaded again in the mixed scene (33 to 10 MB with JPEGs) with no context loss, but the extra
  pages it makes while scrolling down cost some frames with JPEGs (the table under "TV: the image
  cache and its budget" in the bench README). The mixed scene's results carry `contextLost` and
  `glError`: check both stay 0 when a change holds more texture memory.
- Text is drawn by Canvas2D into an alpha atlas, one entry per line (font, size, line), on pages
  a quarter of `atlasSize` tall (`pageHeight`: a screen's lines fill a few hundred rows). A new
  line past the upload budget waits for the next frame (`deferredText`), except on the first
  frame. A cache of single glyphs is not pixel-identical to whole lines (kerning, fractional
  advances: hundreds to thousands of pixels differ per line), so do not swap to one without the
  owner's say.
- The owner's rule is no quality loss: no RGB565, no compressed textures, no lower render
  resolution, no lossy resize. A change meant to draw the same picture shows 0 differing pixels
  in `capture --diff` (below) before and after; explain any pixel that differs or drop the change.
- Opt-in parts stay subpaths: the root never imports `animation`, `glide`, `virtual`, `stats`, `image-url`, `dynamic-texture`, `backdrop`,
  `resize`, `subpixel`, `dom` or `solid`,
  and imports `@vie-stack/focus` nowhere but as a type in `solid`. Check with `pnpm size`.
- Chromium 68 rules apply (no class fields: `declare` and assign in the constructor).
- Do not read or copy the source of proprietary renderers. `@solidtv/*` is MIT and
  `@lightningjs/renderer` Apache-2.0: they may be read for reference, and adapted code is credited
  in a comment and in the README.
- A page on a renderer that culls what leaves the screen (`@solidtv/renderer`, `@lightningjs/renderer`)
  must give every view that holds rows its real size, or a container with no size: a view given the
  screen's height while its rows reach further is culled with all its rows once it scrolls away
  (the `blank` check of the mixed scene catches it).

## Focus (`packages/focus/src/engine.ts`)

Each move returns the rule that decided it (`linear`, `grid`, `spatial`, `scope`, `edge`,
`initial`, `focus`, `removed`) and how the entered group picked its item (`history`, `nearest`,
`first`, `last`, `self`). A new behavior gets a rule name, a line in the README and a test.

The engine stays renderer-free, DOM-free and timer-free, and `plain-focus` must not grow: what an
app may not need goes in a subpath. `./repeat` (`src/repeat.ts`) handles key-down/key-up for held
keys (repeats of an arrow wait for `drawn()`, called after each frame, so focus never runs ahead
of the screen; `interval`, `accelerate`, `longPress`; `setTimeout` only for long presses).
`./memory` (`src/memory.ts`) saves the path of `order`s from a page's group to the focused item and
restores it when the page is made again (`attach` restores two microtasks later, after the
binding's autofocus; moves of rule `removed` are not saved). The Solid helpers `Row`, `Column`,
`Grid` are in `packages/renderer/src/solid/nav.ts`: built with the binding's `createElement`,
`setProp`, `insert` and `effect` (no JSX in package sources), one engine `onMove` listener each for
the selected index, and an `onAction` that stops arrows at the ends (unless `leave`, as the
engine's own rule would go on to the spatial fallback). The binding calls `focusRef` after the
subtree's focus nodes are registered. Their tests (`packages/renderer/test/nav.test.ts`) render
into a bare `Node` root with a fake renderer (`{ root }`) and call `flush()` from `solid-js`.

## Tests

```bash
pnpm vitest run packages/renderer packages/focus
```

They run without WebGL (see the `stack-testing` skill). Drawing is checked in a browser with the
benchmark example.

## The benchmark (`examples/renderer-bench`)

The same OTT home screen three times: `src/viestack/` (this renderer, Solid through
`@js-stack/renderer/solid`), `src/solidtv/` (`@solidtv/renderer` 2.1 with `@solidtv/solid`) and
`src/lightning/` (`@lightningjs/renderer` 3.15 used directly: `createNode`/`createTextNode`, SDF
text, its rounded and border shaders, keys and focus in the page, no framework). `src/bench.ts` is
loaded first by each: it counts WebGL calls and texture bytes, times
`requestAnimationFrame` callbacks, and runs the key script (`window.__bench.run`).

```bash
pnpm build                                                    # packages and the example
pnpm --filter example-renderer-bench bench -- --throttle 1,4,6 --runs 3
pnpm --filter example-renderer-bench dev                      # http://localhost:5190
```

`scripts/bench.mjs` serves the build on port 5192, runs each app in a fresh headless Chrome
context per CPU throttling rate, takes medians, profiles one run at the first rate above 1, and
writes `results/results.json` and `results/results.md` (paste those tables into the README and
the PR). Options: `--throttle`, `--runs`, `--port`, `--apps viestack,viestack-all,solidtv,lightning`
(`viestack-all` turns the virtual rails off), `--merge` (keep the other apps' results in the file and
replace only those of `--apps`). Build with `BENCH_PROFILE=1` for unminified function
names in the profile.

`?scene=mixed&rows=<n>` (every page; default 30 rows) draws the mixed scene instead of the home
screen: a side menu and rows of six kinds (banners, posters, wide cards, featured posters, vertical
lists, grids), focus drawn as a ring outside the item plus a background change, no scale.
`src/mixed/scene.ts` has its data and key script; the script simulates `@vie-stack/focus`'s moves
(memory, else nearest; a column entered along it, its near end), the solidtv app sets `selected`
before entering a row so it lands alike, and the lightning app moves focus by the same rules itself. `src/mixed/run.ts` checks every key's landing
(`mismatches` must be 0), reads back a column of the content area after each Up and Down (`blank`
must be 0: a page that culls its rows draws only the menu, and its numbers look better than they
are; `bench` exits with 1) and adds key-to-frame latency and numbers by part of the script and by
the kind of row a scroll key lands in. `bench -- --scene mixed --rows 30` writes
`results/mixed.{json,md}`; `tizen -- <TV_IP> --scene mixed` writes `results/tv-<app>-mixed.json`.
Its rows are made only around the screen (`rowWindow`, the same window on every page;
`?vvirtual=0` makes every row): a row made again is entered as a new group, and the script knows
it. A rail entered with Up or Down jumps instead of animating, so a fast next key does not pick its
entry from a moving rail. `?images=real` / `real-local` (both scenes, `src/images.ts`) draw TMDB
JPEGs from the CDN or from `public/tmdb/` (`pnpm --filter example-renderer-bench tmdb download`);
the path list `src/tmdb-images.json` comes from `tmdb collect` with `TMDB_API_KEY` in the
environment of that run only: never write the key anywhere. Docs and results:
`examples/renderer-bench/README.md`. Keep the home scene the default: earlier numbers compare with
it.

Pages take `?run` (run the script on load and show the result on screen), `?fps` (a DOM fps box,
both apps), `?stats` (the renderer's own overlay), `?damage`, `?sized` (posters at their drawn
size through `./image-url`) and `?virtual=0` (ours), `?glide[=<ms>]` (ours, mixed scene: each rail at a constant speed of one item per <ms>, default 90), `?focus`
(with `?run`: the focus script instead, `runFocus`), `?repeat` (ours: keys through
`@vie-stack/focus/repeat`).

```bash
pnpm --filter example-renderer-bench capture -- --out /tmp/before   # this build's pixels
pnpm --filter example-renderer-bench capture -- --diff /tmp/before /tmp/after
```

`scripts/capture.mjs` opens our page (`--query`, default `` and `virtual=0`) at three focus
states (hero, rail, down), reads every drawn frame back with `readPixels` right after its draw
calls and keeps the last one once nothing is left to load, as raw RGBA and PNG. `--diff` prints
the differing pixels per state and writes `<name>-diff.png`. Two captures of one build are
identical, so any difference is the change's.

The focus run (`pnpm --filter example-renderer-bench focus -- --throttle 1,6 --runs 5 [--port
<p>]`, `scripts/focus.mjs`): both apps wrap their focus callbacks with `focusCallback(label, fn)`
from `src/bench.ts` (their time is the app's; `label` names the focused item, `rail:index` or
`hero:<button>`). Latency is from the press's due time to the first draw call after the focus
change; a key's focus change is checked after the microtasks it queued (@solidtv enters a group in
a microtask). Taps are 400 ms apart plus a jitter (0 to 16 ms, so they do not all land on the
same phase of the vsync), twice. Each tap's latency is split in parts (`Parts` in `src/bench.ts`):
key due to handler, the key's JS, to the start of the frame that draws it, and from there to the
draw call; the second table of `results/focus.md` and `focusLine` in `scripts/tizen.mjs` show them.
Both pages focus with a border and the title color and no scale (the default focus style;
`?scale` brings back the scaled card with a shadow that the key-script results were measured
with). On the TV: `tizen -- <TV_IP> --focus --runs 5`, then `focus -- --tv` for the table. On a TV,
open `http://<computer's LAN address>:5190/viestack.html?run` from the dev server (it listens on
the LAN), in the TV's browser or a packaged app that loads that URL.

### On a Samsung Tizen TV

```bash
pnpm build
pnpm --filter example-renderer-bench tizen -- --package-only   # build and sign only
pnpm --filter example-renderer-bench tizen -- <TV_IP>          # also sdb connect, install, run, collect
```

`scripts/tizen.mjs` builds each page with `BENCH_TV=<page>` (classic scripts: module scripts
may be refused from the app's `file:` URLs), writes `config.xml`, an icon and `bench-config.js`
(the collector's address, auto-run), signs with the active profile of
`~/tizen-studio-data/profile/profiles.xml`, installs with `tizen install` and starts the app with
`tizen run`. The launcher runs both renderers (each first in turn, by a count in the TV's
`localStorage`); each POSTs its result to the collector on port 5191, which writes
`results/tv-<app>.json`. `--runs <n>` starts the app n times and writes the median of each number
with every run (`runs`); use 5 when comparing: one run moves p50 by ±0.3 ms, and even medians of 5
move it by 0.1-0.2 ms between sessions (it falls between the idle 16.7 ms and the drawn ~20 ms
frames). `--warm` (`BENCH_WARM`, the pages' `?warm`) runs the script twice per page and writes
the second pass to `results/tv-<app>-warm.json`; its launches report a first frame about 100 ms
later, so take the first frame from a run without it. `--damage` (`BENCH_DAMAGE`, `&damage` on our
page) measures the `damage` option: on the 2020 Samsung it gained nothing, so it stays off. The TV needs Developer Mode with the computer's IP;
when `sdb connect` fails, report its output. A Samsung distributor certificate installs only on
the TVs whose DUIDs it lists: the script reads the TV's (`sdb shell 0 getduid`) and stops before
`tizen install` when the profile's certificate does not list it (pick another profile with
`--profile`; `--profiles` when only the VS Code Tizen extension's `profiles.xml` lists it, which
points the CLI's `profiles.path` at it for the signing step only). To check the packaged pages without a TV, open
`dist-tv/index.html` in Chrome started with `--allow-file-access-from-files`.

On an LG webOS TV, `scripts/webos.mjs` does the same with the webOS CLI (`ares-package`, `ares-install`,
`ares-launch`; the TV registered with `ares-setup-device`, `webos -- <DEVICE>`) and the same flags and
results (in `results/webos-<app>*.json`); the build is lowered to `chrome53` (`BENCH_TARGET`, `--target`) since webOS 4.x runs
Chromium 53. `--inspect` prints the app's Web Inspector address (`ares-inspect`). Both scripts share
`scripts/tv.mjs`. When `ares-install` fails with `Unknown method "install" for category "/dev"`, the
TV's Developer Mode is off or stale: check the Developer Mode app, then restart the TV.

To see inside a run on a Tizen TV (its tracing returns almost nothing; the Runtime domain works):
`sdb -s <TV>:26101 shell 0 was_kill tvstkbench.RendererBench`, then
`sdb -s <TV>:26101 shell 0 debug tvstkbench.RendererBench` (prints `port: <n>`), then
`sdb -s <TV>:26101 forward tcp:<free local port> tcp:<n>`; `http://127.0.0.1:<local>/json/list` gives
the page's WebSocket for the DevTools protocol. Sample `__renderer.stats` per
`requestAnimationFrame` with `Page.addScriptToEvaluateOnNewDocument`, or record a frame's
`useProgram`/`bindTexture`/`scissor`/`drawElements` calls and replay them several times a frame
(with one program swapped or left out) to time the scene's GPU cost: the frame time grows by
the scene's cost per extra replay. `readPixels` does not wait for the GPU there. Pick a local port nothing else listens on
(a desktop Chrome with remote debugging often holds 9222/9333).

### The glide test page (`glide.html`)

`src/glide/main.tsx`: seven layouts one under the other (posters, 16:9 cards, banners, circles, a
200-item virtual rail, a `Grid`, a `Column`), all scrolled through one `ScrollAnimator` that
hands each tween to the mode picked with the top bar, keys 1 to 5 or the color keys: the
animator's 250 ms ease, a glide per scrolled node at 1500, 2500 or 4000 px/s, or catch-up (the
page's own ticker sets each moving glide's `speed` to `CATCH` (2.5, `?catch=`) times the key rate
times the distance left in steps, at least 1500 px/s). `window.__glide.check()` holds the arrows on
each layout in each mode (a press, repeats every `repeat` ms after 400 ms) and records how far the
focused card went out of its layout's visible area, frames it was wholly out, how far behind the
layout was at the last key, how long it moved after it, blank cards and frame gaps.

```bash
pnpm --filter example-renderer-bench tmdb download   # once: the movie images
pnpm --filter example-renderer-bench glide-build     # dist-glide/: static, one classic script for Chrome 53
pnpm --filter example-renderer-bench glide -- --dist dist-glide --throttle 4 [--repeat 50]
```

`glide-build` fails when the script does not parse as ES2016 or calls a built-in newer than
Chrome 53 that it does not know to be guarded (`APIS` in `scripts/glide-build.mjs`); a TV with a
newer engine runs the same folder. Its numbers on the desktop: the bench README.

### The virtual grid (`grid.html`)

`src/grid/main.ts` is a grid of 1000 posters (6 per line) moved by `@vie-stack/focus`, with every
card made in one layer (`?mode=all`) or with `./virtual` and `reuse` (`?mode=virtual`); `?count=`
changes the size. `scripts/grid.mjs` runs both in headless Chrome and writes
`results/grid.{json,md}` (JS heap after GC, nodes, quads drawn, textures, first
frame, frame gaps and the renderer's work per frame while focus moves down 40 lines and back):

```bash
pnpm build
pnpm --filter example-renderer-bench grid -- --throttle 1,4,6 --runs 3
```

Headless Chrome on a desktop is not a TV: CPU throttling slows JavaScript but not the GPU, and
the GPU is the machine's own. Report it as such, and get TV numbers before deciding on
performance alone.
