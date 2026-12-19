// The system share sheet: import { share } from "@vie-stack/native/share". The app needs "share" in
// plugins of tvs.config.ts.
import { NativeError } from "./errors";
import { fileName, invokePlugin, toBytes } from "./invoke";

/** A file to share: data with a name, or a file the app has (`{ path }`, such as a picked file). */
export type ShareFile =
  { path: string; type?: string } | { data: Blob | ArrayBuffer | ArrayBufferView; name?: string; type?: string };

/** What {@link share} shares. At least one of `text`, `url` and `files`. */
export interface ShareOptions {
  /** The sheet's title (Android) or the subject of a mail. */
  title?: string;
  /** Text to share. */
  text?: string;
  /** An address to share. */
  url?: string;
  /** Files to share: images, videos, documents. */
  files?: ShareFile[];
}

/** How the sheet closed. */
export interface ShareResult {
  /** iOS: whether the user shared (Android does not tell). */
  completed?: boolean;
  /** iOS: the activity the user chose, such as `com.apple.UIKit.activity.Message`. */
  activity?: string;
}

/**
 * Opens the system share sheet (Android's chooser, iOS's activity sheet) with text, an address
 * and files. Resolves when the sheet closes. Phones only: on a desktop it rejects with
 * `UNSUPPORTED`. Data files are written to the app's cache first, then shared from there.
 */
export async function share(options: ShareOptions): Promise<ShareResult> {
  const files: { path: string; type: string | null }[] = [];
  for (const [i, f] of (options.files ?? []).entries()) {
    if ("path" in f) {
      files.push({ path: f.path, type: f.type ?? null });
      continue;
    }
    const type = f.type ?? (typeof Blob !== "undefined" && f.data instanceof Blob ? f.data.type : "") ?? "";
    const name =
      f.name ?? (typeof File !== "undefined" && f.data instanceof File ? f.data.name : fileName(`file-${i + 1}`, type));
    const staged = await invokePlugin<{ path: string }>("share", "stage", await toBytes(f.data), {
      "x-tvs-name": encodeURIComponent(name),
    });
    files.push({ path: staged.path, type: type || null });
  }
  if (!options.text && !options.url && !files.length)
    throw new NativeError("BAD_INPUT", "share needs text, url or files.");
  return invokePlugin<ShareResult>("share", "share", {
    title: options.title ?? null,
    text: options.text ?? null,
    url: options.url ?? null,
    files,
  });
}
