// The sample app of scripts/debug-check.mjs: a small movie catalog with a deliberate bug. The cards are
// drawn on a canvas and driven by the arrow keys and OK, as on a TV; the search box and the sort menu are
// DOM.
//
// The bug: `loadDetails` keeps whatever the server answers, also a 404's `{ error }`. OK on a card whose
// details failed then reads the price of an answer that has none, in `openMovie`.
import { createRecorder } from "@js-stack/debug";
import { mountOverlay } from "@js-stack/debug/overlay";

interface Details {
  price: { amount: number; currency: string };
}

const MOVIES = ["Alien", "Blade Runner", "Dune", "Heat"];
const details: Record<string, Details> = {};
const canvas = document.querySelector("canvas") as HTMLCanvasElement;
const status = document.querySelector("#status") as HTMLElement;
let selected = 0;

function draw() {
  const g = canvas.getContext("2d")!;
  g.fillStyle = "#101418";
  g.fillRect(0, 0, canvas.width, canvas.height);
  MOVIES.forEach((title, i) => {
    g.fillStyle = i === selected ? "#2f81f7" : "#30363d";
    g.fillRect(20 + i * 150, 20, 140, 200);
    g.fillStyle = "#fff";
    g.fillText(title, 30 + i * 150, 120);
  });
}

async function loadDetails(title: string) {
  const answer = await fetch(`/api/movies/${encodeURIComponent(title)}?session_token=s3cr3t-of-the-user`);
  details[title] = (await answer.json()) as Details;
  console.log("details loaded", title, details[title]);
}

function openMovie(title: string) {
  history.pushState(null, "", `/movie/${encodeURIComponent(title)}`);
  const { price } = details[title]!;
  status.textContent = `${title}: ${price.amount.toFixed(2)} ${price.currency}`;
}

function select(index: number) {
  selected = Math.max(0, Math.min(MOVIES.length - 1, index));
  draw();
  const title = MOVIES[selected]!;
  if (!details[title]) void loadDetails(title);
}

const card = () => ({
  component: "MovieCard",
  label: MOVIES[selected],
  path: `Home > Catalog > MovieCard ${selected}`,
});

const recorder = createRecorder({
  app: { name: "Movie catalog", version: "1.4.2", commit: "0f3c2a1" },
  keepLast: { seconds: 60 },
  sources: [
    {
      name: "catalog",
      describeTarget: ({ kind, element }) => (kind === "key" && element === document.body ? card() : undefined),
      getState: () => ({ selected, movies: MOVIES, details }),
    },
  ],
  screenshot: () => canvas,
});
recorder.start();
mountOverlay(recorder, { send: { url: new URLSearchParams(location.search).get("receiver")! } });

window.addEventListener("keydown", (e) => {
  if (e.target !== document.body) return;
  if (e.key === "ArrowRight") select(selected + 1);
  if (e.key === "ArrowLeft") select(selected - 1);
  if (e.key === "Enter") openMovie(MOVIES[selected]!);
});
select(0);
Object.assign(window, { recorder });
