// Shared by the specs that look at classic's deferred deletion (v1.1.3, B8): the queue in `mp.pendingDeletes`, the clock, and
// the processor. Not a spec itself.
//
// Time. A test that needs a day to pass installs a fake clock before its first navigation (`await page.clock.install()`; time
// still flows) and then calls `pastTheDay(page)`, or the two steps of `fastForward`. A test that checks that something was NOT
// deleted, or that the queue was kept, first awaits `processNow(page)` (`processDueDeletes()` in the page: the load's run and the
// 20-minute tick start one too, and a call made while a run is going returns that run's promise), so it reads the state after the
// processing and not before it.

import { readFiles } from '../../helpers/seed.js';

export const QUEUE_KEY = 'mp.pendingDeletes';
export const PROTECTED_KEY = 'mp.protectedFiles';
export const DAY = 24 * 60 * 60 * 1000;

/** The raw string of the queue, or null. */
export const queueRaw = (page) => page.evaluate((key) => localStorage.getItem(key), QUEUE_KEY);

/** The parsed queue ([] when the key is absent). */
export async function queueOf(page) {
  const raw = await queueRaw(page);
  return raw === null ? [] : JSON.parse(raw);
}

/** The ids in the queue, in order. */
export const queuedIds = async (page) => (await queueOf(page)).map((e) => e.id);

/** Write the queue the way a test wants it (a string is written as it is, anything else as JSON). */
export function writeQueue(page, value) {
  return page.evaluate(([key, v]) => localStorage.setItem(key, v), [QUEUE_KEY, typeof value === 'string' ? value : JSON.stringify(value)]);
}

/** Run the processor now and wait for its run to end. */
export const processNow = (page) => page.evaluate(() => processDueDeletes());

/** The ids of the stored file records. */
export const fileIds = async (page) => (await readFiles(page)).map((f) => f.id);

/** Let 24 hours and 5 seconds pass on the page's fake clock, then let the processor run to its end. */
export async function pastTheDay(page) {
  await page.clock.fastForward('24:00:05');
  await processNow(page);
}

/** Every call to deleteFileById from now on, with its arguments (the page's wrapper keeps the original behaviour). */
export async function recordDeletes(page) {
  await page.evaluate(() => {
    window.__deleteCalls = [];
    const original = window.deleteFileById;
    window.deleteFileById = function (id, opts) {
      window.__deleteCalls.push({ id, abortOnDeadline: !!(opts && opts.abortOnDeadline) });
      return original.apply(this, arguments);
    };
  });
  return () => page.evaluate(() => window.__deleteCalls.slice());
}

/**
 * Do one side effect in the page, once, right after the first real delete of the processor's run has resolved: the run is then
 * between two entries (v1.1.3, R17). The effect is plain data (the page's CSP forbids building code from a string):
 *   { reference: id }   another tab's sealed commit makes the first task reference this file id
 *   { append: entry }   another tab appends this entry to mp.pendingDeletes
 * The wrapper keeps `deleteFileById`'s own behaviour. Install it after the page has loaded and before the run starts.
 */
export async function afterFirstDelete(page, effect) {
  await page.evaluate((effect) => {
    const original = window.deleteFileById;
    let calls = 0;
    window.deleteFileById = async function () {
      const result = await original.apply(this, arguments);
      if (++calls === 1) {
        if (effect.reference) {
          const list = JSON.parse(localStorage.getItem('hw.tasks'));
          list[0].attachments = [{ id: effect.reference, name: effect.reference + '.txt', type: 'text/plain' }];
          storeWriteTasks(JSON.stringify(list)); // as a 1.1 commit writes: the seal, then the list
        }
        if (effect.append) {
          const queue = JSON.parse(localStorage.getItem('mp.pendingDeletes'));
          queue.push(effect.append);
          localStorage.setItem('mp.pendingDeletes', JSON.stringify(queue));
        }
      }
      return result;
    };
  }, effect);
}
