// src/fx/particles.js (v1.3.4, brief items 3 and 4): the context rule, the simulation's own cases, and createField over a fake document, window,
// canvas, renderer and texture loader. three.js imports in Node with no DOM, so the real Color, Scene, Points and material run here; only the
// renderer and the texture loader are fakes (the one real WebGLRenderer case gives it a context that cannot work). The port against classic's own
// code is fx-particles-parity.test.js.

import { describe, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { Color } from '../../vendor/three/0.149.0/build/three.module.js';
import {
  CONTEXT_ATTRIBUTES,
  CONTEXT_NAMES,
  START_HUE,
  TEXTURE_URL,
  addRipple,
  createField,
  createSim,
  makeContext,
  moveMouse,
  seedSim,
  setBase,
  stepField,
} from '../../src/fx/particles.js';

const MIDNIGHT = { h: 220, s: 0.9, l: 0.1, opacity: 0.22 };
const CYBER = { h: 290, s: 1, l: 0.2, opacity: 0.35 };

/** A deterministic generator in [0, 1). */
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Spies on the console: a field never logs. */
function spyConsole() {
  const spies = ['log', 'info', 'warn', 'error', 'debug'].map((m) => mock.method(console, m, () => {}));
  return {
    calls: () => spies.reduce((n, s) => n + s.mock.callCount(), 0),
    restore: () => spies.forEach((s) => s.mock.restore()),
  };
}

/** A fake page: document, window, canvas, renderer, texture loader, a frame queue and the query's list, all recording. */
function world({ context = 'webgl2', reduced = false, makeRendererThrows = false, withMatchMedia = true } = {}) {
  const listeners = [];
  const track = (target) => ({
    addEventListener: (type, fn, opts) => listeners.push({ target, type, fn, opts }),
    removeEventListener: (type, fn) => {
      const i = listeners.findIndex((l) => l.target === target && l.type === type && l.fn === fn);
      assert.ok(i >= 0, `removed a listener that was not added: ${target} ${type}`);
      listeners.splice(i, 1);
    },
  });
  const raf = new Map();
  let nextId = 0;
  const log = { requests: 0, cancels: 0, renders: [], clears: 0, setSize: [], pixelRatio: [], contexts: [], textures: [], disposed: 0, madeWith: [] };
  const mq = {
    matches: reduced,
    queries: [],
    ...track('mq'),
  };
  const win = {
    innerWidth: 800,
    innerHeight: 600,
    devicePixelRatio: 2,
    scrollY: 0,
    ...track('win'),
    requestAnimationFrame(fn) {
      nextId += 1;
      log.requests += 1;
      raf.set(nextId, fn);
      return nextId;
    },
    cancelAnimationFrame(id) {
      log.cancels += 1;
      raf.delete(id);
    },
  };
  if (withMatchMedia) win.matchMedia = (q) => (mq.queries.push(q), mq);
  const doc = { defaultView: win, ...track('doc') };
  const glContext = { fake: 'context' };
  const canvas = {
    hidden: true,
    getContext(name, attrs) {
      log.contexts.push([name, attrs]);
      return name === context ? glContext : null;
    },
  };
  const renderer = {
    setPixelRatio: (r) => log.pixelRatio.push(r),
    setSize: (...a) => log.setSize.push(a),
    render: (scene, camera) => log.renders.push({ scene, camera }),
    clear: () => {
      log.clears += 1;
    },
  };
  const texture = { dispose: () => (log.disposed += 1) };
  const options = {
    canvas,
    win,
    random: mulberry32(7),
    makeRenderer: (c, ctx) => {
      log.madeWith.push([c, ctx]);
      if (makeRendererThrows) throw new TypeError('no renderer');
      return renderer;
    },
    loadTexture: (url, onLoad) => {
      log.textures.push({ url, onLoad });
      return texture;
    },
  };
  return {
    doc,
    win,
    canvas,
    renderer,
    texture,
    mq,
    log,
    listeners,
    options,
    glContext,
    /** Runs the one requested frame (the callback of the single pending request). */
    frame() {
      assert.equal(raf.size, 1, 'exactly one frame is requested');
      const [[id, fn]] = [...raf];
      raf.delete(id);
      fn(0);
    },
    pending: () => raf.size,
    /** The texture's load event. */
    loaded: () => log.textures[0].onLoad(texture),
  };
}

describe('makeContext', () => {
  test('asks the three names in order with the attributes, and returns the first context', () => {
    const calls = [];
    const canvas = { getContext: (name, attrs) => (calls.push([name, attrs]), name === 'webgl' ? { c: 1 } : null) };
    assert.deepEqual(makeContext(canvas), { c: 1 });
    assert.deepEqual(calls.map((c) => c[0]), ['webgl2', 'webgl']);
    for (const [, attrs] of calls) assert.equal(attrs, CONTEXT_ATTRIBUTES);
  });

  test('the names and attributes are three r149\'s (never failIfMajorPerformanceCaveat: true)', () => {
    assert.deepEqual([...CONTEXT_NAMES], ['webgl2', 'webgl', 'experimental-webgl']);
    assert.deepEqual({ ...CONTEXT_ATTRIBUTES }, {
      alpha: true, depth: true, stencil: true, antialias: false, premultipliedAlpha: true,
      preserveDrawingBuffer: false, powerPreference: 'default', failIfMajorPerformanceCaveat: false,
    });
    assert.ok(Object.isFrozen(CONTEXT_ATTRIBUTES) && Object.isFrozen(CONTEXT_NAMES));
  });

  test('no context, or a getContext that throws, is null', () => {
    assert.equal(makeContext({ getContext: () => null }), null);
    assert.equal(makeContext({ getContext: () => { throw new Error('boom'); } }), null);
  });
});

describe('the simulation', () => {
  test('createSim: the documented fields, the colour of the theme', () => {
    const sim = createSim(MIDNIGHT, { scrollY: 40 });
    assert.equal(sim.positions.length, 0);
    assert.ok(sim.positions instanceof Float32Array && sim.orig instanceof Float64Array);
    assert.deepEqual([sim.ripples, sim.mouseX, sim.mouseY, sim.scrollY, sim.lastScrollY, sim.hue], [[], 0, 0, 40, 40, START_HUE]);
    assert.equal(START_HUE, 220);
    assert.deepEqual(sim.rotation, { x: 0, y: 0 });
    assert.deepEqual(sim.offset, { x: 0, y: 0 });
    assert.equal(sim.base, MIDNIGHT);
    const want = new Color().setHSL(220 / 360, 0.9, 0.1);
    assert.deepEqual([sim.color.r, sim.color.g, sim.color.b], [want.r, want.g, want.b]);
    assert.equal(createSim(MIDNIGHT).scrollY, 0);
  });

  test('seedSim: x, y, z in that order from random, ranges, orig holds the unrounded doubles', () => {
    const sim = createSim(MIDNIGHT);
    const seq = [0.1, 0.2, 0.3, 0.9, 0.0, 1 - 1e-9];
    let n = 0;
    seedSim(sim, 2, () => seq[n++]);
    assert.equal(n, 6);
    const wantD = [(0.1 - 0.5) * 150, (0.2 - 0.5) * 150, (0.3 - 0.5) * 200, (0.9 - 0.5) * 150, (0.0 - 0.5) * 150, (1 - 1e-9 - 0.5) * 200];
    assert.deepEqual([...sim.orig], wantD);
    assert.deepEqual([...sim.positions], wantD.map(Math.fround));
    assert.notDeepEqual([...sim.positions], wantD, 'a Float32 rounding differs from the doubles');
    assert.ok(sim.orig instanceof Float64Array && sim.positions instanceof Float32Array);

    const big = createSim(MIDNIGHT);
    seedSim(big, 500, mulberry32(3));
    for (let i = 0; i < big.positions.length; i += 3) {
      assert.ok(Math.abs(big.positions[i]) <= 75 && Math.abs(big.positions[i + 1]) <= 75 && Math.abs(big.positions[i + 2]) <= 100);
    }
  });

  test('seedSim keeps the ripples, hue, mouse and scroll; resets the drift and the colour', () => {
    const sim = createSim(MIDNIGHT, { scrollY: 5 });
    addRipple(sim, 400, 300, 800, 600);
    moveMouse(sim, 800, 600, 800, 600);
    sim.hue = 100;
    sim.rotation.x = 1;
    sim.offset.y = 2;
    sim.color.setRGB(1, 1, 1);
    seedSim(sim, 3, mulberry32(1));
    assert.equal(sim.ripples.length, 1);
    assert.deepEqual([sim.mouseX, sim.mouseY, sim.hue, sim.scrollY], [1, 1, 100, 5]);
    assert.deepEqual([sim.rotation, sim.offset], [{ x: 0, y: 0 }, { x: 0, y: 0 }]);
    const want = new Color().setHSL(220 / 360, 0.9, 0.1);
    assert.equal(sim.color.r, want.r);
  });

  test('setBase: the colour at once; a theme s above 1 is clamped by three', () => {
    const sim = createSim(MIDNIGHT);
    setBase(sim, CYBER);
    assert.equal(sim.base, CYBER);
    const want = new Color().setHSL(290 / 360, 1, 0.2);
    assert.deepEqual([sim.color.r, sim.color.g, sim.color.b], [want.r, want.g, want.b]);
    const a = new Color().setHSL(0.6, 1.3, 0.6);
    const b = new Color().setHSL(0.6, 1, 0.6);
    assert.deepEqual([a.r, a.g, a.b], [b.r, b.g, b.b]);
  });

  test('addRipple and moveMouse: classic\'s formulas', () => {
    const sim = createSim(MIDNIGHT);
    addRipple(sim, 200, 150, 800, 600);
    assert.deepEqual(sim.ripples, [{ x: -37.5, y: 37.5, radius: 0, maxRadius: 80 }]);
    moveMouse(sim, 600, 150, 800, 600);
    assert.deepEqual([sim.mouseX, sim.mouseY], [0.5, -0.5]);
  });

  test('stepField: the hue cycles a tenth of a degree a frame, the drift and the rotation follow classic\'s numbers', () => {
    const sim = createSim(MIDNIGHT);
    stepField(sim);
    assert.ok(Math.abs(sim.hue - 220.1) < 1e-9);
    assert.equal(sim.rotation.y, 0.0008);
    assert.equal(sim.rotation.x, 0.0005);
    sim.hue = 359.95;
    stepField(sim);
    assert.ok(sim.hue >= 0 && sim.hue < 0.1, 'wraps at 360');
    sim.mouseX = 1;
    sim.mouseY = -1;
    sim.scrollY = 100;
    stepField(sim);
    assert.equal(sim.mouseX, 0.98);
    assert.equal(sim.lastScrollY, 100);
    assert.ok(sim.offset.x > 0 && sim.offset.y > 0);
  });

  // Roadmap §7 (v2.0.0): the particle field at 10,000. About 0.5 ms on the development machine; the fastest of 50, so a busy machine's pause does not fail it.
  test('stepField: one frame of 10,000 points with two ripples takes under 4 ms (the fastest of 50)', () => {
    const random = mulberry32(7);
    const sim = createSim(MIDNIGHT);
    seedSim(sim, 10000, random);
    addRipple(sim, 200, 150, 800, 600);
    addRipple(sim, 600, 450, 800, 600);
    let fastest = Infinity;
    for (let i = 0; i < 50; i++) {
      const start = performance.now();
      stepField(sim, random);
      fastest = Math.min(fastest, performance.now() - start);
    }
    assert.equal(sim.ripples.length, 2, 'both ripples lived through every timed frame');
    assert.ok(fastest < 4, `fastest of 50: ${fastest.toFixed(2)} ms`);
  });

  test('stepField: a point exactly at the cursor is not pushed and never becomes NaN', () => {
    const sim = createSim(MIDNIGHT);
    sim.positions = new Float32Array([0, 0, 0]);
    sim.orig = new Float64Array([0, 0, 0]);
    for (let i = 0; i < 10; i++) stepField(sim, mulberry32(1));
    assert.deepEqual([...sim.positions], [0, 0, 0]);
  });

  /** A sim with one point at (10, 10, 0) and a ripple centred on it; the mouse far away. */
  function ringSim(pointAt) {
    const sim = createSim(MIDNIGHT);
    sim.positions = new Float32Array([...pointAt, 0]);
    sim.orig = new Float64Array([...pointAt, 0]);
    sim.mouseX = 1;
    sim.mouseY = 1;
    sim.ripples.push({ x: 10, y: 10, radius: 0, maxRadius: 80 });
    return sim;
  }

  test('stepField: a point at a ripple\'s centre is not pushed, but the ring still draws and glows', () => {
    const inside = ringSim([10, 10]);
    const outside = ringSim([-50, -50]);
    let draws = 0;
    const counting = () => (draws += 1, 0.5);
    const rand2 = () => 0.5;
    for (let frame = 1; frame <= 6; frame++) {
      const before = draws;
      stepField(inside, counting);
      stepField(outside, rand2);
      assert.ok(inside.positions.every(Number.isFinite), 'no NaN');
      assert.deepEqual([...inside.positions], [10, 10, 0], 'not moved');
      if (frame <= 5) {
        // the ring is radius +- 5 around the centre: 0.9 .. 4.5 holds distance 0, 5.4 does not
        assert.equal(draws - before, 1, `frame ${frame} draws one number`);
        assert.notDeepEqual([inside.color.r, inside.color.g, inside.color.b], [outside.color.r, outside.color.g, outside.color.b], `frame ${frame}: the glow lerp ran`);
      } else {
        assert.equal(draws - before, 0, 'out of the ring');
      }
    }
  });

  test('stepField: a ripple lives 89 steps and then goes', () => {
    const sim = createSim(MIDNIGHT);
    sim.ripples.push({ x: 0, y: 0, radius: 0, maxRadius: 80 });
    let steps = 0;
    while (sim.ripples.length > 0 && steps < 200) {
      stepField(sim);
      steps += 1;
    }
    assert.equal(steps, 89);
  });
});

describe('createField, unavailable', () => {
  test('no context: reason webgl, the canvas stays hidden, nothing added or requested, nothing logged', () => {
    const spy = spyConsole();
    try {
      const w = world({ context: 'none' });
      const field = createField(w.doc, w.options);
      assert.equal(field.available, false);
      assert.equal(field.reason, 'webgl');
      assert.deepEqual(w.log.contexts.map((c) => c[0]), ['webgl2', 'webgl', 'experimental-webgl']);
      assert.equal(w.log.madeWith.length, 0, 'makeRenderer is never asked without a context');
      assert.equal(w.log.textures.length, 0);
      assert.equal(w.listeners.length, 0);
      assert.equal(w.log.requests, 0);
      field.apply({ on: true, count: 5000 });
      field.colors(CYBER);
      assert.equal(w.canvas.hidden, true);
      assert.equal(w.listeners.length, 0);
      assert.equal(w.log.requests, 0);
      assert.equal(w.log.renders.length + w.log.clears, 0);
      const s = field.state();
      assert.deepEqual([s.available, s.reason, s.on, s.count, s.running, s.points, s.frames, s.material], [false, 'webgl', true, 5000, false, 0, 0, null]);
      assert.deepEqual({ ...s.colors }, CYBER);
      field.stop();
      assert.equal(spy.calls(), 0);
    } finally {
      spy.restore();
    }
  });

  test('a makeRenderer that throws: reason renderer, the same, nothing logged or rethrown', () => {
    const spy = spyConsole();
    try {
      const w = world({ makeRendererThrows: true });
      const field = createField(w.doc, w.options);
      assert.equal(w.log.madeWith.length, 1);
      assert.equal(w.log.madeWith[0][1], w.glContext, 'it was handed the module\'s own context');
      assert.deepEqual([field.available, field.reason], [false, 'renderer']);
      assert.equal(w.canvas.hidden, true);
      assert.equal(w.listeners.length, 0);
      assert.equal(w.log.requests, 0);
      field.apply({ on: true, count: 10 });
      assert.equal(w.log.requests, 0);
      assert.equal(spy.calls(), 0);
    } finally {
      spy.restore();
    }
  });

  test('the real WebGLRenderer over a context that cannot work (getContextAttributes gives null): reason renderer, no console call', () => {
    const spy = spyConsole();
    try {
      const w = world();
      w.canvas.getContext = () => ({ getContextAttributes: () => null });
      const { makeRenderer, ...rest } = w.options;
      const field = createField(w.doc, rest);
      assert.deepEqual([field.available, field.reason], [false, 'renderer']);
      assert.equal(spy.calls(), 0);
    } finally {
      spy.restore();
    }
  });

  test('with no context at all the default makeRenderer is never reached (three would call getContext itself and log)', () => {
    const spy = spyConsole();
    try {
      const w = world({ context: 'none' });
      const { makeRenderer, ...rest } = w.options;
      const field = createField(w.doc, rest);
      assert.deepEqual([field.available, field.reason], [false, 'webgl']);
      assert.equal(spy.calls(), 0);
    } finally {
      spy.restore();
    }
  });
});

describe('createField, arguments', () => {
  test('the canvas must be an object with getContext and hidden, checked first', () => {
    const doc = { defaultView: {} };
    const msg = /^createField: canvas/;
    assert.throws(() => createField(doc, { canvas: null }), { name: 'TypeError', message: msg });
    assert.throws(() => createField(doc, { canvas: {} }), { name: 'TypeError', message: msg });
    assert.throws(() => createField(doc, { canvas: { getContext() {} } }), { name: 'TypeError', message: msg });
    assert.throws(() => createField(doc, { canvas: { hidden: true } }), { name: 'TypeError', message: msg });
    assert.throws(() => createField(doc, undefined), { name: 'TypeError', message: /^createField: options/ });
  });

  test('apply and colors check their values and name no value', () => {
    const w = world();
    const field = createField(w.doc, w.options);
    for (const bad of [null, {}, { on: 1, count: 5 }, { on: true, count: -1 }, { on: true, count: 1.5 }, { on: true, count: 1000001 }, { on: true, count: '5' }, { on: true }]) {
      assert.throws(() => field.apply(bad), { name: 'TypeError', message: /^createField: apply/ });
    }
    for (const bad of [null, {}, { ...MIDNIGHT, h: NaN }, { ...MIDNIGHT, opacity: Infinity }, { ...MIDNIGHT, s: '1' }]) {
      assert.throws(() => field.colors(bad), { name: 'TypeError', message: /^createField: colors/ });
    }
    assert.throws(() => createField(w.doc, { ...w.options, colors: { h: 1 } }), { name: 'TypeError', message: /^createField: colors/ });
    assert.throws(() => field.apply({ on: true, count: 'secret-value-7' }), (e) => !/secret-value-7/.test(e.message));
  });
});

describe('createField, available', () => {
  test('making it: the renderer over the module\'s context, the window\'s size, the passive listeners, one texture load', () => {
    const w = world();
    const field = createField(w.doc, w.options);
    assert.deepEqual([field.available, field.reason], [true, null]);
    assert.equal(w.log.madeWith.length, 1);
    assert.deepEqual([w.log.madeWith[0][0] === w.canvas, w.log.madeWith[0][1] === w.glContext], [true, true]);
    assert.deepEqual(w.log.pixelRatio, [2]);
    assert.deepEqual(w.log.setSize, [[800, 600, false]]);
    assert.deepEqual(w.log.textures.map((t) => t.url), [TEXTURE_URL]);
    assert.equal(TEXTURE_URL, 'img/circle.png');
    const added = w.listeners.map((l) => `${l.target}:${l.type}`).sort();
    assert.deepEqual(added, ['doc:mousemove', 'mq:change', 'win:click', 'win:resize', 'win:scroll']);
    for (const l of w.listeners.filter((x) => x.target !== 'mq')) assert.deepEqual(l.opts, { passive: true });
    assert.deepEqual(w.mq.queries, ['(prefers-reduced-motion: reduce)']);
    assert.equal(w.canvas.hidden, true, 'hidden until apply says on');
    assert.equal(w.pending(), 0, 'no loop before apply');
    assert.equal(field.state().running, false);
  });

  test('apply on starts the loop, shows the canvas and draws the points; off cancels, hides and clears', () => {
    const w = world();
    const field = createField(w.doc, w.options);
    field.apply({ on: true, count: 50 });
    assert.equal(w.canvas.hidden, false);
    let s = field.state();
    assert.deepEqual([s.on, s.count, s.points, s.running, s.frames], [true, 50, 50, true, 0]);
    assert.equal(w.pending(), 1);
    assert.equal(w.log.renders.length, 0, 'a running field draws in its frame');
    w.frame();
    s = field.state();
    assert.deepEqual([s.frames, s.running, w.pending(), w.log.renders.length], [1, true, 1, 1]);
    assert.ok(Math.abs(s.hue - 220.1) < 1e-9);
    field.apply({ on: true, count: 50 }); // equal: nothing changes
    assert.equal(w.log.cancels, 0);
    assert.equal(field.state().points, 50);
    const cancels = w.log.cancels;
    field.apply({ on: false, count: 50 });
    assert.equal(w.canvas.hidden, true);
    assert.equal(w.log.cancels, cancels + 1);
    assert.equal(w.pending(), 0);
    assert.equal(w.log.clears, 1);
    s = field.state();
    assert.deepEqual([s.on, s.points, s.running, s.material], [false, 0, false, null]);
  });

  test('count 0 with on: shown, no loop, cleared', () => {
    const w = world();
    const field = createField(w.doc, w.options);
    field.apply({ on: true, count: 0 });
    assert.deepEqual([w.canvas.hidden, w.pending(), w.log.clears, field.state().points, field.state().running], [false, 0, 1, 0, false]);
    field.apply({ on: true, count: 20 });
    assert.deepEqual([w.pending(), field.state().running], [1, true]);
    field.apply({ on: true, count: 0 });
    assert.deepEqual([w.pending(), field.state().running, w.log.clears], [0, false, 2]);
  });

  test('a frame copies the drift to the points and renders the scene with the camera', () => {
    const w = world();
    const field = createField(w.doc, w.options);
    field.apply({ on: true, count: 10 });
    w.frame();
    w.frame();
    assert.equal(w.log.renders.length, 2);
    const { scene, camera } = w.log.renders[1];
    assert.equal(scene.children.length, 1);
    const pts = scene.children[0];
    assert.ok(Math.abs(pts.rotation.y - 0.0016) < 1e-12 && Math.abs(pts.rotation.x - 0.001) < 1e-12);
    assert.equal(camera.position.z, 50);
    assert.equal(camera.fov, 75);
    assert.equal(camera.near, 10);
    assert.equal(camera.far, 1000);
    assert.equal(camera.aspect, 800 / 600);
    assert.equal(pts.geometry.attributes.position.count, 10);
    assert.equal(pts.material.size, 1.5);
    assert.equal(pts.material.sizeAttenuation, true);
    assert.equal(pts.material.transparent, true);
    assert.equal(pts.material.depthWrite, false);
    assert.equal(pts.material.opacity, MIDNIGHT.opacity);
    assert.equal(pts.material.map, w.texture);
  });

  test('the material\'s colour is the sim\'s: its channels are Midnight\'s, then Cyberpunk\'s at once with the new opacity', () => {
    const w = world();
    const field = createField(w.doc, w.options);
    field.apply({ on: true, count: 5 });
    const m0 = new Color().setHSL(220 / 360, 0.9, 0.1);
    assert.deepEqual(field.state().material, { opacity: 0.22, rgb: [m0.r, m0.g, m0.b] });
    field.colors(CYBER);
    const m1 = new Color().setHSL(290 / 360, 1, 0.2);
    assert.deepEqual(field.state().material, { opacity: 0.35, rgb: [m1.r, m1.g, m1.b] });
    assert.deepEqual({ ...field.state().colors }, CYBER);
    w.frame();
    const after = field.state().material.rgb;
    assert.notDeepEqual(after, [m1.r, m1.g, m1.b], 'the drift lerps towards the cycling hue');
  });

  test('colors with equal values does nothing: no frame, no reset of the drift', () => {
    const w = world({ reduced: true });
    const field = createField(w.doc, w.options);
    field.apply({ on: true, count: 5 });
    const frames = field.state().frames;
    field.colors({ ...MIDNIGHT });
    assert.equal(field.state().frames, frames);
    field.colors(CYBER);
    assert.equal(field.state().frames, frames + 1);
    field.colors({ ...CYBER });
    assert.equal(field.state().frames, frames + 1);

    const live = world();
    const f2 = createField(live.doc, live.options);
    f2.apply({ on: true, count: 5 });
    for (let i = 0; i < 3; i++) live.frame();
    const rgb = f2.state().material.rgb;
    f2.colors({ ...MIDNIGHT });
    assert.deepEqual(f2.state().material.rgb, rgb, 'a re-applied equal colour does not reset the colour');
  });

  test('colors before any points: the base is kept for the points made later', () => {
    const w = world();
    const field = createField(w.doc, w.options);
    field.colors(CYBER);
    assert.equal(w.log.renders.length + w.log.clears, 0);
    field.apply({ on: true, count: 5 });
    assert.equal(field.state().material.opacity, 0.35);
  });

  test('a click adds a ripple only while running; resize resizes with no style update', () => {
    const w = world();
    const field = createField(w.doc, w.options);
    const click = w.listeners.find((l) => l.type === 'click').fn;
    click({ clientX: 100, clientY: 100 });
    assert.equal(field.state().ripples, 0, 'not running');
    field.apply({ on: true, count: 5 });
    click({ clientX: 400, clientY: 300 });
    assert.equal(field.state().ripples, 1);

    w.win.innerWidth = 500;
    w.win.innerHeight = 700;
    w.listeners.find((l) => l.type === 'resize').fn();
    assert.deepEqual(w.log.setSize.at(-1), [500, 700, false]);
    const move = w.listeners.find((l) => l.type === 'mousemove').fn;
    move({ clientX: 500, clientY: 700 });
    w.win.scrollY = 30;
    w.listeners.find((l) => l.type === 'scroll').fn();
    w.frame();
    assert.ok(field.state().ripples >= 1);
    assert.equal(w.log.renders.at(-1).camera.aspect, 500 / 700);
  });

  test('a texture\'s load renders one frame only for a static field', () => {
    const live = world();
    const f1 = createField(live.doc, live.options);
    f1.apply({ on: true, count: 5 });
    live.loaded();
    assert.equal(live.log.renders.length, 0);
    assert.equal(f1.state().textured, true);

    const still = world({ reduced: true });
    const f2 = createField(still.doc, still.options);
    f2.apply({ on: true, count: 5 });
    assert.equal(f2.state().textured, false);
    const frames = f2.state().frames;
    still.loaded();
    assert.equal(f2.state().frames, frames + 1);
    assert.equal(f2.state().textured, true);
  });

  test('a count change removes the old Points from the scene and disposes its geometry and material; stop() disposes the last ones', () => {
    const w = world();
    const field = createField(w.doc, w.options);
    const watch = (pts) => {
      const seen = { geometry: 0, material: 0 };
      pts.geometry.addEventListener('dispose', () => (seen.geometry += 1));
      pts.material.addEventListener('dispose', () => (seen.material += 1));
      return seen;
    };
    field.apply({ on: true, count: 10 });
    w.frame();
    const { scene } = w.log.renders[0];
    assert.equal(scene.children.length, 1);
    const first = scene.children[0];
    const firstSeen = watch(first);
    field.apply({ on: true, count: 20 });
    assert.deepEqual(firstSeen, { geometry: 1, material: 1 }, 'the replaced Points\' geometry and material are disposed once each');
    assert.equal(scene.children.length, 1, 'exactly one Points is in the scene');
    const second = scene.children[0];
    assert.notEqual(second, first);
    assert.equal(first.parent, null, 'the old Points left the scene');
    const secondSeen = watch(second);
    field.apply({ on: false, count: 20 });
    assert.deepEqual([secondSeen, scene.children.length], [{ geometry: 1, material: 1 }, 0], 'off removes and disposes too');
    field.apply({ on: true, count: 30 });
    const third = scene.children[0];
    const thirdSeen = watch(third);
    assert.equal(scene.children.length, 1);
    field.stop();
    assert.deepEqual([thirdSeen, scene.children.length], [{ geometry: 1, material: 1 }, 0], 'stop() disposes the Points that are left');
  });

  test('stop(): every listener it added is removed, the frame cancelled, the canvas hidden, the texture disposed; later calls only record', () => {
    const w = world();
    const field = createField(w.doc, w.options);
    field.apply({ on: true, count: 5 });
    assert.ok(w.listeners.length > 0);
    field.stop();
    assert.equal(w.listeners.length, 0);
    assert.equal(w.pending(), 0);
    assert.equal(w.canvas.hidden, true);
    assert.equal(w.log.disposed, 1);
    const renders = w.log.renders.length;
    field.apply({ on: true, count: 9 });
    field.colors(CYBER);
    assert.deepEqual([w.canvas.hidden, w.pending(), w.log.renders.length], [true, 0, renders]);
    assert.deepEqual([field.state().on, field.state().count, field.state().colors.h], [true, 9, 290]);
    field.stop();
  });

  test('a window with no matchMedia is a field with motion', () => {
    const w = world({ withMatchMedia: false });
    const field = createField(w.doc, w.options);
    field.apply({ on: true, count: 5 });
    assert.equal(field.state().running, true);
    field.stop();
    assert.equal(w.listeners.length, 0);
  });
});

describe('createField, reduced motion', () => {
  test('no loop, no ripples; one render per change, after the texture and after a resize', () => {
    const w = world({ reduced: true });
    const field = createField(w.doc, w.options);
    field.apply({ on: true, count: 20 });
    assert.deepEqual([w.pending(), w.log.requests, field.state().running], [0, 0, false]);
    assert.equal(field.state().frames, 1, 'one frame for the apply');
    w.loaded();
    assert.equal(field.state().frames, 2);
    w.listeners.find((l) => l.type === 'click').fn({ clientX: 10, clientY: 10 });
    assert.equal(field.state().ripples, 0);
    field.apply({ on: true, count: 30 });
    assert.equal(field.state().frames, 3);
    field.apply({ on: true, count: 30 });
    assert.equal(field.state().frames, 3, 'equal values render nothing');
    field.colors(CYBER);
    assert.equal(field.state().frames, 4);
    w.listeners.find((l) => l.type === 'resize').fn();
    assert.equal(field.state().frames, 5);
    assert.equal(w.log.requests, 0);
    assert.equal(field.state().hue, 220);
  });

  test('the query\'s change: to reduce stops the loop and renders one frame, back starts it', () => {
    const w = world();
    const field = createField(w.doc, w.options);
    field.apply({ on: true, count: 10 });
    assert.equal(field.state().running, true);
    const change = w.listeners.find((l) => l.target === 'mq').fn;
    const frames = field.state().frames;
    change({ matches: true });
    assert.deepEqual([field.state().running, w.pending(), field.state().frames], [false, 0, frames + 1]);
    change({ matches: false });
    assert.deepEqual([field.state().running, w.pending()], [true, 1]);
  });
});
