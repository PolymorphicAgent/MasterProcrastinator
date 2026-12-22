// src/ui/card.js (v1.3.6, item 9; roadmap sections 3, 4.4 and 7, F3's F1 card): one task card as DOM, text only.
//
//   buildCard(doc, model, handlers)   -> li.card
//   updateCard(el, model)             patches only the parts whose model fields changed, so the focused control, the open menu's anchor and the
//                                     images of a kept card survive a redraw
//   fillFiles(el, scope, isCurrent)   asks `scope` (one draw's blob-cache scope) for every file the card shows, synchronously, and fills the icon and the
//                                     attachment pills as the reads resolve; `isCurrent()` is false once a later draw has begun (that read sets nothing)
//   modelOf(el), controlOf(el, name)  the card's current model and its `chk`, `dismiss`, `restore`, `edit`, `top`, `swap`, `insert` or `more` control (the focus rule's)
//   showFile(img, handle, { rasterize })  give `img` the picture of a file handle (or the placeholder); the one way the task dialog shows a file
//   filePill(doc, att, from)          a pill of the card's kind for the task dialog: `from` is a file handle, or 'pending', 'inline' or 'unavailable'
//
// `model` is src/ui/list-model.js's `cardModel` result (no field holds a data URL). `handlers` are `{ onToggle(key, checked, input), onBlocked(reason),
// onMenu(anchor, key, { focus }), onEdit(key), onDismiss(key), onRestore(key), onMoveTop(key), onSwap(anchor, key, { focus }), onInsert(key, button), onSelect(key, checked, { shift }) }`. A task's card is `li.card` (`done` when completed) with `--c` and `--on-c` from
// `applyUserColor`, holding in order a `span.strip`, in the Active section only a `span.drag-handle`, `label.selbox` (v1.4.3), the checkbox, `img.thumb`, `div.content` (`div.row` with
// `h3.title` and `span.due`, `div.desc`, `div.attachments`, `div.foot` with `div.acts` (the Edit button, then ⋯) and `span.metaline`) and a hidden reason node.
// **The metaline (v1.4.1, item 6; F3)** holds, in this order, `span.completed` (`doneOn`), `span.rembell` (`🔔 n` in an `aria-hidden` span, the text in a visually hidden
// `span.rembell-text` and as `title`), `span.created`, then the inline mark; a piece exists only while its model field is not null, and `updateCard` inserts one before
// the next present piece in that order (never appends). **The handle during the hold:** a completed task card keeps its `.drag-handle` while `model.held` is true, and `cardModel` keeps a held card's Active due label and a null `doneOn`, so the card's height and the places of its checkbox and title do not change at the click (FX11-1).
// **An event's card (v1.4.0, item 8; F3's `cardHTML`)** is `li.card.event` (`past` when past; never `done`, which strikes the title): in place of the checkbox a
// `span.evmark` (`◷`, `⊘` when dismissed; `aria-hidden`), in place of the picture a `div.thumb.datebadge` (`aria-hidden`, a `b` month and a `span` day), and in
// `div.content` after the row a `span.evtag` and, when the event has a location, a `span.loc`; its bar is Edit, `✕ Dismiss` (Active) or `↺ Restore` (Past and
// restorable), then ⋯. Dismiss and Restore are blocked by the card's `reason` as the checkbox is. A change of `kind` or of `past` rebuilds the card in place
// (the same `li`); any other change patches. No selector or reference names a task's id: the reason node's `id` is `card-reason-<n>` from a module counter.
//
// **The move controls and the insert line (v1.4.2, item 7; F3's `cardHTML`)** belong to a live card (`model.canMove`): its bar is Edit, `button.ghost-btn.small.move-top` (`↑ Move to
// top`), `button.ghost-btn.small.move-swap` (`⇄ Swap with…`, `aria-haspopup="menu"` and `aria-expanded`), then Dismiss (an Active event), then ⋯; a completed, held or past card has
// neither. Each refuses with its own reason (`topReason`, `swapReason`): `aria-disabled`, `title`, `aria-describedby` a hidden node of its own (`card-reason-<n>-top`, `-swap`), and
// its click calls `onBlocked(reason)`. ⇄'s click and ArrowDown or ArrowUp call `onSwap(btn, key, { focus })` as ⋯ does. The insert line (`model.insert`) is `div.ins`, the card's
// last child, holding `button.ins-btn` (its click calls `onInsert(key, btn)`): a child, not a sibling `li`, so the list's cards stay the only children of its `ul`. A focused control
// that goes with a change of the model (↑, ⇄ or the line's button) hands the focus to Edit. Class names only: the rules are styles/list.css's.
//
// **The selection box (v1.4.3, item 10; F3's `.selbox`)** is on every card: `label.selbox` holding `input[type=checkbox]` (`aria-label` `selectBox(title)`) after the handle and before
// the mark, the checkbox or the picture; `checked` is `model.selected` and the class `selected` is on the card. The styles show it only in select mode (`body.selecting`). A card with
// a `selectReason` has a box that is `aria-disabled` with that reason as `title` and `aria-describedby` its own hidden node (`card-reason-<n>-sel`): its click is cancelled and
// calls `onBlocked(reason)`. The box's `change` calls `onSelect(key, checked, { shift })` (`shift` the click's `shiftKey`) and then shows what the model says (a card that was not
// selected by it, or a refusal, puts the box back). **In select mode (`model.selecting`) a click on the card that is not inside `a, button, input, label, .menu`** calls
// `onSelect(key, !model.selected, { shift: e.shiftKey })`, or, for a card with a `selectReason`, `onBlocked(reason)` and nothing else (a tap on a card that can't be selected is never silent).
//
// Every user string goes in with `textContent`, a text node or an attribute value; the description through src/ui/md-dom.js. The one `.src` and `.href`
// assignments of the list are here (by property, never `setAttribute`), for the task dialog too: it holds no URL string, only handles (`showFile`, `filePill`). A card's blocked controls refuse with the reason: the checkbox is
// `aria-disabled` (focusable, its click cancelled, the reason shown by `onBlocked`). It must never: use an HTML sink, set a `style` string, log, or put a
// data URL, an id or a stored string in an id, name or IDREF.

import { applyUserColor, isUserColor } from '../theme/usercolor.js';
import { descriptionNodes } from './md-dom.js';
import { WORDS, sameModel } from './list-model.js';

export const PLACEHOLDER = 'img/placeholder.png';

let counter = 0;
/** li -> { model, handlers, doc, li, parts, pills } */
const STATE = new WeakMap();
/** img -> { url, token }: what an `<img>` shows and the token of the assignment whose `error` handler may act. */
const IMAGES = new WeakMap();
/** pill element -> its signature (kind, url, image), so a re-resolve that finds the same thing changes nothing. */
const PILLS = new WeakMap();

const typeError = (fn, what) => new TypeError(`${fn}: ${what}`);
const isObj = (v) => v !== null && typeof v === 'object';

function checkModel(fn, model) {
  if (!isObj(model) || typeof model.key !== 'string' || typeof model.title !== 'string' || !isObj(model.due) || !Array.isArray(model.attachments)) {
    throw typeError(fn, 'model must be a card model');
  }
}

/** The card's model now, or null for an element that is not a card of this module. */
export function modelOf(el) {
  const st = STATE.get(el);
  return st === undefined ? null : st.model;
}

const CONTROLS = Object.freeze(['chk', 'sel', 'dismiss', 'restore', 'edit', 'top', 'swap', 'insert', 'more']);

/** The control of a card: `chk` (the checkbox of a task), `sel` (the selection box, v1.4.3), `dismiss` or `restore` (an event's buttons), `edit` (the Edit button), `top` (↑), `swap` (⇄), `insert` (the insert line's button) or `more` (the ⋯ button), or null. */
export function controlOf(el, name) {
  const st = STATE.get(el);
  if (st === undefined || !CONTROLS.includes(name)) return null;
  return st.parts[name];
}

const colorOf = (model) => (isUserColor(model.color) ? model.color : null);
const dueClass = (state) => (state === 'overdue' ? 'due overdue' : state === 'today' ? 'due today' : 'due');

/** Give an `<img>` a URL: its own `error` handler is added before `src`, bound to this assignment's token, and acts only while the image still shows this URL. */
function assignSrc(img, url, handle) {
  const cur = IMAGES.get(img);
  if (cur !== undefined && cur.url === url) return;
  const token = {};
  IMAGES.set(img, { url, token });
  if (handle !== null && url !== PLACEHOLDER) {
    img.addEventListener('error', () => {
      const now = IMAGES.get(img);
      if (now === undefined || now.token !== token || now.url === PLACEHOLDER) return;
      handle.markBroken();
      assignSrc(img, PLACEHOLDER, null);
    });
  }
  img.src = url;
}

// ---------- the pieces ----------

function buildHandle(doc, model) {
  const handle = doc.createElement('span');
  handle.className = 'drag-handle';
  handle.setAttribute('aria-hidden', 'true');
  handle.textContent = '⋮⋮';
  handle.title = model.reason ?? WORDS.dragHandle;
  return handle;
}

/** The controls of a card that refuse with the card's reason: the checkbox of a task, Dismiss and Restore of an event (those that exist). */
const blockable = (parts) => [parts.chk, parts.dismiss, parts.restore].filter((c) => c !== null);

function blockOne(control, parts, reason) {
  if (reason === null) {
    control.removeAttribute('aria-disabled');
    control.removeAttribute('aria-describedby');
    control.removeAttribute('title');
  } else {
    control.setAttribute('aria-disabled', 'true');
    control.setAttribute('aria-describedby', parts.reasonId);
    control.title = reason;
  }
}

function setBlocked(parts, model) {
  for (const control of blockable(parts)) blockOne(control, parts, model.reason);
  parts.reason.textContent = model.reason === null ? '' : model.reason;
  if (parts.handle !== null) parts.handle.title = model.reason ?? WORDS.dragHandle;
}

/** The metaline's pieces in order; the mark is last. */
const META_ORDER = Object.freeze(['completedEl', 'bell', 'createdEl', 'mark']);

/** Put `el` in the metaline before the next present piece of the order after `name` (else at the end): never an `append` that would pass the mark. */
function placePiece(parts, name, el) {
  const after = META_ORDER.slice(META_ORDER.indexOf(name) + 1).map((n) => parts[n]).find((p) => p !== null);
  if (after === undefined) parts.metaline.append(el);
  else parts.metaline.insertBefore(el, after);
}

function removePiece(parts, name) {
  if (parts[name] === null) return;
  parts[name].remove();
  parts[name] = null;
}

/** A plain text piece (`span.completed`, `span.created`) shown while `text` is a string, removed when it is null. */
function setTextPiece(doc, parts, name, className, text) {
  if (typeof text !== 'string') {
    removePiece(parts, name);
    return;
  }
  if (parts[name] === null) {
    parts[name] = doc.createElement('span');
    parts[name].className = className;
    placePiece(parts, name, parts[name]);
  }
  if (parts[name].textContent !== text) parts[name].textContent = text;
}

/** The reminder bell: `span.rembell` with the count in an `aria-hidden` span and the text in a visually hidden `span.rembell-text` (also its `title`). */
function setBell(doc, parts, model) {
  if (!isObj(model.bell)) {
    removePiece(parts, 'bell');
    parts.bellCount = null;
    parts.bellText = null;
    return;
  }
  if (parts.bell === null) {
    parts.bell = doc.createElement('span');
    parts.bell.className = 'rembell';
    parts.bellCount = doc.createElement('span');
    parts.bellCount.setAttribute('aria-hidden', 'true');
    parts.bellText = doc.createElement('span');
    parts.bellText.className = 'rembell-text';
    parts.bell.append(parts.bellCount, parts.bellText);
    placePiece(parts, 'bell', parts.bell);
  }
  const count = `🔔 ${model.bell.count}`;
  if (parts.bellCount.textContent !== count) parts.bellCount.textContent = count;
  if (parts.bellText.textContent !== model.bell.text) parts.bellText.textContent = model.bell.text;
  if (parts.bell.title !== model.bell.text) parts.bell.title = model.bell.text;
}

function setMarker(doc, parts, model) {
  if (model.marker === null) {
    removePiece(parts, 'mark');
    return;
  }
  if (parts.mark === null) {
    parts.mark = doc.createElement('span');
    parts.mark.className = 'inline-mark';
    placePiece(parts, 'mark', parts.mark);
  }
  if (parts.mark.textContent !== model.marker) parts.mark.textContent = model.marker;
}

/** All of the metaline's pieces for `model` (the build, and the patch of the fields that changed). */
function setMeta(doc, parts, model, old) {
  if (old === null || old.doneOn !== model.doneOn) setTextPiece(doc, parts, 'completedEl', 'completed', model.doneOn);
  if (old === null || old.bell?.count !== model.bell?.count || old.bell?.text !== model.bell?.text || isObj(old.bell) !== isObj(model.bell)) setBell(doc, parts, model);
  if (old === null || old.created !== model.created) setTextPiece(doc, parts, 'createdEl', 'created', model.created);
  if (old === null || old.marker !== model.marker) setMarker(doc, parts, model);
}

/** The node the description follows: the location, else the tag (an event's), else the title row. */
const afterRow = (parts) => parts.loc ?? parts.tag ?? parts.row;

function setDescription(doc, parts, model) {
  if (model.description === '') {
    if (parts.desc !== null) {
      parts.desc.remove();
      parts.desc = null;
    }
    return;
  }
  const fresh = descriptionNodes(doc, model.description);
  if (parts.desc === null) {
    parts.desc = doc.createElement('div');
    parts.desc.className = 'desc';
    afterRow(parts).after(parts.desc);
  } else {
    parts.desc.replaceChildren();
  }
  parts.desc.append(fresh);
}

function pillName(att) {
  return att.name;
}

/** A pill of a state: `pending` (name only), `inline` (name only), `unavailable` (name and the word) or `link` (an anchor, with a small picture). */
function buildPill(doc, att, info) {
  if (info.kind === 'link') {
    const a = doc.createElement('a');
    a.className = 'attachment-pill';
    a.href = info.url;
    a.download = pillName(att);
    a.rel = 'noopener noreferrer';
    const img = doc.createElement('img');
    img.alt = '';
    assignSrc(img, info.img ?? PLACEHOLDER, info.handle);
    a.append(img, doc.createTextNode(pillName(att)));
    PILLS.set(a, signature(info));
    return a;
  }
  const span = doc.createElement('span');
  span.className = 'attachment-pill';
  span.textContent = info.kind === 'unavailable' ? `${pillName(att)} ${WORDS.unavailable}` : pillName(att);
  PILLS.set(span, signature(info));
  return span;
}

const signature = (info) => (info.kind === 'link' ? `link|${info.url}|${info.img ?? ''}` : info.kind);

function setAttachments(doc, parts, st, model) {
  if (model.attachments.length === 0) {
    if (parts.attachments !== null) {
      parts.attachments.remove();
      parts.attachments = null;
    }
    st.pills = [];
    return;
  }
  if (parts.attachments === null) {
    parts.attachments = doc.createElement('div');
    parts.attachments.className = 'attachments';
    (parts.desc ?? afterRow(parts)).after(parts.attachments);
  } else {
    parts.attachments.replaceChildren();
  }
  st.pills = model.attachments.map((att) => {
    const pill = buildPill(doc, att, { kind: att.inline ? 'inline' : att.fileId === null ? 'unavailable' : 'pending' });
    parts.attachments.append(pill);
    return pill;
  });
}

const sameAttachmentList = (a, b) => a.length === b.length && a.every((x, i) => x.name === b[i].name && x.fileId === b[i].fileId && x.inline === b[i].inline);

/** An event's date badge: `div.thumb.datebadge` with the month in a `b` and the day in a `span`; `aria-hidden` (the due label says the date). */
function buildBadge(doc, model) {
  const badge = doc.createElement('div');
  badge.className = 'thumb datebadge';
  badge.setAttribute('aria-hidden', 'true');
  const month = doc.createElement('b');
  month.textContent = model.badge.month;
  const day = doc.createElement('span');
  day.textContent = model.badge.day;
  badge.append(month, day);
  return { badge, month, day };
}

const markOf = (model) => (model.dismissed ? '⊘' : '◷');

/** An event's Dismiss or Restore button (`kind` is `dismiss` or `restore`): its click is refused with the card's reason when the card is blocked. */
function buildAction(st, kind) {
  const { doc } = st;
  const btn = doc.createElement('button');
  btn.type = 'button';
  btn.className = 'ghost-btn small';
  btn.textContent = kind === 'dismiss' ? WORDS.dismiss : WORDS.restore;
  btn.setAttribute('aria-label', (kind === 'dismiss' ? WORDS.dismissLabel : WORDS.restoreLabel)(st.model.title));
  btn.addEventListener('click', () => {
    if (btn.getAttribute('aria-disabled') === 'true') {
      st.handlers.onBlocked(st.model.reason);
      return;
    }
    (kind === 'dismiss' ? st.handlers.onDismiss : st.handlers.onRestore)(st.model.key);
  });
  return btn;
}

/** A control that refuses with its own reason (↑ and ⇄): `aria-disabled`, `title` and `aria-describedby` its hidden node, or none of them. */
function reasonOne(control, node, nodeId, reason) {
  if (reason === null) {
    control.removeAttribute('aria-disabled');
    control.removeAttribute('aria-describedby');
    control.removeAttribute('title');
  } else {
    control.setAttribute('aria-disabled', 'true');
    control.setAttribute('aria-describedby', nodeId);
    control.title = reason;
  }
  node.textContent = reason === null ? '' : reason;
}

/** The two hidden nodes' ids: the card's own, then `-top` and `-swap`. */
const moveReasonId = (parts, kind) => `${parts.reasonId}-${kind}`;

/** ↑ (`kind` 'top') or ⇄ (`kind` 'swap'): the button and its hidden reason node. A click on one that refuses calls `onBlocked(reason)`; the handlers read the card's model at the click. */
function buildMove(st, kind, model) {
  const { doc, parts } = st;
  const top = kind === 'top';
  const btn = doc.createElement('button');
  btn.type = 'button';
  btn.className = top ? 'ghost-btn small move-top' : 'ghost-btn small move-swap';
  btn.textContent = top ? WORDS.moveTop : WORDS.swap;
  btn.setAttribute('aria-label', (top ? WORDS.moveTopLabel : WORDS.swapLabel)(model.title));
  if (!top) {
    btn.setAttribute('aria-haspopup', 'menu');
    btn.setAttribute('aria-expanded', 'false');
  }
  const node = doc.createElement('span');
  node.className = 'card-reason';
  node.id = moveReasonId(parts, kind);
  node.hidden = true;
  reasonOne(btn, node, node.id, top ? model.topReason : model.swapReason);
  btn.addEventListener('click', () => {
    if (btn.getAttribute('aria-disabled') === 'true') {
      st.handlers.onBlocked(top ? st.model.topReason : st.model.swapReason);
      return;
    }
    if (top) st.handlers.onMoveTop(st.model.key);
    else st.handlers.onSwap(btn, st.model.key, { focus: 'first' });
  });
  if (!top) {
    btn.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
      e.preventDefault();
      st.handlers.onSwap(btn, st.model.key, { focus: e.key === 'ArrowDown' ? 'first' : 'last' });
    });
  }
  return { btn, node };
}

/** Put a hidden reason node in the card: after the card's own, before the insert line when there is one. */
function placeReasonNode(st, node) {
  const { parts } = st;
  if (parts.ins !== null) st.li.insertBefore(node, parts.ins);
  else st.li.append(node);
}

/** The insert line: `div.ins` with `button.ins-btn`. */
function buildInsert(st, model) {
  const { doc } = st;
  const ins = doc.createElement('div');
  ins.className = 'ins';
  const btn = doc.createElement('button');
  btn.type = 'button';
  btn.className = 'ins-btn';
  btn.textContent = WORDS.insertHere;
  btn.setAttribute('aria-label', WORDS.insertLabel(model.title));
  btn.addEventListener('click', () => st.handlers.onInsert(st.model.key, btn));
  ins.append(btn);
  return { ins, btn };
}

/** Add or remove ↑ and ⇄ (a `canMove` change); a focused one that goes hands the focus to Edit. */
function setMoveButtons(st, model) {
  const { parts, doc } = st;
  if (!model.canMove) {
    const active = doc.activeElement;
    const focused = (parts.top !== null && active === parts.top) || (parts.swap !== null && active === parts.swap);
    for (const name of ['top', 'swap']) {
      if (parts[name] === null) continue;
      parts[name].remove();
      parts[name + 'Node'].remove();
      parts[name] = null;
      parts[name + 'Node'] = null;
    }
    if (focused) parts.edit.focus();
    return;
  }
  if (parts.top !== null) return;
  const top = buildMove(st, 'top', model);
  const swap = buildMove(st, 'swap', model);
  parts.top = top.btn;
  parts.topNode = top.node;
  parts.swap = swap.btn;
  parts.swapNode = swap.node;
  parts.edit.after(top.btn);
  top.btn.after(swap.btn);
  placeReasonNode(st, top.node);
  placeReasonNode(st, swap.node);
}

/** Add or remove the insert line (an `insert` change); a focused line button that goes hands the focus to Edit. */
function setInsert(st, model) {
  const { parts, doc } = st;
  if (!model.insert) {
    if (parts.ins === null) return;
    const focused = doc.activeElement === parts.insert;
    parts.ins.remove();
    parts.ins = null;
    parts.insert = null;
    if (focused) parts.edit.focus();
    return;
  }
  if (parts.ins !== null) return;
  const line = buildInsert(st, model);
  parts.ins = line.ins;
  parts.insert = line.btn;
  st.li.append(line.ins);
}

function setLocation(doc, parts, model) {
  if (model.location === '') {
    if (parts.loc !== null) {
      parts.loc.remove();
      parts.loc = null;
    }
    return;
  }
  const text = WORDS.location(model.location);
  if (parts.loc === null) {
    parts.loc = doc.createElement('span');
    parts.loc.className = 'loc';
    (parts.tag ?? parts.row).after(parts.loc);
  }
  if (parts.loc.textContent !== text) parts.loc.textContent = text;
}

/** The selection box: `label.selbox` holding `input[type=checkbox]`, and its hidden reason node; `reasonOne` gives the box its reason (v1.4.3, item 10). */
function buildSelectBox(st, model, reasonId) {
  const { doc } = st;
  const label = doc.createElement('label');
  label.className = 'selbox';
  const box = doc.createElement('input');
  box.type = 'checkbox';
  box.setAttribute('aria-label', WORDS.selectBox(model.title));
  box.checked = model.selected;
  label.append(box);
  const node = doc.createElement('span');
  node.className = 'card-reason';
  node.id = `${reasonId}-sel`;
  node.hidden = true;
  reasonOne(box, node, node.id, model.selectReason);
  let shift = false;
  // One listener on the label sees a click on the box and one on the label's own area. A refused box cancels the click (so a label click is not forwarded to it either) and says why, once.
  label.addEventListener('click', (e) => {
    if (box.getAttribute('aria-disabled') === 'true') {
      e.preventDefault();
      shift = false;
      st.handlers.onBlocked(st.model.selectReason);
      return;
    }
    if (e.shiftKey === true || e.target === label) shift = e.shiftKey === true; // a click forwarded from the label carries no key: it keeps the label click's
  });
  box.addEventListener('change', () => {
    const asked = shift;
    shift = false;
    if (box.getAttribute('aria-disabled') !== 'true') st.handlers.onSelect(st.model.key, box.checked, { shift: asked });
    if (box.checked !== st.model.selected) box.checked = st.model.selected; // the box shows what the model says: a refusal or a card that stayed as it was puts it back
  });
  return { label, box, node };
}

// ---------- build and update ----------

const classOf = (model) => {
  const base = model.kind === 'event' ? (model.past ? 'card event past' : 'card event') : (model.completed ? 'card done' : 'card');
  return model.selected ? `${base} selected` : base;
};

/** Make the parts of `st.model`'s card and put them in `li` (empty): shared by `buildCard` and the rebuild of `updateCard`. */
function assemble(li, st) {
  const { doc, model, handlers } = st;
  const event = model.kind === 'event';
  li.className = classOf(model);

  const reasonId = `card-reason-${++counter}`;
  const strip = doc.createElement('span');
  strip.className = 'strip';
  strip.setAttribute('aria-hidden', 'true');
  const handle = (model.completed && !model.held) || model.past ? null : buildHandle(doc, model);

  const sel = buildSelectBox(st, model, reasonId);

  let chk = null;
  let thumb = null;
  let evmark = null;
  let badge = null;
  let badgeMonth = null;
  let badgeDay = null;
  if (event) {
    evmark = doc.createElement('span');
    evmark.className = 'evmark';
    evmark.setAttribute('aria-hidden', 'true');
    evmark.title = WORDS.eventMark;
    evmark.textContent = markOf(model);
    ({ badge, month: badgeMonth, day: badgeDay } = buildBadge(doc, model));
  } else {
    chk = doc.createElement('input');
    chk.type = 'checkbox';
    chk.className = 'chk';
    chk.checked = model.completed;
    chk.setAttribute('aria-label', WORDS.markComplete(model.title));
    thumb = doc.createElement('img');
    thumb.className = 'thumb';
    thumb.alt = '';
    assignSrc(thumb, PLACEHOLDER, null);
  }

  const content = doc.createElement('div');
  content.className = 'content';
  const row = doc.createElement('div');
  row.className = 'row';
  const title = doc.createElement('h3');
  title.className = 'title';
  title.textContent = model.title;
  const due = doc.createElement('span');
  due.className = dueClass(model.due.state);
  due.textContent = model.due.text;
  row.append(title, due);

  let tag = null;
  if (event) {
    tag = doc.createElement('span');
    tag.className = 'evtag';
    tag.textContent = model.tag;
  }

  const foot = doc.createElement('div');
  foot.className = 'foot';
  const acts = doc.createElement('div');
  acts.className = 'acts';
  const edit = doc.createElement('button');
  edit.type = 'button';
  edit.className = 'ghost-btn small';
  edit.textContent = WORDS.edit;
  edit.setAttribute('aria-label', WORDS.editLabel(model.title));
  const more = doc.createElement('button');
  more.type = 'button';
  more.className = 'ghost-btn small icon-btn';
  more.textContent = '⋯';
  more.setAttribute('aria-label', WORDS.moreActions(model.title));
  more.setAttribute('aria-haspopup', 'menu');
  more.setAttribute('aria-expanded', 'false');
  const dismiss = event && model.canDismiss ? buildAction(st, 'dismiss') : null;
  const restore = event && model.canRestore ? buildAction(st, 'restore') : null;
  acts.append(edit);
  if (dismiss !== null) acts.append(dismiss);
  if (restore !== null) acts.append(restore);
  acts.append(more);
  const metaline = doc.createElement('span');
  metaline.className = 'metaline';
  foot.append(acts, metaline);
  content.append(row);
  if (tag !== null) content.append(tag);
  content.append(foot);

  const reason = doc.createElement('span');
  reason.className = 'card-reason';
  reason.id = reasonId;
  reason.hidden = true;

  const parts = {
    strip, handle, sel: sel.box, selLabel: sel.label, selNode: sel.node, chk, thumb, evmark, badge, badgeMonth, badgeDay, content, row, title, due, tag, loc: null, desc: null, attachments: null, foot, acts, edit, dismiss, restore, more, metaline, completedEl: null, bell: null, bellCount: null, bellText: null, createdEl: null, mark: null, reason, reasonId,
    top: null, topNode: null, swap: null, swapNode: null, ins: null, insert: null,
  };
  st.parts = parts;
  st.pills = [];

  if (chk !== null) {
    chk.addEventListener('click', (e) => {
      if (chk.getAttribute('aria-disabled') !== 'true') return;
      e.preventDefault(); // stays as it was; the reason is shown
      handlers.onBlocked(st.model.reason);
    });
    chk.addEventListener('change', () => {
      if (chk.getAttribute('aria-disabled') === 'true') {
        chk.checked = st.model.completed;
        return;
      }
      handlers.onToggle(st.model.key, chk.checked, chk);
    });
  }
  edit.addEventListener('click', () => handlers.onEdit(st.model.key));
  more.addEventListener('click', () => handlers.onMenu(more, st.model.key, { focus: 'first' }));
  more.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    handlers.onMenu(more, st.model.key, { focus: e.key === 'ArrowDown' ? 'first' : 'last' });
  });

  setBlocked(parts, model);
  if (event) setLocation(doc, parts, model);
  setDescription(doc, parts, model);
  setAttachments(doc, parts, st, model);
  setMeta(doc, parts, model, null);
  li.append(strip);
  if (handle !== null) li.append(handle);
  li.append(sel.label, event ? evmark : chk, event ? badge : thumb, content, reason, sel.node);
  setMoveButtons(st, model); // v1.4.2: ↑ and ⇄ after Edit and the insert line, for a live card
  setInsert(st, model);
}

/** Build the card of `model`; see the header. Nothing is read from a file yet: `fillFiles` does that. */
export function buildCard(doc, model, handlers) {
  if (!isObj(doc) || typeof doc.createElement !== 'function') throw typeError('buildCard', 'doc must be a document');
  checkModel('buildCard', model);
  if (!isObj(handlers) || ['onToggle', 'onBlocked', 'onMenu', 'onEdit', 'onDismiss', 'onRestore', 'onMoveTop', 'onSwap', 'onInsert', 'onSelect'].some((n) => typeof handlers[n] !== 'function')) {
    throw typeError('buildCard', 'handlers must have onToggle, onBlocked, onMenu, onEdit, onDismiss, onRestore, onMoveTop, onSwap, onInsert and onSelect');
  }
  const li = doc.createElement('li');
  li.setAttribute('data-key', model.key); // written, never queried
  applyUserColor(li, colorOf(model));
  const st = { model, handlers, doc, li, parts: null, pills: [] };
  STATE.set(li, st);
  assemble(li, st);
  // v1.4.3: in select mode a click on the card selects it (F3's rule), unless it is on a link, a button, a field, a label (the box) or a menu. One listener on the `li`, which a rebuild keeps.
  li.addEventListener('click', (e) => {
    const m = st.model;
    if (m.selecting !== true) return;
    const target = e.target;
    if (isObj(target) && typeof target.closest === 'function' && target.closest('a, button, input, label, .menu') !== null) return;
    if (m.selectReason !== null) handlers.onBlocked(m.selectReason);
    else handlers.onSelect(m.key, !m.selected, { shift: e.shiftKey === true });
  });
  return li;
}

/** Rebuild the card's parts for `model` in the same `li`, and give the focus back to the same control if it was inside, else Edit. */
function rebuild(el, st, model) {
  const { doc } = st;
  const active = doc.activeElement;
  const hadFocus = active !== null && active !== undefined && el.contains(active);
  const was = hadFocus ? CONTROLS.find((name) => st.parts[name] === active) ?? null : null;
  applyUserColor(el, colorOf(model));
  el.replaceChildren();
  st.model = model;
  assemble(el, st);
  if (hadFocus) (st.parts[was] ?? st.parts.edit).focus();
}

/** Patch a card to `model`: only the parts whose fields changed are touched. A card keeps its element, its controls and, unless its files changed, its images. */
export function updateCard(el, model) {
  const st = STATE.get(el);
  if (st === undefined) throw typeError('updateCard', 'el must be a card built by buildCard');
  checkModel('updateCard', model);
  const old = st.model;
  if (sameModel(old, model)) {
    st.model = model;
    return;
  }
  if (old.kind !== model.kind || old.past !== model.past) {
    rebuild(el, st, model);
    return;
  }
  const { doc, parts } = st;
  const event = model.kind === 'event';
  if (!event) {
    if (old.completed !== model.completed || old.held !== model.held) {
      el.classList.toggle('done', model.completed);
      if (parts.chk.checked !== model.completed) parts.chk.checked = model.completed;
      // The handle goes when the task is completed and no longer held (a held card keeps it, so nothing moves under the pointer), and comes back when it is open again.
      if (model.completed && !model.held) {
        if (parts.handle !== null) {
          parts.handle.remove();
          parts.handle = null;
        }
      } else if (parts.handle === null) {
        parts.handle = buildHandle(doc, model);
        parts.strip.after(parts.handle);
      }
    } else if (parts.chk.checked !== model.completed) {
      parts.chk.checked = model.completed;
    }
  }
  if (old.color !== model.color) applyUserColor(el, colorOf(model));
  if (old.selected !== model.selected) {
    el.classList.toggle('selected', model.selected);
    if (parts.sel.checked !== model.selected) parts.sel.checked = model.selected;
  }
  if (old.title !== model.title) {
    parts.sel.setAttribute('aria-label', WORDS.selectBox(model.title));
    parts.title.textContent = model.title;
    parts.edit.setAttribute('aria-label', WORDS.editLabel(model.title));
    parts.more.setAttribute('aria-label', WORDS.moreActions(model.title));
    if (parts.chk !== null) parts.chk.setAttribute('aria-label', WORDS.markComplete(model.title));
    if (parts.dismiss !== null) parts.dismiss.setAttribute('aria-label', WORDS.dismissLabel(model.title));
    if (parts.restore !== null) parts.restore.setAttribute('aria-label', WORDS.restoreLabel(model.title));
    if (parts.top !== null) parts.top.setAttribute('aria-label', WORDS.moveTopLabel(model.title));
    if (parts.swap !== null) parts.swap.setAttribute('aria-label', WORDS.swapLabel(model.title));
    if (parts.insert !== null) parts.insert.setAttribute('aria-label', WORDS.insertLabel(model.title));
  }
  if (old.due.text !== model.due.text) parts.due.textContent = model.due.text;
  if (old.due.state !== model.due.state) parts.due.className = dueClass(model.due.state);
  if (event) {
    if (old.tag !== model.tag) parts.tag.textContent = model.tag;
    if (old.dismissed !== model.dismissed) parts.evmark.textContent = markOf(model);
    if (old.badge.month !== model.badge.month) parts.badgeMonth.textContent = model.badge.month;
    if (old.badge.day !== model.badge.day) parts.badgeDay.textContent = model.badge.day;
    if (old.location !== model.location) setLocation(doc, parts, model);
    if (old.canRestore !== model.canRestore) setRestore(st, model);
  }
  if (old.description !== model.description) setDescription(doc, parts, model);
  if (!sameAttachmentList(old.attachments, model.attachments)) setAttachments(doc, parts, st, model);
  if (parts.thumb !== null && (old.iconId !== model.iconId || old.inlineIcon !== model.inlineIcon)) assignSrc(parts.thumb, PLACEHOLDER, null); // fillFiles gives the new file's picture
  setMeta(doc, parts, model, old);
  st.model = model;
  if (old.reason !== model.reason || old.canRestore !== model.canRestore) setBlocked(parts, model);
  if (old.selectReason !== model.selectReason) reasonOne(parts.sel, parts.selNode, parts.selNode.id, model.selectReason);
  if (old.canMove !== model.canMove) setMoveButtons(st, model);
  if (parts.top !== null && old.topReason !== model.topReason) reasonOne(parts.top, parts.topNode, parts.topNode.id, model.topReason);
  if (parts.swap !== null && old.swapReason !== model.swapReason) reasonOne(parts.swap, parts.swapNode, parts.swapNode.id, model.swapReason);
  if (old.insert !== model.insert) setInsert(st, model);
}

/** Add or remove an event card's Restore button (a past card whose `canRestore` changed); a focused Restore that goes hands the focus to Edit. */
function setRestore(st, model) {
  const { parts, doc } = st;
  if (!model.canRestore) {
    if (parts.restore === null) return;
    const focused = doc.activeElement === parts.restore;
    parts.restore.remove();
    parts.restore = null;
    if (focused) parts.edit.focus();
    return;
  }
  if (parts.restore !== null) return;
  st.model = model; // the button's label and click read the new model
  parts.restore = buildAction(st, 'restore');
  parts.edit.after(parts.restore);
}

// ---------- the files ----------

/**
 * Fill the icon and the attachment pills of the card from `scope`. Every `scope.file(id)` is asked for before this returns (so a card kept by the next draw
 * keeps its entries when the previous scope closes); the pictures and links are set as the reads resolve, and a read that resolves after `isCurrent()` turned
 * false, or for a card that has changed since, sets nothing. A missing record, a rejected read or a null download URL is an `(unavailable)` pill.
 */
export function fillFiles(el, scope, isCurrent) {
  const st = STATE.get(el);
  if (st === undefined) throw typeError('fillFiles', 'el must be a card built by buildCard');
  if (!isObj(scope) || typeof scope.file !== 'function') throw typeError('fillFiles', 'scope must have a file function');
  if (typeof isCurrent !== 'function') throw typeError('fillFiles', 'isCurrent must be a function');
  const model = st.model;
  const { doc } = st;
  const live = () => isCurrent() && st.model === model;

  if (model.iconId !== null) {
    const id = model.iconId;
    Promise.resolve(scope.file(id)).then(async (handle) => {
      if (!live()) return;
      if (handle === null) return assignSrc(st.parts.thumb, PLACEHOLDER, null);
      const url = await handle.display({ rasterize: true });
      if (!live()) return undefined;
      return assignSrc(st.parts.thumb, typeof url === 'string' ? url : PLACEHOLDER, handle);
    }).catch(() => {
      if (live()) assignSrc(st.parts.thumb, PLACEHOLDER, null);
    });
  }

  model.attachments.forEach((att, i) => {
    if (att.inline) return;
    const pill = st.pills[i];
    const settle = (info) => {
      if (!live() || st.pills[i] !== pill) return;
      if (PILLS.get(pill) === signature(info)) return;
      const next = buildPill(doc, att, info);
      pill.replaceWith(next);
      st.pills[i] = next;
    };
    if (att.fileId === null) return;
    Promise.resolve(scope.file(att.fileId)).then(async (handle) => {
      if (handle === null) return settle({ kind: 'unavailable' });
      const url = handle.downloadURL();
      if (typeof url !== 'string') return settle({ kind: 'unavailable' });
      const img = await handle.display();
      return settle({ kind: 'link', url, img: typeof img === 'string' ? img : null, handle });
    }).catch(() => settle({ kind: 'unavailable' }));
  });
}

// ---------- the task dialog's pictures and pills ----------

/**
 * Give `img` the picture of a file handle: `handle.display({ rasterize })`'s URL when it is a string, else the placeholder (a null `handle` is the
 * placeholder at once). A broken picture's `error` handler marks the handle and shows the placeholder, as a card's does. `isCurrent()` (default: always)
 * false after the picture resolved sets nothing. Resolves when it is set; never rejects. The caller never sees a URL.
 */
export async function showFile(img, handle, { rasterize = false, isCurrent = () => true } = {}) {
  if (!isObj(img)) throw typeError('showFile', 'img must be an element');
  if (handle === null || handle === undefined) {
    assignSrc(img, PLACEHOLDER, null);
    return;
  }
  if (!isObj(handle) || typeof handle.display !== 'function') throw typeError('showFile', 'handle must be a file handle or null');
  let url = null;
  try {
    url = await handle.display({ rasterize });
  } catch {
    url = null;
  }
  if (!isCurrent()) return;
  assignSrc(img, typeof url === 'string' ? url : PLACEHOLDER, typeof url === 'string' ? handle : null);
}

/**
 * A pill for the task dialog, of the card's own kind (`buildPill`): `att` is a card model's attachment `{ name, fileId, inline }`; `from` is a file handle,
 * or one of `'pending'` and `'inline'` (the name only) and `'unavailable'` (the name and the word). For a handle the pill starts as `pending` and settles,
 * as `fillFiles` does, to a download link (`downloadURL()` and the small `display()` picture) or to `(unavailable)`; it replaces itself in its parent when
 * it settles, unless it has been removed. Returns the element the call made.
 */
export function filePill(doc, att, from) {
  if (!isObj(doc) || typeof doc.createElement !== 'function') throw typeError('filePill', 'doc must be a document');
  if (!isObj(att) || typeof att.name !== 'string') throw typeError('filePill', 'att must be a card model attachment');
  if (from === 'pending' || from === 'inline' || from === 'unavailable') return buildPill(doc, att, { kind: from });
  if (!isObj(from) || typeof from.downloadURL !== 'function' || typeof from.display !== 'function') {
    throw typeError('filePill', 'from must be a file handle, pending, inline or unavailable');
  }
  const pill = buildPill(doc, att, { kind: 'pending' });
  const settle = (info) => {
    const parent = pill.parentNode ?? null;
    if (parent === null) return;
    pill.replaceWith(buildPill(doc, att, info));
  };
  (async () => {
    const url = from.downloadURL();
    if (typeof url !== 'string') return settle({ kind: 'unavailable' });
    const img = await from.display();
    return settle({ kind: 'link', url, img: typeof img === 'string' ? img : null, handle: from });
  })().catch(() => settle({ kind: 'unavailable' }));
  return pill;
}
