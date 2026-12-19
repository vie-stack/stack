import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { listFiles } from "./files";

/** A file or folder of a tar archive. */
export interface TarEntry {
  /** Its path in the archive (`usr/palm/...`); a folder ends with `/`. */
  path: string;
  /** Its contents (none for a folder). */
  data?: Buffer;
  /** Its mode. Default 0o644 for a file, 0o755 for a folder. */
  mode?: number;
}

const MTIME = 0; // fixed, so the same input makes the same package

function octal(value: number, width: number): string {
  return value.toString(8).padStart(width - 1, "0") + "\0";
}

/** A ustar archive (POSIX tar) of `entries`, uncompressed. */
export function tar(entries: TarEntry[]): Buffer {
  const blocks: Buffer[] = [];
  for (const entry of entries) {
    const dir = entry.path.endsWith("/");
    const data = dir ? Buffer.alloc(0) : (entry.data ?? Buffer.alloc(0));
    const header = Buffer.alloc(512);
    let name = entry.path;
    let prefix = "";
    if (Buffer.byteLength(name) > 100) {
      // ustar: the path is <prefix>/<name>, at most 155 and 100 bytes, split at a slash.
      let cut = name.indexOf("/");
      while (cut >= 0 && Buffer.byteLength(name.slice(cut + 1)) > 100) cut = name.indexOf("/", cut + 1);
      if (cut < 0 || cut === name.length - 1 || Buffer.byteLength(name.slice(0, cut)) > 155)
        throw new Error(`The path ${entry.path} is too long for a tar archive.`);
      prefix = name.slice(0, cut);
      name = name.slice(cut + 1);
    }
    header.write(name, 0, 100, "utf8");
    header.write(octal(entry.mode ?? (dir ? 0o755 : 0o644), 8), 100, "ascii");
    header.write(octal(0, 8), 108, "ascii");
    header.write(octal(0, 8), 116, "ascii");
    header.write(octal(data.length, 12), 124, "ascii");
    header.write(octal(MTIME, 12), 136, "ascii");
    header.write("        ", 148, "ascii");
    header.write(dir ? "5" : "0", 156, "ascii");
    header.write("ustar\0", 257, "ascii");
    header.write("00", 263, "ascii");
    header.write("root", 265, "ascii");
    header.write("root", 297, "ascii");
    header.write(prefix, 345, 155, "utf8");
    let sum = 0;
    for (const byte of header) sum += byte;
    header.write(sum.toString(8).padStart(6, "0") + "\0 ", 148, "ascii");
    blocks.push(header, data, Buffer.alloc((512 - (data.length % 512)) % 512));
  }
  blocks.push(Buffer.alloc(1024));
  return Buffer.concat(blocks);
}

/** An `ar` archive (the outer format of `.ipk` and `.deb`) of `members`. */
export function ar(members: { name: string; data: Buffer }[]): Buffer {
  const parts: Buffer[] = [Buffer.from("!<arch>\n", "ascii")];
  for (const { name, data } of members) {
    const header =
      name.padEnd(16) +
      String(MTIME).padEnd(12) +
      "0".padEnd(6) +
      "0".padEnd(6) +
      "100644".padEnd(8) +
      String(data.length).padEnd(10) +
      "`\n";
    parts.push(Buffer.from(header, "ascii"), data);
    if (data.length % 2) parts.push(Buffer.from("\n", "ascii"));
  }
  return Buffer.concat(parts);
}

/** What goes in the `.ipk` besides the app's files. */
export interface IpkInfo {
  /** The webOS app id. */
  id: string;
  /** `major.minor.patch`. */
  version: string;
}

/** The webOS package file name: `<id>_<version>_all.ipk`. */
export function ipkName(info: IpkInfo): string {
  return `${info.id}_${info.version}_all.ipk`;
}

/**
 * A webOS `.ipk` of the app folder `appDir` (which holds appinfo.json), in the layout the webOS CLI
 * writes: `debian-binary`, `control.tar.gz` (the control file) and `data.tar.gz` (the app under
 * `usr/palm/applications/<id>/` and its packageinfo.json under `usr/palm/packages/<id>/`). The
 * app's title and vendor are in its appinfo.json.
 */
export function packIpk(appDir: string, info: IpkInfo): Buffer {
  const files = listFiles(appDir);
  const appRoot = `usr/palm/applications/${info.id}/`;
  const pkgRoot = `usr/palm/packages/${info.id}/`;
  const dirs = new Set<string>(["usr/", "usr/palm/", "usr/palm/applications/", appRoot]);
  for (const f of files) {
    const parts = f.split("/").slice(0, -1);
    for (let i = 1; i <= parts.length; i++) dirs.add(appRoot + parts.slice(0, i).join("/") + "/");
  }
  dirs.add("usr/palm/packages/").add(pkgRoot);
  const packageInfo = { id: info.id, version: info.version, app: info.id };
  let size = 0;
  const entries: TarEntry[] = [...dirs].sort().map((path) => ({ path }));
  for (const f of files) {
    const path = join(appDir, f);
    const data = readFileSync(path);
    size += data.length;
    entries.push({ path: appRoot + f, data, mode: statSync(path).mode & 0o111 ? 0o755 : 0o644 });
  }
  const pkgJson = Buffer.from(JSON.stringify(packageInfo, null, 2) + "\n");
  entries.push({ path: pkgRoot + "packageinfo.json", data: pkgJson });
  size += pkgJson.length;
  const control = [
    `Package: ${info.id}`,
    `Version: ${info.version}`,
    "Section: misc",
    "Priority: optional",
    "Architecture: all",
    `Installed-Size: ${size}`,
    "Maintainer: N/A <nobody@example.com>",
    "Description: This is a webOS application.",
    "webOS-Package-Format-Version: 2",
    "webOS-Packager-Version: tvs",
    "",
  ].join("\n");
  return ar([
    { name: "debian-binary", data: Buffer.from("2.0\n") },
    { name: "control.tar.gz", data: gzipSync(tar([{ path: "control", data: Buffer.from(control) }])) },
    { name: "data.tar.gz", data: gzipSync(tar(entries)) },
  ]);
}
