// src/fx/control.js (v1.3.4, item 5; roadmap sections 4.5 and 5): the page's one particle controller. It reads the particle values (the
// stored fields of `mp.settings`' `particles`, the rest seeded from classic's three keys, `particlesOf`), drives the field with them, follows
// another tab's and classic's changes and the shown theme's particle colours (the active one's, or a preview's), and stores a user's change
// through the store.
//
// It never writes at creation, at a refresh or on an event: only `change` with `save` on writes, and only through `store.mutateKey` (so
// `mp.settings` keeps its one writer, store.js, and its read-modify-write; the classic keys are read inside the apply, in the store's
// synchronous in-lock step, so they are fresh). A refusal or a failure is a result, never a throw or a rejection. No DOM, no three.js, no
// storage word (the adapter is passed in), no log. A caller's mistake is a TypeError that names the function and the argument, never a value.

import { KEYS, PARTICLE_SEED_KEYS, nextParticles, particlesOf, particlesPatch, readVerdict } from '../core/schema.js';

export const PARTICLES_NOT_SAVED = "Couldn't save the particle settings, so they apply to this page only.";

const FOLLOWED_KEYS = Object.freeze([KEYS.settings, ...Object.values(PARTICLE_SEED_KEYS)]);

const typeError = (fn, what) => new TypeError(`${fn}: ${what}`);
const hasFunctions = (v, names) => v !== null && typeof v === 'object' && names.every((n) => typeof v[n] === 'function');
const throwLater = (err) => setTimeout(() => { throw err; });

/** What the store's `mutateKey` result means to the page: `{ status: 'saved' | 'unchanged' }` or `{ status: 'failed', cause }`. */
function statusOf(res) {
  if (res === null || typeof res !== 'object') return Object.freeze({ status: 'failed', cause: 'unexpected' });
  if (res.status === 'written') return Object.freeze({ status: 'saved' });
  if (res.status === 'noop') return Object.freeze({ status: 'unchanged' });
  if (res.status === 'refused' && typeof res.reason === 'string') return Object.freeze({ status: 'failed', cause: res.reason });
  if (res.status === 'failed' && typeof res.cause === 'string') return Object.freeze({ status: 'failed', cause: res.cause });
  return Object.freeze({ status: 'failed', cause: 'unexpected' });
}

export function createParticleControl(options) {
  if (options === null || typeof options !== 'object') throw typeError('createParticleControl', 'options must be an object');
  const { local, field, theme } = options;
  if (!hasFunctions(local, ['get', 'onChange'])) throw typeError('createParticleControl', 'local must have get and onChange');
  if (!hasFunctions(field, ['apply', 'colors', 'state'])) throw typeError('createParticleControl', 'field must have apply, colors and state');
  if (!hasFunctions(theme, ['current', 'onApply'])) throw typeError('createParticleControl', 'theme must have current and onApply');

  let store = null;
  let values = Object.freeze({ on: true, count: 0, max: 0 });
  let source = 'stored';
  let inflight = 0;
  let stale = false;
  const listeners = new Set();

  const read = (key) => {
    try {
      const v = local.get(key);
      return typeof v === 'string' ? v : null;
    } catch {
      return null; // a read that throws counts as absent
    }
  };

  const readClassicRaws = () => ({
    particles: read(PARTICLE_SEED_KEYS.particles),
    particlesCount: read(PARTICLE_SEED_KEYS.particlesCount),
    particlesMax: read(PARTICLE_SEED_KEYS.particlesMax),
  });

  function readSettings() {
    const verdict = readVerdict(KEYS.settings, read(KEYS.settings));
    return verdict.state === 'unreadable' ? {} : verdict.value;
  }

  function state() {
    const f = field.state();
    return Object.freeze({
      on: values.on,
      count: values.count,
      max: values.max,
      source,
      available: f.available,
      reason: f.reason,
      running: f.running,
      frames: f.frames,
      points: f.points,
      ripples: f.ripples,
      hue: f.hue,
      textured: f.textured,
      colors: f.colors,
      material: f.material,
    });
  }

  function notify() {
    const s = state();
    for (const fn of [...listeners]) {
      try {
        fn(s);
      } catch (err) {
        throwLater(err);
      }
    }
  }

  /** Make `next` (and `from`) the page's values: the field first, then the listeners, when anything shown changed. */
  function show(next, from) {
    const changed = next.on !== values.on || next.count !== values.count || next.max !== values.max || from !== source;
    values = Object.freeze({ on: next.on, count: next.count, max: next.max });
    source = from;
    field.apply({ on: values.on, count: values.count });
    if (changed) notify();
  }

  /** Read what storage says now and show it. Writes nothing. */
  function refresh() {
    show(particlesOf(readSettings(), readClassicRaws()), 'stored');
  }

  function connect(s) {
    if (!hasFunctions(s, ['mutateKey'])) throw typeError('connect', 'store must have a mutateKey function');
    store = s;
  }

  async function save(change) {
    inflight += 1;
    let result;
    try {
      const res = await store.mutateKey(KEYS.settings, (value) => particlesPatch(value, readClassicRaws(), change), { name: 'particles' });
      result = statusOf(res);
    } catch {
      result = Object.freeze({ status: 'failed', cause: 'unexpected' }); // never a rejection
    } finally {
      inflight -= 1;
    }
    // The control's own writes fire no storage event in this page: show what storage holds now (the change, or a later write by another tab).
    if (inflight === 0) {
      const wasStale = stale;
      if (result.status !== 'failed' || wasStale) {
        stale = false;
        try {
          refresh();
        } catch (err) {
          throwLater(err);
        }
      }
    }
    return result;
  }

  function change(c, opts = {}) {
    if (opts === null || typeof opts !== 'object') throw typeError('change', 'options must be an object');
    const save_ = opts.save === undefined ? true : opts.save;
    if (typeof save_ !== 'boolean') throw typeError('change', 'options.save must be a boolean');
    const next = nextParticles(values, c); // a bad change is a TypeError at once, before anything changes
    show(next, 'page');
    if (!save_ || store === null) return Promise.resolve(Object.freeze({ status: 'page-only' }));
    return save(c);
  }

  function onChange(fn) {
    if (typeof fn !== 'function') throw typeError('onChange', 'fn must be a function');
    listeners.add(fn);
    return () => { listeners.delete(fn); };
  }

  field.colors(theme.current().theme.particles);
  refresh();
  theme.onApply((cur, shown) => field.colors(shown.particles));
  local.onChange((e) => {
    const key = e === null || typeof e !== 'object' ? undefined : e.key;
    if (key !== null && key !== undefined && !FOLLOWED_KEYS.includes(key)) return;
    if (inflight > 0) {
      stale = true; // applied when the write settles, so the slider never jumps back while the page's own write waits for the lock
      return;
    }
    refresh();
  });

  return Object.freeze({ state, change, connect, refresh, onChange });
}
