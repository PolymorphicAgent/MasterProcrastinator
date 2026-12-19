// The particle background (roadmap section 5, "Particles (U1, U10)"; v1.3.4, brief items 3 and 4): a port of classic's js/particles.js and the
// renderer of js/globals.js onto three.js's module build. This is the one module that imports three.js and the one that names a WebGL context
// (core-greps). It has no DOM at import, no storage, no colour literal and logs nothing.
//
// Two parts. The simulation is plain data and pure functions (createSim, seedSim, setBase, stepField, addRipple, moveMouse): one frame of
// classic's `animate` without the render, tested against classic's own code. `createField` is the page's field: it makes a WebGL context on the
// page's own canvas, hands it to three.js (so three never asks for one itself and can never log its own "Error creating WebGL context"), and
// drives the loop. Without a context, or when the renderer cannot be made, it is unavailable: the canvas stays hidden, no listener is added, no
// frame is requested, nothing is thrown or logged, and `apply` and `colors` only record their values.

import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  Color,
  PerspectiveCamera,
  Points,
  PointsMaterial,
  Scene,
  TextureLoader,
  WebGLRenderer,
} from '../../vendor/three/0.149.0/build/three.module.js';

/** The context names, in three r149's own order. */
export const CONTEXT_NAMES = Object.freeze(['webgl2', 'webgl', 'experimental-webgl']);

/** What three requests for `{ alpha: true }` (never failIfMajorPerformanceCaveat: true). */
export const CONTEXT_ATTRIBUTES = Object.freeze({
  alpha: true,
  depth: true,
  stencil: true,
  antialias: false,
  premultipliedAlpha: true,
  preserveDrawingBuffer: false,
  powerPreference: 'default',
  failIfMajorPerformanceCaveat: false,
});

/** The particle texture, relative to the page as classic's is (img/ is served). */
export const TEXTURE_URL = 'img/circle.png';

/** The hue every field starts at, whatever the theme (classic's `let hue = 220`). */
export const START_HUE = 220;

const MAX_COUNT = 1000000;
const REDUCED_MOTION = '(prefers-reduced-motion: reduce)';
const MIDNIGHT_COLORS = Object.freeze({ h: 220, s: 0.9, l: 0.1, opacity: 0.22 });

/** The first non-null context of the three names, or null (a throw is null too). */
export function makeContext(canvas) {
  try {
    for (const name of CONTEXT_NAMES) {
      const context = canvas.getContext(name, CONTEXT_ATTRIBUTES);
      if (context) return context;
    }
  } catch {
    // getContext threw: no WebGL
  }
  return null;
}

// ---------------------------------------------------------------------------------------------------------------------------------
// The simulation.

/** A fresh simulation: no points yet (seedSim makes them), the colour of `colors` (`{ h, s, l, opacity }`). */
export function createSim(colors, { scrollY = 0 } = {}) {
  const sim = {
    positions: new Float32Array(0),
    orig: new Float64Array(0),
    ripples: [],
    mouseX: 0,
    mouseY: 0,
    scrollY,
    lastScrollY: scrollY,
    hue: START_HUE,
    rotation: { x: 0, y: 0 },
    offset: { x: 0, y: 0 },
    base: colors,
    color: new Color(),
    glow: new Color(),
    target: new Color(),
  };
  sim.color.setHSL(colors.h / 360, colors.s, colors.l);
  return sim;
}

/**
 * New points (classic's `init`): `orig` holds the doubles before the Float32 rounding, as classic's `originalPositions` does. Ripples, the hue,
 * the mouse and the scroll are kept (globals in classic); the drift and the colour start again (a new Points and material in classic).
 */
export function seedSim(sim, count, random = Math.random) {
  const positions = new Float32Array(count * 3);
  const orig = new Float64Array(count * 3);
  for (let i = 0; i < count * 3; i += 3) {
    const x = (random() - 0.5) * 150;
    const y = (random() - 0.5) * 150;
    const z = (random() - 0.5) * 200;
    positions[i] = x;
    positions[i + 1] = y;
    positions[i + 2] = z;
    orig[i] = x;
    orig[i + 1] = y;
    orig[i + 2] = z;
  }
  sim.positions = positions;
  sim.orig = orig;
  sim.rotation.x = 0;
  sim.rotation.y = 0;
  sim.offset.x = 0;
  sim.offset.y = 0;
  sim.color.setHSL(sim.base.h / 360, sim.base.s, sim.base.l);
}

/** A theme change on a live material (classic's `applyThemeToDOM`): the colour at once; the drift then lerps towards the cycling hue. */
export function setBase(sim, colors) {
  sim.base = colors;
  sim.color.setHSL(colors.h / 360, colors.s, colors.l);
}

/** One frame of classic's `animate` without the render, in classic's order. */
export function stepField(sim, random = Math.random) {
  sim.hue = (sim.hue + 0.1) % 360;

  const scrollDiff = sim.scrollY - sim.lastScrollY;
  sim.lastScrollY = sim.scrollY;

  sim.rotation.y += 0.0008;
  sim.rotation.x += 0.0005;

  sim.mouseX *= 0.98;
  sim.mouseY *= 0.98;

  sim.offset.x += (sim.mouseX * 0.5 - sim.offset.x) * 0.02;
  sim.offset.y += (-sim.mouseY * 0.5 - sim.offset.y + scrollDiff * 0.5) * 0.02;

  repel(sim, random);

  sim.target.setHSL(sim.hue / 360, sim.base.s, sim.base.l);
  sim.color.lerp(sim.target, 0.05);
}

/** Classic's `repelParticles`: cursor repulsion, the elastic pull-back, and the click ripples. */
function repel(sim, random) {
  const positions = sim.positions;
  const orig = sim.orig;
  const { mouseX, mouseY } = sim;

  for (let i = 0; i < positions.length; i += 3) {
    const origX = orig[i];
    const origY = orig[i + 1];
    const origZ = orig[i + 2];

    const px = positions[i];
    const py = positions[i + 1];
    const pz = positions[i + 2];

    // Cursor repulsion in 2D screen space (the camera sits at x = 0, y = 0)
    const dx = px - 0 - mouseX * 50;
    const dy = py - 0 + mouseY * 50;
    const distSq = dx * dx + dy * dy;

    // A point exactly at the cursor is not pushed (classic divides by zero and the point becomes NaN for good)
    if (distSq < 2000 && distSq !== 0) {
      const dist = Math.sqrt(distSq);
      const force = (1 - dist / 100) * 0.25;
      positions[i] += (dx / dist) * force;
      positions[i + 1] += (dy / dist) * force;
    }

    // Elastic pull-back to the original position
    positions[i] += (origX - px) * 0.01;
    positions[i + 1] += (origY - py) * 0.01;
    positions[i + 2] += (origZ - pz) * 0.01;
  }

  // Wave propagation from clicks
  const ripples = sim.ripples;
  for (let r = ripples.length - 1; r >= 0; r--) {
    const ripple = ripples[r];
    ripple.radius += 0.9;

    for (let i = 0; i < positions.length; i += 3) {
      const dx = positions[i] - ripple.x;
      const dy = positions[i + 1] - ripple.y;
      const dist = Math.sqrt(dx * dx + dy * dy);

      if (dist > ripple.radius - 5 && dist < ripple.radius + 5) {
        // Only the push is skipped at a ripple's centre; the glow below still runs, so the random sequence and the colour stay classic's
        if (dist !== 0) {
          const force = 0.4 * (1 - dist / ripple.maxRadius);
          positions[i] += (dx / dist) * force;
          positions[i + 1] += (dy / dist) * force;
        }

        // Light flash effect: increase brightness briefly
        const lightness = 0.3 + random() * 0.2;
        sim.glow.setHSL(sim.hue / 360, 0.9, lightness);
        sim.color.lerp(sim.glow, 0.02);
      }
    }

    // Remove the ripple after it exceeds its maximum
    if (ripple.radius > ripple.maxRadius) ripples.splice(r, 1);
  }
}

/** Classic's click: a ripple at the click's place in the field's own units. */
export function addRipple(sim, clientX, clientY, width, height) {
  const x = (clientX / width - 0.5) * 2;
  const y = (clientY / height - 0.5) * -2;
  sim.ripples.push({ x: x * 75, y: y * 75, radius: 0, maxRadius: 80 });
}

/** Classic's mouse parallax input. */
export function moveMouse(sim, clientX, clientY, width, height) {
  sim.mouseX = (clientX / width - 0.5) * 2;
  sim.mouseY = (clientY / height - 0.5) * 2;
}

// ---------------------------------------------------------------------------------------------------------------------------------
// The field.

function checkColors(p, fn) {
  if (p === null || typeof p !== 'object') throw new TypeError(`${fn}: colors must be an object`);
  for (const name of ['h', 's', 'l', 'opacity']) {
    if (typeof p[name] !== 'number' || !Number.isFinite(p[name])) throw new TypeError(`${fn}: colors.${name} must be a finite number`);
  }
  return Object.freeze({ h: p.h, s: p.s, l: p.l, opacity: p.opacity });
}

function defaultMakeRenderer(canvas, context) {
  return new WebGLRenderer({ canvas, context });
}

function defaultLoadTexture(url, onLoad) {
  return new TextureLoader().load(url, onLoad, undefined, () => {});
}

/**
 * The page's field. `options`: `{ canvas, win, makeRenderer, loadTexture, random, colors }` (the three functions are injection points for the unit
 * tests). Returns a frozen `{ available, reason, apply(values), colors(p), state(), stop() }`.
 */
export function createField(doc, options) {
  if (options === null || typeof options !== 'object') throw new TypeError('createField: options must be an object');
  const canvas = options.canvas;
  if (canvas === null || typeof canvas !== 'object' || typeof canvas.getContext !== 'function' || !('hidden' in canvas)) {
    throw new TypeError('createField: canvas must be an object with getContext and hidden');
  }
  const win = options.win ?? doc.defaultView;
  const makeRenderer = options.makeRenderer ?? defaultMakeRenderer;
  const loadTexture = options.loadTexture ?? defaultLoadTexture;
  const random = options.random ?? Math.random;
  let base = checkColors(options.colors ?? MIDNIGHT_COLORS, 'createField');

  // The B5 rule: the renderer is made only after a WebGL context could be made, and over that context.
  let renderer = null;
  let reason = null;
  const context = makeContext(canvas);
  if (context === null) {
    reason = 'webgl';
  } else {
    try {
      renderer = makeRenderer(canvas, context);
      renderer.setPixelRatio(win.devicePixelRatio);
      renderer.setSize(win.innerWidth, win.innerHeight, false);
    } catch {
      // The probe passed, so the only throws left are the environment's (a context lost in between): no field, nothing logged
      renderer = null;
      reason = 'renderer';
    }
  }
  const available = renderer !== null;

  let wantOn = false;
  let wantCount = 0;
  let drawnOn = null;
  let drawnCount = null;
  let stopped = false;
  let frames = 0;
  let textured = false;
  let rafId = null;
  let reduced = false;

  let camera = null;
  let scene = null;
  let sim = null;
  let texture = null;
  let points = null;
  let mq = null;

  function renderFrame() {
    renderer.render(scene, camera);
    frames += 1;
  }

  function removePoints() {
    if (points === null) return;
    scene.remove(points);
    points.geometry.dispose();
    points.material.dispose();
    points = null;
  }

  function frame() {
    rafId = win.requestAnimationFrame(frame);
    stepField(sim, random);
    if (points !== null) {
      points.rotation.x = sim.rotation.x;
      points.rotation.y = sim.rotation.y;
      points.position.x = sim.offset.x;
      points.position.y = sim.offset.y;
      points.geometry.attributes.position.needsUpdate = true;
      renderFrame();
    }
  }

  /** The loop runs exactly while available, on, with points and no reduced motion. */
  function syncLoop() {
    const should = available && !stopped && drawnOn === true && drawnCount > 0 && !reduced;
    if (should && rafId === null) {
      rafId = win.requestAnimationFrame(frame);
    } else if (!should && rafId !== null) {
      win.cancelAnimationFrame(rafId);
      rafId = null;
    }
  }

  /** One static frame: the points as they are, or a cleared canvas when there are none. */
  function drawStatic() {
    if (points !== null) renderFrame();
    else renderer.clear();
  }

  const onMove = (e) => moveMouse(sim, e.clientX, e.clientY, win.innerWidth, win.innerHeight);
  const onScroll = () => {
    sim.scrollY = win.scrollY;
  };
  const onClick = (e) => {
    if (rafId === null) return; // a static field has no ripples
    addRipple(sim, e.clientX, e.clientY, win.innerWidth, win.innerHeight);
  };
  const onResize = () => {
    camera.aspect = win.innerWidth / win.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(win.innerWidth, win.innerHeight, false);
    if (rafId === null && points !== null) renderFrame();
  };
  const onMotion = (e) => {
    reduced = typeof e?.matches === 'boolean' ? e.matches : mq.matches === true;
    syncLoop();
    if (rafId === null && points !== null) renderFrame();
  };
  const PASSIVE = { passive: true };

  if (available) {
    camera = new PerspectiveCamera(75, win.innerWidth / win.innerHeight, 10, 1000);
    camera.position.z = 50;
    scene = new Scene();
    sim = createSim(base, { scrollY: win.scrollY });
    if (typeof win.matchMedia === 'function') {
      mq = win.matchMedia(REDUCED_MOTION);
      reduced = mq.matches === true;
      mq.addEventListener('change', onMotion);
    }
    doc.addEventListener('mousemove', onMove, PASSIVE);
    win.addEventListener('scroll', onScroll, PASSIVE);
    win.addEventListener('click', onClick, PASSIVE);
    win.addEventListener('resize', onResize, PASSIVE);
    // Loaded once per field; an error is ignored. A frame follows the load, since a static field draws blank points before it.
    const loaded = loadTexture(TEXTURE_URL, (tex) => {
      if (tex) texture = tex;
      textured = true;
      if (!stopped && rafId === null && points !== null) renderFrame();
    });
    if (texture === null && loaded) texture = loaded;
  }

  function apply(values) {
    if (values === null || typeof values !== 'object') throw new TypeError('createField: apply values must be an object');
    const { on, count } = values;
    if (typeof on !== 'boolean') throw new TypeError('createField: apply on must be a boolean');
    if (!Number.isSafeInteger(count) || count < 0 || count > MAX_COUNT) throw new TypeError('createField: apply count must be a safe integer from 0 to 1,000,000');
    wantOn = on;
    wantCount = count;
    if (!available || stopped) return;

    const changed = on !== drawnOn || count !== drawnCount;
    if (changed) {
      removePoints();
      drawnOn = on;
      drawnCount = count;
      if (on && count > 0) {
        seedSim(sim, count, random);
        const geometry = new BufferGeometry();
        geometry.setAttribute('position', new BufferAttribute(sim.positions, 3));
        const material = new PointsMaterial({
          map: texture,
          size: 1.5,
          sizeAttenuation: true,
          transparent: true,
          opacity: base.opacity,
          depthWrite: false,
          blending: AdditiveBlending,
        });
        material.color = sim.color; // the step's lerps are the material's
        points = new Points(geometry, material);
        scene.add(points);
      }
    }
    canvas.hidden = !on;
    syncLoop();
    if (changed && rafId === null) drawStatic();
  }

  function colors(p) {
    const next = checkColors(p, 'createField');
    const differs = next.h !== base.h || next.s !== base.s || next.l !== base.l || next.opacity !== base.opacity;
    if (!differs) return;
    base = next;
    if (!available || stopped) return;
    setBase(sim, next);
    if (points !== null) points.material.opacity = next.opacity;
    if (rafId === null && points !== null) renderFrame();
  }

  function state() {
    const material = points === null ? null : Object.freeze({ opacity: points.material.opacity, rgb: Object.freeze([sim.color.r, sim.color.g, sim.color.b]) });
    return Object.freeze({
      available,
      reason,
      on: wantOn,
      count: wantCount,
      running: rafId !== null,
      frames,
      points: points === null ? 0 : drawnCount,
      ripples: sim === null ? 0 : sim.ripples.length,
      hue: sim === null ? START_HUE : sim.hue,
      textured,
      colors: Object.freeze({ h: base.h, s: base.s, l: base.l, opacity: base.opacity }),
      material,
    });
  }

  function stop() {
    if (stopped) return;
    stopped = true;
    canvas.hidden = true;
    if (!available) return;
    if (rafId !== null) {
      win.cancelAnimationFrame(rafId);
      rafId = null;
    }
    doc.removeEventListener('mousemove', onMove, PASSIVE);
    win.removeEventListener('scroll', onScroll, PASSIVE);
    win.removeEventListener('click', onClick, PASSIVE);
    win.removeEventListener('resize', onResize, PASSIVE);
    if (mq !== null) mq.removeEventListener('change', onMotion);
    removePoints();
    if (texture !== null && typeof texture.dispose === 'function') texture.dispose();
  }

  return Object.freeze({ available, reason, apply, colors, state, stop });
}
