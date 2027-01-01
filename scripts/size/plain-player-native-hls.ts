// The player with only the native-hls provider (@js-stack/player + ./native-hls): HLS with the platform's own player and a
// start bitrate on webOS. It must hold nothing of the other providers (./hls and its script loader included), of ads (./ima)
// or of the other packages.
import { createPlayer } from "@js-stack/player";
import { nativeHls } from "@js-stack/player/native-hls";

const player = createPlayer(document.body)
  .use(nativeHls({ startBitrate: 2240000 }))
  .load("https://example.com/live.m3u8");
player.on("error", (error) => void (document.title = error.code));
addEventListener("keydown", (e) =>
  e.key === "Enter" ? player.toggle() : player.seekBy(e.key === "ArrowLeft" ? -10 : 10),
);
