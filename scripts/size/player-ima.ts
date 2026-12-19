// vs: plain-player-mp4
// IMA ads (./ima) over the mp4 provider: what ads add to a stream provider (the same over hls and
// shaka). The IMA SDK itself loads from Google at run time and is not counted.
import { createPlayer } from "@js-stack/player";
import { mp4 } from "@js-stack/player/mp4";
import { ima } from "@js-stack/player/ima";

const player = createPlayer(document.body)
  .use(mp4())
  .use(ima({ adTagUrl: "https://example.com/vmap.xml" }))
  .load("https://example.com/movie.mp4");
player.on("error", (error) => void (document.title = error.code));
player.on("ad", (event) => void (document.title = event.type));
addEventListener("keydown", (e) =>
  e.key === "Enter" ? player.toggle() : player.seekBy(e.key === "ArrowLeft" ? -10 : 10),
);
