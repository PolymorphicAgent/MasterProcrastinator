// Main Globals
const VERSION = {
    major: 1,
    minor: 1,
    ver: 1.1
};

// The object URLs of the list's icons and attachment pills: a Map from a stored file's id to a Map from the type of the typed copy to
// its URL (v1.1.4, item 24: Maps, so an id like __proto__ stays data). A URL is made once per file and type and kept across draws;
// render() revokes at its end the URLs of the files that no drawn card reads (revokeUnusedListURLs). Apart from them, the item
// dialog's previews (revoked when the preview is rebuilt and when the dialog closes), so a list render never blanks an open dialog.
const _listURLs = new Map();
const _dialogObjectURLs = new Set();

const uid = () => 't_' + Math.random().toString(36).slice(2,10);

const els = {
  themeToggle: document.getElementById('themeToggle'),
  newItemBtn: document.getElementById('newItemBtn'),
  importBtn: document.getElementById('importBtn'),
  exportBtn: document.getElementById('exportBtn'),
  importFile: document.getElementById('importFile'),
  clearCompletedBtn: document.getElementById('clearCompletedBtn'),
  searchInput: document.getElementById('searchInput'),
  sortSelect: document.getElementById('sortSelect'),
  todoList: document.getElementById('todoList'),
  completedList: document.getElementById('completedList'),
  itemDialog: document.getElementById('itemDialog'),
  itemForm: document.getElementById('itemForm'),
  dialogTitle: document.getElementById('dialogTitle'),
  closeDialogBtn: document.getElementById('closeDialogBtn'),
  titleInput: document.getElementById('titleInput'),
  dueInput: document.getElementById('dueInput'),
  descInput: document.getElementById('descInput'),
  colorInput: document.getElementById('colorInput'),
  iconInput: document.getElementById('iconInput'),
  filesInput: document.getElementById('filesInput'),
  attachPreview: document.getElementById('attachmentPreview'),
  saveItemBtn: document.getElementById('saveItemBtn'),
  cancelItemBtn: document.getElementById('cancelItemBtn'),
  template: document.getElementById('itemTemplate'),
};

let state = {
  tasks: [],
  sort: 'manual',
  theme: 'dark',
  themeSystem: {
    customThemes: [],
    activeThemeId: 'midnight',
    previewMode: false,             // true when user is editing and previewing live
    preEditThemeSnapshot: null      // to restore if user cancels
  },
  particles: true,
  // the particle settings start at the defaults and read no storage (this file runs before js/store.js): loadLocal sets them from
  // particleSettingsOf, before the first scene is made (v1.1.4, B14)
  particlesCount: 5000,
  particlesMax: 10000,
  // v1.1.2 (js/store.js): `loaded` is true once the task list has been read and the load has finished (until then no
  // mutation is committed); `unreadable` is true while hw.tasks can't be read (nothing is written then, and mutations
  // are refused).
  loaded: false,
  unreadable: false,
  // true once IndexedDB has failed to open (or timed out) for this page load: icons and attachments show as unavailable and
  // the file actions say why (v1.1.2, item 5). Nothing retries until a reload.
  filesUnavailable: false,
  // The causes (v1.1.3, item 6) that this load recorded for items that still hold inline data: 'full', 'unavailable' or 'unreadable'.
  // The alert of a refused action and the notice name them; an empty Set (an inline item that arrived after the load) says "file storage
  // isn't available".
  inlineCauses: new Set(),
};
// The copy of the task that the item dialog was opened on (null for New Task); see js/app.js (openEditor).
let editingTask = null;

// IndexedDB Globals
const DB_NAME = 'masterProcrastinator';
const DB_VERSION = 1;
let _dbPromise = null;

// Particle Globals
const canvas = document.getElementById('three-canvas');
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(75, window.innerWidth/window.innerHeight, 10, 1000);

// Can a WebGL context be made at all? Asked on a scratch canvas, with the same three context names in the same order as
// three.js r149 (webgl2, webgl, experimental-webgl) and default attributes (never failIfMajorPerformanceCaveat), so
// that three.js is only asked for a renderer when it can get one, and never logs its own "Error creating WebGL
// context". The scratch canvas and its context are simply dropped: calling loseContext() on the probe would release it
// at once, but Firefox logs "WebGL context was lost." for it on every load.
function webglAvailable() {
  try {
    const probe = document.createElement('canvas');
    for (const type of ['webgl2', 'webgl', 'experimental-webgl']) {
      if (probe.getContext(type)) return true;
    }
  } catch (err) {
    // getContext threw: treat it as no WebGL
  }
  return false;
}

// renderer stays null without WebGL: the particle background is then simply absent, while the particle settings
// (state.particles, state.particlesCount and their stored values) work as ever. state.particles is the user's setting
// and is not touched here: loadLocal reads it from storage and the settings toggles write it, so a load without WebGL
// stores the same values as a load with WebGL.
let renderer = null;
if (webglAvailable()) {
  try {
    renderer = new THREE.WebGLRenderer({ canvas, alpha: true });
  } catch (err) {
    // The probe succeeded but the renderer failed anyway (e.g. the context was lost in between).
    // Keep the rest of the application usable without the optional particle background.
    console.warn('WebGL unavailable; background particles disabled.', err);
  }
}

let originalPositions = [];
let ripples = [];

let targetColor = new THREE.Color();

let animationId = null;
let geometry;
let particles;
let material;