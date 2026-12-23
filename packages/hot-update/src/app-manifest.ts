// The signed manifest of an app's whole web bundle (`./tauri`), with no import of @js-stack/micro.
import { HotUpdateError } from "./errors";
import { checkChannel, openSigned, PATH, type VerifyOptions } from "./signed";
import { APP_MANIFEST_FORMAT, type AppChannelRelease } from "./signed-types";

/**
 * Parses a signed channel manifest of a whole app's web bundle (made by `hot-update build-app` or
 * `tvs release`), checks its signature with one of `publicKeys`, and returns the bundle in it.
 * Throws a {@link HotUpdateError} with `BAD_MANIFEST` or `BAD_SIGNATURE`, as
 * {@link verifyManifest} does.
 */
export async function verifyAppManifest(text: string, options: VerifyOptions): Promise<AppChannelRelease> {
  const what = `app "${options.app}"`;
  const release = checkAppRelease(await openSigned(text, options, APP_MANIFEST_FORMAT, what), options.app);
  checkChannel(release.channel, options, what);
  return release;
}

/** Checks the shape of a signed app bundle payload: fields, types, paths and hashes. */
function checkAppRelease(value: unknown, app: string): AppChannelRelease {
  const r = value as AppChannelRelease;
  const bad = (what: string) =>
    new HotUpdateError("BAD_MANIFEST", `The manifest of app "${app}" is not valid: ${what}.`, app);
  if (!r || typeof r !== "object") throw bad("the payload is not an object");
  if (r.kind !== "app") throw bad(`it is not an app bundle (kind ${JSON.stringify(r.kind)})`);
  if (r.app !== app) throw bad(`it is for app "${r.app}"`);
  for (const k of ["version", "channel", "entry"] as const)
    if (typeof r[k] !== "string" || !r[k]) throw bad(`"${k}" is missing`);
  if (!VERSION.test(r.version)) throw bad(`the version "${r.version}" is not letters, digits, . _ + -`);
  if (r.minShell !== undefined && typeof r.minShell !== "string") throw bad(`"minShell" is not a string`);
  if (typeof r.seq !== "number") throw bad(`"seq" is missing`);
  if (typeof r.rollout !== "number" || r.rollout < 0 || r.rollout > 100) throw bad(`"rollout" is not 0 to 100`);
  if (typeof r.killSwitch !== "boolean") throw bad(`"killSwitch" is missing`);
  if (!Array.isArray(r.files) || r.files.length === 0) throw bad(`"files" is empty`);
  let entry = false;
  for (const f of r.files) {
    if (!f || typeof f.path !== "string" || !PATH.test(f.path) || /(^|\/)\/|\/$|:/.test(f.path))
      throw bad(`a file has the path ${JSON.stringify(f && f.path)}`);
    if (typeof f.sha256 !== "string" || !/^[0-9a-f]{64}$/.test(f.sha256)) throw bad(`"${f.path}" has no SHA-256`);
    if (typeof f.size !== "number" || f.size < 0) throw bad(`"${f.path}" has no size`);
    if (f.path === r.entry) entry = true;
  }
  if (!entry) throw bad(`the entry "${r.entry}" is not one of its files`);
  return r;
}

const VERSION = /^(?!\.\.?$)[A-Za-z0-9._+-]{1,64}$/;
