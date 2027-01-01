import { HotUpdateError } from "./errors";
import { checkChannel, hashName, openSigned, PATH, type VerifyOptions } from "./signed";
import { MANIFEST_FORMAT, type ChannelRelease } from "./types";

export { verifyAppManifest } from "./app-manifest";
export type { VerifyOptions } from "./signed";

/** The file name a release file has on the CDN, under `files/`: its `name`, else its SHA-256 and the extension of its path. */
export function storedName(file: { path: string; sha256: string; name?: string }): string {
  return file.name || hashName(file);
}

/** A plain file name: it starts with no dot, has no `..`, and no character that means something in a URL or a path. */
const NAME = /^(?!.*\.\.)[\w-][\w.~$@+-]*$/;

/**
 * Parses a signed channel manifest (the text of `<channel>.json`), checks its signature with one
 * of `publicKeys`, and returns the release in it. Throws a {@link HotUpdateError}:
 * `BAD_MANIFEST` (not JSON, unknown format, missing fields, another app or channel),
 * `BAD_SIGNATURE` (unknown key or a signature that does not match).
 */
export async function verifyManifest(text: string, options: VerifyOptions): Promise<ChannelRelease> {
  const { app } = options;
  const payload = await openSigned(text, options, options.format || MANIFEST_FORMAT, `mini app "${app}"`);
  const release = checkRelease(payload, app);
  checkChannel(release.channel, options, `mini app "${app}"`);
  return release;
}

/** Checks the shape of a signed payload (after the signature): fields, types, paths, names and hashes. */
export function checkRelease(value: unknown, app: string): ChannelRelease {
  const r = value as ChannelRelease;
  const bad = (what: string) =>
    new HotUpdateError("BAD_MANIFEST", `The manifest of mini app "${app}" is not valid: ${what}.`, app);
  if (!r || typeof r !== "object") throw bad("the payload is not an object");
  if (r.app !== app) throw bad(`it is for mini app "${r.app}"`);
  for (const k of ["version", "channel", "entry", "remoteEntry"] as const)
    if (typeof r[k] !== "string" || !r[k]) throw bad(`"${k}" is missing`);
  if (typeof r.seq !== "number") throw bad(`"seq" is missing`);
  if (typeof r.rollout !== "number" || r.rollout < 0 || r.rollout > 100) throw bad(`"rollout" is not 0 to 100`);
  if (typeof r.killSwitch !== "boolean") throw bad(`"killSwitch" is missing`);
  if (!Array.isArray(r.shared)) throw bad(`"shared" is missing`);
  if (!Array.isArray(r.files) || r.files.length === 0) throw bad(`"files" is empty`);
  const paths: Record<string, true> = {};
  const names: Record<string, string> = {};
  for (const f of r.files) {
    if (!f || typeof f.path !== "string" || !PATH.test(f.path))
      throw bad(`a file has the path ${JSON.stringify(f && f.path)}`);
    if (typeof f.sha256 !== "string" || !/^[0-9a-f]{64}$/.test(f.sha256)) throw bad(`"${f.path}" has no SHA-256`);
    if (typeof f.size !== "number" || f.size < 0) throw bad(`"${f.path}" has no size`);
    if (f.name !== undefined && !NAME.test(f.name)) throw bad(`"${f.path}" has the name ${JSON.stringify(f.name)}`);
    // One name is one content, also on a disk that takes upper and lower case for the same.
    const name = "/" + storedName(f).toLowerCase();
    if ((names[name] = names[name] || f.sha256) !== f.sha256) throw bad(`two files have the name "${storedName(f)}"`);
    paths[f.path] = true;
  }
  if (!paths[r.entry]) throw bad(`the entry "${r.entry}" is not one of its files`);
  if (!paths[r.remoteEntry]) throw bad(`the remote entry "${r.remoteEntry}" is not one of its files`);
  for (const f of r.files)
    for (const link of f.links || [])
      if ((link[0] === "s" || link[0] === "d" || link[0] === "c") && !paths[link[3]])
        throw bad(`"${f.path}" points at "${link[3]}", which is not one of its files`);
  return r;
}
