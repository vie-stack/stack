import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { TvsConfig } from "../config";
import { TvsError } from "./errors";
import { stageApp } from "./files";
import { type IpkInfo, ipkName, packIpk } from "./ipk";
import type { Device, DeviceOptions, Platform, PlatformContext } from "./platform";
import { type Host, type ToolSpec, findTool, requireTool, runTool } from "./runner";

const ARES_HINT =
  "Install the webOS CLI: npm install -g @webos-tools/cli (https://webostv.developer.lge.com/develop/tools/cli-installation).";

/** The webOS CLI's tools `tvs` calls. */
export const ARES_TOOLS = {
  package: { name: "ares-package", role: "package .ipk (else the built-in packer)", hint: ARES_HINT },
  install: { name: "ares-install", role: "install on a TV", hint: ARES_HINT },
  launch: { name: "ares-launch", role: "launch on a TV", hint: ARES_HINT },
  setup: { name: "ares-setup-device", role: "list and add TVs", hint: ARES_HINT },
} satisfies Record<string, ToolSpec>;

/** The webOS app id: `webos.id`, else `id` in lowercase. */
export function webosAppId(config: TvsConfig): string {
  return config.webos?.id ?? config.id.toLowerCase();
}

function ipkInfo(config: TvsConfig): IpkInfo {
  return { id: webosAppId(config), version: config.version };
}

/** The appinfo.json of the app's `.ipk`. */
export function webosAppInfo(config: TvsConfig): Record<string, unknown> {
  const webos = config.webos ?? {};
  return {
    id: webosAppId(config),
    version: config.version,
    vendor: webos.vendor ?? config.vendor ?? config.name,
    type: "web",
    main: config.web?.entry ?? "index.html",
    title: config.name,
    icon: "icon.png",
    ...(webos.largeIcon ? { largeIcon: "largeIcon.png" } : {}),
    resolution: webos.resolution ?? "1920x1080",
    disableBackHistoryAPI: webos.disableBackHistoryAPI ?? true,
    ...webos.appinfo,
  };
}

/** The `.ipk` that `tvs build webos` writes. */
export function ipkPath(ctx: PlatformContext): string {
  return join(ctx.app.outDir, ipkName(ipkInfo(ctx.app.config)));
}

/** Reads `ares-setup-device --list`. */
export function parseAresDevices(output: string): Device[] {
  const devices: Device[] = [];
  for (const line of output.split("\n")) {
    const l = line.trim();
    if (!l || /^name\s/i.test(l) || /^-+/.test(l)) continue;
    const m = /^(\S+)(\s+\(default\))?\s+(\S+)/.exec(l);
    if (m) devices.push({ id: m[1], name: m[3], isDefault: Boolean(m[2]) });
  }
  return devices;
}

const deviceArgs = (options: DeviceOptions) => (options.device ? ["--device", options.device] : []);

const deviceHint = (out: string) =>
  /connect|timeout|ECONNREFUSED|EHOSTUNREACH|authentication/i.test(out)
    ? "Check the TV: Developer Mode app on with Key Server on, same network, and the device added with " +
      "ares-setup-device (tvs devices lists them)."
    : undefined;

/** LG webOS: an `.ipk` (the webOS CLI's packer or a built-in one), installed and started with `ares-*`. */
export const webosPlatform: Platform = {
  name: "webos",
  title: "LG webOS",
  usesWebBuild: true,
  tools: () => Object.values(ARES_TOOLS),

  async build(ctx, options) {
    const config = ctx.app.config;
    const stage = stageApp(ctx, "webos", 80);
    if (config.webos?.largeIcon) {
      const large = join(ctx.app.root, config.webos.largeIcon);
      if (!existsSync(large)) throw new TvsError("BAD_CONFIG", `The webos.largeIcon ${large} does not exist.`);
      writeFileSync(join(stage, "largeIcon.png"), readFileSync(large));
    }
    writeFileSync(join(stage, "appinfo.json"), JSON.stringify(webosAppInfo(config), null, 2) + "\n");
    mkdirSync(ctx.app.outDir, { recursive: true });
    const out = ipkPath(ctx);
    const choice = options.packager ?? config.webos?.packager ?? "auto";
    const ares = choice === "builtin" ? undefined : findTool(ARES_TOOLS.package, ctx);
    if (choice === "ares" && !ares) requireTool(ARES_TOOLS.package, ctx);
    if (ares) {
      // Vite has minified the app already.
      await runTool(ctx, ares, [stage, "--outdir", ctx.app.outDir, "--no-minify"], { label: "ares-package" });
      if (!existsSync(out)) throw new TvsError("TOOL_FAILED", `ares-package did not write ${out}.`);
    } else {
      if (choice === "auto") ctx.log("ares-package is not on the PATH: packaging with the built-in packer.");
      writeFileSync(out, packIpk(stage, ipkInfo(config)));
    }
    return out;
  },

  async install(ctx, options) {
    const file = ipkPath(ctx);
    if (!existsSync(file)) throw new TvsError("NOT_BUILT", `There is no ${file}: run tvs build webos first.`);
    const tool = requireTool(ARES_TOOLS.install, ctx);
    await runTool(ctx, tool, [...deviceArgs(options), file], { label: "ares-install", hint: deviceHint });
  },

  async launch(ctx, options) {
    const tool = requireTool(ARES_TOOLS.launch, ctx);
    await runTool(ctx, tool, [...deviceArgs(options), webosAppId(ctx.app.config)], {
      label: "ares-launch",
      hint: deviceHint,
    });
  },

  async devices(host: Host) {
    const tool = requireTool(ARES_TOOLS.setup, host);
    const r = await runTool(host, tool, ["--list"], { label: "ares-setup-device" });
    return parseAresDevices(r.stdout);
  },
};
