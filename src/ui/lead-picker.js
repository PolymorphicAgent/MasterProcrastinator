// src/ui/lead-picker.js (v1.8.2, item 4): the **Remind me** box of the task dialog (v1.4.1), moved out unchanged so that Settings › Notifications' default lead
// times use the same one: two presets (1 day, 1 hour), a chip with a `×` per other lead time, a custom amount and unit with `＋ Add`, and the refusal's sentence.
//
//   const picker = createLeadPicker(doc, { leads, editable, noteId, busy, canEnter, onChange });
//   picker.box, picker.note     the two elements the caller places (`note` is its live region; `noteId` names it)
//   picker.leads()              the frozen ascending list the screen shows
//   picker.set(list)            shows another list: nothing is rebuilt, so a focused control stays where it is; `onChange` is not called
//
// `editable` false: the presets are disabled, the custom row is hidden and the chips have no `×`. `busy()` true: a press does nothing. `canEnter()`: whether
// Enter in the amount may add (the box's dialog is the top one). `onChange(list)` runs after the user's own change. The list is task-model.js' (`addLead`,
// `removeLead`), its words are `TASK_WORDS`; all of them text.

import { createSelect } from './select.js';
import { TASK_WORDS as W, LEAD_PRESETS, addLead, leadLabel, leadOf, removeLead } from './task-model.js';

const composing = (e) => e.isComposing === true || e.keyCode === 229;

function el(doc, tag, className = '', text = null) {
  const e = doc.createElement(tag);
  if (className !== '') e.className = className;
  if (text !== null) e.textContent = text;
  return e;
}

function button(doc, label, className = 'ghost-btn small') {
  const b = el(doc, 'button', className, label);
  b.type = 'button';
  return b;
}

export function createLeadPicker(doc, {
  leads: first = Object.freeze([]), editable = true, noteId, busy = () => false, canEnter = () => true, onChange = () => {},
} = {}) {
  let leads = first;
  const box = el(doc, 'div', 'rem-box');
  /** minutes -> the preset's checkbox. */
  const presetBoxes = new Map();
  for (const m of LEAD_PRESETS) {
    const cb = el(doc, 'input');
    cb.type = 'checkbox';
    const opt = el(doc, 'label', 'rem-opt');
    opt.append(cb, leadLabel(m));
    presetBoxes.set(m, cb);
    box.append(opt);
  }
  const custom = el(doc, 'span', 'rem-custom');
  const amountInput = el(doc, 'input');
  amountInput.type = 'number';
  amountInput.value = '30';
  amountInput.setAttribute('min', '1');
  amountInput.setAttribute('step', '1');
  amountInput.setAttribute('aria-label', W.customAmount);
  const unitSelect = createSelect(doc, {
    options: [{ value: 'minutes', label: W.unitMinutes }, { value: 'hours', label: W.unitHours }, { value: 'days', label: W.unitDays }], value: 'minutes', label: W.customUnit,
  });
  const addLeadBtn = button(doc, W.addLead);
  custom.append(el(doc, 'span', 'rem-lbl', W.customLead), amountInput, unitSelect, addLeadBtn);
  box.append(custom);
  const note = el(doc, 'p', 'rem-note');
  note.id = noteId;
  note.setAttribute('role', 'status');

  /** minutes -> the chip of a lead time that is not a preset: `span.rem-opt.on` holding the label and a `×` (an editable box only). */
  const chips = new Map();

  function newChip(m) {
    const label = leadLabel(m);
    const chip = el(doc, 'span', 'rem-opt on');
    chip.append(label);
    if (editable) {
      const x = button(doc, '×', 'ghost-btn small icon-btn');
      x.setAttribute('aria-label', W.removeLead(label));
      x.addEventListener('click', () => {
        if (busy()) return;
        const rest = [...chips.keys()].sort((a, b) => a - b);
        const next = rest[rest.indexOf(m) + 1];
        leads = removeLead(leads, m);
        sync();
        clearNote();
        // the focus goes to the next ×, else the amount input
        (next === undefined ? amountInput : chips.get(next).x).focus();
        onChange(leads);
      });
      chip.append(x);
      return { chip, x };
    }
    return { chip, x: null };
  }

  /**
   * Patch the box to `leads`: the presets' checkboxes, a chip inserted at its place or removed. Nothing is rebuilt (a focused control stays where it is). One linear pass
   * (FX11-5): `leads` is ascending (the view's cleaned list, `addLead`'s and `removeLead`'s results), so the chips are walked from the largest down, each new one inserted
   * before the chip that follows it, the first before the custom row; a stored list of thousands opens at once.
   */
  function sync() {
    const want = new Set(leads);
    for (const [m, cb] of presetBoxes) cb.checked = want.has(m);
    for (const [m, entry] of chips) {
      if (!want.has(m)) {
        entry.chip.remove();
        chips.delete(m);
      }
    }
    let before = custom;
    for (let i = leads.length - 1; i >= 0; i -= 1) {
      const m = leads[i];
      if (LEAD_PRESETS.includes(m)) continue;
      let entry = chips.get(m);
      if (entry === undefined) {
        entry = newChip(m);
        box.insertBefore(entry.chip, before);
        chips.set(m, entry);
      }
      before = entry.chip;
    }
  }

  function clearNote() {
    note.textContent = '';
    amountInput.removeAttribute('aria-invalid');
    amountInput.removeAttribute('aria-describedby');
  }

  /** A refusal's sentence in `rem-note`; the amount input is `aria-invalid` and described by it for a refused amount only. */
  function refuse(text, onAmount) {
    note.textContent = text;
    if (onAmount) {
      amountInput.setAttribute('aria-invalid', 'true');
      amountInput.setAttribute('aria-describedby', noteId);
    }
  }

  const refusalText = { duplicate: (m) => W.leadDuplicate(leadLabel(m)), tooMany: () => W.leadTooMany };

  function addCustom() {
    if (busy()) return;
    clearNote();
    const got = leadOf(amountInput.value, unitSelect.value);
    if (got.error !== undefined) {
      refuse(got.error === 'far' ? W.leadFar : W.leadAmount, true);
      return;
    }
    const next = addLead(leads, got.minutes);
    if (next.error !== null) {
      refuse(refusalText[next.error](got.minutes), false);
      return;
    }
    leads = next.list;
    sync();
    onChange(leads);
  }

  function wire() {
    for (const [m, cb] of presetBoxes) {
      cb.addEventListener('change', () => {
        if (busy()) {
          cb.checked = leads.includes(m);
          return;
        }
        clearNote();
        if (cb.checked) {
          const next = addLead(leads, m);
          if (next.error !== null) {
            // the screen never shows a lead time Save would not write
            cb.checked = false;
            refuse(refusalText[next.error](m), false);
            return;
          }
          leads = next.list;
        } else {
          leads = removeLead(leads, m);
        }
        sync();
        onChange(leads);
      });
    }
    addLeadBtn.addEventListener('click', addCustom);
    amountInput.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' || e.ctrlKey === true || e.metaKey === true || composing(e) || e.repeat === true) return;
      if (!canEnter()) return;
      e.preventDefault(); // Enter adds the lead time and never saves
      addCustom();
    });
    amountInput.addEventListener('input', clearNote);
    unitSelect.addEventListener('change', clearNote);
  }

  if (editable) wire();
  else {
    for (const cb of presetBoxes.values()) cb.disabled = true;
    custom.hidden = true;
  }
  sync();

  return Object.freeze({
    box,
    note,
    leads: () => leads,
    set(list) {
      leads = list;
      clearNote();
      sync();
    },
  });
}
