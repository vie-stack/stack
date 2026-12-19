import { afterEach, describe, expect, test, vi } from "vitest";
import { createBackdrop, type BackdropFallback } from "@js-stack/renderer/backdrop";
import { subpixel } from "@js-stack/renderer/subpixel";
import { fakeRenderer } from "./fake-gl";

afterEach(() => vi.restoreAllMocks());

// A page of boxes, a box outside the panel, and the panel (300 x 480) with a backdrop and a child.
function scene(options: Parameters<typeof fakeRenderer>[0] = {}, gpu: Parameters<typeof fakeRenderer>[1] = {}) {
  const fake = fakeRenderer({ width: 800, height: 480, ...options }, gpu);
  const { renderer } = fake;
  const add = (props: Parameters<typeof renderer.createNode>[0], parent = renderer.root) => {
    const n = renderer.createNode(props);
    parent.insert(n);
    return n;
  };
  const behind = add({ x: 100, y: 100, w: 80, h: 80, color: 0xff0000ff });
  const far = add({ x: 600, y: 100, w: 80, h: 80, color: 0x00ff00ff });
  const layer = add({ x: 0, y: 400, w: 800, h: 80, layer: true });
  add({ x: 0, y: 0, w: 80, h: 80, color: 0x00ff00ff }, layer);
  const fallbacks: BackdropFallback[] = [];
  const backdrop = createBackdrop({ blur: 12, tint: "#00000080", onFallback: (r) => fallbacks.push(r) });
  const panel = add({ x: 0, y: 0, w: 300, h: 480, color: 0xff00ffff });
  panel.texture = backdrop;
  const child = add({ x: 20, y: 20, w: 40, h: 40, color: 0xffff00ff }, panel);
  return { ...fake, behind, far, layer, panel, child, backdrop, fallbacks };
}

describe("backdrop", () => {
  test("no framebuffer and no pass in a renderer without one", () => {
    const { renderer, gl } = fakeRenderer();
    renderer.root.insert(renderer.createNode({ w: 100, h: 100, color: 0xffffffff }));
    renderer.flush();
    expect(gl.createdFramebuffers).toBe(0);
    expect(gl.passes).toBe(0);
  });

  test("the node draws the blur of what is behind it, drawn again only when that changes", () => {
    const s = scene();
    const { renderer, backdrop, gl } = s;
    renderer.flush();
    expect(backdrop.fallback).toBe(null);
    expect(backdrop.active).toBe(true);
    expect(backdrop.stats.updates).toBe(1);
    expect(gl.createdFramebuffers).toBe(4);
    // The scene behind (the red box and the layer's box), then the four passes.
    expect(gl.framebufferDraws).toBeGreaterThan(0);
    expect(gl.passes).toBe(4);
    // The panel's quad samples the last pass's texture; its fill (hidden by an opaque image) is not drawn.
    expect(s.drawn().some((q) => q.x0 === 0 && q.y0 === 0 && q.x1 === 300 && q.y1 === 480)).toBe(true);
    expect(gl.drawTextures).toContain(gl.createdTextures[gl.createdTextures.length - 1]);

    s.child.color = 0x00ffffff;
    renderer.flush();
    s.far.x = 620;
    renderer.flush();
    expect(backdrop.stats.updates).toBe(1);
    expect(gl.passes).toBe(4);

    s.behind.x = 120;
    renderer.flush();
    expect(backdrop.stats.updates).toBe(2);
    // A box that leaves the panel: drawn again without it.
    s.behind.x = 400;
    renderer.flush();
    expect(backdrop.stats.updates).toBe(3);
    s.behind.x = 420;
    renderer.flush();
    expect(backdrop.stats.updates).toBe(3);
    // A layer that scrolls under it, the panel's own size.
    s.layer.x = -40;
    renderer.flush();
    expect(backdrop.stats.updates).toBe(4);
    s.panel.w = 360;
    renderer.flush();
    expect(backdrop.stats.updates).toBe(5);
    // Its blur or tint.
    backdrop.tint = "#ffffff40";
    renderer.flush();
    expect(backdrop.stats.updates).toBe(6);
  });

  test("turned off it draws the node's fill and blurs nothing", () => {
    const s = scene();
    s.renderer.flush();
    s.backdrop.enabled = false;
    s.renderer.flush();
    s.behind.x = 120;
    s.renderer.flush();
    expect(s.backdrop.active).toBe(false);
    expect(s.backdrop.stats.updates).toBe(1);
    expect(s.gl.passes).toBe(4);
    s.backdrop.enabled = true;
    s.renderer.flush();
    expect(s.backdrop.stats.updates).toBe(2);
  });

  test("a GPU that cannot draw into a texture: the fill, and the fallback said once", () => {
    const s = scene({}, { noFramebuffer: true });
    s.renderer.flush();
    s.renderer.flush();
    expect(s.backdrop.fallback).toBe("unsupported");
    expect(s.fallbacks).toEqual(["unsupported"]);
    expect(s.gl.passes).toBe(0);
    // Its textures are let go when the node is written with its fill.
    expect(s.gl.deletedFramebuffers).toBe(4);
    expect(s.drawn().some((q) => q.x0 === 0 && q.x1 === 300)).toBe(true);
  });

  test("with subpixel: the fill", () => {
    const s = scene({ subpixel });
    s.renderer.flush();
    expect(s.backdrop.fallback).toBe("subpixel");
    expect(s.gl.createdFramebuffers).toBe(0);
  });

  test("blurs slower than maxMs: the fill from then on", () => {
    let t = 0;
    vi.spyOn(performance, "now").mockImplementation(() => (t += 20));
    const s = scene();
    for (let i = 0; i < 3; i++) {
      s.behind.x = 100 + i;
      s.renderer.flush();
    }
    expect(s.backdrop.stats.probeMs).toBeGreaterThan(8);
    expect(s.backdrop.fallback).toBe("slow");
    expect(s.fallbacks).toEqual(["slow"]);
    s.renderer.flush();
    s.behind.x = 140;
    s.renderer.flush();
    expect(s.gl.passes).toBe(12);
    expect(s.gl.deletedFramebuffers).toBe(4);
  });

  test("its textures go with its node, and come back after a lost context", () => {
    const s = scene();
    s.renderer.flush();
    s.gl.loseContext();
    s.gl.restoreContext();
    s.renderer.flush();
    expect(s.backdrop.stats.updates).toBe(2);
    expect(s.gl.createdFramebuffers).toBe(8);
    s.renderer.root.remove(s.panel);
    s.renderer.flush();
    expect(s.gl.deletedFramebuffers).toBe(4);
    s.behind.x = 120;
    s.renderer.flush();
    expect(s.backdrop.stats.updates).toBe(2);
  });

  test("destroy lets the textures go and leaves the node its fill", () => {
    const s = scene();
    s.renderer.flush();
    s.backdrop.destroy();
    s.renderer.flush();
    expect(s.panel.texture).toBe(null);
    expect(s.gl.deletedFramebuffers).toBe(4);
    expect(s.backdrop.active).toBe(false);
  });
});
