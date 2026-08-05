import { EditorState, Compartment, EditorSelection } from '@codemirror/state';
import {
  EditorView, keymap, lineNumbers, highlightActiveLine,
  highlightActiveLineGutter, drawSelection, dropCursor, rectangularSelection,
  crosshairCursor, highlightSpecialChars,
} from '@codemirror/view';
import {
  defaultKeymap, history, historyKeymap, indentWithTab,
} from '@codemirror/commands';
import {
  syntaxHighlighting, HighlightStyle, indentOnInput, bracketMatching, syntaxTree,
} from '@codemirror/language';
import { markdown, markdownLanguage } from '@codemirror/lang-markdown';
import { languages } from '@codemirror/language-data';
import { tags as t } from '@lezer/highlight';
import {
  search, searchKeymap, openSearchPanel, highlightSelectionMatches,
} from '@codemirror/search';
import MarkdownIt from 'markdown-it';
import markdownItMark from 'markdown-it-mark';

// ---------------------------------------------------------------------------
// Markdown -> HTML preview renderer
// ---------------------------------------------------------------------------
const md = new MarkdownIt({
  html: false,
  linkify: true,
  typographer: true,
  breaks: false,
});
// ==text== renders as a Bear-style <mark> highlight.
md.use(markdownItMark);

// GFM task lists: render `- [ ]` / `- [x]` items as real checkboxes. Each one
// carries its source line so clicking it in the preview can check it off in
// the note itself.
// Block elements carry their source line: the outline uses headings to jump
// the preview, and split-view scroll sync interpolates between all of them.
const LINE_STAMPED = new Set([
  'heading_open', 'paragraph_open', 'list_item_open', 'blockquote_open', 'table_open',
]);
md.core.ruler.push('block_lines', (state) => {
  for (const tok of state.tokens) {
    if (LINE_STAMPED.has(tok.type) && tok.map && !tok.hidden) {
      tok.attrSet('data-line', String(tok.map[0]));
    }
  }
});

md.core.ruler.push('task_lists', (state) => {
  const toks = state.tokens;
  for (let i = 2; i < toks.length; i++) {
    if (toks[i].type !== 'inline'
      || toks[i - 1].type !== 'paragraph_open'
      || toks[i - 2].type !== 'list_item_open') continue;
    const first = toks[i].children[0];
    if (!first || first.type !== 'text') continue;
    const m = /^\[([ xX])\](?: |$)/.exec(first.content);
    if (!m) continue;
    // `[ ]` glued to markup (e.g. `[ ]**hi**`) is literal text, per GitHub.
    if (!m[0].endsWith(' ') && toks[i].children.length > 1) continue;
    first.content = first.content.slice(m[0].length);
    const box = new state.Token('html_inline', '', 0);
    const line = toks[i - 2].map ? toks[i - 2].map[0] : -1;
    box.content = `<input type="checkbox" class="task-check" data-line="${line}"${m[1] === ' ' ? '' : ' checked'}> `;
    toks[i].children.unshift(box);
    toks[i - 2].attrJoin('class', 'task-item');
  }
});

// ---------------------------------------------------------------------------
// Syntax highlighting theme (adapts to light / dark — live, via a Compartment)
// ---------------------------------------------------------------------------
const darkQuery = window.matchMedia('(prefers-color-scheme: dark)');

// Themes CSS can't be asked for with a media query. The main process pushes the
// name here; everything else about the look lives in styles.css under
// :root[data-theme="…"], and the editor's own palette is built below.
const CSS_THEMES = new Set(['paper', 'slate']);
// The two that are ruled surfaces you write on by hand. They share every
// structural decision below and differ only in what they're made of.
const NOTEBOOK_THEMES = new Set(['paper', 'slate']);
let cssTheme = '';

function makeThemeExtensions() {
  // A notebook theme never consults the system's dark preference: it decides
  // for itself, because a dark sheet of paper is not a thing and neither is a
  // white slate.
  const notebook = NOTEBOOK_THEMES.has(cssTheme);
  const slate = cssTheme === 'slate';
  const dark = slate || (!notebook && darkQuery.matches);

  const palette = cssTheme === 'paper'
    ? { heading: '#26456f', emph: '#2c2a26', strong: '#8a5a00', link: '#155f3a',
        code: '#a2452a', quote: '#8c8577', meta: '#9a9384', list: '#7a4f9c' }
    : slate
      // Coloured chalks. Nothing saturated — chalk is pigment in a lot of
      // white, and a pure hue on a slate reads as a screen again.
      ? { heading: '#8fc7e8', emph: '#e9e7dc', strong: '#f2d98a', link: '#a8d9a0',
          code: '#f0a9a0', quote: '#949c97', meta: '#8a918d', list: '#d3b0e0' }
      : dark
        ? { heading: '#4aa3ff', emph: '#e6e6e6', strong: '#ffd479', link: '#7ee787',
            code: '#ff9d70', quote: '#8a8a8e', meta: '#8a8a8e', list: '#c792ea' }
        : { heading: '#0a5bd3', emph: '#1d1d1f', strong: '#8a5a00', link: '#0f7a2e',
            code: '#b1370a', quote: '#86868b', meta: '#86868b', list: '#7b3fb5' };

  // On a ruled surface every line has to be exactly one rule tall, so the
  // headings keep their weight and colour but give up their extra size. It's
  // the one thing these themes take away, and it buys text that sits on the
  // lines instead of drifting past them.
  const headingSizes = notebook
    ? []
    : [
        { tag: t.heading1, color: palette.heading, fontWeight: '700', fontSize: '1.3em' },
        { tag: t.heading2, color: palette.heading, fontWeight: '700', fontSize: '1.18em' },
        { tag: t.heading3, color: palette.heading, fontWeight: '700', fontSize: '1.08em' },
      ];

  const mdHighlight = HighlightStyle.define([
    { tag: t.heading, color: palette.heading, fontWeight: '700' },
    ...headingSizes,
    { tag: t.strong, color: palette.strong, fontWeight: '700' },
    { tag: t.emphasis, color: palette.emph, fontStyle: 'italic' },
    { tag: t.strikethrough, textDecoration: 'line-through' },
    { tag: [t.link, t.url], color: palette.link, textDecoration: 'underline' },
    { tag: [t.monospace], color: palette.code },
    { tag: t.quote, color: palette.quote, fontStyle: 'italic' },
    { tag: [t.list, t.processingInstruction], color: palette.list },
    { tag: [t.meta, t.comment], color: palette.meta },
    { tag: t.contentSeparator, color: palette.meta },
  ]);

  // The sheet itself: a rule every 24px and a margin down the left, painted on
  // the content so they scroll with the text rather than sitting behind it.
  // Every line box is exactly one rule tall, which is what makes the text sit
  // on the lines instead of drifting past them.
  const RULE = 24;
  const ruled = {
    padding: `0 0 0 ${RULE * 2 - 4}px`,
    lineHeight: `${RULE}px`,
    backgroundImage: [
      'var(--paper-grain)',
      'linear-gradient(var(--margin-line), var(--margin-line))',
      `linear-gradient(to bottom, transparent 0, transparent ${RULE - 1}px, var(--rule) ${RULE - 1}px, var(--rule) ${RULE}px)`,
    ].join(', '),
    backgroundSize: `120px 120px, 1px 100%, 100% ${RULE}px`,
    backgroundPosition: `0 0, ${RULE + 10}px 0, 0 0`,
    backgroundRepeat: 'repeat, no-repeat, repeat',
  };

  const editorTheme = EditorView.theme({
    '&': {
      color: 'var(--fg)',
      backgroundColor: 'var(--bg)',
      height: '100%',
      fontSize: '15px',
    },
    '.cm-content': {
      caretColor: 'var(--accent)',
      padding: '8px 0',
      lineHeight: '1.6',
      ...(notebook ? ruled : {}),
    },
    '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--accent)', borderLeftWidth: '2px' },
    '&.cm-focused .cm-selectionBackground, ::selection': {
      backgroundColor: notebook ? (slate ? '#4d5a5680' : '#e2d9b380') : dark ? '#33415580' : '#b3d4fc80',
    },
    '.cm-selectionBackground': { backgroundColor: notebook ? (slate ? '#414c49' : '#e6ddba') : dark ? '#2a3140' : '#d7e6ff' },
    // On paper the line numbers move into the margin — no rule of their own,
    // because the red one a few pixels to their right is already the divider a
    // notebook uses.
    '.cm-gutters': {
      backgroundColor: 'var(--bg)',
      color: 'var(--muted)',
      border: 'none',
      borderRight: notebook ? 'none' : '1px solid var(--border)',
      // The numbers stay typeset even here: handwritten digits turn 10, 11 and
      // 12 into the same shape, and a line number you have to squint at is
      // worse than one that doesn't match the rest of the sheet.
      fontFamily: 'var(--font-mono)',
    },
    // Paper has rules to show you where you are; a highlight band on top of
    // them would be one guide too many.
    '.cm-activeLine': { backgroundColor: notebook ? 'transparent' : dark ? '#ffffff08' : '#00000005' },
    '.cm-activeLineGutter': { backgroundColor: 'transparent', color: 'var(--fg)' },
    '.cm-scroller': { padding: notebook ? '0 12px' : '0 16px' },
    '.cm-selectionMatch': { backgroundColor: dark ? '#3a4a2f' : '#e4f0c7' },
    '.cm-searchMatch': { backgroundColor: dark ? '#5a4a1f' : '#fff2a8', outline: '1px solid #d0b64a' },
    '.cm-searchMatch-selected': { backgroundColor: dark ? '#7a5a1f' : '#ffd54a' },
  }, { dark });

  return [syntaxHighlighting(mdHighlight), editorTheme];
}

const themeComp = new Compartment();

// Follows both macOS appearance changes and the View > Appearance menu
// (main sets nativeTheme.themeSource, which drives prefers-color-scheme).
darkQuery.addEventListener('change', () => {
  view.dispatch({ effects: themeComp.reconfigure(makeThemeExtensions()) });
});

// The rest of the app is repainted by the attribute alone — every colour in
// styles.css is a variable, so a theme is a block that redefines them. Only the
// editor needs telling, because CodeMirror carries its own stylesheet.
function applyTheme(name) {
  cssTheme = CSS_THEMES.has(name) ? name : '';
  if (cssTheme) document.documentElement.dataset.theme = cssTheme;
  else delete document.documentElement.dataset.theme;
  if (view) view.dispatch({ effects: themeComp.reconfigure(makeThemeExtensions()) });
}

// ---------------------------------------------------------------------------
// Tabs
//
// Two kinds of tab:
//   - scratch: a perpetual notebook tab. Auto-persisted to disk on every
//     change, never "dirty", never nags. Saving one converts it to a file tab.
//   - file: a real document on the filesystem. Classic dirty tracking.
// Each tab owns its own CodeMirror EditorState; one EditorView swaps between
// them. The tab layout is persisted via session:save.
// ---------------------------------------------------------------------------

/** @type {Array<{kind:'scratch'|'file', id?:string, path?:string, name:string, state:EditorState, savedText:string, dirty:boolean}>} */
let tabs = [];
let active = -1;

function genId() {
  return 'nb-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
}

const lineNumbersComp = new Compartment();
const lineWrapComp = new Compartment();

let showLineNumbers = true;
let lineWrap = true;

// ---------------------------------------------------------------------------
// Editor setup
// ---------------------------------------------------------------------------
const editorParent = document.getElementById('editor');

const updateListener = EditorView.updateListener.of((v) => {
  if (v.selectionSet && !v.docChanged) updateOutlineActive();
  if (v.docChanged) {
    schedulePreview();
    scheduleOutline();
    const tab = tabs[active];
    if (tab) {
      if (tab.kind === 'scratch') {
        scheduleNotebookSave(tab);
      } else {
        const dirty = v.state.doc.toString() !== tab.savedText;
        if (dirty !== tab.dirty) {
          tab.dirty = dirty;
          renderTabs();
          notifyState();
        }
      }
    }
  }
  if (v.docChanged || v.selectionSet) {
    updateStatus();
  }
});

// ---------------------------------------------------------------------------
// ⌘-click a link in the editor to open it in the default browser
// ---------------------------------------------------------------------------
const BARE_URL_RE = /https?:\/\/[^\s<>()"']+[^\s<>()"'.,;:!?]/g;

function normalizeUrl(url) {
  if (/^https?:\/\//.test(url) || /^mailto:/.test(url)) return url;
  if (/^www\./.test(url)) return `https://${url}`;
  return null; // relative paths / placeholders like (url) — nothing to open
}

// Resolve the link under `pos`: Markdown links/images/autolinks via the
// syntax tree (clicking anywhere on them counts), bare URLs via regex.
function findLinkAt(ed, pos) {
  const node = syntaxTree(ed.state).resolveInner(pos, 0);
  for (let n = node; n; n = n.parent) {
    if (n.name === 'URL') return normalizeUrl(ed.state.doc.sliceString(n.from, n.to));
    if (n.name === 'Link' || n.name === 'Image' || n.name === 'Autolink') {
      const urlNode = n.getChild('URL');
      return urlNode ? normalizeUrl(ed.state.doc.sliceString(urlNode.from, urlNode.to)) : null;
    }
  }
  const line = ed.state.doc.lineAt(pos);
  BARE_URL_RE.lastIndex = 0;
  let m;
  while ((m = BARE_URL_RE.exec(line.text))) {
    const from = line.from + m.index;
    if (pos >= from && pos <= from + m[0].length) return normalizeUrl(m[0]);
  }
  return null;
}

const cmdClickLinks = EditorView.domEventHandlers({
  mousedown(event, ed) {
    if (!event.metaKey || event.button !== 0) return false;
    const pos = ed.posAtCoords({ x: event.clientX, y: event.clientY });
    if (pos == null) return false;
    const url = findLinkAt(ed, pos);
    if (!url) return false;
    event.preventDefault();
    window.open(url, '_blank');
    return true; // swallow it — no extra cursor at the click point
  },
  // Pointer cursor while ⌘ is held over a link.
  mousemove(event, ed) {
    let over = false;
    if (event.metaKey) {
      const pos = ed.posAtCoords({ x: event.clientX, y: event.clientY });
      over = pos != null && !!findLinkAt(ed, pos);
    }
    ed.dom.classList.toggle('cm-cmd-link', over);
    return false;
  },
});

// ---------------------------------------------------------------------------
// Drop or paste an image → copy it into the note's sidecar assets folder and
// insert a Markdown reference. No hosting, no hunting for the file.
// ---------------------------------------------------------------------------
const imageDropPaste = EditorView.domEventHandlers({
  dragover(event) {
    if (event.dataTransfer && Array.from(event.dataTransfer.types).includes('Files')) {
      event.preventDefault(); // signal we accept the drop
    }
    return false;
  },
  drop(event, ed) {
    const files = imageFilesFrom(event.dataTransfer);
    if (!files.length) return false;
    event.preventDefault();
    const pos = ed.posAtCoords({ x: event.clientX, y: event.clientY });
    insertDroppedImages(files, pos);
    return true;
  },
  paste(event) {
    const files = imageFilesFrom(event.clipboardData);
    if (!files.length) return false;
    event.preventDefault();
    insertDroppedImages(files, view.state.selection.main.from);
    return true;
  },
});

function imageFilesFrom(dataTransfer) {
  if (!dataTransfer || !dataTransfer.files) return [];
  return Array.from(dataTransfer.files).filter((f) => f.type.startsWith('image/'));
}

function extForImage(file) {
  const m = /\.([a-z0-9]+)$/i.exec(file.name || '');
  if (m) return m[1].toLowerCase();
  return ((file.type || '').split('/')[1] || 'png').replace('+xml', '');
}

function altForImage(file) {
  const base = (file.name || '').replace(/\.[a-z0-9]+$/i, '').trim();
  return base || 'image';
}

// Read each image, hand its bytes to main to store, then insert the returned
// relative path. Images are inserted in order at the drop/caret position.
async function insertDroppedImages(files, at) {
  const tab = tabs[active];
  if (!tab || !window.api || !window.api.imageSave) return;
  let pos = typeof at === 'number' ? at : view.state.selection.main.from;
  for (const file of files) {
    let res;
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      res = await window.api.imageSave({ tab: tabRef(tab), bytes, ext: extForImage(file) });
    } catch (err) {
      res = { error: String(err) };
    }
    if (!res || res.error || !res.relPath) {
      console.error('image insert failed:', res && res.error);
      continue;
    }
    pos = insertImageAt(res.relPath, altForImage(file), pos);
    // Cache the note's base dir so the preview can resolve the new image.
    if (!tab.baseDir && res.absPath) tab.baseDir = res.absPath.replace(/[/\\][^/\\]*\.assets[/\\][^/\\]*$/, '');
  }
  renderPreview();
  view.focus();
}

// Insert `![alt](relPath)` at `pos`; returns the position just after it so
// callers can chain multiple inserts.
function insertImageAt(relPath, alt, pos) {
  const insert = `![${alt}](${relPath})`;
  view.dispatch({
    changes: { from: pos, to: pos, insert },
    selection: { anchor: pos + insert.length },
    scrollIntoView: true,
  });
  return pos + insert.length;
}

function baseExtensions() {
  return [
    lineNumbersComp.of(showLineNumbers ? lineNumbers() : []),
    highlightActiveLineGutter(),
    highlightSpecialChars(),
    history(),
    drawSelection(),
    dropCursor(),
    EditorState.allowMultipleSelections.of(true),
    indentOnInput(),
    bracketMatching(),
    highlightActiveLine(),
    highlightSelectionMatches(),
    rectangularSelection(),
    crosshairCursor(),
    search({ top: true }),
    cmdClickLinks,
    imageDropPaste,
    markdown({ base: markdownLanguage, codeLanguages: languages, addKeymap: true }),
    themeComp.of(makeThemeExtensions()),
    lineWrapComp.of(lineWrap ? EditorView.lineWrapping : []),
    keymap.of([
      ...defaultKeymap,
      ...historyKeymap,
      ...searchKeymap,
      indentWithTab,
    ]),
    updateListener,
  ];
}

function freshState(content) {
  return EditorState.create({ doc: content, extensions: baseExtensions() });
}

const view = new EditorView({
  parent: editorParent,
  state: freshState(''),
});

// Store the live editor state back onto the active tab. Must run before
// `active` changes, so no keystrokes are lost.
function syncActive() {
  const tab = tabs[active];
  if (tab) tab.state = view.state;
}

function textOf(tab) {
  return tab === tabs[active] ? view.state.doc.toString() : tab.state.doc.toString();
}

// A minimal descriptor main needs to locate the tab's note (and thus its
// sidecar assets folder) on disk.
function tabRef(tab) {
  return { kind: tab.kind, id: tab.id, path: tab.path };
}

// Cache the active tab's note directory so the preview can resolve relative
// image paths, then re-render. Base dir changes when a tab gains a file
// identity (Save As), so this is re-run at those points.
async function refreshActiveBaseDir() {
  const tab = tabs[active];
  if (!tab || !window.api || !window.api.imageBaseDir) return;
  const dir = await window.api.imageBaseDir(tabRef(tab));
  if (tabs[active] === tab) {
    tab.baseDir = dir || null;
    renderPreview();
  }
}

// Compartments live per-EditorState, so re-apply the global toggles whenever
// the view adopts another tab's state.
function applyEditorPrefs() {
  view.dispatch({
    effects: [
      lineNumbersComp.reconfigure(showLineNumbers ? lineNumbers() : []),
      lineWrapComp.reconfigure(lineWrap ? EditorView.lineWrapping : []),
      themeComp.reconfigure(makeThemeExtensions()),
    ],
  });
}

// Make tab `active` the one on screen and refresh all chrome around it.
function activateTab() {
  const tab = tabs[active];
  view.setState(tab.state);
  applyEditorPrefs();
  renderTabs();
  updateStatus();
  notifyState();
  renderPreview();
  if (showOutline) renderOutline();
  refreshActiveBaseDir();
  saveSession();
  view.focus();
}

// ---------------------------------------------------------------------------
// Tab bar
// ---------------------------------------------------------------------------
const tabbarEl = document.getElementById('tabbar');

// The tab being renamed, if any. Renaming is a state of the tab bar rather than
// a widget that floats over it, so a re-render for any other reason (a save, a
// dirty dot) redraws the box you are typing in instead of dropping it.
let renaming = -1;

function beginRename(i) {
  if (!tabs[i]) return;
  renaming = i;
  renderTabs();
}

// A notebook tab's name is its own; a file tab's name is the file's, so the
// rename has to reach the disk. Either way the tab bar goes back to normal.
async function commitRename(i, value) {
  const tab = tabs[i];
  renaming = -1;
  const next = String(value || '').trim();
  if (!tab || !next || next === tab.name) return renderTabs();

  if (tab.kind === 'scratch') {
    tab.name = next;
  } else {
    const res = await window.api.rename({ path: tab.path, name: next });
    if (!res || !res.ok) {
      renderTabs();
      await window.api.confirm({
        message: `Couldn’t rename “${tab.name}”.`,
        detail: (res && res.error) || 'The file could not be renamed.',
        buttons: ['OK'],
      });
      return;
    }
    tab.path = res.path;
    tab.name = res.name;
  }
  renderTabs();
  saveSession();
  notifyState();
}

function renderTabs() {
  tabbarEl.textContent = '';
  tabs.forEach((tab, i) => {
    const el = document.createElement('div');
    el.className = 'tab' + (i === active ? ' active' : '') + (tab.dirty ? ' dirty' : '');
    el.title = tab.kind === 'file' ? tab.path : 'Notebook tab — auto-saved, no file';

    const dot = document.createElement('span');
    dot.className = 'tab-dirty';
    const name = document.createElement('span');
    name.className = 'tab-name';
    name.textContent = tab.name;
    // ⌘1–⌘8 hit tabs 1–8; ⌘9 always hits the last tab.
    const keyNum = i < 8 ? i + 1 : (i === tabs.length - 1 ? 9 : null);
    const key = document.createElement('span');
    key.className = 'tab-key';
    if (keyNum) key.textContent = `⌘${keyNum}`;
    const close = document.createElement('span');
    close.className = 'tab-close';
    close.textContent = '×';
    close.title = 'Close Tab (⌘W)';

    el.append(dot, i === renaming ? renameBox(tab, i) : name, key, close);
    el.addEventListener('mousedown', (e) => {
      if (e.button !== 0 || e.target === close || i === renaming) return;
      switchTab(i);
    });
    el.addEventListener('dblclick', (e) => {
      if (e.target === close || i === renaming) return;
      beginRename(i);
    });
    // Ours, so the editor's copy/paste menu doesn't answer for the tab bar.
    el.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      if (i === renaming) return;
      switchTab(i);
      window.api.tabMenu({ index: i, kind: tab.kind, name: tab.name });
    });
    el.addEventListener('auxclick', (e) => {
      if (e.button === 1) closeTab(i);
    });
    close.addEventListener('click', () => closeTab(i));
    tabbarEl.appendChild(el);
  });

  const plus = document.createElement('button');
  plus.id = 'tab-new';
  plus.type = 'button';
  plus.textContent = '+';
  plus.title = 'New Tab (⌘T)';
  plus.addEventListener('click', () => newScratchTab());
  tabbarEl.appendChild(plus);
}

// The name, swapped for a box you can type in — in place, at the same size, so
// the tab doesn't jump when it turns editable.
function renameBox(tab, i) {
  const input = document.createElement('input');
  input.className = 'tab-rename';
  input.type = 'text';
  input.value = tab.name;
  input.spellcheck = false;

  let done = false;
  const finish = (commit) => {
    if (done) return;
    done = true;
    if (commit) commitRename(i, input.value);
    else { renaming = -1; renderTabs(); }
  };

  input.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Enter') finish(true);
    else if (e.key === 'Escape') finish(false);
  });
  input.addEventListener('blur', () => finish(true));
  input.addEventListener('mousedown', (e) => e.stopPropagation());
  input.addEventListener('dblclick', (e) => e.stopPropagation());

  requestAnimationFrame(() => {
    input.focus();
    // Finder's habit: the extension is preselected out of the way, because it
    // is the name you came to change and .md is rarely part of it.
    const dot = tab.kind === 'file' ? tab.name.lastIndexOf('.') : -1;
    input.setSelectionRange(0, dot > 0 ? dot : input.value.length);
  });
  return input;
}

function switchTab(i) {
  if (i === active || !tabs[i]) return;
  syncActive();
  active = i;
  activateTab();
}

function nextNotebookName() {
  const names = new Set(tabs.filter((t2) => t2.kind === 'scratch').map((t2) => t2.name));
  if (!names.has('Notebook')) return 'Notebook';
  let n = 2;
  while (names.has(`Notebook ${n}`)) n++;
  return `Notebook ${n}`;
}

function newScratchTab(content = '') {
  syncActive();
  const text = String(content ?? '');
  const tab = {
    kind: 'scratch',
    id: genId(),
    name: nextNotebookName(),
    state: freshState(text),
    savedText: text,
    dirty: false,
  };
  tabs.push(tab);
  window.api.notebookSave(tab.id, text);
  active = tabs.length - 1;
  activateTab();
}

function addFileTabs(files) {
  syncActive();
  let target = -1;
  for (const f of files || []) {
    const existing = tabs.findIndex((t2) => t2.kind === 'file' && t2.path === f.path);
    if (existing >= 0) {
      target = existing;
      continue;
    }
    tabs.push({
      kind: 'file',
      path: f.path,
      name: f.name,
      state: freshState(f.content),
      savedText: f.content,
      dirty: false,
    });
    target = tabs.length - 1;
  }
  if (target >= 0) {
    active = target;
    activateTab();
  }
}

async function closeTab(i) {
  const tab = tabs[i];
  if (!tab) return;

  if (tab.kind === 'scratch') {
    if (textOf(tab).trim().length) {
      const choice = await window.api.confirm({
        message: `Do you want to save “${tab.name}” before closing it?`,
        detail: 'It is an unsaved notebook tab — closing it discards its contents.',
        buttons: ['Save…', 'Discard', 'Cancel'],
        defaultId: 0,
        cancelId: 2,
      });
      if (choice === 2) return;
      if (choice === 0) {
        const ok = await saveTabAs(tab); // adopts a file identity + removes the notebook
        if (!ok) return;
      } else {
        window.api.notebookDelete(tab.id);
      }
    } else {
      window.api.notebookDelete(tab.id);
    }
  } else if (tab.dirty) {
    const choice = await window.api.confirm({
      message: `Do you want to save the changes you made to ${tab.name}?`,
      detail: "Your changes will be lost if you don't save them.",
      buttons: ['Save', "Don't Save", 'Cancel'],
      defaultId: 0,
      cancelId: 2,
    });
    if (choice === 2) return;
    if (choice === 0) {
      const ok = await saveTab(tab);
      if (!ok) return;
    }
  }
  removeTab(tab);
}

function removeTab(tab) {
  const i = tabs.indexOf(tab);
  if (i < 0) return;
  const closingActive = i === active;
  tabs.splice(i, 1);

  if (!closingActive) {
    if (i < active) active--;
    renderTabs();
    notifyState();
    saveSession();
    return;
  }
  // The window always keeps at least one notebook tab.
  if (!tabs.length) {
    const fresh = {
      kind: 'scratch',
      id: genId(),
      name: 'Notebook',
      state: freshState(''),
      savedText: '',
      dirty: false,
    };
    tabs.push(fresh);
    window.api.notebookSave(fresh.id, '');
  }
  active = Math.min(i, tabs.length - 1);
  activateTab();
}

// ---------------------------------------------------------------------------
// Preview (debounced)
// ---------------------------------------------------------------------------
const previewEl = document.getElementById('preview');
let previewTimer = null;

function schedulePreview() {
  if (previewTimer) clearTimeout(previewTimer);
  previewTimer = setTimeout(renderPreview, 120);
}

function renderPreview() {
  previewTimer = null;
  if (workspace.classList.contains('view-editor')) return; // preview hidden
  previewEl.innerHTML = md.render(view.state.doc.toString());
  resolveLocalImages();
}

// Markdown-it emits relative image paths (e.g. `note.assets/x.png`) verbatim,
// which the sandboxed preview can't load from disk. Rewrite each to an
// `asset://` URL resolved against the note's folder so main can serve it.
function resolveLocalImages(root = previewEl) {
  const base = tabs[active] && tabs[active].baseDir;
  for (const img of root.querySelectorAll('img')) {
    const src = img.getAttribute('src') || '';
    if (/^(https?:|data:|asset:|blob:)/i.test(src)) continue;
    let rel;
    try {
      rel = decodeURI(src);
    } catch {
      rel = src;
    }
    const abs = rel.startsWith('/')
      ? rel
      : (base ? `${base.replace(/\/$/, '')}/${rel}` : null);
    if (abs) img.src = `asset://local/${encodeURIComponent(abs)}`;
  }
}

// ---- Split-view scroll sync -------------------------------------------------
// Two-way: the top of the scrolled pane is mapped to a (fractional) source
// line, and the other pane scrolls to the interpolated position between its
// nearest line-stamped anchors. A short-lived lock stops echo loops.
let scrollSyncLock = null;

function lockScrollSync(which) {
  scrollSyncLock = which;
  clearTimeout(lockScrollSync.timer);
  lockScrollSync.timer = setTimeout(() => { scrollSyncLock = null; }, 140);
}

// [{line, top}] anchors from the rendered preview, in document order.
function previewAnchors() {
  const base = previewEl.getBoundingClientRect().top - previewEl.scrollTop;
  const list = [{ line: 1, top: 0 }];
  for (const el of previewEl.querySelectorAll('[data-line]')) {
    const line = Number(el.dataset.line) + 1;
    if (line > list[list.length - 1].line) {
      list.push({ line, top: el.getBoundingClientRect().top - base });
    }
  }
  list.push({ line: view.state.doc.lines + 1, top: previewEl.scrollHeight });
  return list;
}

function syncFromEditor() {
  if (!workspace.classList.contains('view-split')) return;
  if (scrollSyncLock === 'preview') return;
  lockScrollSync('editor');
  const scrollTop = view.scrollDOM.scrollTop;
  const block = view.lineBlockAtHeight(scrollTop);
  const lineF = view.state.doc.lineAt(block.from).number
    + (block.height > 0 ? Math.min(1, Math.max(0, (scrollTop - block.top) / block.height)) : 0);
  const a = previewAnchors();
  let i = 0;
  while (i < a.length - 2 && a[i + 1].line <= lineF) i++;
  const t = (lineF - a[i].line) / Math.max(1e-6, a[i + 1].line - a[i].line);
  previewEl.scrollTop = a[i].top + t * (a[i + 1].top - a[i].top);
}

function syncFromPreview() {
  if (!workspace.classList.contains('view-split')) return;
  if (scrollSyncLock === 'editor') return;
  lockScrollSync('preview');
  const a = previewAnchors();
  const y = previewEl.scrollTop;
  let i = 0;
  while (i < a.length - 2 && a[i + 1].top <= y) i++;
  const t = (y - a[i].top) / Math.max(1e-6, a[i + 1].top - a[i].top);
  const lineF = a[i].line + t * (a[i + 1].line - a[i].line);
  const line = view.state.doc.line(Math.min(view.state.doc.lines, Math.max(1, Math.floor(lineF))));
  const block = view.lineBlockAt(line.from);
  view.scrollDOM.scrollTop = block.top + (lineF - Math.floor(lineF)) * block.height;
}

view.scrollDOM.addEventListener('scroll', syncFromEditor, { passive: true });
previewEl.addEventListener('scroll', syncFromPreview, { passive: true });

// ---- Outline sidebar --------------------------------------------------------
// A left pane listing the note's ATX headings; click to jump. Rebuilt
// (debounced) as the doc changes; the item containing the cursor is marked.
const outlinePane = document.getElementById('outline-pane');
const outlineEl = document.getElementById('outline');
let showOutline = false;
let outlineTimer = null;

function outlineHeadings() {
  const doc = view.state.doc;
  const items = [];
  let inFence = false;
  for (let n = 1; n <= doc.lines; n++) {
    const text = doc.line(n).text;
    if (/^\s{0,3}(```|~~~)/.test(text)) { inFence = !inFence; continue; }
    if (inFence) continue;
    const m = /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(text);
    if (m) items.push({ level: m[1].length, text: m[2], line: n });
  }
  return items;
}

function scheduleOutline() {
  if (!showOutline) return;
  if (outlineTimer) clearTimeout(outlineTimer);
  outlineTimer = setTimeout(renderOutline, 150);
}

function renderOutline() {
  outlineTimer = null;
  if (!showOutline) return;
  outlineEl.textContent = '';
  const items = outlineHeadings();
  if (!items.length) {
    const empty = document.createElement('div');
    empty.className = 'outline-empty';
    empty.textContent = 'No headings yet';
    outlineEl.append(empty);
    return;
  }
  for (const it of items) {
    const el = document.createElement('div');
    el.className = 'outline-item';
    el.dataset.level = it.level;
    el.dataset.line = it.line;
    el.textContent = it.text;
    el.title = it.text;
    el.addEventListener('click', () => {
      const line = view.state.doc.line(Math.min(it.line, view.state.doc.lines));
      view.dispatch({
        selection: { anchor: line.from },
        effects: EditorView.scrollIntoView(line.from, { y: 'start', yMargin: 8 }),
      });
      // The editor is hidden in preview-only mode (and the preview doesn't
      // follow the editor in split) — scroll the rendered heading too.
      const target = previewEl.querySelector(
        `:is(h1,h2,h3,h4,h5,h6)[data-line="${it.line - 1}"]`);
      if (target && !workspace.classList.contains('view-editor')) {
        lockScrollSync('editor'); // both panes are being placed explicitly
        target.scrollIntoView({ block: 'start' });
      }
      view.focus();
    });
    outlineEl.append(el);
  }
  updateOutlineActive();
}

// Mark the heading whose section contains the cursor.
function updateOutlineActive() {
  if (!showOutline) return;
  const cur = view.state.doc.lineAt(view.state.selection.main.head).number;
  let hit = null;
  for (const el of outlineEl.querySelectorAll('.outline-item')) {
    el.classList.remove('active');
    if (Number(el.dataset.line) <= cur) hit = el;
  }
  if (hit) hit.classList.add('active');
}

const outlineBtn = document.getElementById('tb-outline');
const outlineResizer = document.getElementById('outline-resizer');

function toggleOutline() {
  showOutline = !showOutline;
  outlinePane.hidden = !showOutline;
  outlineResizer.hidden = !showOutline;
  if (outlineBtn) outlineBtn.setAttribute('aria-pressed', String(showOutline));
  if (showOutline) renderOutline();
}
if (outlineBtn) outlineBtn.addEventListener('click', () => toggleOutline());

// Drag the resizer to size the pane; width is clamped and remembered.
const OUTLINE_MIN = 140;
const OUTLINE_MAX = 420;

function setOutlineWidth(w) {
  const width = Math.min(OUTLINE_MAX, Math.max(OUTLINE_MIN, Math.round(w)));
  outlinePane.style.setProperty('--outline-width', `${width}px`);
  return width;
}
{
  const saved = Number(localStorage.getItem('outlineWidth'));
  if (saved) setOutlineWidth(saved);
}
outlineResizer.addEventListener('mousedown', (e) => {
  e.preventDefault();
  const startX = e.clientX;
  const startW = outlinePane.getBoundingClientRect().width;
  let width = startW;
  document.body.classList.add('outline-resizing');
  const onMove = (ev) => { width = setOutlineWidth(startW + ev.clientX - startX); };
  const onUp = () => {
    window.removeEventListener('mousemove', onMove);
    window.removeEventListener('mouseup', onUp);
    document.body.classList.remove('outline-resizing');
    localStorage.setItem('outlineWidth', String(width));
  };
  window.addEventListener('mousemove', onMove);
  window.addEventListener('mouseup', onUp);
});

// ---- Export as PDF ----------------------------------------------------------
// The note is re-rendered standalone (same markdown-it pipeline as the
// preview) into a self-contained HTML document with a light print stylesheet;
// main turns that into a PDF in a hidden window.
const EXPORT_CSS = `
:root { color-scheme: light; }
* { box-sizing: border-box; }
body.markdown-body {
  margin: 0; padding: 0;
  font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif;
  font-size: 12.5px; line-height: 1.6; color: #1f2328;
}
h1, h2, h3, h4, h5, h6 { margin: 1.4em 0 0.5em; line-height: 1.25; font-weight: 600; }
h1 { font-size: 2em; padding-bottom: 0.3em; border-bottom: 1px solid #d1d9e0; }
h2 { font-size: 1.5em; padding-bottom: 0.3em; border-bottom: 1px solid #d1d9e0; }
h3 { font-size: 1.25em; }
h1:first-child, h2:first-child, h3:first-child { margin-top: 0; }
p, ul, ol, blockquote, pre, table { margin: 0 0 0.9em; }
a { color: #0969da; text-decoration: none; }
code {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 0.9em; background: #f0f1f3; border-radius: 4px; padding: 0.15em 0.35em;
}
pre { background: #f6f8fa; border-radius: 6px; padding: 12px 14px; overflow-x: auto; }
pre code { background: none; padding: 0; font-size: 0.95em; }
blockquote { border-left: 3px solid #d1d9e0; color: #59636e; padding: 0 1em; margin: 0 0 0.9em; }
img { max-width: 100%; }
hr { border: none; border-top: 1px solid #d1d9e0; margin: 1.5em 0; }
table { border-collapse: collapse; }
th, td { border: 1px solid #d1d9e0; padding: 5px 10px; }
th { background: #f6f8fa; }
ul, ol { padding-left: 1.8em; }
li.task-item { list-style-type: none; }
input.task-check { width: 13px; height: 13px; margin: 0 0.45em 0.15em -1.5em; vertical-align: middle; }
mark { background: #fff2a8; color: inherit; padding: 0.05em 0.15em; border-radius: 3px; }
`;

function exportPdf() {
  const tab = tabs[active];
  if (!tab || !window.api || !window.api.exportPdf) return;
  const root = document.createElement('div');
  root.innerHTML = md.render(view.state.doc.toString());
  resolveLocalImages(root);
  // Checkboxes stay visible in the PDF but shouldn't look interactive.
  for (const box of root.querySelectorAll('input.task-check')) box.setAttribute('disabled', '');
  const title = (tab.name || 'Untitled').replace(/\.(md|markdown|mdown|mkd|mdtext|txt|text)$/i, '');
  const html = '<!doctype html><html><head><meta charset="utf-8"><title>'
    + md.utils.escapeHtml(title) + '</title><style>' + EXPORT_CSS + '</style></head><body class="markdown-body">'
    + root.innerHTML + '</body></html>';
  window.api.exportPdf({ html, defaultName: `${title}.pdf` });
}

// Clicking a checkbox in the preview checks it off in the source note.
previewEl.addEventListener('click', (e) => {
  const box = e.target.closest('input.task-check');
  if (!box) return;
  const n = Number(box.dataset.line) + 1;
  if (!Number.isInteger(n) || n < 1 || n > view.state.doc.lines) return;
  const line = view.state.doc.line(n);
  const m = /^(\s*(?:[-*+]|\d+[.)])\s+\[)[ xX]\]/.exec(line.text);
  if (!m) return;
  const at = line.from + m[1].length;
  view.dispatch({ changes: { from: at, to: at + 1, insert: box.checked ? 'x' : ' ' } });
});

// Open external links in the default browser instead of navigating the app.
previewEl.addEventListener('click', (e) => {
  const a = e.target.closest('a');
  if (a && a.href) {
    e.preventDefault();
    // eslint-disable-next-line no-undef
    if (window.api && a.href.startsWith('http')) {
      window.open(a.href, '_blank');
    }
  }
});

// ---------------------------------------------------------------------------
// Status bar
// ---------------------------------------------------------------------------
const elCursor = document.getElementById('status-cursor');
const elSel = document.getElementById('status-sel');
const elWords = document.getElementById('status-words');
const elChars = document.getElementById('status-chars');

function countWords(str) {
  const m = str.match(/[^\s]+/g);
  return m ? m.length : 0;
}

function updateStatus() {
  const state = view.state;
  const sel = state.selection.main;
  const line = state.doc.lineAt(sel.head);
  const col = sel.head - line.from + 1;
  elCursor.textContent = `Ln ${line.number}, Col ${col}`;

  const selLen = state.selection.ranges.reduce((n, r) => n + (r.to - r.from), 0);
  elSel.textContent = selLen ? `${selLen} selected` : '0 selected';

  const text = state.doc.toString();
  elChars.textContent = `${text.length} chars`;
  elWords.textContent = `${countWords(text)} words`;
}

// ---------------------------------------------------------------------------
// Persistence: notebooks (debounced per tab) + session layout
// ---------------------------------------------------------------------------
const notebookTimers = new Map();

function scheduleNotebookSave(tab) {
  clearTimeout(notebookTimers.get(tab.id));
  notebookTimers.set(tab.id, setTimeout(() => {
    notebookTimers.delete(tab.id);
    if (tabs.includes(tab)) window.api.notebookSave(tab.id, textOf(tab));
  }, 400));
}

function sessionState() {
  return {
    tabs: tabs.map((tab) => (tab.kind === 'scratch'
      ? { kind: 'scratch', id: tab.id, name: tab.name }
      : { kind: 'file', path: tab.path })),
    active,
  };
}

function saveSession() {
  if (window.api) window.api.sessionSave(sessionState());
}

// Make sure the last keystrokes survive an app quit / window close.
function flushNotebooks() {
  syncActive();
  for (const tab of tabs) {
    if (tab.kind === 'scratch') window.api.notebookSave(tab.id, tab.state.doc.toString());
  }
  saveSession();
}
window.addEventListener('beforeunload', flushNotebooks);

// ---------------------------------------------------------------------------
// Quick capture — the menu bar icon's "Add to"
// ---------------------------------------------------------------------------
// The main process owns the little panel; the appending has to happen here.
// The target tab may be sitting in the editor with keystrokes that haven't
// autosaved yet, so a write from the main process would be overwritten by the
// very next save this renderer makes — and the capture would disappear a
// half-second after appearing to work.

// A capture is a paragraph at the end of the note, with a blank line before it
// so it doesn't glue itself onto whatever sentence was already there.
function appendedText(existing, body) {
  const sep = existing ? (existing.endsWith('\n\n') ? '' : existing.endsWith('\n') ? '\n' : '\n\n') : '';
  return sep + body + '\n';
}

async function quickAppend(target, text) {
  const body = String(text || '').replace(/\s+$/, '');
  if (!body.trim()) return { ok: false, error: 'Nothing to save.' };

  if (target.kind === 'new') {
    newScratchTab(appendedText('', body));
    const tab = tabs[active];
    return { ok: true, name: tab.name, id: tab.id };
  }

  // The menu was built from the session, so the tab it named may have been
  // closed in between. Better to say so than to recreate it behind your back.
  const tab = tabs.find((t) => (target.kind === 'file'
    ? t.kind === 'file' && t.path === target.path
    : t.kind === 'scratch' && t.id === target.id));
  if (!tab) return { ok: false, error: 'That tab isn’t open any more.' };

  syncActive();
  const insert = appendedText(tab.state.doc.toString(), body);
  if (tab === tabs[active]) {
    // Through the view, so the editor you're looking at shows it. The cursor
    // maps around an insert at the end, so it stays where you left it.
    view.dispatch({ changes: { from: tab.state.doc.length, insert } });
    syncActive();
  } else {
    tab.state = tab.state.update({ changes: { from: tab.state.doc.length, insert } }).state;
  }

  const content = textOf(tab);
  if (tab.kind === 'scratch') {
    // Written now rather than on the usual 400 ms debounce: the panel is about
    // to say "Saved", and it should be true by the time it says it.
    window.api.notebookSave(tab.id, content);
  } else {
    // A file tab is normally only written on ⌘S — but a capture that lives
    // only in a hidden window's buffer isn't captured. So this saves the file,
    // which also commits any edits you already had in flight for it.
    const res = await window.api.save({ path: tab.path, content, defaultName: tab.name });
    if (!res || res.canceled) return { ok: false, error: 'Could not write the file.' };
    tab.savedText = content;
    tab.dirty = false;
  }
  renderTabs();
  updateStatus();
  notifyState();
  return { ok: true, name: tab.name, id: tab.kind === 'scratch' ? tab.id : undefined };
}

function notifyState() {
  const tab = tabs[active];
  if (!tab) return;
  const dirtyFiles = tabs.filter((t2) => t2.kind === 'file' && t2.dirty).map((t2) => t2.name);
  document.title = (tab.dirty ? '• ' : '') + tab.name;
  if (window.api) {
    window.api.setDocState({
      title: tab.name,
      filePath: tab.kind === 'file' ? tab.path : null,
      dirtyFiles,
      viewMode,
    });
  }
}

// ---------------------------------------------------------------------------
// Save
// ---------------------------------------------------------------------------

// Save a file tab in place (silent write — file tabs always have a path).
async function saveTab(tab) {
  if (tab.kind !== 'file') return saveTabAs(tab);
  const content = textOf(tab);
  const res = await window.api.save({ path: tab.path, content, defaultName: tab.name });
  if (!res || res.canceled) return false;
  tab.savedText = content;
  tab.dirty = false;
  renderTabs();
  notifyState();
  return true;
}

// Save As. For a notebook tab this ADOPTS the file identity: the tab becomes
// a file tab and its auto-persisted notebook copy is removed.
async function saveTabAs(tab) {
  const content = textOf(tab);
  const res = await window.api.saveAs({
    content,
    defaultName: tab.kind === 'file' ? tab.name : `${tab.name}.md`,
  });
  if (!res || res.canceled) return false;
  if (tab.kind === 'scratch') {
    window.api.notebookDelete(tab.id);
    notebookTimers.delete(tab.id);
    delete tab.id;
  }
  tab.kind = 'file';
  tab.path = res.path;
  tab.name = res.name;
  tab.savedText = content;
  tab.dirty = false;
  tab.baseDir = null; // note moved — re-resolve its sidecar folder
  renderTabs();
  notifyState();
  refreshActiveBaseDir();
  saveSession();
  return true;
}

// Triggered by main when the window closes with dirty file tabs.
async function saveAllAndClose() {
  syncActive();
  for (const tab of tabs) {
    if (tab.kind === 'file' && tab.dirty) {
      const ok = await saveTab(tab);
      if (!ok) return; // save failed/canceled — abort the close
    }
  }
  flushNotebooks();
  window.api.requestClose();
}

// ---------------------------------------------------------------------------
// Formatting commands
// ---------------------------------------------------------------------------
function wrapSelection(before, after = before) {
  const changes = [];
  const state = view.state;
  const ranges = state.selection.ranges.map((r) => {
    const text = state.doc.sliceString(r.from, r.to);
    const insert = before + text + after;
    changes.push({ from: r.from, to: r.to, insert });
    const anchor = r.from + before.length;
    return EditorSelection.range(anchor, anchor + text.length);
  });
  view.dispatch({ changes, selection: EditorSelection.create(ranges), scrollIntoView: true });
  view.focus();
}

function prefixLines(prefix, { toggle = true } = {}) {
  const state = view.state;
  const changes = [];
  const seen = new Set();
  for (const r of state.selection.ranges) {
    const startLine = state.doc.lineAt(r.from).number;
    const endLine = state.doc.lineAt(r.to).number;
    for (let n = startLine; n <= endLine; n++) {
      if (seen.has(n)) continue;
      seen.add(n);
      const line = state.doc.line(n);
      const has = line.text.startsWith(prefix);
      if (toggle && has) {
        changes.push({ from: line.from, to: line.from + prefix.length, insert: '' });
      } else if (!has) {
        changes.push({ from: line.from, insert: prefix });
      }
    }
  }
  view.dispatch({ changes });
  view.focus();
}

function setHeading(level) {
  const state = view.state;
  const changes = [];
  const seen = new Set();
  const hashes = '#'.repeat(level) + ' ';
  for (const r of state.selection.ranges) {
    const startLine = state.doc.lineAt(r.from).number;
    const endLine = state.doc.lineAt(r.to).number;
    for (let n = startLine; n <= endLine; n++) {
      if (seen.has(n)) continue;
      seen.add(n);
      const line = state.doc.line(n);
      const stripped = line.text.replace(/^#{1,6}\s+/, '');
      changes.push({ from: line.from, to: line.to, insert: hashes + stripped });
    }
  }
  view.dispatch({ changes });
  view.focus();
}

function numberedList() {
  const state = view.state;
  const changes = [];
  const seen = new Set();
  let i = 1;
  for (const r of state.selection.ranges) {
    const startLine = state.doc.lineAt(r.from).number;
    const endLine = state.doc.lineAt(r.to).number;
    for (let n = startLine; n <= endLine; n++) {
      if (seen.has(n)) continue;
      seen.add(n);
      const line = state.doc.line(n);
      if (!/^\d+\.\s/.test(line.text)) {
        changes.push({ from: line.from, insert: `${i}. ` });
      }
      i++;
    }
  }
  view.dispatch({ changes });
  view.focus();
}

// Toggle checkbox items on the selected lines: a plain line or a bullet
// becomes `- [ ] …`; an existing task item reverts to plain text.
function toggleTaskList() {
  const state = view.state;
  const changes = [];
  const seen = new Set();
  for (const r of state.selection.ranges) {
    const startLine = state.doc.lineAt(r.from).number;
    const endLine = state.doc.lineAt(r.to).number;
    for (let n = startLine; n <= endLine; n++) {
      if (seen.has(n)) continue;
      seen.add(n);
      const line = state.doc.line(n);
      const task = /^(\s*)(?:[-*+]|\d+[.)]) \[[ xX]\] ?/.exec(line.text);
      if (task) {
        changes.push({ from: line.from + task[1].length, to: line.from + task[0].length, insert: '' });
        continue;
      }
      const bullet = /^\s*(?:[-*+]|\d+[.)]) /.exec(line.text);
      if (bullet) {
        changes.push({ from: line.from + bullet[0].length, insert: '[ ] ' });
      } else {
        changes.push({ from: line.from + /^\s*/.exec(line.text)[0].length, insert: '- [ ] ' });
      }
    }
  }
  view.dispatch({ changes });
  view.focus();
}

function insertLink() {
  const state = view.state;
  const r = state.selection.main;
  const text = state.doc.sliceString(r.from, r.to) || 'text';
  const insert = `[${text}](url)`;
  view.dispatch({
    changes: { from: r.from, to: r.to, insert },
    // Select the "url" placeholder for quick typing.
    selection: { anchor: r.from + text.length + 3, head: r.from + text.length + 6 },
    scrollIntoView: true,
  });
  view.focus();
}

function insertImage() {
  const state = view.state;
  const r = state.selection.main;
  const alt = state.doc.sliceString(r.from, r.to) || 'alt text';
  const insert = `![${alt}](url)`;
  view.dispatch({
    changes: { from: r.from, to: r.to, insert },
    // Select the "url" placeholder for quick typing.
    selection: { anchor: r.from + alt.length + 4, head: r.from + alt.length + 7 },
    scrollIntoView: true,
  });
  view.focus();
}

// Insert a Markdown table skeleton. `rows` includes the header row.
function insertTable(rows, cols) {
  const state = view.state;
  const line = state.doc.lineAt(state.selection.main.from);
  const blank = line.text.trim().length === 0;
  const row = '|' + Array(cols).fill('   ').join('|') + '|';
  const sep = '|' + Array(cols).fill(' --- ').join('|') + '|';
  const table = [row, sep, ...Array(Math.max(rows - 1, 0)).fill(row)].join('\n');
  const before = blank ? '' : '\n\n';
  view.dispatch({
    changes: { from: blank ? line.from : line.to, to: line.to, insert: before + table + '\n' },
    // Caret inside the first header cell.
    selection: { anchor: (blank ? line.from : line.to) + before.length + 2 },
    scrollIntoView: true,
  });
  view.focus();
}

function applyFormat(kind) {
  switch (kind) {
    case 'bold': return wrapSelection('**');
    case 'italic': return wrapSelection('*');
    case 'code': return wrapSelection('`');
    case 'mark': return wrapSelection('==');
    case 'link': return insertLink();
    case 'image': return insertImage();
    case 'table': return toggleTablePicker();
    case 'h1': return setHeading(1);
    case 'h2': return setHeading(2);
    case 'h3': return setHeading(3);
    case 'ul': return prefixLines('- ');
    case 'ol': return numberedList();
    case 'task': return toggleTaskList();
    case 'quote': return prefixLines('> ');
    default: break;
  }
}

// ---------------------------------------------------------------------------
// View modes / toggles
// ---------------------------------------------------------------------------
const workspace = document.getElementById('workspace');
const previewBtn = document.getElementById('toggle-preview');
let viewMode = 'editor'; // split | editor | preview
// Remembers split vs preview-only when toggling back on — across launches,
// so the Preview button behaves the same on a fresh launch as it did in the
// last session.
let lastPreviewMode = ['split', 'preview'].includes(localStorage.getItem('previewMode'))
  ? localStorage.getItem('previewMode')
  : 'split';

function setViewMode(mode) {
  viewMode = mode;
  if (mode !== 'editor') {
    lastPreviewMode = mode;
    localStorage.setItem('previewMode', mode);
  }
  workspace.classList.remove('view-split', 'view-editor', 'view-preview');
  workspace.classList.add(`view-${mode}`);
  const previewVisible = mode !== 'editor';
  if (previewBtn) previewBtn.setAttribute('aria-pressed', String(previewVisible));
  if (previewVisible) renderPreview();
  notifyState(); // keeps the View menu's mode checkmark current
}

function togglePreview() {
  // Off -> restore the last preview layout; on -> back to editor-only.
  setViewMode(viewMode === 'editor' ? lastPreviewMode : 'editor');
}

if (previewBtn) previewBtn.addEventListener('click', () => togglePreview());

// Formatting toolbar — mousedown is prevented so the editor keeps focus/selection.
document.querySelectorAll('#toolbar button[data-format]').forEach((btn) => {
  btn.addEventListener('mousedown', (e) => e.preventDefault());
  btn.addEventListener('click', () => applyFormat(btn.dataset.format));
});

// ---- Insert-table grid picker (Word-style rows × columns hover grid) ----
const tableBtn = document.getElementById('tb-table');
const tablePicker = document.getElementById('table-picker');
const tablePickerGrid = document.getElementById('table-picker-grid');
const tablePickerLabel = document.getElementById('table-picker-label');
const PICKER_COLS = 10;
const PICKER_ROWS = 8;

for (let r = 1; r <= PICKER_ROWS; r++) {
  for (let c = 1; c <= PICKER_COLS; c++) {
    const cell = document.createElement('div');
    cell.className = 'tp-cell';
    cell.dataset.r = String(r);
    cell.dataset.c = String(c);
    tablePickerGrid.appendChild(cell);
  }
}

function highlightPicker(rows, cols) {
  for (const cell of tablePickerGrid.children) {
    cell.classList.toggle('on', +cell.dataset.r <= rows && +cell.dataset.c <= cols);
  }
  tablePickerLabel.textContent = rows && cols ? `${cols} × ${rows}` : 'Insert table';
}

function showTablePicker() {
  tablePicker.style.left = `${tableBtn.offsetLeft}px`;
  tablePicker.hidden = false;
  tableBtn.setAttribute('aria-expanded', 'true');
  highlightPicker(0, 0);
}
function hideTablePicker() {
  tablePicker.hidden = true;
  tableBtn.setAttribute('aria-expanded', 'false');
}
function toggleTablePicker() {
  if (tablePicker.hidden) showTablePicker();
  else hideTablePicker();
}

tableBtn.addEventListener('mousedown', (e) => e.preventDefault());
tableBtn.addEventListener('click', toggleTablePicker);
tablePickerGrid.addEventListener('mouseover', (e) => {
  const cell = e.target.closest('.tp-cell');
  if (cell) highlightPicker(+cell.dataset.r, +cell.dataset.c);
});
tablePickerGrid.addEventListener('mouseleave', () => highlightPicker(0, 0));
tablePickerGrid.addEventListener('click', (e) => {
  const cell = e.target.closest('.tp-cell');
  if (!cell) return;
  hideTablePicker();
  insertTable(+cell.dataset.r, +cell.dataset.c);
});
document.addEventListener('mousedown', (e) => {
  if (!tablePicker.hidden && !tablePicker.contains(e.target) && !tableBtn.contains(e.target)) {
    hideTablePicker();
  }
});
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !tablePicker.hidden) hideTablePicker();
});

// Browser-style tab switching: ⌘1–⌘8 jump to that tab, ⌘9 to the last.
window.addEventListener('keydown', (e) => {
  if (!e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
  if (e.key < '1' || e.key > '9') return;
  e.preventDefault();
  const i = e.key === '9' ? tabs.length - 1 : Number(e.key) - 1;
  if (tabs[i]) switchTab(i);
});

function toggleLineNumbers() {
  showLineNumbers = !showLineNumbers;
  view.dispatch({ effects: lineNumbersComp.reconfigure(showLineNumbers ? lineNumbers() : []) });
}

function toggleLineWrap() {
  lineWrap = !lineWrap;
  view.dispatch({ effects: lineWrapComp.reconfigure(lineWrap ? EditorView.lineWrapping : []) });
}

// ---------------------------------------------------------------------------
// Wire up menu events from main
// ---------------------------------------------------------------------------
// Files can arrive (macOS "Open With") and tabs can be requested (menu bar
// icon) before init() has restored the session — init() replaces the tab list
// wholesale, so hold them until then.
let booted = false;
const filesBeforeBoot = [];
const newTabsBeforeBoot = [];

if (window.api) {
  window.api.on('tab:openFiles', (files) => {
    if (booted) addFileTabs(files);
    else filesBeforeBoot.push(...files);
  });
  window.api.on('window:saveAllAndClose', () => saveAllAndClose());
  window.api.on('theme:changed', (name) => applyTheme(name));
  window.api.on('menu:newTab', () => {
    if (booted) newScratchTab();
    else newTabsBeforeBoot.push(() => newScratchTab());
  });
  window.api.on('menu:newTabWithText', (text) => {
    if (booted) newScratchTab(text);
    else newTabsBeforeBoot.push(() => newScratchTab(text));
  });
  window.api.on('menu:closeTab', () => closeTab(active));
  window.api.on('tab:menuAction', ({ index, action }) => {
    const tab = tabs[index];
    if (!tab) return;
    if (action === 'rename') beginRename(index);
    else if (action === 'close') closeTab(index);
    else if (action === 'reveal' && tab.kind === 'file') window.api.reveal(tab.path);
  });
  window.api.on('menu:save', () => { if (tabs[active]) saveTab(tabs[active]); });
  window.api.on('menu:saveAs', () => { if (tabs[active]) saveTabAs(tabs[active]); });
  window.api.on('menu:find', () => openSearchPanel(view));
  window.api.on('menu:replace', () => openSearchPanel(view));
  window.api.on('menu:format', (kind) => applyFormat(kind));
  window.api.on('menu:togglePreview', () => togglePreview());
  window.api.on('menu:viewMode', (mode) => setViewMode(
    mode === 'split' && viewMode === 'split' ? 'editor' : mode));
  window.api.on('menu:toggleLineNumbers', () => toggleLineNumbers());
  window.api.on('menu:toggleLineWrap', () => toggleLineWrap());
  window.api.on('menu:exportPdf', () => exportPdf());
  window.api.on('menu:toggleOutline', () => toggleOutline());
  window.api.on('quick:append', async ({ token, target, text }) => {
    let res;
    try {
      res = await quickAppend(target, text);
    } catch (err) {
      console.error('quick capture failed:', err);
      res = { ok: false, error: 'Could not save — try again.' };
    }
    window.api.quickAck({ token, ...res });
  });
}

// ---------------------------------------------------------------------------
// Boot: restore the session (notebook tabs + file tabs + active tab)
// ---------------------------------------------------------------------------
async function init() {
  setViewMode('editor');
  if (!window.api) return;
  // Before the session, so the first thing painted is already in the right
  // theme rather than a light window that turns into paper a frame later.
  applyTheme(await window.api.themeGet());
  const session = await window.api.sessionLoad();
  tabs = session.tabs.map((f) => (f.kind === 'scratch'
    ? { kind: 'scratch', id: f.id, name: f.name, state: freshState(f.content), savedText: f.content, dirty: false }
    : { kind: 'file', path: f.path, name: f.name, state: freshState(f.content), savedText: f.content, dirty: false }));
  active = Math.min(Math.max(session.active | 0, 0), tabs.length - 1);
  view.setState(tabs[active].state);
  applyEditorPrefs();
  // Put the cursor at the end so you resume where you left off.
  view.dispatch({ selection: { anchor: view.state.doc.length }, scrollIntoView: true });
  renderTabs();
  updateStatus();
  notifyState();
  refreshActiveBaseDir();
  booted = true;
  if (filesBeforeBoot.length) addFileTabs(filesBeforeBoot.splice(0));
  if (newTabsBeforeBoot.length) newTabsBeforeBoot.splice(0).forEach((fn) => fn());
  view.focus();
}

init();
