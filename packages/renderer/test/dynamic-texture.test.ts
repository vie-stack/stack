import { createSignal, flush as flushSolid } from "solid-js";
import { afterEach, describe, expect, test, vi } from "vitest";
import * as root from "@js-stack/renderer";
import { createDynamicTexture, type DynamicTextureSource } from "@js-stack/renderer/dynamic-texture";
import { resize } from "@js-stack/renderer/resize";
import { createElement, effect, render, setProp } from "@js-stack/renderer/solid";
import type { JSX as RendererJSX } from "@js-stack/renderer/solid/jsx-runtime";
import { fakeImages, fakeRenderer } from "./fake-gl";

const globals = ["XMLHttpRequest", "createImageBitmap", "self"];
afterEach(() => {
  vi.unstubAllGlobals();
  for (const g of globals) delete (globalThis as Record<string, unknown>)[g];
});

function stubTextCanvas() {
  const rasters: { text: string; font: string }[] = [];
  const ctx = {
    font: "",
    fillStyle: "",
    textBaseline: "alphabetic",
    measureText: (text: string) => ({ width: text.length * 10, actualBoundingBoxAscent: 18 }),
    clearRect() {},
    fillText(text: string) {
      rasters.push({ text, font: ctx.font });
    },
  };
  const canvas = { width: 0, height: 0, getContext: () => ctx };
  vi.stubGlobal("document", { createElement: () => canvas });
  return rasters;
}

function fakeImageEl(naturalWidth: number, naturalHeight: number, complete: boolean): HTMLImageElement {
  return { naturalWidth, naturalHeight, complete, width: 0, height: 0 } as unknown as HTMLImageElement;
}

function fakeCanvas(width: number, height: number): HTMLCanvasElement {
  return { width, height } as unknown as HTMLCanvasElement;
}

function fakeBitmap(width: number, height: number): ImageBitmap {
  return { width, height, close() {} } as unknown as ImageBitmap;
}

function fakeVideo(videoWidth: number, videoHeight: number, readyState: number): HTMLVideoElement {
  return { videoWidth, videoHeight, readyState, width: 0, height: 0 } as unknown as HTMLVideoElement;
}

describe("DynamicTexture", () => {
  test("creates a WebGL1 NPOT-safe texture and uploads on first frame without URL probing", () => {
    const { renderer, drawn, gl } = fakeRenderer();
    const src = fakeCanvas(854, 480); // NPOT 480p
    const tex = createDynamicTexture(src);
    const node = renderer.createNode({ x: 10, y: 20, w: 427, h: 240, texture: tex });
    renderer.root.insert(node);
    renderer.flush();

    expect(tex.width).toBe(854);
    expect(tex.height).toBe(480);
    expect(gl.createdTextures).toHaveLength(1);
    expect(gl.liveTextures.size).toBe(1);
    expect(gl.texParams.get(gl.createdTextures[0]!)).toEqual({
      TEXTURE_MIN_FILTER: "LINEAR",
      TEXTURE_MAG_FILTER: "LINEAR",
      TEXTURE_WRAP_S: "CLAMP_TO_EDGE",
      TEXTURE_WRAP_T: "CLAMP_TO_EDGE",
    });
    // Initial upload uses 6-arg texImage2D directly with the source (no dummy null allocation).
    expect(gl.texImage2D).toHaveLength(1);
    expect(gl.texImage2D[0]!.args).toHaveLength(6);
    expect(gl.texImage2D[0]!.args[5]).toBe(src);
    expect(gl.texSubImage2D).toHaveLength(0);
    expect(renderer.stats.imageBytes).toBe(854 * 480 * 4);
    expect(renderer.stats.textureBytes).toBe(854 * 480 * 4);
    expect(drawn()).toHaveLength(1);
    expect([drawn()[0]!.x0, drawn()[0]!.y0, drawn()[0]!.x1, drawn()[0]!.y1]).toEqual([10, 20, 437, 260]);
  });

  test("same-size 60 fps updates upload in place with texSubImage2D and zero draw-order rebuilds", () => {
    const { renderer, gl } = fakeRenderer();
    const canvas = fakeCanvas(1280, 720);
    const tex = createDynamicTexture(canvas);
    const node = renderer.createNode({ w: 960, h: 540, texture: tex, radius: 8 });
    renderer.root.insert(node);
    renderer.flush();

    expect(gl.texImage2D).toHaveLength(1);
    const vUploadsAfterInit = gl.vertexUploads;
    const iUploadsAfterInit = gl.indexUploads;

    // Simulate 10 consecutive frames via update() and invalidate().
    for (let i = 0; i < 10; i++) {
      if (i % 2 === 0) tex.update();
      else tex.invalidate();
      renderer.flush();
      expect(renderer.stats.rebuilt).toBe(false);
      expect(renderer.stats.written).toBe(0);
      expect(renderer.stats.drawCalls).toBe(1);
      expect(renderer.stats.uploadBytes).toBe(1280 * 720 * 4);
    }

    expect(gl.createdTextures).toHaveLength(1);
    expect(gl.texImage2D).toHaveLength(1);
    expect(gl.texSubImage2D).toHaveLength(10);
    expect(gl.vertexUploads).toBe(vUploadsAfterInit);
    expect(gl.indexUploads).toBe(iUploadsAfterInit);

    // An idle flush with no tex.update() does no work and no GL upload.
    const framesBefore = renderer.stats.frames;
    renderer.flush();
    expect(renderer.stats.frames).toBe(framesBefore);
    expect(gl.texSubImage2D).toHaveLength(10);
  });

  test("updating inside addTicker uploads and draws in the same frame", () => {
    const { renderer, gl } = fakeRenderer();
    const canvas = fakeCanvas(640, 360);
    const tex = createDynamicTexture(canvas);
    renderer.root.insert(renderer.createNode({ w: 640, h: 360, texture: tex }));
    renderer.flush();

    let ticks = 0;
    renderer.addTicker(() => {
      tex.update();
      return ++ticks < 3;
    });
    renderer.flush();
    expect(gl.texSubImage2D).toHaveLength(1);
    expect(renderer.stats.rebuilt).toBe(false);
    expect(renderer.stats.drawCalls).toBe(1);
  });

  test("swapping ImageBitmap frames of the same size uploads in place without reallocation", () => {
    const { renderer, gl } = fakeRenderer();
    const bmp1 = fakeBitmap(500, 300);
    const bmp2 = fakeBitmap(500, 300);
    const tex = createDynamicTexture(bmp1);
    renderer.root.insert(renderer.createNode({ w: 500, h: 300, texture: tex }));
    renderer.flush();

    tex.update(bmp2);
    renderer.flush();

    expect(gl.texImage2D).toHaveLength(1);
    expect(gl.texSubImage2D).toHaveLength(1);
    expect(gl.texSubImage2D[0]!.args[6]).toBe(bmp2);
    expect(renderer.stats.rebuilt).toBe(false);
  });

  test("handles source dimension changes with texImage2D and updates fit geometry and byte stats", () => {
    const { renderer, drawn, gl } = fakeRenderer();
    const canvas = fakeCanvas(800, 400); // 2:1
    const tex = createDynamicTexture(canvas);
    const node = renderer.createNode({ x: 0, y: 0, w: 400, h: 400, texture: tex, fit: "contain" });
    renderer.root.insert(node);
    renderer.flush();

    expect(tex.width).toBe(800);
    expect(tex.height).toBe(400);
    expect(renderer.stats.imageBytes).toBe(800 * 400 * 4);
    expect([drawn()[0]!.x0, drawn()[0]!.y0, drawn()[0]!.x1, drawn()[0]!.y1]).toEqual([0, 100, 400, 300]);

    // Resize the canvas to 1:2 portrait (300x600).
    (canvas as { width: number; height: number }).width = 300;
    (canvas as { width: number; height: number }).height = 600;
    tex.update();
    renderer.flush();

    expect(gl.createdTextures).toHaveLength(1); // Reuses the same WebGLTexture handle!
    expect(gl.texImage2D).toHaveLength(2);
    expect(tex.width).toBe(300);
    expect(tex.height).toBe(600);
    expect(renderer.stats.imageBytes).toBe(300 * 600 * 4);
    // Contain now centers a 200x400 portrait box inside 400x400.
    expect([drawn()[0]!.x0, drawn()[0]!.y0, drawn()[0]!.x1, drawn()[0]!.y1]).toEqual([100, 0, 300, 400]);

    // Cover fills the full 400x400 box while cropping UVs vertically.
    node.fit = "cover";
    renderer.flush();
    expect([drawn()[0]!.x0, drawn()[0]!.y0, drawn()[0]!.x1, drawn()[0]!.y1]).toEqual([0, 0, 400, 400]);
  });

  test("handles null and unready video/canvas sources safely", () => {
    const { renderer, drawn, gl } = fakeRenderer();
    const video = fakeVideo(0, 0, 0);
    const tex = createDynamicTexture(null);
    const node = renderer.createNode({ w: 640, h: 360, texture: tex });
    renderer.root.insert(node);
    renderer.flush();

    expect(gl.createdTextures).toHaveLength(0);
    expect(gl.texImage2D).toHaveLength(0);
    expect(drawn()).toHaveLength(0);

    // Bind unready video (readyState 0, 0x0): no GL texture created, no upload error.
    tex.source = video;
    renderer.flush();
    expect(gl.createdTextures).toHaveLength(0);
    expect(gl.texImage2D).toHaveLength(0);
    expect(drawn()).toHaveLength(0);

    // Video loads metadata but readyState is still 1 (< HAVE_CURRENT_DATA): still waits safely.
    Object.assign(video, { videoWidth: 1280, videoHeight: 720, readyState: 1 });
    tex.update();
    renderer.flush();
    expect(gl.createdTextures).toHaveLength(0);
    expect(drawn()).toHaveLength(0);

    // Video reaches HAVE_CURRENT_DATA (2): uploads and draws immediately!
    Object.assign(video, { readyState: 2 });
    tex.update();
    renderer.flush();
    expect(gl.createdTextures).toHaveLength(1);
    expect(gl.texImage2D).toHaveLength(1);
    expect(tex.width).toBe(1280);
    expect(tex.height).toBe(720);
    expect(drawn()).toHaveLength(1);

    // Same video temporarily drops readyState during a seek: keeps last frame safely without GL call.
    Object.assign(video, { readyState: 1 });
    tex.update();
    renderer.flush();
    expect(gl.texImage2D).toHaveLength(1);
    expect(gl.texSubImage2D).toHaveLength(0);
    expect(gl.liveTextures.size).toBe(1);

    // Switching to a different unready source clears the previous texture so stale pixels are not shown.
    tex.update(fakeCanvas(0, 0));
    renderer.flush();
    expect(gl.liveTextures.size).toBe(0);
    expect(tex.width).toBe(0);
    expect(drawn()).toHaveLength(0);

    // Providing a ready source draws again; setting null frees GPU texture immediately.
    tex.update(fakeCanvas(320, 180));
    renderer.flush();
    expect(gl.liveTextures.size).toBe(1);
    expect(drawn()).toHaveLength(1);

    tex.update(null);
    renderer.flush();
    expect(gl.liveTextures.size).toBe(0);
    expect(renderer.stats.imageBytes).toBe(0);
    expect(drawn()).toHaveLength(0);
  });

  test("shares one WebGLTexture across multiple nodes and deletes only when last user detaches", () => {
    const { renderer, drawn, gl } = fakeRenderer();
    const canvas = fakeCanvas(640, 360);
    const tex = createDynamicTexture(canvas);
    const a = renderer.createNode({ x: 0, y: 0, w: 320, h: 180, texture: tex });
    const b = renderer.createNode({ x: 400, y: 0, w: 320, h: 180, texture: tex });
    renderer.root.insert(a);
    renderer.root.insert(b);
    renderer.flush();

    expect(gl.createdTextures).toHaveLength(1);
    expect(gl.texImage2D).toHaveLength(1);
    expect(drawn()).toHaveLength(2);
    // Both non-overlapping quads use the same texture and batch into 1 draw call.
    expect(renderer.stats.drawCalls).toBe(1);

    tex.update();
    renderer.flush();
    expect(gl.texSubImage2D).toHaveLength(1);
    expect(renderer.stats.drawCalls).toBe(1);

    // Removing first node keeps texture alive for second node.
    renderer.root.remove(a);
    renderer.flush();
    expect(gl.liveTextures.size).toBe(1);
    expect(gl.deletedTextures).toHaveLength(0);
    expect(drawn()).toHaveLength(1);

    // Removing last node deletes the WebGL texture when the frame detaches it.
    renderer.root.remove(b);
    renderer.flush();
    expect(gl.liveTextures.size).toBe(0);
    expect(gl.deletedTextures).toHaveLength(1);
    expect(renderer.stats.imageBytes).toBe(0);
    expect(drawn()).toHaveLength(0);

    // Re-inserting recreates and re-uploads from the retained CPU source.
    renderer.root.insert(a);
    renderer.flush();
    expect(gl.liveTextures.size).toBe(1);
    expect(gl.texImage2D).toHaveLength(2);
    expect(drawn()).toHaveLength(1);
  });

  test("deletes WebGL textures cleanly on node.texture swap, tex.destroy, and renderer.destroy", () => {
    const { renderer, drawn, gl } = fakeRenderer();
    const tex1 = createDynamicTexture(fakeCanvas(200, 100));
    const tex2 = createDynamicTexture(fakeCanvas(300, 150));
    const node = renderer.createNode({ w: 200, h: 100, texture: tex1 });
    renderer.root.insert(node);
    renderer.flush();
    expect(gl.liveTextures.size).toBe(1);

    // Swapping to tex2 deletes tex1's GL texture and uploads tex2.
    node.texture = tex2;
    renderer.flush();
    expect(gl.deletedTextures).toHaveLength(1);
    expect(gl.liveTextures.size).toBe(1);
    expect(renderer.stats.imageBytes).toBe(300 * 150 * 4);

    // Destroying tex2 deletes its GL texture and removes the quad.
    tex2.destroy();
    expect(tex2.destroyed).toBe(true);
    expect(gl.liveTextures.size).toBe(0);
    renderer.flush();
    expect(drawn()).toHaveLength(0);
    expect(renderer.stats.imageBytes).toBe(0);

    // Calling update() on a destroyed texture is a safe no-op.
    tex2.update(fakeCanvas(100, 100));
    renderer.flush();
    expect(gl.liveTextures.size).toBe(0);

    // renderer.destroy() deletes every active dynamic texture.
    const tex3 = createDynamicTexture(fakeCanvas(128, 128));
    node.texture = tex3;
    renderer.flush();
    expect(gl.liveTextures.size).toBe(1);
    renderer.destroy();
    expect(gl.liveTextures.size).toBe(0);
  });

  test("recovers dynamic textures cleanly after WebGL context loss and restore", () => {
    const { renderer, drawn, gl } = fakeRenderer();
    const canvas = fakeCanvas(640, 360);
    const tex = createDynamicTexture(canvas);
    renderer.root.insert(renderer.createNode({ w: 640, h: 360, texture: tex }));
    renderer.flush();

    const firstHandle = gl.createdTextures[0]!;
    expect(gl.texImage2D).toHaveLength(1);

    gl.loseContext();
    // Updates during context loss do not make GL calls.
    tex.update();
    renderer.flush();
    expect(gl.texSubImage2D).toHaveLength(0);

    gl.restoreContext();
    renderer.flush();

    expect(renderer.stats.contextLosses).toBe(1);
    expect(gl.createdTextures).toHaveLength(2);
    expect(gl.createdTextures[1]).not.toBe(firstHandle);
    expect(gl.texImage2D).toHaveLength(2);
    expect(gl.drawTextures).toContain(gl.createdTextures[1]);
    expect(drawn()).toHaveLength(1);
  });

  test("a texture nobody updates is uploaded again after a context loss", () => {
    const { renderer, drawn, gl } = fakeRenderer();
    const tex = createDynamicTexture(fakeCanvas(640, 360));
    renderer.root.insert(renderer.createNode({ w: 640, h: 360, texture: tex }));
    renderer.flush();
    gl.loseContext();
    gl.restoreContext();
    renderer.flush();
    expect(gl.createdTextures).toHaveLength(2);
    expect(gl.deletedTextures).toHaveLength(0);
    expect(gl.drawTextures).toEqual([gl.createdTextures[1]]);
    expect(drawn()).toHaveLength(1);
    expect(renderer.stats.imageBytes).toBe(640 * 360 * 4);
  });

  test("texture takes precedence over src and falling back to src works when texture is cleared", async () => {
    fakeImages({ "a.png": [400, 200] });
    const { renderer, drawn, gl, settle } = fakeRenderer();
    const dyn = createDynamicTexture(fakeCanvas(640, 360));
    const node = renderer.createNode({ w: 400, h: 200, src: "a.png", texture: dyn });
    renderer.root.insert(node);
    await settle();

    // Only the dynamic texture is created; URL image is not loaded while texture is bound.
    expect(gl.createdTextures).toHaveLength(1);
    expect(gl.liveTextures.size).toBe(1);
    expect(drawn()).toHaveLength(1);

    // Clearing node.texture deletes the dynamic GL texture and falls back to src.
    node.texture = null;
    await settle();
    expect(gl.deletedTextures).toHaveLength(1);
    expect(gl.liveTextures.size).toBe(1); // the atlas page for a.png
    expect(drawn()).toHaveLength(1);
  });

  test("works through @js-stack/renderer/solid binding and cleans up on unmount", () => {
    const { renderer, drawn, gl } = fakeRenderer();
    const [tex, setTex] = createSignal<ReturnType<typeof createDynamicTexture> | null>(
      createDynamicTexture(fakeCanvas(400, 225)),
    );
    const dispose = render(() => {
      const el = createElement("view");
      setProp(el, "w", 400);
      setProp(el, "h", 225);
      effect(
        () => tex(),
        (t) => {
          setProp(el, "texture", t);
        },
      );
      return el;
    }, renderer);
    flushSolid();
    renderer.flush();

    expect(gl.liveTextures.size).toBe(1);
    expect(drawn()).toHaveLength(1);

    const next = createDynamicTexture(fakeCanvas(800, 450));
    setTex(next);
    flushSolid();
    renderer.flush();
    expect(gl.deletedTextures).toHaveLength(1);
    expect(gl.liveTextures.size).toBe(1);
    expect(next.width).toBe(800);

    dispose();
    renderer.flush();
    expect(gl.liveTextures.size).toBe(0);

    // Compile-time verification that @js-stack/renderer/solid/jsx-runtime exposes `texture` on <view>.
    const jsxTextureProp: RendererJSX.IntrinsicElements["view"]["texture"] = createDynamicTexture(null);
    expect(jsxTextureProp).toBeTruthy();
  });

  test("accepts OffscreenCanvas-shaped sources", () => {
    const { renderer, drawn, gl } = fakeRenderer();
    const offscreen = { width: 320, height: 240 } as unknown as DynamicTextureSource;
    const tex = createDynamicTexture(offscreen);
    renderer.root.insert(renderer.createNode({ w: 320, h: 240, texture: tex }));
    renderer.flush();

    expect(tex.width).toBe(320);
    expect(tex.height).toBe(240);
    expect(gl.texImage2D).toHaveLength(1);
    expect(drawn()).toHaveLength(1);
  });

  test("handles HTMLImageElement readiness states (incomplete, broken, loaded)", () => {
    const { renderer, drawn, gl } = fakeRenderer();
    // Still loading, its size already known from the file's header.
    const img = fakeImageEl(640, 360, false);
    const tex = createDynamicTexture(img);
    renderer.root.insert(renderer.createNode({ w: 320, h: 180, texture: tex }));
    renderer.flush();
    expect(gl.createdTextures).toHaveLength(0);
    expect(drawn()).toHaveLength(0);

    // Complete but broken (naturalWidth === 0): still skips GL upload safely.
    Object.assign(img, { complete: true, naturalWidth: 0, naturalHeight: 0 });
    tex.update();
    renderer.flush();
    expect(gl.createdTextures).toHaveLength(0);
    expect(drawn()).toHaveLength(0);

    // Loaded image uploads cleanly using naturalWidth x naturalHeight.
    Object.assign(img, { naturalWidth: 640, naturalHeight: 360 });
    tex.update();
    renderer.flush();
    expect(gl.createdTextures).toHaveLength(1);
    expect(tex.width).toBe(640);
    expect(tex.height).toBe(360);
    expect(drawn()).toHaveLength(1);
  });

  test("damage: true redraws only the updated dynamic texture bounds on in-place updates", () => {
    const { renderer, gl, scissors } = fakeRenderer({ damage: true });
    const tex = createDynamicTexture(fakeCanvas(320, 180));
    renderer.root.insert(renderer.createNode({ x: 100, y: 50, w: 320, h: 180, texture: tex }));
    renderer.flush();

    tex.update();
    renderer.flush();
    expect(renderer.stats.rebuilt).toBe(false);
    expect(gl.texSubImage2D).toHaveLength(1);
    expect(scissors()).toEqual([[100, 50, 321, 181]]);
  });

  test("earlier node sharing an unready texture draws once a second node triggers the first upload", () => {
    const { renderer, drawn } = fakeRenderer();
    const video = fakeVideo(0, 0, 0);
    const tex = createDynamicTexture(video);
    const nodeA = renderer.createNode({ x: 0, y: 0, w: 320, h: 180, texture: tex });
    renderer.root.insert(nodeA);
    renderer.flush();
    expect(drawn()).toHaveLength(0);

    // Video becomes ready; a second node attaches before tex.update() is called.
    Object.assign(video, { videoWidth: 1280, videoHeight: 720, readyState: 2 });
    const nodeB = renderer.createNode({ x: 400, y: 0, w: 320, h: 180, texture: tex });
    renderer.root.insert(nodeB);
    renderer.flush();
    renderer.flush();
    expect(drawn()).toHaveLength(2);
  });

  test("binding a live DynamicTexture to a second renderer throws without corrupting either renderer", () => {
    const r1 = fakeRenderer();
    const r2 = fakeRenderer();
    const tex = createDynamicTexture(fakeCanvas(320, 180));
    const n1 = r1.renderer.createNode({ w: 320, h: 180, texture: tex });
    r1.renderer.root.insert(n1);
    r1.renderer.flush();
    expect(r1.gl.liveTextures.size).toBe(1);

    const n2 = r2.renderer.createNode({ w: 320, h: 180, texture: tex });
    r2.renderer.root.insert(n2);
    expect(() => r2.renderer.flush()).toThrow(/another renderer/i);
    // First renderer keeps its GL texture intact; second renderer did not leak or allocate one.
    expect(r1.gl.liveTextures.size).toBe(1);
    expect(r1.gl.deletedTextures).toHaveLength(0);
    expect(r2.gl.liveTextures.size).toBe(0);

    // Once detached from r1, the texture can be bound cleanly to r2 and later freed.
    r1.renderer.root.remove(n1);
    r1.renderer.flush();
    expect(r1.gl.liveTextures.size).toBe(0);

    r2.renderer.flush();
    expect(r2.gl.liveTextures.size).toBe(1);
    r2.renderer.root.remove(n2);
    r2.renderer.flush();
    expect(r2.gl.liveTextures.size).toBe(0);
  });

  test("a second renderer that threw draws its whole tree once the texture is free", () => {
    const r1 = fakeRenderer();
    const r2 = fakeRenderer();
    const tex = createDynamicTexture(fakeCanvas(320, 180));
    const n1 = r1.renderer.createNode({ w: 320, h: 180, texture: tex });
    r1.renderer.root.insert(n1);
    r1.renderer.flush();

    // The frame throws at the first child: the ones after it are not reached by that frame.
    const panel = r2.renderer.createNode({ x: 0, y: 0, w: 900, h: 400 });
    const group = r2.renderer.createNode({ x: 500, y: 0, w: 300, h: 300 });
    group.insert(r2.renderer.createNode({ x: 0, y: 0, w: 50, h: 50, color: 0xff0000ff }));
    panel.insert(group);
    r2.renderer.root.insert(panel);
    r2.renderer.flush();
    panel.insert(r2.renderer.createNode({ w: 320, h: 180, texture: tex }), group);
    panel.x = 100;
    expect(() => r2.renderer.flush()).toThrow(/another renderer/i);

    r1.renderer.root.remove(n1);
    r1.renderer.flush();
    r2.renderer.flush();
    expect(
      r2
        .drawn()
        .map((q) => q.x0)
        .sort((a, b) => a - b),
    ).toEqual([100, 600]);
  });

  test("a node waiting for its src image keeps its quad and the draw order when it is written again", async () => {
    fakeImages({ "a.png": [100, 100], "b.png": [100, 100] });
    const { renderer, drawn, settle } = fakeRenderer();
    const card = renderer.createNode({ w: 100, h: 100, src: "a.png" });
    renderer.root.insert(card);
    await settle();
    let rebuilds = 0;
    renderer.onFrame((s) => {
      if (s.rebuilt) rebuilds++;
    });
    card.src = "b.png";
    renderer.flush();
    // Written again while "b.png" loads (a rail reuses the card and moves it).
    card.radius = 8;
    renderer.flush();
    card.radius = 0;
    renderer.flush();
    expect(drawn()).toHaveLength(0);
    await settle();
    expect(drawn()).toHaveLength(1);
    expect(rebuilds).toBe(0);
  });

  test("switching a node from a dynamic texture to a src that still loads never binds the deleted texture", async () => {
    fakeImages({ "a.png": [100, 100] });
    const { renderer, gl, drawn, settle } = fakeRenderer();
    const tex = createDynamicTexture(fakeCanvas(100, 100));
    const card = renderer.createNode({ x: 20, y: 20, w: 100, h: 100, texture: tex });
    renderer.root.insert(card);
    renderer.root.insert(renderer.createNode({ x: 200, w: 50, h: 50, color: 0xff0000ff }));
    renderer.flush();
    card.set({ texture: null, src: "a.png" });
    renderer.flush();
    expect(gl.deletedTextures).toHaveLength(1);
    expect(gl.drawTextures).not.toContain(gl.deletedTextures[0]);
    expect(drawn()).toHaveLength(1);
    await settle();
    expect(drawn()).toHaveLength(2);
  });

  test("a node moved to another parent in one frame keeps its GL texture", () => {
    const { renderer, gl, drawn } = fakeRenderer();
    const tex = createDynamicTexture(fakeCanvas(100, 100));
    const a = renderer.createNode({ w: 200, h: 200 });
    const b = renderer.createNode({ x: 300, w: 200, h: 200 });
    const card = renderer.createNode({ w: 100, h: 100, texture: tex });
    renderer.root.insert(a);
    renderer.root.insert(b);
    a.insert(card);
    renderer.flush();
    b.insert(card);
    renderer.flush();
    expect(gl.createdTextures).toHaveLength(1);
    expect(gl.deletedTextures).toHaveLength(0);
    expect(drawn().map((q) => q.x0)).toEqual([300]);
  });

  test("a shared texture that changes size updates every node bound to it, whatever its own size", () => {
    const { renderer, drawn } = fakeRenderer();
    const canvas = fakeCanvas(200, 100);
    const tex = createDynamicTexture(canvas);
    const small = renderer.createNode({ w: 100, h: 100, texture: tex, fit: "contain" });
    const big = renderer.createNode({ x: 400, w: 400, h: 400, texture: tex, fit: "contain" });
    renderer.root.insert(small);
    renderer.root.insert(big);
    renderer.flush();
    const boxes = () => drawn().map((q) => [q.x0, q.y0, q.x1, q.y1]);
    expect(boxes()).toEqual([
      [0, 25, 100, 75],
      [400, 100, 800, 300],
    ]);
    // Another shape, and one node takes another size in the same frame.
    Object.assign(canvas, { width: 100, height: 200 });
    tex.update();
    big.w = 200;
    renderer.flush();
    expect(boxes()).toEqual([
      [25, 0, 75, 100],
      [400, 0, 600, 400],
    ]);
  });

  test("first DynamicTexture attach does not schedule a wasted idle animation frame", () => {
    vi.useFakeTimers();
    try {
      const { renderer } = fakeRenderer();
      const tex = createDynamicTexture(fakeCanvas(320, 180));
      renderer.root.insert(renderer.createNode({ w: 320, h: 180, texture: tex }));
      // Drive the scheduled frame (as rAF does, resetting `scheduled` before renderFrame).
      vi.advanceTimersByTime(16);
      expect(renderer.stats.frames).toBe(1);
      // No extra timer should remain to run a wasted idle frame on the next tick.
      vi.advanceTimersByTime(32);
      expect(renderer.stats.idle).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("without the opt-in imports", () => {
  test("neither feature is in the root entry, and using one is a type error", () => {
    expect(Object.keys(root).filter((k) => /dynamic|resize/i.test(k))).toEqual([]);
    const { renderer } = fakeRenderer();
    // @ts-expect-error: `resize(renderer, ...)` of "@js-stack/renderer/resize"
    expect(() => renderer.resize(800, 600)).toThrow(TypeError);
    // @ts-expect-error: a canvas is drawn through `createDynamicTexture`
    renderer.root.insert(renderer.createNode({ w: 10, h: 10, texture: fakeCanvas(10, 10) }));
    expect(() => renderer.flush()).toThrow(TypeError);
  });
});

describe("DynamicTexture on the renderer's own hooks", () => {
  test("a texture of a node taken out just before renderer.destroy() is freed and works in another renderer", () => {
    const r1 = fakeRenderer();
    const tex = createDynamicTexture(fakeCanvas(100, 100));
    const node = r1.renderer.createNode({ w: 100, h: 100, texture: tex });
    r1.renderer.root.insert(node);
    r1.renderer.flush();
    r1.renderer.root.remove(node);
    r1.renderer.destroy();
    expect(r1.gl.liveTextures.size).toBe(0);

    const r2 = fakeRenderer();
    r2.renderer.root.insert(r2.renderer.createNode({ w: 100, h: 100, texture: tex }));
    r2.renderer.flush();
    expect(r2.drawn()).toHaveLength(1);
    // The first renderer's context coming back changes nothing in the second.
    r1.gl.restoreContext();
    expect(r2.gl.liveTextures.size).toBe(1);
  });

  test("a destroyed texture is taken off its nodes, which draw their src", async () => {
    fakeImages({ "a.png": [100, 100] });
    const { renderer, drawn, gl, settle } = fakeRenderer();
    const tex = createDynamicTexture(fakeCanvas(100, 100));
    const node = renderer.createNode({ w: 100, h: 100, src: "a.png", texture: tex });
    renderer.root.insert(node);
    renderer.flush();
    tex.destroy();
    expect(node.texture).toBeNull();
    await settle();
    expect(drawn()).toHaveLength(1);
    expect(gl.drawTextures).not.toContain(gl.deletedTextures[0]);
  });

  test("new pixels draw a frame only when a node with them is on the screen, and damage follows its layer", () => {
    const { renderer, gl, scissors } = fakeRenderer({ damage: true });
    const tex = createDynamicTexture(fakeCanvas(100, 100));
    const layer = renderer.createNode({ x: 200, y: 100, w: 400, h: 200, layer: true });
    const node = renderer.createNode({ x: 10, y: 10, w: 100, h: 100, texture: tex });
    layer.insert(node);
    renderer.root.insert(layer);
    renderer.flush();
    renderer.flush();

    tex.update();
    renderer.flush();
    expect(gl.texSubImage2D).toHaveLength(1);
    // The quad is at 210, 110 to 310, 210: all of it, and little more.
    const [x, y, w, h] = scissors()[0]!;
    expect([x <= 210 && x >= 208, y <= 110 && y >= 108, x + w >= 310, y + h >= 210]).toEqual([true, true, true, true]);
    expect([x + w <= 313, y + h <= 213]).toEqual([true, true]);

    // Frames drawn for new pixels, after `change` is drawn (twice: a layer settles on whole pixels).
    const frames = (change: () => void) => {
      change();
      renderer.flush();
      renderer.flush();
      const before = renderer.stats.frames;
      tex.update();
      renderer.flush();
      return renderer.stats.frames - before;
    };
    expect(frames(() => (layer.hidden = true))).toBe(0);
    expect(frames(() => layer.set({ hidden: false, alpha: 0 }))).toBe(0);
    expect(frames(() => layer.set({ alpha: 1, x: 5000 }))).toBe(0);
    expect(frames(() => layer.set({ x: 200 }))).toBe(1);
    expect(gl.texSubImage2D).toHaveLength(5);
  });

  test("two textures updated in one frame redraw both places", () => {
    const { renderer, scissors } = fakeRenderer({ damage: true });
    const a = createDynamicTexture(fakeCanvas(100, 100));
    const b = createDynamicTexture(fakeCanvas(100, 100));
    renderer.root.insert(renderer.createNode({ w: 100, h: 100, texture: a }));
    renderer.root.insert(renderer.createNode({ x: 300, w: 100, h: 100, texture: b }));
    renderer.flush();
    a.update();
    b.update();
    renderer.flush();
    expect(scissors()[0]).toEqual([0, 0, 401, 101]);
  });

  test("stats count the textures on top of the atlases, and not once they are gone", async () => {
    fakeImages({ "a.png": [100, 100] });
    const { renderer, settle } = fakeRenderer();
    renderer.root.insert(renderer.createNode({ w: 100, h: 100, src: "a.png" }));
    await settle();
    const before = { ...renderer.stats };
    const node = renderer.createNode({ x: 200, w: 100, h: 100, texture: createDynamicTexture(fakeCanvas(64, 32)) });
    renderer.root.insert(node);
    renderer.flush();
    const bytes = 64 * 32 * 4;
    expect({ ...renderer.stats }.imageBytes).toBe(before.imageBytes + bytes);
    expect({ ...renderer.stats }.textureBytes).toBe(before.textureBytes + bytes);
    node.texture = null;
    renderer.flush();
    expect(renderer.stats.imageBytes).toBe(before.imageBytes);
  });
});

describe("resize", () => {
  test("updates viewport, canvas backing store, root bounds, layout, and preserves GL textures", async () => {
    fakeImages({ "a.png": [400, 200] });
    const { renderer, drawn, gl, settle } = fakeRenderer({ width: 1280, height: 720, ratio: 1 });
    renderer.root.layout = "row";
    const left = renderer.createNode({ w: 200, h: 100, src: "a.png" });
    const dyn = createDynamicTexture(fakeCanvas(640, 360));
    const layouts: unknown[] = [];
    const main = renderer.createNode({
      grow: 1,
      h: 400,
      texture: dyn,
      onLayout: (_n, l) => layouts.push(l),
    });
    renderer.root.insert(left);
    renderer.root.insert(main);
    await settle();

    expect(renderer.width).toBe(1280);
    expect(renderer.height).toBe(720);
    expect(renderer.ratio).toBe(1);
    expect(renderer.canvas.width).toBe(1280);
    expect(renderer.canvas.height).toBe(720);
    expect(gl.viewport).toEqual([0, 0, 1280, 720]);
    expect(gl.resolution).toEqual([1280, 720]);
    expect(layouts).toEqual([{ x: 200, y: 0, w: 1080, h: 400 }]);
    const liveBefore = gl.liveTextures.size;
    expect(liveBefore).toBe(2); // 1 atlas page + 1 dynamic texture

    // Resize stage to 1600x900 (same ratio): preserves all existing GL textures!
    resize(renderer, 1600, 900);
    renderer.flush();

    expect(renderer.width).toBe(1600);
    expect(renderer.height).toBe(900);
    expect(renderer.ratio).toBe(1);
    expect(renderer.root.w).toBe(1600);
    expect(renderer.root.h).toBe(900);
    expect(renderer.canvas.width).toBe(1600);
    expect(renderer.canvas.height).toBe(900);
    expect(gl.viewport).toEqual([0, 0, 1600, 900]);
    expect(gl.resolution).toEqual([1600, 900]);
    expect(gl.deletedTextures).toHaveLength(0);
    expect(gl.liveTextures.size).toBe(liveBefore);
    expect(layouts.at(-1)).toEqual({ x: 200, y: 0, w: 1400, h: 400 });
    expect(drawn()).toHaveLength(2);
  });

  test("updating ratio (DPR) scales backing store, quads, and layer offsets without spurious onLayout", () => {
    const { renderer, drawn, offsets, gl } = fakeRenderer({ width: 1000, height: 600, ratio: 1 });
    const layouts: unknown[] = [];
    const layer = renderer.createNode({ x: 50, y: 40, w: 400, h: 200, layer: true });
    const box = renderer.createNode({
      x: 10,
      y: 20,
      w: 100,
      h: 50,
      color: 0xff0000ff,
      onLayout: (_n, l) => layouts.push(l),
    });
    layer.insert(box);
    renderer.root.insert(layer);
    renderer.flush();

    expect(layouts).toHaveLength(1);
    expect([drawn()[0]!.x0, drawn()[0]!.y0, drawn()[0]!.x1, drawn()[0]!.y1]).toEqual([10, 20, 110, 70]);
    expect(offsets().slice(0, 2)).toEqual([50, 40]);

    // Switch DPR from 1 to 2 at the same stage size.
    resize(renderer, 1000, 600, 2);
    renderer.flush();

    expect(renderer.width).toBe(1000);
    expect(renderer.height).toBe(600);
    expect(renderer.ratio).toBe(2);
    expect(renderer.canvas.width).toBe(2000);
    expect(renderer.canvas.height).toBe(1200);
    expect(gl.viewport).toEqual([0, 0, 2000, 1200]);
    expect(gl.resolution).toEqual([2000, 1200]);
    expect([drawn()[0]!.x0, drawn()[0]!.y0, drawn()[0]!.x1, drawn()[0]!.y1]).toEqual([20, 40, 220, 140]);
    expect(offsets().slice(0, 2)).toEqual([100, 80]);
    // Stage box of `box` did not change, so onLayout was not called again.
    expect(layouts).toHaveLength(1);
  });

  test("a ratio change measures text again at the size it is now drawn at", () => {
    // Spacing that tightens as the font grows: 10 per character at 20px, 18 at 40px (9 per stage pixel).
    const ctx = {
      font: "",
      fillStyle: "",
      textBaseline: "alphabetic",
      measureText: (text: string) => ({
        width: text.length * (ctx.font.includes(" 40px ") ? 18 : 10),
        actualBoundingBoxAscent: 14,
      }),
      clearRect() {},
      fillText() {},
    };
    vi.stubGlobal("document", { createElement: () => ({ width: 0, height: 0, getContext: () => ctx }) });
    const { renderer } = fakeRenderer({ width: 1000, height: 600, ratio: 1 });
    const label = renderer.createNode({ text: "Zoom in", fontSize: 20, fontFamily: "system-ui" });
    renderer.root.insert(label);
    renderer.flush();
    expect(label.w).toBe(70);
    expect(renderer.measureText("Zoom in", { fontSize: 20, fontFamily: "system-ui" }).width).toBe(70);

    resize(renderer, 1000, 600, 2);
    renderer.flush();
    expect(label.w).toBe(63);
    expect(renderer.measureText("Zoom in", { fontSize: 20, fontFamily: "system-ui" }).width).toBe(63);
  });

  test("reveals off-screen nodes when viewport grows and culls nodes when viewport shrinks", () => {
    const { renderer, drawn } = fakeRenderer({ width: 800, height: 600 });
    const near = renderer.createNode({ x: 10, y: 10, w: 100, h: 100, color: 0xff0000ff });
    const far = renderer.createNode({ x: 1000, y: 10, w: 100, h: 100, color: 0x00ff00ff });
    renderer.root.insert(near);
    renderer.root.insert(far);
    renderer.flush();

    expect(drawn()).toHaveLength(1);

    resize(renderer, 1400, 600);
    renderer.flush();
    expect(drawn()).toHaveLength(2);

    resize(renderer, 800, 600);
    renderer.flush();
    expect(drawn()).toHaveLength(1);
  });

  test("resize with identical dimensions is a no-op and resize after destroy is ignored", () => {
    const { renderer } = fakeRenderer({ width: 1280, height: 720, ratio: 1 });
    renderer.root.insert(renderer.createNode({ w: 100, h: 100, color: 0xffffffff }));
    renderer.flush();

    const framesBefore = renderer.stats.frames;
    resize(renderer, 1280, 720);
    resize(renderer, 1280, 720, 1);
    renderer.flush();
    expect(renderer.stats.frames).toBe(framesBefore);

    renderer.destroy();
    resize(renderer, 800, 600, 2);
    expect(renderer.width).toBe(1280);
    expect(renderer.height).toBe(720);
    expect(renderer.ratio).toBe(1);
  });

  test("resize with nothing visually dirty still updates canvas backing store, viewport, and u_res", () => {
    const { renderer, gl } = fakeRenderer({ width: 1280, height: 720, ratio: 1 });
    renderer.root.insert(renderer.createNode({ x: 10, y: 10, w: 100, h: 100, color: 0xffffffff }));
    renderer.flush();
    expect(gl.viewport).toEqual([0, 0, 1280, 720]);
    expect(gl.resolution).toEqual([1280, 720]);

    // No node is modified; resize alone must trigger a draw with the new backing store, viewport, and u_res.
    resize(renderer, 1600, 900);
    renderer.flush();
    expect(renderer.canvas.width).toBe(1600);
    expect(renderer.canvas.height).toBe(900);
    expect(gl.viewport).toEqual([0, 0, 1600, 900]);
    expect(gl.resolution).toEqual([1600, 900]);
  });

  test("updating ratio (DPR) re-rasterizes text and re-decodes src images at the new ratio", async () => {
    const rasters = stubTextCanvas();
    const calls = fakeImages({ "a.png": [1200, 600] });
    const { renderer, settle } = fakeRenderer({ width: 1000, height: 600, ratio: 1 });
    renderer.root.insert(renderer.createNode({ x: 10, y: 10, w: 200, h: 100, src: "a.png" }));
    renderer.root.insert(renderer.createNode({ x: 10, y: 140, text: "Live", fontSize: 24 }));
    await settle();

    expect(calls.at(-1)).toMatchObject({ width: 200, height: 100 });
    expect(rasters.some((r) => r.text === "Live" && r.font.indexOf("24px") >= 0)).toBe(true);

    resize(renderer, 1000, 600, 2);
    await settle();

    expect(calls.at(-1)).toMatchObject({ width: 400, height: 200 });
    expect(rasters.some((r) => r.text === "Live" && r.font.indexOf("48px") >= 0)).toBe(true);
  });

  test("scaled-up src image inside a non-layer clip requests its 2x variant when DPR increases", async () => {
    const calls = fakeImages({ "a.png": [1600, 1200] });
    const { renderer, settle } = fakeRenderer({ width: 1200, height: 800, ratio: 2 });
    const clip = renderer.createNode({ x: 0, y: 0, w: 800, h: 600, clip: true });
    // Positioned in the right/bottom half of the clip so 2x coords exceed the stale 1x clip rect.
    const card = renderer.createNode({ x: 500, y: 350, w: 200, h: 150, scale: 1.5, src: "a.png" });
    clip.insert(card);
    renderer.root.insert(clip);
    await settle();
    expect(calls.some((c) => c.width === 600 && c.height === 450)).toBe(true);

    // Drop to 1x (drops the 2x variant while keeping the 2x base image in the atlas cache).
    resize(renderer, 1200, 800, 1);
    await settle();
    calls.length = 0;

    // Return to 2x: 2x base is already cached so only the resize frame writes `card`.
    // Without clearing stale 1x `st.clip`, `card` looks out of view and never requests 600x450 again.
    resize(renderer, 1200, 800, 2);
    await settle();
    expect(calls.some((c) => c.width === 600 && c.height === 450)).toBe(true);
  });

  test("clearing text in the same frame as a ratio resize releases old textUsers keys", () => {
    stubTextCanvas();
    const { renderer } = fakeRenderer({ width: 800, height: 600, ratio: 1, textBudget: 1 });
    const label = renderer.createNode({ x: 10, y: 10, text: "Old", fontSize: 24 });
    renderer.root.insert(label);
    renderer.flush();

    // Clear text and change ratio before the next frame.
    label.text = null;
    resize(renderer, 800, 600, 2);
    renderer.flush();

    // Advance past keepFrames (2) so `texts.trim(frame)` evicts the old 1x "Old" entry during frame 4.
    const other = renderer.createNode({ x: 10, y: 60, text: "Other", fontSize: 24 });
    renderer.root.insert(other);
    renderer.flush();
    other.text = "Another";
    renderer.flush();

    // If `label` leaked in textUsers, evicting "Old" during trim marked `label` DIRTY_VISUAL.
    expect(label.flags).toBe(0);
  });

  test("resize during context loss applies the new dimensions when context restores", () => {
    const { renderer, gl } = fakeRenderer({ width: 1280, height: 720, ratio: 1 });
    renderer.root.insert(renderer.createNode({ w: 200, h: 100, color: 0xffffffff }));
    renderer.flush();

    gl.loseContext();
    resize(renderer, 1920, 1080, 1.5);
    expect(renderer.width).toBe(1920);
    expect(renderer.height).toBe(1080);
    expect(renderer.ratio).toBe(1.5);
    expect(renderer.canvas.width).toBe(2880);
    expect(renderer.canvas.height).toBe(1620);

    gl.restoreContext();
    renderer.flush();
    expect(gl.viewport).toEqual([0, 0, 2880, 1620]);
    expect(gl.resolution).toEqual([2880, 1620]);
  });
});
