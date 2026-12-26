// src/ui/reminders-model.js (v1.8.2, item 4; roadmap section 7 v1.8.2): the words of Settings › Notifications and its pure rules. All of them text: nothing here
// is markup, reaches a DOM, a storage or the network, and no word holds a key, a token or a topic.
//
//   REMINDER_WORDS          every sentence and label of the tab
//   minutesText(seconds)    a Retry-After in whole minutes, rounded up (`5 minutes`, `1 minute`), or null without a valid one
//   dayText(ms), whenText(ms)   `Dec 26, 2026`, `Dec 26, 2026, 2:05 PM` in the page's time zone (a 12-hour clock)
//   failureText(result, action)  the sentence for a press that failed (`action`: unlock | test | topic | list | save | resume | pause | off), or '' for none
//   testText(result)        the sentence for a test's answer
//   serverLines(status)     the lines of what the server says
//   appLines(state)         the lines of what this browser knows (the server's answers aside)
//   topicOf(bytes)          16 random bytes as a 22-character topic (base64url)

import { formatDate, formatTime, localDate, localTime } from '../core/time.js';

const plural = (n, one, many) => (n === 1 ? one : many);
const thousands = (n) => String(n).replace(/\B(?=(\d{3})+$)/g, ',');

export const REMINDER_WORDS = Object.freeze({
  preview: 'Reminders aren’t available in the preview.',
  title: 'Reminders',
  intro: 'Reminders arrive through the ntfy app and need an access key from whoever runs this site. Once unlocked, this site\'s server keeps your due times, your ntfy topic and, only if you choose, your titles, and sends the reminders through ntfy.',
  topicLabel: 'ntfy topic',
  topicHint: 'Subscribe to this topic in the ntfy app. Anyone who knows it can read your reminders: 16 to 64 letters, digits, - or _.',
  topicShape: 'The topic needs 16 to 64 letters, digits, - or _.',
  generate: 'Generate',
  keyLabel: 'Access key',
  keyNeeded: 'Enter your access key.',
  unlock: 'Unlock',
  working: 'Working…',
  forgotten: 'This device was forgotten. Enter your access key again.',
  on: 'Reminders are on.',
  paused: 'Paused.',
  pause: 'Pause',
  resume: 'Resume',
  saveTopic: 'Save topic',
  topicSaved: 'Topic saved.',
  sendTest: 'Send test notification',
  saveFirst: 'Save the topic first.',
  testSent: 'Sent. It should arrive in a few seconds.',
  testNotSent: 'Not sent.',
  testLimit: 'The daily limit is reached. It starts again at 00:00 UTC.',
  leadTitle: 'Default lead times',
  leadHint: 'New tasks and events start with these. Existing ones don\'t change.',
  allDayLabel: 'All-day reminder time',
  allDayHint: 'When a reminder counts from an item without a time.',
  titlesLabel: 'Include titles',
  titlesHint: 'Without them a notification says “An item is due”.',
  devicesTitle: 'Devices with this key',
  thisDevice: 'This device',
  otherDevice: 'Another device',
  forget: 'Forget',
  forgetOwnName: 'Forget this device',
  forgetName: (day) => `Forget the device added ${day}`,
  added: (day) => `Added ${day}`,
  lastSent: (day) => `last sent ${day}`,
  nothingSent: 'nothing sent yet',
  forgetTitle: 'Forget this device?',
  forgetText: 'Its data is deleted from the server.',
  // ---------- what worked, for the status line ----------
  pausedNow: 'Reminders paused.',
  resumed: 'Reminders resumed.',
  unlocked: 'Reminders are on now.',
  unlockedPaused: 'This device is unlocked. Reminders are paused.',
  turnedOff: 'Reminders are off.',
  deviceForgotten: 'Device forgotten.',
  turnOff: 'Turn reminders off',
  turnOffTitle: 'Turn reminders off?',
  turnOffText: 'This deletes this device\'s data from the server: its topic, its schedule and any titles. To turn reminders on again you need your access key.',
  turnOffConfirm: 'Turn off',
  leaving: 'Reminders are off here. This device\'s data is deleted from the server as soon as it can be reached.',
  tryAgain: 'Try again',
  unknown: 'Your browser\'s storage can\'t be read right now.',
  // ---------- failures ----------
  offline: 'You\'re offline. Try again when you\'re connected.',
  noAnswer: 'The server didn\'t answer. Try again in a moment.',
  off: 'This site\'s server doesn\'t send reminders right now.',
  refused: 'Not accepted. Check the access key.',
  many: 'This key already has 10 devices. Forget one on a device that is still unlocked, or ask whoever runs this site.',
  tries: (minutes) => (minutes === null ? 'Too many tries. Try again later.' : `Too many tries. Try again in ${minutes}.`),
  tests: (minutes) => (minutes === null ? 'Too many tests. Try again later.' : `Too many tests. Try again in ${minutes}.`),
  unlockStorage: 'Couldn\'t save this in your browser, so this device was removed from the server again.',
  saveStorage: 'Couldn\'t save this in your browser. Try again in a moment; your storage may be full.',
  pauseStorage: 'Couldn\'t pause reminders. Try again in a moment; your storage may be full.',
  resumeStorage: 'Couldn\'t resume reminders. Try again in a moment; your storage may be full.',
  offStorage: 'Couldn\'t turn reminders off. Try again in a moment; your storage may be full.',
  pauseUnconfirmed: 'The server hasn\'t confirmed it yet.',
  pauseOffline: 'You\'re offline, so the server hasn\'t confirmed it yet.',
  // ---------- what the server says ----------
  onServer: (n, when) => `${thousands(n)} ${plural(n, 'reminder', 'reminders')} on the server, last sent to it ${when}.`,
  nothingYet: 'Nothing sent to the server yet.',
  expires: (day) => `The server forgets this device on ${day}, unless you open the app before.`,
  sentToday: (n) => `Sent today (UTC): ${thousands(n)}.`,
  droppedLimit: (n) => `Daily limit reached, ${thousands(n)} dropped.`,
  droppedLate: (n) => `${thousands(n)} dropped: more than 6 hours late.`,
  droppedFailed: (n) => `${thousands(n)} couldn't be sent.`,
  lastError: (sentence, when) => `${sentence} (${when})`,
  errors: Object.freeze({
    rejected: 'ntfy refused the last message. Check your topic.',
    busy: 'ntfy was too busy for the last message.',
    server: 'ntfy had a problem with the last message.',
    network: 'The server couldn\'t reach ntfy.',
    stopped: 'The server stopped while sending the last message, so it may not have arrived.',
    other: 'The last message couldn\'t be sent.',
  }),
  // ---------- what this browser knows ----------
  waiting: 'The server doesn\'t have your latest changes yet.',
  pausedWaiting: 'Reminders are paused here, but the server hasn\'t confirmed it yet.',
  titlesHeld: 'The server may still hold your titles.',
  untitled: (n) => `${thousands(n)} ${plural(n, 'reminder goes without its title', 'reminders go without their title')}: the list is too long.`,
  over: (n) => `Only the 1,000 soonest reminders are on the server; ${thousands(n)} later ${plural(n, 'one follows', 'ones follow')} as those pass.`,
  far: (n) => `${thousands(n)} ${plural(n, 'reminder', 'reminders')} more than 399 days ahead ${plural(n, 'is', 'are')} sent to the server later.`,
  unreadable: 'Your saved tasks can\'t be read right now, so the server keeps the last schedule.',
  full: 'This server holds too many reminders, so your latest changes aren\'t on it.',
  large: 'The schedule is too large for the server, so your latest changes aren\'t on it.',
});

/** `seconds` (a Retry-After the engine believed: 1 to 3,600, or null) in whole minutes, rounded up. */
export function minutesText(seconds) {
  if (!Number.isFinite(seconds) || seconds <= 0) return null;
  const minutes = Math.ceil(seconds / 60);
  return `${thousands(minutes)} ${plural(minutes, 'minute', 'minutes')}`;
}

/** `Dec 26, 2026` for an instant in ms; '' for what is none. */
export const dayText = (ms) => formatDate(localDate(ms));
/** `Dec 26, 2026, 2:05 PM` for an instant in ms; '' for what is none. */
export function whenText(ms) {
  const day = dayText(ms);
  return day === '' ? '' : `${day}, ${formatTime(localTime(ms))}`;
}

const W = REMINDER_WORDS;
// A test and a list write nothing: their storage failure is a read that failed, not a save.
const STORAGE_TEXT = Object.freeze({ unlock: W.unlockStorage, pause: W.pauseStorage, resume: W.resumeStorage, off: W.offStorage, test: W.unknown, list: W.unknown });

/**
 * The sentence for a press that failed, `result` being the engine's `{ status: 'failed', cause, retryAfter }`; '' when the tab itself says it (a state the
 * redraw shows: forgotten, locked, leaving, another tab's unlock). `action`: unlock, test, topic, list, save, resume, pause or off.
 */
export function failureText({ cause, retryAfter = null }, action) {
  if (cause === 'forgotten' || cause === 'locked' || cause === 'leaving' || cause === 'present') return '';
  if (cause === 'storage') return STORAGE_TEXT[action] ?? W.saveStorage;
  // Pause is in force here already: the sentence only says that the server hasn't heard.
  if (action === 'pause') return cause === 'offline' ? W.pauseOffline : W.pauseUnconfirmed;
  if (cause === 'offline') return W.offline;
  if (cause === 'off') return W.off;
  if (cause === 'busy') return action === 'test' ? W.tests(minutesText(retryAfter)) : W.tries(minutesText(retryAfter));
  if (cause === 'limit') return W.testLimit;
  if (action === 'unlock' && cause === 'refused') return W.refused;
  if (action === 'unlock' && cause === 'many') return W.many;
  return W.noAnswer;
}

/** The sentence for a test's answer: `{ status: 'ok', sent, error }` or a failure. */
export function testText(result) {
  if (result.status !== 'ok') return failureText(result, 'test');
  if (result.sent) return W.testSent;
  return result.error === null ? W.testNotSent : `${W.testNotSent} ${W.errors[result.error.reason] ?? W.errors.other}`;
}

/** The lines of a `status()` answer, in the brief's order. */
export function serverLines({ count, lastSync, expires, sent, dropped, lastError }) {
  const lines = [lastSync === null ? W.nothingYet : W.onServer(count, whenText(lastSync)), W.expires(dayText(expires)), W.sentToday(sent)];
  if (dropped.limit > 0) lines.push(W.droppedLimit(dropped.limit));
  if (dropped.late > 0) lines.push(W.droppedLate(dropped.late));
  if (dropped.failed > 0) lines.push(W.droppedFailed(dropped.failed));
  if (lastError !== null) lines.push(W.lastError(W.errors[lastError.reason] ?? W.errors.other, whenText(lastError.at)));
  return lines;
}

const CAUSE_LINES = Object.freeze({ unreadable: W.unreadable, many: W.full, large: W.large, off: W.off });

/** The lines of what this browser knows, from the engine's `state()` in mode `on` or `paused`. */
export function appLines({ mode, waiting, cause, includeTitles, report }) {
  const lines = [];
  if (!includeTitles && report.titles) lines.push(W.titlesHeld);
  if (mode === 'on') {
    if (report.untitled > 0) lines.push(W.untitled(report.untitled));
    if (report.over > 0) lines.push(W.over(report.over));
    if (report.far > 0) lines.push(W.far(report.far));
  }
  if (!waiting) return lines;
  const why = Object.hasOwn(CAUSE_LINES, cause) ? CAUSE_LINES[cause] : null;
  if (why !== null) lines.push(why);
  // A Pause the server hasn't heard of is said whatever the reason; else a reason that says the changes aren't there replaces the general line.
  if (mode === 'paused') lines.push(W.pausedWaiting);
  else if (why === null) lines.push(W.waiting);
  return lines;
}

/** 16 random bytes as a topic: base64url without padding, 22 characters. */
export function topicOf(bytes) {
  return btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
}
