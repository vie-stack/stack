// The player with only the mp4 provider (@js-stack/player + ./mp4): progressive files in a <video>. It must hold
// nothing of the other providers, of ads (./ima) or of the other packages.
import { createPlayer } from "@js-stack/player";
import { mp4 } from "@js-stack/player/mp4";

const player = createPlayer(document.body).use(mp4()).load("https://example.com/movie.mp4");
player.on("error", (error) => void (document.title = error.code));
addEventListener("keydown", (e) =>
  e.key === "Enter" ? player.toggle() : player.seekBy(e.key === "ArrowLeft" ? -10 : 10),
);
