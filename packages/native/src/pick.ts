// Pick files, photos and videos: import { pickFiles, pickMedia, readPicked } from
// "@vie-stack/native/pick". The app needs "pick" in plugins of tvs.config.ts.
import { invokePlugin } from "./invoke";

/** A file the user picked: a copy in the app's cache, which {@link readPicked} reads. */
export interface PickedFile {
  /** The copy's path; pass it as `{ path }` to `saveToPhotos` or `share`. */
  path: string;
  /** The file name the user saw. */
  name: string;
  /** Its MIME type, when the system knows it. */
  type: string;
  /** Its size in bytes. */
  size: number;
}

/** Options of {@link pickFiles}. */
export interface PickFilesOptions {
  /** Let the user pick more than one. Default `false`. */
  multiple?: boolean;
  /** The kinds of files: MIME types (`"application/pdf"`, `"image/*"`) or extensions (`".csv"`). Default: any. */
  types?: string[];
}

/** Options of {@link pickMedia}. */
export interface PickMediaOptions {
  /** `"image"`, `"video"` or `"any"` (both). Default `"any"`. */
  kind?: "image" | "video" | "any";
  /** Let the user pick more than one. Default `false`. */
  multiple?: boolean;
}

/**
 * Opens the system's file picker (Android's documents, iOS's Files, a desktop's open dialog) and
 * resolves with the files picked, copied into the app's cache; an empty list when the user cancels.
 */
export function pickFiles(options: PickFilesOptions = {}): Promise<PickedFile[]> {
  return invokePlugin<PickedFile[]>("pick", "pick_files", {
    multiple: !!options.multiple,
    types: options.types ?? [],
  });
}

/**
 * Opens the system's photo and video picker (Android's photo picker, iOS's Photos picker, which
 * need no permission; a desktop's open dialog for images or videos) and resolves with the files
 * picked, copied into the app's cache; an empty list when the user cancels.
 */
export function pickMedia(options: PickMediaOptions = {}): Promise<PickedFile[]> {
  return invokePlugin<PickedFile[]>("pick", "pick_media", {
    kind: options.kind ?? "any",
    multiple: !!options.multiple,
  });
}

/** The bytes of a picked file (only files the picker returned can be read). */
export async function readPicked(file: PickedFile | string): Promise<Uint8Array> {
  const path = typeof file === "string" ? file : file.path;
  const data = await invokePlugin<ArrayBuffer | number[]>("pick", "read", { path });
  return data instanceof ArrayBuffer ? new Uint8Array(data) : new Uint8Array(data);
}

/** A `blob:` URL of a picked file, to show it in an `<img>` or a `<video>`; revoke it when done. */
export async function pickedUrl(file: PickedFile): Promise<string> {
  const bytes = await readPicked(file);
  return URL.createObjectURL(new Blob([bytes as BlobPart], { type: file.type || "application/octet-stream" }));
}

/** Deletes the copies of the picked files from the app's cache. */
export function clearPicked(): Promise<void> {
  return invokePlugin<void>("pick", "clear");
}
