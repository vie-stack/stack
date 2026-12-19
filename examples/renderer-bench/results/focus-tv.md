On the TV (Mozilla/5.0 (SMART-TV; LINUX; Tizen 5.5) AppleWebKit/537.36 (KHTML, like Gecko) 69.0.3497.106/5.5 TV Safari/537.36), median of 3 launches.

| Focus                       | CPU | taps: latency p50 / p95 / max (ms) | held: latency p50 / p95 / max (ms) | held: moves / presses | held: dropped frames | held: coalesced moves | held: last move to frame (ms) | ends where it should | engine JS per move avg / p95 / max (ms) |
| --------------------------- | --- | ---------------------------------- | ---------------------------------- | --------------------- | -------------------- | --------------------- | ----------------------------- | -------------------- | --------------------------------------- |
| @vie-stack/focus            | TV  | 10.9 / 17.6 / 21.5                 | 14.1 / 21.6 / 39.5                 | 49 / 73               | 5                    | 0                     | 10.3 / 17.8 / 5.6 / 20.8      | yes                  | 0.97 / 1.5 / 11.2                       |
| @vie-stack/focus + ./repeat | TV  | 9.7 / 17.8 / 31.4                  | 12 / 21.6 / 39.6                   | 49 / 73               | 7                    | 0                     | 11.9 / 19.5 / 9.9 / 14.9      | yes                  | 1 / 1.8 / 4.9                           |
| @solidtv/solid              | TV  | 10.9 / 17.6 / 23.5                 | 12.7 / 25.6 / 30.9                 | 49 / 73               | 19                   | 0                     | 3.3 / 13.6 / 7.3 / 20         | yes                  | 1.99 / 3 / 14.3                         |

Where a tap's latency goes, p50 / p95 of each part (ms; the parts add up to each key's latency).

| Focus                       | CPU | key due to handler | key JS (focus, app, Solid) | to the frame's start | frame start to draw call |
| --------------------------- | --- | ------------------ | -------------------------- | -------------------- | ------------------------ |
| @vie-stack/focus            | TV  | 0 / 1.1            | 1.6 / 3.7                  | 7.5 / 14.4           | 0.8 / 2.6                |
| @vie-stack/focus + ./repeat | TV  | 0 / 1.1            | 1.7 / 3.6                  | 7.1 / 14.1           | 0.8 / 2.6                |
| @solidtv/solid              | TV  | 0 / 1.4            | 1.8 / 3.4                  | 7.5 / 13.7           | 0.7 / 1.4                |
