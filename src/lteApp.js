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

	var VERSION = '0.1.0';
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
		'lteAutoTags=Automatic tags',
		'lteSheet=Sheet frame and title block',
		'lteRenumberTags=Renumber tags',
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
		text = Graph.zapGremlins(String(text || '').replace(/^\uFEFF/, '').trim());
		var doc = mxUtils.parseXml(text);
		var root = doc.documentElement;

		if (root == null || root.nodeName === 'parsererror' || doc.getElementsByTagName('parsererror').length > 0)
		{
			throw new Error('This file is not a diagram (it is not valid XML).');
		}

		if (root.nodeName === 'mxGraphModel') return { xml: mxUtils.getXml(root), pages: 1 };

		if (root.nodeName === 'mxfile')
		{
			var pages = root.getElementsByTagName('diagram');

			if (pages.length === 0) throw new Error('This draw.io file has no pages.');

			var page = pages[0];
			var model = page.getElementsByTagName('mxGraphModel')[0];

			if (model != null) return { xml: mxUtils.getXml(model), pages: pages.length };

			var data = mxUtils.trim(mxUtils.getTextContent(page));
			var xml = Graph.decompress(data);

			if (xml == null || xml.indexOf('<mxGraphModel') < 0) throw new Error('The first page of this file could not be read.');

			return { xml: xml, pages: pages.length };
		}

		throw new Error('This file is not a diagram (expected <mxGraphModel> or <mxfile>, found <' + root.nodeName + '>).');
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
				'-', 'lteBom', '-', 'lteBackup', 'lteRestore', '-', 'pageSetup', 'print'], parent);
		})));

		this.put('extras', new Menu(mxUtils.bind(this, function (menu, parent)
		{
			this.addMenuItems(menu, ['lteSheet', '-', 'lteAutoTags', 'lteRenumberTags', '-', 'copyConnect', 'collapseExpand', '-', 'editDiagram'], parent);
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
	}

	Session.prototype.xml = function ()
	{
		return mxUtils.getXml(this.editor.getGraphXml());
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
		var doc = mxUtils.parseXml(xml);

		this.loading = true;

		try
		{
			this.editor.setGraphXml(doc.documentElement);
			this.editor.undoManager.clear();
		}
		finally
		{
			this.loading = false;
		}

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

			return rec;
		});
	};

	Session.prototype.newDiagram = function ()
	{
		var self = this;

		return this.flush().catch(function () { }).then(function ()
		{
			self.loading = true;

			try
			{
				self.graph.model.clear();
				self.editor.resetGraph();
				self.editor.undoManager.clear();
			}
			finally
			{
				self.loading = false;
			}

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

		try { parsed = toModelXml(text); }
		catch (e) { mxUtils.alert(e.message); return Promise.resolve(null); }

		return this.flush().catch(function () { }).then(function ()
		{
			return uniqueName(baseName(filename));
		}).then(function (name)
		{
			self.load(parsed.xml, null);
			self.name = name;

			return self.save({ name: name, asNew: true });
		}).then(function (rec)
		{
			if (parsed.pages > 1)
			{
				mxUtils.alert('This file has ' + parsed.pages + ' pages. Only the first page was opened.');
			}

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
	 * A one-page PDF holding one JPEG image. Page size follows the diagram: mxGraph units are 1/100 inch,
	 * so a unit is 0.72 pt; the image is drawn over the full page.
	 */
	function jpegToPdf(jpegBytes, pxW, pxH, ptW, ptH)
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

		var W = ptW.toFixed(2), H = ptH.toFixed(2);
		var content = 'q ' + W + ' 0 0 ' + H + ' 0 0 cm /Im0 Do Q';

		push('%PDF-1.4\n%\u00e2\u00e3\u00cf\u00d3\n');
		obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
		obj(2, '<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
		obj(3, '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ' + W + ' ' + H + '] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>');
		obj(4, '<< /Type /XObject /Subtype /Image /Width ' + pxW + ' /Height ' + pxH +
			' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ' + jpegBytes.length + ' >>', jpegBytes);
		obj(5, '<< /Length ' + content.length + ' >>', content);
		obj(6, '<< /Producer (' + APP_NAME + ' ' + VERSION + ') /CreationDate (D:' + new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14) + ') >>');

		var xref = length;
		var table = 'xref\n0 7\n0000000000 65535 f \n';

		for (var i = 1; i <= 6; i++) table += String(offsets[i]).padStart(10, '0') + ' 00000 n \n';

		push(table + 'trailer\n<< /Size 7 /Root 1 0 R /Info 6 0 R >>\nstartxref\n' + xref + '\n%%EOF\n');

		return new Blob(parts, { type: 'application/pdf' });
	}

	ExportDialog.exportFile = function (editorUi, name, format, bg, s, b, dpi)
	{
		var graph = editorUi.editor.graph;

		if (format === 'xml')
		{
			ExportDialog.saveLocalFile(editorUi, mxUtils.getXml(editorUi.editor.getGraphXml()), withExtension(name, 'xml'), format);

			return;
		}

		if (format === 'svg')
		{
			ExportDialog.saveLocalFile(editorUi, mxUtils.getXml(graph.getSvg(bg, s, b, null, null, true)), withExtension(name, 'svg'), format);

			return;
		}

		var white = (bg == null || bg === mxConstants.NONE) ? '#ffffff' : bg;

		rasterize(graph, (format === 'png') ? bg : white, s, b).then(function (canvas)
		{
			if (format === 'png') return canvasBlob(canvas, 'image/png').then(function (blob) { download(blob, withExtension(name, 'png')); });
			if (format === 'jpg') return canvasBlob(canvas, 'image/jpeg', 0.92).then(function (blob) { download(blob, withExtension(name, 'jpg')); });

			// pdf
			return canvasBlob(canvas, 'image/jpeg', 0.92).then(function (blob) { return blob.arrayBuffer(); }).then(function (buf)
			{
				var pt = 0.72 / s;
				download(jpegToPdf(new Uint8Array(buf), canvas.width, canvas.height, canvas.width * pt, canvas.height * pt), withExtension(name, 'pdf'));
			});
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
		['manufacturer', 'Manufacturer', ''],
		['partNo', 'Part number', '']
	];
	var LABEL_FIELDS = ['voltage', 'frequency', 'phases', 'current', 'power', 'setting', 'coilVoltage', 'breakingCapacity'];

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
		['Indicator Lamp', 30, 60, 'Indicator lamp', 'indicator lamp pilot light signal', { tag: '-P1', voltage: '24 V DC' }],
		['Heater', 30, 60, 'Heater', 'heater heating element', { tag: '-E1', voltage: '230 V', power: '1 kW' }],
		['Motor 3 Phase', 66, 62, 'Motor 3~', 'motor three phase induction', { tag: '-M1', voltage: '400 V', frequency: '50 Hz', power: '0.75 kW' }],
		['Terminal', 10, 30, 'Terminal', 'terminal', { tag: '-X1:1' }],
		['Terminal Strip 6', 95, 30, 'Terminal strip', 'terminal strip block', { tag: '-X1' }],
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

		RATING_FIELDS.forEach(function (f) { obj.setAttribute(f[0], ratings[f[0]] || ''); });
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

		RATING_FIELDS.forEach(function (f) { next.setAttribute(f[0], get(f[0])); });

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

		RATING_FIELDS.forEach(function (f)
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
			RATING_FIELDS.forEach(function (f) { vals[f[0]] = inputs[f[0]].value; });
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
		['revision', 'Revision', 'e.g. A'], ['sheet', 'Sheet', 'e.g. 1 / 74'], ['date', 'Date', ''],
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
			var label = '<div style="font-size:6px;color:#4b5563;text-transform:uppercase;letter-spacing:0.3px">' + escapeHtml(names[b[0]]) +
				'</div><div style="font-size:' + (big ? 11 : 9) + 'px;' + (big ? 'font-weight:bold;' : '') + '">' +
				escapeHtml(data[b[0]] || '') + '</div>';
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
		var current = { size: 'A3', orientation: 'landscape', date: new Date().toISOString().substring(0, 10), sheet: '1 / 1',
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

		var inBom = el('input', { type: 'checkbox' });
		inBom.checked = get('bom') !== '0';
		var showOnLabel = el('input', { type: 'checkbox' });
		showOnLabel.checked = get('lteLabel') !== 'off';

		// Runs only when the user changed a field or a box.
		function save()
		{
			var vals = {};
			RATING_FIELDS.forEach(function (f) { vals[f[0]] = inputs[f[0]].value; });
			applyRatings(graph, cell, vals, showOnLabel.checked, inBom.checked);
		}

		RATING_FIELDS.forEach(function (f)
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
		return CONTACT_SHAPES.indexOf(graph.getCellStyle(cell).shape) >= 0;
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
	function assignTags(graph, added)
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
			if (!addedSet.has(c) && !isContact(graph, c) && tagOf(c)) note(tagOf(c));
		});

		var renamed = {};

		added.forEach(function (c)
		{
			var tag = tagOf(c);

			if (!tag || isContact(graph, c)) return;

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

	// Renumbers every kind of tag from 1, in reading order of the drawing: by column (left to right), then top to bottom.
	// Contacts follow their device. One undo step.
	function renumberTags(graph)
	{
		var model = graph.getModel();
		var devices = allVertices(model).filter(function (c) { return tagOf(c) && !isContact(graph, c) && splitTag(tagOf(c)) != null; });
		var pos = function (c)
		{
			var s = graph.view.getState(c);
			var g = model.getGeometry(c);
			return (s != null) ? [s.x / graph.view.scale, s.y / graph.view.scale] : [g.x, g.y];
		};
		var COLUMN = 40;

		devices.sort(function (a, b)
		{
			var pa = pos(a), pb = pos(b);
			return (Math.round(pa[0] / COLUMN) - Math.round(pb[0] / COLUMN)) || (pa[1] - pb[1]) || (pa[0] - pb[0]);
		});

		var counters = {}, map = {}, changes = 0;

		model.beginUpdate();
		try
		{
			devices.forEach(function (c)
			{
				var old = tagOf(c), prefix = splitTag(old)[0];
				var key = prefix.toLowerCase();
				counters[key] = (counters[key] || 0) + 1;
				var tag = prefix + counters[key];

				if (map[old] == null) map[old] = tag;
				if (tag !== old) { model.setValue(c, withTag(c.value, tag)); changes++; }
			});

			allVertices(model).forEach(function (c)
			{
				var old = tagOf(c);
				if (isContact(graph, c) && map[old] != null && map[old] !== old) { model.setValue(c, withTag(c.value, map[old])); changes++; }
			});
		}
		finally
		{
			model.endUpdate();
		}

		return changes;
	}

	// ------------------------------------------------------------------ bill of materials

	// Symbols that are marks, not parts.
	var NOT_PARTS = /^mxgraph\.(lte\.control\.(ac_symbol|dc_symbol|protective_earth)|electrical\.(signal_sources\.(protective_earth|signal_ground|chassis|earth|ground|noiseless_earth)|transmission\.|waveforms\.))/;
	var BOM_COLUMNS = [
		['pos', 'Pos', 34], ['qty', 'Qty', 34], ['tags', 'Tags', 110], ['description', 'Description', 150],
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

	function plainText(graph, cell)
	{
		var label = graph.convertValueToString(cell);

		if (label == null || label === '') return '';
		if (!graph.isHtmlLabel(cell)) return String(label).trim();

		var tmp = document.createElement('div');
		tmp.innerHTML = String(label).replace(/<br\s*\/?>/gi, ' ').replace(/<\/(div|p)>/gi, ' ');

		return tmp.textContent.replace(/\s+/g, ' ').trim();
	}

	function ratingsText(get)
	{
		var first = ['voltage', 'frequency', 'phases'].map(get).filter(Boolean).join(' ');
		return [first].concat(LABEL_FIELDS.slice(3).map(get)).filter(Boolean).join(', ');
	}

	// One entry per part on the diagram: every electrical symbol, and every shape that has a tag or part number.
	function collectParts(graph)
	{
		var model = graph.getModel();
		var parts = [];

		function visit(cell, inTable)
		{
			var style = graph.getCellStyle(cell);
			var table = inTable || style.lteBomTable == '1';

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
						cell: cell,
						tag: isObj ? get('tag') : plainText(graph, cell),
						description: get('description'),
						symbol: electrical ? symbolName(shape, style) : '',
						ratings: ratingsText(get),
						manufacturer: get('manufacturer'),
						partNo: get('partNo')
					});
				}
			}

			for (var i = 0; i < model.getChildCount(cell); i++) visit(model.getChildAt(cell, i), table);
		}

		visit(model.getRoot(), false);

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
				row = { tagList: [], cells: [], description: p.description, symbol: p.symbol, ratings: p.ratings,
					manufacturer: p.manufacturer, partNo: p.partNo };
				rows.push(row);
				if (key != null) byKey[key] = row;
			}

			if (p.tag) row.tagList.push(p.tag);
			row.cells.push(p.cell);
			// Keep the first filled-in text of a group, so a part number on one symbol is enough.
			['description', 'symbol', 'ratings', 'manufacturer'].forEach(function (k) { if (!row[k] && p[k]) row[k] = p[k]; });
		});

		rows.forEach(function (r)
		{
			r.tagList.sort(naturalCompare);
			r.tags = r.tagList.join(', ');
			r.qty = r.cells.length;
		});

		rows.sort(function (a, b)
		{
			if (a.tagList.length === 0 || b.tagList.length === 0) return (a.tagList.length === 0) - (b.tagList.length === 0) || naturalCompare(a.symbol, b.symbol);
			return naturalCompare(a.tagList[0], b.tagList[0]);
		});

		rows.forEach(function (r, i) { r.pos = String(i + 1); });

		return rows;
	}

	function bomCsv(rows)
	{
		var q = function (v)
		{
			v = String(v == null ? '' : v);
			// Text starting with = + @ would run as a formula in a spreadsheet. Tags start with "-", which Excel also
			// reads as a formula, so Excel users get the .xlsx export, where every cell is text.
			if (/^[=+@\t\r]/.test(v)) v = '\'' + v;
			return /[",\n\r;]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v;
		};
		var lines = [BOM_COLUMNS.map(function (c) { return q(c[1]); }).join(',')];

		rows.forEach(function (r) { lines.push(BOM_COLUMNS.map(function (c) { return q(r[c[0]]); }).join(',')); });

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

	function bomXlsx(rows, title)
	{
		var x = function (v) { return String(v == null ? '' : v).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); };
		var col = function (i) { return String.fromCharCode(65 + i); };
		var all = [BOM_COLUMNS.map(function (c) { return c[1]; })].concat(rows.map(function (r)
		{
			return BOM_COLUMNS.map(function (c) { return r[c[0]]; });
		}));
		var sheetRows = all.map(function (vals, ri)
		{
			return '<row r="' + (ri + 1) + '">' + vals.map(function (v, ci)
			{
				var ref = col(ci) + (ri + 1), style = (ri === 0) ? ' s="1"' : '';
				// Position and quantity are numbers, everything else text.
				if (ri > 0 && (BOM_COLUMNS[ci][0] === 'qty' || BOM_COLUMNS[ci][0] === 'pos')) return '<c r="' + ref + '"><v>' + Number(v) + '</v></c>';
				return '<c r="' + ref + '" t="inlineStr"' + style + '><is><t xml:space="preserve">' + x(v) + '</t></is></c>';
			}).join('') + '</row>';
		}).join('');
		var cols = BOM_COLUMNS.map(function (c, i) { return '<col min="' + (i + 1) + '" max="' + (i + 1) + '" width="' + Math.round(c[2] / 6) + '" customWidth="1"/>'; }).join('');
		var X = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
		var NS = 'http://schemas.openxmlformats.org/';
		var sheetName = x(String(title).replace(/[\[\]:*?\/\\]/g, ' ').substring(0, 31)) || 'BOM';

		return zipStored([
			['[Content_Types].xml', X + '<Types xmlns="' + NS + 'package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>'],
			['_rels/.rels', X + '<Relationships xmlns="' + NS + 'package/2006/relationships"><Relationship Id="rId1" Type="' + NS + 'officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>'],
			['xl/workbook.xml', X + '<workbook xmlns="' + NS + 'spreadsheetml/2006/main" xmlns:r="' + NS + 'officeDocument/2006/relationships"><sheets><sheet name="' + sheetName + '" sheetId="1" r:id="rId1"/></sheets></workbook>'],
			['xl/_rels/workbook.xml.rels', X + '<Relationships xmlns="' + NS + 'package/2006/relationships"><Relationship Id="rId1" Type="' + NS + 'officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="' + NS + 'officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>'],
			['xl/styles.xml', X + '<styleSheet xmlns="' + NS + 'spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>'],
			['xl/worksheets/sheet1.xml', X + '<worksheet xmlns="' + NS + 'spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>' + cols + '</cols><sheetData>' + sheetRows + '</sheetData><autoFilter ref="A1:' + col(BOM_COLUMNS.length - 1) + all.length + '"/></worksheet>']
		]);
	}

	function bomTsv(rows)
	{
		var clean = function (v) { return String(v == null ? '' : v).replace(/[\t\r\n]+/g, ' '); };
		return [BOM_COLUMNS.map(function (c) { return c[1]; }).join('\t')].concat(rows.map(function (r)
		{
			return BOM_COLUMNS.map(function (c) { return clean(r[c[0]]); }).join('\t');
		})).join('\n');
	}

	// Inserts the BOM as a table of plain shapes (prints and exports everywhere, and stays editable), right of the diagram.
	function insertBomTable(graph, rows, title)
	{
		var model = graph.getModel();
		var FONT = 9, LINE = 11, PAD = 6;
		var cellStyle = 'rounded=0;whiteSpace=wrap;html=1;fillColor=none;strokeColor=#000000;fontSize=' + FONT +
			';align=left;verticalAlign=middle;spacingLeft=3;spacingRight=3;';
		var headStyle = cellStyle + 'fontStyle=1;fillColor=#F3F4F6;';
		var width = BOM_COLUMNS.reduce(function (s, c) { return s + c[2]; }, 0);

		function lines(text, w)
		{
			var perLine = Math.max(1, Math.floor((w - 8) / (FONT * 0.55)));
			return String(text).split(/\n/).reduce(function (n, part) { return n + Math.max(1, Math.ceil(part.length / perLine)); }, 0);
		}

		var bounds = graph.getGraphBounds();
		var s = graph.view.scale, t = graph.view.translate;
		var x0 = (bounds.width > 0) ? Math.round(bounds.x / s - t.x + bounds.width / s + 40) : 40;
		var y0 = (bounds.height > 0) ? Math.round(bounds.y / s - t.y) : 40;

		var group = new mxCell('', new mxGeometry(x0, y0, width, 0), 'group;lteBomTable=1;');
		group.vertex = true;
		group.connectable = false;

		var y = 0;

		function addRow(values, style)
		{
			var h = Math.max(18, PAD + LINE * Math.max.apply(null, values.map(function (v, i) { return lines(v, BOM_COLUMNS[i][2]); })));
			var x = 0;

			values.forEach(function (v, i)
			{
				var c = new mxCell(escapeHtml(v), new mxGeometry(x, y, BOM_COLUMNS[i][2], h), style);
				c.vertex = true;
				c.connectable = false;
				group.insert(c);
				x += BOM_COLUMNS[i][2];
			});

			y += h;
		}

		var titleCell = new mxCell('<b>' + escapeHtml(title) + '</b>', new mxGeometry(0, 0, width, 22),
			'text;html=1;fontSize=12;align=left;verticalAlign=middle;spacingLeft=0;');
		titleCell.vertex = true;
		titleCell.connectable = false;
		group.insert(titleCell);
		y = 24;

		addRow(BOM_COLUMNS.map(function (c) { return c[1]; }), headStyle);
		rows.forEach(function (r) { addRow(BOM_COLUMNS.map(function (c) { return r[c[0]]; }), cellStyle); });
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
		var parts = collectParts(graph);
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
					graph.setSelectionCells(r.cells);
					graph.scrollCellToVisible(r.cells[0]);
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

		var autoTags = actions.addAction('lteAutoTags', function ()
		{
			try { localStorage.setItem(AUTO_TAGS_KEY, autoTagsOn() ? '0' : '1'); } catch (e) { }
		});
		autoTags.setToggleAction(true);
		autoTags.setSelectedCallback(autoTagsOn);

		actions.addAction('lteRenumberTags...', function ()
		{
			if (!mxUtils.confirm('Renumber all tags from 1, column by column (left to right, top to bottom)? Contacts follow their device. Undo reverts it.')) return;
			var n = renumberTags(ui.editor.graph);
			session.status(n === 0 ? 'Tags already in order' : n + ' tag' + (n === 1 ? '' : 's') + ' renumbered');
		});

		// New symbols (from the library, pasted or duplicated) get the next free tag when theirs is taken.
		ui.editor.graph.addListener(mxEvent.CELLS_ADDED, function (sender, evt)
		{
			if (!autoTagsOn() || session.loading) return;
			var graph = ui.editor.graph;
			assignTags(graph, expandAdded(graph.getModel(), evt.getProperty('cells') || []));
		});

		var graph0 = ui.editor.graph;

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

			if (cell != null && isSheetCell(graph0, cell))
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
				if (autoTagsOn() && result != null) assignTags(this, expandAdded(model, result));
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
