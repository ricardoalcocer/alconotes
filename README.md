<div align="center">

<img src="build/icon-1024.png" alt="Buffer" width="140" />

# Buffer

### The Markdown notebook that's *always already open.*

A fast, native-feeling macOS Markdown editor in the spirit of
[**CotEditor**](https://coteditor.com) — but built around one idea:
**open the app and your note is right there.** No "New Document", no
"Save As", no lost thoughts. Just keep writing.

<br/>

![macOS](https://img.shields.io/badge/macOS-Apple_Silicon-000000?style=for-the-badge&logo=apple&logoColor=white)
![Electron](https://img.shields.io/badge/Electron-31-47848F?style=for-the-badge&logo=electron&logoColor=white)
![CodeMirror 6](https://img.shields.io/badge/CodeMirror-6-d30707?style=for-the-badge&logo=codemirror&logoColor=white)
![Version](https://img.shields.io/github/package-json/v/ricardoalcocer/alconotes?style=for-the-badge&label=Version&color=8b5cf6)
![License](https://img.shields.io/badge/License-MIT-3fb950?style=for-the-badge)

![Last commit](https://img.shields.io/github/last-commit/ricardoalcocer/alconotes?color=8b5cf6)
![Repo size](https://img.shields.io/github/repo-size/ricardoalcocer/alconotes?color=3f8cff)
![Made with Markdown](https://img.shields.io/badge/made%20with-Markdown-1a1a1a?logo=markdown)
![Stars](https://img.shields.io/github/stars/ricardoalcocer/alconotes?style=social)

<br/>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshot-dark.png" />
  <source media="(prefers-color-scheme: light)" srcset="docs/screenshot-light.png" />
  <img alt="Buffer — split editor and live preview" src="docs/screenshot-dark.png" width="860" />
</picture>

</div>

---

## ✨ Why Buffer

Most editors treat a blank document as a *chore* you have to name and save.
Buffer treats your notebook as a **place you return to** — a single, perpetual
scratch note that's saved for you on every keystroke and picks up exactly where you
left off.

> 💡 Think of it as the sticky note you never lose — with real Markdown superpowers.

## 🚀 Features

| | |
|---|---|
| 📓 **Perpetual notebook** | Launches straight into your always-there note. Auto-saved continuously — never marked "unsaved", never nags you on quit. |
| 🗂 **Tabs** | Mix perpetual notebook tabs with real files from disk in one window — the whole layout, window size and position included, is restored on relaunch. |
| 🏷 **Nameable tabs** | Right-click a tab (or double-click its name) to rename it — so the menu bar's **Add to** list reads *Groceries* and *Standup* instead of three tabs called "Notebook". Renaming a file tab renames the file itself. |
| ✍️ **Real Markdown editor** | CodeMirror 6 with live syntax highlighting, line numbers, active-line highlight, bracket matching & soft wrap. `⌘`-click any link to open it in your browser. |
| 👀 **Optional live preview** | A one-click toggle (or `⌘⇧P`) for a rendered side-by-side preview — scroll-synced both ways in split view. Off by default — it's there when you want it. Task-list checkboxes are live — tick one in the preview and it's checked off in the note. |
| 🧭 **Outline sidebar** | `⌘⇧O` (or the toolbar's sidebar button) opens a left pane with the note's heading structure — click a heading to jump there. Live as you type, cursor tracked, drag the edge to resize. |
| 🌗 **Native & theme-aware** | Hidden-inset title bar, system fonts, and light/dark that follows macOS — or force it in **View → Appearance** (remembered across launches). |
| 📝 **Notebook themes** | **View → Appearance → Paper** turns the window into a sheet of ruled notebook paper — cream stock, a blue rule under every line, a red margin, and the tabs, toolbar and headings written by hand. **Slate** is the same notebook inverted: dark stone, faint rules, written in chalk. |
| 💾 **Save only if you want** | `⌘S` on a notebook tab saves it to disk — the tab simply becomes that file. `⌘O` opens existing files in tabs. |
| ☑️ **Live checkboxes** | `- [ ]` task lists render as real checkboxes — tick one in the preview and it's checked off in the note itself. `⌘⇧X` turns any line into one. |
| 🖍 **Highlights** | Bear-style `==highlighted text==` renders as a real highlight — in the preview and in exported PDFs. `⌘⇧H` wraps the selection. |
| 🖼 **Drag & drop images** | Drop or paste an image into the editor — it's copied into a sidecar assets folder next to your note and inserted as plain Markdown. |
| 📂 **Opens from Finder** | Registered as a Markdown editor — right-click a `.md` file → **Open With → Buffer**, or make it the default (Get Info → Change All…). |
| 🚥 **Lives in your menu bar** | Closing the window doesn't kill your flow — Buffer keeps running with a menu bar icon. Click toggles the notebook: summon it from anywhere, click again to tuck it away. |
| ⚡️ **Quick capture** | Right-click the menu bar icon → **Add to** lists every open tab (and **New Note…**). A small panel drops under the icon — type, `⌘⏎`, and it's at the end of that note. Floats over full-screen apps, works with the window closed, and keeps your draft if you close it. |
| 📋 **New note from clipboard** | **File → New Note from Clipboard** (or the menu bar icon's right-click menu) drops whatever is on your clipboard into a fresh notebook tab — a URL, a quote, a snippet, straight in. |
| 📌 **Always on Top** | Pin the notebook over every other window — **Window → Always on Top** (`⌘⌥T`), remembered across launches. |
| 🛟 **Automatic backups** | Notebooks are snapshotted hourly (and at every launch), and closing a notebook tab moves it to a trash folder instead of deleting it. **File → Open Backups Folder** takes you there. |
| 🔎 **Find & Replace** | `⌘F` / `⌘⌥F` powered by CodeMirror's search. |
| 📄 **Export as PDF** | `⌘⌥P` renders the note — images, checkboxes, tables and all — into a clean print-styled PDF. |
| 🔠 **Toolbar & shortcuts** | Bold, italic, code, links, images, headings, lists, checkboxes & blockquotes — one click on the toolbar or one keystroke away. |
| 📊 **Live status bar** | Line/column, selection length, word count & character count. |

## 🛠️ Develop

```bash
npm install     # first time
npm start       # bundle the renderer + launch
```

Live-rebuild the renderer while hacking:

```bash
npm run watch   # esbuild --watch  (terminal 1)
npx electron .  # (terminal 2)
```

## 📦 Build the app

```bash
npm run dist
```

Outputs to `release/`:

- 🍎 `Buffer.app` — the runnable app (`release/mac-arm64/`)
- 💽 `Buffer-<version>-arm64.dmg` — drag-to-install disk image
- 🗜️ `Buffer-<version>-arm64-mac.zip` — zipped app

Built for Apple Silicon (arm64). The app icon is generated into
`build/icon.icns` and embedded automatically.

## 📁 Where your notes live

Every notebook tab is a plain Markdown file:

```
~/Library/Application Support/Buffer/notebooks/*.md
```

(and the tab layout lives next to them in `session.json` — a pre-tabs
`scratch.md` is migrated automatically on first launch). Back them up,
`grep` them, symlink the folder into iCloud/Dropbox — it's just Markdown.
Notebook tabs autosave ~400 ms after you stop typing (and once more on
close), so they survive quits without a save.

## ⌨️ Keyboard shortcuts

| Action | Shortcut | | Action | Shortcut |
|---|---|---|---|---|
| New Tab | `⌘T` | | Toggle Preview | `⌘⇧P` |
| Open | `⌘O` | | Editor only | `⌘⇧E` |
| Save (export) | `⌘S` | | Preview only | `⌘⇧R` |
| Save As | `⌘⇧S` | | Bold / Italic | `⌘B` / `⌘I` |
| Find | `⌘F` | | Inline Code / Link | `⌘K` / `⌘⇧K` |
| Replace | `⌘⌥F` | | Heading 1–3 | `⌘⌥1` · `⌘⌥2` · `⌘⌥3` |
| Bulleted list | `⌘⇧8` | | Numbered list | `⌘⇧7` |
| Blockquote | `⌘⇧.` | | Image | `⌘⇧I` |
| Table | `⌘⇧T` | | Checkbox | `⌘⇧X` |
| Highlight | `⌘⇧H` | | Split View | `⌘⇧D` |
| Close Tab | `⌘W` | | Go to Tab 1–9 | `⌘1`–`⌘9` (`⌘9` = last) |
| Export as PDF | `⌘⌥P` | | Always on Top | `⌘⌥T` |
| Toggle Outline | `⌘⇧O` | | Rename Tab | double-click the tab |

## 🧱 How it's built

| File | Role |
|------|------|
| `main.js` | Electron main — windows, native menu, file I/O & notebook persistence |
| `preload.js` | `contextBridge` API exposed to the renderer |
| `src/renderer.js` | CodeMirror editor, live preview, status bar, formatting, autosave |
| `quick.html` · `quick.js` · `quick-preload.js` | The menu bar's quick-capture panel — its own tiny window, with its own five-call API |
| `build.js` | esbuild config that bundles the renderer into `dist/` |
| `index.html` · `styles.css` | App shell + theming |

**Stack:** Electron · CodeMirror 6 · markdown-it · esbuild · electron-builder

## 🗺️ Roadmap

- [x] Perpetual auto-saved notebook
- [x] Live preview toggle
- [x] Packaged `.app` / `.dmg` with a custom icon
- [x] **Tabs** — notebook tabs and file tabs, restored on relaunch
- [x] **Checkboxes** — live task lists you can tick right in the preview
- [x] **Images** — drag & drop / paste, stored in a sidecar assets folder
- [x] **Open With…** — double-click `.md` files in Finder
- [x] **Backups** — hourly snapshots + trash instead of delete for closed notebooks
- [x] **Export to PDF** — print-quality export of the rendered note
- [x] **Menu bar icon** — Buffer stays running with the window closed; one click brings it back
- [x] **Window memory** — reopens at the position and size you left it
- [x] **Always on Top** — pin the notebook above every other window
- [x] **Highlights** — `==text==` Bear-style highlight markup
- [x] **Outline sidebar** — heading structure at a glance, click to jump
- [x] **New note from clipboard** — the clipboard becomes a fresh tab in one click
- [x] **Quick capture** — "Add to" any open tab from the menu bar, without leaving what you're in
- [x] **Nameable tabs** — rename a tab from its right-click menu; file tabs rename the file
- [x] **Themes** — a theme is a block of variables plus an attribute
- [x] **Paper** and **Slate** — a ruled notebook and its inverse, written by hand and in chalk
- [ ] More themes on the same footing (a typewriter page, a terminal)
- [ ] Optional custom notebook location (iCloud/Dropbox sync)
- [ ] Export to HTML

## 🔢 Versioning

Buffer follows [semver](https://semver.org). Every PR bumps the version in `package.json`
and adds a [CHANGELOG](CHANGELOG.md) entry — minor for features, patch for fixes. The
running version is always in **Buffer → About Buffer**.

## 📄 License

[MIT](https://alco.mit-license.org) © [Ricardo Alcocer](https://github.com/ricardoalcocer)

<div align="center"><sub>Built with ☕ and Markdown, during a roadtrip through Park City, Bryce Canyon, Lone Rock and Mesa Verde 🏜️</sub></div>
