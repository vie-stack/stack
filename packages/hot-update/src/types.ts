import type { RemoteShared } from "@js-stack/micro";

/** The `format` of a signed channel manifest this version of the package reads. */
export const MANIFEST_FORMAT = "js-stack-hot-update/1";

/**
 * A place in a JavaScript or CSS file that points at another file, found by the CLI when it
 * builds the release (it parses every file), so the client can load the file from verified bytes
 * without parsing it. Offsets count UTF-16 code units of the decoded text (JavaScript string
 * indexes), end excluded. The kinds:
 *
 * - `["s", start, end, target]`: a static `import`/`export ... from "<specifier>"`; the span is the
 *   string literal. Replaced by the `blob:` URL of `target`.
 * - `["d", start, end, target]`: a dynamic `import("<specifier>")` with a constant specifier; the
 *   span is the argument. Replaced by a lookup of `target`'s `blob:` URL when it runs.
 * - `["u", start, end, "", argStart, argEnd]`: `new URL(<arg>, import.meta.url)`; the span is the
 *   whole expression. Resolved when it runs: a file of the release gives its `blob:` URL.
 * - `["m", start, end]`: any other `import.meta`; replaced by an object with the file's virtual
 *   `url` and a `resolve` that works like the `u` kind.
 * - `["c", start, end, target]`: a CSS `url(...)`; replaced by `url("<blob: URL of target>")`.
 */
export type Link =
  | [kind: "s" | "d" | "c", start: number, end: number, target: string]
  | [kind: "u", start: number, end: number, target: "", argStart: number, argEnd: number]
  | [kind: "m", start: number, end: number];

/** One file of a release. */
export interface ReleaseFile {
  /** Its path in the built mini app, relative, with `/` (`remoteEntry.js`, `assets/entry-x1y2.js`). */
  path: string;
  /** SHA-256 of its bytes, lowercase hex. Also its name on the CDN: `files/<sha256><ext>`. */
  sha256: string;
  /** Its size in bytes. */
  size: number;
  /** Its MIME type (`text/javascript`, `text/css`, `image/png`, ...). */
  type: string;
  /** Where it points at other files of the release (JavaScript and CSS only). */
  links?: Link[];
}

/** A built version of one mini app, as the CLI records it (`versions/<version>.json`). */
export interface Release {
  /** The mini app's federation name. */
  app: string;
  /** Its version, an opaque string (`2.1.0`, `2024-06-01.3`). */
  version: string;
  /** When the CLI built it (ISO 8601). */
  builtAt: string;
  /** The mini app's `mf-manifest.json` path in the release. */
  entry: string;
  /** Its `remoteEntry.js` path in the release (an ES module). */
  remoteEntry: string;
  /** The lowest shell (store package) version that can run it, compared as semver. */
  minShell?: string;
  /** The shared dependencies it was built against (from its `mf-manifest.json`), for the compat check. */
  shared: RemoteShared[];
  /** Every file the release loads. */
  files: ReleaseFile[];
}

/**
 * What a channel serves (`<channel>.json`, signed): the release plus how it is rolled out. The
 * signature covers all of it, so a channel's rollout and kill switch cannot be changed without
 * the private key either.
 */
export interface ChannelRelease extends Release {
  /** The channel this manifest is for (`production`, `beta`, ...). The client refuses another one. */
  channel: string;
  /**
   * A number that grows with every manifest published on the channel (the CLI uses the time in
   * milliseconds). The client refuses one lower than the last it accepted, so an old signed
   * manifest cannot be served again to downgrade it.
   */
  seq: number;
  /** Percent of devices (0 to 100, two decimals) that take this release. */
  rollout: number;
  /**
   * The kill switch: when `true`, devices stop updating, drop what they downloaded and start the
   * built-in version from the next launch, until a manifest without it is published.
   */
  killSwitch: boolean;
}

/** A signed channel manifest, as served on the CDN and in the store package. */
export interface SignedManifest {
  /** {@link MANIFEST_FORMAT}. */
  format: string;
  /** Which key signed it (a key of the client's `publicKeys`). */
  keyId: string;
  /** ECDSA P-256 with SHA-256 over the UTF-8 bytes of `payload`: `r` and `s`, 32 bytes each, base64url. */
  signature: string;
  /** The {@link ChannelRelease} as a JSON string: the exact bytes that were signed. */
  payload: string;
}

/** An ECDSA P-256 public key as a JWK (`{ kty: "EC", crv: "P-256", x, y }`). */
export interface PublicKeyJwk {
  kty: "EC";
  crv: "P-256";
  x: string;
  y: string;
  [key: string]: unknown;
}

/** The `format` of a signed channel manifest of a whole app's web bundle (`@js-stack/hot-update/tauri`). */
export const APP_MANIFEST_FORMAT = "js-stack-hot-update/app/1";

/**
 * A built version of a whole app's web bundle (the desktop and phone apps `tvs` builds), as the CLI
 * records it (`versions/<version>.json`). The app's own files, served at its own origin once
 * verified: no links are recorded, nothing is rewritten.
 */
export interface AppRelease {
  /** Always `"app"`: a whole web bundle, not a mini app. */
  kind: "app";
  /** The app's identifier (Tauri's `identifier`, `tvs.config.ts`'s `id`). */
  app: string;
  /** The bundle's version, compared as semver with the one built into the app (a git tag's `1.4.2`). */
  version: string;
  /** When the CLI built it (ISO 8601). */
  builtAt: string;
  /** The page the app opens, a path of `files` (`index.html`). */
  entry: string;
  /** The lowest native app (store package) version that can run it, compared as semver. */
  minShell?: string;
  /** Every file of the bundle. */
  files: ReleaseFile[];
}

/** What an app channel serves (`<channel>.json`, signed): the bundle plus how it is rolled out. */
export interface AppChannelRelease extends AppRelease {
  /** The channel this manifest is for. The client refuses another one. */
  channel: string;
  /** Grows with every manifest published on the channel; the client refuses a lower one. */
  seq: number;
  /** Percent of devices (0 to 100, two decimals) that take this bundle. */
  rollout: number;
  /** The kill switch: devices go back to the bundle built into the app until it is off. */
  killSwitch: boolean;
}
