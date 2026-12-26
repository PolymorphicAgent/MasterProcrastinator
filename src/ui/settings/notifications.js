// src/ui/settings/notifications.js (v1.8.2, item 4; roadmap section 7 v1.8.2): Settings › Notifications, over the page's reminders engine. It calls only the
// engine's methods; every sentence is in reminders-model.js; all of it text (`textContent` and field values), no `<form>` (B11), every button `type="button"`.
//
//   const tab = buildNotifications(doc, { reminders, question, random });
//   tab.element     the tab's content
//   tab.show()      the tab is the selected one: `status` and `devices` are asked while the device is unlocked (and `status` again after a send that
//                   landed, at most once a minute, at once after a press here). Never a poll.
//   tab.hide()      another tab is selected
//   tab.dispose()   Settings closed: the listener ends and the fields that hold a key or a topic are emptied
//
// `reminders` null (preview mode): one line, and every method does nothing. `question` is dialogs.js' `confirmDialog`; `random(bytes)` fills Generate's 16.
//
// The access key is in its password field and the call to `unlock` only: cleared when the unlock worked, when the device is unlocked at all and when
// Settings closes; a refused key stays. The topic is in its field only. A redraw never replaces what is being typed and never moves the focus, except to the
// section's heading when the control that had it is gone. A control that can't be used is `aria-disabled` with its reason, never `disabled`.

import { TOPIC_RE } from '../../core/reminders.js';
import { confirmDialog } from '../dialogs.js';
import { createLeadPicker } from '../lead-picker.js';
import {
  REMINDER_WORDS as W, appLines, dayText, failureText, serverLines, testText, topicOf,
} from '../reminders-model.js';
import { timeValue } from '../task-model.js';

/** `status` is asked again after a send that landed at most once in this long (a press asks at once). */
export const STATUS_AGAIN_MS = 60_000;

const fail = (what) => new TypeError(`buildNotifications: ${what}`);
const METHODS = ['state', 'onChange', 'unlock', 'setTopic', 'pause', 'resume', 'turnOff', 'change', 'test', 'status', 'devices', 'forget'];
export const isReminders = (v) => v !== null && typeof v === 'object' && METHODS.every((m) => typeof v[m] === 'function');
const unlockedIn = (state) => state.mode === 'on' || state.mode === 'paused';
const throwLater = (error) => setTimeout(() => { throw error; }, 0);

let counter = 0;

function el(doc, tag, className = '', text = null) {
  const e = doc.createElement(tag);
  if (className !== '') e.className = className;
  if (text !== null) e.textContent = text;
  return e;
}

function button(doc, label, className = '') {
  const b = el(doc, 'button', className, label);
  b.type = 'button';
  return b;
}

/** `label.field` > span(caption), the input. */
function field(doc, caption, input) {
  const label = el(doc, 'label', 'field');
  label.append(el(doc, 'span', '', caption), input);
  return label;
}

function textInput(doc, type) {
  const input = el(doc, 'input');
  input.type = type;
  input.setAttribute('autocomplete', 'off');
  input.setAttribute('autocapitalize', 'off');
  input.setAttribute('spellcheck', 'false');
  return input;
}

function row(doc, ...items) {
  const r = el(doc, 'div', 'notify-row');
  r.append(...items);
  return r;
}

/** A hint line with an id, to describe `control` by it. */
function hintFor(doc, control, id, text) {
  const p = el(doc, 'p', 'hint-line', text);
  p.id = id;
  control.setAttribute('aria-describedby', id);
  return p;
}

/** A heading that can take the focus when a section's control goes. */
function heading(doc, text) {
  const h = el(doc, 'h3', 'sec-title', text);
  h.tabIndex = -1;
  return h;
}

export function buildNotifications(doc, { reminders, question = confirmDialog, random = (bytes) => crypto.getRandomValues(bytes) } = {}) {
  if (reminders === null) {
    return Object.freeze({ element: el(doc, 'p', 'hint-line', W.preview), show() {}, hide() {}, dispose() {} });
  }
  if (!isReminders(reminders)) throw fail('reminders must be the reminders engine or null');
  if (typeof question !== 'function' || typeof random !== 'function') throw fail('question and random must be functions');

  const n = ++counter;
  const id = (name) => `mp-notify-${name}-${n}`;
  let disposed = false;
  let visible = false;
  /** What the server last said, or null. */
  let said = null;
  let list = null;
  let statusSeq = 0;
  let devicesSeq = 0;
  let askedAt = -Infinity;
  let asking = false;
  /** A press waits for its send to land: `status` is asked then, whatever the minute. */
  let force = false;
  let wasUnlocked = false;
  let wasRunning = false;
  /** The buttons whose press is under way. */
  const busy = new Set();
  /** field -> how many writes of it were started: the controls keep the user's value until the last one ends. */
  const writes = new Map();
  const writing = new Set();
  let shownTopic = '';
  let shownDefaults = null;
  let shownAllDay = null;

  // ---------- the parts ----------
  const root = el(doc, 'div', 'notify');
  const top = heading(doc, W.title);
  const unknownLine = el(doc, 'p', 'notify-warn', W.unknown);

  // locked
  const lockedBox = el(doc, 'div', 'notify-section');
  const forgottenLine = el(doc, 'p', 'notify-warn', W.forgotten);
  const newTopic = textInput(doc, 'text');
  const newTopicHint = hintFor(doc, newTopic, id('new-topic-hint'), W.topicHint);
  const newGenerate = button(doc, W.generate);
  const keyInput = textInput(doc, 'password');
  const unlockBtn = button(doc, W.unlock, 'primary-btn');
  lockedBox.append(
    el(doc, 'p', 'hint-line', W.intro), forgottenLine, row(doc, field(doc, W.topicLabel, newTopic), newGenerate), newTopicHint,
    row(doc, field(doc, W.keyLabel, keyInput), unlockBtn),
  );

  // leaving
  const leavingBox = el(doc, 'div', 'notify-section');
  const tryBtn = button(doc, W.tryAgain);
  leavingBox.append(el(doc, 'p', 'notify-warn', W.leaving), row(doc, tryBtn));

  // on and paused
  const deviceBox = el(doc, 'div', 'notify-device');

  const statusBox = el(doc, 'div', 'notify-section');
  const headline = el(doc, 'b', 'notify-headline');
  const toggleBtn = button(doc, W.pause);
  const serverList = el(doc, 'ul', 'notify-lines');
  const appList = el(doc, 'ul', 'notify-lines notify-warn');
  statusBox.append(row(doc, headline, toggleBtn), serverList, appList);

  const topicBox = el(doc, 'div', 'notify-section');
  const topicInput = textInput(doc, 'text');
  const topicHint = hintFor(doc, topicInput, id('topic-hint'), W.topicHint);
  const generateBtn = button(doc, W.generate);
  const saveBtn = button(doc, W.saveTopic);
  const testBtn = button(doc, W.sendTest);
  const testReason = el(doc, 'p', 'hint-line', W.saveFirst);
  testReason.id = id('test-reason');
  topicBox.append(row(doc, field(doc, W.topicLabel, topicInput), generateBtn), topicHint, row(doc, saveBtn, testBtn), testReason);

  const leadBox = el(doc, 'div', 'notify-section');
  const leadHeading = heading(doc, W.leadTitle);
  leadHeading.id = id('lead-title');
  const picker = createLeadPicker(doc, {
    noteId: id('lead-note'),
    onChange: (leads) => {
      shownDefaults = JSON.stringify(leads);
      write('defaults', [...leads]);
    },
  });
  const leadGroup = el(doc, 'div', 'notify-leads');
  leadGroup.setAttribute('role', 'group');
  leadGroup.setAttribute('aria-labelledby', leadHeading.id);
  const leadHint = hintFor(doc, leadGroup, id('lead-hint'), W.leadHint);
  leadGroup.append(picker.box, picker.note);
  leadBox.append(leadHeading, leadGroup, leadHint);

  const allDayBox = el(doc, 'div', 'notify-section');
  const allDayInput = el(doc, 'input', 'notify-time');
  allDayInput.type = 'time';
  const allDayHint = hintFor(doc, allDayInput, id('all-day-hint'), W.allDayHint);
  allDayBox.append(field(doc, W.allDayLabel, allDayInput), allDayHint);

  const titlesInput = el(doc, 'input');
  titlesInput.type = 'checkbox';
  titlesInput.id = id('titles');
  titlesInput.setAttribute('role', 'switch');
  titlesInput.setAttribute('aria-labelledby', `${titlesInput.id}-label`);
  titlesInput.setAttribute('aria-describedby', `${titlesInput.id}-hint`);
  const titlesName = el(doc, 'b', '', W.titlesLabel);
  titlesName.id = `${titlesInput.id}-label`;
  const titlesHint = el(doc, 'small', '', W.titlesHint);
  titlesHint.id = `${titlesInput.id}-hint`;
  const titlesText = el(doc, 'span');
  titlesText.append(titlesName, titlesHint);
  const titlesSwitch = el(doc, 'label', 'switch');
  titlesSwitch.append(titlesText, titlesInput);

  const devicesBox = el(doc, 'div', 'notify-section');
  const devicesHeading = heading(doc, W.devicesTitle);
  const devicesList = el(doc, 'ul', 'notify-devices');
  devicesBox.append(devicesHeading, devicesList);
  /** device key -> { item, name, dates, forget } */
  const deviceRows = new Map();

  const offBtn = button(doc, W.turnOff, 'ghost-btn danger-btn');
  deviceBox.append(statusBox, topicBox, leadBox, allDayBox, titlesSwitch, devicesBox, row(doc, offBtn));

  const line = el(doc, 'p', 'notify-status');
  line.setAttribute('role', 'status');
  /** While this is set and answers false, the status line's sentence is out of date. */
  let holds = null;

  root.append(top, unknownLine, lockedBox, leavingBox, deviceBox, line);

  // ---------- the status line, the focus, the buttons ----------
  function say(text, until = null) {
    holds = text === '' ? null : until;
    if (line.textContent !== text) line.textContent = text;
  }

  /** Say `text` while `still(state)` answers true: not at all when the answer came after the state moved on. */
  function sayWhile(text, still) {
    say(text, still);
    if (holds !== null && !holds(reminders.state())) say('');
  }

  /** A press worked: say so while the mode is the one it made. */
  const done = (text, mode) => sayWhile(text, (state) => state.mode === mode);

  /** Run a redraw; a focused control that it takes away leaves the focus on its section's heading. */
  function keeping(redraw) {
    const at = doc.activeElement;
    const inside = at !== null && at !== undefined && root.contains(at);
    // a device row or a lead time's chip can go while its section stays: then that section's heading, else the tab's
    const section = inside ? [[devicesBox, devicesHeading], [leadBox, leadHeading]].find(([box]) => box.contains(at))?.[1] : undefined;
    redraw();
    if (!inside) return;
    const gone = !at.isConnected || at.hidden || [unknownLine, lockedBox, leavingBox, deviceBox].some((box) => box.hidden && box.contains(at));
    if (gone) (section !== undefined && !deviceBox.hidden ? section : top).focus();
  }

  function block(control, reason) {
    if (reason === '') {
      control.removeAttribute('aria-disabled');
      control.removeAttribute('title');
    } else {
      control.setAttribute('aria-disabled', 'true');
      control.title = reason;
    }
  }

  function drawButtons() {
    for (const b of [unlockBtn, tryBtn, saveBtn, offBtn]) block(b, busy.has(b) ? W.working : '');
    for (const { forget } of deviceRows.values()) block(forget, busy.has(forget) ? W.working : '');
    const differs = unlockedIn(reminders.state()) && topicInput.value.trim() !== shownTopic;
    block(testBtn, busy.has(testBtn) ? W.working : differs ? W.saveFirst : '');
    testReason.hidden = !differs;
    if (differs) testBtn.setAttribute('aria-describedby', testReason.id);
    else testBtn.removeAttribute('aria-describedby');
  }

  /** list element -> the lines it shows, so an unchanged redraw touches nothing. */
  const shownLines = new WeakMap();
  function setLines(listEl, lines) {
    const text = JSON.stringify(lines);
    if (shownLines.get(listEl) !== text) {
      shownLines.set(listEl, text);
      listEl.replaceChildren(...lines.map((t) => el(doc, 'li', '', t)));
    }
    listEl.hidden = lines.length === 0;
  }

  // ---------- the devices ----------
  const keyOf = (d) => (d.own ? 'own' : d.id);

  function newRow(device) {
    const item = el(doc, 'li', 'notify-device-row');
    const name = el(doc, 'b', '', device.own ? W.thisDevice : W.otherDevice);
    const dates = el(doc, 'small');
    const words = el(doc, 'span');
    words.append(name, dates);
    const forget = button(doc, W.forget, 'ghost-btn small');
    forget.addEventListener('click', () => {
      if (device.own) askTurnOff(forget);
      else askForget(device.id, forget);
    });
    item.append(words, forget);
    return { item, name, dates, forget };
  }

  function drawDevices() {
    const devices = list ?? [];
    const keep = new Set(devices.map(keyOf));
    for (const [key, entry] of deviceRows) {
      if (!keep.has(key)) {
        entry.item.remove();
        deviceRows.delete(key);
      }
    }
    devices.forEach((device, i) => {
      const key = keyOf(device);
      let entry = deviceRows.get(key);
      if (entry === undefined) {
        entry = newRow(device);
        deviceRows.set(key, entry);
      }
      const added = dayText(device.created);
      const dates = `${W.added(added)} · ${device.lastSync === null ? W.nothingSent : W.lastSent(dayText(device.lastSync))}`;
      if (entry.dates.textContent !== dates) entry.dates.textContent = dates;
      entry.forget.setAttribute('aria-label', device.own ? W.forgetOwnName : W.forgetName(added));
      if (devicesList.children[i] !== entry.item) devicesList.insertBefore(entry.item, devicesList.children[i] ?? null);
    });
  }

  // ---------- the draw ----------
  function draw() {
    if (disposed) return;
    const state = reminders.state();
    const unlocked = unlockedIn(state);
    keeping(() => {
      unknownLine.hidden = state.mode !== 'unknown';
      lockedBox.hidden = state.mode !== 'locked';
      leavingBox.hidden = state.mode !== 'leaving';
      deviceBox.hidden = !unlocked;
      forgottenLine.hidden = !state.forgotten;
      if (state.mode !== 'locked') {
        keyInput.value = '';
        newTopic.value = '';
      }
      if (!unlocked) {
        topicInput.value = '';
        shownTopic = '';
      } else {
        headline.textContent = state.mode === 'on' ? W.on : W.paused;
        toggleBtn.textContent = state.mode === 'on' ? W.pause : W.resume;
        setLines(serverList, said === null ? [] : serverLines(said));
        setLines(appList, appLines(state));
        if (state.topic !== shownTopic) {
          if (topicInput.value === shownTopic) topicInput.value = state.topic;
          shownTopic = state.topic;
        }
        const defaults = JSON.stringify(state.defaults);
        if (!writing.has('defaults') && defaults !== shownDefaults) {
          picker.set(state.defaults);
          shownDefaults = defaults;
        }
        if (!writing.has('allDayTime') && state.allDayTime !== shownAllDay) {
          allDayInput.value = state.allDayTime;
          shownAllDay = state.allDayTime;
        }
        if (!writing.has('includeTitles')) titlesInput.checked = state.includeTitles;
        drawDevices();
      }
      drawButtons();
    });
    if (holds !== null && !holds(state)) say('');
  }

  // ---------- what the server says ----------
  /** The tab's opening. A send under way will change what the server says, so its landing asks again. */
  function open() {
    force = reminders.state().running;
    askStatus();
    askDevices();
  }

  function askStatus() {
    const seq = ++statusSeq;
    askedAt = Date.now();
    reminders.status().then((result) => {
      if (disposed || seq !== statusSeq || !unlockedIn(reminders.state())) return;
      if (result.status === 'ok') {
        said = result;
        draw();
      } else {
        // `status` follows a press too (offline, or the server down, it fails there): what the press said stays
        const text = failureText(result, 'list');
        if (text !== '' && line.textContent === '') say(text);
      }
    }, throwLater);
  }

  function askDevices() {
    const seq = ++devicesSeq;
    reminders.devices().then((result) => {
      if (disposed || seq !== devicesSeq || !unlockedIn(reminders.state())) return;
      if (result.status === 'ok') {
        list = result.devices;
        draw();
      } else {
        const text = failureText(result, 'list');
        if (text !== '') say(text);
      }
    }, throwLater);
  }

  /** After a press here (`since`: when it began): `status` now, or once its send lands. */
  function pressed(since) {
    if (disposed || !visible) return;
    const state = reminders.state();
    if (!unlockedIn(state)) return;
    if (state.running) force = true;
    else if (askedAt < since) askStatus();
  }

  function changed() {
    if (disposed) return;
    const state = reminders.state();
    const unlocked = unlockedIn(state);
    if (!unlocked) {
      said = null;
      list = null;
      force = false;
      statusSeq += 1;
      devicesSeq += 1;
    }
    draw();
    // a new unlock is an opening; else a send that just landed
    const opened = unlocked && !wasUnlocked;
    const landed = unlocked && wasUnlocked && wasRunning && !state.running && !state.waiting;
    wasUnlocked = unlocked;
    wasRunning = state.running;
    if (!visible) return;
    if (opened) {
      open();
    } else if (landed && (force || Date.now() - askedAt >= STATUS_AGAIN_MS)) {
      force = false;
      askStatus();
    }
  }

  // ---------- the presses ----------
  /** One press of `control` at a time: its result, or null when it was busy, the engine threw (rethrown from a timer) or Settings closed meanwhile. */
  async function press(control, work) {
    if (busy.has(control)) return null;
    say('');
    busy.add(control);
    drawButtons();
    let result = null;
    try {
      result = await work();
    } catch (error) {
      say(W.noAnswer);
      throwLater(error);
    }
    busy.delete(control);
    if (disposed) return null;
    draw();
    return result;
  }

  /** A field of the settings, written at the user's change; the controls keep it until it is stored, and take the stored one back if it can't be. */
  async function write(name, value) {
    const nth = (writes.get(name) ?? 0) + 1;
    writes.set(name, nth);
    writing.add(name);
    say('');
    const since = Date.now();
    let result = null;
    try {
      result = await reminders.change({ [name]: value });
    } catch (error) {
      throwLater(error);
    }
    if (disposed || writes.get(name) !== nth) return;
    writing.delete(name);
    if (result === null || result.status !== 'ok') {
      say(W.saveStorage); // the draw puts the stored value back: it differs from what was shown
    }
    draw();
    pressed(since);
  }

  async function unlock() {
    if (busy.has(unlockBtn)) return;
    const topic = newTopic.value.trim();
    const key = keyInput.value.trim();
    if (!TOPIC_RE.test(topic)) {
      say(W.topicShape);
      newTopic.setAttribute('aria-invalid', 'true');
      newTopic.focus();
      return;
    }
    if (key === '') {
      say(W.keyNeeded);
      keyInput.focus();
      return;
    }
    const result = await press(unlockBtn, () => reminders.unlock({ key, topic }));
    if (result === null) return;
    if (result.status !== 'ok') {
      say(failureText(result, 'unlock'));
      return;
    }
    keyInput.value = '';
    newTopic.value = '';
    // an unlock leaves `paused` as it was: a device that was forgotten while paused comes back paused
    if (reminders.state().mode === 'paused') done(W.unlockedPaused, 'paused');
    else done(W.unlocked, 'on');
  }

  async function toggle() {
    const resuming = reminders.state().mode === 'paused';
    say('');
    const since = Date.now();
    let result;
    try {
      result = await (resuming ? reminders.resume() : reminders.pause());
    } catch (error) {
      say(W.noAnswer);
      throwLater(error);
      return;
    }
    if (disposed) return;
    draw();
    if (result.status === 'ok') {
      if (resuming) done(W.resumed, 'on');
      else done(W.pausedNow, 'paused');
    } else {
      const unheard = !resuming && result.cause !== 'storage';
      // the sentence about a Pause the server hasn't heard of goes once it has
      sayWhile(failureText(result, resuming ? 'resume' : 'pause'), unheard ? (state) => state.mode === 'paused' && !state.quiet : null);
    }
    pressed(since);
  }

  async function saveTopic() {
    if (busy.has(saveBtn)) return;
    const topic = topicInput.value.trim();
    if (!TOPIC_RE.test(topic)) {
      say(W.topicShape);
      topicInput.setAttribute('aria-invalid', 'true');
      topicInput.focus();
      return;
    }
    const since = Date.now();
    const result = await press(saveBtn, () => reminders.setTopic(topic));
    if (result === null) return;
    if (result.status !== 'ok') {
      say(failureText(result, 'save'));
      return;
    }
    topicInput.value = topic;
    drawButtons();
    say(W.topicSaved);
    pressed(since);
  }

  async function test() {
    if (busy.has(testBtn)) return;
    if (topicInput.value.trim() !== shownTopic) {
      say(W.saveFirst);
      return;
    }
    const since = Date.now();
    const result = await press(testBtn, () => reminders.test());
    if (result === null) return;
    say(testText(result));
    pressed(since);
  }

  async function turnOff(control) {
    const result = await press(control, () => reminders.turnOff());
    if (result === null) return;
    if (result.status === 'ok') {
      done(W.turnedOff, 'locked');
      return;
    }
    // the sentence about a server that hasn't heard goes once it has (the engine tries again by itself); a flag that couldn't be written stays said
    sayWhile(failureText(result, 'off'), result.cause === 'storage' ? null : (state) => state.mode === 'leaving');
  }

  /** A question first, one at a time; true when the answer is yes and Settings is still open. */
  async function sure(options) {
    if (asking) return false;
    asking = true;
    try {
      return (await question(doc, { ...options, danger: true })) === true && !disposed;
    } finally {
      asking = false;
    }
  }

  async function askTurnOff(control) {
    if (busy.has(control)) return;
    if (await sure({ title: W.turnOffTitle, text: W.turnOffText, confirmLabel: W.turnOffConfirm })) await turnOff(control);
  }

  async function askForget(deviceId, control) {
    if (busy.has(control)) return;
    if (!(await sure({ title: W.forgetTitle, text: W.forgetText, confirmLabel: W.forget }))) return;
    const result = await press(control, () => reminders.forget(deviceId));
    if (result === null) return;
    if (result.status !== 'ok') {
      say(failureText(result, 'list'));
      return;
    }
    // it is gone, whether or not the list could be asked again
    devicesSeq += 1;
    const after = result.list;
    list = after.status === 'ok' ? after.devices : (list ?? []).filter((d) => d.id !== deviceId);
    draw();
    if (after.status === 'ok') done(W.deviceForgotten, reminders.state().mode);
    else say(failureText(after, 'list'));
  }

  const generate = (input) => {
    input.value = topicOf(random(new Uint8Array(16)));
    input.removeAttribute('aria-invalid');
    drawButtons();
  };

  newGenerate.addEventListener('click', () => generate(newTopic));
  generateBtn.addEventListener('click', () => generate(topicInput));
  for (const input of [newTopic, topicInput]) {
    input.addEventListener('input', () => {
      input.removeAttribute('aria-invalid');
      drawButtons();
    });
  }
  unlockBtn.addEventListener('click', unlock);
  tryBtn.addEventListener('click', () => turnOff(tryBtn));
  toggleBtn.addEventListener('click', toggle);
  saveBtn.addEventListener('click', saveTopic);
  testBtn.addEventListener('click', test);
  offBtn.addEventListener('click', () => askTurnOff(offBtn));
  titlesInput.addEventListener('change', () => write('includeTitles', titlesInput.checked));
  allDayInput.addEventListener('change', () => {
    const value = timeValue(allDayInput.value);
    if (value === '') {
      allDayInput.value = shownAllDay;
      return;
    }
    shownAllDay = value;
    write('allDayTime', value);
  });

  const off = reminders.onChange(changed);
  draw();

  return Object.freeze({
    element: root,
    show() {
      if (disposed || visible) return;
      visible = true;
      const state = reminders.state();
      wasUnlocked = unlockedIn(state);
      wasRunning = state.running;
      draw();
      if (wasUnlocked) open();
    },
    hide() {
      visible = false;
      force = false;
      say('');
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      off();
      keyInput.value = '';
      newTopic.value = '';
      topicInput.value = '';
    },
  });
}
