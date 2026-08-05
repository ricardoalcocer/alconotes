'use strict';

// The quick-capture panel: a tab name, a box, and two ways out.
//
// Deliberately the smallest surface in Buffer. Everything it can do is visible
// in it, there is nothing to navigate, and the only state it holds is the text
// you are typing — which it hands back to the main process on the way out, so
// that closing it never costs you a sentence.

const $ = (id) => document.getElementById(id);
const box = $('qc-text');
const hint = $('qc-hint');
const HINT = '⌘⏎ to save · esc to close';

let target = null;
let closing = false;

function say(msg, bad) {
  hint.textContent = msg;
  hint.classList.toggle('said', !bad);
  hint.classList.toggle('bad', !!bad);
}

// The panel borrows the app's palette from styles.css, so wearing the app's
// theme is a matter of wearing the same attribute.
function applyTheme(name) {
  if (name) document.documentElement.dataset.theme = name;
  else delete document.documentElement.dataset.theme;
}
window.quick.onTheme(applyTheme);

function paint(t) {
  applyTheme(t.theme);
  // Pointed somewhere new while holding text: give it back, labelled with the
  // tab it was meant for. The panel is the only place that text exists, so
  // this has to happen before the box is overwritten.
  if (target && target.key !== t.key && box.value.trim()) window.quick.stash(target.key, box.value);
  target = t;
  $('qc-name').textContent = t.name;
  $('qc-name').title = t.name;
  // What you had typed when you last closed this one without saving. Restored
  // rather than lost, because Escape and a click elsewhere both close the
  // panel and neither of them means "throw that away".
  box.value = t.draft || '';
  say(HINT, false);
  box.focus();
  box.setSelectionRange(box.value.length, box.value.length); // caret where you stopped
}

// Closing is the panel's own doing in every case — the button, Escape, or
// clicking away — and it always carries the text back, so there is exactly one
// path out and one place the draft can be kept.
function leave() {
  if (closing) return;
  closing = true;
  window.quick.close(box.value);
}

async function save() {
  const text = box.value;
  if (!text.trim()) { leave(); return; }
  $('qc-save').disabled = true;
  $('qc-cancel').disabled = true;
  const res = await window.quick.save(text);
  if (res && res.ok) {
    // The panel says so and then goes, rather than vanishing the instant you
    // press the key. With the window hidden — which is the whole point of
    // capturing from the menu bar — this is the only confirmation there is.
    say(`Saved to ${res.name}`, false);
    box.disabled = true;
    setTimeout(() => { closing = true; window.quick.close(''); }, 550);
    return;
  }
  // Nothing was written, so the text stays in the box and the panel stays
  // open. Losing a capture silently is the one thing this must not do.
  $('qc-save').disabled = false;
  $('qc-cancel').disabled = false;
  say((res && res.error) || 'Could not save.', true);
  box.focus();
}

$('qc-save').addEventListener('click', save);
$('qc-cancel').addEventListener('click', leave);

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { e.preventDefault(); leave(); return; }
  // ⌘⏎, not ⏎: this is a box you write paragraphs in, and Return has to mean
  // Return in it.
  if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); save(); }
});

// Click anywhere else and it's gone, the way a menu-bar popover is. Safe to do
// at all because the draft goes with it — but not safe to do unconditionally.
//
// A window can be told to show and focus and still not get the keyboard, if
// the app wasn't frontmost when it was asked. What arrives then is a blur
// before the panel has ever been focused, and closing on that made the panel
// flash open and vanish. So: only a blur that follows a focus means you looked
// away. Anything before the first focus is the window still settling.
let hadFocus = false;
window.addEventListener('focus', () => { hadFocus = true; });
window.addEventListener('blur', () => { if (hadFocus && !(target && target.sticky)) leave(); });

// The panel can be re-pointed at a different tab while it's open — you picked
// another one from the tray. Stashing what's in the box is the main process's
// job; it comes back as that tab's draft if you return to it.
window.quick.onTarget(paint);

(async () => {
  paint(await window.quick.init());
  // Shown only now, with the right tab named on it. A transparent window shown
  // before its first paint flashes.
  window.quick.ready();
})();
