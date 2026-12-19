// The player with only the shaka provider (@js-stack/player + ./shaka): DASH and HLS with Shaka (Shaka Player loads from a CDN at run time, not counted). It must hold
// nothing of the other providers, of ads (./ima) or of the other packages.
import { createPlayer } from "@js-stack/player";
import { shaka } from "@js-stack/player/shaka";

const player = createPlayer(document.body).use(shaka()).load("https://example.com/movie.mpd");
player.on("error", (error) => void (document.title = error.code));
addEventListener("keydown", (e) =>
  e.key === "Enter" ? player.toggle() : player.seekBy(e.key === "ArrowLeft" ? -10 : 10),
);
