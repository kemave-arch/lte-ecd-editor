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
- **Control panel (IEC):** 49 of our own IEC 60617-style symbols for panel schematics: AC/DC sources and the `~`/`=`
  marks, 3PH/1PH supply feeds and main supply terminals (L1 L2 L3 N PE, 24 V DC), contactors, MCCB/MCB, motor protection
  breakers, overload relays, switch disconnector with fuses, NO/NC/changeover contacts, pushbuttons, E-stop, coils, on-/off-delay timer relays,
  lamps, heater, 3~ motor, terminals, cable, off-sheet connector, VFD, AC/DC power supply, SSR, phase monitoring relay, SPD, PLC CPU and I/O modules,
  Ethernet switch. Every terminal is a connection point named like the device terminal (A1, 13, L1, U1 ...).
- **Ratings:** select a symbol and open the Ratings tab of the right-hand panel (or right-click → Ratings…) to set its tag, description, voltage, frequency, phases, current,
  power, setting, coil voltage, breaking capacity, manufacturer and part number. The filled-in ratings show next to the
  symbol and are saved in the diagram.
- **Bill of materials:** File → Bill of materials… lists every electrical symbol and every shape with a tag or part
  number: tags, description, symbol, ratings, manufacturer, part number and quantity. Identical parts are grouped.
  Export to Excel (.xlsx) or CSV, copy into a spreadsheet, or insert the list as a table on the drawing. Click a row to
  find its parts in the diagram. Untick "Include in the bill of materials" in Ratings to leave a symbol out.
- **Automatic tags:** a new, pasted or duplicated symbol whose tag is already used gets the next free one (-K1, -K2 …;
  terminals -X1:1, -X1:2 …). Contacts keep the tag of their device, and a copied coil takes its contacts along to the new
  tag. Extras → Renumber tags numbers everything from 1, column by column. Extras → Automatic tags turns it off.
- **Sheet frame and title block:** Extras → Sheet frame and title block… adds an A4–A0 frame (portrait or landscape)
  with zone markers and a title block: company, project, customer, drawing title and number, revision, sheet, date,
  drawn, checked, approved. The page is set to the same size. The frame is locked, so Select All and Delete leave it
  alone. Double-click the title block to edit it or remove the frame.
- **Sheets:** a diagram can have many sheets, shown as tabs under the drawing. + adds a sheet with the same frame and
  title block. Double-click a tab to rename it; right-click for duplicate, move and delete. Leave "Sheet" empty in the
  title block to number sheets automatically (3 / 74). Tags, Renumber tags and the bill of materials cover all sheets.
  PDF export can put every sheet on its own page. Multi-page draw.io files open with all their pages.
- **Cross-references:** a coil lists where its contacts are (NO 2/3B: sheet 2, zone 3B of the frame) and each contact
  shows where its coil is (→ 1/2D). They follow the tag, on any sheet, update as you move things, and appear in exports.
  Extras → Cross-references turns them off.
- **Wire numbers:** Extras → Number wires follows every connection (through terminals and wire junctions). Wires fed by
  a supply terminal take its potential (L1, L2, L3, N, PE, L, +24V, 0V); the others get sheet.number (1.1, 1.2 …).
  Numbers are stored, so running it again only numbers new wires; Renumber all wires starts over. A wire that joins
  two potentials (a short) is reported.
- **Off-sheet connectors:** when a wire continues on another sheet, end it with an Off-sheet connector and give the
  connector on the other sheet the same name (its tag). Each connector shows where the others are (→ 2/3A). Wire
  numbers, potentials and the simulator treat them as one wire.
- **Contents sheet:** File → Contents sheet adds a first sheet with a table of all sheets (number, name, drawing title
  and number, revision, date from each title block). Run it again after adding sheets to update the table.
- **Cable list:** draw a Cable (Control panel (IEC)) across the wires it carries and fill in its type, cores ×
  cross-section, voltage, length, from and to in Ratings (a cable shows those fields instead of device ratings).
  File → Cable list… lists every cable with the wire numbers drawn through it, with Excel, CSV, copy and insert-table.
- **Terminal plan:** File → Terminal plan… lists every terminal (strip, terminal, wire numbers, what it connects to,
  sheet), with the same Excel, CSV, copy and insert-table choices as the bill of materials.
- **Legend sheet:** File → Legend sheet adds a sheet named Legend that shows every kind of electrical symbol used, drawn,
  with its name.
- **Circuit simulator:** Extras → Simulate… first lists what can be simulated, the supplies it found, and anything it
  can't simulate (faded during the simulation), contacts without a coil and loose wire ends. Then click the diagram:
  a pushbutton is pressed while the mouse button is held; E-stops, selector switches, breakers, fuses and overload
  relays toggle. Coils pull in and their contacts (linked by tag, on any sheet) change over, 3~ motors run when they
  get three phases, lamps light, and timer relays switch after the time in their Setting (5 s, 500 ms, 2 min). Live wires turn red, return wires blue, closed contacts green, and a log shows what
  changed. Shorts and circuits that never settle are reported. Reset puts everything back to its start position; Stop
  leaves the mode. It runs in the browser and never changes the diagram.
- **Read-only and simple mode:** View → Read-only shows the diagram without panels or editing (drag to move around;
  Edit goes back). View → Open diagrams read-only makes that the way every diagram opens. View → Simple mode keeps only
  the Switching devices and Control panel (IEC) palettes; the search still finds every symbol.
- **Measure:** View → Measure, then drag on the drawing: the distance shows in mm with its horizontal and vertical
  parts. Shift keeps the line at 0/45/90°, Alt ignores the grid, Esc stops.
- **Autosave:** every change is stored about a second later. The status in the menu bar shows "All changes saved".
- **My diagrams** (File → Open): open, rename, duplicate, delete, search, and see each diagram's version history.
  The last 10 versions are kept, and restoring one keeps the current version.
- **Files:** File → Open from computer opens `.xml` and `.drawio` files (draw.io files, plain or compressed, all pages),
  and File → Import adds a file's contents (its first page) to the open sheet.
- **Export:** PNG, JPG, PDF, SVG and XML, all made in the browser.
- **Backup:** My diagrams → Back up all diagrams downloads one `.json` file, and Restore from backup loads it back. This is
  how diagrams move to another computer or browser, or get shared with a teammate.

## Roadmap

See [docs/FEATURES.md](docs/FEATURES.md) for what is done and planned, and [docs/PLAN.md](docs/PLAN.md) for the plan.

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
| `stencils/` | Symbol libraries (XML). `stencils/lte/` holds our own. |
| `tools/make_control_stencils.py` | Generates `stencils/lte/control.xml`. Edit it and run it to change our symbols. |
| `vendor/` | Open-source libraries. See `THIRD_PARTY_NOTICES.md`. |

## Licenses

LTE ECD Editor's own code: no license chosen yet. The bundled open-source parts keep their licenses. See
`THIRD_PARTY_NOTICES.md` and `LICENSES/`. Keep both with every copy of the app.
