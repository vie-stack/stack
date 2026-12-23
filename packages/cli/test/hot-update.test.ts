import { generateKeyPairSync } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  libRsWithContext,
  main,
  mobileTauriConfig,
  pluginsRs,
  projectPlugins,
  resolveConfig,
  tauriConfig,
  type MainOptions,
} from "@vie-stack/cli/node";
import type { TvsConfig } from "@vie-stack/cli";
import { CONFIG, fakeRunner, makeApp, output } from "./fixtures";

const HOT = { ...CONFIG, desktop: {}, mobile: {}, hotUpdate: { minShell: "1.0.0", readyTimeout: 8000 } };
const hotUpdatePackage = join(dirname(fileURLToPath(import.meta.url)), "../../hot-update");

async function tvs(argv: string[], options: MainOptions) {
  const out = output();
  const code = await main(argv, { env: { PATH: "/usr/bin" }, home: "/nohome", os: "darwin", ...out, ...options });
  return { code, ...out };
}

/** An app with its Tauri CLI and @js-stack/hot-update (the workspace package, built) in node_modules. */
function makeHotApp(config: Record<string, unknown> = HOT) {
  const dir = makeApp(config);
  mkdirSync(join(dir, "node_modules/.bin"), { recursive: true });
  writeFileSync(join(dir, "node_modules/.bin/tauri"), "");
  mkdirSync(join(dir, "node_modules/@js-stack"), { recursive: true });
  symlinkSync(hotUpdatePackage, join(dir, "node_modules/@js-stack/hot-update"), "dir");
  return dir;
}

describe("hotUpdate in tvs.config.ts", () => {
  it("is checked", () => {
    expect(() =>
      resolveConfig({ ...CONFIG, hotUpdate: { minShell: "one", readyTimeout: -1 } }, "/a/tvs.config.ts"),
    ).toThrow(/hotUpdate.minShell must be a version[\s\S]*hotUpdate.readyTimeout must be a whole number/);
    expect(resolveConfig({ ...CONFIG, hotUpdate: true }, "/a/tvs.config.ts").config.hotUpdate).toBe(true);
  });

  it("adds the hot-update plugin, its settings and the context wrapper; nothing without it", () => {
    const config = HOT as TvsConfig;
    expect(projectPlugins(config, false).map((p) => p.crate)).toEqual([
      "tauri-plugin-tvs-single-instance",
      "tauri-plugin-hot-update",
    ]);
    expect(projectPlugins(config, true).map((p) => p.crate)).toEqual([
      "tauri-plugin-tvs-mobile",
      "tauri-plugin-hot-update",
    ]);
    expect(projectPlugins(CONFIG as TvsConfig, true).map((p) => p.crate)).toEqual(["tauri-plugin-tvs-mobile"]);
    const rs = pluginsRs(projectPlugins(config, false));
    expect(rs).toContain("let builder = builder.plugin(tauri_plugin_hot_update::init());");
    expect(rs).toContain("let context = tauri_plugin_hot_update::context(context);");
    expect(pluginsRs([])).toContain(
      "pub fn context<R: tauri::Runtime>(context: tauri::Context<R>) -> tauri::Context<R> {\n    context\n}",
    );
    const app = resolveConfig(HOT, "/a/tvs.config.ts");
    expect(tauriConfig(app).plugins).toEqual({ "hot-update": { readyTimeout: 8000, maxStarts: 2 } });
    expect((mobileTauriConfig(app).plugins as Record<string, unknown>)["hot-update"]).toEqual({
      readyTimeout: 8000,
      maxStarts: 2,
    });
    expect(tauriConfig(resolveConfig({ ...CONFIG, desktop: {} }, "/a/tvs.config.ts")).plugins).toBeUndefined();
  });

  it("passes an older lib.rs's context through plugins::context, and leaves one it does not know", () => {
    const old = 'fn run() {\n    plugins::add(b)\n        .run(tauri::generate_context!())\n        .expect("x");\n}\n';
    expect(libRsWithContext(old)).toContain(".run(plugins::context(tauri::generate_context!()))");
    expect(libRsWithContext(libRsWithContext(old)!)).toBe(libRsWithContext(old));
    expect(libRsWithContext("fn run() { my_own_builder().run(ctx) }")).toBeUndefined();
  });

  it("tvs init desktop wires it into the project from @js-stack/hot-update", async () => {
    const dir = makeHotApp();
    const r = await tvs(["init", "desktop"], { runner: fakeRunner({}), cwd: dir });
    expect(r.errors).toEqual([]);
    const src = join(dir, "desktop/src-tauri");
    expect(readFileSync(join(src, "Cargo.toml"), "utf8")).toContain(
      'tauri-plugin-hot-update = { path = "../../node_modules/@js-stack/hot-update/tauri" }',
    );
    expect(readFileSync(join(src, "src/lib.rs"), "utf8")).toContain("plugins::context(tauri::generate_context!())");
    expect(JSON.parse(readFileSync(join(src, "capabilities/tvs.json"), "utf8")).permissions).toEqual([
      "hot-update:default",
    ]);
    // A lib.rs the app wrote itself is not changed: tvs says what to write.
    writeFileSync(join(src, "src/lib.rs"), "pub fn run() { mine() }\n");
    const again = await tvs(["build", "desktop", "--skip-web"], { runner: fakeRunner({}), cwd: dir });
    expect(again.code).toBe(1);
  });
});

describe("tvs release", () => {
  it("writes the release of the web build, and signs a channel with the key from the environment", async () => {
    const dir = makeHotApp();
    const r = await tvs(["release", "--skip-web", "--version", "v1.4.2"], { runner: fakeRunner({}), cwd: dir });
    expect(r.errors).toEqual([]);
    expect(r.lines[0]).toMatch(/^Hot update 1.4.2: 2 files, \d+ bytes \(2 new\) in .*dist-tv\/updates\.$/);
    const version = JSON.parse(readFileSync(join(dir, "dist-tv/updates/versions/1.4.2.json"), "utf8"));
    expect(version).toMatchObject({ kind: "app", app: CONFIG.id, version: "1.4.2", minShell: "1.0.0" });
    expect(existsSync(join(dir, "dist-tv/updates/production.json"))).toBe(false);

    const noKey = await tvs(["release", "--skip-web", "--channel", "production"], { runner: fakeRunner({}), cwd: dir });
    expect(noKey.code).toBe(1);
    expect(noKey.errors[0]).toMatch(
      /Signing production.json needs the private key: No private key: set HOT_UPDATE_PRIVATE_KEY/,
    );

    const pem = generateKeyPairSync("ec", { namedCurve: "P-256" })
      .privateKey.export({ format: "pem", type: "pkcs8" })
      .toString();
    const signed = await tvs(["release", "--skip-web", "--channel", "beta"], {
      runner: fakeRunner({}),
      cwd: dir,
      env: { PATH: "/usr/bin", HOT_UPDATE_PRIVATE_KEY: pem },
    });
    expect(signed.errors).toEqual([]);
    expect(signed.lines[1]).toBe(`Signed beta.json: devices on that channel take ${CONFIG.version}.`);
    const manifest = JSON.parse(readFileSync(join(dir, "dist-tv/updates/beta.json"), "utf8"));
    expect(manifest.format).toBe("js-stack-hot-update/app/1");
  });

  it("needs hotUpdate in the config", async () => {
    const dir = makeApp(CONFIG);
    const r = await tvs(["release", "--skip-web"], { runner: fakeRunner({}), cwd: dir });
    expect(r.code).toBe(1);
    expect(r.errors[0]).toMatch(/set hotUpdate in tvs.config.ts first/);
  });
});
