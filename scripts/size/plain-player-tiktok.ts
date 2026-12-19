// The player with only the TikTok provider (@js-stack/player + ./tiktok). It must hold nothing of
// the YouTube provider and nothing of the other packages.
import { createPlayer } from "@js-stack/player";
import { tiktok } from "@js-stack/player/tiktok";

const player = createPlayer(document.body).use(tiktok()).load("https://www.tiktok.com/@a/video/1");
player.on("error", (error) => void (document.title = error.code));
addEventListener("keydown", (e) =>
  e.key === "Enter" ? player.toggle() : player.seekBy(e.key === "ArrowLeft" ? -10 : 10),
);
