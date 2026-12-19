# LTE ECD Editor — features

Status of each feature. "Phase" points to [PLAN.md](PLAN.md).

## Done

| Feature | Notes |
| --- | --- |
| Diagram editor | Shapes, connectors, text, layers, grid, zoom, undo/redo, copy/paste, align, group, find shapes. |
| Electrical symbol libraries | 527 IEC/ANSI symbols in 24 libraries, plus 18 parametric switching devices. |
| Control panel (IEC) symbols | 49 of our own: AC/DC sources and `~`/`=` marks, 3PH/1PH supplies, main supply terminals (L1 L2 L3 N PE, 24 V DC), contactors, MCCB/MCB, motor protection breakers, overload relays, switch disconnector with fuses, NO/NC/changeover contacts, pushbuttons, E-stop, selector switch, coils, on-delay and off-delay timer relays, lamps, heater, 3~ motor, terminals, terminal strip, cable, off-sheet connector, VFD, AC/DC power supply, SSR, phase monitoring relay, SPD, PLC CPU, DI/DO/AI/AO modules, Ethernet switch. Terminals are named connection points (A1, 13, L1, U1 …). |
| Ratings | Ratings tab in the right-hand panel, or right-click → Ratings…: tag, description, voltage, frequency, phases, current, power, setting, coil voltage, breaking capacity, manufacturer, part number. Shown next to the symbol, saved in the diagram. |
| Bill of materials | File → Bill of materials…: tags, description, symbol, ratings, manufacturer, part number, quantity. Groups identical parts. Export Excel (.xlsx) or CSV, copy, insert as a table on the drawing, click a row to find its parts. Symbols can be left out in Ratings. |
| Automatic tags | New, pasted or duplicated symbols get the next free tag (-K2, -X1:3 …). Contacts keep their device's tag and follow it when copied with it. Extras → Renumber tags (column by column, one undo step). Can be turned off in Extras. |
| Sheet frame and title block | Extras → Sheet frame and title block…: A4–A0, portrait or landscape, zone markers (1, 2 … across, A, B … down), title block (company, project, customer, drawing title and number, revision, sheet, date, drawn, checked, approved). Sets the page size. Locked; double-click the title block to edit. |
| Sheets | Tabs under the drawing; + adds a sheet with the same frame; rename, duplicate, move, delete. Automatic sheet number in the title block (3 / 74). Tags, Renumber tags and the BOM (with a Sheet column) cover all sheets. PDF export of all sheets. Stored as a draw.io multi-page file. |
| Cross-references | A coil lists its contacts with sheet/zone (NO 2/3B); each contact shows where its coil is (→ 1/2D). Linked by tag across sheets, always current, shown in exports. Extras → Cross-references turns them off. |
| Wire and potential numbers | Extras → Number wires: nets traced through terminals and junctions; supply potentials (L1 … PE, +24V, 0V) named, other nets numbered sheet.n. Stored, so existing numbers stay; Renumber all wires starts over. Shorts between potentials reported. |
| Off-sheet connectors | Control panel (IEC) → Off-sheet connector. Connectors with the same name are one wire: each shows where the others are (→ 2/3A); wire numbers, potentials and the simulator carry across sheets. Not in the BOM, no automatic tag. |
| Contents sheet | File → Contents sheet: a first sheet with a table of every sheet (number, name, drawing title and number, revision, date from the title block). Run again to update it. |
| Cable list | Control panel (IEC) → Cable, drawn across the wires it carries. Ratings for a cable: type, cores × cross-section, voltage, length, from, to. File → Cable list…: one row per cable with the wire numbers drawn through it; Excel, CSV, copy, insert table. |
| Terminal plan | File → Terminal plan…: strip, terminal, wire numbers, connected to, sheet. Excel, CSV, copy, insert table. |
| Legend sheet | File → Legend sheet: a new sheet with every kind of symbol used, drawn, with its name. |
| Circuit simulator | Extras → Simulate…: a checklist of what can be simulated, then click pushbuttons (held while the mouse is down), E-stops, switches, breakers, fuses and overloads. Coils pull in, contacts change over, on-/off-delay timer relays switch after their set time, motors run, lamps light; live wires turn red, return wires blue, closed contacts green. Reports shorts and circuits that never settle. Symbols it can't simulate are faded. Runs in the browser and never changes the diagram. |
| Read-only mode | View → Read-only: panels and the Edit/Arrange/Extras menus hidden, drag to pan, nothing can change; Edit button to go back. View → Open diagrams read-only opens every diagram this way first. |
| Measure | View → Measure: drag to measure in mm (with the horizontal and vertical parts); Shift for 0/45/90°, Alt to ignore the grid, Esc to stop. |
| Simple mode | View → Simple mode: only the Switching devices and Control panel (IEC) palettes (search still finds everything). Remembered in this browser. |
| Autosave in the browser | IndexedDB, about a second after each change. |
| My diagrams | Open, rename, duplicate, delete, search, thumbnails. |
| Version history | Last 10 versions per diagram; restoring keeps the current one. |
| Backup and restore | All diagrams in one `.json` file. Moves diagrams between computers and teammates. |
| Open and import | `.xml` and `.drawio` files (plain or compressed, all pages). Import adds a file's first page to the open sheet. |
| Export | PNG, JPG, PDF, SVG, XML, made in the browser. Print. |
| Offline and private | No server, no accounts, no analytics, no external requests. |
| Live site | GitHub Pages: https://kemave-arch.github.io/lte-ecd-editor/ |

## Planned

| Feature | Phase | What it does |
| --- | --- | --- |
| Symbols from our ECDs | ongoing | Compare our drawings' symbols (e.g. LCP-EX-0101) with the library and add what is missing. Needs the PDF uploaded to this session. |
| Edit connection points | later | Add, move or delete a symbol's connection points. |
| Units and ruler | later | mm/cm/in display in the format panel, ruler around the sheet. |
| Team sharing without accounts | later | For example a shared network folder or a small team server. To be decided. |

## Not planned

AI text-to-diagram, AI image or PDF import, user accounts, cloud storage on third-party services (e.g. Supabase),
analytics or tracking, ads.
