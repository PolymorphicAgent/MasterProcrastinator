// src/ui/card.js (v1.3.6, item 9; roadmap sections 3, 4.4 and 7, F3's F1 card): one task card as DOM, text only.
//
//   buildCard(doc, model, handlers)   -> li.card
//   updateCard(el, model)             patches only the parts whose model fields changed, so the focused control, the open menu's anchor and the
//                                     images of a kept card survive a redraw
//   fillFiles(el, scope, isCurrent)   asks `scope` (one draw's blob-cache scope) for every file the card shows, synchronously, and fills the icon and the
//                                     attachment pills as the reads resolve; `isCurrent()` is false once a later draw has begun (that read sets nothing)
//   modelOf(el), controlOf(el, name)  the card's current model and its `chk`, `edit` or `more` control (the focus rule's)
//   showFile(img, handle, { rasterize })  give `img` the picture of a file handle (or the placeholder); the one way the task dialog shows a file
//   filePill(doc, att, from)          a pill of the card's kind for the task dialog: `from` is a file handle, or 'pending', 'inline' or 'unavailable'
//
// `model` is src/ui/list-model.js's `cardModel` result (no field holds a data URL). `handlers` are `{ onToggle(key, checked, input), onBlocked(reason),
// onMenu(anchor, key, { focus }), onEdit(key) }`. The card is `li.card` (`done` when completed) with `--c` and `--on-c` from `applyUserColor`, holding in order a
// `span.strip`, in the Active section only a `span.drag-handle`, the checkbox, `img.thumb`, `div.content` (`div.row` with `h3.title` and `span.due`,
// `div.desc`, `div.attachments`, `div.foot` with `div.acts` (the Edit button, then ⋯) and `span.metaline`) and a hidden reason node. No selector or reference names a task's id:
// the reason node's `id` is `card-reason-<n>` from a module counter.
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
/** li -> { model, handlers, doc, parts, pills, reasonId } */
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

/** The control of a card: `chk` (the checkbox), `edit` (the Edit button) or `more` (the ⋯ button), or null. */
export function controlOf(el, name) {
  const st = STATE.get(el);
  if (st === undefined) return null;
  return name === 'more' ? st.parts.more : name === 'chk' ? st.parts.chk : name === 'edit' ? st.parts.edit : null;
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

function setBlocked(parts, model) {
  const { chk, reason } = parts;
  if (model.reason === null) {
    chk.removeAttribute('aria-disabled');
    chk.removeAttribute('aria-describedby');
    chk.removeAttribute('title');
    reason.textContent = '';
  } else {
    chk.setAttribute('aria-disabled', 'true');
    chk.setAttribute('aria-describedby', parts.reasonId);
    chk.title = model.reason;
    reason.textContent = model.reason;
  }
  if (parts.handle !== null) parts.handle.title = model.reason ?? WORDS.dragHandle;
}

function setMarker(doc, parts, model) {
  if (model.marker === null) {
    if (parts.mark !== null) {
      parts.mark.remove();
      parts.mark = null;
    }
    return;
  }
  if (parts.mark === null) {
    parts.mark = doc.createElement('span');
    parts.mark.className = 'inline-mark';
    parts.metaline.append(parts.mark);
  }
  if (parts.mark.textContent !== model.marker) parts.mark.textContent = model.marker;
}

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
    parts.row.after(parts.desc);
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
    (parts.desc ?? parts.row).after(parts.attachments);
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

// ---------- build and update ----------

/** Build the card of `model`; see the header. Nothing is read from a file yet: `fillFiles` does that. */
export function buildCard(doc, model, handlers) {
  if (!isObj(doc) || typeof doc.createElement !== 'function') throw typeError('buildCard', 'doc must be a document');
  checkModel('buildCard', model);
  if (!isObj(handlers) || ['onToggle', 'onBlocked', 'onMenu', 'onEdit'].some((n) => typeof handlers[n] !== 'function')) {
    throw typeError('buildCard', 'handlers must have onToggle, onBlocked, onMenu and onEdit');
  }
  const li = doc.createElement('li');
  li.className = model.completed ? 'card done' : 'card';
  li.setAttribute('data-key', model.key); // written, never queried
  applyUserColor(li, colorOf(model));

  const reasonId = `card-reason-${++counter}`;
  const strip = doc.createElement('span');
  strip.className = 'strip';
  strip.setAttribute('aria-hidden', 'true');
  const handle = model.completed ? null : buildHandle(doc, model);

  const chk = doc.createElement('input');
  chk.type = 'checkbox';
  chk.className = 'chk';
  chk.checked = model.completed;
  chk.setAttribute('aria-label', WORDS.markComplete(model.title));

  const thumb = doc.createElement('img');
  thumb.className = 'thumb';
  thumb.alt = '';
  assignSrc(thumb, PLACEHOLDER, null);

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
  acts.append(edit, more);
  const metaline = doc.createElement('span');
  metaline.className = 'metaline';
  foot.append(acts, metaline);
  content.append(row, foot);

  const reason = doc.createElement('span');
  reason.className = 'card-reason';
  reason.id = reasonId;
  reason.hidden = true;

  const parts = { strip, handle, chk, thumb, content, row, title, due, desc: null, attachments: null, foot, acts, edit, more, metaline, mark: null, reason, reasonId };
  const st = { model, handlers, doc, parts, pills: [] };
  STATE.set(li, st);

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
  edit.addEventListener('click', () => handlers.onEdit(st.model.key));
  more.addEventListener('click', () => handlers.onMenu(more, st.model.key, { focus: 'first' }));
  more.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    handlers.onMenu(more, st.model.key, { focus: e.key === 'ArrowDown' ? 'first' : 'last' });
  });

  setBlocked(parts, model);
  setDescription(doc, parts, model);
  setAttachments(doc, parts, st, model);
  setMarker(doc, parts, model);
  li.append(strip);
  if (handle !== null) li.append(handle);
  li.append(chk, thumb, content, reason);
  return li;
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
  const { doc, parts } = st;
  if (old.completed !== model.completed) {
    el.classList.toggle('done', model.completed);
    parts.chk.checked = model.completed;
    if (model.completed) {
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
  if (old.color !== model.color) applyUserColor(el, colorOf(model));
  if (old.title !== model.title) {
    parts.title.textContent = model.title;
    parts.chk.setAttribute('aria-label', WORDS.markComplete(model.title));
    parts.edit.setAttribute('aria-label', WORDS.editLabel(model.title));
    parts.more.setAttribute('aria-label', WORDS.moreActions(model.title));
  }
  if (old.due.text !== model.due.text) parts.due.textContent = model.due.text;
  if (old.due.state !== model.due.state) parts.due.className = dueClass(model.due.state);
  if (old.description !== model.description) setDescription(doc, parts, model);
  if (!sameAttachmentList(old.attachments, model.attachments)) setAttachments(doc, parts, st, model);
  if (old.iconId !== model.iconId || old.inlineIcon !== model.inlineIcon) assignSrc(parts.thumb, PLACEHOLDER, null); // fillFiles gives the new file's picture
  if (old.marker !== model.marker) setMarker(doc, parts, model);
  if (old.reason !== model.reason) setBlocked(parts, model);
  st.model = model;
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
