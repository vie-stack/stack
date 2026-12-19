import { gunzipSync } from "node:zlib";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  activeProfile,
  ar,
  packIpk,
  parseAresDevices,
  parseSdbDevices,
  parseSimctlDevices,
  placeholderPng,
  tar,
  tizenAppId,
  tizenConfigXml,
  webosAppInfo,
} from "@vie-stack/cli/node";
import type { TvsConfig } from "@vie-stack/cli";

const config: TvsConfig = {
  id: "com.example.news",
  name: "News & <More>",
  version: "1.2.3",
  description: "Daily news",
  vendor: "Example",
  tizen: { packageId: "AbCdE12345", privileges: ["http://tizen.org/privilege/tv.inputdevice"] },
};

describe("tizenConfigXml", () => {
  it("writes the widget with the app id, version, name and privileges", () => {
    const text = tizenConfigXml(config);
    expect(text).toMatch(/^<\?xml version="1.0" encoding="UTF-8"\?>\n<widget /);
    expect(text).toContain('id="http://com.example.news" version="1.2.3" viewmodes="maximized"');
    expect(text).toContain('<tizen:application id="AbCdE12345.NewsMore" package="AbCdE12345" required_version="2.3"/>');
    expect(text).toContain("<name>News &amp; &lt;More&gt;</name>");
    expect(text).toContain('<content src="index.html"/>');
    expect(text).toContain('<icon src="icon.png"/>');
    expect(text).toContain("<description>Daily news</description>");
    expect(text).toContain('<access origin="*" subdomains="true"/>');
    expect(text).toContain('<tizen:privilege name="http://tizen.org/privilege/internet"/>');
    expect(text).toContain('<tizen:privilege name="http://tizen.org/privilege/tv.inputdevice"/>');
    expect(text).toContain('<tizen:profile name="tv-samsung"/>');
    expect(text.trim().endsWith("</widget>")).toBe(true);
  });

  it("takes appName, widgetId, access, requiredVersion and the entry page", () => {
    const text = tizenConfigXml({
      ...config,
      web: { entry: "tv.html" },
      tizen: {
        packageId: "AbCdE12345",
        appName: "News",
        widgetId: "https://example.com/news",
        access: ["https://api.example.com"],
        requiredVersion: "6.0",
        privileges: ["http://tizen.org/privilege/internet"],
      },
    });
    expect(text).toContain('id="AbCdE12345.News" package="AbCdE12345" required_version="6.0"');
    expect(text).toContain('id="https://example.com/news"');
    expect(text).toContain('<access origin="https://api.example.com" subdomains="true"/>');
    expect(text).toContain('<content src="tv.html"/>');
    expect(text.match(/privilege\/internet/g)).toHaveLength(1);
    expect(tizenAppId({ ...config, tizen: { packageId: "AbCdE12345", appName: "News" } })).toBe("AbCdE12345.News");
  });

  it("asks for the tizen section when it is missing", () => {
    expect(() => tizenConfigXml({ id: "com.a.b", name: "A", version: "1.0.0" })).toThrow(/tizen section/);
  });
});

describe("webosAppInfo", () => {
  it("fills appinfo.json from the config", () => {
    expect(webosAppInfo(config)).toEqual({
      id: "com.example.news",
      version: "1.2.3",
      vendor: "Example",
      type: "web",
      main: "index.html",
      title: "News & <More>",
      icon: "icon.png",
      resolution: "1920x1080",
      // The app handles Back (461) itself; webOS does not go back in the page's history as well.
      disableBackHistoryAPI: true,
    });
  });

  it("takes the webos settings, and appinfo overrides the rest", () => {
    const info = webosAppInfo({
      ...config,
      id: "com.Example.News",
      webos: {
        vendor: "LG partner",
        largeIcon: "large.png",
        disableBackHistoryAPI: false,
        appinfo: { resolution: "1280x720", splashBackground: "splash.png" },
      },
    });
    expect(info).toMatchObject({
      id: "com.example.news",
      vendor: "LG partner",
      largeIcon: "largeIcon.png",
      disableBackHistoryAPI: false,
      resolution: "1280x720",
      splashBackground: "splash.png",
    });
  });
});

// A small tar reader, to check what tar() wrote.
function untar(data: Buffer): { path: string; type: string; mode: number; body: Buffer }[] {
  const out = [];
  for (let at = 0; at + 512 <= data.length;) {
    const header = data.subarray(at, at + 512);
    if (header.every((b) => b === 0)) break;
    const str = (from: number, len: number) => header.toString("utf8", from, from + len).replace(/\0.*$/s, "");
    const size = parseInt(str(124, 12), 8);
    const prefix = str(345, 155);
    let sum = 0;
    for (let i = 0; i < 512; i++) sum += i >= 148 && i < 156 ? 32 : header[i];
    expect(parseInt(str(148, 8), 8)).toBe(sum);
    expect(str(257, 6)).toBe("ustar");
    out.push({
      path: (prefix ? prefix + "/" : "") + str(0, 100),
      type: str(156, 1),
      mode: parseInt(str(100, 8), 8),
      body: data.subarray(at + 512, at + 512 + size),
    });
    at += 512 + Math.ceil(size / 512) * 512;
  }
  return out;
}

function unar(data: Buffer): Record<string, Buffer> {
  expect(data.toString("ascii", 0, 8)).toBe("!<arch>\n");
  const out: Record<string, Buffer> = {};
  for (let at = 8; at < data.length;) {
    const name = data.toString("ascii", at, at + 16).trim();
    const size = Number(data.toString("ascii", at + 48, at + 58).trim());
    expect(data.toString("ascii", at + 58, at + 60)).toBe("`\n");
    out[name] = data.subarray(at + 60, at + 60 + size);
    at += 60 + size + (size % 2);
  }
  return out;
}

describe("tar and ar", () => {
  it("round-trip files, folders and long paths", () => {
    const long = "a/".repeat(60) + "file.txt";
    const entries = untar(
      tar([
        { path: "dir/" },
        { path: "dir/x.txt", data: Buffer.from("hello") },
        { path: long, data: Buffer.from("1") },
      ]),
    );
    expect(entries.map((e) => [e.path, e.type])).toEqual([
      ["dir/", "5"],
      ["dir/x.txt", "0"],
      [long, "0"],
    ]);
    expect(entries[0].mode).toBe(0o755);
    expect(entries[1].body.toString()).toBe("hello");
  });

  it("pads odd members in ar", () => {
    const members = unar(
      ar([
        { name: "a", data: Buffer.from("odd") },
        { name: "b", data: Buffer.from("even") },
      ]),
    );
    expect(members.a.toString()).toBe("odd");
    expect(members.b.toString()).toBe("even");
  });
});

describe("packIpk", () => {
  it("writes the layout of the webOS CLI", () => {
    const dir = mkdtempSync(join(tmpdir(), "tvs-ipk-"));
    mkdirSync(join(dir, "assets"));
    writeFileSync(join(dir, "appinfo.json"), "{}");
    writeFileSync(join(dir, "index.html"), "<html></html>");
    writeFileSync(join(dir, "assets/app.js"), "1");
    const members = unar(packIpk(dir, { id: "com.example.news", version: "1.2.3" }));
    expect(Object.keys(members)).toEqual(["debian-binary", "control.tar.gz", "data.tar.gz"]);
    expect(members["debian-binary"].toString()).toBe("2.0\n");
    const control = untar(gunzipSync(members["control.tar.gz"]));
    expect(control.map((e) => e.path)).toEqual(["control"]);
    const text = control[0].body.toString();
    expect(text).toContain("Package: com.example.news\nVersion: 1.2.3\n");
    expect(text).toContain("Architecture: all\n");
    expect(text).toContain("webOS-Package-Format-Version: 2\n");
    const data = untar(gunzipSync(members["data.tar.gz"]));
    const paths = data.map((e) => e.path);
    expect(paths).toContain("usr/palm/applications/com.example.news/");
    expect(paths).toContain("usr/palm/applications/com.example.news/assets/");
    expect(paths).toContain("usr/palm/applications/com.example.news/assets/app.js");
    expect(paths).toContain("usr/palm/applications/com.example.news/index.html");
    // Folders come before the files in them.
    expect(paths.indexOf("usr/palm/applications/com.example.news/assets/")).toBeLessThan(
      paths.indexOf("usr/palm/applications/com.example.news/assets/app.js"),
    );
    const info = data.find((e) => e.path === "usr/palm/packages/com.example.news/packageinfo.json");
    expect(JSON.parse(info!.body.toString())).toEqual({
      id: "com.example.news",
      version: "1.2.3",
      app: "com.example.news",
    });
  });
});

describe("placeholderPng", () => {
  it("is a PNG of the asked size", () => {
    const png = placeholderPng(80);
    expect(png.subarray(1, 4).toString("ascii")).toBe("PNG");
    expect(png.readUInt32BE(16)).toBe(80);
    expect(png.readUInt32BE(20)).toBe(80);
  });
});

describe("device lists", () => {
  it("reads sdb devices", () => {
    const out =
      "List of devices attached \n192.168.0.5:26101      device          UA43TU8000\nemulator-26101   offline   T-samsung-6.0-x86\n";
    expect(parseSdbDevices(out)).toEqual([
      { id: "192.168.0.5:26101", state: "device", name: "UA43TU8000" },
      { id: "emulator-26101", state: "offline", name: "T-samsung-6.0-x86" },
    ]);
    expect(parseSdbDevices("List of devices attached\n")).toEqual([]);
  });

  it("reads ares-setup-device --list", () => {
    const out = [
      "name               deviceinfo                 connection  profile",
      "-----------------  -------------------------  ----------  -------",
      "emulator (default) developer@127.0.0.1:6622   ssh         tv",
      "livingroom         prisoner@192.168.0.10:9922 ssh         tv",
    ].join("\n");
    expect(parseAresDevices(out)).toEqual([
      { id: "emulator", name: "developer@127.0.0.1:6622", isDefault: true },
      { id: "livingroom", name: "prisoner@192.168.0.10:9922", isDefault: false },
    ]);
  });

  it("reads the Apple TV simulators of simctl", () => {
    const json = JSON.stringify({
      devices: {
        "com.apple.CoreSimulator.SimRuntime.tvOS-26-0": [
          { udid: "U1", name: "Apple TV 4K (3rd generation)", state: "Shutdown" },
        ],
        "com.apple.CoreSimulator.SimRuntime.iOS-26-0": [{ udid: "U2", name: "iPhone 17", state: "Booted" }],
      },
    });
    expect(parseSimctlDevices(json)).toEqual([
      { id: "U1", name: "Apple TV 4K (3rd generation) (tvOS 26.0)", state: "Shutdown" },
    ]);
    expect(parseSimctlDevices("not json")).toEqual([]);
  });

  it("reads the active Tizen profile", () => {
    expect(activeProfile('<profiles active="tv" version="3.1"><profile name="tv">')).toBe("tv");
    expect(activeProfile('<profiles active="" version="3.1">')).toBeUndefined();
  });
});
