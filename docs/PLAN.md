# LTE ECD Editor — plan

Feature list and status: [FEATURES.md](FEATURES.md).

## Ground rules

- **Our own work.** LTE ECD Editor is built from open-source parts (mxGraph, draw.io stencils; see
  `THIRD_PARTY_NOTICES.md`) and our own code. Another product may be used as a checklist of feature *names* only. Its
  code, symbols, texts, templates and branding are never copied, and the app never calls its servers.
- **Offline first.** Everything runs in the browser. Diagrams live in IndexedDB. No accounts, no third-party services,
  no external assets (Lucide or Tailwind would be the only exceptions, and only if used).
- **Standards.** Symbols follow IEC 60617 and device letter codes follow IEC 81346 (-Q, -K, -F, -S, -X, -M, -U, -G …).
- **Every change is checked** in a headless browser (load, save, reload, export, no errors, no external requests)
  before it is pushed. Pushing to `main` updates the live site.

## Phase 1 — data on symbols (done)

1. **Bill of materials** — done.
   - Reads the open diagram: every vertex whose value carries Ratings (tag, description, ratings, manufacturer, part
     number). Symbols without data are listed by shape name, so nothing is silently dropped.
   - Groups by manufacturer + part number (or by symbol + ratings when there is no part number), with quantity and the
     list of tags (`-K1, -K2, -K5`).
   - Dialog (File → Bill of materials…) with the table, sort and filter. Export Excel (.xlsx) and CSV, copy to clipboard,
     insert as a table on the sheet.
   - Done when: a test diagram with 10 symbols gives the expected rows, the CSV opens in Excel with correct columns
     and UTF-8 text, and the inserted table survives save and reload.
2. **Auto tags** — done: a new symbol gets the next free tag of its letter code. "Renumber tags" goes left to right, top to
   bottom. Done when inserting three contactors gives -K1, -K2, -K3 and renumbering is one undo step.
3. **Sheet frame and title block** — done: frames A4–A0 landscape, 10 mm border, zone markers, title block fields stored like
   Ratings and edited in a dialog. Exports and prints at the right size.
4. **Ratings in the format panel** — done: a Ratings tab next to Style/Text/Arrange.

## Phase 2 — ECD projects (mostly done; leftovers below)

1. **Multi-sheet projects** — done: sheet tabs, sheet numbers in the title block, BOM and tags across sheets, PDF of all
   sheets, draw.io multi-page files open and save. Contents sheet done (File → Contents sheet).
2. **Cross-references** — done: contact mirror on the coil (kind and sheet/zone of each contact), coil location on each
   contact. Off-sheet connectors done: same name = same wire; each shows where the others are, and wire numbers, potentials and the simulator follow them.
3. **Wire and potential numbers** — done: nets traced through named terminals, terminal blocks and junctions; potentials
   from supply terminals; sheet.n numbers kept once given; shorts between potentials reported. The same net tracing will
   drive the simulator.
4. **Reports** — terminal plan and legend sheet done. A cable list is still to do (needs cables as objects).

## Phase 3 — circuit simulator (done)

Simulates control circuits made from the Control panel (IEC) symbols. Done: Extras → Simulate… shows the checklist,
then runs the circuit in the browser. Tested with a start/stop circuit (holding contact, overload contact, E-stop,
restart after reset), a 3-phase motor behind the contactor, a lamp on a second contact, and a coil that switches
itself off (reported as never settling). Timers are not simulated yet.

What was planned:

- **Model:** wires and named terminals form a netlist. Each symbol has a simulation role from its shape: source
  (AC/DC source, supply, supply terminals, PSU outputs), switch (breaker, disconnector, fuse), contact (NO, NC,
  changeover, linked to a coil by tag), actuator (pushbutton momentary, E-stop and selector latching), load (coil,
  lamp, heater, motor).
- **Solver:** join nets through closed contacts. A load is energised when it bridges a live potential and its return
  (L–N, +24V–0V). Energised coils change their contacts. Repeat until nothing changes, and report a circuit that keeps
  flipping (e.g. a contact that switches its own coil off) instead of looping forever.
- **Interface:** Simulate mode (Extras → Simulate…). Click a pushbutton to press it while the mouse is held, click a switch or
  E-stop to toggle it. Live wires turn red, energised coils and lamps light up. A step log lists what changed. Leaving
  the mode restores the diagram exactly as it was; simulation never edits the diagram.
- **Simulation checklist:** before starting, list the diagram's symbols that can be simulated and those that can't
  (unknown shapes, contacts whose tag matches no coil, loose wire ends). Symbols that can't be simulated are greyed out
  during simulation.
- **Runs in the browser:** the circuit never leaves the computer. (A reference simulator we looked at sends the circuit to
  its server and shows back a picture; ours stays offline and interactive.)
- **Not covered:** current, voltage drop, timing other than simple on/off-delay timers, power electronics (VFD, SSR
  internals). These are drawn as blocks with defined inputs and outputs.
- Done when: a start/stop circuit with a holding contact, an overload contact and an E-stop behaves correctly in a
  test, including restart after an E-stop reset.

## Next

- **Phase 2 leftover:** cable list (needs cables as objects).
- **Simulator extras:** on-delay/off-delay timer symbols, PLC I/O as inputs and outputs that can be forced by hand.

## Ongoing

- **Symbols from our ECDs:** compare LCP-EX-0101 (and the other sheets in the shared Drive folder) with the library.
  The PDF is 13 MB, over the Drive connector's limit, so it needs uploading to the session (or just its legend and a
  few schematic pages). Missing symbols are drawn as our own in `tools/make_control_stencils.py`.
- **Licenses:** add the MIT (pako) and LGPL (jscolor) texts to `LICENSES/`, and choose a license for our own code
  before sharing the app outside the team.

## Later

Edit connection points, units and ruler, measure tool, read-only view mode, a simple mode that hides drawing tools
the team doesn't need, and a way to share diagrams in the team without accounts (shared folder or small team server).
