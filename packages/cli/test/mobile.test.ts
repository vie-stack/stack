import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { TvsConfig } from "@vie-stack/cli";
import {
  CARGO_PLUGINS_BEGIN,
  CARGO_PLUGINS_END,
  cargoWithPlugins,
  iosInfoPlist,
  main,
  type MainOptions,
  mobileTauriConfig,
  parseAdbDevices,
  pluginCapability,
  pluginsRs,
  projectPlugins,
  resolveConfig,
} from "@vie-stack/cli/node";
import type { RunResult } from "@vie-stack/cli/node";
import { ALL_TOOLS, CONFIG, type Call, fakeRunner, makeApp, output } from "./fixtures";

const MOBILE = { ...CONFIG, mobile: { themeColor: "#101820", orientation: "landscape" } };

/** A fake Android SDK, NDK and JDK in a temp folder, as Android Studio lays them out. */
function makeAndroidSdk(): { sdk: string; jdk: string; env: NodeJS.ProcessEnv } {
  const base = mkdtempSync(join(tmpdir(), "tvs-sdk-"));
  const sdk = join(base, "sdk");
  const file = (rel: string) => {
    mkdirSync(join(sdk, rel, ".."), { recursive: true });
    writeFileSync(join(sdk, rel), "");
  };
  file("platform-tools/adb");
  file("platforms/android-35/android.jar");
  file("build-tools/34.0.0/apksigner");
  file("build-tools/36.0.0/apksigner");
  file("build-tools/36.0.0/zipalign");
  file("ndk/26.1.10909125/source.properties");
  file("ndk/27.2.12479018/source.properties");
  file("emulator/emulator");
  const jdk = join(base, "jdk");
  mkdirSync(join(jdk, "bin"), { recursive: true });
  writeFileSync(join(jdk, "bin/java"), "");
  writeFileSync(join(jdk, "bin/jarsigner"), "");
  return { sdk, jdk, env: { PATH: "/usr/bin", ANDROID_HOME: sdk, JAVA_HOME: jdk } };
}

const ANDROID_RUST = "aarch64-linux-android\narmv7-linux-androideabi\ni686-linux-android\nx86_64-linux-android\n";
const IOS_RUST = "aarch64-apple-ios\naarch64-apple-ios-sim\nx86_64-apple-ios\n";
const TOOLS = { ...ALL_TOOLS, rustup: "/sdk/rustup", xcodegen: "/sdk/xcodegen" };

/** An app with its own Tauri CLI, `@vie-stack/native` installed, and a mobile project from `tvs init mobile`. */
async function makeMobileApp(config: Record<string, unknown> = MOBILE) {
  const dir = makeApp(config);
  mkdirSync(join(dir, "node_modules/.bin"), { recursive: true });
  writeFileSync(join(dir, "node_modules/.bin/tauri"), "");
  mkdirSync(join(dir, "node_modules/@vie-stack/native"), { recursive: true });
  writeFileSync(join(dir, "node_modules/@vie-stack/native/package.json"), '{ "name": "@vie-stack/native" }');
  const r = await tvs(["init", "mobile"], { runner: fakeRunner({}), cwd: dir });
  expect(r.errors).toEqual([]);
  return { dir, srcTauri: join(dir, "mobile/src-tauri"), tauri: join(dir, "node_modules/.bin/tauri") };
}

async function tvs(argv: string[], options: MainOptions) {
  const out = output();
  const code = await main(argv, { env: { PATH: "/usr/bin" }, home: "/nohome", os: "darwin", ...out, ...options });
  return { code, ...out };
}

const commands = (calls: Call[]) => calls.map((c) => [c.command, ...c.args].join(" "));

function write(file: string, text = "x") {
  mkdirSync(join(file, ".."), { recursive: true });
  writeFileSync(file, text);
}

/**
 * The SDK tools as they answer: java 21, every Rust target installed, and the Tauri CLI writing what
 * the real one does (icons, the Android and Xcode projects, the build outputs).
 */
function mobileTools(srcTauri: string, more: (call: Call) => Partial<RunResult> | void = () => {}) {
  return (call: Call) => {
    const extra = more(call);
    if (extra) return extra;
    if (call.args[0] === "-version") return { stderr: 'openjdk version "21.0.4" 2024-07-16' };
    if (call.command === "/sdk/rustup") return { stdout: ANDROID_RUST + IOS_RUST };
    if (!call.command.endsWith("/tauri")) return;
    const [a, b] = call.args;
    if (a === "icon") {
      for (const f of ["icon.png", "android/mipmap-hdpi/ic_launcher.png", "ios/AppIcon-512@2x.png"])
        write(join(srcTauri, "icons", f));
    }
    if (a === "android" && b === "init") write(join(srcTauri, "gen/android/app/build.gradle.kts"));
    if (a === "ios" && b === "init") write(join(srcTauri, "gen/apple/project.yml"));
    if (a === "android" && b === "build") {
      const out = join(srcTauri, "gen/android/app/build/outputs");
      if (call.args.includes("--debug")) write(join(out, "apk/universal/debug/app-universal-debug.apk"), "debug-apk");
      else {
        if (call.args.includes("--apk"))
          write(join(out, "apk/universal/release/app-universal-release-unsigned.apk"), "apk");
        if (call.args.includes("--aab")) write(join(out, "bundle/universalRelease/app-universal-release.aab"), "aab");
      }
    }
    if (a === "ios" && b === "build") {
      const build = join(srcTauri, "gen/apple/build");
      if (call.args.includes("--no-sign")) write(join(build, "arm64-sim/News & More.app/Info.plist"));
      else write(join(build, "arm64/News & More.ipa"));
    }
  };
}

describe("mobileTauriConfig", () => {
  const app = (config: TvsConfig) => resolveConfig(config, "/apps/news/tvs.config.ts");

  it("writes the identifier, frontend, dev server, Android and iOS settings and the shell's", () => {
    const conf = mobileTauriConfig(
      app({
        id: "com.example.news",
        name: "News",
        version: "2.0.1",
        web: { dir: "build", entry: "tv.html" },
        mobile: {
          identifier: "com.example.newsphone",
          themeColor: "#112233",
          orientation: "portrait",
          devUrl: "http://localhost:5173",
        },
        android: { minSdk: 26, versionCode: 42 },
        ios: { minimumSystemVersion: "16.0", developmentTeam: "ABCDE12345" },
      }),
    );
    expect(conf).toMatchObject({
      productName: "News",
      version: "2.0.1",
      identifier: "com.example.newsphone",
      build: { frontendDist: "../../build", devUrl: "http://localhost:5173" },
      app: { windows: [{ title: "News", url: "tv.html" }] },
      bundle: {
        active: true,
        android: { minSdkVersion: 26, versionCode: 42 },
        iOS: { minimumSystemVersion: "16.0", developmentTeam: "ABCDE12345" },
      },
      plugins: { "tvs-mobile": { orientation: "portrait", themeColor: "#112233" } },
    });
  });

  it("has defaults, and merges mobile.tauri over the generated fields", () => {
    const conf = mobileTauriConfig(
      app({
        id: "com.example.news",
        name: "News",
        version: "1.0.0",
        mobile: { tauri: { bundle: { android: { minSdkVersion: 28 } } } },
      }),
    );
    expect(conf.identifier).toBe("com.example.news");
    expect(conf.build).toEqual({ frontendDist: "../../dist", devUrl: "http://localhost:1420" });
    expect(conf.bundle).toMatchObject({ android: { minSdkVersion: 28 }, iOS: { minimumSystemVersion: "15.0" } });
    expect(conf.plugins).toEqual({ "tvs-mobile": { orientation: "any" } });
  });

  it("writes the orientations of Info.ios.plist, and the photo library text with the photos plugin", () => {
    const base = { id: "a.b", name: "News & More", version: "1.0.0" };
    const landscape = iosInfoPlist({ ...base, mobile: { orientation: "landscape" } });
    expect(landscape).toContain("<string>UIInterfaceOrientationLandscapeLeft</string>");
    expect(landscape).not.toContain("UIInterfaceOrientationPortrait<");
    expect(landscape).not.toContain("NSPhotoLibraryAddUsageDescription");
    const photos = iosInfoPlist({ ...base, plugins: ["photos"] });
    expect(photos).toContain("<string>News &amp; More saves pictures and videos to your photo library.</string>");
    expect(photos).toContain("<string>UIInterfaceOrientationPortrait</string>");
  });
});

describe("plugins in the Tauri project", () => {
  it("wires the notifications plugin of @vie-stack/native with its permission set", () => {
    const config = { id: "a.b", name: "A", version: "1.0.0", plugins: ["notifications"] } as TvsConfig;
    const [shell, notes] = projectPlugins(config, true);
    expect(shell.crate).toBe("tauri-plugin-tvs-mobile");
    expect(notes).toMatchObject({
      crate: "tauri-plugin-tvs-notifications",
      pkg: "@vie-stack/native",
      dir: "tauri/notifications",
      permission: "tvs-notifications:default",
    });
    expect(notes.mobileOnly).toBeUndefined();
    expect(pluginsRs([notes])).toContain("    let builder = builder.plugin(tauri_plugin_tvs_notifications::init());");
  });

  it("adds the shell on phones only, and each plugin of the config", () => {
    const config = { id: "a.b", name: "A", version: "1.0.0", plugins: ["share", "pick"] } as TvsConfig;
    expect(projectPlugins(config, false).map((p) => p.crate)).toEqual([
      "tauri-plugin-tvs-single-instance",
      "tauri-plugin-tvs-share",
      "tauri-plugin-tvs-pick",
    ]);
    const mobile = projectPlugins(config, true);
    expect(mobile.map((p) => p.crate)).toEqual([
      "tauri-plugin-tvs-mobile",
      "tauri-plugin-tvs-share",
      "tauri-plugin-tvs-pick",
    ]);
    const rs = pluginsRs(mobile);
    expect(rs).toContain("    #[cfg(mobile)]\n    let builder = builder.plugin(tauri_plugin_tvs_mobile::init());");
    expect(rs).toContain("    let builder = builder.plugin(tauri_plugin_tvs_pick::init());");
    expect(pluginsRs([])).toContain(
      "pub fn add<R: tauri::Runtime>(builder: tauri::Builder<R>) -> tauri::Builder<R> {\n    builder\n}",
    );
  });

  it("keeps one copy of a desktop app (first, with no permission), unless desktop.singleInstance is false", () => {
    const config = { id: "a.b", name: "A", version: "1.0.0" } as TvsConfig;
    const desktop = projectPlugins(config, false);
    expect(desktop.map((p) => p.crate)).toEqual(["tauri-plugin-tvs-single-instance"]);
    expect(pluginsRs(desktop)).toContain("    let builder = builder.plugin(tauri_plugin_tvs_single_instance::init());");
    expect(pluginCapability(desktop)).toBeUndefined();
    expect(pluginCapability(projectPlugins({ ...config, plugins: ["share"] }, false))?.permissions).toEqual([
      "tvs-share:default",
    ]);
    expect(pluginCapability(projectPlugins({ ...config, plugins: ["open"] }, false))?.permissions).toEqual([
      "tvs-open:default",
    ]);
    expect(() => resolveConfig({ ...config, plugins: ["opener"] } as never, "/a/tvs.config.ts")).toThrow(
      /plugins must be a list of photos, share, pick, open/,
    );
    expect(projectPlugins({ ...config, desktop: { singleInstance: false } }, false)).toEqual([]);
    expect(() => resolveConfig({ ...config, desktop: { singleInstance: "yes" } } as never, "/a/tvs.config.ts")).toThrow(
      /desktop.singleInstance must be true or false/,
    );
  });

  it("writes the plugin lines of Cargo.toml between its markers, or after tauri in an older one", () => {
    const deps = [{ crate: "tauri-plugin-tvs-share", dir: "/app/node_modules/@vie-stack/native/tauri/share" }];
    const old = '[dependencies]\ntauri = { version = "2", features = [] }\nserde_json = "1"\n';
    const once = cargoWithPlugins(old, "/app/mobile/src-tauri", deps);
    expect(once).toBe(
      '[dependencies]\ntauri = { version = "2", features = [] }\n' +
        `${CARGO_PLUGINS_BEGIN}\ntauri-plugin-tvs-share = { path = "../../node_modules/@vie-stack/native/tauri/share" }\n${CARGO_PLUGINS_END}\n` +
        'serde_json = "1"\n',
    );
    expect(cargoWithPlugins(once, "/app/mobile/src-tauri", deps)).toBe(once);
    expect(cargoWithPlugins(once, "/app/mobile/src-tauri", [])).toContain(
      `${CARGO_PLUGINS_BEGIN}\n${CARGO_PLUGINS_END}`,
    );
    expect(cargoWithPlugins(old.replace(/\n/g, "\r\n"), "/app/mobile/src-tauri", deps)).toContain(
      "\r\n" + CARGO_PLUGINS_BEGIN,
    );
  });
});

describe("tvs init mobile", () => {
  it("writes the Tauri project with its config, Info.ios.plist, the shell and the plugins", async () => {
    const { dir, srcTauri } = await makeMobileApp({ ...MOBILE, plugins: ["photos", "pick"] });
    for (const f of [
      "Cargo.toml",
      "build.rs",
      "src/lib.rs",
      "src/main.rs",
      "src/plugins.rs",
      "tauri.conf.json",
      "Info.ios.plist",
    ])
      expect(existsSync(join(srcTauri, f)), f).toBe(true);
    const cargo = readFileSync(join(srcTauri, "Cargo.toml"), "utf8");
    expect(cargo).toContain('name = "news_more_lib"');
    expect(cargo).toContain('tauri-plugin-tvs-photos = { path = "../../node_modules/@vie-stack/native/tauri/photos" }');
    expect(cargo).toContain('tauri-plugin-tvs-pick = { path = "../../node_modules/@vie-stack/native/tauri/pick" }');
    // The shell comes from @vie-stack/cli: here the package itself, as the app has no copy of it.
    expect(cargo).toMatch(/tauri-plugin-tvs-mobile = \{ path = ".*\/cli\/tauri\/mobile" \}/);
    expect(readFileSync(join(srcTauri, "src/plugins.rs"), "utf8")).toContain("tauri_plugin_tvs_photos::init()");
    const cap = JSON.parse(readFileSync(join(srcTauri, "capabilities/tvs.json"), "utf8"));
    expect(cap.permissions).toEqual(["tvs-mobile:default", "tvs-photos:default", "tvs-pick:default"]);
    const conf = JSON.parse(readFileSync(join(srcTauri, "tauri.conf.json"), "utf8"));
    expect(conf.identifier).toBe("com.example.news");
    expect(conf.plugins["tvs-mobile"]).toEqual({ orientation: "landscape", themeColor: "#101820" });
    expect(readFileSync(join(srcTauri, "Info.ios.plist"), "utf8")).toContain("NSPhotoLibraryAddUsageDescription");
    // Kept unless --force.
    writeFileSync(join(srcTauri, "src/lib.rs"), "// mine");
    await tvs(["init", "android"], { runner: fakeRunner({}), cwd: dir });
    expect(readFileSync(join(srcTauri, "src/lib.rs"), "utf8")).toBe("// mine");
    await tvs(["init", "ios", "--force"], { runner: fakeRunner({}), cwd: dir });
    expect(readFileSync(join(srcTauri, "src/lib.rs"), "utf8")).toContain("tauri::mobile_entry_point");
  });

  it("asks for @vie-stack/native when the config has plugins and the app does not depend on it", async () => {
    const dir = makeApp({ ...MOBILE, plugins: ["share"] });
    const r = await tvs(["init", "mobile"], { runner: fakeRunner({}), cwd: dir });
    expect(r.code).toBe(1);
    expect(r.errors[0]).toContain("@vie-stack/native, which is not installed");
    expect(r.errors[0]).toContain("pnpm add @vie-stack/native");
  });
});

describe("tvs doctor for phones", () => {
  it("checks Rust targets, the JDK, the Android SDK and NDK, and says how to fix each", async () => {
    const { dir, srcTauri } = await makeMobileApp();
    const { sdk, jdk, env } = makeAndroidSdk();
    const ready = await tvs(["doctor"], { runner: fakeRunner(TOOLS, mobileTools(srcTauri)), cwd: dir, env });
    const text = ready.lines.join("\n");
    expect(text).toContain("Android (android): ready");
    expect(text).toContain(`ok       java: ${join(jdk, "bin/java")}`);
    expect(text).toContain(`ok       android-sdk: ${sdk}`);
    expect(text).toContain(`ok       android-ndk: ${join(sdk, "ndk/27.2.12479018")}`);
    expect(text).toContain(`ok       apksigner: ${join(sdk, "build-tools/36.0.0/apksigner")}`);

    const old = fakeRunner(
      TOOLS,
      mobileTools(srcTauri, (c) => {
        if (c.args[0] === "-version") return { stderr: 'openjdk version "11.0.2"' };
        if (c.command === "/sdk/rustup") return { stdout: "aarch64-linux-android\n" };
      }),
    );
    const broken = (await tvs(["doctor"], { runner: old, cwd: dir, env })).lines.join("\n");
    expect(broken).toContain("Android (android): not ready");
    expect(broken).toContain("it is Java 11; Gradle needs 17 or later.");
    expect(broken).toContain(
      "the Rust targets armv7-linux-androideabi, i686-linux-android, x86_64-linux-android are missing: run rustup target add",
    );

    const bare = (await tvs(["doctor"], { runner: fakeRunner(TOOLS, mobileTools(srcTauri)), cwd: dir })).lines.join(
      "\n",
    );
    expect(bare).toContain("missing  android-sdk");
    expect(bare).toContain('sdkmanager "platform-tools"');
    expect(bare).toContain("missing  android-ndk");
    expect(bare).toContain('sdkmanager "ndk;');
    // The emulator and the signing tools are optional: a phone and an unsigned build need none.
    expect(bare).toContain("optional emulator");
  });

  it("checks Xcode and XcodeGen for iOS, and says iOS needs a Mac elsewhere", async () => {
    const { dir, srcTauri } = await makeMobileApp();
    const runner = fakeRunner(
      { ...ALL_TOOLS, rustup: "/sdk/rustup" },
      mobileTools(srcTauri, (c) => (c.command === "/sdk/xcodebuild" ? { code: 1 } : undefined)),
    );
    const text = (await tvs(["doctor"], { runner, cwd: dir })).lines.join("\n");
    expect(text).toContain("iOS (ios): not ready");
    expect(text).toContain("broken   xcodebuild: /sdk/xcodebuild");
    expect(text).toContain("it needs Xcode, not only the Command Line Tools. Install Xcode from the App Store");
    expect(text).not.toMatch(/iOS[^\n]*tvOS/);
    expect(text).toContain("missing  xcodegen");
    expect(text).toContain("brew install xcodegen");
    const linux = (await tvs(["doctor"], { runner, cwd: dir, os: "linux" })).lines.join("\n");
    expect(linux).toContain("iOS (ios): not ready\n  iOS apps build only on macOS with Xcode");
  });
});

describe("tvs build android", () => {
  it("--debug makes the Android project once, then a debug APK", async () => {
    const { dir, srcTauri, tauri } = await makeMobileApp();
    const { sdk, jdk, env } = makeAndroidSdk();
    const runner = fakeRunner(TOOLS, mobileTools(srcTauri));
    const r = await tvs(["build", "android", "--debug", "--target", "aarch64,x86_64"], { runner, cwd: dir, env });
    expect(r.errors).toEqual([]);
    expect(r.code).toBe(0);
    expect(commands(runner.calls).filter((c) => !c.includes("-version") && !c.startsWith("/sdk/rustup"))).toEqual([
      "vite build",
      `${tauri} icon ${join(dir, "dist-tv/app-icon.png")} --output ${join(srcTauri, "icons")}`,
      `${tauri} android init --ci --skip-targets-install`,
      `${tauri} android build --apk --debug --target aarch64 x86_64 --ci`,
    ]);
    const build = runner.calls.find((c) => c.args[1] === "build")!.options;
    expect(build.cwd).toBe(srcTauri);
    expect(build.env).toMatchObject({
      ANDROID_HOME: sdk,
      NDK_HOME: join(sdk, "ndk/27.2.12479018"),
      JAVA_HOME: jdk,
      TAURI_APP_PATH: srcTauri,
      TAURI_FRONTEND_PATH: dir,
    });
    expect(readFileSync(join(dir, "dist-tv/android/news-more-1.2.3-debug.apk"), "utf8")).toBe("debug-apk");
    // The phone icons are kept; the project is not made again.
    expect(existsSync(join(srcTauri, "icons/android"))).toBe(true);
    const again = fakeRunner(TOOLS, mobileTools(srcTauri));
    await tvs(["build", "android", "--debug", "--skip-web"], { runner: again, cwd: dir, env });
    expect(commands(again.calls).filter((c) => c.startsWith(tauri))).toEqual([
      `${tauri} android build --apk --debug --ci`,
    ]);
  });

  it("makes the release AAB and APK unsigned without signing settings", async () => {
    const { dir, srcTauri, tauri } = await makeMobileApp();
    const { env } = makeAndroidSdk();
    const runner = fakeRunner(TOOLS, mobileTools(srcTauri));
    const r = await tvs(["build", "android", "--skip-web"], { runner, cwd: dir, env });
    expect(r.code).toBe(0);
    expect(commands(runner.calls)).toContain(`${tauri} android build --aab --apk --ci`);
    expect(r.lines.join("\n")).toContain("unsigned: set android.signing");
    expect(existsSync(join(dir, "dist-tv/android/news-more-1.2.3-unsigned.apk"))).toBe(true);
    expect(existsSync(join(dir, "dist-tv/android/news-more-1.2.3-unsigned.aab"))).toBe(true);
  });

  it("signs the release with the keystore of the config and passwords from the environment only", async () => {
    const config = {
      ...MOBILE,
      android: { release: ["apk", "aab"], signing: { keystore: "keys/release.jks", alias: "news" } },
    };
    const { dir, srcTauri } = await makeMobileApp(config);
    write(join(dir, "keys/release.jks"));
    const { sdk, jdk, env } = makeAndroidSdk();
    const missing = await tvs(["build", "android", "--skip-web"], {
      runner: fakeRunner(TOOLS, mobileTools(srcTauri)),
      cwd: dir,
      env,
    });
    expect(missing.code).toBe(1);
    expect(missing.errors[0]).toContain("the keystore password in TVS_ANDROID_KEYSTORE_PASSWORD");

    const secret = "s3cret-pass";
    const runner = fakeRunner(TOOLS, mobileTools(srcTauri));
    const r = await tvs(["build", "android", "--skip-web"], {
      runner,
      cwd: dir,
      env: { ...env, TVS_ANDROID_KEYSTORE_PASSWORD: secret },
    });
    expect(r.errors).toEqual([]);
    const out = join(dir, "dist-tv/android");
    const bt = join(sdk, "build-tools/36.0.0");
    const unsigned = join(
      srcTauri,
      "gen/android/app/build/outputs/apk/universal/release/app-universal-release-unsigned.apk",
    );
    const aab = join(srcTauri, "gen/android/app/build/outputs/bundle/universalRelease/app-universal-release.aab");
    const keystore = join(dir, "keys/release.jks");
    expect(commands(runner.calls).slice(-3)).toEqual([
      `${bt}/zipalign -P 16 -f 4 ${unsigned} ${out}/news-more-1.2.3-aligned.apk`,
      `${bt}/apksigner sign --ks ${keystore} --ks-key-alias news --ks-pass env:TVS_ANDROID_KEYSTORE_PASSWORD ` +
        `--key-pass env:TVS_ANDROID_KEY_PASSWORD --out ${out}/news-more-1.2.3.apk ${out}/news-more-1.2.3-aligned.apk`,
      `${jdk}/bin/jarsigner -keystore ${keystore} -storepass:env TVS_ANDROID_KEYSTORE_PASSWORD -keypass:env TVS_ANDROID_KEY_PASSWORD ` +
        `-sigalg SHA256withRSA -digestalg SHA-256 -signedjar ${out}/news-more-1.2.3.aab ${aab} news`,
    ]);
    // The password is in the signing tools' environment, never on a command line.
    expect(commands(runner.calls).join("\n")).not.toContain(secret);
    const sign = runner.calls.find((c) => c.args[0] === "sign")!;
    expect(sign.options.env).toMatchObject({ TVS_ANDROID_KEYSTORE_PASSWORD: secret, TVS_ANDROID_KEY_PASSWORD: secret });
  });

  it("refuses an unknown --target and passwords in the config", async () => {
    const { dir, srcTauri } = await makeMobileApp();
    const { env } = makeAndroidSdk();
    const r = await tvs(["build", "android", "--target", "mips"], {
      runner: fakeRunner(TOOLS, mobileTools(srcTauri)),
      cwd: dir,
      env,
    });
    expect(r.errors[0]).toContain("--target mips is not a Android target");
    const bad = makeApp({ ...MOBILE, android: { signing: { keystore: "k.jks", storePassword: "x" } } });
    const c = await tvs(["build", "android"], { runner: fakeRunner(TOOLS), cwd: bad, env });
    expect(c.code).toBe(1);
    expect(c.errors[0]).toMatch(/android\.signing\.storePassword/);
  });
});

describe("tvs build ios", () => {
  it("--simulator builds an unsigned simulator app with no team", async () => {
    const { dir, srcTauri, tauri } = await makeMobileApp();
    const runner = fakeRunner(TOOLS, mobileTools(srcTauri));
    const r = await tvs(["build", "ios", "--simulator", "--skip-web"], { runner, cwd: dir });
    expect(r.errors).toEqual([]);
    expect(
      commands(runner.calls)
        .filter((c) => c.startsWith(tauri))
        .slice(-2),
    ).toEqual([
      `${tauri} ios init --ci --skip-targets-install`,
      `${tauri} ios build --target aarch64-sim --no-sign --debug --ci`,
    ]);
    expect(existsSync(join(dir, "dist-tv/ios/simulator/News & More.app/Info.plist"))).toBe(true);
  });

  it("a device build needs the team id, and exports an .ipa with it", async () => {
    const { dir, srcTauri, tauri } = await makeMobileApp();
    const none = await tvs(["build", "ios", "--skip-web"], {
      runner: fakeRunner(TOOLS, mobileTools(srcTauri)),
      cwd: dir,
    });
    expect(none.code).toBe(1);
    expect(none.errors[0]).toContain("set ios.developmentTeam in tvs.config.ts");

    const runner = fakeRunner(TOOLS, mobileTools(srcTauri));
    const r = await tvs(["build", "ios", "--skip-web"], {
      runner,
      cwd: dir,
      env: { PATH: "/usr/bin", APPLE_DEVELOPMENT_TEAM: "ABCDE12345" },
    });
    expect(r.errors).toEqual([]);
    expect(commands(runner.calls)).toContain(`${tauri} ios build --export-method app-store-connect --ci`);
    expect(existsSync(join(dir, "dist-tv/ios/News & More.ipa"))).toBe(true);
    const linux = await tvs(["build", "ios", "--simulator"], { runner: fakeRunner(TOOLS), cwd: dir, os: "linux" });
    expect(linux.errors[0]).toContain("iOS apps build only on macOS");
  });

  it("is not part of build all", async () => {
    const { dir } = await makeMobileApp();
    const r = await tvs(["build", "all", "--skip-web"], { runner: fakeRunner(TOOLS), cwd: dir });
    expect(r.lines.join("\n")).toContain("phone apps are built on their own: tvs build android");
  });
});

describe("tvs run android and ios", () => {
  const adbList = (lines: string) => (c: Call) => {
    if (c.args[0] === "devices") return { stdout: `List of devices attached\n${lines}\n` };
    if (c.command.endsWith("/emulator") && c.args[0] === "-list-avds") return { stdout: "tvs_phone\nPixel_8\n" };
    if (c.args.includes("emu")) return { stdout: "tvs_phone\nOK\n" };
  };

  it("starts the dev server and tauri android dev on the one running device", async () => {
    const { dir, srcTauri, tauri } = await makeMobileApp({
      ...MOBILE,
      mobile: { ...MOBILE.mobile, devCommand: "vite --host" },
    });
    const { env } = makeAndroidSdk();
    const runner = fakeRunner(
      TOOLS,
      mobileTools(srcTauri, adbList("emulator-5554 device product:sdk model:sdk_gphone64_arm64")),
    );
    const r = await tvs(["run", "android"], { runner, cwd: dir, env });
    expect(r.errors).toEqual([]);
    const overlay = join(dir, "dist-tv/android/tauri.dev.json");
    const dev = runner.calls.find((c) => c.command === tauri && c.args[1] === "dev")!;
    expect(dev.args).toEqual(["android", "dev", "--config", overlay]);
    expect(dev.options.env?.CI).toBe("true");
    expect(JSON.parse(readFileSync(overlay, "utf8"))).toEqual({
      build: { beforeDevCommand: { script: "vite --host", cwd: dir, wait: false } },
    });
  });

  it("names the device as the Tauri CLI knows it: a virtual device by its name", async () => {
    const { dir, srcTauri, tauri } = await makeMobileApp();
    const { env } = makeAndroidSdk();
    const two = fakeRunner(TOOLS, mobileTools(srcTauri, adbList("emulator-5554 device\nR58M123 device model:SM_G990")));
    const r = await tvs(["run", "android"], { runner: two, cwd: dir, env });
    expect(r.errors[0]).toContain(
      "More than one Android device is connected (emulator-5554, R58M123): pass --device <serial>",
    );
    const pick = fakeRunner(
      TOOLS,
      mobileTools(srcTauri, adbList("emulator-5554 device\nR58M123 device model:SM_G990")),
    );
    await tvs(["run", "android", "--device", "emulator-5554"], { runner: pick, cwd: dir, env });
    expect(pick.calls.find((c) => c.command === tauri && c.args[1] === "dev")!.args.at(-1)).toBe("tvs_phone");
    const none = fakeRunner(TOOLS, mobileTools(srcTauri, adbList("")));
    await tvs(["run", "android"], { runner: none, cwd: dir, env });
    expect(none.calls.find((c) => c.command === tauri && c.args[1] === "dev")!.args.at(-1)).toBe("tvs_phone");
  });

  it("runs on the booted iOS simulator", async () => {
    const { dir, srcTauri, tauri } = await makeMobileApp();
    const sims = JSON.stringify({
      devices: {
        "com.apple.CoreSimulator.SimRuntime.iOS-18-2": [
          { udid: "A1", name: "iPhone 16", state: "Shutdown", isAvailable: true },
          { udid: "B2", name: "iPhone 16 Pro", state: "Booted", isAvailable: true },
        ],
        "com.apple.CoreSimulator.SimRuntime.tvOS-18-2": [
          { udid: "C3", name: "Apple TV", state: "Booted", isAvailable: true },
        ],
      },
    });
    const runner = fakeRunner(
      TOOLS,
      mobileTools(srcTauri, (c) => (c.args[0] === "simctl" && c.args[1] === "list" ? { stdout: sims } : undefined)),
    );
    const r = await tvs(["run", "ios"], { runner, cwd: dir });
    expect(r.errors).toEqual([]);
    const dev = runner.calls.find((c) => c.command === tauri && c.args[1] === "dev")!;
    expect(dev.args).toEqual(["ios", "dev", "--config", join(dir, "dist-tv/ios/tauri.dev.json"), "iPhone 16 Pro"]);
  });

  it("reads adb devices -l", () => {
    expect(
      parseAdbDevices(
        "List of devices attached\nemulator-5554          device product:sdk_gphone64_arm64 model:sdk_gphone64_arm64 device:emu64a\nR58M123 unauthorized usb:1-1\n\n",
      ),
    ).toEqual([
      { id: "emulator-5554", name: "sdk gphone64 arm64", state: "device" },
      { id: "R58M123", name: undefined, state: "unauthorized" },
    ]);
  });
});

describe("the mobile config", () => {
  it("refuses bad values with the field's name", async () => {
    const cases: [Record<string, unknown>, RegExp][] = [
      [{ mobile: { identifier: "news" } }, /mobile\.identifier/],
      [{ mobile: { themeColor: "red" } }, /mobile\.themeColor/],
      [{ mobile: { orientation: "sideways" } }, /mobile\.orientation/],
      [{ android: { minSdk: 19 } }, /android\.minSdk/],
      [{ android: { release: ["ipa"] } }, /android\.release/],
      [{ ios: { developmentTeam: "team" } }, /ios\.developmentTeam/],
      [{ plugins: ["camera"] }, /plugins/],
    ];
    for (const [extra, message] of cases) {
      const dir = makeApp({ ...CONFIG, ...extra });
      const r = await tvs(["build", "android", "--skip-web"], { runner: fakeRunner(TOOLS), cwd: dir });
      expect(r.code, JSON.stringify(extra)).toBe(1);
      expect(r.errors[0]).toMatch(message);
    }
  });
});
