// The player with only the YouTube provider (@js-stack/player + ./youtube): what an app that plays
// YouTube trailers pays. It must hold nothing of the TikTok provider and nothing of the other packages.
import { createPlayer } from "@js-stack/player";
import { youtube } from "@js-stack/player/youtube";

const player = createPlayer(document.body).use(youtube()).load({ provider: "youtube", id: "dQw4w9WgXcQ" });
player.on("error", (error) => void (document.title = error.code));
addEventListener("keydown", (e) =>
  e.key === "Enter" ? player.toggle() : player.seekBy(e.key === "ArrowLeft" ? -10 : 10),
);
