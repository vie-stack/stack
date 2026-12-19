import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { crc32, deflateSync } from "node:zlib";
import { TvsError } from "./errors";
import type { PlatformContext } from "./platform";

/** Every file under `dir`, as paths relative to it with `/`, sorted. */
export function listFiles(dir: string): string[] {
  const out: string[] = [];
  const walk = (d: string) => {
    for (const name of readdirSync(d).sort()) {
      const path = join(d, name);
      if (statSync(path).isDirectory()) walk(path);
      else out.push(relative(dir, path).split(sep).join("/"));
    }
  };
  walk(dir);
  return out;
}

/** A square PNG of one color: the icon when the config names none. */
export function placeholderPng(size: number, rgb: [number, number, number] = [32, 96, 200]): Buffer {
  const row = Buffer.alloc(1 + size * 3);
  for (let x = 0; x < size; x++) row.set(rgb, 1 + x * 3);
  const raw = Buffer.concat(Array.from({ length: size }, () => row));
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body));
    return Buffer.concat([len, body, crc]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header[8] = 8; // bit depth
  header[9] = 2; // RGB
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

/**
 * Copies the built web app into a clean `<outDir>/<platform>/app` folder with the icon as
 * `icon.png`, and returns that folder. Throws `NOT_BUILT` when the web build is missing.
 */
export function stageApp(ctx: PlatformContext, platform: string, iconSize: number): string {
  const { app } = ctx;
  const entry = app.config.web?.entry ?? "index.html";
  if (!existsSync(join(app.webDir, entry))) {
    throw new TvsError(
      "NOT_BUILT",
      `There is no ${entry} in ${app.webDir}. Build the web app first (web.command), or set web.dir to its output.`,
    );
  }
  const stage = join(app.outDir, platform, "app");
  rmSync(stage, { recursive: true, force: true });
  mkdirSync(stage, { recursive: true });
  cpSync(app.webDir, stage, { recursive: true });
  if (app.icon) {
    if (!existsSync(app.icon)) throw new TvsError("BAD_CONFIG", `The icon ${app.icon} does not exist.`);
    writeFileSync(join(stage, "icon.png"), readFileSync(app.icon));
  } else {
    ctx.log(`No icon in the config: ${platform} gets a plain placeholder icon.png (set icon to a square PNG).`);
    writeFileSync(join(stage, "icon.png"), placeholderPng(iconSize));
  }
  return stage;
}

/** Escapes text for XML. */
export function xml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
