import type { RemoteShared } from "@js-stack/micro";
import type { ReleaseFile } from "./signed-types";

export * from "./signed-types";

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
  /** Its `remoteEntry.js` path in the release (an ES module, or a plain script: see `remoteType`). */
  remoteEntry: string;
  /** `"script"`: the remote entry is a plain script that sets the global `globalName`. Not set: an ES module. */
  remoteType?: "script";
  /** The global a plain script remote entry sets to its federation container (`init` and `get`). */
  globalName?: string;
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
