# @vie-stack/native

**Docs: https://vie-stack.github.io/cli/mobile#plugins** (English) and
https://vie-stack.github.io/vi/cli/mobile#plugins (Vietnamese).

Native features for the desktop and phone apps that [`tvs`](../cli/README.md) builds with Tauri 2:

- **Save to the photo library** (`@vie-stack/native/photos`): an image or a video into Android's
  media store, the iOS Photos library, or the user's Pictures or Movies folder on a desktop.
- **The share sheet** (`@vie-stack/native/share`): text, an address and files through Android's
  chooser or iOS's activity sheet.
- **Pick files and media** (`@vie-stack/native/pick`): the system's document picker and photo
  picker on phones (no permission needed), an open dialog on desktops.
- **Open a web address** (`@vie-stack/native/open`): an http or https address in the system's
  browser, outside the app (a webview's `window.open` opens nothing there, or a second webview).
- **Local notifications** (`@vie-stack/native/notifications`): scheduled by the system on phones
  (they come with the app closed), shown at once on desktops, with the permission, the list and
  cancelling, and the notification the user opened.

Each feature is **opt in twice**: a subpath the page imports, and a Rust plugin (with its Kotlin
and Swift code) that `tvs` builds into the app only when `tvs.config.ts` lists it in `plugins`. An
app that uses none has no code of it, in the page or in the app. The root entry holds only
`isNativeApp` and the errors.

| Import                            | Size (min+gzip, with the root) |
| --------------------------------- | ------------------------------ |
| `@vie-stack/native`               | about 0.3 KB                   |
| `@vie-stack/native/photos`        | about 1.4 KB                   |
| `@vie-stack/native/share`         | about 1.3 KB                   |
| `@vie-stack/native/pick`          | about 0.9 KB                   |
| `@vie-stack/native/open`          | about 0.8 KB                   |
| `@vie-stack/native/notifications` | about 1.2 KB                   |

`pnpm size` in this repository measures these numbers (`plain-native`, `native-photos`,
`native-share`, `native-pick`, `native-open`, `native-notifications`).

## Install

```bash
pnpm add @vie-stack/native
```

```ts
// tvs.config.ts
export default defineConfig({
  // ...
  plugins: ["photos", "share", "pick", "open"],
});
```

`tvs build` and `tvs run` (desktop, `android`, `ios`) then add the plugins to the Tauri project:
their lines in `src-tauri/Cargo.toml`, `src-tauri/src/plugins.rs` and their permissions in
`src-tauri/capabilities/tvs.json`. The crates come from this package's `tauri/` folder in the app's
`node_modules`. On iOS, `photos` adds the text of the permission prompt to `Info.plist`
(`ios.photoLibraryUsage`).

## Usage

```ts
import { isNativeApp, isNativeError } from "@vie-stack/native";
import { saveToPhotos } from "@vie-stack/native/photos";
import { share } from "@vie-stack/native/share";
import { pickMedia, pickedUrl } from "@vie-stack/native/pick";
import { openUrl } from "@vie-stack/native/open";

if (isNativeApp()) {
  // A canvas picture into the library (Android: Pictures/Shots).
  canvas.toBlob((blob) => blob && saveToPhotos(blob, { album: "Shots" }));

  // A video from the app's server (same origin, or CORS).
  await saveToPhotos("https://cdn.example.com/clip.mp4", { kind: "video" });

  // The share sheet with a file.
  await share({ title: "Report", text: "This week", files: [{ data: pdfBlob, name: "report.pdf" }] });

  // A photo the user picks, shown in an <img>.
  const [photo] = await pickMedia({ kind: "image" });
  if (photo) img.src = await pickedUrl(photo);

  // A page in the system's browser.
  await openUrl("https://example.com/help");
}
```

Outside an app `tvs` built (a browser, a TV), `isNativeApp()` is `false` and every call rejects
with `NOT_NATIVE`: check it first, or offer something else there.

### `@vie-stack/native/photos`

`saveToPhotos(source, options?)` saves an image or a video and resolves with where it went
(`{ uri }` on Android and iOS, `{ path }` on a desktop).

| `source`                                   | What it is                                              |
| ------------------------------------------ | ------------------------------------------------------- |
| `Blob`, `File`, `ArrayBuffer`, typed array | The data.                                               |
| `{ path }`                                 | A file of the app, such as a picked one.                |
| a URL string                               | An address the page may `fetch` (same origin, or CORS). |

| Option  | Default                               | What it is                                                                                      |
| ------- | ------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `kind`  | from the type or the file name        | `"image"` or `"video"`.                                                                         |
| `name`  | the `File`'s name, else `image.<ext>` | The file name the library shows.                                                                |
| `album` |                                       | Android: a folder under Pictures or Movies. Desktop: a folder in Pictures or Movies. iOS: none. |

Android 10 and later need no permission; Android 9 and older ask for storage. iOS asks once for
adding to the library (`DENIED` when refused).

### `@vie-stack/native/share`

`share({ title?, text?, url?, files? })` opens the share sheet and resolves when it closes (iOS
says whether the user shared: `{ completed, activity }`). A file is `{ data, name?, type? }` (written
to the app's cache first) or `{ path, type? }`. Desktops have no share sheet: it rejects with
`UNSUPPORTED` there.

### `@vie-stack/native/open`

`openUrl(url)` gives an http or https address to the system's browser and resolves once the system
took it: the default browser on macOS (`open`), Windows (`url.dll`'s handler, no shell) and Linux
(`xdg-open`), an `ACTION_VIEW` intent on Android (the browser, or the app the user chose for the
address), `UIApplication.open` on iOS. Any other address (`file:`, `javascript:`, another app's
scheme, one with a blank) rejects with `BAD_INPUT`, checked in the page (`isWebAddress`) and again in
the plugin. `UNSUPPORTED` on an Android device with no app that opens web addresses.

### `@vie-stack/native/pick`

| Function                           | What it does                                                                                                                                                                   |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `pickFiles({ multiple?, types? })` | The document picker (any file). `types`: MIME types (`"application/pdf"`, `"image/*"`) or extensions (`".csv"`).                                                               |
| `pickMedia({ kind?, multiple? })`  | The photo picker: `kind` `"image"`, `"video"` or `"any"`. Android 13 and later (and older ones with the Play system update) show the photo picker; others the document picker. |
| `readPicked(file)`                 | The bytes of a picked file, as a `Uint8Array`.                                                                                                                                 |
| `pickedUrl(file)`                  | A `blob:` URL of it for an `<img>` or a `<video>` (revoke it when done).                                                                                                       |
| `clearPicked()`                    | Deletes the copies.                                                                                                                                                            |

Each pick resolves with `{ path, name, type, size }` for each file, a copy in the app's cache
(`tvs-pick/`), or `[]` when the user cancels. `readPicked` reads only those copies. A picked file's
`{ path }` goes to `saveToPhotos` and `share` as it is.

### `@vie-stack/native/notifications`

| Function                          | What it does                                                                                                                                                  |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `notificationPermission()`        | `"granted"`, `"denied"` or `"prompt"` (not asked yet), without asking.                                                                                        |
| `requestNotificationPermission()` | Asks the user when they were not asked yet (Android 13 and later, iOS, macOS) and gives the answer. Once refused, only the system's settings turn it back on. |
| `canScheduleNotifications()`      | `true` on phones, where the system shows a scheduled notification with the app closed; `false` on desktops.                                                   |
| `showNotification(n)`             | Shows `{ id, title, body?, data? }` now.                                                                                                                      |
| `scheduleNotification(n)`         | Has the system show it at `at` (a `Date` or ms since 1970), the app closed too. Phones only: `UNSUPPORTED` on a desktop.                                      |
| `cancelNotifications(ids)`        | Cancels the scheduled ones and removes the shown ones of these ids.                                                                                           |
| `scheduledNotifications()`        | The scheduled ones still to come, with their `at` (none on a desktop).                                                                                        |
| `onNotificationOpened(listener)`  | Calls `listener({ id, data })` for the notification the user opens: the one that launched the app, and each one opened while it runs. Returns the stop.       |
| `takeOpenedNotification()`        | The one opened since the last call, once, or `null` (what `onNotificationOpened` reads).                                                                      |

`id` is a 32-bit integer of the app's choosing (the same id replaces a notification); `data` is the
app's own text (a route, an id), given back when it is opened. Showing or scheduling rejects with
`DENIED` without the permission: ask with `requestNotificationPermission()` first, from a tap or a
key. A tap on a phone's notification opens the app; a click on a desktop's brings its window to the
front; either way the page gets `{ id, data }`.

A phone keeps the scheduled notifications: Android in the plugin's store, set again after a restart
or an update (one missed while the phone was off shows when it starts, within a day), iOS in its
own list. Android shows one at the exact time where the user allows exact alarms (Android 13 and
older, or Settings > Alarms and reminders), else within 10 minutes after it. Its small icon is a
bell, white on clear: an app gives its own as a drawable named `tvs_notification_icon`. Its channel
is named after the app.

Desktops schedule nothing (no desktop system shows an app's notification later without a process
of its own): the app keeps its times and shows each with `showNotification` when it comes while the
app runs, or at its next start. macOS needs the app as `tvs build desktop` makes it (a `.app`); a
bare binary of `tvs run desktop` gets `"denied"`. Windows posts as the installed app (its start menu
shortcut's AppUserModelID); a development build posts as PowerShell.

```ts
import {
  onNotificationOpened,
  requestNotificationPermission,
  scheduleNotification,
} from "@vie-stack/native/notifications";

onNotificationOpened(({ data }) => data && router.push(data));
if ((await requestNotificationPermission()) === "granted")
  await scheduleNotification({
    id: 603,
    title: "Out today",
    body: "In cinemas now",
    data: "/movie/603",
    at: new Date(2027, 0, 9, 9),
  });
```

## Errors

`NativeError` with a `code` (`isNativeError(error, code?)`):

| Code           | When                                                                                        |
| -------------- | ------------------------------------------------------------------------------------------- |
| `NOT_NATIVE`   | The page does not run in an app `tvs` built.                                                |
| `NOT_INCLUDED` | The app was built without the plugin: add it to `plugins` in tvs.config.ts and build again. |
| `UNSUPPORTED`  | This platform has no such feature (the share sheet, a scheduled notification on a desktop). |
| `DENIED`       | The user or the system refused a permission (the photo library, notifications).             |
| `BAD_INPUT`    | A wrong argument: no data, a file that is not the app's.                                    |
| `FAILED`       | The system call failed; the message says what it reported.                                  |
| `CANCELLED`    | Reserved: pickers resolve with `[]` when the user cancels.                                  |

## Platforms

| Feature         | Android                               | iOS                                   | macOS, Windows, Linux                                                     |
| --------------- | ------------------------------------- | ------------------------------------- | ------------------------------------------------------------------------- |
| `photos`        | media store (Pictures, Movies)        | Photos library (add only)             | the user's Pictures or Movies folder                                      |
| `share`         | the chooser (files by a FileProvider) | the activity sheet                    | no (`UNSUPPORTED`)                                                        |
| `pick`          | document picker, photo picker         | Files, Photos pickers                 | the open dialog (Linux: the portal)                                       |
| `open`          | `ACTION_VIEW` (the browser)           | `UIApplication.open`                  | the default browser                                                       |
| `notifications` | alarm manager, notification channel   | UserNotifications (scheduled by date) | shown at once: UserNotifications, toasts, the notification server (D-Bus) |

## Tested on

- Unit tests (Vitest) of the JavaScript side on a stand-in of Tauri's IPC: what each call sends
  (bytes and headers, JSON), the errors, the picked files read back.
- An Android 12 emulator (Apple Silicon) in the renderer bench's phone app: an image saved to
  Pictures/Renderer Bench, the share sheet with a file and a text, the document picker, the copy
  read back and cleared.
- The desktop crates are type-checked on macOS (`cargo check`). CI compiles the Android and iOS
  sides in the bench's phone builds.
- Not tested by hand: the iOS plugins, the Android photo picker of Android 13 and later, a
  physical phone, Windows and Linux.

## Limits

- On Android the webview sends data to the app as JSON (a list of numbers), so a large video
  passed as a `Blob` is slow: save a file the app has (`{ path }`) for those.
- No reading of the photo library, only adding to it; no camera; no file saving outside the
  library.
- The share sheet's result on Android is only that it closed.

## License

Dual licensed: [AGPL-3.0-only](LICENSE) for everyone, or a commercial license for those who cannot
meet the AGPL-3.0's terms (for example in a closed-source app or service). See
[COMMERCIAL-LICENSE.md](https://github.com/vie-stack/stack/blob/main/COMMERCIAL-LICENSE.md).
