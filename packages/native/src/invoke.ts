// The one way the subpaths reach their plugins: Tauri's IPC of the app's webview, with no
// dependency (the app's page has it whenever it runs in a tvs desktop or phone app).
import { NativeError, toNativeError } from "./errors";

interface TauriInternals {
  invoke(command: string, args?: unknown, options?: { headers?: Record<string, string> }): Promise<unknown>;
}

function internals(): TauriInternals | undefined {
  return typeof window !== "undefined"
    ? (window as unknown as { __TAURI_INTERNALS__?: TauriInternals }).__TAURI_INTERNALS__
    : undefined;
}

/** Whether the page runs in a desktop or phone app built by `tvs` (Tauri 2), where the plugins work. */
export function isNativeApp(): boolean {
  return !!internals();
}

/**
 * Calls `command` of the plugin `tvs-<feature>`: `args` as JSON, or bytes sent as they are (with
 * `headers`). Rejects with a {@link NativeError}.
 */
export async function invokePlugin<T>(
  feature: string,
  command: string,
  args?: unknown,
  headers?: Record<string, string>,
): Promise<T> {
  const tauri = internals();
  if (!tauri) {
    throw new NativeError(
      "NOT_NATIVE",
      `The ${feature} plugin works only in the desktop and phone apps tvs builds: check isNativeApp() first.`,
    );
  }
  try {
    return (await tauri.invoke(`plugin:tvs-${feature}|${command}`, args, headers ? { headers } : undefined)) as T;
  } catch (error) {
    throw toNativeError(error, feature);
  }
}

/** The bytes of a Blob, an ArrayBuffer or a typed array. */
export async function toBytes(data: Blob | ArrayBuffer | ArrayBufferView): Promise<Uint8Array> {
  if (data instanceof Uint8Array) return data;
  if (ArrayBuffer.isView(data)) return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  // Response.arrayBuffer() reads a Blob on engines without Blob.arrayBuffer().
  return new Uint8Array(await new Response(data as Blob).arrayBuffer());
}

const EXT: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/gif": "gif",
  "image/webp": "webp",
  "image/heic": "heic",
  "video/mp4": "mp4",
  "video/quicktime": "mov",
  "video/webm": "webm",
  "application/pdf": "pdf",
  "text/plain": "txt",
};

/** A file name for data of `type` when the caller gives none: `<base>.<extension of the type>`. */
export function fileName(base: string, type: string | undefined): string {
  const ext = (type && EXT[type.toLowerCase()]) || (type && /\/([a-z0-9]+)$/i.exec(type)?.[1]) || "bin";
  return `${base}.${ext}`;
}
