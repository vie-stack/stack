/**
 * What went wrong, as a stable string an app can branch on:
 *
 * - `source`: the source names no provider passed to `createPlayer`, or no provider reads its URL.
 *   Thrown by `createPlayer`.
 * - `load`: the provider's script or player failed to load (offline, blocked).
 * - `not-found`: the video does not exist, was removed or is private.
 * - `not-embeddable`: the owner does not allow the video in embeds, or the provider refuses this
 *   page (YouTube needs an HTTP(S) page that sends a referrer).
 * - `timeout`: the provider's player was not ready within `readyTimeout` (a page that never loads,
 *   which the embed itself does not report).
 * - `autoplay`: the browser blocked autoplay; start muted or call `play` after a key press.
 * - `playback`: the video failed while playing.
 * - `drm`: the stream is encrypted and no license could be got (Shaka: no key system, a license
 *   server error). Check the `drm` config.
 * - `ad`: an ad failed (IMA: the SDK did not load, the ad tag failed, an ad did not play). Only in
 *   `ad` events: content plays on.
 * - `unknown`: any other error the provider reported; `detail` holds its code.
 */
export type PlayerErrorCode =
  "source" | "load" | "not-found" | "not-embeddable" | "timeout" | "autoplay" | "playback" | "drm" | "ad" | "unknown";

/** An error of @js-stack/player. `error` events carry one; `createPlayer` throws one for a bad source. */
export class PlayerError extends Error {
  // `declare`: set in the constructor, so the build emits no class field helpers.
  /** What failed. */
  declare readonly code: PlayerErrorCode;
  /** The provider's name (`"youtube"`), when one was chosen. */
  declare readonly provider: string | undefined;
  /** The provider's own error code or the underlying error, when there is one. */
  declare readonly detail: unknown;

  constructor(code: PlayerErrorCode, message: string, provider?: string, detail?: unknown) {
    super(message);
    this.name = "PlayerError";
    const self = this as { -readonly [K in keyof PlayerError]: PlayerError[K] };
    self.code = code;
    self.provider = provider;
    self.detail = detail;
  }
}

/** Whether `error` is a {@link PlayerError}, optionally with one code. */
export function isPlayerError(error: unknown, code?: PlayerErrorCode): error is PlayerError {
  return error instanceof PlayerError && (!code || error.code === code);
}
