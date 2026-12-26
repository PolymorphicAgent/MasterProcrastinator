// The reminders each device has asked for (v1.8.1): the check of a schedule that arrives, and what is held until it is
// sent. No side effects when imported.
//
// A reminder is { rid, fireAt, title? }. Its fire time is fireAt rounded up to a whole minute, the only one kept. A batch is
// all reminders of one device with one fire time, and becomes one message. A batch exists here as an entry of its own from
// its first claim on: { fireAt, tries, nextAt, sending }. Its reminders are those with that fire time, so a batch never
// outlives its last reminder.
//
// "Never twice": a reminder whose fire time has passed is kept only if it is already held unsent. firedTo, the latest fire
// time ever claimed, keeps a clock set back a little from sending again; one that is more than a day ahead of the clock is
// not believed.
//
// Everything is synchronous, like devices.mjs: the caller adds no await between a check and the change it allows. This
// module writes no file, has no timer and logs nothing. What leaves it is a copy, and every lookup is in a Map, so no id
// or rid can reach a prototype.

export const MINUTE = 60_000;
export const DAY = 86_400_000;
/** The most reminders one device may hold, and all devices together. */
export const MAX_PER_DEVICE = 1000;
export const MAX_REMINDERS = 50_000;
/** A batch is given up after this many tries. */
export const MAX_TRIES = 5;
export const RID = /^[A-Za-z0-9_-]{1,40}$/;
/** Why a message was not delivered, as status shows it. */
export const REASONS = Object.freeze(['rejected', 'busy', 'server', 'network', 'stopped']);

const MAX_AHEAD_MS = 400 * DAY;
const MAX_TITLE = 120;
/** A device with no sync and no reminder left is forgotten after this long. */
const IDLE_MS = 30 * DAY;
/** The waits after tries 1 to 4, and the longest a Retry-After is believed (which is the longest of the waits). */
const WAITS_MS = [MINUTE, 5 * MINUTE, 30 * MINUTE, 120 * MINUTE];
const MAX_WAIT_S = 7200;
// Control characters and the two Unicode line separators.
const BREAKS = /[\p{Cc}\u2028\u2029]+/gu;

/** Is `n` a time that can be a fire time: a whole minute, 0 or more? */
export function isFireTime(n) {
  return Number.isSafeInteger(n) && n >= 0 && n % MINUTE === 0;
}

/**
 * A title as it is kept: well-formed, no control characters or line breaks (each run becomes one space), at most 120 code
 * points, trimmed. Undefined when nothing is left. Cleaning a clean title changes nothing.
 */
export function cleanTitle(text) {
  const flat = text.toWellFormed().replace(BREAKS, ' ').trim();
  const cut = [...flat].slice(0, MAX_TITLE).join('').trim();
  return cut === '' ? undefined : cut;
}

const isPlain = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const own = (object, name) => (Object.hasOwn(object, name) ? object[name] : undefined);

/**
 * The reminders of the body of PUT schedule: an array of { rid, fireAt, title? } with fireAt rounded up to the minute, or
 * the text of the error. Only those three fields are read, each as the object's own.
 *
 * @param object the body as parsed from JSON, or null.
 * @param now milliseconds.
 */
export function parseReminders(object, now) {
  const list = isPlain(object) ? own(object, 'reminders') : undefined;
  if (!Array.isArray(list)) return 'bad schedule';
  if (list.length > MAX_PER_DEVICE) return `at most ${MAX_PER_DEVICE} reminders`;
  const seen = new Set();
  const reminders = [];
  for (const item of list) {
    if (!isPlain(item)) return 'bad schedule';
    const rid = own(item, 'rid');
    const fireAt = own(item, 'fireAt');
    const hasTitle = Object.hasOwn(item, 'title');
    if (typeof rid !== 'string' || !RID.test(rid) || seen.has(rid)) return 'bad schedule';
    if (!Number.isSafeInteger(fireAt) || fireAt < 0 || fireAt > now + MAX_AHEAD_MS) return 'bad schedule';
    if (hasTitle && typeof item.title !== 'string') return 'bad schedule';
    seen.add(rid);
    reminders.push(reminderOf(rid, Math.ceil(fireAt / MINUTE) * MINUTE, hasTitle ? cleanTitle(item.title) : undefined));
  }
  return reminders;
}

const reminderOf = (rid, fireAt, title) => (title === undefined ? { rid, fireAt } : { rid, fireAt, title });
const copyReminder = ({ rid, fireAt, title }) => reminderOf(rid, fireAt, title);
const copyBatch = ({ fireAt, tries, nextAt, sending }) => ({ fireAt, tries, nextAt, sending });
const copyError = (error) => (error === null ? null : { at: error.at, reason: error.reason, status: error.status });
const later = (a, b) => (a === null ? b : Math.max(a, b));

const dayOf = (at) => Math.floor(at / DAY);
const noCounts = (day) => ({ day, used: 0, sent: 0, limit: 0, late: 0, failed: 0 });

/** Today's counts of a schedule. Those of another day count as nothing; nothing is changed. */
const countsOf = (schedule, at) => (schedule.today.day === dayOf(at) ? schedule.today : noCounts(dayOf(at)));

/** Add one to a count of today. The object is replaced, so a saved reference keeps the old counts. */
function bump(schedule, name, at) {
  const today = { ...countsOf(schedule, at) };
  today[name] += 1;
  schedule.today = today;
}

const errorOf = (result, at) => ({
  at,
  reason: REASONS.includes(result.reason) ? result.reason : 'rejected',
  status: Number.isSafeInteger(result.status) && result.status >= 100 && result.status <= 599 ? result.status : null,
});

/** How long to wait after try number `tries`: the fixed wait, or ntfy's Retry-After (whole seconds) if that is longer. */
function waitAfter(tries, retryAfter) {
  const asked = Number.isSafeInteger(retryAfter) && retryAfter > 0 ? Math.min(retryAfter, MAX_WAIT_S) * 1000 : 0;
  return Math.max(WAITS_MS[tries - 1], asked);
}

/**
 * @param {object} options
 *   saved: the `schedules` of the state file, already validated, and only those of devices that still exist. A batch that
 *     is `sending` in there ends as failed, 'stopped': nobody knows whether ntfy got it.
 *   now: () => milliseconds.
 *   max: the most reminders of all devices together.
 *   onChange: runs once after each change made through a function below (never during the construction).
 */
export function createSchedules({ saved = [], now, max = MAX_REMINDERS, onChange = () => {} }) {
  const byId = new Map();

  const emptyEntry = (id) => ({
    id,
    reminders: new Map(),
    batches: new Map(),
    firedTo: null,
    lastFire: null,
    sentAt: null,
    today: noCounts(dayOf(now())),
    lastError: null,
    // What claim() changed, for unclaim(). Any other change of the schedule forgets it.
    before: null,
  });

  const entryOf = (id) => {
    let entry = byId.get(id);
    if (!entry) {
      entry = emptyEntry(id);
      byId.set(id, entry);
    }
    return entry;
  };

  const held = (entry, fireAt) => [...entry.reminders.values()].filter((r) => r.fireAt === fireAt);

  /** The batch of `fireAt` is over: its reminders, titles included, are forgotten. */
  function endBatch(entry, fireAt) {
    for (const [rid, reminder] of entry.reminders) {
      if (reminder.fireAt === fireAt) entry.reminders.delete(rid);
    }
    entry.batches.delete(fireAt);
  }

  let ended = 0;
  for (const record of saved) {
    const entry = {
      ...emptyEntry(record.id),
      reminders: new Map(record.reminders.map((r) => [r.rid, copyReminder(r)])),
      batches: new Map(record.batches.map((b) => [b.fireAt, copyBatch(b)])),
      firedTo: record.firedTo,
      lastFire: record.lastFire,
      sentAt: record.sentAt,
      today: { ...record.today },
      lastError: copyError(record.lastError),
    };
    byId.set(entry.id, entry);
    for (const batch of [...entry.batches.values()]) {
      if (!batch.sending) continue;
      const at = now();
      endBatch(entry, batch.fireAt);
      bump(entry, 'failed', at);
      entry.lastError = { at, reason: 'stopped', status: null };
      ended += 1;
    }
  }

  return {
    /** How many batches the construction ended because they were `sending`: the file is behind then. */
    ended,

    /**
     * Make `reminders` (from parseReminders) the device's schedule. A reminder whose fire time has passed is kept only if
     * it is held already with the same fire time, so what was sent never comes back. False, and nothing changes, when the
     * schedule is longer than the present one and all devices together would hold more than `max`.
     */
    replace(id, reminders) {
      const entry = byId.get(id) ?? emptyEntry(id);
      const at = now();
      const firedTo = entry.firedTo !== null && entry.firedTo - at <= DAY ? entry.firedTo : at;
      const passedTo = Math.max(at, firedTo);
      const next = new Map();
      for (const reminder of reminders) {
        const old = entry.reminders.get(reminder.rid);
        const unsent = old !== undefined && old.fireAt === reminder.fireAt;
        // A new reminder can't join a batch that is being sent: it would end with it, unsent.
        if (!unsent && (reminder.fireAt <= passedTo || entry.batches.get(reminder.fireAt)?.sending)) continue;
        next.set(reminder.rid, copyReminder(reminder));
      }
      if (next.size > entry.reminders.size) {
        let total = next.size - entry.reminders.size;
        for (const other of byId.values()) total += other.reminders.size;
        if (total > max) return false;
      }
      byId.set(id, entry);
      entry.reminders = next;
      entry.before = null;
      // A batch that waits, or is being sent, lives only while it has a reminder.
      const times = new Set([...next.values()].map((r) => r.fireAt));
      for (const fireAt of entry.batches.keys()) {
        if (!times.has(fireAt)) entry.batches.delete(fireAt);
      }
      onChange();
      return true;
    },

    /** Forget everything of one device. False if there was nothing. */
    drop(id) {
      if (!byId.delete(id)) return false;
      onChange();
      return true;
    },

    /** What GET status shows of one device's schedule: { count, sent, dropped: { limit, late, failed }, lastError }. */
    status(id) {
      const entry = byId.get(id);
      const counts = entry ? countsOf(entry, now()) : noCounts(0);
      return {
        count: entry ? entry.reminders.size : 0,
        sent: counts.sent,
        dropped: { limit: counts.limit, late: counts.late, failed: counts.failed },
        lastError: entry ? copyError(entry.lastError) : null,
      };
    },

    /** Forget the last error (the topic changed, so it says nothing about the new one). */
    clearError(id) {
      const entry = byId.get(id);
      if (!entry || entry.lastError === null) return;
      entry.lastError = null;
      onChange();
    },

    /** The `schedules` of the state file. */
    snapshot() {
      return [...byId.values()].map((entry) => ({
        id: entry.id,
        reminders: [...entry.reminders.values()].map(copyReminder),
        batches: [...entry.batches.values()].map(copyBatch),
        firedTo: entry.firedTo,
        lastFire: entry.lastFire,
        sentAt: entry.sentAt,
        today: { ...entry.today },
        lastError: copyError(entry.lastError),
      }));
    },

    // --- for the scheduler only ---

    /**
     * Every batch whose fire time is `at` or earlier, claimed or not: { id, fireAt, reminders, tries, nextAt, sending,
     * used }. tries is 0 and nextAt null before the first claim; used is what the device's budget counts today.
     */
    due(at) {
      const found = [];
      for (const entry of byId.values()) {
        const times = new Map();
        for (const reminder of entry.reminders.values()) {
          if (reminder.fireAt > at) continue;
          if (!times.has(reminder.fireAt)) times.set(reminder.fireAt, []);
          times.get(reminder.fireAt).push(copyReminder(reminder));
        }
        for (const [fireAt, reminders] of times) {
          const batch = entry.batches.get(fireAt);
          found.push({
            id: entry.id,
            fireAt,
            reminders,
            tries: batch?.tries ?? 0,
            nextAt: batch?.nextAt ?? null,
            sending: batch?.sending ?? false,
            used: countsOf(entry, at).used,
          });
        }
      }
      return found;
    },

    /** The earliest fire time after `at` of all devices, or null. */
    nextFire(at) {
      let first = null;
      for (const entry of byId.values()) {
        for (const { fireAt } of entry.reminders.values()) {
          if (fireAt > at && (first === null || fireAt < first)) first = fireAt;
        }
      }
      return first;
    },

    /** Believe no firedTo that is more than a day ahead of `at`: a clock that was far ahead is right again. */
    forgetAhead(at) {
      let changed = false;
      for (const entry of byId.values()) {
        if (entry.firedTo === null || entry.firedTo - at <= DAY) continue;
        entry.firedTo = null;
        entry.before = null;
        changed = true;
      }
      if (changed) onChange();
    },

    /** What the device's budget counts today. */
    used(id) {
      const entry = byId.get(id);
      return entry ? countsOf(entry, now()).used : 0;
    },

    /**
     * Mark a batch as being sent: { id, fireAt, tries, first, reminders }, or null when it has no reminder or is being sent
     * already. `first` is its first try, the only one that is charged to the device.
     */
    claim(id, fireAt) {
      const entry = byId.get(id);
      const batch = entry?.batches.get(fireAt);
      if (!entry || batch?.sending) return null;
      const reminders = held(entry, fireAt);
      if (reminders.length === 0) return null;
      const at = now();
      const { firedTo, lastFire, sentAt, today } = entry;
      entry.before = { fireAt, batch: batch ? copyBatch(batch) : null, firedTo, lastFire, sentAt, today };
      const first = !batch;
      const tries = Math.min(MAX_TRIES, (batch?.tries ?? 0) + 1);
      entry.batches.set(fireAt, { fireAt, tries, nextAt: at, sending: true });
      entry.firedTo = later(firedTo, fireAt);
      entry.lastFire = later(lastFire, fireAt);
      entry.sentAt = at;
      if (first) bump(entry, 'used', at);
      onChange();
      return { id, fireAt, tries, first, reminders: reminders.map(copyReminder) };
    },

    /** Take back all that claim() changed: the batch was not sent. False when there is nothing to take back. */
    unclaim(id, fireAt) {
      const entry = byId.get(id);
      const before = entry?.before;
      if (!before || before.fireAt !== fireAt) return false;
      if (before.batch) entry.batches.set(fireAt, before.batch);
      else entry.batches.delete(fireAt);
      entry.firedTo = before.firedTo;
      entry.lastFire = before.lastFire;
      entry.sentAt = before.sentAt;
      entry.today = before.today;
      entry.before = null;
      onChange();
      return true;
    },

    /**
     * The answer to a batch's POST: a `result` of ntfy.mjs, { ok, retry, reason, status, retryAfter (whole seconds) }.
     * The batch may be gone by now (its reminders were removed, or the whole device): then nothing comes back, and only
     * what a device still shows changes.
     */
    finish(id, fireAt, result) {
      const entry = byId.get(id);
      if (!entry) return;
      entry.before = null;
      const batch = entry.batches.get(fireAt);
      const open = batch?.sending === true;
      const at = now();
      if (result.ok) {
        if (open) endBatch(entry, fireAt);
        bump(entry, 'sent', at);
        entry.lastError = null;
      } else {
        entry.lastError = errorOf(result, at);
        if (!result.retry) {
          if (open) endBatch(entry, fireAt);
          bump(entry, 'failed', at);
        } else if (open) {
          if (batch.tries >= MAX_TRIES) {
            endBatch(entry, fireAt);
            bump(entry, 'failed', at);
          } else {
            entry.batches.set(fireAt, { ...batch, sending: false, nextAt: at + waitAfter(batch.tries, result.retryAfter) });
          }
        }
      }
      onChange();
    },

    /** Give up a batch that can't go, `why` being 'late' or 'limit'. False for one that is being sent, or is not there. */
    dropBatch(id, fireAt, why) {
      if (why !== 'late' && why !== 'limit') throw new TypeError('dropBatch: why');
      const entry = byId.get(id);
      if (!entry || entry.batches.get(fireAt)?.sending || held(entry, fireAt).length === 0) return false;
      endBatch(entry, fireAt);
      entry.before = null;
      // Not firedTo: nothing was sent.
      entry.lastFire = later(entry.lastFire, fireAt);
      bump(entry, why, now());
      onChange();
      return true;
    },

    /** A message of its own (POST test) is about to go: it is charged to the device like a batch. */
    charge(id) {
      const entry = entryOf(id);
      const at = now();
      bump(entry, 'used', at);
      entry.sentAt = at;
      entry.before = null;
      onChange();
    },

    /** The answer to that message. A device that is gone stays gone. */
    count(id, result) {
      const entry = byId.get(id);
      if (!entry) return;
      entry.before = null;
      const at = now();
      bump(entry, result.ok ? 'sent' : 'failed', at);
      entry.lastError = result.ok ? null : errorOf(result, at);
      onChange();
    },

    /**
     * When the device (a record of devices.mjs) is forgotten: the later of 30 days after its last sync (after it was made,
     * while it has none) and one day after its last fire time, sent, dropped or still held.
     */
    expires(device) {
      const entry = byId.get(device.id);
      let last = entry?.lastFire ?? null;
      for (const { fireAt } of entry?.reminders.values() ?? []) last = later(last, fireAt);
      const idle = (device.lastSync ?? device.created) + IDLE_MS;
      return last === null ? idle : Math.max(idle, last + DAY);
    },
  };
}
