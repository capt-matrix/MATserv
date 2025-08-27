 # Matricess File Server

Lightweight, read‑only file browser you can run locally or share over the internet. Built with a tiny Node.js backend and a vanilla JS single‑page frontend.

## Highlights
- Fast, infinite‑scroll grid with keyboard navigation
- Multi‑select with on‑the‑fly ZIP downloads
- Image thumbnails generated server‑side and cached under `.thumbnails/`
- Scoped search (Here vs Root) with macOS‑style UX (Enter to run, Esc to clear)
- Breadcrumbs with truncated root name for long folders
- Info panel with type labels and live folder sizes
- Hidden files/folders (starting with `.` or `$`) are filtered and blocked
- Clean dark UI with consistent icons and helpful overlays (Help, About)

## Architecture
- Backend: `server.js` (Node http). Serves static files and exposes read‑only REST endpoints. Protects against path traversal and filters hidden items.
- Frontend: `index.html`, `styles.css`, `app.js`. Vanilla SPA handling navigation, selection, search, previews, keyboard shortcuts, and downloads.
- Thumbnails: `/api/thumb` generates JPEG thumbs via `sharp`, cached as `CONTENT_ROOT/.thumbnails/...`. Reused on subsequent requests.
- Runner utilities: `check.mjs` (preflight checks) and `run.mjs` (guided runner + optional public tunnel via LocalXpose CLI).

## Requirements
- Node.js 16+
- macOS/Windows/Linux
- npm to install dependencies
- Optional: LocalXpose CLI (`loclx`) if you want a public tunnel

## Setup
1) Install dependencies
- From the project folder, install npm packages (includes `archiver` and `sharp`).

2) (Optional) Verify environment
- Run the preflight checker to confirm Node version, modules, tunnel CLI, default content root, and port 5180 availability.

## Running
Two ways to run:

1) Local only (no tunnel)
- Start the server. It defaults to port 5180 and serves the repo root UI; content root defaults to `icons/` unless overridden.
- Options:
  - Change port with `PORT=XXXX`
  - Choose content root with `--root <path>` (or env `ROOT`, `CONTENT_DIR`, `CONTENT_ROOT`)

2) Guided runner with optional tunnel
- Launch the interactive runner. It will:
  - Prompt for the content root
  - Prompt for a custom server name (used in the page title)
  - Optionally enable password protection on the public tunnel
  - Start the server and the LocalXpose tunnel
  - Copy the public HTTPS URL to your clipboard and open it in your browser

Notes
- Default port: 5180
- Default content root: `icons/`
- Thumbnails are cached under `CONTENT_ROOT/.thumbnails/` and may be deleted safely; the runner will clean them on exit for the chosen root.

## Keyboard Shortcuts
- Space — Peek preview
- Enter — Open folder / preview file
- Backspace — Up one level
- ←/→/↑/↓ — Navigate
- S / D — Select / Deselect
- Shift + A — Select all (here)
- Shift + D — Deselect current folder
- Alt + Shift + D — Clear all selections
- I — Toggle info panel
- H — Toggle selection sidebar
- ⌘/Ctrl + K — Focus search (Enter to run, Esc to clear)
- Esc — Close preview/help
- ? — Show help

## Search
- Scope: "Here" searches the current folder only; "Root" searches the entire content tree.
- Enter runs the search; Esc clears. The scope dropdown only shows when there’s a query.

## API (read‑only)
- GET `/api/list?path=/&page=0&pageSize=200&sort=name-asc|type-asc|size-desc|date-desc`
  - Lists folder items (folders first). Hidden items are excluded.
  - Returns: `{ path, parent, items:[{ name, path, type, size, mtimeMs, ext, mime }], hasMore }`
- GET `/api/file?path=/path/to/file` — Streams a file; supports Range for media.
- GET `/api/thumb?path=/path/to/image` — Returns cached/generate JPEG thumbnail for images.
- GET `/api/search?q=term&scope=here|root&path=/current` — Search with scope.
- GET `/api/meta` — `{ host, user, rootName, serverName }` for dynamic page title and UI.
- GET `/api/size?paths=/a&paths=/b` — Returns `{ items:[{path,size}], total }` for live folder sizes.
- GET `/api/zip?paths=/a&paths=/b` — Streams a zip containing selected items.

## Configuration
- Port: env `PORT` (default 5180)
- Content root: CLI `--root`, or env `ROOT`/`CONTENT_DIR`/`CONTENT_ROOT`
- Accent color: CSS var `--accent` in `styles.css` (default `#41187a`)
- Title: server sets `serverName` via env `SERVER_NAME` (used by the frontend)

## Security
- Read‑only: no write/rename/delete endpoints
- Hidden policy: names starting with `.` or `$` are ignored/blocked across list, file, search, size, and zip
- Path safety: all paths are resolved under the chosen content root and validated

## Project Layout
- `index.html` — UI shell (topbar, grid, overlays)
- `styles.css` — Dark theme + layout (grid/list, overlays, responsive)
- `app.js` — SPA logic: navigation, selection, search, previews, downloads
- `server.js` — Static frontend + REST API, secure path handling, zip, thumbs
- `icons/` — Type/folder icons used throughout the UI
- `check.mjs` — Preflight checks (Node, deps, tunnel CLI, content root, port)
- `run.mjs` — Interactive runner with optional LocalXpose tunnel and cleanup
- `node_modules/`, `package.json`, `package-lock.json` — Dependencies

## Connect with Author
-  **Email**: c.mctrix@gmail.com 
-  **GitHub**: [@capt-matrix](https://github.com/capt-matrix) 
-  **CodePen**: [@captain_matrix](https://codepen.io/captain_matrix) 
-  **Telegram**: [@capt_matrix](https://www.t.me/capt_matrix) 
-  **Instagram**: [@captain_matrix](https://www.instagram.com/captain_matrix/) 

## Troubleshooting
- Port in use: change `PORT` or stop the conflicting service
- Thumbnails fail: ensure `sharp` installed (reinstall deps); verify `.thumbnails/` is writable
- Tunnel not working: ensure `loclx` is installed and logged in (runner will prompt); verify outbound connectivity
- Missing icons: confirm `icons/` folder exists in the project root

## License
MIT (or your choice). Add a LICENSE file if you need formal terms.
