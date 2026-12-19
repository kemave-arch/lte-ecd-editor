# Third-party notices

LTE ECD Editor's own code is in `src/`, `assets/`, `tools/`, `stencils/lte/` and `index.html`. Everything below was written by others
and is included under its own license. Keep this file, and the files in `LICENSES/`, with every copy of the app.

## mxGraph 4.2.2 and its grapheditor example

- Files: `vendor/mxgraph/` and `vendor/grapheditor/` (except the libraries listed further down)
- Source: https://github.com/jgraph/mxgraph (commit ff141aab)
- Copyright (c) 2006-2020, JGraph Ltd. Copyright (c) 2006-2020, Gaudenz Alder
- License: Apache License 2.0. See `LICENSES/mxgraph-LICENSE.txt`
- Also: `stencils/basic.xml`, `stencils/arrows.xml`, `stencils/flowchart.xml`, `stencils/bpmn.xml`, `stencils/clipart/Gear_128x128.png`
- Changes made for LTE ECD Editor:
  - `vendor/grapheditor/js/Sidebar.js`: the sample "Link" shape in the Misc palette points to
    `https://example.com` instead of the draw.io website.
  - Saving, opening, exporting, the sidebar setup, menus and the About box are replaced at run time by
    `src/lteApp.js`. The vendor files are otherwise unchanged.

## draw.io electrical symbols

- Files: `stencils/electrical/*.xml` (24 libraries, 527 symbols) and `vendor/drawio/mxElectrical.js`
- Source: https://github.com/jgraph/drawio, tag `v24.0.0`, `src/main/webapp/stencils/electrical/` and
  `src/main/webapp/shapes/mxElectrical.js`
- Copyright (c) JGraph Holdings Ltd, draw.io AG
- License: Apache License 2.0. See `LICENSES/drawio-LICENSE.txt`
- Unchanged. The sidebar palettes that list them (titles, order, "Switching devices") are LTE ECD Editor's own.

## Libraries bundled with the grapheditor

| File | Library | License |
| --- | --- | --- |
| `vendor/grapheditor/deflate/pako.min.js` | pako, by Vitaly Puzrin and Andrei Tuputcyn | MIT. See `LICENSES/pako-MIT.txt` |
| `vendor/grapheditor/sanitizer/sanitizer.min.js` | Google Caja HTML sanitizer (modified by JGraph, as noted in the file) | Apache License 2.0 |
| `vendor/grapheditor/jscolor/` | jscolor 1.3.13, by Jan Odvarko | GNU LGPL 3.0 (text with the GPL 3.0 it builds on: `LICENSES/jscolor-LGPL-3.0.txt`). It ships as separate, unmodified files, so it can be replaced. |
| `vendor/grapheditor/deflate/base64.js` | Base64 encoder/decoder from webtoolkit.info | Published for free use by webtoolkit.info. See the file header. |

Before distributing outside the team: consider replacing `base64.js` with the browser's built-in `atob`/`btoa`, and
choose a license for LTE ECD Editor's own code.
