// A web address in the system's browser: import { openUrl } from "@vie-stack/native/open". The app
// needs "open" in plugins of tvs.config.ts.
import { NativeError } from "./errors";
import { invokePlugin } from "./invoke";

/** Whether `url` is an http or https address with a host and no blank: the only kind {@link openUrl} opens. */
export function isWebAddress(url: string): boolean {
  return /^https?:\/\/[^\s/][^\s]*$/i.test(url) && url.length <= 8192;
}

/**
 * Opens an http or https address in the system's browser, outside the app: the default browser on
 * macOS, Windows and Linux, the browser (or the app the user chose for the address) on Android and
 * iOS. Resolves once the system took it. Any other address (a file, a script, another app's scheme)
 * rejects with `BAD_INPUT`, here and again in the plugin.
 */
export async function openUrl(url: string): Promise<void> {
  if (!isWebAddress(url)) throw new NativeError("BAD_INPUT", "openUrl takes an http or https address.");
  await invokePlugin<unknown>("open", "open_url", { url });
}
