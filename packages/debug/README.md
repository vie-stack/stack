# @js-stack/debug

**Docs: https://vie-stack.github.io/debug/** (English) and https://vie-stack.github.io/vi/debug/
(Vietnamese): a guide on one page. This README is the full reference.

Records what happened in a JavaScript app (web, phone, TV) and turns it into one report an AI coding
agent can act on without asking what happened. A person reproduces a bug, or marks one that just
happened, and the report says it in plain words: the steps, the errors with their stacks, the failed
requests, the timeline around them and the state of the app.

- **Recorder**: input, navigation, console, errors, requests, long tasks, and the app's own marks, with
  bounded memory. Leave it on in rolling mode and export after the bug.
- **Private by default**: typed text is only counted, secrets are masked, no body or header is read, and
  your own `redact` runs on everything before it leaves.
- **Canvas apps**: the app or its UI library says what an event landed on.
- **Report** (`./report`): one Markdown text that fits a chat; the whole recording as versioned JSON.
- **Exports** (`./export`): copy, download, share, or send to a small receiver on a developer's machine,
  for a TV that has no clipboard and no files.
- **Overlay** (`./overlay`): record, mark the bug and export by touch, mouse, keyboard or TV remote.

Nothing is sent unless the app gave an address **and** a person or the app asked for it. It calls no AI
service and needs no account or key: the report is a text you give to the agent you use.

Each part is its own subpath, so an app pays only for what it imports:

| Import                    | What it is                          | Size (min+gzip)                    |
| ------------------------- | ----------------------------------- | ---------------------------------- |
| `@js-stack/debug`         | the recorder                        | about 10.2 KB                      |
| `@js-stack/debug/report`  | `createReport`                      | about 4.8 KB more                  |
| `@js-stack/debug/export`  | copy, download, share, send         | about 6.1 KB more, with the report |
| `@js-stack/debug/overlay` | the buttons on the screen           | about 8.5 KB more, with both       |
| `@js-stack/debug/node`    | the receiver and the CLI, Node only | never in an app                    |

`pnpm size` in this repository measures these numbers. To pay nothing in a normal session, import it
when it is asked for:

```ts
if (new URLSearchParams(location.search).has("debug")) void import("./debug");
```

## Install

```bash
pnpm add @js-stack/debug
```

It depends on no framework. Its one dependency is `@vie-stack/focus`, of which it uses the table of
remote keys.

## Quick start

```ts
// debug.ts
import { createRecorder } from "@js-stack/debug";
import { mountOverlay } from "@js-stack/debug/overlay";

export const recorder = createRecorder({
  app: { name: "Shop", version: "2.1.0" },
  keepLast: { seconds: 60 },
});
recorder.start();
mountOverlay(recorder, { send: { url: "http://localhost:4488" } });
```

On the developer's machine:

```bash
npx js-stack-debug receive
```

Reproduce the bug, press the button in the corner (or F9, or the blue button of a remote), "Mark bug",
"Send to developer". The receiver prints the path of `report.md`: give it to your agent.

## The recorder

`createRecorder(options)` touches nothing until `start()`.

| Method             | What it does                                                                                            |
| ------------------ | ------------------------------------------------------------------------------------------------------- |
| `start()`          | Starts a new recording and forgets the one before.                                                      |
| `stop()`           | Stops and puts back everything it patched. What was recorded can still be exported.                     |
| `recording`        | Whether it is recording.                                                                                |
| `mark(name, data)` | Records an event of the app.                                                                            |
| `bug(note)`        | "The bug is here", with what the person says. Also takes the state and the picture.                     |
| `focus(target)`    | Records that the focus moved, for an app whose focus is not the DOM's.                                  |
| `addSource(s)`     | Adds a [source](#canvas-apps-sources). Returns a function that removes it.                              |
| `ignore(skip)`     | Leaves out input events for which `skip(event)` is `true`. Returns a function that undoes it.           |
| `export()`         | Resolves with the [recording](#the-recording), masked and redacted. While recording, or after `stop()`. |

### Options

| Option           | What it is                                                                                                                                | Default          |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------- | ---------------- |
| `app`            | `{ name, version, ... }`: anything that tells builds apart.                                                                               |                  |
| `keepLast`       | Rolling mode: `{ seconds, events }`, either or both.                                                                                      | from `start()`   |
| `maxEvents`      | The most events kept, in every mode.                                                                                                      | `3000`           |
| `maxChars`       | About how many characters of events are kept in memory, in every mode.                                                                    | `2000000`        |
| `record`         | Turns parts off or on: `pointer`, `scroll`, `keys`, `focus`, `navigation`, `page`, `console`, `errors`, `network`, `longTasks`, `frames`. | all but `frames` |
| `sources`        | Who describes targets and state.                                                                                                          | the DOM          |
| `screenshot`     | Returns a picture: a `data:` URL, a canvas or a `Blob` (or a promise of one).                                                             | none             |
| `redact`         | `(value, path) => value`, see [Privacy](#privacy).                                                                                        |                  |
| `sensitiveNames` | A `RegExp` of more names whose values are masked.                                                                                         |                  |
| `characterKeys`  | Record letters and digits pressed outside text fields by name (shortcuts, games).                                                         | `false`          |
| `onFailure`      | Called with a failure inside the recorder. It never reaches the app.                                                                      |                  |

When a limit is reached the oldest events go first. Logs, requests and slow tasks give way before what
the person did, the errors and the marks, so a chatty app does not push the steps out. The recording and
the report say how many events were dropped.

### What is recorded

| Event        | What it holds                                                                                                                                                                                        |
| ------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pointer`    | press, release, click, context menu: mouse, touch or pen, the place, the target                                                                                                                      |
| `key`        | the key, its code, its meaning on a remote (`back`, `playPause`, `red`), modifiers, repeats, how long it was held, the target                                                                        |
| `typing`     | how many characters were typed and deletions made, and in what                                                                                                                                       |
| `choice`     | which option of a `<select>` was chosen, by its place                                                                                                                                                |
| `scroll`     | where a scroll ended (one event per gesture), or how far the wheel turned over a canvas                                                                                                              |
| `focus`      | what got the focus                                                                                                                                                                                   |
| `navigation` | `pushState`, `replaceState`, back and forward, the hash                                                                                                                                              |
| `page`       | hidden, visible, resize, orientation, online, offline                                                                                                                                                |
| `console`    | `debug`, `log`, `info`, `warn`, `error` as text; the same line again is counted                                                                                                                      |
| `error`      | uncaught errors and unhandled rejections with their stacks and causes, files that did not load                                                                                                       |
| `network`    | `fetch` and `XMLHttpRequest`: method, address, status, duration, failure; one without an answer is there too                                                                                         |
| `slow`       | tasks of 50 ms and more, where the browser reports them; with `record: { frames: true }` also frames more than 100 ms late (off by default: it asks for every frame, which keeps an idle page awake) |
| `mark`       | the app's own events                                                                                                                                                                                 |
| `bug`        | the bug mark and its note                                                                                                                                                                            |
| `state`      | what the sources returned: at a bug mark, at an uncaught error (at most every 5 s), at the export                                                                                                    |

A target is the control an event landed in (the button around an icon): its role or tag, its label, its
id (`id`, `data-testid`) and a short CSS selector.

## Canvas apps: sources

An app that draws on a canvas has one element for everything. A source says what is on it, and gives the
state worth reading next to a bug:

```ts
recorder.addSource({
  name: "app",
  describeTarget({ kind, event, element, x, y }) {
    // "key": what has the focus. "pointer": what is under (x, y), in CSS pixels.
    const node = kind === "key" ? focusedNode() : nodeAt(x, y);
    if (!node) return undefined; // the next source, then the DOM, describes it
    return { component: "Card", label: node.title, id: node.id, path: "Home > New > Card 3" };
  },
  getState: () => ({ screen: router.current, player: player.state }),
});

// The focus of a canvas fires no DOM event:
onFocusMoved((node) => recorder.focus({ component: "Card", label: node.title }));
```

- `describeTarget` runs before the app handles the event: for OK on a card, the card that was focused.
- The source added last is asked first. One that throws is skipped, and `onFailure` hears of it.
- State is copied when it is asked for, up to about 20,000 characters.
- `typing: "field"` in a target says "a text field": what is pressed is counted. `typing: "key"` says "a
  key of an on-screen keyboard or a PIN pad": the press is counted, and the label, id, path and place,
  which would say which key, are dropped. **An on-screen keyboard drawn on a canvas has to say so.** (A
  target whose label is one letter or digit is taken for such a key by itself.)

A UI library can export such a source, so that an app only writes `recorder.addSource(ui.debugSource)`.

## Privacy

On by default, before anything leaves the recorder:

- **Typed text is never recorded**: a text field gives "typed 5 characters". So do letters and digits
  pressed outside a field, unless `characterKeys` is on, since the app may draw a field the recorder
  cannot see. Fields give their label, never their value.
- **Secrets are masked** as `[masked]`: values under a name such as `password`, `token`, `secret`,
  `authorization`, `cookie`, `session`, `apiKey`, `pin`, in objects, JSON and plain text; Authorization
  schemes and JSON Web Tokens; the login in a URL; and in a URL's query and hash also `code`, `key`,
  `sig`, `state` and values that look random. A missing one stays visible (`token: undefined`), since
  that is often the bug.
- **Requests** have no body and no header.
- **`data-debug-private`** on an element keeps it and everything in it out: a press there is only counted.
- **`redact(value, path)`** then runs on every text, and on every number and boolean of the app's own data
  (`mark`, state, `app`). `path` is such as `console.text`, `network.url`, `target.label` within its event
  (`pointer.target.label`), `mark.data.user.email`, `state.state.app.screen`, `screenshot`. When it throws
  or returns nothing, the value becomes `[masked]`.

```ts
createRecorder({
  sensitiveNames: /^(phone|iban)$/i,
  redact: (value, path) => (typeof value === "string" ? value.replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, "[email]") : value),
});
```

What it cannot know: a secret logged without a name (`console.log(password)`), names and text shown on
the screen (a button's label), a secret in the path of an address, and what a picture shows. Use
`redact` and `data-debug-private` for those.

## The report: `@js-stack/debug/report`

```ts
import { createReport } from "@js-stack/debug/report";

const text = createReport(await recorder.export(), { maxChars: 16000 });
```

One Markdown text: a summary (the person's note, the first uncaught error, the last action before it),
the environment, the steps in plain words, the errors with their stacks, failed requests and those still
waiting, a timeline from 15 s before to 5 s after each error and bug mark, and the state. Without an error
or a mark, the timeline shows the console errors and failed requests, else the end.

`maxChars` (default 16,000, at least 2,000) is never passed. What says least about the bug goes first:
events far from an error or a mark, scrolls and plain logs before failed requests, the first steps before
the last ones. The section "Not in this report" says what was left out; the JSON has it all.

It is a pure function: it also runs in Node (`js-stack-debug report recording.json --max-chars 60000`).

## Getting it out: `@js-stack/debug/export`

```ts
import { copyReport, downloadRecording, sendRecording, shareReport } from "@js-stack/debug/export";

const recording = await recorder.export();
await copyReport(recording);
downloadRecording(recording); // the report; downloadRecording(recording, "json") for the whole recording
await shareReport(recording); // the share sheet of a phone (canShare() says whether there is one)
await sendRecording(recording, { url: "http://192.168.1.20:4488", code: "123456" });
```

They reject with a `DebugError` whose `code` is:

| `code`          | When                                                                          |
| --------------- | ----------------------------------------------------------------------------- |
| `UNSUPPORTED`   | This browser or device has no clipboard, download or share sheet.             |
| `BAD_ADDRESS`   | `url` is not an http(s) address.                                              |
| `NETWORK`       | The receiver could not be reached, or did not answer within `timeout` (30 s). |
| `NEEDS_CODE`    | The receiver wants the code it shows: ask for it, and call again with `code`. |
| `BAD_CODE`      | The code is wrong, or was used already.                                       |
| `TOO_LARGE`     | The recording is larger than the receiver takes.                              |
| `REFUSED`       | The receiver answered with another error; the message says which.             |
| `BAD_RECORDING` | Not a recording, or one of another version (also thrown by `createReport`).   |

## The receiver

```bash
npx js-stack-debug receive          # apps on this computer
npx js-stack-debug receive --lan    # also a TV or a phone on the same network
```

It writes each recording to a folder of its own, `.debug-reports/<time>-<random>/`, with `report.md`,
`recording.json` and, when the app gave a picture, `screenshot.png`. The folder ignores itself in git.

| Flag             | What it is                                                              | Default          |
| ---------------- | ----------------------------------------------------------------------- | ---------------- |
| `--out`          | The folder.                                                             | `.debug-reports` |
| `--port`         | The port.                                                               | `4488`           |
| `--lan`          | Listen on the network too, with a one-time code per device.             | off              |
| `--allow-origin` | Another page origin that may send without `--lan` (repeat it for more). | localhost only   |
| `--max-bytes`    | The largest recording.                                                  | `10000000`       |
| `--max-reports`  | How many reports one run takes.                                         | `200`            |
| `--max-chars`    | The size of `report.md`.                                                | `16000`          |

It is for development only, and closed to strangers:

- It listens on `127.0.0.1`. There it takes recordings only from pages of localhost (and
  `--allow-origin`), so a website open in your browser cannot write files for your agent to read.
- With `--lan` it needs a code: six digits, shown in the terminal, good for one device. The device gets a
  token for it, kept in its `localStorage` until the receiver stops, and a new code is shown for the next
  one. After 20 wrong codes no device can pair until it is started again.
- It chooses every folder and file name itself, limits the size and the number of recordings, and never
  serves a file.
- On the network the recording travels over plain HTTP: use `--lan` on a network you trust.

A page served over https may send to `http://localhost`, but browsers block it from sending to
`http://192.168...`: open the app over http for that, as a TV app in development is.

From Node: `startReceiver(options)` of `@js-stack/debug/node` resolves with `{ urls, code, out, close() }`;
`onReport` is called after each one.

## The overlay: `@js-stack/debug/overlay`

`mountOverlay(recorder, options)` puts a small button in a corner. Its panel records and stops, marks the
bug with an optional note, and exports. It works by touch, mouse, keyboard and remote: arrows, OK and
Back; when the receiver wants its code, a pad of digits comes up (number keys work too). While the panel
is open its keys do not reach the app, and nothing done in it is recorded.

| Option     | What it is                                                                  | Default                                 |
| ---------- | --------------------------------------------------------------------------- | --------------------------------------- |
| `send`     | `{ url, code }` of the receiver. Without it there is no "Send" button.      | none                                    |
| `exports`  | `"copy"`, `"download"`, `"share"`, `"send"`: the ones to offer.             | all the device can do; on a TV `"send"` |
| `openKeys` | Keys that open and close the panel: names of `event.key` or remote actions. | `["F9", "blue"]`                        |
| `button`   | Show the button. `false`: only the keys and `open()`.                       | `true`                                  |
| `corner`   | `"top-left"`, `"top-right"`, `"bottom-left"`, `"bottom-right"`.             | `"bottom-right"`                        |
| `report`   | Options of the report.                                                      |                                         |
| `texts`    | Words to replace, for another language.                                     | English                                 |
| `parent`   | Where to put it.                                                            | `document.body`                         |

It returns `{ element, open(), close(), destroy() }`.

## The recording

`export()` resolves with plain JSON, the same the receiver writes:

```jsonc
{
  "format": "js-stack-debug",
  "version": 1,
  "startedAt": "2026-01-02T03:04:05.000Z",
  "duration": 61200, // ms
  "dropped": 0, // older events that did not fit
  "app": { "name": "Shop", "version": "2.1.0" },
  "environment": { "url": "...", "userAgent": "...", "viewport": { "width": 1920, "height": 1080 } },
  "events": [
    { "t": 1200, "type": "key", "key": "Enter", "code": "Enter", "keyCode": 13, "target": { "component": "Card" } },
  ],
  "screenshot": { "t": 60000, "data": "data:image/png;base64,..." }, // "file" once the receiver wrote it
}
```

`t` is milliseconds from the start; `until` is the last moment of an event that stands for several. The
types (`Recording`, `RecordedEvent`) are exported. A reader skips an event `type` it does not know; a
change that breaks readers raises `version`. Places, key codes, holds, selectors and the viewport are kept
so that a later version can replay a recording; this one does not replay. Typed text cannot come back: it
was never recorded.

## Rules

- `stop()` puts back `console`, `fetch`, `XMLHttpRequest` and `history` exactly as they were, and removes
  every listener. When other code wrapped one of them after the recorder, that wrapper is left in place,
  and the recorder's own below it only passes calls on.
- A failure inside the recorder goes to `onFailure`, never to the app.
- While it records, the browser's console shows the recorder's file as the source of a log line.
- A picture of a WebGL canvas is empty unless the canvas is drawn with `preserveDrawingBuffer`, or the
  picture is taken in the frame that drew it.

## Runtimes and old TV engines

Every part is feature-detected. The built files run on Chromium 68 (`pnpm legacy` checks them), and need
no polyfill. The sample app with its overlay and a receiver was run on a real Chromium 68, on a computer.
Without pointer events the recorder listens to mouse and touch events, without the long task API there
are no `slow` events, and outside a page (Node, a worker) it records the console, `fetch` and marks. It
has not been run on a real TV yet.

`pnpm debug:check` in this repository plays a bug in headless Chrome, sends it to a receiver and reads the
report.

## Limits

- No replay.
- A page that reloads or crashes loses its recording: it is kept in memory only.
- Not recorded: WebSocket, EventSource, `sendBeacon`, requests of workers, events inside an iframe, and
  inside a closed shadow root what was hit.
- Stacks are the browser's: with minified code, use the build's source maps to read them.

## License

Dual licensed: [AGPL-3.0-only](LICENSE) for everyone, or a commercial license for those who cannot
meet the AGPL-3.0's terms (for example in a closed-source app or service). See
[COMMERCIAL-LICENSE.md](https://github.com/vie-stack/stack/blob/main/COMMERCIAL-LICENSE.md).
