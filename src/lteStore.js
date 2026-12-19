/**
 * LTE ECD Editor — local diagram storage (IndexedDB).
 *
 * Every diagram lives in the browser, in an IndexedDB database: no server, no account. Small UI preferences
 * (units, panels, language…) stay in localStorage; only diagrams and their history live here.
 *
 *   Database "lte-ecd-editor"
 *     diagrams   { id, name, xml, thumbnail, created, modified, size }        index: name, modified
 *     revisions  { rid, diagramId, xml, saved, size }                          index: diagramId
 *
 * Saving a diagram whose XML changed keeps the previous XML as a revision (the last MAX_REVISIONS per diagram).
 * Other tabs of the editor are told about every change through a BroadcastChannel.
 *
 * All methods return Promises:
 *   LteStore.list()                       → [{ id, name, thumbnail, created, modified, size }] newest first (no xml)
 *   LteStore.get(id) / getByName(name)    → full record or null
 *   LteStore.save({ id?, name, xml, thumbnail? }) → saved record (creates when no id)
 *   LteStore.rename(id, name) / duplicate(id, name?) / remove(id)
 *   LteStore.revisions(id)                → [{ rid, saved, size }] newest first
 *   LteStore.restoreRevision(rid)         → diagram record, after putting the revision back as the current xml
 *   LteStore.exportAll() / importAll(data, { replace })  — one JSON backup of every diagram
 *   LteStore.migrateFromLocalStorage()    → number of diagrams copied (localStorage is left untouched)
 *   LteStore.usage()                      → { usage, quota, persisted } in bytes
 *   LteStore.onChange(fn)                 → unsubscribe function; fn({ type, id }) on changes from any tab
 */
(function (global)
{
	'use strict';

	var DB_NAME = 'lte-ecd-editor';
	var DB_VERSION = 1;
	var MAX_REVISIONS = 10;
	var MIGRATED_FLAG = 'lte-store-migrated';
	var EXPORT_FORMAT = 'lte-ecd-editor-backup';

	var dbPromise = null;
	var listeners = [];
	var channel = null;

	// ---------------------------------------------------------------- helpers

	function req(r)
	{
		return new Promise(function (resolve, reject)
		{
			r.onsuccess = function () { resolve(r.result); };
			r.onerror = function () { reject(r.error); };
		});
	}

	function done(tx)
	{
		return new Promise(function (resolve, reject)
		{
			tx.oncomplete = function () { resolve(); };
			tx.onerror = function () { reject(tx.error); };
			tx.onabort = function () { reject(tx.error || new Error('Transaction aborted')); };
		});
	}

	function newId()
	{
		if (global.crypto && typeof global.crypto.randomUUID === 'function')
		{
			return global.crypto.randomUUID();
		}

		return 'd-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
	}

	function byteSize(s)
	{
		return (s == null) ? 0 : new Blob([s]).size;
	}

	function summary(rec)
	{
		return { id: rec.id, name: rec.name, thumbnail: rec.thumbnail || null,
			created: rec.created, modified: rec.modified, size: rec.size };
	}

	function cleanName(name)
	{
		name = String(name == null ? '' : name).trim();

		return (name.length > 0) ? name : 'Untitled diagram';
	}

	function isDiagramXml(value)
	{
		if (typeof value !== 'string') return false;
		var head = value.replace(/^\uFEFF/, '').trimStart().slice(0, 64);

		return head.indexOf('<mxfile') === 0 || head.indexOf('<mxGraphModel') === 0;
	}

	function notify(type, id, fromOtherTab)
	{
		var evt = { type: type, id: id || null };

		listeners.slice().forEach(function (fn)
		{
			try { fn(evt); } catch (e) { /* a listener's error must not break storage */ }
		});

		if (!fromOtherTab && channel != null)
		{
			try { channel.postMessage(evt); } catch (e) { /* ignore */ }
		}
	}

	// ---------------------------------------------------------------- database

	function open()
	{
		if (dbPromise != null) return dbPromise;

		dbPromise = new Promise(function (resolve, reject)
		{
			if (!global.indexedDB)
			{
				reject(new Error('IndexedDB is not available in this browser.'));
				return;
			}

			var r = global.indexedDB.open(DB_NAME, DB_VERSION);

			r.onupgradeneeded = function ()
			{
				var db = r.result;

				if (!db.objectStoreNames.contains('diagrams'))
				{
					var d = db.createObjectStore('diagrams', { keyPath: 'id' });
					d.createIndex('name', 'name', { unique: false });
					d.createIndex('modified', 'modified', { unique: false });
				}

				if (!db.objectStoreNames.contains('revisions'))
				{
					var v = db.createObjectStore('revisions', { keyPath: 'rid', autoIncrement: true });
					v.createIndex('diagramId', 'diagramId', { unique: false });
				}
			};

			r.onsuccess = function ()
			{
				var db = r.result;

				// Another tab upgraded the schema: close so it is not blocked, reopen on next call.
				db.onversionchange = function () { db.close(); dbPromise = null; };
				resolve(db);
			};

			r.onerror = function () { dbPromise = null; reject(r.error); };
			r.onblocked = function () { /* waits for other tabs to close the old version */ };
		});

		return dbPromise;
	}

	function pruneRevisions(store, diagramId)
	{
		return req(store.index('diagramId').getAllKeys(IDBKeyRange.only(diagramId))).then(function (keys)
		{
			// Keys are auto-increment, so ascending order is oldest first.
			keys.sort(function (a, b) { return a - b; });

			for (var i = 0; i < keys.length - MAX_REVISIONS; i++)
			{
				store.delete(keys[i]);
			}
		});
	}

	// ---------------------------------------------------------------- API

	var LteStore = {
		MAX_REVISIONS: MAX_REVISIONS,

		isDiagramXml: isDiagramXml,

		list: function ()
		{
			return open().then(function (db)
			{
				return req(db.transaction('diagrams').objectStore('diagrams').getAll());
			}).then(function (all)
			{
				return all.map(summary).sort(function (a, b) { return b.modified - a.modified; });
			});
		},

		get: function (id)
		{
			return open().then(function (db)
			{
				return req(db.transaction('diagrams').objectStore('diagrams').get(id));
			}).then(function (rec) { return rec || null; });
		},

		getByName: function (name)
		{
			return open().then(function (db)
			{
				return req(db.transaction('diagrams').objectStore('diagrams').index('name').getAll(cleanName(name)));
			}).then(function (all)
			{
				all.sort(function (a, b) { return b.modified - a.modified; });

				return all[0] || null;
			});
		},

		save: function (input)
		{
			if (input == null || typeof input.xml !== 'string')
			{
				return Promise.reject(new Error('save() needs { name, xml }'));
			}

			return open().then(function (db)
			{
				var tx = db.transaction(['diagrams', 'revisions'], 'readwrite');
				var diagrams = tx.objectStore('diagrams');
				var revisions = tx.objectStore('revisions');
				var now = Date.now();
				var result = null;

				var lookup = (input.id != null) ? req(diagrams.get(input.id)) : Promise.resolve(null);

				return lookup.then(function (prev)
				{
					var rec = {
						id: (prev != null) ? prev.id : (input.id || newId()),
						name: (input.name != null) ? cleanName(input.name) : ((prev != null) ? prev.name : cleanName(null)),
						xml: input.xml,
						thumbnail: (input.thumbnail !== undefined) ? input.thumbnail : ((prev != null) ? prev.thumbnail : null),
						created: (prev != null) ? prev.created : now,
						modified: now,
						size: byteSize(input.xml)
					};

					diagrams.put(rec);
					result = rec;

					if (prev != null && prev.xml !== input.xml)
					{
						revisions.add({ diagramId: prev.id, xml: prev.xml, saved: prev.modified, size: prev.size });

						return pruneRevisions(revisions, prev.id);
					}
				}).then(function ()
				{
					return done(tx);
				}).then(function ()
				{
					notify('save', result.id);

					return result;
				});
			});
		},

		rename: function (id, name)
		{
			return open().then(function (db)
			{
				var tx = db.transaction('diagrams', 'readwrite');
				var store = tx.objectStore('diagrams');

				return req(store.get(id)).then(function (rec)
				{
					if (rec == null) throw new Error('No diagram with id ' + id);
					rec.name = cleanName(name);
					rec.modified = Date.now();
					store.put(rec);

					return done(tx).then(function () { notify('rename', id); return rec; });
				});
			});
		},

		duplicate: function (id, name)
		{
			return LteStore.get(id).then(function (rec)
			{
				if (rec == null) throw new Error('No diagram with id ' + id);

				return LteStore.save({ name: name || (rec.name + ' (copy)'), xml: rec.xml, thumbnail: rec.thumbnail });
			});
		},

		remove: function (id)
		{
			return open().then(function (db)
			{
				var tx = db.transaction(['diagrams', 'revisions'], 'readwrite');
				tx.objectStore('diagrams').delete(id);
				var revisions = tx.objectStore('revisions');

				return req(revisions.index('diagramId').getAllKeys(IDBKeyRange.only(id))).then(function (keys)
				{
					keys.forEach(function (k) { revisions.delete(k); });

					return done(tx);
				}).then(function () { notify('remove', id); });
			});
		},

		revisions: function (id)
		{
			return open().then(function (db)
			{
				return req(db.transaction('revisions').objectStore('revisions').index('diagramId').getAll(IDBKeyRange.only(id)));
			}).then(function (all)
			{
				return all.map(function (r) { return { rid: r.rid, saved: r.saved, size: r.size }; })
					.sort(function (a, b) { return b.rid - a.rid; });
			});
		},

		getRevision: function (rid)
		{
			return open().then(function (db)
			{
				return req(db.transaction('revisions').objectStore('revisions').get(rid));
			}).then(function (r) { return r || null; });
		},

		restoreRevision: function (rid)
		{
			return LteStore.getRevision(rid).then(function (rev)
			{
				if (rev == null) throw new Error('No revision ' + rid);

				// Saving keeps the current xml as a revision too, so a restore can itself be undone.
				return LteStore.save({ id: rev.diagramId, xml: rev.xml });
			});
		},

		exportAll: function ()
		{
			return open().then(function (db)
			{
				return req(db.transaction('diagrams').objectStore('diagrams').getAll());
			}).then(function (all)
			{
				return { format: EXPORT_FORMAT, version: 1, exported: Date.now(), diagrams: all };
			});
		},

		importAll: function (data, options)
		{
			if (typeof data === 'string') data = JSON.parse(data);

			if (data == null || data.format !== EXPORT_FORMAT || !Array.isArray(data.diagrams))
			{
				return Promise.reject(new Error('This file is not an LTE ECD Editor backup.'));
			}

			var replace = options != null && options.replace === true;

			return open().then(function (db)
			{
				var tx = db.transaction(['diagrams', 'revisions'], 'readwrite');
				var diagrams = tx.objectStore('diagrams');
				var count = 0;

				if (replace)
				{
					diagrams.clear();
					tx.objectStore('revisions').clear();
				}

				data.diagrams.forEach(function (d)
				{
					if (d == null || !isDiagramXml(d.xml)) return;

					diagrams.put({
						id: (typeof d.id === 'string' && d.id.length > 0) ? d.id : newId(),
						name: cleanName(d.name),
						xml: d.xml,
						thumbnail: (typeof d.thumbnail === 'string') ? d.thumbnail : null,
						created: Number(d.created) || Date.now(),
						modified: Number(d.modified) || Date.now(),
						size: byteSize(d.xml)
					});
					count++;
				});

				return done(tx).then(function () { notify('import', null); return count; });
			});
		},

		/**
		 * Copies the diagrams the editor kept in localStorage (one key per diagram, the value being the XML) into
		 * IndexedDB, once. localStorage is not modified, so nothing is lost if anything goes wrong.
		 */
		migrateFromLocalStorage: function (force)
		{
			var ls;

			try { ls = global.localStorage; } catch (e) { ls = null; }

			if (ls == null || (!force && ls.getItem(MIGRATED_FLAG) === '1')) return Promise.resolve(0);

			var found = [];

			for (var i = 0; i < ls.length; i++)
			{
				var key = ls.key(i);
				var value = ls.getItem(key);

				if (isDiagramXml(value)) found.push({ name: key, xml: value });
			}

			return found.reduce(function (p, item)
			{
				return p.then(function (n)
				{
					return LteStore.getByName(item.name).then(function (existing)
					{
						if (existing != null) return n;

						return LteStore.save(item).then(function () { return n + 1; });
					});
				});
			}, Promise.resolve(0)).then(function (n)
			{
				try { ls.setItem(MIGRATED_FLAG, '1'); } catch (e) { /* storage full: will retry next time */ }

				return n;
			});
		},

		usage: function ()
		{
			var sm = global.navigator && global.navigator.storage;

			if (sm == null || typeof sm.estimate !== 'function')
			{
				return Promise.resolve({ usage: null, quota: null, persisted: null });
			}

			return Promise.all([sm.estimate(), (typeof sm.persisted === 'function') ? sm.persisted() : false])
				.then(function (r) { return { usage: r[0].usage, quota: r[0].quota, persisted: r[1] }; });
		},

		/** Asks the browser not to evict the diagrams when disk space runs low. */
		requestPersistence: function ()
		{
			var sm = global.navigator && global.navigator.storage;

			return (sm != null && typeof sm.persist === 'function') ? sm.persist() : Promise.resolve(false);
		},

		onChange: function (fn)
		{
			listeners.push(fn);

			return function () { listeners = listeners.filter(function (f) { return f !== fn; }); };
		}
	};

	if (typeof global.BroadcastChannel === 'function')
	{
		try
		{
			channel = new global.BroadcastChannel(DB_NAME);
			channel.onmessage = function (e) { if (e.data) notify(e.data.type, e.data.id, true); };
		}
		catch (e) { channel = null; }
	}

	global.LteStore = LteStore;
})(window);
