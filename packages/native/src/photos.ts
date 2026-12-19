// Save an image or a video to the photo library: import { saveToPhotos } from "@vie-stack/native/photos".
// The app needs "photos" in plugins of tvs.config.ts.
import { NativeError } from "./errors";
import { fileName, invokePlugin, toBytes } from "./invoke";

/** What {@link saveToPhotos} saves: data, a file of the app (a picked one: `{ path }`), or an address to download. */
export type PhotoSource = Blob | ArrayBuffer | ArrayBufferView | { path: string } | string;

/** Options of {@link saveToPhotos}. */
export interface SaveToPhotosOptions {
  /** `"image"` or `"video"`. Default: from the data's type or the file name's extension. */
  kind?: "image" | "video";
  /** The file name the library shows. Default: the File's name, else `image.<ext>` or `video.<ext>`. */
  name?: string;
  /**
   * An album to put it in (Android: a folder under Pictures or Movies; desktop: a folder under the
   * user's Pictures or Movies). iOS saves to the library without an album.
   */
  album?: string;
}

/** Where {@link saveToPhotos} put the file. */
export interface SavedPhoto {
  /** Android: the `content://` address in the media store; iOS: the asset's local identifier. */
  uri?: string;
  /** Desktop: the file's path. */
  path?: string;
}

const VIDEO = /\.(mp4|m4v|mov|webm|mkv|3gp|avi)$/i;

function kindOf(type: string | undefined, name: string | undefined): "image" | "video" {
  if (type && /^video\//i.test(type)) return "video";
  if (!type && name && VIDEO.test(name)) return "video";
  return "image";
}

/**
 * Saves an image or a video to the photo library of the phone (Android's media store, the iOS
 * Photos library), or to the user's Pictures or Movies folder on a desktop. The first save on iOS
 * asks for permission to add to the library (with the text of `ios.photoLibraryUsage`).
 *
 * `source` is the data (a `Blob` or `File`, an `ArrayBuffer`, a typed array), a file the app has
 * (`{ path }`, such as a picked file), or an address the page may `fetch` (same origin, or CORS).
 * Rejects with a `NativeError`: `DENIED` without permission, `NOT_INCLUDED` when the app was built
 * without the plugin, `NOT_NATIVE` outside a tvs app.
 */
export async function saveToPhotos(source: PhotoSource, options: SaveToPhotosOptions = {}): Promise<SavedPhoto> {
  if (source && typeof source === "object" && "path" in source && typeof source.path === "string") {
    const kind = options.kind ?? kindOf(undefined, source.path);
    return invokePlugin<SavedPhoto>("photos", "save", {
      path: source.path,
      kind,
      name: options.name ?? null,
      album: options.album ?? null,
    });
  }
  let data = source as Blob | ArrayBuffer | ArrayBufferView;
  if (typeof source === "string") {
    const response = await fetch(source);
    if (!response.ok) throw new NativeError("BAD_INPUT", `Downloading ${source} failed (HTTP ${response.status}).`);
    data = await response.blob();
  }
  if (!data) throw new NativeError("BAD_INPUT", "saveToPhotos needs data, { path } or an address.");
  const type = typeof Blob !== "undefined" && data instanceof Blob ? data.type : undefined;
  const given = options.name ?? (typeof File !== "undefined" && data instanceof File ? data.name : undefined);
  const kind = options.kind ?? kindOf(type, given);
  const name = given || fileName(kind, type || (kind === "video" ? "video/mp4" : "image/jpeg"));
  const headers: Record<string, string> = { "x-tvs-name": encodeURIComponent(name), "x-tvs-kind": kind };
  if (options.album) headers["x-tvs-album"] = encodeURIComponent(options.album);
  return invokePlugin<SavedPhoto>("photos", "save", await toBytes(data), headers);
}
