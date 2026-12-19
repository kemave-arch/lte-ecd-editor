/**
 * LTE ECD Editor — application layer.
 *
 * Built on the open-source mxGraph grapheditor (Apache 2.0). This file replaces everything in the grapheditor that
 * talked to a server, so the app runs from static files alone:
 *   - diagrams are saved in the browser (IndexedDB, see lteStore.js), automatically, with version history;
 *   - "My diagrams" lists, opens, renames, duplicates and deletes them, and backs them all up to one file;
 *   - files from the computer (.xml, .drawio) are opened and imported in the browser;
 *   - export to PNG, JPG, PDF, SVG and XML happens in the browser;
 *   - the sidebar holds electrical symbol libraries.
 */
(function (global)
{
	'use strict';

	var VERSION = '0.2.0';
	var APP_NAME = 'LTE ECD Editor';
	var LAST_KEY = 'lte-last-diagram';
	var AUTOSAVE_DELAY = 1000;
	var THUMB_SIZE = 240;
	var UNTITLED = 'Untitled diagram';

	// Labels for actions and menus (mxResources keys). English for every UI language for now.
	var RESOURCES = [
		'myDiagrams=My diagrams',
		'lteBackup=Back up all diagrams',
		'lteRestore=Restore from backup',
		'lteRatings=Ratings',
		'lteBom=Bill of materials',
		'lteTerminalPlan=Terminal plan',
		'lteCableList=Cable list',
		'lteLegend=Legend sheet',
		'lteAutoTags=Automatic tags',
		'lteSheet=Sheet frame and title block',
		'lteRenumberTags=Renumber tags',
		'lteXref=Cross-references',
		'lteNumberWires=Number wires',
		'lteSimulate=Simulate',
		'lteReadOnly=Read-only',
		'lteReadOnlyOnOpen=Open diagrams read-only',
		'lteSimpleMode=Simple mode',
		'lteMeasure=Measure',
		'lteContents=Contents sheet',
		'lteRenumberWires=Renumber all wires',
		'lteOpenFile=Open from computer',
		'lteNewDiagram=New diagram',
		'lteAbout=About LTE ECD Editor',
		'lteAllSaved=All changes saved',
		'lteSaving=Saving',
		'lteNotSaved=Could not save'
	].join('\n');

	// ------------------------------------------------------------------ small helpers

	function el(tag, attrs, children)
	{
		var e = document.createElement(tag);

		if (attrs != null)
		{
			Object.keys(attrs).forEach(function (k)
			{
				if (k === 'text') e.textContent = attrs[k];
				else if (k === 'className') e.className = attrs[k];
				else if (k.indexOf('on') === 0 && typeof attrs[k] === 'function') e.addEventListener(k.substring(2), attrs[k]);
				else if (attrs[k] != null) e.setAttribute(k, attrs[k]);
			});
		}

		(children || []).forEach(function (c)
		{
			if (c != null) e.appendChild((typeof c === 'string') ? document.createTextNode(c) : c);
		});

		return e;
	}

	function formatDate(ms)
	{
		var d = new Date(ms);
		var today = new Date();
		var time = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

		return (d.toDateString() === today.toDateString()) ? 'Today ' + time :
			d.toLocaleDateString([], { year: 'numeric', month: 'short', day: 'numeric' }) + ' ' + time;
	}

	function formatSize(bytes)
	{
		if (bytes == null) return '';
		if (bytes < 1024) return bytes + ' B';
		if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';

		return (bytes / 1024 / 1024).toFixed(1) + ' MB';
	}

	function download(data, filename, mime)
	{
		var blob = (data instanceof Blob) ? data : new Blob([data], { type: mime });
		var url = URL.createObjectURL(blob);
		var a = el('a', { href: url, download: filename });
		document.body.appendChild(a);
		a.click();
		a.parentNode.removeChild(a);
		setTimeout(function () { URL.revokeObjectURL(url); }, 10000);
	}

	function pickFile(accept, fn)
	{
		var input = el('input', { type: 'file', accept: accept });
		input.style.display = 'none';
		input.addEventListener('change', function ()
		{
			var file = input.files[0];
			input.parentNode.removeChild(input);

			if (file != null)
			{
				file.text().then(function (text) { fn(text, file.name); }, function (e) { mxUtils.alert(e.message); });
			}
		});
		document.body.appendChild(input);
		input.click();
	}

	function withExtension(name, ext)
	{
		name = String(name || 'diagram').replace(/[\\/:*?"<>|]+/g, '-').trim() || 'diagram';

		return (name.toLowerCase().slice(-ext.length - 1) === '.' + ext) ? name : name.replace(/\.(xml|drawio|svg|png|jpe?g|pdf)$/i, '') + '.' + ext;
	}

	function baseName(filename)
	{
		return String(filename || '').replace(/\.(xml|drawio|svg)$/i, '') || 'Imported diagram';
	}

	function svgDataUri(svgRoot)
	{
		return 'data:image/svg+xml;base64,' + btoa(unescape(encodeURIComponent(mxUtils.getXml(svgRoot))));
	}

	/**
	 * Turns the text of a diagram file into mxGraphModel XML. Accepts a bare <mxGraphModel>, or a draw.io file
	 * (<mxfile> with plain or compressed pages; the first page is used). Throws a readable error otherwise.
	 */
	function toModelXml(text)
	{
		var sheets = parseSheets(text);

		return { xml: sheets[0].xml, pages: sheets.length };
	}

	// ------------------------------------------------------------------ sidebar: electrical libraries

	var ELEC_STYLE = ';html=1;pointerEvents=1;verticalLabelPosition=bottom;verticalAlign=top;align=center;shadow=0;dashed=0;';

	// [file in stencils/electrical, title, expanded]
	var ELECTRICAL_LIBRARIES = [
		['signal_sources', 'Sources & earthing', false],
		['electro-mechanical', 'Switches, relays & motors', false],
		['inductors', 'Inductors & transformers', false],
		['instruments', 'Meters & instruments', false],
		['transmission', 'Wiring & buses', false],
		['plc_ladder', 'PLC ladder', false],
		['resistors', 'Resistors', false],
		['capacitors', 'Capacitors', false],
		['diodes', 'Diodes', false],
		['power_semiconductors', 'Power semiconductors', false],
		['transistors', 'Transistors', false],
		['mosfets1', 'MOSFETs', false],
		['mosfets2', 'MOSFETs (alternative)', false],
		['op_amps', 'Op amps', false],
		['logic_gates', 'Logic gates', false],
		['iec_logic_gates', 'Logic gates (IEC)', false],
		['opto_electronics', 'Opto-electronics', false],
		['abstract', 'Blocks & ICs', false],
		['miscellaneous', 'Lamps, fuses, batteries & connectors', false],
		['rot_mech', 'Mechanical functions', false],
		['iec417', 'IEC 60417 symbols', false],
		['radio', 'Radio', false],
		['thermionic_devices', 'Vacuum tubes', false],
		['waveforms', 'Waveforms', false]
	];

	// Parametric switching devices (drawn in code by mxElectrical.js); elSwitchState toggles open/closed.
	var SWITCHING = [
		['circuitBreaker2;elSwitchState=on;', 75, 20, 'Circuit breaker (closed)', 'circuit breaker cb mcb'],
		['circuitBreaker2;elSwitchState=off;', 75, 20, 'Circuit breaker (open)', 'circuit breaker cb mcb'],
		['fuse2;elSwitchState=on;', 75, 20, 'Fuse switch (closed)', 'fuse'],
		['fuse2;elSwitchState=off;', 75, 20, 'Fuse switch (open)', 'fuse'],
		['switchDisconnector;elSwitchState=on;', 75, 20, 'Switch disconnector (closed)', 'switch disconnector load break'],
		['switchDisconnector;elSwitchState=off;', 75, 20, 'Switch disconnector (open)', 'switch disconnector load break'],
		['isolatorSwitch2;elSwitchState=on;', 75, 20, 'Isolator (closed)', 'isolator disconnector'],
		['isolatorSwitch2;elSwitchState=off;', 75, 20, 'Isolator (open)', 'isolator disconnector'],
		['singleSwitch;elSwitchState=on;', 75, 20, 'Switch (closed)', 'switch'],
		['singleSwitch;elSwitchState=off;', 75, 20, 'Switch (open)', 'switch'],
		['pushbutton;elSwitchState=off;', 75, 20, 'Pushbutton (make)', 'pushbutton push button start'],
		['pushbutton;elSwitchState=on;', 75, 20, 'Pushbutton (break)', 'pushbutton push button stop'],
		['changeoverContactSwitch2;elSwitchState=1;', 75, 20, 'Changeover contact', 'changeover contact'],
		['selectorSwitch3Position2;elSwitchState=1;', 75, 46, 'Selector switch (3 positions)', 'selector switch'],
		['limitSwitch2;elSwitchState=off;', 75, 19, 'Limit switch', 'limit switch'],
		['thermostat2;elSwitchState=off;', 75, 21, 'Thermostat', 'thermostat'],
		['timeDelaySwitch;elSwitchState=off;', 75, 32, 'Time delay (make)', 'time delay timer on delay'],
		['timeDelaySwitch;elSwitchState=on;', 75, 32, 'Time delay (break)', 'time delay timer off delay']
	];

	Sidebar.prototype.init = function ()
	{
		var dir = STENCIL_PATH;

		this.addSearchPalette(true);
		this.addGeneralPalette(true);

		this.addPaletteFunctions('lteSwitching', 'Switching devices', true, SWITCHING.map(mxUtils.bind(this, function (s)
		{
			return this.createVertexTemplateEntry('html=1;pointerEvents=1;aspect=fixed;shape=mxgraph.electrical.electro-mechanical.' + s[0],
				s[1], s[2], '', s[3], null, null, 'electrical ' + s[4]);
		})));

		this.addPaletteFunctions('lteControl', 'Control panel (IEC)', true, createControlEntries(this));

		ELECTRICAL_LIBRARIES.forEach(mxUtils.bind(this, function (lib)
		{
			this.setCurrentSearchEntryLibrary('electrical', lib[0]);
			this.addStencilPalette('lteElec-' + lib[0], lib[1], dir + '/electrical/' + lib[0] + '.xml', ELEC_STYLE);
		}));
		this.setCurrentSearchEntryLibrary();

		this.addMiscPalette(false);
		this.addBasicPalette(dir);
		this.setCurrentSearchEntryLibrary('arrows');
		this.addStencilPalette('arrows', mxResources.get('arrows'), dir + '/arrows.xml',
			';whiteSpace=wrap;html=1;fillColor=#ffffff;strokeColor=#000000;strokeWidth=2');
		this.setCurrentSearchEntryLibrary();
	};

	// Exported SVGs must not link to third-party sites.
	Graph.prototype.addForeignObjectWarning = function () { };

	// ------------------------------------------------------------------ menus

	var menusInit = Menus.prototype.init;

	Menus.prototype.init = function ()
	{
		menusInit.apply(this, arguments);

		this.put('file', new Menu(mxUtils.bind(this, function (menu, parent)
		{
			this.addMenuItems(menu, ['new', 'open', 'lteOpenFile', '-', 'save', 'saveAs', '-', 'import', 'export',
				'-', 'lteBom', 'lteTerminalPlan', 'lteCableList', 'lteLegend', 'lteContents', '-', 'lteBackup', 'lteRestore', '-', 'pageSetup', 'print'], parent);
		})));

		this.put('extras', new Menu(mxUtils.bind(this, function (menu, parent)
		{
			this.addMenuItems(menu, ['lteSimulate', '-', 'lteSheet', '-', 'lteAutoTags', 'lteRenumberTags', 'lteXref', '-', 'lteNumberWires', 'lteRenumberWires', '-', 'copyConnect', 'collapseExpand', '-', 'editDiagram'], parent);
		})));

		this.put('view', new Menu(mxUtils.bind(this, function (menu, parent)
		{
			this.addMenuItems(menu, ['lteReadOnly', 'lteReadOnlyOnOpen', 'lteSimpleMode', '-', 'lteMeasure', '-'].concat((this.editorUi.format != null) ? ['formatPanel'] : []).
				concat(['outline', 'layers', '-', 'pageView', 'pageScale', '-', 'scrollbars', 'tooltips', '-',
				'grid', 'guides', '-', 'connectionArrows', 'connectionPoints', '-', 'resetView', 'zoomIn', 'zoomOut'], parent));
		})));

		this.put('help', new Menu(mxUtils.bind(this, function (menu, parent)
		{
			this.addMenuItems(menu, ['help', '-', 'about'], parent);
		})));
	};

	// Right-click on a single shape: Ratings (voltage, frequency, current ...).
	var createPopupMenu = Menus.prototype.createPopupMenu;

	Menus.prototype.createPopupMenu = function (menu, cell, evt)
	{
		createPopupMenu.apply(this, arguments);

		var graph = this.editorUi.editor.graph;

		if (graph.getSelectionCount() === 1 && graph.getModel().isVertex(graph.getSelectionCell()))
		{
			this.addMenuItems(menu, ['-', 'lteRatings'], null, evt);
		}
	};

	// ------------------------------------------------------------------ storage glue

	function Session(ui)
	{
		this.ui = ui;
		this.editor = ui.editor;
		this.graph = ui.editor.graph;
		this.id = null;
		this.name = null;
		this.loading = false;
		this.timer = null;
		this.saving = null;   // Promise of the save in flight
		this.again = false;   // another change arrived while saving
		this.sheets = [{ id: sheetId(), name: 'Sheet 1', xml: null }];
		this.sheetIndex = 0;
	}

	Session.prototype.xml = function ()
	{
		this.syncSheet();

		return sheetsToXml(this.sheets);
	};

	Session.prototype.thumbnail = function ()
	{
		try
		{
			var graph = this.graph;
			var b = graph.getGraphBounds();
			var vs = graph.view.scale;

			if (b.width <= 0 || b.height <= 0) return null;

			var s = Math.min(1, THUMB_SIZE / Math.max(b.width / vs, b.height / vs));

			return svgDataUri(graph.getSvg('#ffffff', s, 4, null, null, true));
		}
		catch (e)
		{
			return null;
		}
	};

	Session.prototype.status = function (text, isError)
	{
		this.editor.setStatus('<span class="lte-status' + (isError ? ' lte-status-error' : '') + '">' + mxUtils.htmlEntities(text) + '</span>');
	};

	Session.prototype.setCurrent = function (rec)
	{
		this.id = (rec != null) ? rec.id : null;
		this.name = (rec != null) ? rec.name : null;
		this.editor.setFilename(this.name);
		this.ui.updateDocumentTitle();

		try
		{
			if (this.id != null) localStorage.setItem(LAST_KEY, this.id); else localStorage.removeItem(LAST_KEY);
		}
		catch (e) { /* preferences unavailable */ }
	};

	/** Debounced save after each change. */
	Session.prototype.changed = function ()
	{
		if (this.loading) return;

		if (this.timer != null) clearTimeout(this.timer);
		this.timer = setTimeout(mxUtils.bind(this, function () { this.timer = null; this.save(); }), AUTOSAVE_DELAY);
	};

	/** Saves now if a change is waiting. Resolves when the diagram is stored. */
	Session.prototype.flush = function ()
	{
		if (this.timer != null)
		{
			clearTimeout(this.timer);
			this.timer = null;

			return this.save();
		}

		return this.saving || Promise.resolve();
	};

	/**
	 * Saves the open diagram. options.name renames it; options.asNew stores it as a new diagram (Save as).
	 */
	Session.prototype.save = function (options)
	{
		options = options || {};

		if (this.saving != null && !options.asNew)
		{
			this.again = true;

			return this.saving;
		}

		if (this.graph.isEditing()) this.graph.stopEditing();

		var self = this;
		var isNew = options.asNew || this.id == null;
		var namePromise = (options.name != null) ? Promise.resolve(options.name) :
			(isNew ? uniqueName(this.name || UNTITLED) : Promise.resolve(this.name));

		this.status(mxResources.get('lteSaving') + '…');

		this.saving = namePromise.then(function (name)
		{
			return LteStore.save({ id: isNew ? null : self.id, name: name, xml: self.xml(), thumbnail: self.thumbnail() });
		}).then(function (rec)
		{
			self.saving = null;
			self.setCurrent(rec);
			self.editor.setModified(false);
			self.status(mxResources.get('lteAllSaved'));

			if (self.again)
			{
				self.again = false;

				return self.save();
			}

			return rec;
		}, function (err)
		{
			self.saving = null;
			self.again = false;
			self.status(mxResources.get('lteNotSaved') + ': ' + (err && err.message || err), true);

			throw err;
		});

		return this.saving;
	};

	/** Shows the given model XML as the open diagram, without treating it as an edit. */
	Session.prototype.load = function (xml, rec)
	{
		this.sheets = parseSheets(xml);
		this.showSheet(0);
		this.editor.setModified(false);
		this.setCurrent(rec);
		this.status((rec != null) ? mxResources.get('lteAllSaved') : '');
	};

	Session.prototype.open = function (id)
	{
		var self = this;

		return this.flush().catch(function () { /* the old diagram's error is already shown */ }).then(function ()
		{
			return LteStore.get(id);
		}).then(function (rec)
		{
			if (rec == null) throw new Error('This diagram no longer exists.');
			self.load(rec.xml, rec);
			if (pref(READ_ONLY_KEY)) setReadOnly(self.ui, true);

			return rec;
		});
	};

	Session.prototype.newDiagram = function ()
	{
		var self = this;

		return this.flush().catch(function () { }).then(function ()
		{
			self.sheets = [{ id: sheetId(), name: 'Sheet 1', xml: null }];
			self.showSheet(0);
			self.editor.setModified(false);
			self.setCurrent(null);
			self.status('');
		});
	};

	/** Stores a diagram read from a file as a new diagram and opens it. */
	Session.prototype.openText = function (text, filename)
	{
		var self = this;
		var parsed;

		try { parsed = sheetsToXml(parseSheets(text)); }
		catch (e) { mxUtils.alert(e.message); return Promise.resolve(null); }

		return this.flush().catch(function () { }).then(function ()
		{
			return uniqueName(baseName(filename));
		}).then(function (name)
		{
			self.load(parsed, null);
			self.name = name;

			return self.save({ name: name, asNew: true });
		}).then(function (rec)
		{
			return rec;
		});
	};

	function uniqueName(base)
	{
		base = String(base || 'Untitled diagram').trim() || 'Untitled diagram';

		return LteStore.list().then(function (all)
		{
			var names = {};
			all.forEach(function (d) { names[d.name.toLowerCase()] = true; });

			if (!names[base.toLowerCase()]) return base;

			for (var i = 2; ; i++)
			{
				var candidate = base + ' (' + i + ')';

				if (!names[candidate.toLowerCase()]) return candidate;
			}
		});
	}

	// ------------------------------------------------------------------ EditorUi hooks

	EditorUi.prototype.openFile = function ()
	{
		showMyDiagrams(this);
	};

	EditorUi.prototype.saveFile = function (forceDialog)
	{
		var session = this.lteSession;

		if (!forceDialog)
		{
			session.flush().then(function () { if (session.id == null || session.editor.modified) return session.save(); });

			return;
		}

		var dlg = new FilenameDialog(this, (session.name || UNTITLED) + (session.id != null ? ' (copy)' : ''),
			mxResources.get('save'), function (name)
			{
				session.save({ name: name, asNew: true });
			}, mxResources.get('saveAs'), function (name)
			{
				return name != null && mxUtils.trim(name).length > 0;
			});
		this.showDialog(dlg.container, 300, 100, true, true);
		dlg.init();
	};

	EditorUi.prototype.save = function (name)
	{
		return this.lteSession.save({ name: name });
	};

	// ------------------------------------------------------------------ My diagrams dialog

	function showMyDiagrams(ui)
	{
		var session = ui.lteSession;
		var listEl = el('div', { className: 'lte-list' });
		var usageEl = el('div', { className: 'lte-usage' });
		var search = el('input', { type: 'search', className: 'lte-search', placeholder: 'Search diagrams' });
		var all = [];

		function close() { ui.hideDialog(); }

		function render()
		{
			var q = search.value.trim().toLowerCase();
			var items = all.filter(function (d) { return q === '' || d.name.toLowerCase().indexOf(q) >= 0; });
			listEl.innerHTML = '';

			if (items.length === 0)
			{
				listEl.appendChild(el('div', { className: 'lte-empty', text: (all.length === 0) ?
					'No saved diagrams yet. Everything you draw is saved here automatically.' : 'No diagram matches “' + search.value + '”.' }));

				return;
			}

			items.forEach(function (d)
			{
				var isOpen = d.id === session.id;
				var thumb = (d.thumbnail != null) ? el('img', { src: d.thumbnail, alt: '' }) : el('div', { className: 'lte-thumb-empty', text: 'Empty' });

				var row = el('div', { className: 'lte-item' + (isOpen ? ' lte-item-open' : '') }, [
					el('button', { className: 'lte-thumb', title: 'Open', onclick: function () { openIt(d); } }, [thumb]),
					el('div', { className: 'lte-meta' }, [
						el('button', { className: 'lte-name', title: 'Open', onclick: function () { openIt(d); } }, [d.name]),
						el('div', { className: 'lte-sub', text: 'Edited ' + formatDate(d.modified) + ' · ' + formatSize(d.size) + (isOpen ? ' · open now' : '') })
					]),
					el('div', { className: 'lte-actions' }, [
						el('button', { className: 'lte-btn', onclick: function () { renameIt(d); } }, ['Rename']),
						el('button', { className: 'lte-btn', onclick: function () { duplicateIt(d); } }, ['Duplicate']),
						el('button', { className: 'lte-btn', onclick: function () { showHistory(ui, d, refresh); } }, ['History']),
						el('button', { className: 'lte-btn lte-btn-danger', onclick: function () { deleteIt(d); } }, ['Delete'])
					])
				]);
				listEl.appendChild(row);
			});
		}

		function refresh()
		{
			return session.flush().catch(function () { }).then(function () { return LteStore.list(); }).then(function (list)
			{
				all = list;
				render();
			}).then(function () { return LteStore.usage(); }).then(function (u)
			{
				usageEl.textContent = all.length + (all.length === 1 ? ' diagram' : ' diagrams') + ' stored in this browser' +
					((u.usage != null) ? ' · ' + formatSize(u.usage) + ' used' : '') +
					(u.persisted ? ' · protected from automatic clean-up' : '');
			});
		}

		function openIt(d)
		{
			session.open(d.id).then(close, function (e) { mxUtils.alert(e.message); refresh(); });
		}

		function renameIt(d)
		{
			var dlg = new FilenameDialog(ui, d.name, 'Rename', function (name)
			{
				LteStore.rename(d.id, name).then(function (rec)
				{
					if (d.id === session.id) session.setCurrent(rec);
					refresh();
				});
			}, 'Rename diagram', function (name) { return name != null && mxUtils.trim(name).length > 0; });
			ui.showDialog(dlg.container, 300, 100, true, true);
			dlg.init();
		}

		function duplicateIt(d)
		{
			uniqueName(d.name + ' (copy)').then(function (name) { return LteStore.duplicate(d.id, name); }).then(refresh);
		}

		function deleteIt(d)
		{
			if (!mxUtils.confirm('Delete “' + d.name + '” and its history from this browser? This cannot be undone.')) return;

			LteStore.remove(d.id).then(function ()
			{
				return (d.id === session.id) ? session.newDiagram() : null;
			}).then(refresh);
		}

		search.addEventListener('input', render);

		var container = el('div', { className: 'lte-dialog' }, [
			el('div', { className: 'lte-dialog-head' }, [
				el('h2', { text: mxResources.get('myDiagrams') }),
				search
			]),
			el('div', { className: 'lte-toolbar' }, [
				el('button', { className: 'lte-btn lte-btn-primary', onclick: function () { session.newDiagram().then(close); } }, [mxResources.get('lteNewDiagram')]),
				el('button', { className: 'lte-btn', onclick: function () { openFromComputer(ui, close); } }, [mxResources.get('lteOpenFile') + '…']),
				el('span', { className: 'lte-spacer' }),
				el('button', { className: 'lte-btn', onclick: function () { backup(); } }, [mxResources.get('lteBackup')]),
				el('button', { className: 'lte-btn', onclick: function () { restore(ui, refresh); } }, [mxResources.get('lteRestore') + '…'])
			]),
			listEl,
			el('div', { className: 'lte-dialog-foot' }, [
				usageEl,
				el('button', { className: 'lte-btn', onclick: close }, [mxResources.get('close')])
			])
		]);

		ui.showDialog(container, 760, 540, true, true);
		refresh();
		setTimeout(function () { search.focus(); }, 0);
	}

	function showHistory(ui, d, onDone)
	{
		var session = ui.lteSession;
		var listEl = el('div', { className: 'lte-list lte-list-compact' });

		function close() { ui.hideDialog(); }

		function load()
		{
			session.flush().catch(function () { }).then(function () { return LteStore.revisions(d.id); }).then(function (revs)
			{
				listEl.innerHTML = '';

				if (revs.length === 0)
				{
					listEl.appendChild(el('div', { className: 'lte-empty', text: 'No earlier versions yet. A version is kept each time the diagram is saved with changes (the last ' + LteStore.MAX_REVISIONS + ').' }));

					return;
				}

				revs.forEach(function (r)
				{
					listEl.appendChild(el('div', { className: 'lte-item' }, [
						el('div', { className: 'lte-meta' }, [
							el('div', { className: 'lte-name-static', text: formatDate(r.saved) }),
							el('div', { className: 'lte-sub', text: formatSize(r.size) })
						]),
						el('div', { className: 'lte-actions' }, [
							el('button', { className: 'lte-btn', onclick: function () { restoreIt(r); } }, ['Restore this version'])
						])
					]));
				});
			});
		}

		function restoreIt(r)
		{
			if (!mxUtils.confirm('Restore the version from ' + formatDate(r.saved) + '? The current version is kept in the history.')) return;

			LteStore.restoreRevision(r.rid).then(function (rec)
			{
				return (rec.id === session.id) ? session.open(rec.id) : null;
			}).then(function ()
			{
				close();
				if (onDone) onDone();
			}, function (e) { mxUtils.alert(e.message); });
		}

		var container = el('div', { className: 'lte-dialog' }, [
			el('div', { className: 'lte-dialog-head' }, [el('h2', { text: 'Version history · ' + d.name })]),
			listEl,
			el('div', { className: 'lte-dialog-foot' }, [
				el('div', { className: 'lte-usage', text: 'Restoring a version keeps the current one, so it can be undone.' }),
				el('button', { className: 'lte-btn', onclick: close }, [mxResources.get('close')])
			])
		]);

		ui.showDialog(container, 520, 420, true, true);
		load();
	}

	function openFromComputer(ui, after)
	{
		pickFile('.xml,.drawio,application/xml,text/xml', function (text, filename)
		{
			ui.lteSession.openText(text, filename).then(function (rec) { if (rec != null && after) after(); },
				function (e) { mxUtils.alert(e.message); });
		});
	}

	function backup()
	{
		LteStore.exportAll().then(function (data)
		{
			var stamp = new Date().toISOString().slice(0, 10);
			download(JSON.stringify(data), 'lte-ecd-backup-' + stamp + '.json', 'application/json');
		}, function (e) { mxUtils.alert(e.message); });
	}

	function restore(ui, after)
	{
		pickFile('.json,application/json', function (text)
		{
			LteStore.importAll(text, { replace: false }).then(function (n)
			{
				mxUtils.alert(n + (n === 1 ? ' diagram was' : ' diagrams were') + ' restored. Diagrams with the same ID were replaced by the backup copy.');
				if (after) after();
			}, function (e) { mxUtils.alert(e.message); });
		});
	}

	// ------------------------------------------------------------------ export (in the browser)

	ExportDialog.showGifOption = false;

	/** Renders the diagram to a canvas: the same picture as the SVG export, at the chosen zoom. */
	function rasterize(graph, bg, s, b)
	{
		var svg = graph.getSvg(bg, s, b, null, null, true);
		var w = parseInt(svg.getAttribute('width'), 10);
		var h = parseInt(svg.getAttribute('height'), 10);

		if (!(w > 0 && h > 0)) return Promise.reject(new Error('The diagram is empty.'));
		if (w * h > MAX_AREA) return Promise.reject(new Error(mxResources.get('drawingTooLarge')));

		return new Promise(function (resolve, reject)
		{
			var img = new Image();
			img.onload = function ()
			{
				var canvas = el('canvas', { width: w, height: h });
				var ctx = canvas.getContext('2d');

				if (bg != null && bg !== mxConstants.NONE)
				{
					ctx.fillStyle = bg;
					ctx.fillRect(0, 0, w, h);
				}

				ctx.drawImage(img, 0, 0, w, h);
				resolve(canvas);
			};
			img.onerror = function () { reject(new Error('The diagram could not be drawn as an image.')); };
			img.src = svgDataUri(svg);
		});
	}

	function canvasBlob(canvas, mime, quality)
	{
		return new Promise(function (resolve, reject)
		{
			canvas.toBlob(function (blob) { if (blob) resolve(blob); else reject(new Error('Image export failed.')); }, mime, quality);
		});
	}

	/**
	 * A PDF with one JPEG image per page: pages = [{ bytes, pxW, pxH, ptW, ptH }]. Page size follows each image: mxGraph
	 * units are 1/100 inch, so a unit is 0.72 pt; the image is drawn over the full page.
	 */
	function jpegsToPdf(pages)
	{
		var enc = new TextEncoder();
		var parts = [];
		var offsets = [];
		var length = 0;

		function push(chunk)
		{
			var bytes = (typeof chunk === 'string') ? enc.encode(chunk) : chunk;
			parts.push(bytes);
			length += bytes.length;
		}

		function obj(n, body, stream)
		{
			offsets[n] = length;
			push(n + ' 0 obj\n' + body + '\n');

			if (stream != null)
			{
				push('stream\n');
				push(stream);
				push('\nendstream\n');
			}

			push('endobj\n');
		}

		var n = pages.length;
		var info = 3 + 3 * n;
		var kids = pages.map(function (p, i) { return (3 + 3 * i) + ' 0 R'; }).join(' ');

		push('%PDF-1.4\n%\u00e2\u00e3\u00cf\u00d3\n');
		obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
		obj(2, '<< /Type /Pages /Kids [' + kids + '] /Count ' + n + ' >>');

		pages.forEach(function (p, i)
		{
			var o = 3 + 3 * i;
			var W = p.ptW.toFixed(2), H = p.ptH.toFixed(2);
			var content = 'q ' + W + ' 0 0 ' + H + ' 0 0 cm /Im0 Do Q';

			obj(o, '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ' + W + ' ' + H + '] /Resources << /XObject << /Im0 ' + (o + 1) + ' 0 R >> >> /Contents ' + (o + 2) + ' 0 R >>');
			obj(o + 1, '<< /Type /XObject /Subtype /Image /Width ' + p.pxW + ' /Height ' + p.pxH +
				' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ' + p.bytes.length + ' >>', p.bytes);
			obj(o + 2, '<< /Length ' + content.length + ' >>', content);
		});

		obj(info, '<< /Producer (' + APP_NAME + ' ' + VERSION + ') /CreationDate (D:' + new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14) + ') >>');

		var xref = length;
		var table = 'xref\n0 ' + (info + 1) + '\n0000000000 65535 f \n';

		for (var i = 1; i <= info; i++) table += String(offsets[i]).padStart(10, '0') + ' 00000 n \n';

		push(table + 'trailer\n<< /Size ' + (info + 1) + ' /Root 1 0 R /Info ' + info + ' 0 R >>\nstartxref\n' + xref + '\n%%EOF\n');

		return new Blob(parts, { type: 'application/pdf' });
	}

	function jpegPage(canvas, s)
	{
		return canvasBlob(canvas, 'image/jpeg', 0.92).then(function (blob) { return blob.arrayBuffer(); }).then(function (buf)
		{
			var pt = 0.72 / s;
			return { bytes: new Uint8Array(buf), pxW: canvas.width, pxH: canvas.height, ptW: canvas.width * pt, ptH: canvas.height * pt };
		});
	}

	// Every sheet as one PDF page. The editor shows each sheet in turn while it is drawn, then returns to the open one.
	function allSheetsPdf(editorUi, bg, s, b)
	{
		var session = editorUi.lteSession;
		var start = session.sheetIndex;
		var pages = [];

		session.syncSheet();

		var chain = Promise.resolve();

		session.sheets.forEach(function (sheet, i)
		{
			chain = chain.then(function ()
			{
				session.showSheet(i);
				return rasterize(editorUi.editor.graph, bg, s, b).then(function (canvas) { return jpegPage(canvas, s); }, function (e)
				{
					return null;   // an empty sheet has no page
				}).then(function (page) { if (page != null) pages.push(page); });
			});
		});

		return chain.then(function ()
		{
			session.showSheet(start);
			if (pages.length === 0) throw new Error('The diagram is empty.');
			return jpegsToPdf(pages);
		}, function (e)
		{
			session.showSheet(start);
			throw e;
		});
	}

	ExportDialog.exportFile = function (editorUi, name, format, bg, s, b, dpi)
	{
		var graph = editorUi.editor.graph;

		if (format === 'xml')
		{
			ExportDialog.saveLocalFile(editorUi, editorUi.lteSession.xml(), withExtension(name, 'xml'), format);

			return;
		}

		if (format === 'svg')
		{
			ExportDialog.saveLocalFile(editorUi, mxUtils.getXml(graph.getSvg(bg, s, b, null, null, true)), withExtension(name, 'svg'), format);

			return;
		}

		var white = (bg == null || bg === mxConstants.NONE) ? '#ffffff' : bg;
		var count = editorUi.lteSession.sheets.length;

		if (format === 'pdf' && count > 1 && mxUtils.confirm('Export all ' + count + ' sheets to one PDF, one sheet per page? Cancel exports only this sheet.'))
		{
			allSheetsPdf(editorUi, white, s, b).then(function (blob)
			{
				download(blob, withExtension(name, 'pdf'));
				editorUi.hideDialog();
			}, function (e) { mxUtils.alert(e.message); });

			return;
		}

		rasterize(graph, (format === 'png') ? bg : white, s, b).then(function (canvas)
		{
			if (format === 'png') return canvasBlob(canvas, 'image/png').then(function (blob) { download(blob, withExtension(name, 'png')); });
			if (format === 'jpg') return canvasBlob(canvas, 'image/jpeg', 0.92).then(function (blob) { download(blob, withExtension(name, 'jpg')); });

			// pdf
			return jpegPage(canvas, s).then(function (page) { download(jpegsToPdf([page]), withExtension(name, 'pdf')); });
		}).then(function ()
		{
			editorUi.hideDialog();
		}, function (e)
		{
			mxUtils.alert(e.message);
		});
	};

	ExportDialog.saveLocalFile = function (editorUi, data, filename, format)
	{
		editorUi.hideDialog();
		download(data, filename, (format === 'svg') ? 'image/svg+xml' : 'application/xml');
	};

	// ------------------------------------------------------------------ reports: terminal plan, legend

	var TERMINAL_COLUMNS = [
		['strip', 'Strip', 70], ['terminal', 'Terminal', 60], ['wire', 'Wire', 70], ['to', 'Connected to', 260], ['sheets', 'Sheet', 50]
	];

	function refLabel(model, cell, name)
	{
		var tag = tagOf(cell) || plainText(model, cell, parseStyle(model.getStyle(cell))) || symbolName(parseStyle(model.getStyle(cell)).shape || '', parseStyle(model.getStyle(cell)));
		return (name && name !== '*') ? tag + ':' + name : tag;
	}

	/** One row per terminal on every sheet: strip, terminal, wire numbers, what it connects to. */
	function terminalPlan(session)
	{
		var rows = [];

		session.eachSheetModel(function (model, sheetIndex)
		{
			var nets = buildNets(model);
			var netOf = {};

			nets.forEach(function (n)
			{
				n.ends.forEach(function (e)
				{
					var shape = parseStyle(model.getStyle(e.cell)).shape || '';
					var base = PASS_THROUGH.test(shape) ? terminalBase(e.name) : e.name;
					netOf[e.cell.id + '\u0001' + base] = n;
				});
			});

			allVertices(model).forEach(function (cell)
			{
				var shape = parseStyle(model.getStyle(cell)).shape || '';
				if (!PASS_THROUGH.test(shape)) return;

				var tag = tagOf(cell);
				var stencil = mxStencilRegistry.getStencil(shape);
				var bases = [];

				((stencil && stencil.constraints) || []).forEach(function (c)
				{
					var b = terminalBase(c.name);
					if (bases.indexOf(b) < 0) bases.push(b);
				});

				bases.forEach(function (b)
				{
					var strip = tag, terminal = b;

					// A single terminal is tagged -X1:3; its two sides are "in" and "out".
					if (/(^|\.)terminal$/.test(shape))
					{
						var m = /^(.*):([^:]+)$/.exec(tag);
						strip = m ? m[1] : tag;
						terminal = m ? m[2] : '';
					}

					var net = netOf[cell.id + '\u0001' + b];
					var wires = [], to = [];

					if (net != null)
					{
						net.edges.forEach(function (e) { var w = wireOf(e); if (w && wires.indexOf(w) < 0) wires.push(w); });
						net.ends.forEach(function (e)
						{
							if (e.cell === cell) return;
							var label = refLabel(model, e.cell, PASS_THROUGH.test(parseStyle(model.getStyle(e.cell)).shape || '') ? terminalBase(e.name) : e.name);
							if (to.indexOf(label) < 0) to.push(label);
						});
					}

					rows.push({ strip: strip, terminal: terminal, wire: wires.join(', '), to: to.sort(naturalCompare).join(', '),
						sheets: String(sheetIndex + 1), refs: [{ sheet: sheetIndex, id: cell.id }] });
				});
			});
		});

		rows.sort(function (a, b) { return naturalCompare(a.strip, b.strip) || naturalCompare(a.terminal, b.terminal); });

		return rows;
	}

	/** A table dialog with Excel, CSV, copy and insert-table buttons. Clicking a row shows its cells in the diagram. */
	function showReport(ui, title, cols, rows, emptyText)
	{
		var graph = ui.editor.graph;
		var session = ui.lteSession;
		var name = session.name || UNTITLED;

		function close() { ui.hideDialog(); }

		var body = el('tbody');

		rows.forEach(function (r)
		{
			var tr = el('tr', { title: 'Show in the diagram' }, cols.map(function (c) { return el('td', { text: r[c[0]] }); }));
			tr.addEventListener('click', function ()
			{
				close();
				var sheet = r.refs[0].sheet;
				session.switchSheet(sheet);
				var cells = r.refs.filter(function (x) { return x.sheet === sheet; }).map(function (x) { return graph.getModel().getCell(x.id); })
					.filter(function (c) { return c != null; });
				graph.setSelectionCells(cells);
				if (cells.length > 0) graph.scrollCellToVisible(cells[0]);
			});
			body.appendChild(tr);
		});

		var table = el('table', { className: 'lte-table' }, [el('thead', null, [el('tr', null, cols.map(function (c) { return el('th', { text: c[1] }); }))]), body]);
		var buttons = [
			el('button', { className: 'lte-btn', onclick: function () { download(bomXlsx(rows, name, cols), withExtension(name + ' ' + title, 'xlsx')); } }, ['Export Excel']),
			el('button', { className: 'lte-btn', onclick: function () { download(bomCsv(rows, cols), withExtension(name + ' ' + title, 'csv'), 'text/csv;charset=utf-8'); } }, ['Export CSV']),
			el('button', { className: 'lte-btn', onclick: function (evt)
			{
				var btn = evt.currentTarget;
				var done = function (ok) { btn.textContent = ok ? 'Copied' : 'Copy failed'; setTimeout(function () { btn.textContent = 'Copy'; }, 1500); };
				navigator.clipboard.writeText(bomTsv(rows, cols)).then(function () { done(true); }, function () { done(false); });
			} }, ['Copy']),
			el('button', { className: 'lte-btn', onclick: function () { close(); insertBomTable(graph, rows, title, cols); } }, ['Insert table']),
			el('button', { className: 'lte-btn lte-btn-primary', onclick: close }, [mxResources.get('close')])
		];

		if (rows.length === 0) buttons.slice(0, 4).forEach(function (b) { b.disabled = true; });

		var container = el('div', { className: 'lte-dialog' }, [
			el('div', { className: 'lte-dialog-head' }, [el('h2', { text: title + ' · ' + name })]),
			(rows.length > 0) ? el('div', { className: 'lte-table-wrap' }, [table]) : el('div', { className: 'lte-empty', text: emptyText }),
			el('div', { className: 'lte-dialog-foot' }, [
				el('div', { className: 'lte-usage', text: rows.length + ' row' + (rows.length === 1 ? '' : 's') + '. Click a row to show it in the diagram.' }),
				el('div', { className: 'lte-actions' }, buttons)
			])
		]);

		ui.showDialog(container, 860, 540, true, true);
	}

	function showTerminalPlan(ui)
	{
		showReport(ui, 'Terminal plan', TERMINAL_COLUMNS, terminalPlan(ui.lteSession),
			'No terminals yet. Terminals, terminal strips and supply terminals from Control panel (IEC) are listed here, with their wires and what they connect to. Run Extras → Number wires first to see wire numbers.');
	}

	// ------------------------------------------------------------------ cable list

	var CABLE_COLUMNS = [
		['tag', 'Cable', 60], ['cableType', 'Type', 90], ['cores', 'Cores', 60], ['voltage', 'Voltage', 60], ['length', 'Length', 50],
		['from', 'From', 110], ['to', 'To', 110], ['wires', 'Wires', 130], ['sheets', 'Sheet', 50]
	];

	// Absolute bounds of a vertex (inside groups too).
	function absBounds(model, cell)
	{
		var g = model.getGeometry(cell);
		var x = 0, y = 0;

		for (var c = cell; c != null && model.isVertex(c); c = model.getParent(c))
		{
			var pg = model.getGeometry(c);
			if (pg != null && !pg.relative) { x += pg.x; y += pg.y; }
		}

		return new mxRectangle(x, y, g ? g.width : 0, g ? g.height : 0);
	}

	// The points of a wire, worked out from the model alone (no view): its ends at the connection points, and its bends.
	function wirePoints(model, edge)
	{
		var g = model.getGeometry(edge);
		var es = parseStyle(model.getStyle(edge));

		function end(source)
		{
			var t = model.getTerminal(edge, source);
			if (t == null || !model.isVertex(t)) return (g != null) ? (source ? g.sourcePoint : g.targetPoint) : null;

			var b = absBounds(model, t);
			var fx = parseFloat(es[source ? 'exitX' : 'entryX']), fy = parseFloat(es[source ? 'exitY' : 'entryY']);

			return isNaN(fx) || isNaN(fy) ? new mxPoint(b.getCenterX(), b.getCenterY()) : new mxPoint(b.x + fx * b.width, b.y + fy * b.height);
		}

		var pts = [end(true)].concat((g && g.points) || []).concat([end(false)]);

		return pts.filter(function (p) { return p != null; });
	}

	function segmentHitsRect(a, b, r)
	{
		if (mxUtils.contains(r, a.x, a.y) || mxUtils.contains(r, b.x, b.y)) return true;

		var c = [[r.x, r.y], [r.x + r.width, r.y], [r.x + r.width, r.y + r.height], [r.x, r.y + r.height]];

		for (var i = 0; i < 4; i++)
		{
			var p = c[i], q = c[(i + 1) % 4];
			if (mxUtils.intersection(a.x, a.y, b.x, b.y, p[0], p[1], q[0], q[1]) != null) return true;
		}

		return false;
	}

	/** One row per cable: its data from Ratings, and the wires drawn through it. */
	function cableList(session)
	{
		var rows = {};

		session.eachSheetModel(function (model, sheetIndex)
		{
			var edges = Object.keys(model.cells).map(function (id) { return model.cells[id]; }).filter(function (c) { return model.isEdge(c); });

			allVertices(model).forEach(function (cell)
			{
				if (!isCableShape(parseStyle(model.getStyle(cell)).shape)) return;

				var v = cell.value;
				var get = function (k) { return mxUtils.isNode(v) ? String(v.getAttribute(k) || '') : ''; };
				var tag = get('tag') || '(no tag)';
				var row = rows[tag.toLowerCase()];

				if (row == null)
				{
					row = rows[tag.toLowerCase()] = { tag: tag, wiresList: [], sheetList: [] };
					['cableType', 'cores', 'voltage', 'length', 'from', 'to'].forEach(function (k) { row[k] = get(k); });
				}

				if (row.sheetList.indexOf(sheetIndex + 1) < 0) row.sheetList.push(sheetIndex + 1);

				var box = absBounds(model, cell);

				edges.forEach(function (e)
				{
					var pts = wirePoints(model, e);

					for (var i = 1; i < pts.length; i++)
					{
						if (segmentHitsRect(pts[i - 1], pts[i], box))
						{
							var w = wireOf(e) || '?';
							if (row.wiresList.indexOf(w) < 0) row.wiresList.push(w);
							break;
						}
					}
				});
			});
		});

		return Object.keys(rows).map(function (k) { return rows[k]; }).sort(function (a, b) { return naturalCompare(a.tag, b.tag); }).map(function (r)
		{
			r.wires = r.wiresList.sort(naturalCompare).join(', ');
			r.sheets = r.sheetList.join(', ');
			return r;
		});
	}

	function showCableList(ui)
	{
		showReport(ui, 'Cable list', CABLE_COLUMNS, cableList(ui.lteSession),
			'No cables yet. Draw a Cable from Control panel (IEC) across the wires it carries and fill in its type, cores, length, from and to in Ratings. Run Extras → Number wires first to see wire numbers.');
	}

	// ------------------------------------------------------------------ contents sheet

	var CONTENTS_COLUMNS = [
		['sheet', 'Sheet', 50], ['name', 'Name', 170], ['title', 'Drawing title', 230], ['drawingNo', 'Drawing number', 130],
		['revision', 'Rev.', 40], ['date', 'Date', 80]
	];

	// The frame's title block data on one sheet, or null.
	function frameData(model)
	{
		var layer = model.getChildAt(model.getRoot(), 0);

		for (var i = 0; layer != null && i < model.getChildCount(layer); i++)
		{
			var c = model.getChildAt(layer, i);
			if (parseStyle(model.getStyle(c)).lteSheet == '1' && mxUtils.isNode(c.value)) return c.value;
		}

		return null;
	}

	/** File → Contents sheet: a first sheet listing every sheet with its title block data. Run again to update it. */
	function insertContents(ui)
	{
		var session = ui.lteSession;
		var graph = session.graph, model = graph.getModel();
		var NAME = 'Contents';

		if (graph.isEditing()) graph.stopEditing();
		session.syncSheet();

		var at = -1;
		session.sheets.forEach(function (sh, i) { if (at < 0 && String(sh.name).toLowerCase() === NAME.toLowerCase()) at = i; });

		if (at >= 0)
		{
			session.switchSheet(at);
			session.moveSheet(at, 0);
		}
		else
		{
			session.switchSheet(0);
			session.addSheet();
			session.sheets[session.sheetIndex].name = NAME;
			session.moveSheet(session.sheetIndex, 0);
		}

		var rows = [];

		session.eachSheetModel(function (m, i, sheet)
		{
			var f = frameData(m);
			var get = function (k) { return (f != null) ? String(f.getAttribute(k) || '') : ''; };
			rows.push({ sheet: String(i + 1), name: sheet.name || '', title: (i === 0) ? NAME : get('title'), drawingNo: get('drawingNo'), revision: get('revision'), date: get('date') });
		});

		var frame = findSheet(graph);
		var old = model.getChildren(graph.getDefaultParent()).filter(function (c) { return parseStyle(model.getStyle(c)).lteContents == '1'; });

		model.beginUpdate();
		try
		{
			graph.removeCells(old, true);
			insertBomTable(graph, rows, 'Contents', CONTENTS_COLUMNS, { x: frame ? 70 : 20, y: frame ? 70 : 20, style: 'lteContents=1;' });
		}
		finally
		{
			model.endUpdate();
		}

		if (ui.lteRenderTabs) ui.lteRenderTabs();
	}

	/** A new sheet named "Legend" with every kind of symbol used in the diagram, drawn, with its name. */
	function insertLegend(ui)
	{
		var session = ui.lteSession;
		var seen = {}, items = [];

		session.eachSheetModel(function (model)
		{
			allVertices(model).forEach(function (c)
			{
				var style = parseStyle(model.getStyle(c));
				var shape = style.shape || '';
				if (!/^mxgraph\.(lte|electrical)\./.test(shape)) return;

				var key = shape + (style.elSwitchState ? ':' + style.elSwitchState : '');
				if (seen[key]) return;
				seen[key] = true;

				var g = model.getGeometry(c);
				items.push({ name: symbolName(shape, style), style: model.getStyle(c), w: g ? g.width : 40, h: g ? g.height : 40 });
			});
		});

		if (items.length === 0)
		{
			mxUtils.alert('No electrical symbols in this diagram yet.');
			return;
		}

		items.sort(function (a, b) { return naturalCompare(a.name, b.name); });

		session.addSheet();
		session.sheets[session.sheetIndex].name = 'Legend';
		ui.lteRenderTabs();

		var graph = session.graph;
		var model = graph.getModel();
		var frame = findSheet(graph);
		var fg = frame ? model.getGeometry(frame) : null;
		var x0 = fg ? 70 : 20, y0 = fg ? 100 : 60;
		var maxY = fg ? fg.height - 200 : Infinity;
		var ROW = 70, COLW = 330, BOX = 60;
		var x = x0, y = y0;

		model.beginUpdate();
		try
		{
			var title = new mxCell('<b>Legend</b>', new mxGeometry(x0, y0 - 40, 300, 24), 'text;html=1;fontSize=14;align=left;verticalAlign=middle;');
			title.vertex = true;
			graph.addCell(title);

			items.forEach(function (it)
			{
				if (y + ROW > maxY) { y = y0; x += COLW; }

				var s = Math.min(1, BOX / Math.max(it.w, it.h));
				var w = it.w * s, h = it.h * s;
				// Symbol only: no label, no data, so it never counts as a part.
				var sym = new mxCell('', new mxGeometry(x + (BOX - w) / 2, y + (BOX - h) / 2, w, h), mxUtils.setStyle(it.style, 'lteLegend', '1'));
				sym.vertex = true;
				graph.addCell(sym);

				var text = new mxCell(escapeHtml(it.name), new mxGeometry(x + BOX + 12, y, COLW - BOX - 30, BOX), 'text;html=1;fontSize=11;align=left;verticalAlign=middle;whiteSpace=wrap;');
				text.vertex = true;
				graph.addCell(text);

				y += ROW;
			});
		}
		finally
		{
			model.endUpdate();
		}

		session.changed();
	}

	// ------------------------------------------------------------------ circuit simulator

	// What each Control panel (IEC) symbol does in a simulation. Terminal names are the symbols' connection points.
	//   load: energised when its two terminals reach different potentials (L–N, L1–L2, +24V–0V)
	//   poles: conducting pairs; 'NO' pairs conduct when the device is operated, 'NC' pairs when it is not
	//   follow: the device is the one with the same tag (a contact of coil -K1); otherwise the symbol is its own device
	//   act: how a click operates it: 'hold' (pushbutton), 'toggle' (E-stop, selector, breaker, overload trip, fuse)
	//   start: operated when the simulation starts (breakers and fuses start closed)
	var SIM = {
		ac_source: { source: { '1': 'L', '2': 'N' } },
		coil: { load: ['A1', 'A2'] },
		timer_coil_on_delay: { load: ['A1', 'A2'], timer: 'on' },
		timer_coil_off_delay: { load: ['A1', 'A2'], timer: 'off' },
		indicator_lamp: { load: ['X1', 'X2'] },
		heater: { load: ['1', '2'] },
		motor_3_phase: { motor: ['U1', 'V1', 'W1'] },
		solid_state_relay: { load: ['A1+', 'A2-'], poles: [['1', '2', 'NO']] },
		phase_monitoring_relay: { phases: ['L1', 'L2', 'L3'], poles: [['11', '14', 'NO'], ['11', '12', 'NC']] },
		no_contact: { follow: true, poles: [['13', '14', 'NO']] },
		nc_contact: { follow: true, poles: [['11', '12', 'NC']] },
		changeover_contact: { follow: true, poles: [['11', '14', 'NO'], ['11', '12', 'NC']] },
		contactor_no: { follow: true, poles: [['1', '2', 'NO']] },
		contactor_3p: { follow: true, poles: [['1', '2', 'NO'], ['3', '4', 'NO'], ['5', '6', 'NO']] },
		circuit_breaker_1p: { act: 'toggle', start: true, poles: [['1', '2', 'NO']] },
		circuit_breaker_3p: { act: 'toggle', start: true, poles: [['1', '2', 'NO'], ['3', '4', 'NO'], ['5', '6', 'NO']] },
		motor_protection_breaker_3p: { act: 'toggle', start: true, poles: [['1', '2', 'NO'], ['3', '4', 'NO'], ['5', '6', 'NO']] },
		disconnector_3p: { act: 'toggle', start: true, poles: [['1', '2', 'NO'], ['3', '4', 'NO'], ['5', '6', 'NO']] },
		switch_disconnector_fuse_3p: { act: 'toggle', start: true, poles: [['1', '2', 'NO'], ['3', '4', 'NO'], ['5', '6', 'NO']] },
		fuse: { act: 'toggle', start: true, poles: [['1', '2', 'NO']] },
		thermal_overload_relay_3p: { act: 'toggle', poles: [['1', '2', 'NC'], ['3', '4', 'NC'], ['5', '6', 'NC']] },
		pushbutton_no: { act: 'hold', poles: [['13', '14', 'NO']] },
		pushbutton_nc: { act: 'hold', poles: [['11', '12', 'NC']] },
		emergency_stop: { act: 'toggle', poles: [['11', '12', 'NC']] },
		selector_switch_no: { act: 'toggle', poles: [['13', '14', 'NO']] },
		power_supply_ac_dc: { psu: true },
		variable_frequency_drive: { poles: [['L1', 'U', 'ALWAYS'], ['L2', 'V', 'ALWAYS'], ['L3', 'W', 'ALWAYS']] }
	};
	// Simulated as wiring or sources only.
	var SIM_PASSIVE = /^(cable|terminal|terminal_strip_6|main_terminals_.*|terminals_24vdc|supply_.*|dc_source|protective_earth|ac_symbol|dc_symbol|surge_protective_device)$/;
	var LINE = /^(L\d*|L\+|\+\d+(\.\d+)?V)$/i;
	var RETURN = /^(N|0V|M)$/i;

	function simShape(model, cell)
	{
		var shape = parseStyle(model.getStyle(cell)).shape || '';
		return (shape.indexOf('mxgraph.lte.control.') === 0) ? shape.substring('mxgraph.lte.control.'.length) : null;
	}

	/** Static description of the whole diagram for simulation: nodes, elements, devices, and the checklist. */
	function buildCircuit(session)
	{
		var c = { nodes: 0, potentials: {}, conductors: [], loads: [], motors: [], phaseRelays: [], psus: [], devices: {},
			edgeNode: {}, cellInfo: {}, check: { ok: {}, passive: 0, unsupported: {}, orphanContacts: [], looseEnds: 0 } };
		var potentialNodes = {};
		var linkNodes = {};
		var deviceTags = {};

		function device(key, spec, tag)
		{
			var d = c.devices[key] = c.devices[key] || { key: key, tag: tag, active: false, act: null, kind: null };
			if (spec.act != null) { d.act = spec.act; d.active = !!spec.start; d.start = !!spec.start; }
			if (spec.load != null || spec.motor != null || spec.phases != null) d.kind = 'load';
			return d;
		}

		session.eachSheetModel(function (model, si)
		{
			var nets = buildNets(model);
			var nodeOf = {};

			nets.forEach(function (n)
			{
				var node = c.nodes++;

				n.edges.forEach(function (e)
				{
					c.edgeNode[si + ':' + e.id] = node;
					if (model.getTerminal(e, true) == null || model.getTerminal(e, false) == null) c.check.looseEnds++;
				});

				n.ends.forEach(function (end)
				{
					var shape = parseStyle(model.getStyle(end.cell)).shape || '';
					var base = PASS_THROUGH.test(shape) ? terminalBase(end.name) : end.name;
					nodeOf[end.cell.id + '\u0001' + base] = node;

					// Fixed sources: supplies and supply terminals (a PSU's outputs depend on its input, see below).
					if (POTENTIAL_SOURCES.test(shape) && !/power_supply_ac_dc$/.test(shape))
					{
						var p = potentialName(shape, end.name, end.cell.value);
						if (p != null) (potentialNodes[p] = potentialNodes[p] || []).push(node);
					}
				});
			});

			function at(cell, name)
			{
				var k = cell.id + '\u0001' + name;
				if (nodeOf[k] == null) nodeOf[k] = c.nodes++;   // unconnected terminal: a node of its own
				return nodeOf[k];
			}

			allVertices(model).forEach(function (cell)
			{
				var shape = simShape(model, cell);
				var style = parseStyle(model.getStyle(cell));
				var key = si + ':' + cell.id;

				if (style.lteLegend == '1' || style.lteSheet == '1' || style.lteBomTable == '1') return;

				if (shape === 'off_sheet_connector')
				{
					if (tagOf(cell)) (linkNodes[tagOf(cell).toLowerCase()] = linkNodes[tagOf(cell).toLowerCase()] || []).push(at(cell, '1'));
					c.check.passive++;
					return;
				}

				if (shape == null)
				{
					if (/^mxgraph\.electrical\./.test(style.shape || '')) c.check.unsupported[symbolName(style.shape, style)] = true;
					return;
				}

				var spec = SIM[shape];

				if (spec == null)
				{
					if (SIM_PASSIVE.test(shape)) c.check.passive++;
					else c.check.unsupported[symbolName('mxgraph.lte.control.' + shape, style)] = true;
					return;
				}

				var tag = tagOf(cell);
				var own = tag ? tag.toLowerCase() : 'cell:' + key;
				var devKey = own;

				c.check.ok[symbolName('mxgraph.lte.control.' + shape, style)] = true;

				if (spec.follow)
				{
					c.cellInfo[key] = { role: 'contact', device: devKey };
				}
				else
				{
					var d = device(own, spec, tag || symbolName('mxgraph.lte.control.' + shape, style));
					deviceTags[own] = true;
					if (spec.timer) { d.timer = spec.timer; d.delay = parseDelay(mxUtils.isNode(cell.value) ? cell.value.getAttribute('setting') : ''); }
					c.cellInfo[key] = { role: spec.act ? 'switch' : (spec.load || spec.motor || spec.phases) ? 'load' : spec.source ? 'source' : 'other', device: own, act: spec.act, shape: shape };
					if (spec.act != null) d.cells = (d.cells || []).concat([key]);
				}

				if (spec.source) Object.keys(spec.source).forEach(function (n) { (potentialNodes[spec.source[n]] = potentialNodes[spec.source[n]] || []).push(at(cell, n)); });

				(spec.poles || []).forEach(function (p)
				{
					c.conductors.push({ a: at(cell, p[0]), b: at(cell, p[1]), device: devKey, mode: p[2], cell: key });
				});

				if (spec.load) c.loads.push({ a: at(cell, spec.load[0]), b: at(cell, spec.load[1]), device: own, cell: key });
				if (spec.motor) c.motors.push({ nodes: spec.motor.map(function (n) { return at(cell, n); }), device: own, cell: key });
				if (spec.phases) c.phaseRelays.push({ nodes: spec.phases.map(function (n) { return at(cell, n); }), device: own, cell: key });
				if (spec.psu)
				{
					c.psus.push({ l: at(cell, 'L'), n: at(cell, 'N'), plus: at(cell, '+'), minus: at(cell, '-'), cell: key,
						plusName: potentialName('mxgraph.lte.control.power_supply_ac_dc', '+', cell.value), minusName: potentialName('mxgraph.lte.control.power_supply_ac_dc', '-', cell.value) });
					c.cellInfo[key] = { role: 'load', device: own };
					device(own, { load: true }, tag);
				}
			});
		});

		c.potentialNodes = potentialNodes;

		// Off-sheet connectors with the same name are one conductor.
		Object.keys(linkNodes).forEach(function (name)
		{
			var ns = linkNodes[name];
			for (var i = 1; i < ns.length; i++) c.conductors.push({ a: ns[0], b: ns[i], mode: 'ALWAYS' });
		});

		// Contacts whose tag matches no coil or switch stay in their rest position.
		Object.keys(c.cellInfo).forEach(function (k)
		{
			var info = c.cellInfo[k];
			if (info.role === 'contact' && c.devices[info.device] == null)
			{
				c.devices[info.device] = { key: info.device, tag: info.device, active: false };
				if (c.check.orphanContacts.indexOf(info.device) < 0) c.check.orphanContacts.push(info.device);
			}
		});

		return c;
	}

	// "5 s", "500 ms", "1.5 min", "2" (seconds) → milliseconds; 1 s when nothing usable is set.
	function parseDelay(text)
	{
		var m = /(\d+(?:[.,]\d+)?)\s*(ms|s|sec|min|m|h)?\b/i.exec(String(text || ''));
		if (m == null) return 1000;

		var n = parseFloat(m[1].replace(',', '.'));
		var unit = (m[2] || 's').toLowerCase();

		return Math.round(n * ({ ms: 1, s: 1000, sec: 1000, min: 60000, m: 60000, h: 3600000 }[unit]));
	}

	function delayText(ms)
	{
		return (ms >= 60000 && ms % 60000 === 0) ? (ms / 60000) + ' min' : (ms >= 1000 ? (ms / 1000) + ' s' : ms + ' ms');
	}

	function differentPotentials(A, B)
	{
		for (var i = 0; i < A.length; i++)
		{
			for (var j = 0; j < B.length; j++)
			{
				var a = A[i], b = B[j];
				if (a === b) continue;
				if ((LINE.test(a) && (RETURN.test(b) || LINE.test(b))) || (LINE.test(b) && RETURN.test(a))) return true;
			}
		}

		return false;
	}

	/** Solves the circuit from the devices' current states until nothing changes. Returns { comp, pots, shorts, unstable, changes }. */
	function solveCircuit(c)
	{
		var changes = [];
		var seen = {};
		var psuOn = {};

		for (var iter = 0; iter < 60; iter++)
		{
			var parent = new Array(c.nodes);
			for (var i = 0; i < c.nodes; i++) parent[i] = i;
			var find = function (x) { while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x]; } return x; };
			var union = function (a, b) { a = find(a); b = find(b); if (a !== b) parent[a] = b; };

			c.conductors.forEach(function (k)
			{
				var d = c.devices[k.device];
				var on = (k.mode === 'ALWAYS') || (k.mode === 'NO' ? d.active : !d.active);
				if (on) union(k.a, k.b);
			});

			var pots = {};
			var addPot = function (node, name) { var r = find(node); (pots[r] = pots[r] || []); if (pots[r].indexOf(name) < 0) pots[r].push(name); };

			Object.keys(c.potentialNodes).forEach(function (p) { c.potentialNodes[p].forEach(function (n) { addPot(n, p); }); });
			c.psus.forEach(function (p) { if (psuOn[p.cell]) { addPot(p.plus, p.plusName || 'L+'); addPot(p.minus, p.minusName || 'M'); } });

			var potsOf = function (n) { return pots[find(n)] || []; };
			var next = {};

			c.loads.forEach(function (l) { next[l.device] = next[l.device] || differentPotentials(potsOf(l.a), potsOf(l.b)); });
			c.motors.concat(c.phaseRelays).forEach(function (m)
			{
				var ph = m.nodes.map(function (n) { return potsOf(n).filter(function (p) { return /^L[123]$/i.test(p); })[0]; });
				next[m.device] = ph.every(Boolean) && ph[0] !== ph[1] && ph[1] !== ph[2] && ph[0] !== ph[2];
			});

			var psuNext = {};
			c.psus.forEach(function (p) { psuNext[p.cell] = differentPotentials(potsOf(p.l), potsOf(p.n)); });

			var changed = false;

			Object.keys(next).forEach(function (k)
			{
				var d = c.devices[k];
				if (d == null || d.act != null) return;

				d.energised = next[k];

				if (d.timer != null)
				{
					// The output follows the coil after a delay: on-delay when switching on, off-delay when switching off.
					var delayed = (d.timer === 'on') ? next[k] : !next[k];

					if (!delayed)
					{
						d.pending = null;
						if (d.active !== next[k]) { d.active = next[k]; changed = true; changes.push((d.tag || k) + (d.active ? ' on' : ' off')); }
					}
					else if (d.active !== next[k] && d.pending == null)
					{
						d.pending = { at: Date.now() + d.delay, to: next[k] };
						changes.push((d.tag || k) + ' timing ' + delayText(d.delay));
					}

					return;
				}

				if (d.active !== next[k])
				{
					d.active = next[k];
					changed = true;
					changes.push((d.tag || k) + (d.active ? ' on' : ' off'));
				}
			});

			Object.keys(psuNext).forEach(function (k) { if (psuOn[k] !== psuNext[k]) { psuOn[k] = psuNext[k]; changed = true; } });

			var sig = Object.keys(c.devices).map(function (k) { return c.devices[k].active ? 1 : 0; }).join('') + JSON.stringify(psuOn);

			if (!changed)
			{
				var shorts = [];
				Object.keys(pots).forEach(function (r)
				{
					var ps = pots[r].filter(function (p) { return LINE.test(p) || RETURN.test(p); });
					var lines = ps.filter(function (p) { return LINE.test(p); });
					if (lines.length > 1 || (lines.length > 0 && ps.length > lines.length)) shorts.push(ps.join(' + '));
				});

				return { find: find, pots: pots, shorts: shorts, unstable: false, changes: changes, psuOn: psuOn };
			}

			if (seen[sig]) return { find: find, pots: pots, shorts: [], unstable: true, changes: changes, psuOn: psuOn };
			seen[sig] = true;
		}

		return { find: find, pots: pots, shorts: [], unstable: true, changes: changes, psuOn: psuOn };
	}

	function Simulator(ui)
	{
		this.ui = ui;
		this.session = ui.lteSession;
		this.graph = ui.editor.graph;
		this.circuit = null;
		this.result = null;
		this.held = null;
		this.log = [];
	}

	Simulator.prototype.start = function (circuit)
	{
		var self = this, graph = this.graph;

		this.circuit = circuit;
		this.wasEnabled = graph.isEnabled();
		graph.clearSelection();
		graph.setEnabled(false);

		this.bar = el('div', { className: 'lte-sim-bar', role: 'status' });
		this.ui.diagramContainer.parentNode.appendChild(this.bar);
		this.positionBar();

		this.looks = {};
		this.hadOwnStyle = graph.hasOwnProperty('getCellStyle');
		this.getCellStyle = graph.getCellStyle;
		graph.getCellStyle = function (cell)
		{
			var style = self.getCellStyle.apply(this, arguments);
			var look = (cell != null) ? self.looks[cell.id] : null;
			return (look != null) ? Object.assign({}, style, look) : style;
		};

		this.onDown = function (evt) { self.pointer(evt, true); };
		this.onUp = function (evt) { self.pointer(evt, false); };
		graph.container.addEventListener('mousedown', this.onDown, true);
		window.addEventListener('mouseup', this.onUp, true);

		var showSheet = this.session.showSheet;
		this.restoreShowSheet = function () { self.session.showSheet = showSheet; };
		this.session.showSheet = function () { showSheet.apply(this, arguments); self.paint(); };

		this.note('Simulation started');
		this.solve();
	};

	Simulator.prototype.positionBar = function ()
	{
		var dc = this.ui.diagramContainer;
		this.bar.style.left = (dc.offsetLeft + 12) + 'px';
		this.bar.style.top = (dc.offsetTop + 10) + 'px';
	};

	Simulator.prototype.stop = function ()
	{
		var graph = this.graph;

		clearTimeout(this.timer);

		graph.container.removeEventListener('mousedown', this.onDown, true);
		window.removeEventListener('mouseup', this.onUp, true);
		this.restoreShowSheet();
		if (this.hadOwnStyle) graph.getCellStyle = this.getCellStyle; else delete graph.getCellStyle;
		this.looks = {};
		if (this.bar.parentNode) this.bar.parentNode.removeChild(this.bar);
		graph.setEnabled(this.wasEnabled);
		graph.refresh();
		this.ui.lteSimulator = null;
	};

	Simulator.prototype.reset = function ()
	{
		var devs = this.circuit.devices;
		Object.keys(devs).forEach(function (k) { devs[k].active = !!devs[k].start; devs[k].pending = null; devs[k].energised = false; });
		clearTimeout(this.timer);
		this.log = [];
		this.note('Reset');
		this.solve();
	};

	Simulator.prototype.note = function (text)
	{
		this.log.unshift(text);
		this.log = this.log.slice(0, 8);
	};

	Simulator.prototype.cellAt = function (evt)
	{
		var graph = this.graph;
		var pt = mxUtils.convertPoint(graph.container, evt.clientX, evt.clientY);
		var cell = graph.getCellAt(pt.x, pt.y, null, true, false);

		while (cell != null && !graph.getModel().isVertex(cell)) cell = graph.getModel().getParent(cell);

		return cell;
	};

	Simulator.prototype.pointer = function (evt, down)
	{
		var info, d;

		if (down)
		{
			if (evt.button !== 0) return;
			var cell = this.cellAt(evt);
			if (cell == null) return;

			info = this.circuit.cellInfo[this.session.sheetIndex + ':' + cell.id];
			d = (info != null && info.act != null) ? this.circuit.devices[info.device] : null;
			if (d == null) return;

			evt.preventDefault();
			evt.stopPropagation();

			if (info.act === 'hold')
			{
				d.active = true;
				this.held = d;
				this.note((d.tag || '') + ' pressed');
			}
			else
			{
				d.active = !d.active;
				var words = { emergency_stop: ['pressed', 'released'], thermal_overload_relay_3p: ['tripped', 'reset'], selector_switch_no: ['on', 'off'] }[info.shape] ||
					(d.start ? ['switched on', 'switched off'] : ['operated', 'reset']);
				this.note((d.tag || '') + ' ' + words[d.active ? 0 : 1]);
			}

			this.solve();
		}
		else if (this.held != null)
		{
			this.held.active = false;
			this.note((this.held.tag || '') + ' released');
			this.held = null;
			this.solve();
		}
	};

	Simulator.prototype.solve = function ()
	{
		var self = this;
		var r = this.result = solveCircuit(this.circuit);

		r.changes.forEach(function (ch) { self.note(ch); });
		this.paint();
		this.renderBar();
		this.schedule();
	};

	// Timer relays: wake up when the next one runs out, switch it, and solve again.
	Simulator.prototype.schedule = function ()
	{
		var self = this, devs = this.circuit.devices;
		var next = Infinity;

		clearTimeout(this.timer);
		Object.keys(devs).forEach(function (k) { if (devs[k].pending != null) next = Math.min(next, devs[k].pending.at); });
		if (next === Infinity) return;

		this.timer = setTimeout(function ()
		{
			var now = Date.now();

			Object.keys(devs).forEach(function (k)
			{
				var d = devs[k];
				if (d.pending != null && d.pending.at <= now + 5)
				{
					d.active = d.pending.to;
					d.pending = null;
					self.note((d.tag || k) + (d.active ? ' on' : ' off') + ' (timer)');
				}
			});

			self.solve();
		}, Math.max(0, next - Date.now()));
	};

	Simulator.prototype.renderBar = function ()
	{
		var self = this, r = this.result;
		var warn = r.unstable ? 'The circuit keeps switching (it never settles): check for a contact that switches its own coil.' :
			(r.shorts.length > 0 ? 'Short circuit: ' + r.shorts.join('; ') : '');

		this.bar.innerHTML = '';
		this.bar.appendChild(el('div', { className: 'lte-sim-head' }, [
			el('strong', { text: 'Simulation' }),
			el('span', { className: 'lte-sim-hint', text: 'Click pushbuttons (hold), switches, E-stops, breakers, fuses and overloads to operate them.' }),
			el('button', { className: 'lte-btn', onclick: function () { self.reset(); } }, ['Reset']),
			el('button', { className: 'lte-btn lte-btn-primary', onclick: function () { self.stop(); } }, ['Stop'])
		]));

		if (warn) this.bar.appendChild(el('div', { className: 'lte-sim-warn', text: warn }));

		this.bar.appendChild(el('div', { className: 'lte-sim-log', text: this.log.join(' · ') }));
	};

	// Whether a symbol is left out of the simulation (drawn faded while simulating).
	function simUnsupported(model, cell)
	{
		var shape = simShape(model, cell);
		if (shape != null) return SIM[shape] == null && !SIM_PASSIVE.test(shape);
		return /^mxgraph\.electrical\./.test(parseStyle(model.getStyle(cell)).shape || '');
	}

	/** Works out how each cell is drawn in the current state: { cellId: style overrides }. The diagram itself is never changed. */
	Simulator.prototype.paint = function ()
	{
		var c = this.circuit, r = this.result, graph = this.graph, model = graph.getModel();
		var si = this.session.sheetIndex;
		var looks = this.looks = {};

		if (r == null) return;

		function nodeColor(node)
		{
			if (node == null) return null;
			var ps = r.pots[r.find(node)] || [];
			if (ps.some(function (p) { return LINE.test(p); })) return '#dc2626';
			if (ps.some(function (p) { return RETURN.test(p); })) return '#2563eb';
			return null;
		}

		Object.keys(model.cells).forEach(function (id)
		{
			var cell = model.cells[id];

			if (model.isEdge(cell))
			{
				var col = nodeColor(c.edgeNode[si + ':' + id]);
				if (col != null) looks[id] = { strokeColor: col, strokeWidth: 2 };
				return;
			}

			if (!model.isVertex(cell)) return;

			var info = c.cellInfo[si + ':' + id];

			if (info == null)
			{
				if (simUnsupported(model, cell)) looks[id] = { opacity: 30, textOpacity: 30 };
				return;
			}

			var d = c.devices[info.device];
			if (d == null || info.role === 'source') return;

			if (info.role === 'load')
			{
				if ((d.timer != null ? d.energised : d.active) || r.psuOn[si + ':' + id])
				{
					var lamp = /indicator_lamp/.test(model.getStyle(cell));
					looks[id] = lamp ? { strokeColor: '#d97706', fillColor: '#fde68a', strokeWidth: 2 } : { strokeColor: '#dc2626', fillColor: '#fee2e2', strokeWidth: 2 };
				}
				return;
			}

			// Contacts and switches: green while any of their pairs conducts, grey while open.
			var conducting = c.conductors.some(function (k)
			{
				return k.cell === si + ':' + id && (k.mode === 'ALWAYS' || (k.mode === 'NO' ? d.active : !d.active));
			});

			looks[id] = { strokeColor: conducting ? '#16a34a' : '#9ca3af', strokeWidth: 2 };
		});

		graph.refresh();
	};

	function showSimulationChecklist(ui)
	{
		var session = ui.lteSession;

		if (ui.lteSimulator != null) { ui.lteSimulator.stop(); return; }

		var circuit = buildCircuit(session);
		var ck = circuit.check;
		var ok = Object.keys(ck.ok).sort(naturalCompare);
		var no = Object.keys(ck.unsupported).sort(naturalCompare);
		var pots = Object.keys(circuit.potentialNodes).sort(naturalCompare);

		var items = [
			el('h3', { text: 'Can be simulated' }),
			el('p', { text: ok.length > 0 ? ok.join(', ') : 'Nothing yet: use the Control panel (IEC) symbols.' }),
			el('h3', { text: 'Supplies found' }),
			el('p', { text: pots.length > 0 ? pots.join(', ') : 'None. Add a supply or supply terminals (L/N, L1–L3, +24V/0V) and wire them up.' })
		];

		if (no.length > 0) items.push(el('h3', { text: 'Not simulated (greyed out)' }), el('p', { text: no.join(', ') }));
		if (ck.orphanContacts.length > 0) items.push(el('h3', { text: 'Contacts without a coil or switch' }), el('p', { text: ck.orphanContacts.join(', ') + ' — these stay in their rest position.' }));
		if (ck.looseEnds > 0) items.push(el('h3', { text: 'Loose wire ends' }), el('p', { text: ck.looseEnds + ' wire' + (ck.looseEnds === 1 ? ' has an end' : 's have ends') + ' not connected to anything.' }));

		var container = el('div', { className: 'lte-dialog lte-sim-check' }, [
			el('div', { className: 'lte-dialog-head' }, [el('h2', { text: 'Simulation checklist' })]),
			el('div', { className: 'lte-sim-items' }, items),
			el('div', { className: 'lte-dialog-foot' }, [
				el('div', { className: 'lte-usage', text: 'Runs in this browser. The diagram is not changed.' }),
				el('div', { className: 'lte-actions' }, [
					el('button', { className: 'lte-btn', onclick: function () { ui.hideDialog(); } }, [mxResources.get('cancel')]),
					el('button', { className: 'lte-btn lte-btn-primary', onclick: function ()
					{
						ui.hideDialog();
						session.syncSheet();
						ui.lteSimulator = new Simulator(ui);
						ui.lteSimulator.start(circuit);
					} }, ['Start simulation'])
				])
			])
		]);

		ui.showDialog(container, 520, 460, true, true);
	}

	// ------------------------------------------------------------------ read-only and simple mode

	var READ_ONLY_KEY = 'lte-read-only-on-open', SIMPLE_KEY = 'lte-simple-mode';

	function pref(key) { try { return localStorage.getItem(key) === '1'; } catch (e) { return false; } }
	function setPref(key, on) { try { localStorage.setItem(key, on ? '1' : '0'); } catch (e) { /* private mode */ } }

	/** Read-only: no editing, panels hidden, drag to pan; a bar offers Edit. */
	function setReadOnly(ui, on)
	{
		var graph = ui.editor.graph;
		if (!!ui.lteReadOnly === !!on) return;

		if (on)
		{
			if (ui.lteSimulator != null) ui.lteSimulator.stop();
			if (graph.isEditing()) graph.stopEditing();
			graph.clearSelection();

			ui.lteReadOnly = { split: ui.hsplitPosition, format: ui.formatWidth > 0, pan: graph.panningHandler.useLeftButtonForPanning };
			graph.setEnabled(false);
			graph.panningHandler.useLeftButtonForPanning = true;
			showEditMenus(ui, false);
			document.body.classList.add('lte-readonly');
			ui.hsplitPosition = 0;
			ui.toggleFormatPanel(false);
			ui.refresh();

			var bar = ui.lteReadOnlyBar = el('div', { className: 'lte-sim-bar lte-ro-bar', role: 'status' }, [
				el('div', { className: 'lte-sim-head' }, [
					el('strong', { text: 'Read-only' }),
					el('span', { className: 'lte-sim-hint', text: 'Drag to move around, wheel or toolbar to zoom.' }),
					el('button', { className: 'lte-btn lte-btn-primary', onclick: function () { setReadOnly(ui, false); } }, ['Edit'])
				])
			]);
			ui.diagramContainer.parentNode.appendChild(bar);
			bar.style.left = (ui.diagramContainer.offsetLeft + 12) + 'px';
			bar.style.top = (ui.diagramContainer.offsetTop + 10) + 'px';
		}
		else
		{
			var was = ui.lteReadOnly;
			ui.lteReadOnly = null;
			graph.setEnabled(true);
			graph.panningHandler.useLeftButtonForPanning = was.pan;
			showEditMenus(ui, true);
			document.body.classList.remove('lte-readonly');
			ui.hsplitPosition = was.split;
			ui.toggleFormatPanel(was.format);
			ui.refresh();
			if (ui.lteReadOnlyBar && ui.lteReadOnlyBar.parentNode) ui.lteReadOnlyBar.parentNode.removeChild(ui.lteReadOnlyBar);
			ui.lteReadOnlyBar = null;
		}
	}

	// Read-only and the simulator leave the diagram alone: no shortcuts, no undo/redo, and model changes are dropped
	// (loading a sheet still works). The Edit, Arrange and Extras menus are hidden while read-only.
	function installReadOnlyGuards(ui)
	{
		var session = ui.lteSession, editor = ui.editor, model = editor.graph.getModel();
		var blocked = function () { return ui.lteReadOnly != null || ui.lteSimulator != null; };

		var isEnabledForEvent = ui.keyHandler.isEnabledForEvent;
		ui.keyHandler.isEnabledForEvent = function () { return !blocked() && isEnabledForEvent.apply(this, arguments); };

		var execute = model.execute;
		model.execute = function () { if (ui.lteReadOnly == null || session.loading) return execute.apply(this, arguments); };

		['addSheet', 'duplicateSheet', 'deleteSheet', 'renameSheet', 'moveSheet'].forEach(function (name)
		{
			var fn = session[name];
			session[name] = function () { if (ui.lteReadOnly == null) return fn.apply(this, arguments); };
		});

		['undo', 'redo'].forEach(function (name)
		{
			var fn = ui[name];
			ui[name] = function () { if (!blocked()) return fn.apply(this, arguments); };
		});
	}

	function showEditMenus(ui, show)
	{
		if (ui.menubar == null) return;

		Array.prototype.forEach.call(ui.menubar.container.querySelectorAll('a.geItem'), function (a)
		{
			if (/^(Edit|Arrange|Extras)$/.test(a.textContent.trim())) a.style.display = show ? '' : 'none';
		});
	}

	// Simple mode: only the search and our electrical palettes; the general drawing palettes are hidden.
	var SIMPLE_KEEP = /^(search|lteSwitching|lteControl)$/;

	function applySimpleMode(ui)
	{
		var palettes = (ui.sidebar && ui.sidebar.palettes) || {};
		var on = pref(SIMPLE_KEY);

		Object.keys(palettes).forEach(function (id)
		{
			var p = palettes[id];
			if (p == null || SIMPLE_KEEP.test(id)) return;
			p.forEach(function (elt) { if (elt != null) elt.style.display = on ? 'none' : ''; });
		});
	}

	// ------------------------------------------------------------------ measure tool

	/** View → Measure: drag on the drawing to measure a distance in mm (Shift: horizontal, vertical or 45°). Esc or the
	 *  menu item again ends it. Draws on the overlay only; the diagram is not changed. */
	function Measure(ui)
	{
		var self = this, graph = ui.editor.graph;

		this.ui = ui;
		this.graph = graph;
		this.start = null;
		this.line = null;
		this.text = null;
		this.wasEnabled = graph.isEnabled();
		graph.clearSelection();
		graph.setEnabled(false);
		graph.container.style.cursor = 'crosshair';

		this.onDown = function (evt) { if (evt.button === 0) { evt.preventDefault(); evt.stopPropagation(); self.start = self.point(evt); self.draw(self.start); } };
		this.onMove = function (evt) { if (self.start != null) { evt.preventDefault(); self.draw(self.point(evt), evt.shiftKey); } };
		this.onUp = function () { self.start = null; };
		this.onKey = function (evt) { if (evt.key === 'Escape') self.stop(); };

		this.onView = function () { self.paint(); };
		graph.view.addListener(mxEvent.SCALE, this.onView);
		graph.view.addListener(mxEvent.TRANSLATE, this.onView);
		graph.view.addListener(mxEvent.SCALE_AND_TRANSLATE, this.onView);

		graph.container.addEventListener('mousedown', this.onDown, true);
		window.addEventListener('mousemove', this.onMove, true);
		window.addEventListener('mouseup', this.onUp, true);
		window.addEventListener('keydown', this.onKey, true);
	}

	// Point in diagram units, snapped to the grid unless Alt is held.
	Measure.prototype.point = function (evt)
	{
		var graph = this.graph, view = graph.view;
		var pt = mxUtils.convertPoint(graph.container, evt.clientX, evt.clientY);
		var x = pt.x / view.scale - view.translate.x, y = pt.y / view.scale - view.translate.y;

		if (!evt.altKey && graph.isGridEnabled()) { x = graph.snap(x); y = graph.snap(y); }

		return new mxPoint(x, y);
	};

	Measure.prototype.draw = function (end, constrain)
	{
		var graph = this.graph, view = graph.view, s = view.scale, t = view.translate;
		var a = this.start, dx = end.x - a.x, dy = end.y - a.y;

		if (constrain)
		{
			var ang = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4), len = Math.sqrt(dx * dx + dy * dy);
			dx = Math.round(Math.cos(ang) * len); dy = Math.round(Math.sin(ang) * len);
		}

		var mm = function (v) { return (Math.abs(v) / MM).toFixed(1).replace(/\.0$/, ''); };

		this.last = { a: a, b: new mxPoint(a.x + dx, a.y + dy),
			label: mm(Math.sqrt(dx * dx + dy * dy)) + ' mm' + ((dx !== 0 && dy !== 0) ? '  (' + mm(dx) + ' × ' + mm(dy) + ')' : '') };
		this.paint();
	};

	// Draws the last measurement at the current zoom and scroll.
	Measure.prototype.paint = function ()
	{
		if (this.last == null) return;

		var view = this.graph.view, s = view.scale, t = view.translate;
		var a = this.last.a, b = this.last.b, label = this.last.label;
		var pts = [new mxPoint((a.x + t.x) * s, (a.y + t.y) * s), new mxPoint((b.x + t.x) * s, (b.y + t.y) * s)];

		if (this.line == null)
		{
			this.line = new mxPolyline(pts, '#dc2626', 1.5);
			this.line.isDashed = true;
			this.line.init(view.getOverlayPane());
			this.text = new mxText(label, new mxRectangle(), mxConstants.ALIGN_LEFT, mxConstants.ALIGN_BOTTOM, '#dc2626', 'Helvetica', 12);
			this.text.background = '#ffffff';
			this.text.init(view.getOverlayPane());
		}

		this.line.points = pts;
		this.line.redraw();
		this.text.value = label;
		this.text.bounds = new mxRectangle(pts[1].x + 8, pts[1].y - 8, 0, 0);
		this.text.redraw();
		this.ui.lteMeasured = label;
	};

	Measure.prototype.stop = function ()
	{
		var graph = this.graph;

		graph.container.removeEventListener('mousedown', this.onDown, true);
		window.removeEventListener('mousemove', this.onMove, true);
		window.removeEventListener('mouseup', this.onUp, true);
		window.removeEventListener('keydown', this.onKey, true);
		graph.view.removeListener(this.onView);
		if (this.line != null) { this.line.destroy(); this.text.destroy(); }
		graph.container.style.cursor = '';
		graph.setEnabled(this.wasEnabled);
		this.ui.lteMeasure = null;
	};

	// ------------------------------------------------------------------ About

	function showAbout(ui)
	{
		var container = el('div', { className: 'lte-dialog lte-about' }, [
			el('img', { src: 'assets/logo.svg', alt: '', width: '72', height: '72' }),
			el('h2', { text: APP_NAME }),
			el('div', { className: 'lte-sub', text: 'Version ' + VERSION + ' · electrical diagram editor' }),
			el('p', { text: 'Diagrams are stored in this browser only (IndexedDB). Nothing is sent to a server. Use My diagrams → Back up all diagrams to keep a copy or move diagrams to another computer.' }),
			el('p', { className: 'lte-sub' }, [
				'Built on the open-source mxGraph library and draw.io electrical symbols (Apache License 2.0). ',
				el('a', { href: 'THIRD_PARTY_NOTICES.md', target: '_blank' }, ['Third-party notices'])
			]),
			el('button', { className: 'lte-btn', onclick: function () { ui.hideDialog(); } }, [mxResources.get('close')])
		]);

		ui.showDialog(container, 380, 330, true, true);
	}

	// ------------------------------------------------------------------ start-up

	// ------------------------------------------------------------------ sheets (pages)

	// A diagram is a list of sheets. One sheet is stored as a plain <mxGraphModel>; several as a draw.io <mxfile> with one
	// <diagram> per sheet (uncompressed), so draw.io opens them too.
	var SHEET_TOKEN = '{{sheet}}';

	function sheetId()
	{
		return 'sheet-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
	}

	function parseSheets(text)
	{
		text = Graph.zapGremlins(String(text || '').replace(/^\uFEFF/, '').trim());
		var doc = mxUtils.parseXml(text);
		var root = doc.documentElement;

		if (root == null || root.nodeName === 'parsererror' || doc.getElementsByTagName('parsererror').length > 0)
		{
			throw new Error('This file is not a diagram (it is not valid XML).');
		}

		if (root.nodeName === 'mxGraphModel') return [{ id: sheetId(), name: 'Sheet 1', xml: mxUtils.getXml(root) }];

		if (root.nodeName === 'mxfile')
		{
			var pages = Array.prototype.filter.call(root.childNodes, function (n) { return n.nodeName === 'diagram'; });

			if (pages.length === 0) throw new Error('This draw.io file has no pages.');

			return pages.map(function (page, i)
			{
				var model = page.getElementsByTagName('mxGraphModel')[0];
				var xml = (model != null) ? mxUtils.getXml(model) : Graph.decompress(mxUtils.trim(mxUtils.getTextContent(page)));

				if (xml == null || xml.indexOf('<mxGraphModel') < 0) throw new Error('Page ' + (i + 1) + ' of this file could not be read.');

				return { id: page.getAttribute('id') || sheetId(), name: page.getAttribute('name') || ('Sheet ' + (i + 1)), xml: xml };
			});
		}

		throw new Error('This file is not a diagram (expected <mxGraphModel> or <mxfile>, found <' + root.nodeName + '>).');
	}

	function sheetsToXml(sheets)
	{
		if (sheets.length === 1 && sheets[0].name === 'Sheet 1') return sheets[0].xml;

		var doc = mxUtils.createXmlDocument();
		var file = doc.createElement('mxfile');
		file.setAttribute('host', APP_NAME);
		file.setAttribute('version', VERSION);

		sheets.forEach(function (s)
		{
			var d = doc.createElement('diagram');
			d.setAttribute('id', s.id);
			d.setAttribute('name', s.name);
			d.appendChild(doc.importNode(mxUtils.parseXml(s.xml).documentElement, true));
			file.appendChild(d);
		});

		return mxUtils.getXml(file);
	}

	function decodeModel(xml)
	{
		var doc = mxUtils.parseXml(xml);
		var model = new mxGraphModel();
		new mxCodec(doc).decode(doc.documentElement, model);

		return { model: model, node: doc.documentElement };
	}

	function encodeModel(model, node)
	{
		var out = new mxCodec(mxUtils.createXmlDocument()).encode(model);

		for (var i = 0; i < node.attributes.length; i++) out.setAttribute(node.attributes[i].name, node.attributes[i].value);

		return mxUtils.getXml(out);
	}

	// Style string → object. Named styles (a word without "=") are ignored except as _name; enough for shape and flags.
	function parseStyle(style)
	{
		var out = {};

		String(style || '').split(';').forEach(function (part)
		{
			var i = part.indexOf('=');
			if (i > 0) out[part.substring(0, i)] = part.substring(i + 1);
			else if (part) out._name = out._name || part;
		});

		return out;
	}

	Session.prototype.syncSheet = function ()
	{
		if (this.sheets != null && this.sheets[this.sheetIndex] != null)
		{
			this.sheets[this.sheetIndex].xml = mxUtils.getXml(this.editor.getGraphXml());
		}
	};

	/** Shows sheet i in the editor, without treating it as an edit. */
	Session.prototype.showSheet = function (i)
	{
		var sheet = this.sheets[i];

		this.loading = true;

		try
		{
			if (sheet.xml != null)
			{
				// Page settings the sheet doesn't set itself go back to the defaults, not the previous sheet's.
				this.editor.resetGraph();
				this.editor.setGraphXml(mxUtils.parseXml(sheet.xml).documentElement);
			}
			else
			{
				this.graph.model.clear();
				this.editor.resetGraph();
			}

			this.editor.undoManager.clear();
		}
		finally
		{
			this.loading = false;
		}

		this.sheetIndex = i;
		this.xrefIndex = null;
		this.graph.refresh();
		if (this.ui.lteRenderTabs) this.ui.lteRenderTabs();
	};

	Session.prototype.switchSheet = function (i)
	{
		if (i === this.sheetIndex || i < 0 || i >= this.sheets.length) return;
		if (this.graph.isEditing()) this.graph.stopEditing();

		this.syncSheet();
		this.showSheet(i);
	};

	/** XML of a blank sheet with the current sheet's page settings. */
	Session.prototype.blankSheetXml = function ()
	{
		var node = this.editor.getGraphXml();
		var doc = node.ownerDocument;
		var root = doc.createElement('root');
		var c0 = doc.createElement('mxCell');
		var c1 = doc.createElement('mxCell');

		c0.setAttribute('id', '0');
		c1.setAttribute('id', '1');
		c1.setAttribute('parent', '0');
		root.appendChild(c0);
		root.appendChild(c1);

		while (node.firstChild != null) node.removeChild(node.firstChild);
		node.appendChild(root);

		return mxUtils.getXml(node);
	};

	Session.prototype.sheetName = function ()
	{
		var names = {};
		this.sheets.forEach(function (s) { names[s.name.toLowerCase()] = true; });

		for (var n = this.sheets.length + 1; ; n++)
		{
			if (!names[('Sheet ' + n).toLowerCase()]) return 'Sheet ' + n;
		}
	};

	/** New sheet after the current one. It gets the same frame and title block, with the sheet number automatic. */
	Session.prototype.addSheet = function ()
	{
		if (this.graph.isEditing()) this.graph.stopEditing();
		this.syncSheet();

		var frame = findSheet(this.graph);
		var data = null;

		if (frame != null && mxUtils.isNode(frame.value))
		{
			data = {};
			['size', 'orientation'].concat(SHEET_FIELDS.map(function (f) { return f[0]; })).forEach(function (k)
			{
				data[k] = frame.value.getAttribute(k) || '';
			});
			data.sheet = '';
		}

		var at = this.sheetIndex + 1;
		this.sheets.splice(at, 0, { id: sheetId(), name: this.sheetName(), xml: this.blankSheetXml() });
		this.showSheet(at);

		if (data != null)
		{
			this.loading = true;
			try { this.graph.model.add(this.graph.getDefaultParent(), buildSheet(data).cell, 0); }
			finally { this.loading = false; }
			this.editor.undoManager.clear();
		}

		this.changed();
	};

	Session.prototype.duplicateSheet = function (i)
	{
		this.syncSheet();
		var src = this.sheets[i];
		this.sheets.splice(i + 1, 0, { id: sheetId(), name: src.name + ' (copy)', xml: src.xml });
		this.showSheet(i + 1);
		this.changed();
	};

	Session.prototype.deleteSheet = function (i)
	{
		if (this.sheets.length < 2) return;
		if (!mxUtils.confirm('Delete sheet "' + this.sheets[i].name + '"? The version history keeps the diagram as it was.')) return;

		this.syncSheet();
		this.sheets.splice(i, 1);
		this.showSheet(Math.min(i, this.sheets.length - 1));
		this.changed();
	};

	Session.prototype.renameSheet = function (i)
	{
		var name = window.prompt('Sheet name', this.sheets[i].name);

		if (name == null || !name.trim() || name.trim() === this.sheets[i].name) return;

		this.sheets[i].name = name.trim();
		if (this.ui.lteRenderTabs) this.ui.lteRenderTabs();
		this.changed();
	};

	Session.prototype.moveSheet = function (i, to)
	{
		if (to < 0 || to >= this.sheets.length || to === i) return;

		this.syncSheet();
		var current = this.sheets[this.sheetIndex];
		var s = this.sheets.splice(i, 1)[0];
		this.sheets.splice(to, 0, s);
		this.sheetIndex = this.sheets.indexOf(current);
		this.xrefIndex = null;
		this.graph.refresh();
		if (this.ui.lteRenderTabs) this.ui.lteRenderTabs();
		this.changed();
	};

	/** Runs fn(model, sheetIndex, sheet) for every sheet: the live model for the open sheet, a decoded copy for others. */
	Session.prototype.eachSheetModel = function (fn)
	{
		this.syncSheet();

		for (var i = 0; i < this.sheets.length; i++)
		{
			if (i === this.sheetIndex) fn(this.graph.getModel(), i, this.sheets[i], null);
			else
			{
				var d = decodeModel(this.sheets[i].xml);
				fn(d.model, i, this.sheets[i], d.node);
			}
		}
	};

	/** Device tags on all sheets except the open one. */
	Session.prototype.otherSheetTags = function ()
	{
		var out = [];
		var self = this;

		this.sheets.forEach(function (s, i)
		{
			if (i !== self.sheetIndex && s.xml != null) out = out.concat(sheetTags(s));
		});

		return out;
	};

	function createSheetTabs(ui)
	{
		var session = ui.lteSession;
		var bar = el('div', { className: 'lte-tabs' });

		bar.style.height = '30px';
		ui.tabContainer = bar;
		ui.container.appendChild(bar);

		function tabMenu(i, evt)
		{
			var menu = new mxPopupMenu(function (m)
			{
				m.addItem('Rename…', null, function () { session.renameSheet(i); });
				m.addItem('Duplicate', null, function () { session.duplicateSheet(i); });
				m.addSeparator();
				m.addItem('Move left', null, function () { session.moveSheet(i, i - 1); }, null, null, i > 0);
				m.addItem('Move right', null, function () { session.moveSheet(i, i + 1); }, null, null, i < session.sheets.length - 1);
				m.addSeparator();
				m.addItem('Delete', null, function () { session.deleteSheet(i); }, null, null, session.sheets.length > 1);
			});

			menu.div.className += ' geMenubarMenu';
			menu.smartSeparators = true;
			menu.showDisabled = true;
			menu.autoExpand = true;
			menu.hideMenu = mxUtils.bind(menu, function ()
			{
				mxPopupMenu.prototype.hideMenu.apply(this, arguments);
				this.destroy();
			});
			menu.popup(evt.clientX + 1, evt.clientY + 1, null, evt);
			ui.setCurrentMenu(menu);
		}

		ui.lteRenderTabs = function ()
		{
			bar.innerHTML = '';

			var add = el('button', { className: 'lte-tab-add', title: 'New sheet', 'aria-label': 'New sheet', onclick: function () { session.addSheet(); } }, ['+']);
			bar.appendChild(add);

			var list = el('div', { className: 'lte-tab-list', role: 'tablist' });

			session.sheets.forEach(function (s, i)
			{
				var tab = el('button', { className: 'lte-tab' + (i === session.sheetIndex ? ' lte-tab-on' : ''), role: 'tab',
					'aria-selected': String(i === session.sheetIndex), title: s.name + ' — double-click to rename, right-click for more' }, [s.name]);

				tab.addEventListener('click', function () { session.switchSheet(i); });
				tab.addEventListener('dblclick', function () { session.renameSheet(i); });
				tab.addEventListener('contextmenu', function (evt) { evt.preventDefault(); tabMenu(i, evt); });
				list.appendChild(tab);
			});

			bar.appendChild(list);
			bar.appendChild(el('span', { className: 'lte-tab-count', text: session.sheets.length + ' sheet' + (session.sheets.length === 1 ? '' : 's') }));

			var on = list.querySelector('.lte-tab-on');
			if (on != null && on.scrollIntoView) on.scrollIntoView({ block: 'nearest', inline: 'nearest' });
		};

		ui.refresh();
	}

	// ------------------------------------------------------------------ control panel symbols and ratings

	// Ratings stored on a symbol (as attributes of its value) and shown in its label.
	var RATING_FIELDS = [
		['tag', 'Tag', '-Q1'],
		['description', 'Description', 'Main switch'],
		['voltage', 'Voltage', '400 V'],
		['frequency', 'Frequency', '50 Hz'],
		['phases', 'Phases', '3PH / 3N~ / 1PH'],
		['current', 'Rated current', '16 A'],
		['power', 'Power', '7.5 kW'],
		['setting', 'Setting / range', '4-6.3 A'],
		['coilVoltage', 'Coil / control voltage', '24 V DC'],
		['breakingCapacity', 'Breaking capacity', '10 kA'],
		['cableType', 'Cable type', 'H07RN-F', 'cable'],
		['cores', 'Cores × cross-section', '4G1.5', 'cable'],
		['length', 'Length', '12 m', 'cable'],
		['from', 'From', '-X1 (panel)', 'cable'],
		['to', 'To', '-M1 (pump)', 'cable'],
		['manufacturer', 'Manufacturer', ''],
		['partNo', 'Part number', '']
	];
	var LABEL_FIELDS = ['voltage', 'frequency', 'phases', 'current', 'power', 'setting', 'coilVoltage', 'breakingCapacity', 'cableType', 'cores', 'length'];
	// Fields for cables only: [.., .., .., 'cable']. Cables don't show the device ratings.
	var CABLE_SKIP = ['frequency', 'phases', 'current', 'power', 'setting', 'coilVoltage', 'breakingCapacity'];

	function isCableShape(shape)
	{
		return /(^|\.)cable$/.test(shape || '');
	}

	/** The ratings fields that apply to a cell's symbol. */
	function fieldsFor(graph, cell)
	{
		var cable = isCableShape(graph.getCellStyle(cell).shape);

		return RATING_FIELDS.filter(function (f) { return cable ? CABLE_SKIP.indexOf(f[0]) < 0 : f[3] !== 'cable'; });
	}

	var CTRL = 'mxgraph.lte.control.';
	var CTRL_STYLE = 'html=1;pointerEvents=1;labelPosition=right;verticalLabelPosition=middle;align=left;verticalAlign=middle;' +
		'spacingLeft=2;fontSize=10;dashed=0;shadow=0;';

	// [shape name, width, height, palette title, search tags, default ratings]
	var CONTROL = [
		['AC Source', 40, 60, 'AC source', 'ac alternating voltage source supply generator', { tag: '-G1', voltage: '230 V', frequency: '50 Hz' }],
		['DC Source', 40, 60, 'DC source', 'dc direct voltage source supply battery', { tag: '-G1', voltage: '24 V DC' }],
		['AC Symbol', 30, 16, 'AC (~)', 'ac alternating current sine symbol tilde', null],
		['DC Symbol', 30, 16, 'DC (=)', 'dc direct current symbol', null],
		['Supply 3 Phase N PE', 100, 40, 'Supply 3~ N PE', 'supply incoming mains feed 3 phase l1 l2 l3 n pe 400v', { voltage: '400 V', frequency: '50 Hz', phases: '3N~' }],
		['Supply 1 Phase N PE', 60, 40, 'Supply 1~ N PE', 'supply incoming mains feed single phase l n pe 230v', { voltage: '230 V', frequency: '50 Hz', phases: '1N~' }],
		['Main Terminals 3PH N PE', 110, 60, 'Main supply terminals 3PH N PE', 'main power supply incoming terminals 3ph 400vac l1 l2 l3 n pe x0', { tag: '-X0', description: 'Main power supply', voltage: '400 V AC', frequency: '50 Hz', phases: '3PH' }],
		['Main Terminals 3PH PE', 90, 60, 'Main supply terminals 3PH PE', 'main power supply incoming terminals 3ph 400vac l1 l2 l3 pe x0 no neutral', { tag: '-X0', description: 'Main power supply', voltage: '400 V AC', frequency: '50 Hz', phases: '3PH' }],
		['Main Terminals 1PH N PE', 70, 60, 'Supply terminals 1PH N PE', 'power supply terminals 1ph 230vac l n pe', { tag: '-X1', description: 'Power supply', voltage: '230 V AC', frequency: '50 Hz', phases: '1PH' }],
		['Terminals 24VDC', 50, 60, 'Terminals 24 V DC', 'control voltage terminals 24vdc 0v dc supply', { tag: '-X2', description: 'Control voltage', voltage: '24 V DC' }],
		['Transformer 1 Phase', 40, 80, 'Control transformer', 'transformer control isolating', { tag: '-T1', voltage: '400/230 V', power: '250 VA' }],
		['Protective Earth', 30, 36, 'Protective earth', 'pe protective earth ground', null],
		['Contactor 3P', 75, 60, 'Contactor 3-pole', 'contactor main contacts 3 pole km', { tag: '-K1', voltage: '400 V', current: '9 A', coilVoltage: '24 V DC' }],
		['Circuit Breaker 3P', 75, 60, 'Circuit breaker 3-pole (MCCB)', 'circuit breaker mccb mcb 3 pole', { tag: '-Q1', voltage: '400 V', current: '63 A', breakingCapacity: '25 kA' }],
		['Motor Protection Breaker 3P', 95, 60, 'Motor protection breaker', 'motor protection circuit breaker mpcb thermal magnetic gv2', { tag: '-Q1', setting: '4-6.3 A' }],
		['Thermal Overload Relay 3P', 75, 60, 'Thermal overload relay', 'thermal overload relay bimetal', { tag: '-F1', setting: '4-6 A' }],
		['Switch Disconnector Fuse 3P', 75, 60, 'Switch disconnector with fuses', 'switch disconnector fuse main switch isolator', { tag: '-Q0', voltage: '400 V', current: '400 A' }],
		['Disconnector 3P', 75, 60, 'Disconnector 3-pole', 'disconnector isolator 3 pole', { tag: '-Q0', current: '63 A' }],
		['Circuit Breaker 1P', 35, 60, 'Circuit breaker 1-pole (MCB)', 'circuit breaker mcb single pole', { tag: '-F1', current: 'C6 A' }],
		['Contactor NO', 35, 60, 'Contactor main contact', 'contactor contact single', { tag: '-K1' }],
		['NO Contact', 35, 60, 'NO contact', 'make contact normally open no auxiliary relay', { tag: '-K1' }],
		['NC Contact', 35, 60, 'NC contact', 'break contact normally closed nc auxiliary relay', { tag: '-K1' }],
		['Changeover Contact', 40, 60, 'Changeover contact', 'changeover contact relay co spdt', { tag: '-K1' }],
		['Fuse', 20, 60, 'Fuse', 'fuse', { tag: '-F1', current: '2 A' }],
		['Pushbutton NO', 50, 60, 'Pushbutton NO', 'pushbutton start push button make', { tag: '-S1', description: 'Start' }],
		['Pushbutton NC', 50, 60, 'Pushbutton NC', 'pushbutton stop push button break', { tag: '-S2', description: 'Stop' }],
		['Emergency Stop', 55, 60, 'Emergency stop', 'emergency stop e-stop mushroom', { tag: '-S0', description: 'Emergency stop' }],
		['Selector Switch NO', 50, 60, 'Selector switch', 'selector switch rotary', { tag: '-S3' }],
		['Coil', 30, 60, 'Coil (contactor / relay)', 'coil contactor relay', { tag: '-K1', coilVoltage: '24 V DC' }],
		['Timer Coil On Delay', 44, 60, 'Timer relay, on-delay', 'timer relay coil on delay ton pull in delayed', { tag: '-K1', coilVoltage: '24 V DC', setting: '5 s' }],
		['Timer Coil Off Delay', 44, 60, 'Timer relay, off-delay', 'timer relay coil off delay tof drop out release delayed', { tag: '-K1', coilVoltage: '24 V DC', setting: '5 s' }],
		['Indicator Lamp', 30, 60, 'Indicator lamp', 'indicator lamp pilot light signal', { tag: '-P1', voltage: '24 V DC' }],
		['Heater', 30, 60, 'Heater', 'heater heating element', { tag: '-E1', voltage: '230 V', power: '1 kW' }],
		['Motor 3 Phase', 66, 62, 'Motor 3~', 'motor three phase induction', { tag: '-M1', voltage: '400 V', frequency: '50 Hz', power: '0.75 kW' }],
		['Terminal', 10, 30, 'Terminal', 'terminal', { tag: '-X1:1' }],
		['Terminal Strip 6', 95, 30, 'Terminal strip', 'terminal strip block', { tag: '-X1' }],
		['Cable', 80, 16, 'Cable', 'cable wire harness multicore conductors w', { tag: '-W1', cores: '4G1.5' }],
		['Off Sheet Connector', 24, 30, 'Off-sheet connector', 'off sheet page connector interruption point continuation link arrow', { tag: 'A1' }],
		['Variable Frequency Drive', 60, 84, 'Frequency drive (VFD)', 'vfd variable frequency drive inverter', { tag: '-U1', voltage: '400 V', frequency: '50 Hz', power: '7.5 kW' }],
		['Power Supply AC DC', 50, 60, 'Power supply AC/DC', 'power supply psu 24v dc', { tag: '-G1', voltage: '230 V AC / 24 V DC', current: '5 A' }],
		['Solid State Relay', 55, 60, 'Solid state relay', 'ssr solid state relay', { tag: '-K1', current: '25 A', coilVoltage: '24 V DC' }],
		['Phase Monitoring Relay', 60, 64, 'Phase monitoring relay', 'phase monitoring relay sequence loss', { tag: '-K1', voltage: '400 V' }],
		['Surge Protective Device', 40, 60, 'Surge protective device', 'surge protective device spd arrester', { tag: '-F1', voltage: '275 V' }],
		['PLC CPU', 90, 60, 'PLC CPU', 'plc cpu controller', { tag: '-A1' }],
		['PLC Digital Input 8', 170, 60, 'PLC digital inputs', 'plc digital input di module', { tag: '-A2', coilVoltage: '24 V DC' }],
		['PLC Digital Output 8', 170, 60, 'PLC digital outputs', 'plc digital output do module', { tag: '-A3', coilVoltage: '24 V DC' }],
		['PLC Analog Input 4', 170, 60, 'PLC analog inputs', 'plc analog input ai module 4-20ma', { tag: '-A4' }],
		['PLC Analog Output 4', 170, 60, 'PLC analog outputs', 'plc analog output ao module', { tag: '-A5' }],
		['Ethernet Switch 5 Port', 110, 50, 'Ethernet switch', 'ethernet switch network profinet', { tag: '-A6' }]
	];

	function shapeStyleName(name)
	{
		return CTRL + name.toLowerCase().replace(/ /g, '_');
	}

	function escapeHtml(s)
	{
		return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
	}

	// The label a symbol shows: tag, description, then the ratings that are filled in.
	function ratingsLabel(get)
	{
		var lines = [];
		var tag = get('tag'), desc = get('description');

		if (tag) lines.push('<b>' + escapeHtml(tag) + '</b>');
		if (desc) lines.push(escapeHtml(desc));

		var first = ['voltage', 'frequency', 'phases'].map(get).filter(Boolean);
		var rest = LABEL_FIELDS.slice(3).map(get).filter(Boolean);

		if (first.length > 0) lines.push(escapeHtml(first.join(' ')));
		if (rest.length > 0) lines.push(escapeHtml(rest.join(', ')));

		return lines.join('<br>');
	}

	function ratingsValue(ratings)
	{
		var obj = mxUtils.createXmlDocument().createElement('object');

		RATING_FIELDS.forEach(function (f) { if (f[3] == null || ratings[f[0]]) obj.setAttribute(f[0], ratings[f[0]] || ''); });
		obj.setAttribute('label', ratingsLabel(function (k) { return ratings[k] || ''; }));

		return obj;
	}

	function createControlEntries(sidebar)
	{
		return CONTROL.map(function (c)
		{
			var name = c[0], w = c[1], h = c[2], title = c[3], tags = 'electrical control panel iec ' + c[4], ratings = c[5];
			var style = 'shape=' + shapeStyleName(name) + ';' + CTRL_STYLE;

			return sidebar.addEntry(tags, function ()
			{
				var cell = new mxCell((ratings != null) ? ratingsValue(ratings) : '', new mxGeometry(0, 0, w, h), style);
				cell.vertex = true;

				return sidebar.createVertexTemplateFromCells([cell], w, h, title, false, false);
			});
		});
	}

	// Writes ratings to a symbol (one undo step) and rebuilds its label.
	function applyRatings(graph, cell, vals, showOnLabel, inBom)
	{
		var model = graph.getModel();
		var value = model.getValue(cell);
		var next = mxUtils.isNode(value) ? value.cloneNode(true) : mxUtils.createXmlDocument().createElement('object');
		var get = function (k) { return String(vals[k] || '').trim(); };

		// Only the fields given: a cable's form leaves the device ratings as they are, and the other way round.
		RATING_FIELDS.forEach(function (f) { if (f[0] in vals) next.setAttribute(f[0], get(f[0])); });

		if (inBom) next.removeAttribute('bom');
		else next.setAttribute('bom', '0');

		if (showOnLabel)
		{
			next.removeAttribute('lteLabel');
			next.setAttribute('label', ratingsLabel(get));
		}
		else
		{
			next.setAttribute('lteLabel', 'off');
			next.setAttribute('label', get('tag') ? '<b>' + escapeHtml(get('tag')) + '</b>' : '');
		}

		model.beginUpdate();
		try
		{
			model.setValue(cell, next);
			if (!graph.isHtmlLabel(cell)) graph.setCellStyles('html', '1', [cell]);
		}
		finally
		{
			model.endUpdate();
		}
	}

	// Ratings dialog for one symbol. Writes the fields as attributes and rebuilds the label from them.
	function showRatings(ui, cell)
	{
		var graph = ui.editor.graph;
		var model = graph.getModel();
		var value = model.getValue(cell);
		var isObj = mxUtils.isNode(value);
		var current = {};

		RATING_FIELDS.forEach(function (f)
		{
			current[f[0]] = isObj ? (value.getAttribute(f[0]) || '') : '';
		});

		// A plain text label becomes the description, so nothing typed earlier is lost.
		if (!isObj && value != null && String(value).length > 0)
		{
			var tmp = document.createElement('div');
			tmp.innerHTML = graph.isHtmlLabel(cell) ? String(value) : escapeHtml(value);
			current.description = tmp.textContent;
		}

		var inputs = {};
		var grid = el('div', { className: 'lte-form' });
		var fields = fieldsFor(graph, cell);

		fields.forEach(function (f)
		{
			var id = 'lte-r-' + f[0];
			inputs[f[0]] = el('input', { type: 'text', id: id, className: 'lte-input', placeholder: f[2] ? 'e.g. ' + f[2] : '' });
			inputs[f[0]].value = current[f[0]];
			grid.appendChild(el('label', { 'for': id, text: f[1] }));
			grid.appendChild(inputs[f[0]]);
		});

		var inBom = el('input', { type: 'checkbox', id: 'lte-r-bom' });
		inBom.checked = !isObj || value.getAttribute('bom') !== '0';

		var showOnLabel = el('input', { type: 'checkbox', id: 'lte-r-show' });
		showOnLabel.checked = !isObj || value.getAttribute('lteLabel') !== 'off';

		function apply()
		{
			var vals = {};
			fields.forEach(function (f) { vals[f[0]] = inputs[f[0]].value; });
			applyRatings(graph, cell, vals, showOnLabel.checked, inBom.checked);
			ui.hideDialog();
		}

		var container = el('div', { className: 'lte-dialog' }, [
			el('div', { className: 'lte-dialog-head' }, [el('h2', { text: 'Ratings' })]),
			grid,
			el('label', { className: 'lte-check', 'for': 'lte-r-show' }, [showOnLabel, ' Show ratings on the drawing (otherwise only the tag)']),
			el('label', { className: 'lte-check lte-check-tight', 'for': 'lte-r-bom' }, [inBom, ' Include in the bill of materials']),
			el('div', { className: 'lte-dialog-foot' }, [
				el('div', { className: 'lte-usage', text: 'Empty fields are left off the drawing.' }),
				el('div', { className: 'lte-actions' }, [
					el('button', { className: 'lte-btn', onclick: function () { ui.hideDialog(); } }, [mxResources.get('cancel')]),
					el('button', { className: 'lte-btn lte-btn-primary', onclick: apply }, [mxResources.get('apply')])
				])
			])
		]);

		container.addEventListener('keydown', function (evt)
		{
			if (evt.key === 'Enter' && evt.target.nodeName === 'INPUT') { evt.preventDefault(); apply(); }
		});

		ui.showDialog(container, 420, 590, true, true);
		inputs.tag.focus();
		inputs.tag.select();
	}

	// ------------------------------------------------------------------ sheet frame and title block

	var MM = 100 / 25.4;   // drawing units (1/100 inch, as the page formats use) per millimetre
	var SHEETS = { A4: [210, 297], A3: [297, 420], A2: [420, 594], A1: [594, 841], A0: [841, 1189] };
	var SHEET_FIELDS = [
		['company', 'Company', ''], ['project', 'Project', ''], ['customer', 'Customer', ''],
		['title', 'Drawing title', 'e.g. Control circuit, extruder'], ['drawingNo', 'Drawing number', 'e.g. LCP-EX-0101'],
		['revision', 'Revision', 'e.g. A'], ['sheet', 'Sheet', 'automatic: 1 / 74'], ['date', 'Date', ''],
		['drawn', 'Drawn', ''], ['checked', 'Checked', ''], ['approved', 'Approved', '']
	];

	function isSheetCell(graph, cell)
	{
		var model = graph.getModel();

		for (var c = cell; c != null && c !== model.getRoot(); c = model.getParent(c))
		{
			if (model.isVertex(c) && /(^|;)lteSheet=1(;|$)/.test(model.getStyle(c) || '')) return true;
		}

		return false;
	}

	function findSheet(graph)
	{
		var model = graph.getModel();
		var parent = graph.getDefaultParent();

		for (var i = 0; i < model.getChildCount(parent); i++)
		{
			var c = model.getChildAt(parent, i);
			if (/(^|;)lteSheet=1(;|$)/.test(model.getStyle(c) || '')) return c;
		}

		return null;
	}

	function sheetFormat(size, orientation)
	{
		var mm = SHEETS[size] || SHEETS.A3;
		var w = Math.round(mm[0] * MM), h = Math.round(mm[1] * MM);
		return (orientation === 'portrait') ? new mxRectangle(0, 0, w, h) : new mxRectangle(0, 0, h, w);
	}

	// The frame as one locked group: border, zone markers (numbers across, letters down, about 50 mm each) and the
	// title block in the bottom right corner. Its value keeps the size and the title block fields.
	function buildSheet(data)
	{
		var fmt = sheetFormat(data.size, data.orientation);
		var W = fmt.width, H = fmt.height;
		var M = 10 * MM, Z = 5 * MM;
		var LINE = 'fillColor=none;strokeColor=#000000;pointerEvents=0;connectable=0;';
		var TEXT = 'text;html=1;align=center;verticalAlign=middle;fontSize=9;pointerEvents=0;connectable=0;';

		var value = mxUtils.createXmlDocument().createElement('object');
		value.setAttribute('label', '');
		['size', 'orientation'].concat(SHEET_FIELDS.map(function (f) { return f[0]; })).forEach(function (k)
		{
			value.setAttribute(k, data[k] || '');
		});

		var group = new mxCell(value, new mxGeometry(0, 0, W, H), 'group;lteSheet=1;locked=1;pointerEvents=0;connectable=0;');
		group.vertex = true;
		group.connectable = false;

		function add(label, x, y, w, h, style)
		{
			var c = new mxCell(label, new mxGeometry(x, y, w, h), style);
			c.vertex = true;
			c.connectable = false;
			group.insert(c);
			return c;
		}

		function line(x1, y1, x2, y2)
		{
			var e = new mxCell('', new mxGeometry(0, 0, 0, 0), 'endArrow=none;html=1;strokeColor=#000000;pointerEvents=0;');
			e.edge = true;
			e.geometry.relative = true;
			e.geometry.setTerminalPoint(new mxPoint(x1, y1), true);
			e.geometry.setTerminalPoint(new mxPoint(x2, y2), false);
			group.insert(e);
		}

		add('', M, M, W - 2 * M, H - 2 * M, LINE + 'strokeWidth=1;');
		add('', M + Z, M + Z, W - 2 * (M + Z), H - 2 * (M + Z), LINE + 'strokeWidth=2;');

		var innerW = W - 2 * (M + Z), innerH = H - 2 * (M + Z);
		var cols = Math.max(2, Math.round(innerW / (50 * MM) / 2) * 2);
		var rows = Math.max(2, Math.round(innerH / (50 * MM) / 2) * 2);
		var cw = innerW / cols, rh = innerH / rows;

		for (var i = 0; i < cols; i++)
		{
			var x = M + Z + i * cw;
			add(String(i + 1), x, M, cw, Z, TEXT);
			add(String(i + 1), x, H - M - Z, cw, Z, TEXT);
			if (i > 0) { line(x, M, x, M + Z); line(x, H - M - Z, x, H - M); }
		}

		for (var j = 0; j < rows; j++)
		{
			var y = M + Z + j * rh;
			var letter = String.fromCharCode(65 + j);
			add(letter, M, y, Z, rh, TEXT);
			add(letter, W - M - Z, y, Z, rh, TEXT);
			if (j > 0) { line(M, y, M + Z, y); line(W - M - Z, y, W - M, y); }
		}

		// Title block, 180 × 32 mm. [field, x, y, w, h] in mm from its top left corner.
		var TB = [
			['company', 0, 0, 50, 32], ['project', 50, 0, 80, 8], ['customer', 50, 8, 80, 8], ['title', 50, 16, 80, 16],
			['drawingNo', 130, 0, 50, 8], ['revision', 130, 8, 25, 8], ['sheet', 155, 8, 25, 8], ['date', 130, 16, 25, 8],
			['drawn', 155, 16, 25, 8], ['checked', 130, 24, 25, 8], ['approved', 155, 24, 25, 8]
		];
		var tx = W - M - Z - 180 * MM, ty = H - M - Z - 32 * MM;
		var names = {};

		SHEET_FIELDS.forEach(function (f) { names[f[0]] = f[1]; });

		TB.forEach(function (b)
		{
			var big = (b[0] === 'company' || b[0] === 'title' || b[0] === 'drawingNo');
			var text = (b[0] === 'sheet' && !data.sheet) ? SHEET_TOKEN : escapeHtml(data[b[0]] || '');
			var label = '<div style="font-size:6px;color:#4b5563;text-transform:uppercase;letter-spacing:0.3px">' + escapeHtml(names[b[0]]) +
				'</div><div style="font-size:' + (big ? 11 : 9) + 'px;' + (big ? 'font-weight:bold;' : '') + '">' + text + '</div>';
			add(label, tx + b[1] * MM, ty + b[2] * MM, b[3] * MM, b[4] * MM,
				'rounded=0;whiteSpace=wrap;html=1;fillColor=#ffffff;strokeColor=#000000;align=left;verticalAlign=top;' +
				'spacingLeft=3;spacingTop=1;overflow=hidden;connectable=0;lteTitleBlock=1;');
		});

		return { cell: group, format: fmt };
	}

	function showSheetDialog(ui)
	{
		var graph = ui.editor.graph;
		var model = graph.getModel();
		var existing = findSheet(graph);
		var current = { size: 'A3', orientation: 'landscape', date: new Date().toISOString().substring(0, 10), sheet: '',
			title: (ui.lteSession && ui.lteSession.name) || '' };

		if (existing != null && mxUtils.isNode(existing.value))
		{
			['size', 'orientation'].concat(SHEET_FIELDS.map(function (f) { return f[0]; })).forEach(function (k)
			{
				current[k] = existing.value.getAttribute(k) || '';
			});
		}

		var size = el('select', { id: 'lte-s-size', className: 'lte-input' }, Object.keys(SHEETS).map(function (k)
		{
			return el('option', { value: k, text: k + ' (' + SHEETS[k][0] + ' × ' + SHEETS[k][1] + ' mm)' });
		}));
		size.value = current.size || 'A3';

		var orient = el('select', { id: 'lte-s-orient', className: 'lte-input' }, [
			el('option', { value: 'landscape', text: 'Landscape' }), el('option', { value: 'portrait', text: 'Portrait' })]);
		orient.value = current.orientation || 'landscape';

		var inputs = {};
		var grid = el('div', { className: 'lte-form' }, [
			el('label', { 'for': 'lte-s-size', text: 'Size' }), size,
			el('label', { 'for': 'lte-s-orient', text: 'Orientation' }), orient
		]);

		SHEET_FIELDS.forEach(function (f)
		{
			var id = 'lte-s-' + f[0];
			inputs[f[0]] = el('input', { type: 'text', id: id, className: 'lte-input', placeholder: f[2] });
			inputs[f[0]].value = current[f[0]] || '';
			grid.appendChild(el('label', { 'for': id, text: f[1] }));
			grid.appendChild(inputs[f[0]]);
		});

		function apply()
		{
			var data = { size: size.value, orientation: orient.value };
			SHEET_FIELDS.forEach(function (f) { data[f[0]] = inputs[f[0]].value.trim(); });

			var built = buildSheet(data);

			model.beginUpdate();
			try
			{
				if (existing != null) model.remove(existing);
				model.add(graph.getDefaultParent(), built.cell, 0);
				var change = new ChangePageSetup(ui, null, null, built.format);
				change.ignoreColor = true;
				change.ignoreImage = true;
				model.execute(change);
			}
			finally
			{
				model.endUpdate();
			}

			ui.hideDialog();
			if (existing == null) graph.fit(10);
		}

		function removeFrame()
		{
			model.remove(existing);
			ui.hideDialog();
		}

		var buttons = [el('button', { className: 'lte-btn', onclick: function () { ui.hideDialog(); } }, [mxResources.get('cancel')]),
			el('button', { className: 'lte-btn lte-btn-primary', onclick: apply }, [existing != null ? mxResources.get('apply') : 'Insert'])];

		if (existing != null) buttons.unshift(el('button', { className: 'lte-btn lte-btn-danger', onclick: removeFrame }, ['Remove frame']));

		var container = el('div', { className: 'lte-dialog' }, [
			el('div', { className: 'lte-dialog-head' }, [el('h2', { text: 'Sheet frame and title block' })]),
			grid,
			el('div', { className: 'lte-dialog-foot' }, [
				el('div', { className: 'lte-usage', text: 'Sets the page to the same size. Double-click the title block to edit it later.' }),
				el('div', { className: 'lte-actions' }, buttons)
			])
		]);

		container.addEventListener('keydown', function (evt)
		{
			if (evt.key === 'Enter' && evt.target.nodeName === 'INPUT') { evt.preventDefault(); apply(); }
		});

		ui.showDialog(container, 460, 640, true, true);
		inputs.project.focus();
	}

	// ------------------------------------------------------------------ ratings tab in the format panel

	function hasRatingsTab(graph, cell)
	{
		if (cell == null || !graph.getModel().isVertex(cell) || isSheetCell(graph, cell)) return false;

		var shape = graph.getCellStyle(cell).shape || '';
		var v = cell.value;

		return /^mxgraph\.(lte|electrical)\./.test(shape) || (mxUtils.isNode(v) && v.getAttribute('tag') != null);
	}

	function ratingsPanel(ui, cell)
	{
		var graph = ui.editor.graph;
		var value = cell.value;
		var isObj = mxUtils.isNode(value);
		var get = function (k) { return isObj ? (value.getAttribute(k) || '') : ''; };
		var inputs = {};
		var panel = el('div', { className: 'lte-fpanel' });
		var fields = fieldsFor(graph, cell);

		var inBom = el('input', { type: 'checkbox' });
		inBom.checked = get('bom') !== '0';
		var showOnLabel = el('input', { type: 'checkbox' });
		showOnLabel.checked = get('lteLabel') !== 'off';

		// Runs only when the user changed a field or a box.
		function save()
		{
			var vals = {};
			fields.forEach(function (f) { vals[f[0]] = inputs[f[0]].value; });
			applyRatings(graph, cell, vals, showOnLabel.checked, inBom.checked);
		}

		fields.forEach(function (f)
		{
			var input = el('input', { type: 'text', className: 'lte-finput', title: f[2] ? 'e.g. ' + f[2] : f[1] });
			input.value = get(f[0]);

			// A plain text label shows as the description, so it is kept when ratings are added.
			if (!isObj && f[0] === 'description' && value != null && String(value).length > 0)
			{
				var tmp = document.createElement('div');
				tmp.innerHTML = graph.isHtmlLabel(cell) ? String(value) : escapeHtml(value);
				input.value = tmp.textContent;
			}

			input.addEventListener('change', save);
			input.addEventListener('keydown', function (evt)
			{
				if (evt.key === 'Enter') { evt.preventDefault(); input.blur(); }
				evt.stopPropagation();   // keep editor shortcuts (Delete, arrows ...) out of the text box
			});
			inputs[f[0]] = input;
			panel.appendChild(el('label', { className: 'lte-flabel' }, [el('span', { text: f[1], title: f[1] }), input]));
		});

		inBom.addEventListener('change', save);
		showOnLabel.addEventListener('change', save);

		panel.appendChild(el('label', { className: 'lte-fcheck' }, [showOnLabel, ' Show ratings on the drawing']));
		panel.appendChild(el('label', { className: 'lte-fcheck' }, [inBom, ' Include in the bill of materials']));

		return panel;
	}

	// Adds a fourth tab, "Ratings", next to Style / Text / Arrange when one symbol is selected.
	var formatRefresh = Format.prototype.refresh;

	Format.prototype.refresh = function ()
	{
		formatRefresh.apply(this, arguments);

		var ui = this.editorUi;
		var graph = ui.editor.graph;
		var cell = (graph.getSelectionCount() === 1) ? graph.getSelectionCell() : null;
		var header = this.container.firstChild;

		if (!hasRatingsTab(graph, cell) || header == null || this.container.style.width === '0px') return;

		var labels = Array.prototype.filter.call(header.children, function (c) { return c.className === 'geFormatSection'; });

		if (labels.length < 2) return;

		var format = this;
		var tab = labels[labels.length - 1].cloneNode(false);
		var panelDiv = el('div');

		mxUtils.write(tab, 'Ratings');
		labels.forEach(function (l) { l.style.width = (100 / (labels.length + 1)) + '%'; });
		tab.style.width = (100 / (labels.length + 1)) + '%';
		tab.style.borderLeftWidth = '1px';
		tab.style.backgroundColor = this.inactiveTabBackgroundColor;
		tab.style.cursor = 'pointer';
		header.appendChild(tab);

		panelDiv.className = 'lte-fpanel-wrap';
		panelDiv.style.display = 'none';
		panelDiv.appendChild(ratingsPanel(ui, cell));
		this.container.appendChild(panelDiv);

		var others = Array.prototype.filter.call(this.container.children, function (c) { return c !== header && c !== panelDiv; });

		function show(on)
		{
			format.lteRatingsTab = on;
			panelDiv.style.display = on ? '' : 'none';
			tab.style.backgroundColor = on ? '' : format.inactiveTabBackgroundColor;
			tab.style.borderBottomWidth = on ? '0px' : '1px';

			if (on)
			{
				others.forEach(function (c) { c.style.display = 'none'; });
				labels.forEach(function (l) { l.style.backgroundColor = format.inactiveTabBackgroundColor; l.style.borderBottomWidth = '1px'; });
			}
		}

		mxEvent.addListener(tab, 'click', function () { show(true); });
		labels.forEach(function (l) { mxEvent.addListener(l, 'click', function () { show(false); }); });

		if (this.lteRatingsTab) show(true);
	};

	// ------------------------------------------------------------------ automatic tags

	// Contacts carry the tag of the device they belong to (the coil -K1 and its contacts are all -K1), so they never get
	// a tag of their own.
	var CONTACT_SHAPES = ['Contactor 3P', 'Contactor NO', 'NO Contact', 'NC Contact', 'Changeover Contact'].map(shapeStyleName);
	var AUTO_TAGS_KEY = 'lte-auto-tags';

	function autoTagsOn()
	{
		try { return localStorage.getItem(AUTO_TAGS_KEY) !== '0'; } catch (e) { return true; }
	}

	function tagOf(cell)
	{
		var v = cell.value;
		return (mxUtils.isNode(v) && v.getAttribute('tag')) ? v.getAttribute('tag').trim() : '';
	}

	function isContact(graph, cell)
	{
		return CONTACT_SHAPES.indexOf(parseStyle(cell.style).shape) >= 0;
	}

	// Off-sheet connectors: their tag is the name of the link (both ends share it), not a device tag.
	var LINK_SHAPE = shapeStyleName('Off Sheet Connector');

	function isLink(cell)
	{
		return parseStyle(cell.style).shape === LINK_SHAPE;
	}

	// Cells whose tag is not a device tag of their own: contacts follow a device, off-sheet connectors name a link.
	function borrowsTag(cell)
	{
		return isContact(null, cell) || isLink(cell);
	}

	var tagCache = {};   // sheet id → { xml, tags }: device tags on that sheet

	function sheetTags(sheet)
	{
		var hit = tagCache[sheet.id];

		if (hit == null || hit.xml !== sheet.xml)
		{
			var model = decodeModel(sheet.xml).model;
			hit = tagCache[sheet.id] = { xml: sheet.xml, tags: allVertices(model).filter(function (c) { return tagOf(c) && !borrowsTag(c); }).map(tagOf) };
		}

		return hit.tags;
	}

	// "-K12" → ["-K", 12]; "-X1:3" → ["-X1:", 3]; no trailing number → null.
	function splitTag(tag)
	{
		var m = /^(.*?)(\d+)$/.exec(tag);
		return (m != null && m[1] !== '') ? [m[1], parseInt(m[2], 10)] : null;
	}

	// New value with another tag; the label follows (ratings, or only the tag when ratings are hidden).
	function withTag(value, tag)
	{
		var next = value.cloneNode(true);
		var get = function (k) { return (k === 'tag') ? tag : (next.getAttribute(k) || ''); };

		next.setAttribute('tag', tag);
		next.setAttribute('label', (next.getAttribute('lteLabel') === 'off') ? (tag ? '<b>' + escapeHtml(tag) + '</b>' : '') : ratingsLabel(get));

		return next;
	}

	function allVertices(model)
	{
		var out = [];

		(function visit(cell)
		{
			if (model.isVertex(cell)) out.push(cell);
			for (var i = 0; i < model.getChildCount(cell); i++) visit(model.getChildAt(cell, i));
		})(model.getRoot());

		return out;
	}

	function expandAdded(model, cells)
	{
		var out = [];

		(function visit(list)
		{
			list.forEach(function (c)
			{
				if (model.isVertex(c)) out.push(c);
				var kids = [];
				for (var i = 0; i < model.getChildCount(c); i++) kids.push(model.getChildAt(c, i));
				visit(kids);
			});
		})(cells);

		return out;
	}

	// Added devices whose tag is already taken get the next free number of their kind. Contacts added in the same go
	// (a copied circuit) follow their device.
	function assignTags(graph, added, otherTags)
	{
		var model = graph.getModel();
		var addedSet = new Set(added);
		var taken = {};     // tag → true
		var highest = {};   // prefix → highest number

		function note(tag)
		{
			taken[tag.toLowerCase()] = true;
			var s = splitTag(tag);
			if (s != null) highest[s[0]] = Math.max(highest[s[0]] || 0, s[1]);
		}

		allVertices(model).forEach(function (c)
		{
			if (!addedSet.has(c) && !borrowsTag(c) && tagOf(c)) note(tagOf(c));
		});

		(otherTags || []).forEach(note);

		var renamed = {};

		added.forEach(function (c)
		{
			var tag = tagOf(c);

			if (!tag || borrowsTag(c)) return;

			var s = splitTag(tag);

			if (taken[tag.toLowerCase()] && s != null)
			{
				var next = s[0] + ((highest[s[0]] || 0) + 1);
				renamed[tag] = renamed[tag] || next;
				model.setValue(c, withTag(c.value, next));
				tag = next;
			}

			note(tag);
		});

		added.forEach(function (c)
		{
			var tag = tagOf(c);
			if (isContact(graph, c) && renamed[tag] != null) model.setValue(c, withTag(c.value, renamed[tag]));
		});
	}

	// Renumbers every kind of tag from 1, in reading order: sheet by sheet, then by column (left to right), then top to
	// bottom. Contacts follow their device, on any sheet. The open sheet changes as one undo step; other sheets are kept in
	// the version history.
	function renumberTags(session)
	{
		var graph = session.graph;
		var devices = [];
		var models = [];
		var COLUMN = 40;

		function absPos(model, cell)
		{
			var x = 0, y = 0;

			for (var c = cell; c != null && model.isVertex(c); c = model.getParent(c))
			{
				var g = model.getGeometry(c);
				if (g != null && !g.relative) { x += g.x; y += g.y; }
			}

			return [x, y];
		}

		session.eachSheetModel(function (model, i, sheet, node)
		{
			models.push({ model: model, sheet: sheet, node: node, live: node == null });

			allVertices(model).forEach(function (c)
			{
				if (tagOf(c) && !borrowsTag(c) && splitTag(tagOf(c)) != null) devices.push({ sheet: i, cell: c, model: model, pos: absPos(model, c) });
			});
		});

		devices.sort(function (a, b)
		{
			return (a.sheet - b.sheet) || (Math.round(a.pos[0] / COLUMN) - Math.round(b.pos[0] / COLUMN)) ||
				(a.pos[1] - b.pos[1]) || (a.pos[0] - b.pos[0]);
		});

		var counters = {}, map = {}, changes = 0;
		var liveModel = graph.getModel();

		function setTag(model, cell, tag)
		{
			if (model === liveModel) model.setValue(cell, withTag(cell.value, tag));
			else cell.value = withTag(cell.value, tag);
			changes++;
		}

		liveModel.beginUpdate();
		try
		{
			devices.forEach(function (d)
			{
				var old = tagOf(d.cell), prefix = splitTag(old)[0];
				var key = prefix.toLowerCase();
				counters[key] = (counters[key] || 0) + 1;
				var tag = prefix + counters[key];

				if (map[old] == null) map[old] = tag;
				if (tag !== old) setTag(d.model, d.cell, tag);
			});

			models.forEach(function (m)
			{
				allVertices(m.model).forEach(function (c)
				{
					var old = tagOf(c);
					if (isContact(graph, c) && map[old] != null && map[old] !== old) setTag(m.model, c, map[old]);
				});
			});
		}
		finally
		{
			liveModel.endUpdate();
		}

		models.forEach(function (m)
		{
			if (!m.live) m.sheet.xml = encodeModel(m.model, m.node);
		});

		if (changes > 0) session.changed();

		return changes;
	}

	// ------------------------------------------------------------------ cross-references

	// A device (coil -K1) lists where its contacts are; each contact shows where its device is. Locations are
	// "sheet/zone", e.g. 2/3B: sheet 2, column 3, row B of the frame (only the sheet number when the sheet has no frame).
	// Worked out when labels are drawn, never stored, so they are always current and appear in exports too.
	var XREF_KEY = 'lte-xref';
	var CONTACT_KIND = {};
	CONTACT_KIND[shapeStyleName('Contactor 3P')] = '3P';
	CONTACT_KIND[shapeStyleName('Contactor NO')] = 'NO';
	CONTACT_KIND[shapeStyleName('NO Contact')] = 'NO';
	CONTACT_KIND[shapeStyleName('NC Contact')] = 'NC';
	CONTACT_KIND[shapeStyleName('Changeover Contact')] = 'CO';

	function xrefOn()
	{
		try { return localStorage.getItem(XREF_KEY) !== '0'; } catch (e) { return true; }
	}

	// Zone of point (x, y) on a frame of the given size: [column number, row letter], as buildSheet draws them.
	function zoneAt(frame, x, y)
	{
		var fmt = sheetFormat(frame.size, frame.orientation);
		var M = 10 * MM, Z = 5 * MM;
		var innerW = fmt.width - 2 * (M + Z), innerH = fmt.height - 2 * (M + Z);
		var cols = Math.max(2, Math.round(innerW / (50 * MM) / 2) * 2);
		var rows = Math.max(2, Math.round(innerH / (50 * MM) / 2) * 2);
		var col = Math.min(cols - 1, Math.max(0, Math.floor((x - frame.x - M - Z) / (innerW / cols))));
		var row = Math.min(rows - 1, Math.max(0, Math.floor((y - frame.y - M - Z) / (innerH / rows))));

		return (col + 1) + String.fromCharCode(65 + row);
	}

	// Devices and contacts on one sheet: [{ tag, kind ('device' or NO/NC/CO/3P), zone }].
	function xrefEntries(model)
	{
		var frame = null;
		var parent = model.getChildAt(model.getRoot(), 0);

		for (var i = 0; parent != null && i < model.getChildCount(parent); i++)
		{
			var c = model.getChildAt(parent, i);

			if (parseStyle(model.getStyle(c)).lteSheet == '1' && mxUtils.isNode(c.value))
			{
				var g = model.getGeometry(c);
				frame = { size: c.value.getAttribute('size'), orientation: c.value.getAttribute('orientation'), x: g ? g.x : 0, y: g ? g.y : 0 };
			}
		}

		var out = [];

		allVertices(model).forEach(function (c)
		{
			var tag = tagOf(c);
			if (!tag) return;

			var x = 0, y = 0, geo = model.getGeometry(c);
			for (var p = c; p != null && model.isVertex(p); p = model.getParent(p))
			{
				var pg = model.getGeometry(p);
				if (pg != null && !pg.relative) { x += pg.x; y += pg.y; }
			}
			if (geo != null) { x += geo.width / 2; y += geo.height / 2; }

			out.push({ tag: tag.toLowerCase(), kind: isLink(c) ? 'link' : CONTACT_KIND[parseStyle(c.style).shape] || 'device', zone: (frame != null) ? zoneAt(frame, x, y) : '', id: c.id });
		});

		return out;
	}

	var xrefCache = {};   // sheet id → { xml, entries }

	/** { tag → { devices: [loc], contacts: [{kind, loc}] } } over all sheets. Rebuilt lazily after a change. */
	Session.prototype.xref = function ()
	{
		if (this.xrefIndex != null) return this.xrefIndex;

		var index = {};
		var self = this;

		this.sheets.forEach(function (sheet, i)
		{
			var entries;

			if (i === self.sheetIndex) entries = xrefEntries(self.graph.getModel());
			else if (sheet.xml == null) entries = [];
			else
			{
				var hit = xrefCache[sheet.id];
				if (hit == null || hit.xml !== sheet.xml) hit = xrefCache[sheet.id] = { xml: sheet.xml, entries: xrefEntries(decodeModel(sheet.xml).model) };
				entries = hit.entries;
			}

			entries.forEach(function (e)
			{
				var t = index[e.tag] = index[e.tag] || { devices: [], contacts: [], links: [] };
				var loc = (i + 1) + (e.zone ? '/' + e.zone : '');

				if (e.kind === 'link') t.links.push({ loc: loc, sheet: i, id: e.id });
				else if (e.kind === 'device') t.devices.push({ loc: loc, sheet: i, id: e.id });
				else t.contacts.push({ kind: e.kind, loc: loc, sheet: i, id: e.id });
			});
		});

		this.xrefIndex = index;

		return index;
	};

	function xrefLabel(session, cell, label)
	{
		var tag = tagOf(cell);
		if (!tag || !xrefOn()) return label;

		var t = session.xref()[tag.toLowerCase()];
		if (t == null) return label;

		var kind = CONTACT_KIND[parseStyle(cell.style).shape];
		var css = 'font-size:8px;line-height:1.25;color:#1d4ed8;font-family:monospace;';

		if (isLink(cell))
		{
			// An off-sheet connector: where the other connectors of the same name are.
			var self = session.sheetIndex;
			var others = t.links.filter(function (l) { return !(l.sheet === self && l.id === cell.id); });
			if (others.length === 0) return label;
			return label + '<div style="' + css + '">' + others.map(function (l) { return '\u2192 ' + escapeHtml(l.loc); }).join('<br>') + '</div>';
		}

		if (kind != null)
		{
			// A contact: where its device is (first one, if the tag is used twice).
			if (t.devices.length === 0) return label;
			return label + '<div style="' + css + '">\u2192 ' + escapeHtml(t.devices[0].loc) + '</div>';
		}

		// A device: its contacts, one per line.
		if (t.contacts.length === 0) return label;

		return label + '<div style="' + css + 'border-top:1px solid #93c5fd;margin-top:2px;padding-top:1px">' +
			t.contacts.map(function (c) { return escapeHtml(c.kind + ' ' + c.loc); }).join('<br>') + '</div>';
	}

	// ------------------------------------------------------------------ nets, wire and potential numbers

	// Terminal shapes: the two sides of a terminal ("L1 in" and "L1", "3 in" and "3 out", "in" and "out") are one net.
	var PASS_THROUGH = /(^|\.)(terminal|terminal_strip_6|main_terminals_3ph_n_pe|main_terminals_3ph_pe|main_terminals_1ph_n_pe|terminals_24vdc)$/;
	// Supplies: their named terminals are potentials.
	var POTENTIAL_SOURCES = /(^|\.)(supply_3_phase_n_pe|supply_1_phase_n_pe|main_terminals_3ph_n_pe|main_terminals_3ph_pe|main_terminals_1ph_n_pe|terminals_24vdc|power_supply_ac_dc|dc_source)$/;

	function terminalBase(name)
	{
		return String(name).replace(/\s*(in|out)$/i, '').trim() || 'io';
	}

	function potentialName(shape, name, value)
	{
		if (/power_supply_ac_dc$|dc_source$/.test(shape))
		{
			if (name !== '+' && name !== '-') return null;   // the PSU's L/N inputs belong to the AC side
			var v = mxUtils.isNode(value) ? String(value.getAttribute('voltage') || '') : '';
			var m = /(\d+(?:[.,]\d+)?)\s*V\s*DC/i.exec(v) || /(\d+(?:[.,]\d+)?)\s*V\b(?![^/]*AC)/i.exec(v.split('/').pop());
			return (name === '+') ? (m != null ? '+' + m[1] + 'V' : 'L+') : (m != null ? '0V' : 'M');
		}

		return terminalBase(name);
	}

	// Name of the connection point an edge end is attached to, from the edge's exit/entry point and the shape's stencil.
	function constraintName(model, edge, vertex, source)
	{
		var es = parseStyle(model.getStyle(edge));
		var x = es[source ? 'exitX' : 'entryX'], y = es[source ? 'exitY' : 'entryY'];

		if (x == null || y == null) return '*';

		var shape = parseStyle(model.getStyle(vertex)).shape;
		var stencil = (shape != null) ? mxStencilRegistry.getStencil(shape) : null;
		var best = null, bestD = Infinity;

		if (stencil != null && stencil.constraints != null)
		{
			stencil.constraints.forEach(function (c)
			{
				var d = Math.pow(c.point.x - x, 2) + Math.pow(c.point.y - y, 2);
				if (d < bestD) { bestD = d; best = c.name; }
			});
		}

		return (best != null && bestD < 0.01) ? best : (Number(x).toFixed(3) + ',' + Number(y).toFixed(3));
	}

	/**
	 * Nets of one sheet: [{ edges: [edge], potentials: [name], ends: [{ cell, name }], pos: [x, y] }]. Edges meet at the
	 * same connection point of a shape, at another edge, or through a terminal.
	 */
	function buildNets(model)
	{
		var parent = {};

		function find(k)
		{
			while (parent[k] != null && parent[k] !== k) { parent[k] = parent[parent[k]] || parent[k]; k = parent[k]; }
			if (parent[k] == null) parent[k] = k;
			return k;
		}

		function union(a, b) { var ra = find(a), rb = find(b); if (ra !== rb) parent[ra] = rb; }

		var edges = [], ends = {}, potentials = {};
		var cells = model.cells || {};

		Object.keys(cells).forEach(function (id)
		{
			var c = cells[id];

			if (model.isEdge(c))
			{
				edges.push(c);
				find('E:' + c.id);

				[true, false].forEach(function (src)
				{
					var t = model.getTerminal(c, src);
					var key;

					if (t == null) key = 'D:' + c.id + (src ? ':s' : ':t');
					else if (model.isEdge(t)) key = 'E:' + t.id;
					else
					{
						var name = constraintName(model, c, t, src);
						var shape = parseStyle(model.getStyle(t)).shape || '';
						var base = PASS_THROUGH.test(shape) ? terminalBase(name) : name;
						key = 'V:' + t.id + ':' + base;
						(ends[key] = ends[key] || { cell: t, name: name });

						if (POTENTIAL_SOURCES.test(shape))
						{
							var p = potentialName(shape, name, t.value);
							if (p != null) potentials[key] = p;
						}
					}

					union('E:' + c.id, key);
				});
			}
		});

		var nets = {};

		edges.forEach(function (e)
		{
			var r = find('E:' + e.id);
			var net = nets[r] = nets[r] || { edges: [], potentials: [], ends: [], pos: [Infinity, Infinity] };
			net.edges.push(e);

			var g = model.getGeometry(e);
			var pts = [];
			if (g != null)
			{
				if (g.sourcePoint) pts.push(g.sourcePoint);
				if (g.targetPoint) pts.push(g.targetPoint);
				(g.points || []).forEach(function (pt) { pts.push(pt); });
			}

			[model.getTerminal(e, true), model.getTerminal(e, false)].forEach(function (t)
			{
				if (t != null && model.isVertex(t))
				{
					var tg = model.getGeometry(t);
					if (tg != null) pts.push(new mxPoint(tg.x + tg.width / 2, tg.y + tg.height / 2));
				}
			});

			pts.forEach(function (pt)
			{
				if (pt.x < net.pos[0] - 20 || (Math.abs(pt.x - net.pos[0]) <= 20 && pt.y < net.pos[1])) net.pos = [pt.x, pt.y];
			});
		});

		Object.keys(ends).forEach(function (k)
		{
			var net = nets[find(k)];
			if (net == null) return;
			net.ends.push(ends[k]);
			if (potentials[k] != null && net.potentials.indexOf(potentials[k]) < 0) net.potentials.push(potentials[k]);
		});

		return Object.keys(nets).map(function (k) { return nets[k]; });
	}

	function wireOf(edge)
	{
		return mxUtils.isNode(edge.value) ? (edge.value.getAttribute('wireNo') || '') : '';
	}

	function withWire(edge, no)
	{
		var v = edge.value;
		var next = mxUtils.isNode(v) ? v.cloneNode(true) : mxUtils.createXmlDocument().createElement('object');

		if (!mxUtils.isNode(v) && v != null && String(v) !== '' && next.getAttribute('note') == null) next.setAttribute('note', String(v));
		next.setAttribute('wireNo', no);
		next.setAttribute('label', no);

		return next;
	}

	/**
	 * Numbers the wires of every sheet. A net fed by a supply terminal takes its potential's name (L1, N, +24V ...); other
	 * nets get "sheet.n" in reading order (by column, then top to bottom). Unless renumber is set, wires that have a number
	 * keep it and new wires of their net take it too. Returns { wires, shorts: ["L1 + L2 on sheet 1", ...] }.
	 */
	// Off-sheet connectors joined by name: { name → root name }, so connectors A1 and A2 on one net share a group.
	function linkGroups(netLists)
	{
		var parent = {};

		function find(k) { while (parent[k] != null && parent[k] !== k) k = parent[k]; return k; }

		netLists.forEach(function (nets)
		{
			nets.forEach(function (n)
			{
				n.links = n.ends.filter(function (e) { return isLink(e.cell) && tagOf(e.cell); }).map(function (e) { return tagOf(e.cell).toLowerCase(); });
				n.links.forEach(function (l) { if (parent[l] == null) parent[l] = l; });
				for (var i = 1; i < n.links.length; i++) { var a = find(n.links[0]), b = find(n.links[i]); if (a !== b) parent[a] = b; }
			});
		});

		return find;
	}

	function numberWires(session, renumber)
	{
		var liveModel = session.graph.getModel();
		var result = { wires: 0, shorts: [] };
		var touched = [];
		var sheets = [];

		session.eachSheetModel(function (model, i, sheet, node)
		{
			sheets.push({ model: model, i: i, sheet: sheet, node: node, nets: buildNets(model) });
		});

		// Nets that continue on other sheets through off-sheet connectors share potentials and numbers.
		var group = linkGroups(sheets.map(function (s) { return s.nets; }));
		var groups = {};   // root → { potentials, no }

		function groupOf(n) { return (n.links.length > 0) ? (groups[group(n.links[0])] = groups[group(n.links[0])] || { potentials: [], no: null }) : null; }

		sheets.forEach(function (s)
		{
			s.nets.forEach(function (n)
			{
				var g = groupOf(n);
				if (g != null) n.potentials.forEach(function (p) { if (g.potentials.indexOf(p) < 0) g.potentials.push(p); });
			});
		});

		liveModel.beginUpdate();
		try
		{
			sheets.forEach(function (s)
			{
				var model = s.model, nets = s.nets;
				var sheetNo = s.i + 1;
				var used = {}, next = 1;
				var changed = false;

				function setWire(e, no)
				{
					if (wireOf(e) === no) return;

					var style = model.getStyle(e) || '';
					if (!/(^|;)labelBackgroundColor=/.test(style)) style = mxUtils.setStyle(style, 'labelBackgroundColor', '#ffffff');
					if (!/(^|;)fontSize=/.test(style)) style = mxUtils.setStyle(style, 'fontSize', '9');

					if (model === liveModel) { model.setValue(e, withWire(e, no)); model.setStyle(e, style); }
					else { e.value = withWire(e, no); e.style = style; }
					result.wires++;
					changed = true;
				}

				nets.sort(function (a, b) { return (Math.round(a.pos[0] / 40) - Math.round(b.pos[0] / 40)) || (a.pos[1] - b.pos[1]); });

				if (!renumber)
				{
					nets.forEach(function (n)
					{
						n.edges.forEach(function (e)
						{
							var m = new RegExp('^' + sheetNo + '\\.(\\d+)$').exec(wireOf(e));
							if (m != null) { used[m[1]] = true; next = Math.max(next, parseInt(m[1], 10) + 1); }
						});
					});
				}

				nets.forEach(function (n)
				{
					var no;
					var g = groupOf(n);
					var potentials = (g != null) ? g.potentials : n.potentials;

					if (potentials.length > 0)
					{
						no = potentials.join('/');
						if (potentials.length > 1 && (g == null || !g.reported))
						{
							result.shorts.push(potentials.join(' + ') + ' on sheet ' + sheetNo);
							if (g != null) g.reported = true;
						}
					}
					else if (g != null && g.no != null)
					{
						no = g.no;
					}
					else
					{
						var keep = renumber ? null : n.edges.map(wireOf).filter(function (w) { return /^\d+\.\d+$/.test(w) && (g != null || new RegExp('^' + sheetNo + '\\.').test(w)); })[0];
						no = keep || (sheetNo + '.' + (next++));
						if (g != null) g.no = no;
					}

					n.edges.forEach(function (e) { setWire(e, no); });
				});

				if (changed && s.node != null) touched.push({ sheet: s.sheet, model: model, node: s.node });
			});
		}
		finally
		{
			liveModel.endUpdate();
		}

		touched.forEach(function (t) { t.sheet.xml = encodeModel(t.model, t.node); });
		if (touched.length > 0) session.changed();

		return result;
	}

	// ------------------------------------------------------------------ bill of materials

	// Symbols that are marks, not parts.
	var NOT_PARTS = /^mxgraph\.(lte\.control\.(ac_symbol|dc_symbol|protective_earth|off_sheet_connector)|electrical\.(signal_sources\.(protective_earth|signal_ground|chassis|earth|ground|noiseless_earth)|transmission\.|waveforms\.))/;
	var BOM_COLUMNS = [
		['pos', 'Pos', 34], ['qty', 'Qty', 34], ['tags', 'Tags', 110], ['sheets', 'Sheet', 50], ['description', 'Description', 150],
		['symbol', 'Symbol', 130], ['ratings', 'Ratings', 160], ['manufacturer', 'Manufacturer', 100], ['partNo', 'Part number', 120]
	];

	function symbolName(shape, style)
	{
		var c = CONTROL.find(function (c) { return shapeStyleName(c[0]) === shape; });

		if (c != null) return c[3];

		var s = SWITCHING.find(function (s)
		{
			var parts = s[0].split(';');
			return 'mxgraph.electrical.electro-mechanical.' + parts[0] === shape &&
				(parts[1] == null || parts[1] === '' || parts[1] === 'elSwitchState=' + (style.elSwitchState || ''));
		});

		if (s != null) return s[3];

		var last = shape.substring(shape.lastIndexOf('.') + 1)
			.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/_/g, ' ').replace(/\s*\d+$/, '').trim().toLowerCase();

		return last.charAt(0).toUpperCase() + last.substring(1);
	}

	function plainText(model, cell, style)
	{
		var v = model.getValue(cell);
		var label = mxUtils.isNode(v) ? v.getAttribute('label') : v;

		if (label == null || label === '') return '';
		if (style.html != '1') return String(label).trim();

		var tmp = document.createElement('div');
		tmp.innerHTML = String(label).replace(/<br\s*\/?>/gi, ' ').replace(/<\/(div|p)>/gi, ' ');

		return tmp.textContent.replace(/\s+/g, ' ').trim();
	}

	function ratingsText(get)
	{
		var first = ['voltage', 'frequency', 'phases'].map(get).filter(Boolean).join(' ');
		return [first].concat(LABEL_FIELDS.slice(3).map(get)).filter(Boolean).join(', ');
	}

	// One entry per part in the diagram, on every sheet: every electrical symbol, and every shape that has a tag or
	// part number.
	function collectParts(session)
	{
		var parts = [];

		session.eachSheetModel(function (model, sheetIndex)
		{
			(function visit(cell, inTable)
			{
				var style = parseStyle(model.getStyle(cell));
				var table = inTable || style.lteBomTable == '1' || style.lteSheet == '1' || style.lteLegend == '1';

				if (!table && model.isVertex(cell))
				{
					var value = model.getValue(cell);
					var isObj = mxUtils.isNode(value);
					var get = function (k) { return (isObj ? (value.getAttribute(k) || '') : '').trim(); };
					var shape = style.shape || '';
					var electrical = /^mxgraph\.(lte|electrical)\./.test(shape);

					if ((electrical || get('tag') || get('partNo')) && get('bom') !== '0' && !NOT_PARTS.test(shape))
					{
						parts.push({
							ref: { sheet: sheetIndex, id: cell.id },
							tag: isObj ? get('tag') : plainText(model, cell, style),
							description: get('description'),
							symbol: electrical ? symbolName(shape, style) : '',
							ratings: ratingsText(get),
							manufacturer: get('manufacturer'),
							partNo: get('partNo')
						});
					}
				}

				for (var i = 0; i < model.getChildCount(cell); i++) visit(model.getChildAt(cell, i), table);
			})(model.getRoot(), false);
		});

		return parts;
	}

	function naturalCompare(a, b)
	{
		return String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: 'base' });
	}

	// Rows of the BOM. Grouped: identical parts share a row (same part number, or same symbol, description and ratings).
	function bomRows(parts, grouped)
	{
		var rows = [];
		var byKey = {};

		parts.forEach(function (p)
		{
			var key = !grouped ? null : (p.partNo ? 'P\u0001' + p.manufacturer.toLowerCase() + '\u0001' + p.partNo.toLowerCase() :
				'S\u0001' + [p.symbol, p.description, p.ratings, p.manufacturer].join('\u0001').toLowerCase());
			var row = (key != null) ? byKey[key] : null;

			if (row == null)
			{
				row = { tagList: [], refs: [], description: p.description, symbol: p.symbol, ratings: p.ratings,
					manufacturer: p.manufacturer, partNo: p.partNo };
				rows.push(row);
				if (key != null) byKey[key] = row;
			}

			if (p.tag) row.tagList.push(p.tag);
			row.refs.push(p.ref);
			// Keep the first filled-in text of a group, so a part number on one symbol is enough.
			['description', 'symbol', 'ratings', 'manufacturer'].forEach(function (k) { if (!row[k] && p[k]) row[k] = p[k]; });
		});

		rows.forEach(function (r)
		{
			r.tagList.sort(naturalCompare);
			r.tags = r.tagList.join(', ');
			r.qty = r.refs.length;
			r.sheets = r.refs.map(function (x) { return x.sheet + 1; }).filter(function (n, i, a) { return a.indexOf(n) === i; })
				.sort(function (a, b) { return a - b; }).join(', ');
		});

		rows.sort(function (a, b)
		{
			if (a.tagList.length === 0 || b.tagList.length === 0) return (a.tagList.length === 0) - (b.tagList.length === 0) || naturalCompare(a.symbol, b.symbol);
			return naturalCompare(a.tagList[0], b.tagList[0]);
		});

		rows.forEach(function (r, i) { r.pos = String(i + 1); });

		return rows;
	}

	function bomCsv(rows, cols)
	{
		cols = cols || BOM_COLUMNS;
		var q = function (v)
		{
			v = String(v == null ? '' : v);
			// Text starting with = + @ would run as a formula in a spreadsheet. Tags start with "-", which Excel also
			// reads as a formula, so Excel users get the .xlsx export, where every cell is text.
			if (/^[=+@\t\r]/.test(v)) v = '\'' + v;
			return /[",\n\r;]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v;
		};
		var lines = [cols.map(function (c) { return q(c[1]); }).join(',')];

		rows.forEach(function (r) { lines.push(cols.map(function (c) { return q(r[c[0]]); }).join(',')); });

		return '\uFEFF' + lines.join('\r\n') + '\r\n';
	}

	// ---- minimal .xlsx writer: one sheet, every cell an inline string (no formulas), zip without compression.

	var CRC_TABLE = (function ()
	{
		var t = new Uint32Array(256);

		for (var n = 0; n < 256; n++)
		{
			var c = n;
			for (var k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
			t[n] = c >>> 0;
		}

		return t;
	})();

	function crc32(bytes)
	{
		var c = 0xFFFFFFFF;
		for (var i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xFF] ^ (c >>> 8);
		return (c ^ 0xFFFFFFFF) >>> 0;
	}

	function zipStored(files)
	{
		var enc = new TextEncoder();
		var chunks = [], central = [], offset = 0;
		var u16 = function (v) { return [v & 0xFF, (v >>> 8) & 0xFF]; };
		var u32 = function (v) { return [v & 0xFF, (v >>> 8) & 0xFF, (v >>> 16) & 0xFF, (v >>> 24) & 0xFF]; };

		files.forEach(function (f)
		{
			var name = enc.encode(f[0]), data = enc.encode(f[1]), crc = crc32(data);
			// version, flags (bit 11: UTF-8 names), method 0 (stored), time, date (1980-01-01), crc, sizes, name length, extra
			var common = [].concat(u16(20), u16(0x0800), u16(0), u16(0), u16(0x21), u32(crc), u32(data.length), u32(data.length), u16(name.length), u16(0));
			var local = new Uint8Array([].concat(u32(0x04034b50), common));

			chunks.push(local, name, data);
			central.push(new Uint8Array([].concat(u32(0x02014b50), u16(20), common, u16(0), u16(0), u16(0), u32(0), u32(offset))), name);
			offset += local.length + name.length + data.length;
		});

		var size = central.reduce(function (s, c) { return s + c.length; }, 0);
		var end = new Uint8Array([].concat(u32(0x06054b50), u16(0), u16(0), u16(files.length), u16(files.length), u32(size), u32(offset), u16(0)));

		return new Blob(chunks.concat(central, [end]), { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
	}

	function bomXlsx(rows, title, cols)
	{
		cols = cols || BOM_COLUMNS;
		var x = function (v) { return String(v == null ? '' : v).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); };
		var col = function (i) { return String.fromCharCode(65 + i); };
		var all = [cols.map(function (c) { return c[1]; })].concat(rows.map(function (r)
		{
			return cols.map(function (c) { return r[c[0]]; });
		}));
		var sheetRows = all.map(function (vals, ri)
		{
			return '<row r="' + (ri + 1) + '">' + vals.map(function (v, ci)
			{
				var ref = col(ci) + (ri + 1), style = (ri === 0) ? ' s="1"' : '';
				// Position and quantity are numbers, everything else text.
				if (ri > 0 && (cols[ci][0] === 'qty' || cols[ci][0] === 'pos')) return '<c r="' + ref + '"><v>' + Number(v) + '</v></c>';
				return '<c r="' + ref + '" t="inlineStr"' + style + '><is><t xml:space="preserve">' + x(v) + '</t></is></c>';
			}).join('') + '</row>';
		}).join('');
		var cols = cols.map(function (c, i) { return '<col min="' + (i + 1) + '" max="' + (i + 1) + '" width="' + Math.round(c[2] / 6) + '" customWidth="1"/>'; }).join('');
		var X = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
		var NS = 'http://schemas.openxmlformats.org/';
		var sheetName = x(String(title).replace(/[\[\]:*?\/\\]/g, ' ').substring(0, 31)) || 'BOM';

		return zipStored([
			['[Content_Types].xml', X + '<Types xmlns="' + NS + 'package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>'],
			['_rels/.rels', X + '<Relationships xmlns="' + NS + 'package/2006/relationships"><Relationship Id="rId1" Type="' + NS + 'officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>'],
			['xl/workbook.xml', X + '<workbook xmlns="' + NS + 'spreadsheetml/2006/main" xmlns:r="' + NS + 'officeDocument/2006/relationships"><sheets><sheet name="' + sheetName + '" sheetId="1" r:id="rId1"/></sheets></workbook>'],
			['xl/_rels/workbook.xml.rels', X + '<Relationships xmlns="' + NS + 'package/2006/relationships"><Relationship Id="rId1" Type="' + NS + 'officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="' + NS + 'officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>'],
			['xl/styles.xml', X + '<styleSheet xmlns="' + NS + 'spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>'],
			['xl/worksheets/sheet1.xml', X + '<worksheet xmlns="' + NS + 'spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>' + cols + '</cols><sheetData>' + sheetRows + '</sheetData><autoFilter ref="A1:' + col(cols.length - 1) + all.length + '"/></worksheet>']
		]);
	}

	function bomTsv(rows, cols)
	{
		cols = cols || BOM_COLUMNS;
		var clean = function (v) { return String(v == null ? '' : v).replace(/[\t\r\n]+/g, ' '); };
		return [cols.map(function (c) { return c[1]; }).join('\t')].concat(rows.map(function (r)
		{
			return cols.map(function (c) { return clean(r[c[0]]); }).join('\t');
		})).join('\n');
	}

	// Inserts the BOM as a table of plain shapes (prints and exports everywhere, and stays editable), right of the diagram.
	function insertBomTable(graph, rows, title, cols, opts)
	{
		opts = opts || {};
		var BOM_COLUMNS_ = cols || BOM_COLUMNS;
		var model = graph.getModel();
		var FONT = 9, LINE = 11, PAD = 6;
		var cellStyle = 'rounded=0;whiteSpace=wrap;html=1;fillColor=none;strokeColor=#000000;fontSize=' + FONT +
			';align=left;verticalAlign=middle;spacingLeft=3;spacingRight=3;';
		var headStyle = cellStyle + 'fontStyle=1;fillColor=#F3F4F6;';
		var width = BOM_COLUMNS_.reduce(function (s, c) { return s + c[2]; }, 0);

		function lines(text, w)
		{
			var perLine = Math.max(1, Math.floor((w - 8) / (FONT * 0.55)));
			return String(text).split(/\n/).reduce(function (n, part) { return n + Math.max(1, Math.ceil(part.length / perLine)); }, 0);
		}

		var bounds = graph.getGraphBounds();
		var s = graph.view.scale, t = graph.view.translate;
		var x0 = (opts.x != null) ? opts.x : (bounds.width > 0) ? Math.round(bounds.x / s - t.x + bounds.width / s + 40) : 40;
		var y0 = (opts.y != null) ? opts.y : (bounds.height > 0) ? Math.round(bounds.y / s - t.y) : 40;

		var group = new mxCell('', new mxGeometry(x0, y0, width, 0), 'group;lteBomTable=1;' + (opts.style || ''));
		group.vertex = true;
		group.connectable = false;

		var y = 0;

		function addRow(values, style)
		{
			var h = Math.max(18, PAD + LINE * Math.max.apply(null, values.map(function (v, i) { return lines(v, BOM_COLUMNS_[i][2]); })));
			var x = 0;

			values.forEach(function (v, i)
			{
				var c = new mxCell(escapeHtml(v), new mxGeometry(x, y, BOM_COLUMNS_[i][2], h), style);
				c.vertex = true;
				c.connectable = false;
				group.insert(c);
				x += BOM_COLUMNS_[i][2];
			});

			y += h;
		}

		var titleCell = new mxCell('<b>' + escapeHtml(title) + '</b>', new mxGeometry(0, 0, width, 22),
			'text;html=1;fontSize=12;align=left;verticalAlign=middle;spacingLeft=0;');
		titleCell.vertex = true;
		titleCell.connectable = false;
		group.insert(titleCell);
		y = 24;

		addRow(BOM_COLUMNS_.map(function (c) { return c[1]; }), headStyle);
		rows.forEach(function (r) { addRow(BOM_COLUMNS_.map(function (c) { return r[c[0]]; }), cellStyle); });
		group.geometry.height = y;

		model.beginUpdate();
		try
		{
			graph.addCell(group, graph.getDefaultParent());
		}
		finally
		{
			model.endUpdate();
		}

		graph.setSelectionCell(group);
		graph.scrollCellToVisible(group);

		return group;
	}

	function showBom(ui)
	{
		var graph = ui.editor.graph;
		var grouped = true;
		var session = ui.lteSession;
		var parts = collectParts(session);
		var rows = [];
		var name = (ui.lteSession && ui.lteSession.name) || UNTITLED;

		var table = el('table', { className: 'lte-table' });
		var count = el('div', { className: 'lte-usage' });
		var groupBox = el('input', { type: 'checkbox', id: 'lte-bom-group' });
		groupBox.checked = true;

		function close() { ui.hideDialog(); }

		function render()
		{
			rows = bomRows(parts, grouped);
			table.innerHTML = '';
			table.appendChild(el('thead', null, [el('tr', null, BOM_COLUMNS.map(function (c) { return el('th', { text: c[1] }); }))]));

			var body = el('tbody');

			rows.forEach(function (r)
			{
				var tr = el('tr', { title: 'Show in the diagram' }, BOM_COLUMNS.map(function (c) { return el('td', { text: r[c[0]] }); }));
				tr.addEventListener('click', function ()
				{
					close();
					var sheet = r.refs[0].sheet;
					session.switchSheet(sheet);
					var cells = r.refs.filter(function (x) { return x.sheet === sheet; }).map(function (x) { return graph.getModel().getCell(x.id); })
						.filter(function (c) { return c != null; });
					graph.setSelectionCells(cells);
					if (cells.length > 0) graph.scrollCellToVisible(cells[0]);
				});
				body.appendChild(tr);
			});

			table.appendChild(body);

			var noTag = parts.filter(function (p) { return !p.tag; }).length;
			count.textContent = parts.length + ' part' + (parts.length === 1 ? '' : 's') + ' in ' + rows.length + ' row' +
				(rows.length === 1 ? '' : 's') + (noTag > 0 ? ' · ' + noTag + ' without a tag' : '') +
				'. Click a row to show it in the diagram.';
		}

		groupBox.addEventListener('change', function () { grouped = groupBox.checked; render(); });

		var empty = el('div', { className: 'lte-empty', text: 'No parts on this diagram yet. Electrical symbols, and shapes that have a tag or part number (right-click → Ratings…), are listed here.' });

		var container = el('div', { className: 'lte-dialog' }, [
			el('div', { className: 'lte-dialog-head' }, [
				el('h2', { text: 'Bill of materials · ' + name }),
				el('label', { className: 'lte-check', 'for': 'lte-bom-group' }, [groupBox, ' Group identical parts'])
			]),
			(parts.length > 0) ? el('div', { className: 'lte-table-wrap' }, [table]) : empty,
			el('div', { className: 'lte-dialog-foot' }, [
				count,
				el('div', { className: 'lte-actions' }, [
					el('button', { className: 'lte-btn', onclick: function ()
					{
						download(bomXlsx(rows, name), withExtension(name + ' BOM', 'xlsx'));
					} }, ['Export Excel']),
					el('button', { className: 'lte-btn', onclick: function ()
					{
						download(bomCsv(rows), withExtension(name + ' BOM', 'csv'), 'text/csv;charset=utf-8');
					} }, ['Export CSV']),
					el('button', { className: 'lte-btn', onclick: function (evt)
					{
						var btn = evt.currentTarget;
						var done = function (ok) { btn.textContent = ok ? 'Copied' : 'Copy failed'; setTimeout(function () { btn.textContent = 'Copy'; }, 1500); };
						navigator.clipboard.writeText(bomTsv(rows)).then(function () { done(true); }, function () { done(false); });
					} }, ['Copy']),
					el('button', { className: 'lte-btn', onclick: function ()
					{
						close();
						insertBomTable(graph, rows, 'Bill of materials');
					} }, ['Insert table']),
					el('button', { className: 'lte-btn lte-btn-primary', onclick: close }, [mxResources.get('close')])
				])
			])
		]);

		if (parts.length === 0) container.querySelectorAll('.lte-actions .lte-btn:not(.lte-btn-primary)').forEach(function (b) { b.disabled = true; });

		ui.showDialog(container, 900, 560, true, true);
		render();
	}

	function init(ui)
	{
		var session = new Session(ui);
		var actions = ui.actions;
		ui.lteSession = session;
		ui.editor.getOrCreateFilename = function () { return this.filename || UNTITLED; };

		// Change existing actions in place, so their keyboard shortcuts keep working.
		actions.get('new').funct = function () { session.newDiagram(); };
		actions.get('import').funct = function ()
		{
			pickFile('.xml,.drawio,application/xml,text/xml', function (text)
			{
				try
				{
					var doc = mxUtils.parseXml(toModelXml(text).xml);
					ui.editor.graph.setSelectionCells(ui.editor.graph.importGraphModel(doc.documentElement));
				}
				catch (e)
				{
					mxUtils.alert(mxResources.get('invalidOrMissingFile') + ': ' + e.message);
				}
			});
		};
		actions.get('import').isEnabled = function () { return ui.editor.graph.isEnabled(); };
		actions.get('export').setEnabled(true);
		actions.get('open').setEnabled(true);
		actions.get('save').setEnabled(true);
		actions.get('saveAs').setEnabled(true);

		var about = actions.get('about');
		about.label = mxResources.get('lteAbout') + '…';
		about.funct = function () { showAbout(ui); };

		actions.addAction('lteOpenFile...', function () { openFromComputer(ui); });
		actions.addAction('lteBackup', function () { backup(); });
		actions.addAction('lteRestore...', function () { restore(ui); });
		actions.addAction('lteBom...', function () { showBom(ui); });
		actions.addAction('lteTerminalPlan...', function () { showTerminalPlan(ui); });
		actions.addAction('lteCableList...', function () { showCableList(ui); });
		actions.addAction('lteLegend', function () { insertLegend(ui); });
		actions.addAction('lteContents', function () { insertContents(ui); });

		var autoTags = actions.addAction('lteAutoTags', function ()
		{
			try { localStorage.setItem(AUTO_TAGS_KEY, autoTagsOn() ? '0' : '1'); } catch (e) { }
		});
		autoTags.setToggleAction(true);
		autoTags.setSelectedCallback(autoTagsOn);

		actions.addAction('lteRenumberTags...', function ()
		{
			var many = session.sheets.length > 1;
			if (!mxUtils.confirm('Renumber all tags from 1' + (many ? ', sheet by sheet,' : '') + ' column by column (left to right, top to bottom)? Contacts follow their device. ' +
				(many ? 'Undo reverts this sheet; File → Open → History has the diagram as it was.' : 'Undo reverts it.'))) return;
			// Store pending changes first, so the version history holds the diagram as it was before renumbering.
			session.flush().catch(function () { }).then(function ()
			{
				var n = renumberTags(session);
				session.status(n === 0 ? 'Tags already in order' : n + ' tag' + (n === 1 ? '' : 's') + ' renumbered');
			});
		});

		// New symbols (from the library, pasted or duplicated) get the next free tag when theirs is taken.
		ui.editor.graph.addListener(mxEvent.CELLS_ADDED, function (sender, evt)
		{
			if (!autoTagsOn() || session.loading) return;
			var graph = ui.editor.graph;
			assignTags(graph, expandAdded(graph.getModel(), evt.getProperty('cells') || []), session.otherSheetTags());
		});

		var graph0 = ui.editor.graph;

		// Sheet tabs under the drawing.
		createSheetTabs(ui);
		ui.lteRenderTabs();

		// "Sheet" in the title block, when left empty, shows this sheet's number and the count: 3 / 74.
		var getLabel = graph0.getLabel;
		graph0.getLabel = function (cell)
		{
			var label = getLabel.apply(this, arguments);

			if (typeof label === 'string' && label.indexOf(SHEET_TOKEN) >= 0)
			{
				label = label.split(SHEET_TOKEN).join((session.sheetIndex + 1) + ' / ' + session.sheets.length);
			}

			if (typeof label === 'string' && this.isHtmlLabel(cell)) label = xrefLabel(session, cell, label);

			return label;
		};

		// Cross-references: after a change, redraw labels if any reference moved.
		var xrefTimer = null, xrefLast = '';

		function xrefSignature()
		{
			session.xrefIndex = null;
			return JSON.stringify(session.xref(), function (k, v) { return (k === 'id') ? undefined : v; });
		}

		graph0.getModel().addListener(mxEvent.CHANGE, function ()
		{
			session.xrefIndex = null;
			if (xrefTimer != null) clearTimeout(xrefTimer);
			xrefTimer = setTimeout(function ()
			{
				xrefTimer = null;
				var sig = xrefSignature();
				if (sig !== xrefLast) { xrefLast = sig; graph0.refresh(); }
			}, 250);
		});

		function runNumberWires(renumber)
		{
			session.flush().catch(function () { }).then(function ()
			{
				var r = numberWires(session, renumber);
				var msg = (r.wires === 0) ? 'Wire numbers already up to date' : r.wires + ' wire' + (r.wires === 1 ? '' : 's') + ' numbered';

				if (r.shorts.length > 0)
				{
					mxUtils.alert('Check these nets: they connect different potentials, which would be a short circuit.\n\n' + r.shorts.join('\n'));
				}

				session.status(msg);
			});
		}

		actions.addAction('lteNumberWires', function () { runNumberWires(false); });
		var simAction = actions.addAction('lteSimulate...', function () { showSimulationChecklist(ui); });
		simAction.setToggleAction(true);
		simAction.setSelectedCallback(function () { return ui.lteSimulator != null; });

		var roAction = actions.addAction('lteReadOnly', function () { setReadOnly(ui, !ui.lteReadOnly); });
		roAction.setToggleAction(true);
		roAction.setSelectedCallback(function () { return ui.lteReadOnly != null; });
		var roOpenAction = actions.addAction('lteReadOnlyOnOpen', function () { setPref(READ_ONLY_KEY, !pref(READ_ONLY_KEY)); });
		roOpenAction.setToggleAction(true);
		roOpenAction.setSelectedCallback(function () { return pref(READ_ONLY_KEY); });
		var simpleAction = actions.addAction('lteSimpleMode', function () { setPref(SIMPLE_KEY, !pref(SIMPLE_KEY)); applySimpleMode(ui); });
		simpleAction.setToggleAction(true);
		simpleAction.setSelectedCallback(function () { return pref(SIMPLE_KEY); });
		applySimpleMode(ui);
		installReadOnlyGuards(ui);

		var measureAction = actions.addAction('lteMeasure', function ()
		{
			if (ui.lteMeasure != null) ui.lteMeasure.stop();
			else if (ui.lteSimulator == null) ui.lteMeasure = new Measure(ui);
		});
		measureAction.setToggleAction(true);
		measureAction.setSelectedCallback(function () { return ui.lteMeasure != null; });
		actions.addAction('lteRenumberWires...', function ()
		{
			if (mxUtils.confirm('Renumber every wire on every sheet? Printed numbers will no longer match. Undo reverts this sheet; File → Open → History has the diagram as it was.')) runNumberWires(true);
		});

		var xrefAction = actions.addAction('lteXref', function ()
		{
			try { localStorage.setItem(XREF_KEY, xrefOn() ? '0' : '1'); } catch (e) { }
			graph0.refresh();
		});
		xrefAction.setToggleAction(true);
		xrefAction.setSelectedCallback(xrefOn);

		// Sheet frame: in the Extras menu; locked, never selected; double-click the title block to edit it.
		actions.addAction('lteSheet...', function () { showSheetDialog(ui); });

		var isCellSelectable = graph0.isCellSelectable;
		graph0.isCellSelectable = function (cell)
		{
			return !isSheetCell(this, cell) && isCellSelectable.apply(this, arguments);
		};

		graph0.addListener(mxEvent.DOUBLE_CLICK, function (sender, evt)
		{
			var cell = evt.getProperty('cell');

			if (cell != null && isSheetCell(graph0, cell) && graph0.isEnabled())
			{
				evt.consume();
				showSheetDialog(ui);
			}
		});

		// Duplicate (Ctrl+D) adds cells without that event.
		var duplicateCells = graph0.duplicateCells;

		graph0.duplicateCells = function ()
		{
			var model = this.getModel();
			var result;

			model.beginUpdate();
			try
			{
				result = duplicateCells.apply(this, arguments);
				if (autoTagsOn() && result != null) assignTags(this, expandAdded(model, result), session.otherSheetTags());
			}
			finally
			{
				model.endUpdate();
			}

			return result;
		};
		actions.addAction('lteRatings...', function ()
		{
			var cell = ui.editor.graph.getSelectionCell();
			if (cell != null && ui.editor.graph.getModel().isVertex(cell)) showRatings(ui, cell);
		});

		// Autosave: every change is stored about a second later.
		ui.editor.graph.model.addListener(mxEvent.CHANGE, function () { session.changed(); });

		// Leaving the page: store a pending change right away. The browser warns if it is still unsaved.
		document.addEventListener('visibilitychange', function ()
		{
			if (document.visibilityState === 'hidden') session.flush().catch(function () { });
		});

		// Other tabs: keep the title right if the open diagram is renamed or deleted elsewhere.
		LteStore.onChange(function (evt)
		{
			if (evt.id != null && evt.id === session.id && evt.type === 'rename')
			{
				LteStore.get(evt.id).then(function (rec) { if (rec != null) session.setCurrent(rec); });
			}
		});

		LteStore.requestPersistence().catch(function () { });

		// Reopen the diagram from last time, if it still exists.
		var last = null;

		try { last = localStorage.getItem(LAST_KEY); } catch (e) { last = null; }

		if (last != null)
		{
			session.open(last).catch(function () { session.setCurrent(null); });
		}
		else
		{
			ui.updateDocumentTitle();
		}

		global.lteUi = ui; // for debugging from the console
	}

	function start()
	{
		Editor.prototype.appName = APP_NAME;
		mxResources.loadDefaultBundle = false;

		var bundle = mxResources.getDefaultBundle(RESOURCE_BASE, mxLanguage) ||
			mxResources.getSpecialBundle(RESOURCE_BASE, mxLanguage);

		mxUtils.getAll([bundle, STYLE_PATH + '/default.xml'], function (xhr)
		{
			mxResources.parse(xhr[0].getText());
			mxResources.parse(RESOURCES);

			var themes = {};
			themes[Graph.prototype.defaultThemeName] = xhr[1].getDocumentElement();

			init(new EditorUi(new Editor(urlParams['chrome'] === '0', themes)));
		}, function ()
		{
			document.body.innerHTML = '<p style="margin:10% auto;text-align:center;font:14px sans-serif">' +
				'LTE ECD Editor could not load its files. Open it through a web server (not as a file:// page).</p>';
		});
	}

	global.LteApp = { VERSION: VERSION, start: start, toModelXml: toModelXml };
})(window);
