// @vitest-environment node
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test } from "vitest";
import { main, startReceiver, type Receiver, type ReceiverOptions } from "@js-stack/debug/node";
import { recording } from "./fixtures";

let dir: string;
let receiver: Receiver | undefined;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "debug-"));
});
afterEach(async () => {
  if (receiver) await receiver.close();
  receiver = undefined;
  rmSync(dir, { recursive: true, force: true });
});

const start = async (options: ReceiverOptions = {}) =>
  (receiver = await startReceiver({ out: join(dir, "out"), port: 0, ...options }));

interface Answer {
  status: number;
  headers: Record<string, unknown>;
  body: { code?: string; message?: string; folder?: string; token?: string };
}

// node:http, not fetch: it sends any Host and Origin.
function send(path: string, body: unknown, headers: Record<string, string> = {}, method = "POST"): Promise<Answer> {
  const text = typeof body === "string" ? body : JSON.stringify(body);
  return new Promise((resolve, reject) => {
    const req = request(
      `http://127.0.0.1:${new URL(receiver!.urls[0]!).port}/js-stack-debug/${path}`,
      { method, headers: { "content-type": "application/json", ...headers } },
      (res) => {
        let out = "";
        res.on("data", (c) => (out += c));
        res.on("end", () =>
          resolve({ status: res.statusCode!, headers: res.headers, body: out ? JSON.parse(out) : {} }),
        );
      },
    );
    req.on("error", reject);
    // Node sends a body of OPTIONS or GET without its length: such a request has none here.
    req.end(method === "POST" ? text : undefined);
  });
}

const sample = recording([{ t: 5, type: "bug", note: "here" }], {
  app: { name: "../../evil", version: "/etc" },
  screenshot: { t: 5, data: "data:image/png;base64,iVBORw0K" },
});

test("writes the report, the recording and the picture under a name of its own, for the owner only", async () => {
  await start();
  const { status, body } = await send("report", sample, { origin: "http://localhost:5173" });
  expect(status).toBe(201);
  const out = join(dir, "out");
  expect(readdirSync(dir)).toEqual(["out"]);
  expect(body.folder!.startsWith(out)).toBe(true);
  expect(body.folder!.slice(out.length + 1)).toMatch(/^\d{4}-\d\d-\d\d-\d\d-\d\d-\d\d-[0-9a-f]{6}$/);
  expect(readdirSync(body.folder!).sort()).toEqual(["recording.json", "report.md", "screenshot.png"]);
  expect(readFileSync(join(body.folder!, "report.md"), "utf8")).toContain("What the person says** (0:00.005): here");
  const kept = JSON.parse(readFileSync(join(body.folder!, "recording.json"), "utf8"));
  expect(kept.screenshot).toEqual({ t: 5, file: "screenshot.png" });
  expect(statSync(join(body.folder!, "report.md")).mode & 0o077).toBe(0);
  expect(readFileSync(join(out, ".gitignore"), "utf8")).toBe("*\n");
});

test("on this computer only: refuses other websites, names that point here, and forms", async () => {
  await start({ allowOrigins: ["https://dev.shop.test"] });
  const cases: Array<[Record<string, string>, number]> = [
    [{ origin: "https://evil.test" }, 403],
    [{ origin: "null" }, 403],
    [{ origin: "http://localhost.evil.test" }, 403],
    [{ host: "evil.test:4488" }, 403],
    [{ "content-type": "text/plain" }, 415],
    [{ origin: "https://dev.shop.test" }, 201],
    [{ origin: "http://127.0.0.1:3000" }, 201],
    [{ origin: "tauri://localhost" }, 201],
    [{}, 201],
  ];
  for (const [headers, status] of cases)
    expect([headers, (await send("report", sample, headers)).status]).toEqual([headers, status]);
  expect((await send("pair", { code: "1" })).status).toBe(404);
  const refused = await send("report", sample, { origin: "https://evil.test" }, "OPTIONS");
  expect(refused.headers).not.toHaveProperty("access-control-allow-origin");
  const asked = await send("report", "", { origin: "http://localhost:3000" }, "OPTIONS");
  expect(asked.status).toBe(204);
  expect(asked.headers["access-control-allow-origin"]).toBe("http://localhost:3000");
});

test("serves nothing", async () => {
  await start();
  expect((await send("report", "", {}, "GET")).status).toBe(405);
  expect((await send("../../etc/passwd", "", {}, "GET")).status).toBe(404);
});

test("on the network: a code works once, for one device", async () => {
  const codes: string[] = [];
  const { code } = await start({ lan: true, onCode: (c) => codes.push(c) });
  expect(code).toMatch(/^\d{6}$/);
  expect(await send("report", sample)).toMatchObject({ status: 401, body: { code: "NEEDS_CODE" } });
  expect(await send("report", sample, { "x-debug-token": "" })).toMatchObject({ status: 401 });
  expect(await send("pair", { code: code === "000000" ? "000001" : "000000" })).toMatchObject({
    status: 403,
    body: { code: "BAD_CODE" },
  });
  const { body } = await send("pair", { code });
  expect(await send("report", sample, { "x-debug-token": body.token! })).toMatchObject({ status: 201 });
  expect(codes).toHaveLength(2);
  if (codes[1] !== code) expect(await send("pair", { code })).toMatchObject({ body: { code: "BAD_CODE" } });
  expect(receiver!.code).toBe(codes[1]);
});

test("on the network: guessing ends after 20 wrong codes, also for the right one", async () => {
  await start({ lan: true });
  for (let i = 0; i < 20; i++) await send("pair", { code: "wrong" });
  expect(await send("pair", { code: receiver!.code })).toMatchObject({ status: 429 });
});

test("limits the size and the number of reports, and refuses what is not a recording", async () => {
  await start({ maxBytes: 2000, maxReports: 1 });
  expect(await send("report", "x".repeat(3000000))).toMatchObject({ status: 413, body: { code: "TOO_LARGE" } });
  // Without a length up front, it is counted as it comes.
  expect(await send("report", "x".repeat(300000), { "transfer-encoding": "chunked" })).toMatchObject({ status: 413 });
  expect(await send("report", "{")).toMatchObject({ status: 400, body: { code: "BAD_RECORDING" } });
  for (const bad of ["null", "[]", '{"format":"js-stack-debug","version":1,"events":[null]}'])
    expect(await send("report", bad)).toMatchObject({ status: 400, body: { code: "BAD_RECORDING" } });
  expect(readdirSync(dir)).toEqual([]);
  expect((await send("report", sample)).status).toBe(201);
  expect(await send("report", sample)).toMatchObject({ status: 429 });
});

test("the CLI receives, and writes a report again with another limit", async () => {
  const lines: string[] = [];
  let done: Promise<number> | undefined;
  const running = await new Promise<Receiver>((onReceiver) => {
    done = main(["receive", "--out", join(dir, "cli"), "--port", "0"], { log: (text) => lines.push(text), onReceiver });
  });
  receiver = running;
  const { body } = await send("report", sample);
  await running.close();
  expect(await done).toBe(0);
  receiver = undefined;
  expect(lines.join("\n")).toContain(`New report: ${join(body.folder!, "report.md")}`);
  const file = join(body.folder!, "recording.json");
  expect(await main(["report", file, "--out", join(dir, "again.md")])).toBe(0);
  expect(readFileSync(join(dir, "again.md"), "utf8")).toContain("# Bug report");
  await expect(main(["nope"])).rejects.toThrow('There is no command "nope"');
  await expect(main(["receive", "--port", "x"])).rejects.toThrow("--port takes a whole number");
});
