// tests/helpers/fake-reminders.js (v1.8.2, Part 3): a fake of the reminders engine (src/net/reminders.js) for the unit tests of the UI over it: the same method
// names, a settable `state()` with its listeners, and recorded presses with planned answers. It makes no request and holds no key, token or topic of its own.
//
//   const r = fakeReminders({ mode: 'on', topic: 'a-topic_of_16_chars' });
//   r.set({ running: true })        changes the state and tells the listeners
//   r.answers.unlock = { status: 'failed', cause: 'refused' }     or a function of the arguments (it may return a promise); a press without one answers ok
//   r.calls                         [[method, ...args]] in order; r.named('status') the calls of one method
//   r.listeners                     the subscribed functions (a `dispose` takes its own away)

const METHODS = ['unlock', 'setTopic', 'pause', 'resume', 'turnOff', 'change', 'test', 'status', 'devices', 'forget'];

export const FAKE_STATUS = Object.freeze({
  status: 'ok', count: 0, lastSync: null, expires: Date.UTC(2027, 0, 25, 12), sent: 0, dropped: Object.freeze({ limit: 0, late: 0, failed: 0 }), lastError: null,
});

const DEFAULT_ANSWERS = Object.freeze({
  status: FAKE_STATUS,
  devices: Object.freeze({ status: 'ok', devices: Object.freeze([]) }),
  test: Object.freeze({ status: 'ok', sent: true, error: null }),
});

export function fakeReminders(initial = {}) {
  let state = {
    mode: 'locked', forgotten: false, waiting: false, cause: null, running: false, quiet: false, unreadable: false, topic: null, includeTitles: false,
    defaults: Object.freeze([]), allDayTime: '09:00', report: Object.freeze({ at: null, count: 0, untitled: 0, over: 0, far: 0, titles: false }), ...initial,
  };
  const listeners = new Set();
  const fake = {
    calls: [],
    answers: {},
    listeners,
    named: (name) => fake.calls.filter((c) => c[0] === name),
    state: () => Object.freeze({ ...state }),
    fresh: () => fake.state(),
    onChange(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    set(patch) {
      state = { ...state, ...patch };
      for (const fn of [...listeners]) fn(fake.state());
    },
  };
  for (const name of METHODS) {
    fake[name] = (...args) => {
      fake.calls.push([name, ...args]);
      const answer = fake.answers[name] ?? DEFAULT_ANSWERS[name] ?? { status: 'ok' };
      return Promise.resolve(typeof answer === 'function' ? answer(...args) : answer);
    };
  }
  return fake;
}
