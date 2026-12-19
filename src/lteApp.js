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
				'-', 'lteBackup', 'lteRestore', '-', 'pageSetup', 'print'], parent);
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

		var showOnLabel = el('input', { type: 'checkbox', id: 'lte-r-show' });
		showOnLabel.checked = !isObj || value.getAttribute('lteLabel') !== 'off';

		function apply()
		{
			var next = isObj ? value.cloneNode(true) : mxUtils.createXmlDocument().createElement('object');
			var get = function (k) { return inputs[k].value.trim(); };

			RATING_FIELDS.forEach(function (f) { next.setAttribute(f[0], get(f[0])); });

			if (showOnLabel.checked)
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

			ui.hideDialog();
		}

		var container = el('div', { className: 'lte-dialog' }, [
			el('div', { className: 'lte-dialog-head' }, [el('h2', { text: 'Ratings' })]),
			grid,
			el('label', { className: 'lte-check', 'for': 'lte-r-show' }, [showOnLabel, ' Show ratings on the drawing (otherwise only the tag)']),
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

		ui.showDialog(container, 420, 560, true, true);
		inputs.tag.focus();
		inputs.tag.select();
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
