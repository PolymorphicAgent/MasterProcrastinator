// The port against classic (v1.3.4, brief item 3): classic's own `animate` and `repelParticles`, cut out of js/particles.js by
// tests/helpers/classic-fn.js, run in a vm context whose globals are classic's, against v2's `stepField` with the same random generator.
// Positions, ripples, rotation, offset, hue and the colour must be equal with `===` after 120 frames of mouse moves, scrolls and ripples.
// The helper's own planted cases are here too.

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { Color } from '../../vendor/three/0.149.0/build/three.module.js';
import { classicFunctionSource, functionSourceOf } from '../helpers/classic-fn.js';
import { classicPath } from '../helpers/paths.js';
import { START_HUE, addRipple, createSim, moveMouse, seedSim, stepField } from '../../src/fx/particles.js';

const COLORS = { h: 220, s: 0.9, l: 0.1, opacity: 0.22 };
const POINTS = 400;
const FRAMES = 120;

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

/**
 * (`read()` gives JSON text: an object made in the vm's realm is not deep-equal to one of this realm's.)
 * Classic's two functions in a vm context with classic's globals. `positions` and `orig` are the starting layout (v2's seedSim, which is the
 * same draw order as classic's `init`); classic keeps its originals in an Array of doubles.
 */
function classicWorld(positions, orig, random, source) {
  const animate = source?.animate ?? classicFunctionSource(classicPath('js', 'particles.js'), 'animate');
  const repel = source?.repel ?? classicFunctionSource(classicPath('js', 'particles.js'), 'repelParticles');
  const context = vm.createContext({
    THREE: { Color },
    __random: random,
    __positions: positions,
    __orig: [...orig],
    __colors: COLORS,
  });
  vm.runInContext(
    `Math.random = __random;
     const state = { theme: 'dark' };
     const PARTICLE_COLORS = { dark: __colors };
     const camera = { position: { x: 0, y: 0, z: 50 } };
     const geometry = { attributes: { position: { array: __positions, needsUpdate: false } } };
     const particles = { rotation: { x: 0, y: 0 }, position: { x: 0, y: 0 } };
     const material = { color: new THREE.Color() };
     const targetColor = new THREE.Color();
     const renderer = { render() {} };
     const scene = {};
     let originalPositions = __orig;
     let ripples = [];
     let hue = 220;
     let mouseX = 0, mouseY = 0;
     let scrollY = 0, lastScrollY = 0;
     let animationId = null;
     function requestAnimationFrame() { return 1; }
     material.color.setHSL(__colors.h / 360, __colors.s, __colors.l);
     ${animate}
     ${repel}
     globalThis.__api = {
       animate,
       setMouse(x, y) { mouseX = x; mouseY = y; },
       setScroll(y) { scrollY = y; },
       addRipple(r) { ripples.push(r); },
       read() {
         return JSON.stringify({
           positions: Array.from(__positions), ripples: ripples.map((r) => ({ ...r })), hue, mouseX, mouseY,
           rotation: { ...particles.rotation }, offset: { ...particles.position },
           rgb: [material.color.r, material.color.g, material.color.b],
         });
       },
     };`,
    context,
  );
  return context.__api;
}

/** Runs both for FRAMES frames; returns the two final states and how many random numbers each drew after the layout. */
function runBoth({ mutate = {} } = {}) {
  const WIDTH = 1000;
  const HEIGHT = 800;
  const layout = createSim(COLORS);
  seedSim(layout, POINTS, mulberry32(11));
  const v2 = createSim(COLORS);
  seedSim(v2, POINTS, mulberry32(11));
  const v2random = mulberry32(99);
  let v2draws = 0;
  const countedV2 = () => (v2draws += 1, v2random());

  const classicRandom = mulberry32(99);
  let classicDraws = 0;
  const classic = classicWorld(new Float32Array(layout.positions), layout.orig, () => (classicDraws += 1, classicRandom()), mutate.source);

  const mouse = (x, y) => {
    moveMouse(v2, x, y, WIDTH, HEIGHT);
    classic.setMouse((x / WIDTH - 0.5) * 2, (y / HEIGHT - 0.5) * 2);
  };
  const scroll = (y) => {
    v2.scrollY = y;
    classic.setScroll(y);
  };
  const ripple = (x, y) => {
    addRipple(v2, x, y, WIDTH, HEIGHT);
    const nx = (x / WIDTH - 0.5) * 2;
    const ny = (y / HEIGHT - 0.5) * -2;
    classic.addRipple({ x: nx * 75, y: ny * 75, radius: 0, maxRadius: 80 });
  };

  for (let frame = 0; frame < FRAMES; frame++) {
    if (frame === 0) mouse(300, 250);
    if (frame === 40) mouse(800, 600);
    if (frame === 20) scroll(90);
    if (frame === 70) scroll(-30);
    if (frame === 10) ripple(500, 400);
    if (frame === 60) ripple(350, 300);
    stepField(v2, countedV2);
    classic.animate();
  }
  return { v2, classic: JSON.parse(classic.read()), v2draws, classicDraws };
}

describe('stepField against classic\'s animate and repelParticles', () => {
  test('120 frames with mouse moves, scrolls and ripples: everything equal with ===', () => {
    const { v2, classic, v2draws, classicDraws } = runBoth();
    assert.ok(v2draws > 0, 'a ripple ring met some points (the glow draws ran)');
    assert.equal(v2draws, classicDraws, 'the same number of random draws');
    assert.equal(classic.positions.length, v2.positions.length);
    for (let i = 0; i < v2.positions.length; i++) {
      if (classic.positions[i] !== v2.positions[i]) assert.fail(`position ${i}: classic ${classic.positions[i]}, v2 ${v2.positions[i]}`);
    }
    assert.deepEqual(classic.ripples, v2.ripples);
    assert.equal(classic.hue, v2.hue);
    assert.equal(classic.mouseX, v2.mouseX);
    assert.equal(classic.mouseY, v2.mouseY);
    assert.deepEqual(classic.rotation, v2.rotation);
    assert.deepEqual(classic.offset, v2.offset);
    assert.deepEqual(classic.rgb, [v2.color.r, v2.color.g, v2.color.b]);
    assert.ok(classic.hue !== START_HUE, 'the hue moved');
    assert.equal(classic.ripples.length, 1, 'the later ripple is still alive');
  });

  test('the colour moved from its base (the lerps ran), so the colour comparison is not between two constants', () => {
    const { classic } = runBoth();
    const base = new Color().setHSL(COLORS.h / 360, COLORS.s, COLORS.l);
    assert.notDeepEqual(classic.rgb, [base.r, base.g, base.b]);
  });

  test('a mutated classic is told apart: the pull-back on positions, the hue after the repulsion, a different draw order', () => {
    const animate = classicFunctionSource(classicPath('js', 'particles.js'), 'animate');
    const repel = classicFunctionSource(classicPath('js', 'particles.js'), 'repelParticles');
    const differs = (source) => {
      const { v2, classic } = runBoth({ mutate: { source } });
      return classic.positions.some((p, i) => p !== v2.positions[i]) || classic.hue !== v2.hue || classic.rgb.some((c, i) => c !== [v2.color.r, v2.color.g, v2.color.b][i]);
    };
    assert.equal(differs({ animate, repel }), false, 'the unmutated pair is equal');
    const pullOnPositions = repel.replace('(origX - px) * 0.01', '(positions[i] - px) * 0.01');
    assert.notEqual(pullOnPositions, repel);
    assert.equal(differs({ animate, repel: pullOnPositions }), true);
    const hueLate = animate.replace('hue = (hue + 0.1) % 360;', '').replace('repelParticles();', 'repelParticles();\n  hue = (hue + 0.1) % 360;');
    assert.notEqual(hueLate, animate);
    assert.equal(differs({ animate: hueLate, repel }), true);
    const lightnessFirst = repel.replace(
      'const glowColor = new THREE.Color();\n          const lightness = 0.3 + Math.random() * 0.2; // random slight glow',
      'const glowColor = new THREE.Color();\n          const lightness = 0.3 + Math.random() * 0.2; Math.random(); // random slight glow',
    );
    assert.notEqual(lightnessFirst, repel);
    assert.equal(differs({ animate, repel: lightnessFirst }), true);
  });
});

describe('classicFunctionSource', () => {
  test('cuts out a function by name, from "function" to its closing brace', () => {
    const src = 'const a = 1;\nfunction one(x, y = {}) {\n  if (x) { return 1; }\n  return 2;\n}\nfunction two() { return 3; }\n';
    assert.equal(functionSourceOf(src, 'one'), 'function one(x, y = {}) {\n  if (x) { return 1; }\n  return 2;\n}');
    assert.equal(functionSourceOf(src, 'two'), 'function two() { return 3; }');
  });

  test('the real ones: animate and repelParticles of classic\'s js/particles.js', () => {
    const animate = classicFunctionSource(classicPath('js', 'particles.js'), 'animate');
    assert.match(animate, /^function animate\(\) \{/);
    assert.match(animate, /renderer\.render\(scene, camera\);\n\}$/);
    const repel = classicFunctionSource(classicPath('js', 'particles.js'), 'repelParticles');
    assert.match(repel, /^function repelParticles\(\) \{/);
    assert.match(repel, /needsUpdate = true;\n\}$/);
  });

  test('refuses a brace in a string, a template or a comment, a missing name and a repeated one', () => {
    assert.throws(() => functionSourceOf("function f() { const s = '}'; }", 'f'), /brace in a string/);
    assert.throws(() => functionSourceOf('function f() { const s = `{x}`; }', 'f'), /brace in a string/);
    assert.throws(() => functionSourceOf('function f() { // }\n }', 'f'), /brace in a comment/);
    assert.throws(() => functionSourceOf('function f() { /* { */ }', 'f'), /brace in a comment/);
    assert.throws(() => functionSourceOf('function g() {}', 'f'), /found 0/);
    assert.throws(() => functionSourceOf('function f() {}\nfunction f() {}', 'f'), /found 2/);
    assert.throws(() => functionSourceOf('function f() { return 1;', 'f'), /not closed/);
    assert.throws(() => functionSourceOf('x', 'not a name'), TypeError);
  });

  test('a braceless string or comment with quotes in it is fine', () => {
    assert.equal(functionSourceOf("function f() { return 'it'; } // }", 'f'), "function f() { return 'it'; }");
    assert.equal(functionSourceOf('function f() { /* don\'t */ return 1; }', 'f'), "function f() { /* don't */ return 1; }");
  });
});
