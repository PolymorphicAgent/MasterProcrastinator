// The module script of tests/harness/drag.html (v1.3.5). It builds a 40-item list and a 35-cell grid, drives them with two drag engines of
// src/ui/pointer-drag.js, and puts what a spec needs on window.__drag:
//
//   list, cells                 the two engines ({ state, cancel, destroy })
//   log                         plain records: { at: 'start' | 'drop' | 'end' | 'refuse', engine, id, ... }
//                               a list drop adds slot, ids (the ids of `items`) and place ({ before, after }); a cells drop adds day and index;
//                               an end adds dropped and reason; a refuse adds reason
//   clicks                      { handle, item, list, body }: the click events that reached listeners on the handles, the items, #list and <body>
//   keys                        the `key` of every keydown that reached a document bubble listener
//   order()                     the list's ids in order; chips() the day of each chip, { c1: 3, ... }
//   rerender()                  redraws the list with new elements (the source of a drag goes away)
//   lock(id, on)                makes the item's drag refused (data-locked) or allowed again
//   openModal(), closeModal()   a showModal() dialog
//   dragActive()                the engine's module-level answer
//
// On a list drop it applies moveInList(order, id, dropPlace(ids, slot)) to its own order and redraws the list with new elements, as v1.3.6 will;
// on a cells drop it moves the chip to the cell and redraws the grid. ?preset=<id> applies one preset (an unknown id applies nothing) before
// "ready". The page touches no storage.

import { createPointerDrag, dragActive, dropPlace } from '../../src/ui/pointer-drag.js';
import { moveInList } from '../../src/core/schema.js';
import { presetById } from '../../src/theme/presets.js';
import { applyTheme } from '../../src/theme/engine.js';

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAIAAAAmkwkpAAAAEElEQVR4nGM4EVABRwzEcQCPUhkBZyaYXQAAAABJRU5ErkJggg==';

const listEl = document.getElementById('list');
const cellsEl = document.getElementById('cells');
const headEl = document.querySelector('.h-head');
const statusEl = document.getElementById('status');

const preset = presetById(new URLSearchParams(location.search).get('preset') ?? '');
if (preset !== undefined) applyTheme(document, preset);

let order = Array.from({ length: 40 }, (_, i) => ({ id: `h${String(i + 1).padStart(2, '0')}`, title: `Item ${i + 1}` }));
const locked = new Set();
let chipDay = { c1: 3, c2: 10, c3: 18 };
const log = [];
const clicks = { handle: 0, item: 0, list: 0, body: 0 };
const keys = [];

function el(tag, className, props = {}) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  for (const [k, v] of Object.entries(props)) node.setAttribute(k, v);
  return node;
}

function drawList() {
  listEl.replaceChildren();
  for (const entry of order) {
    const li = el('li', 'h-item', { 'data-id': entry.id });
    if (locked.has(entry.id)) li.setAttribute('data-locked', '');
    const handle = el('span', 'drag-handle', { 'aria-hidden': 'true', title: 'Drag to reorder' });
    handle.textContent = '⋮⋮';
    const title = el('span', 'h-title');
    title.textContent = entry.title;
    li.append(handle, title);
    handle.addEventListener('click', () => { clicks.handle += 1; });
    li.addEventListener('click', () => { clicks.item += 1; });
    listEl.append(li);
  }
}

function drawCells() {
  cellsEl.replaceChildren();
  for (let day = 1; day <= 35; day += 1) {
    const cell = el('div', 'h-cell', { 'data-day': String(day) });
    cellsEl.append(cell);
  }
  for (const id of Object.keys(chipDay)) {
    const chip = el('span', 'h-chip drag-handle', { 'data-id': id });
    if (id === 'c2') {
      const img = el('img', '', { src: PNG, alt: '' });
      const link = el('a', '', { href: '#c2' });
      link.textContent = id;
      chip.append(img, link);
    } else {
      chip.textContent = id;
    }
    chip.addEventListener('click', () => { clicks.handle += 1; clicks.item += 1; });
    cellsEl.querySelector(`.h-cell[data-day="${chipDay[id]}"]`).append(chip);
  }
}

listEl.addEventListener('click', () => { clicks.list += 1; });
document.body.addEventListener('click', () => { clicks.body += 1; });
document.addEventListener('keydown', (e) => { keys.push(e.key); });

const idOf = (item) => item.getAttribute('data-id');
const insets = () => ({ top: headEl.getBoundingClientRect().bottom, bottom: 0 });

const list = createPointerDrag(document, {
  container: listEl,
  item: 'li.h-item',
  mode: 'list',
  targets: () => Array.from(listEl.querySelectorAll('li.h-item')),
  canStart: (item) => (item.hasAttribute('data-locked') ? 'Locked in the harness' : true),
  onStart: ({ item }) => { log.push({ at: 'start', engine: 'list', id: idOf(item) }); },
  onDrop: ({ item, items, slot }) => {
    const ids = items.map(idOf);
    const place = dropPlace(ids, slot);
    log.push({ at: 'drop', engine: 'list', id: idOf(item), slot, ids, place: { before: Array.from(place.before), after: Array.from(place.after) } });
    moveInList(order, idOf(item), place);
    drawList();
  },
  onEnd: ({ item, dropped, reason }) => { log.push({ at: 'end', engine: 'list', id: idOf(item), dropped, reason }); },
  onRefuse: (item, reason) => { log.push({ at: 'refuse', engine: 'list', id: idOf(item), reason }); },
  insets,
});

const cells = createPointerDrag(document, {
  container: cellsEl,
  item: '.h-chip',
  mode: 'cells',
  targets: () => Array.from(cellsEl.querySelectorAll('.h-cell')),
  onStart: ({ item }) => { log.push({ at: 'start', engine: 'cells', id: idOf(item) }); },
  onDrop: ({ item, cell, index }) => {
    const day = Number(cell.getAttribute('data-day'));
    log.push({ at: 'drop', engine: 'cells', id: idOf(item), day, index });
    chipDay = { ...chipDay, [idOf(item)]: day };
    drawCells();
  },
  onEnd: ({ item, dropped, reason }) => { log.push({ at: 'end', engine: 'cells', id: idOf(item), dropped, reason }); },
  onRefuse: (item, reason) => { log.push({ at: 'refuse', engine: 'cells', id: idOf(item), reason }); },
  insets,
});

drawList();
drawCells();

window.__drag = {
  list,
  cells,
  log,
  clicks,
  keys,
  order: () => order.map((o) => o.id),
  chips: () => ({ ...chipDay }),
  rerender: () => drawList(),
  lock: (id, on) => {
    if (on) locked.add(id); else locked.delete(id);
    const li = listEl.querySelector(`li[data-id="${id}"]`);
    if (li !== null) { if (on) li.setAttribute('data-locked', ''); else li.removeAttribute('data-locked'); }
  },
  openModal: () => {
    const dialog = el('dialog', '', { id: 'harness-modal' });
    const p = el('p');
    p.textContent = 'A modal dialog';
    const close = el('button', '', { type: 'button' });
    close.textContent = 'Close';
    close.addEventListener('click', () => dialog.close());
    dialog.append(p, close);
    dialog.addEventListener('close', () => dialog.remove());
    document.body.append(dialog);
    dialog.showModal();
  },
  closeModal: () => {
    const dialog = document.getElementById('harness-modal');
    if (dialog !== null) dialog.close();
  },
  dragActive,
};

statusEl.textContent = 'ready';
