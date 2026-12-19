// The player with only the hls provider (@js-stack/player + ./hls): HLS (hls.js loads from a CDN at run time, not counted). It must hold
// nothing of the other providers, of ads (./ima) or of the other packages.
import { createPlayer } from "@js-stack/player";
import { hls } from "@js-stack/player/hls";

const player = createPlayer(document.body).use(hls()).load("https://example.com/live.m3u8");
player.on("error", (error) => void (document.title = error.code));
addEventListener("keydown", (e) =>
  e.key === "Enter" ? player.toggle() : player.seekBy(e.key === "ArrowLeft" ? -10 : 10),
);
