import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { defineConfig } from "@vie-stack/cli";
import { initConfig, isTvsError, loadConfig, resolveConfig } from "@vie-stack/cli/node";
import { CONFIG, makeApp } from "./fixtures";

describe("defineConfig", () => {
  it("returns the config as it is", () => {
    const config = { id: "com.example.a", name: "A", version: "1.0.0" };
    expect(defineConfig(config)).toBe(config);
  });
});

describe("loadConfig", () => {
  it("loads tvs.config.mjs and makes its paths absolute", async () => {
    const dir = makeApp({ ...CONFIG, icon: "tv/icon.png", outDir: "out" });
    const app = await loadConfig(dir);
    expect(app.config.id).toBe("com.example.news");
    expect(app.root).toBe(dir);
    expect(app.webDir).toBe(join(dir, "dist"));
    expect(app.outDir).toBe(join(dir, "out"));
    expect(app.icon).toBe(join(dir, "tv/icon.png"));
  });

  it("loads a TypeScript config that imports defineConfig", async () => {
    const dir = mkdtempSync(join(tmpdir(), "tvs-"));
    writeFileSync(
      join(dir, "tvs.config.ts"),
      `import { defineConfig } from "@vie-stack/cli";
const version: string = "2.0.0";
export default defineConfig({ id: "com.example.ts", name: "TS", version });
`,
    );
    const app = await loadConfig(dir);
    expect(app.config).toEqual({ id: "com.example.ts", name: "TS", version: "2.0.0" });
    expect(app.outDir).toBe(join(dir, "dist-tv"));
  });

  it("takes --config relative to the folder", async () => {
    const dir = makeApp(CONFIG, "tv.mjs");
    expect((await loadConfig(dir, "tv.mjs")).file).toBe(join(dir, "tv.mjs"));
  });

  it("says how to make one when there is none", async () => {
    const dir = mkdtempSync(join(tmpdir(), "tvs-"));
    const error = await loadConfig(dir).catch((e) => e);
    expect(isTvsError(error, "CONFIG_NOT_FOUND")).toBe(true);
    expect(error.message).toContain("tvs init");
  });

  it("reports a config that does not load", async () => {
    const dir = mkdtempSync(join(tmpdir(), "tvs-"));
    writeFileSync(join(dir, "tvs.config.mjs"), "export default {;");
    expect(isTvsError(await loadConfig(dir).catch((e) => e), "BAD_CONFIG")).toBe(true);
  });
});

describe("resolveConfig", () => {
  it("lists every problem at once", () => {
    let error: unknown;
    try {
      resolveConfig(
        {
          id: "news",
          name: "",
          version: "1.0",
          tizen: { packageId: "short", appName: "a b" },
          webos: { id: "Com.Example", packager: "zip" },
        },
        "/app/tvs.config.ts",
      );
    } catch (e) {
      error = e;
    }
    expect(isTvsError(error, "BAD_CONFIG")).toBe(true);
    const message = (error as Error).message;
    for (const part of ["id must", "name must", "version must", "packageId", "appName", "webos.id", "packager"])
      expect(message).toContain(part);
  });

  it("checks the desktop section", () => {
    const check =
      (desktop: Record<string, unknown>, id = "com.example.news") =>
      () =>
        resolveConfig({ id, name: "A", version: "1.0.0", desktop }, "/a/tvs.config.ts");
    expect(check({})).not.toThrow();
    expect(check({}, "com.example.my_app")).toThrow(/letters, digits, '-' and '.' only \(set desktop.identifier\)/);
    expect(check({ identifier: "com.example.news.app" })).toThrow(/must not end in .app/);
    expect(check({ window: { width: 0, height: 1.5 } })).toThrow(/window.width[\s\S]*window.height/);
    expect(check({ bundle: ["dmg", "exe"] })).toThrow(/desktop.bundle must be a list of app, dmg/);
    expect(check({ bundle: [] })).toThrow(/desktop.bundle/);
    expect(check({ devCommand: "" })).toThrow(/desktop.devCommand/);
    expect(check({ devUrl: "localhost:1420" })).toThrow(/desktop.devUrl/);
    expect(check({ devCommand: false, devUrl: "http://127.0.0.1:5190" })).not.toThrow();
  });

  it("refuses webOS ids LG reserves", () => {
    expect(() => resolveConfig({ id: "com.webos.app", name: "A", version: "1.0.0", webos: {} }, "/a/c.ts")).toThrow(
      /reserves/,
    );
  });

  it("refuses a file without a default export", () => {
    expect(() => resolveConfig(undefined, "/a/tvs.config.ts")).toThrow(/export default defineConfig/);
  });
});

describe("initConfig", () => {
  it("writes a config from package.json that loads", async () => {
    const dir = mkdtempSync(join(tmpdir(), "tvs-"));
    writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "@acme/my-app", version: "0.3.0" }));
    const file = initConfig(dir);
    expect(readFileSync(file, "utf8")).toContain('import { defineConfig } from "@vie-stack/cli"');
    const app = await loadConfig(dir);
    expect(app.config.id).toBe("com.example.myapp");
    expect(app.config.name).toBe("my-app");
    expect(app.config.version).toBe("0.3.0");
    expect(app.config.tizen?.packageId).toMatch(/^[A-Za-z0-9]{10}$/);
  });

  it("does not overwrite without --force", () => {
    const dir = makeApp(CONFIG);
    expect(() => initConfig(dir)).toThrow(/--force/);
    expect(() => initConfig(dir, { force: true, id: "com.example.x" })).not.toThrow();
  });
});
