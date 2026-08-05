# Changelog

All notable changes to Buffer are documented here. Format follows
[Keep a Changelog](https://keepachangelog.com); versions follow [semver](https://semver.org).
Every PR bumps the version and adds an entry — minor for features, patch for fixes.

> Versions 0.2.0–0.17.1 were reconstructed retroactively from the merge history
> when versioning discipline was introduced in 0.18.0 (#23): each feature PR
> counted as a minor bump, each fix as a patch, dated by its actual merge.

## [0.25.0] — 2026-08-05
- **Slate** — Paper inverted: a writing slate. Dark stone with grit in it,
  faintly ruled, a red chalk margin, and the chrome written in Chalkduster.
  Everything structural is shared with Paper — the two are one notebook and its
  opposite, and adding it was a palette, a hand, and two list entries, which is
  what the theme system was for. (#31)
- `--accent-fg` — what's legible printed on top of the accent colour. Blue chalk
  is pale, so the white-on-accent text in the Save button and the Preview toggle
  would have been a button you can see but can't read. (#31)

## [0.24.0] — 2026-08-05
- **Themes** — **View → Appearance** is no longer only light and dark. A theme
  that is more than a palette can't be asked for with a media query, so the main
  process now pushes one to every window as an attribute, and each theme
  declares which side of the light line it sits on so the native chrome
  underneath still matches. The quick-capture panel wears it too. (#31)
- **Paper** — the first of them: a sheet of ruled notebook paper. Cream stock
  with a little tooth in it, a blue rule every line, a red margin down the left,
  and the chrome — tab names, toolbar, outline, status bar, and the preview's
  headings — written by hand in Noteworthy. Every editor line is exactly one
  rule tall, which is the one thing it costs: headings keep their weight and
  colour but not their extra size. (#31)
- The note itself stays typeset, and PDF export is unchanged — a theme is how
  Buffer looks, not what your documents become. (#31)

## [0.23.0] — 2026-08-05
- **Rename a tab** — right-click any tab (or double-click its name) and type a
  new one. Notebook tabs were all called "Notebook", which made the menu bar's
  **Add to** list a row of identical names; now they can be called what they
  are, and the name is remembered across launches. (#30)
- Renaming a **file** tab renames the file on disk — a tab that carried a
  nickname the filesystem knew nothing about would forget it the moment the file
  was reopened. It keeps the extension if you don't type one, refuses a name
  that's already taken, and refuses anything with a `/` in it. (#30)
- The tab bar's right-click menu also offers **Reveal in Finder** for file tabs
  and closes the tab you clicked — previously right-clicking a tab produced the
  editor's copy/paste menu. (#30)

## [0.22.0] — 2026-08-04
- **Quick capture from the menu bar** — right-click the menu bar icon and
  **Add to** lists every tab you have open, plus **New Note…**. Pick one and a
  small panel drops under the icon: type, `⌘⏎`, and it's appended to the end of
  that note. The panel floats over full-screen apps and follows you across
  Spaces, so a thought gets written down without leaving what you were in (#29)
- Works with the window closed, hidden, or open: when Buffer's window is alive
  the append goes through the editor (so it can't be clobbered by the next
  autosave), and when it isn't, the file is written directly — a **New Note…**
  captured with the window shut is waiting as a tab next time you open it
- Whatever you typed and didn't save is kept as a draft and comes back when you
  reopen the panel for that tab — closing it, on purpose or by clicking away,
  never costs you the text

## [0.21.0] — 2026-08-02
- **New Note from Clipboard** — **File → New Note from Clipboard**, or the menu
  bar icon's right-click menu, turns whatever is on your clipboard into a fresh
  notebook tab. The clipboard is read in the main process, so it works even
  when the window is tucked away (#28)
- Fixed: a notebook tab created from the menu bar icon's right-click menu while
  Buffer was still cold-starting could be silently dropped when the session
  restored (#28)

## [0.20.1] — 2026-07-23
- Fixed: more breathing room between the traffic lights and the tab bar — the
  title bar drag strip grew from 30px to 38px, matching native macOS chrome
  proportions (#27)

## [0.20.0] — 2026-07-23
- **Menu bar icon toggles the window** — click hides Buffer if it's showing,
  summons it if not (#26)
- **Split-view scroll sync** — the editor and preview follow each other while
  scrolling, mapped through source lines (#26)
- **Split View menu item** (⌘⇧D, toggles back to editor) — split was previously
  only reachable via the Preview toggle's default; the View menu now checkmarks
  the active mode (#26)
- Fixed: the status bar Preview button forgot your preferred layout on relaunch —
  it always opened a split until ⌘⇧E/⌘⇧R had been used once. The split vs
  preview-only choice is now remembered across launches (#26)
- Fixed: outline clicks now scroll the preview too — in preview-only mode they
  previously only moved the hidden editor, so nothing visibly happened (#26)

## [0.19.0] — 2026-07-22
- **Outline sidebar** (⌘⇧O, or the toolbar's sidebar button) — the note's heading
  structure at a glance: click to jump, cursor section tracked live, resizable,
  width remembered (#24)

## [0.18.0] — 2026-07-22
- **Versioning** — this changelog, semver discipline, real version in the About
  panel, live version badge in the README, conventions recorded in CLAUDE.md (#23)

## [0.17.1] — 2026-07-22
- Fixed: macOS "contains malware" false positive on unsigned builds — the packaged
  app is now ad-hoc signed by `npm run dist` (#22)
- Fixed: accidentally committed 66k-line renderer bundle removed from the repo root (#22)

## [0.17.0] — 2026-07-22
- **Highlights** — Bear-style `==text==` markup (⌘⇧H), theme-aware, in preview and PDF (#21)

## [0.16.0] — 2026-07-16
- **Open from Obsidian…** menu item (#20)

## [0.15.0] — 2026-07-14
- **Always on Top** (Window menu, ⌘⌥T), persisted (#19)

## [0.14.0] — 2026-07-14
- **Window memory** — reopens at the position and size you left it (#18)

## [0.13.1] — 2026-07-14
- Tray icon now mirrors the app icon's M↓ mark (#17)

## [0.13.0] — 2026-07-14
- **Menu bar icon** — Buffer keeps running with the window closed; one click
  summons the notebook back (#16)

## [0.12.0] — 2026-07-14
- **Export as PDF** (⌘⌥P) — print-styled, images/checkboxes/tables included (#13)

## [0.11.0] — 2026-07-14
- **Automatic backups** — hourly + at-launch snapshots; closed notebooks go to
  trash instead of being deleted (#12)

## [0.10.0] — 2026-07-14
- **Open With / Finder integration** — registered as a macOS Markdown editor (#11)

## [0.9.0] — 2026-07-13
- **⌘digit hints** shown on tabs (#10)

## [0.8.0] — 2026-07-13
- **⌘1–⌘9 tab switching**, browser-style; headings moved to ⌘⌥1/2/3 (#8, #9)

## [0.7.0] — 2026-07-13
- **Checkboxes** — GFM task lists, tickable right in the preview (#7)
- Fixed: empty task items (`- [ ] `) render as checkboxes; checkboxes follow dark mode

## [0.6.0] — 2026-07-13
- **Images** — drag & drop / paste, stored in a sidecar assets folder (#6)

## [0.5.0] — 2026-07-09
- **Renamed to Buffer** — was AlcoNotes (#5)

## [0.4.0] — 2026-07-09
- **⌘-click links** in the editor open in the browser (#4)

## [0.3.0] — 2026-07-09
- **Appearance** — light/dark/system toggle, persisted (#3)

## [0.2.0] — 2026-07-09
- **Tabs** — perpetual notebook tabs + real file tabs, session restored on relaunch (#2)

## [0.1.0] — 2026-07-09
- Initial AlcoNotes: a single perpetual auto-saved scratch note, CodeMirror 6
  editor, optional live preview, native menus, packaged `.app`/`.dmg` (#1)
