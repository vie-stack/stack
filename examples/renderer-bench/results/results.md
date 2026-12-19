Headless Chrome 158.0.8127.109, darwin arm64, GPU: ANGLE (Apple, ANGLE Metal Renderer: Apple M2, Unspecified Version). Canvas 1920x1080, median of 5 runs. Images: generated.

| Renderer                             | CPU | fps avg | fps 1% low | dropped | frame p95 (ms) | rAF work avg / p95 (ms) | key handler avg / max (ms) | draw calls / frame (max) | textures (MB) | JS heap (MB) | first frame (ms) |
| ------------------------------------ | --- | ------- | ---------- | ------- | -------------- | ----------------------- | -------------------------- | ------------------------ | ------------- | ------------ | ---------------- |
| @js-stack/renderer                   | 1x  | 60.0    | 59.5       | 0       | 16.7           | 0.34 / 0.80             | 0.55 / 2.6                 | 13.2 (15)                | 53.8          | 3.3          | 48               |
| @js-stack/renderer                   | 4x  | 60.0    | 59.5       | 0       | 16.7           | 0.13 / 0.70             | 0.23 / 2.4                 | 13.2 (15)                | 53.8          | 3.3          | 122              |
| @js-stack/renderer, no virtual rails | 1x  | 60.0    | 59.5       | 0       | 16.7           | 0.33 / 0.80             | 0.26 / 2.3                 | 12.6 (15)                | 37.8          | 3.4          | 45               |
| @js-stack/renderer, no virtual rails | 4x  | 60.0    | 59.5       | 0       | 16.7           | 0.17 / 0.90             | 0.11 / 2.2                 | 12.9 (15)                | 37.8          | 3.4          | 125              |
| @solidtv/renderer                    | 1x  | 60.0    | 59.5       | 0       | 16.7           | 0.27 / 0.70             | 0.19 / 1.8                 | 42.4 (66)                | 58.3          | 4.2          | 78               |
| @solidtv/renderer                    | 4x  | 60.0    | 59.5       | 0       | 16.7           | 0.11 / 0.60             | 0.07 / 1.2                 | 42.4 (66)                | 58.3          | 4.1          | 166              |
| @lightningjs/renderer                | 1x  | 60.0    | 59.5       | 0       | 16.7           | 0.24 / 0.60             | 0.08 / 0.5                 | 64.7 (97)                | 56.1          | 5.2          | 137              |
| @lightningjs/renderer                | 4x  | 60.0    | 59.5       | 0       | 16.7           | 1.05 / 2.80             | 0.23 / 3.2                 | 64.6 (97)                | 56.1          | 5.2          | 195              |

| App       | JavaScript (min) | gzip     | by chunk (gzip)                                                                                      |
| --------- | ---------------- | -------- | ---------------------------------------------------------------------------------------------------- |
| viestack  | 149.5 KB         | 59.2 KB  | viestack 5.2, data 6.1, viestack-renderer 20.4, solid 15.4, helpers 0.4, run 8.4, viestack-focus 3.3 |
| solidtv   | 338.5 KB         | 114.9 KB | solidtv 4.7, data 6.1, solidtv-solid 16.2, solid 15.4, helpers 0.4, solidtv-renderer 63.7, run 8.4   |
| lightning | 267.4 KB         | 77.6 KB  | lightning 3.2, data 6.1, run 8.4, lightning-renderer 59.4, helpers 0.4                               |

Main thread at 4x, viestack (busy 300 of 10309 ms, median of 300): (program) 38.3%, viestack-renderer 28.1%, bench harness and scene data 7.6%, texSubImage2D 5.7%, (garbage collector) 3.7%, requestAnimationFrame 3%, solid 2.5%, fillText 1.7%

Main thread at 4x, viestack-all (busy 289 of 10290 ms, median of 289): (program) 43%, viestack-renderer 29.4%, texSubImage2D 8.3%, bench harness and scene data 3.9%, (garbage collector) 2.9%, requestAnimationFrame 2%, fillText 1.7%, solid 1.1%

Main thread at 4x, solidtv (busy 251 of 10287 ms, median of 251): (program) 33.9%, solidtv-renderer 32.2%, bench harness and scene data 7.4%, solidtv-solid 5.3%, texImage2D 4.7%, requestAnimationFrame 3.5%, solid 2%, bindTexture 1.9%

Main thread at 4x, lightning (busy 1323 of 10344 ms, median of 1041 / 1078 / 1323 / 1562 / 1844): lightning-renderer 51.3%, (program) 22.8%, run 5.4%, (garbage collector) 4.7%, texImage2D 2.7%, disableVertexAttribArray 1.4%, helpers 1.4%, bufferData 1.1%
