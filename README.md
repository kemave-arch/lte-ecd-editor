# LTE ECD Editor

An electrical diagram editor that runs entirely in the browser. It has no server, no accounts, and no third-party
services. Diagrams are saved automatically in the browser's IndexedDB.

## Run it

The app is plain static files. Serve the folder with any web server and open it. It does not work as a `file://` page,
because browsers block the files it loads there.

```bash
python3 -m http.server 8080
```

Then open http://localhost:8080/.

To host it for the team, copy the folder to any static web host or internal web server. Nothing needs to be built.

## What it does

- **Electrical symbols:** 527 IEC/ANSI symbols in 24 libraries, plus parametric switching devices (breakers,
  fuses, disconnectors, isolators, contacts, selector switches, timers). The shape search finds them too.
- **Autosave:** every change is stored about a second later. The status in the menu bar shows "All changes saved".
- **My diagrams** (File → Open): open, rename, duplicate, delete, search, and see each diagram's version history.
  The last 10 versions are kept, and restoring one keeps the current version.
- **Files:** File → Open from computer opens `.xml` and `.drawio` files (draw.io files, plain or compressed, first page),
  and File → Import adds a file's contents to the open diagram.
- **Export:** PNG, JPG, PDF, SVG and XML, all made in the browser.
- **Backup:** My diagrams → Back up all diagrams downloads one `.json` file, and Restore from backup loads it back. This is
  how diagrams move to another computer or browser, or get shared with a teammate.

## Where diagrams live

Each person's diagrams stay in their own browser profile, on their own computer. Clearing site data in the browser
deletes them, so make backups. The app asks the browser to protect its storage from automatic clean-up. The footer of
My diagrams shows whether the browser agreed.

## Project layout

| Path | What |
| --- | --- |
| `index.html` | Entry page. Sets paths and loads the scripts. |
| `src/lteApp.js` | The app: storage, dialogs, palettes, export, menus. |
| `src/lteStore.js` | IndexedDB storage: diagrams, version history, backup, migration. |
| `src/lte.css` | Styles for the app's own dialogs. |
| `assets/` | Logo and favicon. |
| `stencils/` | Symbol libraries (XML). |
| `vendor/` | Open-source libraries. See `THIRD_PARTY_NOTICES.md`. |

## Licenses

LTE ECD Editor's own code: no license chosen yet. The bundled open-source parts keep their licenses. See
`THIRD_PARTY_NOTICES.md` and `LICENSES/`. Keep both with every copy of the app.
