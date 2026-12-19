Headless Chrome 158.0.8127.109, darwin arm64, median of 5 runs.

| Focus                       | CPU | taps: latency p50 / p95 / max (ms) | held: latency p50 / p95 / max (ms) | held: moves / presses | held: dropped frames | held: coalesced moves | held: last move to frame (ms) | ends where it should | engine JS per move avg / p95 / max (ms) |
| --------------------------- | --- | ---------------------------------- | ---------------------------------- | --------------------- | -------------------- | --------------------- | ----------------------------- | -------------------- | --------------------------------------- |
| @vie-stack/focus            | 1x  | 11.9 / 19.8 / 23.5                 | 12.2 / 20 / 30.6                   | 49 / 73               | 0                    | 0                     | 16.2 / 10.1 / 8.9 / 20.3      | yes                  | 0.24 / 0.5 / 2.2                        |
| @vie-stack/focus + ./repeat | 1x  | 12.3 / 20.4 / 23.5                 | 13.2 / 19.6 / 33.8                 | 49 / 73               | 0                    | 0                     | 6.1 / 13.2 / 8 / 33.2         | yes                  | 0.21 / 0.5 / 2.9                        |
| @solidtv/solid              | 1x  | 11.4 / 19.9 / 23                   | 13.2 / 17.5 / 19.9                 | 49 / 73               | 0                    | 0                     | 14.2 / 10 / 17.3 / 15.6       | yes                  | 0.5 / 0.9 / 1.5                         |
| @vie-stack/focus            | 6x  | 9.5 / 17.7 / 22.4                  | 10.7 / 18.1 / 25.7                 | 49 / 73               | 0                    | 0                     | 8.9 / 10.4 / 10.8 / 25.7      | yes                  | 0.15 / 0.6 / 2.7                        |
| @vie-stack/focus + ./repeat | 6x  | 9.7 / 16.8 / 20.6                  | 6.8 / 15.3 / 26.8                  | 49 / 73               | 0                    | 0                     | 6.4 / 6.8 / 14.5 / 23.4       | yes                  | 0.2 / 0.8 / 3                           |
| @solidtv/solid              | 6x  | 9.3 / 18.4 / 21.2                  | 14.4 / 17.3 / 18.2                 | 49 / 73               | 0                    | 0                     | 10.1 / 6.8 / 7.4 / 12.8       | yes                  | 0.4 / 1.3 / 4.6                         |

Where a tap's latency goes, p50 / p95 of each part (ms; the parts add up to each key's latency).

| Focus                       | CPU | key due to handler | key JS (focus, app, Solid) | to the frame's start | frame start to draw call |
| --------------------------- | --- | ------------------ | -------------------------- | -------------------- | ------------------------ |
| @vie-stack/focus            | 1x  | 2 / 4.7            | 0.5 / 1                    | 8.6 / 17.3           | 0.2 / 0.4                |
| @vie-stack/focus + ./repeat | 1x  | 2.2 / 5.1          | 0.5 / 1.1                  | 10 / 17.2            | 0.2 / 0.4                |
| @solidtv/solid              | 1x  | 1.6 / 4.4          | 0.7 / 1                    | 8.1 / 17.1           | 0.2 / 0.3                |
| @vie-stack/focus            | 6x  | 0.3 / 1.3          | 0.2 / 1.4                  | 8.3 / 16.4           | 0.1 / 0.7                |
| @vie-stack/focus + ./repeat | 6x  | 0.3 / 1.4          | 0.3 / 1.1                  | 8.2 / 15.8           | 0.1 / 0.7                |
| @solidtv/solid              | 6x  | 0.3 / 1.4          | 0.3 / 1.3                  | 8.7 / 16.6           | 0 / 0.5                  |
