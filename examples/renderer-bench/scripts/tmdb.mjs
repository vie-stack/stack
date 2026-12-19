// Real movie images for the bench (?images=real and ?images=real-local; src/images.ts).
//
//   TMDB_API_KEY=<v4 read token or v3 key> node scripts/tmdb.mjs collect   # writes src/tmdb-images.json
//   node scripts/tmdb.mjs download                                         # public/tmdb/ (git-ignored)
//
// collect asks the TMDB API for popular and top rated movies and keeps a fixed list of 120 poster
// paths and 80 backdrop paths (src/tmdb-images.json, committed: paths only, no image and no key).
// The key is read from the environment of this run only; it is never written anywhere.
// download fetches every size the pages draw (src/images.ts: SIZES) from image.tmdb.org into
// public/tmdb/<size>/<file>, so ?images=real-local serves the same JPEGs from the bench's own
// server and the network can be told apart from decoding and uploading.
//
// This product uses the TMDB API but is not endorsed or certified by TMDB.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const list = root + "src/tmdb-images.json";
export const POSTERS = 120;
export const BACKDROPS = 80;
/** The sizes src/images.ts asks for. */
export const SIZES = { posters: ["w342", "w500"], backdrops: ["w300", "w780", "w1280"] };
const CDN = "https://image.tmdb.org/t/p/";

async function collect() {
  const key = process.env.TMDB_API_KEY;
  if (!key) throw new Error("Set TMDB_API_KEY (a v4 read token or a v3 key) for this run.");
  // A v4 read token is a JWT (three dot-separated parts); a v3 key goes in the query.
  const bearer = key.split(".").length === 3;
  const get = async (path) => {
    const url = `https://api.themoviedb.org/3${path}${bearer ? "" : `${path.includes("?") ? "&" : "?"}api_key=${key}`}`;
    const res = await fetch(url, { headers: bearer ? { Authorization: `Bearer ${key}` } : {} });
    if (!res.ok) throw new Error(`TMDB ${path.replace(/\?.*/, "")}: HTTP ${res.status}`);
    return res.json();
  };
  const posters = new Set();
  const backdrops = new Set();
  for (const kind of ["popular", "top_rated", "now_playing", "upcoming"])
    for (let page = 1; page <= 5 && (posters.size < POSTERS || backdrops.size < BACKDROPS); page++) {
      const data = await get(`/movie/${kind}?language=en-US&page=${page}`);
      for (const m of data.results) {
        if (m.poster_path && posters.size < POSTERS) posters.add(m.poster_path);
        if (m.backdrop_path && backdrops.size < BACKDROPS) backdrops.add(m.backdrop_path);
      }
    }
  const out = {
    note: "TMDB image paths (https://image.tmdb.org/t/p/<size><path>) for the bench's ?images=real. Written by scripts/tmdb.mjs collect. This product uses the TMDB API but is not endorsed or certified by TMDB.",
    collected: new Date().toISOString().slice(0, 10),
    posters: [...posters],
    backdrops: [...backdrops],
  };
  writeFileSync(list, JSON.stringify(out, null, 2) + "\n");
  console.log(`${out.posters.length} posters and ${out.backdrops.length} backdrops written to ${list}`);
}

async function download() {
  const { posters, backdrops } = JSON.parse(readFileSync(list, "utf8"));
  const jobs = [];
  for (const size of SIZES.posters) for (const p of posters) jobs.push([size, p]);
  for (const size of SIZES.backdrops) for (const p of backdrops) jobs.push([size, p]);
  let got = 0;
  let bytes = 0;
  const next = async () => {
    for (let job = jobs.shift(); job; job = jobs.shift()) {
      const [size, path] = job;
      const file = `${root}public/tmdb/${size}${path}`;
      if (existsSync(file)) continue;
      const res = await fetch(CDN + size + path);
      if (!res.ok) throw new Error(`${size}${path}: HTTP ${res.status}`);
      const buf = Buffer.from(await res.arrayBuffer());
      mkdirSync(`${root}public/tmdb/${size}`, { recursive: true });
      writeFileSync(file, buf);
      got++;
      bytes += buf.length;
    }
  };
  await Promise.all(Array.from({ length: 8 }, next));
  console.log(`${got} images (${(bytes / 1048576).toFixed(1)} MB) downloaded to ${root}public/tmdb/`);
}

const command = process.argv[2];
if (command === "collect") await collect();
else if (command === "download") await download();
else {
  console.error("Usage: node scripts/tmdb.mjs collect|download");
  process.exit(1);
}
