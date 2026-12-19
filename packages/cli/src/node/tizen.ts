import { existsSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { TvsConfig } from "../config";
import { TvsError } from "./errors";
import { stageApp, xml } from "./files";
import type { Device, DeviceOptions, Platform, PlatformContext } from "./platform";
import { type Host, type ToolSpec, requireTool, runTool } from "./runner";

/** The Tizen CLI (packages and signs, installs, starts apps). */
export const TIZEN_TOOL: ToolSpec = {
  name: "tizen",
  role: "package and sign .wgt, install, launch",
  env: "TIZEN_CLI",
  homePaths: ["tizen-studio/tools/ide/bin/tizen"],
  hint: "Install Tizen Studio (or its CLI) with the TV extensions: https://developer.samsung.com/smarttv/develop/getting-started/setting-up-sdk/installing-tv-sdk.html",
};

/** sdb, the Smart Development Bridge (connects to TVs). */
export const SDB_TOOL: ToolSpec = {
  name: "sdb",
  role: "connect to TVs, list devices",
  env: "SDB",
  homePaths: ["tizen-studio/tools/sdb", ".tizen-extension-platform/server/sdktools/data/tools/sdb"],
  hint: "It comes with Tizen Studio (tizen-studio/tools/sdb).",
};

/** sdb's port on a TV in Developer Mode. */
export const SDB_PORT = 26101;

/** The Tizen application id: `<packageId>.<appName>`. */
export function tizenAppId(config: TvsConfig): string {
  const tizen = requireTizen(config);
  return `${tizen.packageId}.${tizenAppName(config)}`;
}

/** The app's name in its Tizen application id: `tizen.appName`, else `name` without other characters. */
export function tizenAppName(config: TvsConfig): string {
  return config.tizen?.appName || config.name.replace(/[^A-Za-z0-9]/g, "") || "App";
}

function requireTizen(config: TvsConfig) {
  if (!config.tizen) {
    throw new TvsError(
      "BAD_CONFIG",
      'The config has no tizen section: add tizen: { packageId: "<10 letters or digits>" } (tvs init makes one).',
    );
  }
  return config.tizen;
}

/** The config.xml of the app's `.wgt`. */
export function tizenConfigXml(config: TvsConfig): string {
  const tizen = requireTizen(config);
  const privileges = ["http://tizen.org/privilege/internet", ...(tizen.privileges ?? [])].filter(
    (p, i, all) => all.indexOf(p) === i,
  );
  const lines = [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<widget xmlns="http://www.w3.org/ns/widgets" xmlns:tizen="http://tizen.org/ns/widgets" id="${xml(tizen.widgetId ?? "http://" + config.id)}" version="${xml(config.version)}" viewmodes="maximized">`,
    `  <tizen:application id="${xml(tizenAppId(config))}" package="${xml(tizen.packageId)}" required_version="${xml(tizen.requiredVersion ?? "2.3")}"/>`,
    `  <content src="${xml(config.web?.entry ?? "index.html")}"/>`,
    `  <feature name="http://tizen.org/feature/screen.size.all"/>`,
    `  <icon src="icon.png"/>`,
    `  <name>${xml(config.name)}</name>`,
    ...(config.description ? [`  <description>${xml(config.description)}</description>`] : []),
    ...(config.vendor ? [`  <author>${xml(config.vendor)}</author>`] : []),
    ...(tizen.access ?? ["*"]).map((o) => `  <access origin="${xml(o)}" subdomains="true"/>`),
    ...privileges.map((p) => `  <tizen:privilege name="${xml(p)}"/>`),
    `  <tizen:profile name="tv-samsung"/>`,
    `  <tizen:setting screen-orientation="landscape" context-menu="disable" background-support="disable" encryption="disable" install-location="auto" hwkey-event="enable"/>`,
    `</widget>`,
  ];
  return lines.join("\n") + "\n";
}

/** The active profile of a Tizen `profiles.xml`, or `undefined`. */
export function activeProfile(profilesXml: string): string | undefined {
  return /<profiles[^>]*\bactive="([^"]+)"/.exec(profilesXml)?.[1] || undefined;
}

/**
 * The certificate profile that signs: the option, the config, `TVS_TIZEN_PROFILE`, else the active
 * one of the profiles file the Tizen CLI uses (`tizen cli-config -l`, `default.profiles.path`).
 */
export async function tizenProfile(ctx: PlatformContext, tizen: string, option?: string): Promise<string> {
  const named = option || ctx.app.config.tizen?.profile || ctx.env.TVS_TIZEN_PROFILE;
  if (named) return named;
  const r = await ctx.runner.run(tizen, ["cli-config", "-l"], { env: ctx.env });
  const file =
    /default\.profiles\.path=(.+)/.exec(r.stdout)?.[1]?.trim() ||
    join(ctx.home, "tizen-studio-data/profile/profiles.xml");
  const active = existsSync(file) ? activeProfile(readFileSync(file, "utf8")) : undefined;
  if (active) {
    ctx.log(`Signing with the Tizen profile "${active}" (the active one in ${file}).`);
    return active;
  }
  throw new TvsError(
    "BAD_CONFIG",
    "No Tizen certificate profile: make one in Tizen Studio's Certificate Manager (an author and a Samsung " +
      "distributor certificate), then set tizen.profile, TVS_TIZEN_PROFILE or --profile. Its passwords stay in the profile.",
  );
}

/** The `.wgt` that `tvs build tizen` writes. */
export function wgtPath(ctx: PlatformContext): string {
  return join(ctx.app.outDir, `${tizenAppName(ctx.app.config)}.wgt`);
}

/** Reads `sdb devices`. */
export function parseSdbDevices(output: string): Device[] {
  return output
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l && !/^List of devices/i.test(l) && !l.startsWith("*"))
    .map((l) => {
      const [id, state, ...rest] = l.split(/\s+/);
      return { id, state, name: rest.join(" ") || undefined };
    });
}

const certificateHint = (out: string) =>
  /certificate/i.test(out)
    ? "The TV refused the package's signature. Sign with a Samsung certificate profile whose distributor certificate " +
      "lists this TV's DUID (Certificate Manager adds it when the TV is connected): tvs run tizen --profile <name>, " +
      "or set tizen.profile."
    : undefined;

// TVs `sdb connect` reached, per runner (tvs run installs, then launches: one connect).
const connections = new WeakMap<object, Set<string>>();

async function pickDevice(ctx: PlatformContext, options: DeviceOptions): Promise<string> {
  const sdb = requireTool(SDB_TOOL, ctx);
  const ip = options.device && /^(\d{1,3}(?:\.\d{1,3}){3})(?::(\d+))?$/.exec(options.device);
  if (ip) {
    const target = `${ip[1]}:${ip[2] ?? SDB_PORT}`;
    let connected = connections.get(ctx.runner);
    if (!connected) connections.set(ctx.runner, (connected = new Set()));
    if (connected.has(target)) return target;
    const r = await runTool(ctx, sdb, ["connect", target], { label: "sdb connect" });
    const out = r.stdout + r.stderr;
    if (!/connected/i.test(out) || /failed|unable|error/i.test(out)) {
      throw new TvsError(
        "NO_DEVICE",
        `sdb could not connect to ${target}. On the TV: Apps, type 12345, turn Developer Mode on with this ` +
          `computer's IP as Host PC IP, restart the TV, and keep it on the same network.\n${out.trim()}`,
      );
    }
    connected.add(target);
    return target;
  }
  if (options.device) return options.device;
  const list = (await tizenPlatform.devices(ctx)).filter((d) => d.state === "device");
  if (list.length === 1) return list[0].id;
  throw new TvsError(
    "NO_DEVICE",
    list.length
      ? `More than one Tizen device is connected (${list.map((d) => d.id).join(", ")}): pass --device <serial>.`
      : "No Tizen TV is connected: pass --device <the TV's IP> (Developer Mode on, this computer's IP as Host PC IP).",
  );
}

/** Samsung Tizen: a `.wgt` signed by the Tizen CLI, installed and started with `tizen` over `sdb`. */
export const tizenPlatform: Platform = {
  name: "tizen",
  title: "Samsung Tizen",
  usesWebBuild: true,
  tools: () => [TIZEN_TOOL, SDB_TOOL],

  async build(ctx, options) {
    const config = ctx.app.config;
    requireTizen(config);
    const tizen = requireTool(TIZEN_TOOL, ctx);
    const profile = await tizenProfile(ctx, tizen, options.profile);
    const stage = stageApp(ctx, "tizen", 117);
    writeFileSync(join(stage, "config.xml"), tizenConfigXml(config));
    const result = await runTool(ctx, tizen, ["package", "-t", "wgt", "-s", profile, "--", stage], {
      label: "tizen package",
      hint: (out) =>
        /profile|password|certificate/i.test(out)
          ? `Check the certificate profile "${profile}" in Tizen Studio's Certificate Manager.`
          : undefined,
    });
    // The Tizen CLI can exit with 0 when it made nothing: look for the file.
    const made = readdirSync(stage).find((f) => f.endsWith(".wgt"));
    if (!made) {
      throw new TvsError(
        "TOOL_FAILED",
        `tizen package made no .wgt.\n${(result.stdout + result.stderr).trim().split("\n").slice(-12).join("\n")}`,
      );
    }
    const out = wgtPath(ctx);
    rmSync(out, { force: true });
    renameSync(join(stage, made), out);
    return out;
  },

  async install(ctx, options) {
    const file = wgtPath(ctx);
    if (!existsSync(file)) throw new TvsError("NOT_BUILT", `There is no ${file}: run tvs build tizen first.`);
    const serial = await pickDevice(ctx, options);
    const tizen = requireTool(TIZEN_TOOL, ctx);
    const r = await runTool(
      ctx,
      tizen,
      ["install", "-n", file.slice(ctx.app.outDir.length + 1), "-s", serial, "--", ctx.app.outDir],
      {
        label: "tizen install",
        hint: certificateHint,
      },
    );
    const out = r.stdout + r.stderr;
    if (/install failed|failed to install/i.test(out)) {
      throw new TvsError("TOOL_FAILED", `tizen install failed.\n${out.trim()}\n${certificateHint(out) ?? ""}`.trim());
    }
  },

  async launch(ctx, options) {
    const serial = await pickDevice(ctx, options);
    const tizen = requireTool(TIZEN_TOOL, ctx);
    await runTool(ctx, tizen, ["run", "-p", tizenAppId(ctx.app.config), "-s", serial], { label: "tizen run" });
  },

  async devices(host: Host) {
    const sdb = requireTool(SDB_TOOL, host);
    const r = await runTool(host, sdb, ["devices"], { label: "sdb devices" });
    return parseSdbDevices(r.stdout);
  },
};
