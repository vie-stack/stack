---
name: stack-player
description: Work on @js-stack/player (packages/player) - createPlayer, its plugins (player.use) and sources (player.load), the command queue, events and remote-key methods (toggle, seekBy), focus given back from the embed iframe, the YouTube provider (IFrame Player API, loadYouTubeApi, playerVars, error codes) and the TikTok provider (tiktok.com/player/v1 iframe, postMessage commands and events, error codes), the <video> providers (mp4, hls with hls.js and native HLS only without MediaSource, native-hls with the platform's own player and a start bitrate on webOS, shaka with DRM config) and IMA ads (the ima() plugin, loadImaSdk, ad events, ad error fallback), the capability table, adding a provider or a framework binding. Use when changing or debugging any of these, or when asked how an app should play YouTube or TikTok videos, MP4/HLS/DASH streams or ads with this package.
---

# @js-stack/player

Read `AGENTS.md` and `packages/player/README.md` first. The package is for any web page, not only
TVs: that is why its scope is `@js-stack`.

## Layout

| File                | What it holds                                                                                                                                                  |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/index.ts`      | The root entry: re-exports only, imports no provider.                                                                                                          |
| `src/player.ts`     | `createPlayer` (options, `use`, `load`, queue until ready, state, time, events, focus return) and `resolveSource`.                                             |
| `src/types.ts`      | Types only: `PlayerOptions`, `Player`, `PlayerEvents`, `PlayerPlugin`, `PlayerProvider`, `PlayerWrapper`, `ProviderContext`, `ProviderPlayer`.                 |
| `src/errors.ts`     | `PlayerError`, `PlayerErrorCode`, `isPlayerError`.                                                                                                             |
| `src/youtube.ts`    | `@js-stack/player/youtube`: `youtube()`, `loadYouTubeApi`, `YOUTUBE_API_URL`.                                                                                  |
| `src/tiktok.ts`     | `@js-stack/player/tiktok`: `tiktok()`, `TIKTOK_ORIGIN`.                                                                                                        |
| `src/video.ts`      | Not an entry: `videoProvider` (the `<video>`, its events, media errors, destroy) `MEDIA_ERRORS` and `urlWith` for the four below.                              |
| `src/mp4.ts`        | `@js-stack/player/mp4`: `mp4()` (sets `src`).                                                                                                                  |
| `src/hls.ts`        | `@js-stack/player/hls`: `hls(options?)`, `loadHlsJs`, `HLS_JS_URL` (hls.js; native HLS only without MediaSource; fatal errors mapped).                         |
| `src/native-hls.ts` | `@js-stack/player/native-hls`: `nativeHls({ startBitrate })` (the `<video>`'s own HLS, always; on webOS with a start bitrate through a `<source>`), `isWebOS`. |
| `src/shaka.ts`      | `@js-stack/player/shaka`: `shaka(options?)`, `loadShaka`, `SHAKA_URL` (polyfills once, `config` as is).                                                        |
| `src/script.ts`     | Not an entry: `loadScript` (one script tag per URL, global reused) for hls, shaka and ima.                                                                     |
| `src/ima.ts`        | `@js-stack/player/ima`: `ima(options)` (a `PlayerWrapper`: wraps whichever provider plays, at `load`), `loadImaSdk`, `IMA_SDK_URL`.                            |

## Rules

- Official embed players only for video sites: the YouTube IFrame Player API and TikTok's
  `tiktok.com/player/v1` embed with its postMessage API (https://developers.tiktok.com/doc/embed-player).
  Never fetch, extract or download a site's stream, and never hide or remove what the platform's
  terms require. `mp4`, `hls` and `shaka` play streams the app has a URL for, in a `<video>`.
- hls.js, Shaka Player and the IMA SDK are never bundled and are no npm dependencies. They load
  by `loadScript` (`src/script.ts`: one `<script>` per URL however many players ask, the global
  reused when it is already on the page, a failed tag removed so the next player retries) inside
  the attach step of `mount`, never at import time (an app that imports `./hls` but plays native
  HLS loads nothing; `ima()` over YouTube or TikTok loads no SDK). hls.js and Shaka default to a pinned jsDelivr URL (`HLS_JS_URL`,
  `SHAKA_URL`; bump the version there and in the README together) and take the app's `url`; the
  IMA SDK always comes from `imasdk.googleapis.com`.
- Ads never block the content: every IMA failure (SDK not loaded, ad tag error, ad error, no
  answer within `timeout`) is an `ad` event of type `error` and the content plays. Ad errors are
  never `error` events. IMA's ad layer must be in the page, over the video, before
  `new AdDisplayContainer` (a detached layer makes the request throw).
- Every plugin is a factory call from its own subpath, added with `player.use(plugin)` (chainable);
  the source is given with `player.load(source)` (chainable; again to switch video: the old mount
  is destroyed and its late reports dropped). A video plugin is a `PlayerProvider`; an ads plugin
  is a `PlayerWrapper` (`{ name, wrap(provider) }`) that the core applies at `load` to whichever
  provider reads the source. A plugin of the same `name` replaces the one in use. Plugins import
  only `./errors`, `./script`, types and (the `<video>` ones) `./video`; the core never imports a
  plugin, and plugins never import each other. A remote script or iframe is created in `mount`,
  never at import time or in `use`.
- `hls()` uses hls.js wherever `window.MediaSource` (or `ManagedMediaSource`) exists, and the
  browser's own HLS only without it (iOS Safari) or when `Hls.isSupported()` is false.
- `nativeHls()` is for apps that choose the platform's player (`use(isWebOS() ? nativeHls(...) : hls())`).
  It has the name `hls` on purpose: sources and errors do not change with the platform, and `use`
  replaces one with the other. It imports nothing of `hls.ts` and has no async function (Chrome 53).
- webOS reads `mediaOption` (the start bitrate) only from the type of a `<source>`. A failed load is then an
  `error` event of the `<source>`, which does not bubble, with `video.error` null: `nativeHls` listens
  there and reports `MEDIA_ERRORS[4]`, what a failed `video.src` gives. Its cleanup removes both.
- The core calls a provider's commands only after the provider called `ctx.ready(element)` (its
  iframe or `<video>`; the `<video>` ones on `loadedmetadata`); the core queues earlier calls. A
  provider reports through the context only (`ready`, `state`, `time`, `muted`, `error`, `ad`) and removes its iframe, listeners and timers in `destroy`.
- What a provider cannot do is `false` in its `capabilities` and a row of the README's provider
  table; the core skips such a call (`setVolume` on TikTok) instead of throwing.
- Messages from an embed are read only when `event.origin` is the provider's origin and
  `event.source` is its own iframe's window; commands are posted to that origin, never `"*"`.
- Provider error codes map to `PlayerErrorCode`; a new code fits an existing one, and a new
  `PlayerErrorCode` changes the README's error table.
- Browser code runs on Chromium 68 (`pnpm legacy`). The README says honestly what is not tested on
  TV hardware; keep it so.

## Tests

```bash
pnpm vitest run packages/player
```

See "Unit tests of @js-stack/player" in the `stack-testing` skill for the fakes.

The real players are checked by hand in a browser after `pnpm build`: a page served over
`http://localhost` that imports `packages/player/dist/{index,youtube,tiktok}.js`, creates one
player per provider with `autoplay` and `muted`, and logs the events; then `seek`, `unmute`,
`toggle`, a click into the iframe (focus must come back) and `destroy`. YouTube refuses pages
without a referrer (`file://`), so serve the page.

The `<video>` providers and IMA are checked by hand the same way, in headless Chrome
(`/Applications/Google Chrome.app`, not Chrome for Testing: it has the H.264/AAC codecs): serve
the repository on `http://localhost` with a page that imports
`/packages/player/dist/{index,mp4,hls,shaka,ima}.js` (hls.js and Shaka come from jsDelivr; a
copy served by the page checks `url`), and play public
test streams (`https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8`,
`https://storage.googleapis.com/shaka-demo-assets/angel-one/dash.mpd`) with Google's IMA sample
ad tags (single pre-roll, skippable, VMAP pre/mid/post) and a broken tag. Log the `ad` events:
a break must pause the content, and a broken tag must start it.

## Size

`scripts/size/plain-player-{youtube,tiktok,mp4,hls,native-hls,shaka}.ts` are the core with one provider
each. None may hold another provider's module, `ima.js`, or (youtube, tiktok) `video.js`
(`playerLeak` in `size-check.mjs`). `player-ima.ts` is `use(mp4()).use(ima(...))`, measured over
`plain-player-mp4`. Only hls and shaka hold `script.js`; the libraries are in no bundle. See
`stack-opt-in-and-legacy`.

## A new provider or binding

- Another site: `src/<name>.ts` exporting a factory that returns a `PlayerProvider` on that site's official embed API, a
  `./<name>` entry in `exports`, a `plain-player-<name>.ts` size app (add the name to
  `playerLeak`), tests with
  a fake of the embed, a column in the README's provider table, and the AGENTS.md row.
- A framework binding (Solid): its own subpath (`./solid`) with the framework as an optional peer;
  it calls `createPlayer(...).use(...)` on mount, `load` when the source changes and `destroy` on cleanup. The core does not change for it.
