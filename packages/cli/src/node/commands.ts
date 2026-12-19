import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { delimiter, join } from "node:path";
import { TvsError } from "./errors";
import { CONFIG_FILES, type ResolvedConfig, findConfig } from "./load-config";
import type { Device, Platform, PlatformContext } from "./platform";
import { type Host, findTool, runTool } from "./runner";

/**
 * Runs the app's web build (`web.command`, default `vite build`) in a shell in the app's root, with
 * its `node_modules/.bin` first on the `PATH`. Does nothing when `web.command` is `false`.
 */
export async function buildWeb(ctx: PlatformContext): Promise<void> {
  const command = ctx.app.config.web?.command ?? "vite build";
  if (command === false) return;
  const bin = join(ctx.app.root, "node_modules", ".bin");
  const env = { ...ctx.env, PATH: bin + delimiter + (ctx.env.PATH ?? "") };
  await runTool({ ...ctx, env }, command, [], {
    label: `The web build (${command})`,
    cwd: ctx.app.root,
    shell: true,
    stream: true,
  });
}

/** Options of {@link initConfig}. */
export interface InitOptions {
  /** The app id. Default: `com.example.<package name>`. */
  id?: string;
  /** The app name. Default: the package.json name. */
  name?: string;
  /** Overwrite a config that exists. */
  force?: boolean;
}

/** A Tizen package id: 10 random letters and digits. */
export function randomPackageId(): string {
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  return Array.from(randomBytes(10), (b) => chars[b % chars.length]).join("");
}

/** The text of a new tvs.config.ts. */
export function configTemplate(values: { id: string; name: string; version: string; packageId: string }): string {
  return `import { defineConfig } from "@vie-stack/cli";

export default defineConfig({
  id: ${JSON.stringify(values.id)},
  name: ${JSON.stringify(values.name)},
  version: ${JSON.stringify(values.version)},
  // A square PNG (Tizen shows 117 x 117, webOS 80 x 80).
  // icon: "tv/icon.png",
  web: { command: "vite build", dir: "dist" },
  outDir: "dist-tv",
  tizen: {
    packageId: ${JSON.stringify(values.packageId)},
    // The Tizen Studio certificate profile; default: TVS_TIZEN_PROFILE, else the active one.
    // profile: "my-tv",
  },
  webos: {
    // "auto": ares-package when it is installed, else the built-in packer.
    packager: "auto",
  },
  // Apple TV (experimental): the NativeScript project beside src/ (see @vie-stack/nativescript).
  tvos: { project: "nativescript" },
  // Desktop apps (Tauri 2): tvs init desktop writes the project beside src/; tvs writes its
  // tauri.conf.json from this section. Each OS builds its own packages.
  desktop: {
    window: { width: 1280, height: 720, fullscreen: false },
    bundle: ["dmg", "nsis", "appimage", "deb"],
  },
});
`;
}

/** Writes tvs.config.ts in `dir` from its package.json, and returns its path. */
export function initConfig(dir: string, options: InitOptions = {}): string {
  const existing = findConfig(dir);
  if (existing && !options.force) {
    throw new TvsError("BAD_ARGS", `${existing} exists already: pass --force to overwrite it.`);
  }
  let pkg: { name?: string; version?: string } = {};
  const pkgFile = join(dir, "package.json");
  if (existsSync(pkgFile)) {
    try {
      pkg = JSON.parse(readFileSync(pkgFile, "utf8"));
    } catch {
      throw new TvsError("BAD_ARGS", `${pkgFile} is not valid JSON: fix it, or pass --id and --name.`);
    }
  }
  const base = (pkg.name ?? "app").replace(/^@[^/]+\//, "");
  const slug = base.toLowerCase().replace(/[^a-z0-9]+/g, "") || "app";
  const version = /^\d+\.\d+\.\d+$/.test(pkg.version ?? "") ? pkg.version! : "1.0.0";
  const file = join(dir, CONFIG_FILES[0]);
  writeFileSync(
    file,
    configTemplate({
      id: options.id ?? `com.example.${slug}`,
      name: options.name ?? base,
      version,
      packageId: randomPackageId(),
    }),
  );
  return file;
}

/** One line of `tvs doctor`. */
export interface DoctorTool {
  /** The tool. */
  name: string;
  /** What it is for. */
  role: string;
  /** Its path, or `undefined` when it is missing. */
  path: string | undefined;
  /** What is wrong with the tool that is there (its `verify`), if anything. */
  problem?: string;
  /** How to get it. */
  hint: string;
  /** Not needed for the platform to be ready. */
  optional?: boolean;
}

/** What `tvs doctor` found for one platform. */
export interface DoctorReport {
  /** The platform. */
  platform: Platform["name"];
  /** Its title. */
  title: string;
  /** Why it cannot run on this machine, if so. */
  unavailable: string | undefined;
  /** Its tools. */
  tools: DoctorTool[];
  /** Whether every tool it needs is there. */
  ready: boolean;
}

/** Looks for every platform's tools (`app`: the config, when there is one, for project-local tools). */
export async function doctor(host: Host, platforms: Platform[], app?: ResolvedConfig): Promise<DoctorReport[]> {
  const reports: DoctorReport[] = [];
  for (const p of platforms) {
    const unavailable = p.unavailable?.(host);
    const tools: DoctorTool[] = [];
    if (!unavailable) {
      for (const t of p.tools(host, app)) {
        const path = findTool(t, host);
        const problem = path && t.verify ? await t.verify(path, host) : undefined;
        tools.push({
          name: t.name,
          role: t.role,
          path,
          hint: t.hint,
          ...(problem ? { problem } : {}),
          ...(t.optional ? { optional: true } : {}),
        });
      }
    }
    // ares-package is optional: the built-in packer stands in.
    const needed = tools.filter((t) => t.name !== "ares-package" && !t.optional);
    reports.push({
      platform: p.name,
      title: p.title,
      unavailable,
      tools,
      ready: !unavailable && needed.every((t) => t.path && !t.problem),
    });
  }
  return reports;
}

/** Formats {@link doctor}'s reports for the terminal. */
export function formatDoctor(reports: DoctorReport[]): string {
  const lines: string[] = [];
  for (const r of reports) {
    lines.push(`${r.title} (${r.platform}): ${r.ready ? "ready" : "not ready"}`);
    if (r.unavailable) {
      lines.push(`  ${r.unavailable}`);
      continue;
    }
    for (const t of r.tools) {
      const status = !t.path ? (t.optional ? "optional" : "missing") : t.problem ? "broken" : "ok";
      lines.push(`  ${status.padEnd(8)} ${t.name}: ${t.path ?? t.role}`);
      if (t.problem) lines.push(`           ${t.problem}`);
      else if (!t.path) lines.push(`           ${t.hint}`);
    }
  }
  return lines.join("\n");
}

/** Formats devices for `tvs devices`. */
export function formatDevices(title: string, devices: Device[]): string {
  if (!devices.length) return `${title}: no devices`;
  return [
    `${title}:`,
    ...devices.map(
      (d) =>
        `  ${d.id}${d.isDefault ? " (default)" : ""}${d.name ? `  ${d.name}` : ""}${d.state ? `  [${d.state}]` : ""}`,
    ),
  ].join("\n");
}
