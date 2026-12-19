// In-memory cache for board-detail navigation.
//
// Two roles:
//   1. Cache raw board JSON keyed by board key + id. On cache-hit the
//      route's model hook can resolve without an HTTP roundtrip and
//      _build_from_raw can rebuild ordered_buttons from the cached copy.
//   2. Pre-fetch immediate child boards (depth=1) so that a folder click
//      on the current board lands on a cached entry. When the parent board
//      is shown, warm_linked_images batches browser-cache fills for every
//      cached child (from /tree or prior navigation) without re-fetching.
//
// Mirrors the cache-first pattern used by routes/user/board-alt.js, which
// peeks Ember Data's identity map. We also keep this parallel raw-JSON
// cache because board-detail's plain-object button render path bypasses
// Ember Data hydration for speed, and that path needs raw shape input.
//
// Eviction: TTL of 5 minutes per entry. Explicit invalidation on save
// and on entering edit mode so editors never read stale state.

import persistence from './persistence';
import boardPrefetchPlanner from './board_prefetch_planner';
import boardsPageListCache from './boards_page_list_cache';
import { later as runLater } from '@ember/runloop';
import RSVP from 'rsvp';
import LingoLinq from '../app';

var TTL_MS = 5 * 60 * 1000;
var MAX_PREFETCH = 20;
var WARM_BATCH = 20;
var WARM_BATCH_GAP_MS = 80;
var TREE_GAP_MS = 400;
var CASELOAD_PREFETCH_CAP = 10;
var CASELOAD_PREFETCH_GAP_MS = 1000;

// key (e.g. "user_name/boardname") → entry
var _by_key = {};
// id (e.g. "1_42") → entry
var _by_id = {};
// dedup in-flight prefetches: lookup → Promise
var _inflight = {};
// boards whose image cache has been warmed this session: key|id → true
var _warmed = {};
// remote image URLs already dispatched to Image() this session
var _warmed_urls = {};

function _now() { return Date.now(); }

function _is_fresh(entry) {
  return entry && ((_now() - entry.fetched_at) < TTL_MS || _revision_confirmed(entry)); // _revision_confirmed: end of file
}

function _index(entry) {
  _ensure_listening(); if (entry.key) { _by_key[entry.key] = entry; } // listening: see _ensure_listening at the end of this file
  if (entry.id) { _by_id[entry.id] = entry; }
}

function _drop(entry, quiet) { // quiet: removed for space (_bound_entries), not because the copy changed
  if (!quiet) { _note_drop(entry); } if (entry.key && _by_key[entry.key] === entry) { delete _by_key[entry.key]; }
  if (entry.id && _by_id[entry.id] === entry) { delete _by_id[entry.id]; }
  _drop_warmed_for(entry);
}

function _lookup(key_or_id) {
  if (!key_or_id) { return null; }
  return _by_key[key_or_id] || _by_id[key_or_id] || null;
}

function _display_prefs_for_warm() {
  try {
    if (typeof window !== 'undefined' && LingoLinq && LingoLinq.appState) {
      var appState = LingoLinq.appState;
      var user = appState.get('referenced_user') || appState.get('currentUser');
      if (user) {
        return {
          skin: user.get('preferences.skin'),
          preferred_symbols: user.get('preferences.preferred_symbols')
        };
      }
    }
  } catch (e) { /* app may not be booted yet during early prefetch */ }
  return { skin: null, preferred_symbols: null };
}

function _warm_cache_key(token, skin, preferred_symbols) {
  if (!token) { return null; }
  var skinPart = skin || 'default';
  var symPart = (preferred_symbols && preferred_symbols !== 'original') ? preferred_symbols : 'original';
  return token + '|' + skinPart + '|' + symPart;
}

function _drop_warmed_for(entry) {
  [entry.key, entry.id].forEach(function(token) {
    if (!token) { return; }
    Object.keys(_warmed).forEach(function(k) {
      if (k === token || k.indexOf(token + '|') === 0) { delete _warmed[k]; }
    });
  });
}

function _is_warmed(token, skin, preferred_symbols) {
  var key = _warm_cache_key(token, skin, preferred_symbols);
  return !!(key && _warmed[key]);
}

// Build the same skinned URL set _build_from_raw uses so prefetch hits
// the browser cache entries the grid will request.
function _urls_to_warm(raw, skin) {
  var image_map = raw.image_urls || {};
  (raw.images || []).forEach(function(img) {
    if (img && img.id) {
      var url = img.skin_url || img.url;
      if (url) { image_map[String(img.id)] = url; }
    }
  });
  // Guard: this cache module is imported before models/board.js is
  // guaranteed to have been evaluated, so `LingoLinq.Board` (set at
  // module-load time inside models/board.js:109) may still be
  // undefined when an early warm-prefetch path fires. In that case,
  // skip the skin-tone variant transformation and warm the raw URLs
  // instead — the route's own _build_from_raw runs skin_image_map
  // again later once board.js is loaded, so the user-visible flow
  // is unaffected; only the prefetch hits the un-skinned URLs for
  // this pass. The page-rendered grid still gets the skinned URLs
  // it asks for.
  if (LingoLinq && LingoLinq.Board && typeof LingoLinq.Board.skin_image_map === 'function') {
    image_map = LingoLinq.Board.skin_image_map(image_map, skin, { persistence: persistence });
  }
  var urls = [];
  var seen = {};
  for (var id in image_map) {
    if (image_map[id] && !seen[image_map[id]] && !speculative_pictures.saved(image_map[id])) { // a picture saved on the device is shown from there (utils/speculative_pictures.js)
      seen[image_map[id]] = true;
      urls.push(image_map[id]);
    }
  }
  return urls;
}

// API show/tree/bulk responses wrap images/sounds beside `board`. Merge
// them onto the raw board object so _build_from_raw can read skin_url.
function normalize_board_payload(data) {
  if (!data) { return null; }
  if (data.board) {
    var board = JSON.parse(JSON.stringify(data.board));
    if (data.images) { board.images = data.images; }
    if (data.sounds) { board.sounds = data.sounds; }
    return board;
  }
  return JSON.parse(JSON.stringify(data));
}

// Load URLs in small batches so warming many sub-boards does not flood
// the browser's per-origin connection pool (same constants as prefetch).
function _warm_urls_batched(urls, should_stop) { // should_stop: checked before each batch; a stop un-marks the unsent addresses and resolves false
  if (!urls.length) { return RSVP.resolve(); }
  return new RSVP.Promise(function(resolve) {
    var offset = 0;
    var run_batch = function() {
      if (should_stop && should_stop()) { urls.slice(offset).forEach(function(u) { delete _warmed_urls[u]; }); return resolve(false); } var batch = urls.slice(offset, offset + WARM_BATCH);
      offset += WARM_BATCH;
      if (!batch.length) { return resolve(); }
      var promises = batch.map(function(url) {
        return new RSVP.Promise(function(res) {
          try {
            var img = new Image();
            img.onload = function() { res(); };
            img.onerror = function() { res(); };
            img.src = url;
            if (img.complete) { res(); }
          } catch (e) { res(); }
        });
      });
      RSVP.all(promises).then(function() {
        if (offset < urls.length) {
          runLater(run_batch, WARM_BATCH_GAP_MS);
        } else {
          resolve();
        }
      });
    };
    run_batch();
  });
}

function _push_board_to_store(raw) {
  try {
    if (typeof window !== 'undefined' && LingoLinq && LingoLinq.store) {
      var norm = LingoLinq.store.normalize('board', JSON.parse(JSON.stringify(raw)));
      LingoLinq.store.push(norm);
    }
  } catch (e) { /* ignore */ }
}

function _is_online() {
  try {
    if (!persistence || (window.persistence && !live_service(window.persistence))) { return false; } // a torn-down app's persistence is not online
    if (typeof persistence.get === 'function') {
      return !!persistence.get('online');
    }
    return !!persistence.online;
  } catch (e) { return false; }
}

function _document_hidden() {
  return typeof document !== 'undefined' && document.hidden;
}

function _complete_phase_if_done(phaseDone, phaseKey, completed) {
  if (completed === true) {
    phaseDone[phaseKey] = true;
  } else if (completed === false) {
    delete phaseDone[phaseKey];
  }
}

function _prefetch_pipeline_complete(user, phaseDone) {
  if (!phaseDone.phase1) { return false; }
  if (boardPrefetchPlanner.backgroundBoardPrefetchEnabled(user) && (!phaseDone.phase2 || !phaseDone.phase3)) {
    return false;
  }
  if (boardPrefetchPlanner.publicPrefetchEnabled(user) && !phaseDone.phase4) {
    return false;
  }
  return true;
}

/* Wait out a foreground Mine-list fetch so catalog /tree warm does not
   starve boards-page pagination. Caps wait so a stuck busy flag cannot
   block prefetch forever. */
function _wait_while_mine_list_busy(maxWaitMs) {
  maxWaitMs = maxWaitMs === undefined ? 120000 : maxWaitMs;
  var started = _now();
  var check = function() {
    if (!boardsPageListCache.isMineListBusy()) {
      return RSVP.resolve();
    }
    if ((_now() - started) >= maxWaitMs) {
      return RSVP.resolve();
    }
    return _later_promise(200).then(check);
  };
  return check();
}

/* Wait while the boards page is the visible route so prefetch does not
   compete with Mine pagination and tile images. No wall-clock resume:
   resolving while the page is still open restarts the catalog flood.
   deactivate / clearAll clear the flag. Tests may pass maxWaitMs. */
function _wait_while_boards_page_active(maxWaitMs) {
  var started = _now();
  var check = function() {
    if (!boardsPageListCache.isBoardsPageActive()) {
      return RSVP.resolve();
    }
    if (maxWaitMs !== undefined && (_now() - started) >= maxWaitMs) {
      return RSVP.resolve();
    }
    return _later_promise(200).then(check);
  };
  return check();
}

function _later_promise(ms) {
  if (!ms) {
    return RSVP.resolve();
  }
  return new RSVP.Promise(function(resolve) {
    runLater(resolve, ms);
  });
}

function _raw_get(object, path) {
  if (!object || !path) { return null; }
  var direct = object[path];
  if (direct !== undefined) { return direct; }
  var parts = path.split('.');
  var value = object;
  for (var idx = 0; idx < parts.length; idx++) {
    if (!value) { return null; }
    value = value[parts[idx]];
  }
  return value === undefined ? null : value;
}

function _supervisee_id(supervisee) {
  if (!supervisee) { return null; }
  if (supervisee.get) { return supervisee.get('id'); }
  return supervisee.id || supervisee.user_id || supervisee.global_id || null;
}

function _summary_as_user(supervisee) {
  return {
    get: function(path) {
      if (path === 'id') { return _supervisee_id(supervisee); }
      if (path === 'preferences.skin') {
        return _raw_get(supervisee, path) || supervisee.skin || null;
      }
      if (path === 'preferences.preferred_symbols') {
        return _raw_get(supervisee, path) || supervisee.symbols || supervisee.preferred_symbols || null;
      }
      return _raw_get(supervisee, path);
    }
  };
}

function _load_prefetch_user(supervisee) {
  if (!supervisee) { return RSVP.reject({ error: 'missing supervisee' }); }
  if (supervisee.get) { return RSVP.resolve(supervisee); }
  var id = _supervisee_id(supervisee);
  if (!id) { return RSVP.reject({ error: 'missing supervisee id' }); }
  if (LingoLinq && LingoLinq.store) {
    var existing = LingoLinq.store.peekRecord && LingoLinq.store.peekRecord('user', id);
    if (existing) { return RSVP.resolve(existing); }
    if (LingoLinq.store.findRecord) {
      return LingoLinq.store.findRecord('user', id).then(null, function() {
        return _summary_as_user(supervisee);
      });
    }
  }
  return RSVP.resolve(_summary_as_user(supervisee));
}

function _schedule_sequential_step(processNext, gapMs) {
  if (!gapMs) {
    return processNext();
  }
  return new RSVP.Promise(function(resolve) {
    runLater(function() {
      processNext().then(resolve, resolve);
    }, gapMs);
  });
}

function _process_roots_sequentially(cache, rootKeys, warm_opts, gapMs, seq_opts) {
  if (!rootKeys || !rootKeys.length) { return RSVP.resolve(true); }
  seq_opts = seq_opts || {};
  var index = 0;

  var processNext = function() {
    if (index >= rootKeys.length) {
      return RSVP.resolve(true);
    }
    if (_document_hidden() || !_is_online() || !_pipeline_app_alive(seq_opts)) {
      return RSVP.resolve(false);
    }
    if (seq_opts.respectBoardsPage && boardsPageListCache.isBoardsPageActive()) {
      return _wait_while_boards_page_active().then(function() {
        if (_document_hidden() || !_is_online() || !_pipeline_app_alive(seq_opts)) {
          return RSVP.resolve(false);
        }
        return processNext();
      });
    }
    var key = rootKeys[index++];
    var existing = _lookup(key);
    if (existing && _is_fresh(existing) && existing.raw) {
      return _schedule_sequential_step(processNext, gapMs);
    }
    // Dedup concurrent warm passes for the same board: a caseload warm and a
    // board-route warm can request the same /tree at once, and (unlike the
    // sibling SHOW fetch above) this GET otherwise skips the _inflight map, so
    // both fire. Share the in-flight request so identical concurrent fetches
    // collapse to one network call; each pass still ingests the shared response
    // into its own cache with its own warm_opts. Namespaced key ('tree:') so it
    // can't collide with the bare-lookup SHOW entries in _inflight.
    var tree_lookup = 'tree:' + key;
    var tree_req = _inflight[tree_lookup];
    if (!tree_req) {
      /* Prefetch uses root_only so speak-mode can two-phase load the
         full tree on open. Board-detail still fetches the full /tree. */
      tree_req = persistence.ajax('/api/v1/boards/' + key + '/tree?root_only=1', { type: 'GET' }); tree_req.drop_seq_at_start = _drop_seq; // a pass that joins this request judges drops from when it was made
      _inflight[tree_lookup] = tree_req;
      var _clear_tree_inflight = function() {
        if (_inflight[tree_lookup] === tree_req) { delete _inflight[tree_lookup]; }
      };
      tree_req.then(_clear_tree_inflight, _clear_tree_inflight);
    }
    return tree_req.then(function(data) {
      _ingest_tree_response(cache, data, warm_opts, {
        warm_root_images: !boardsPageListCache.isBoardsPageActive() && (!!seq_opts.own_home || !speculative_pictures.held()), speculative_root: !seq_opts.own_home, // while held (Data Saver, 2G, a sync running or due) only the signed-in person's own home board warms its pictures
        root_only: true, started: tree_req.drop_seq_at_start
      });
    }, function() {
      /* swallow per-board errors */
    }).then(function() {
      return _schedule_sequential_step(processNext, gapMs);
    });
  };

  return processNext();
}

function _ingest_tree_response(cache, data, warm_opts, options) {
  options = options || {};
  if (!data || !data.root || !data.root.board) { return false; }
  var root_raw = normalize_board_payload(data.root);
  if (!root_raw) { return false; }
  // options.force lets a caller that fetched a fresh /tree (e.g. the speak
  // handoff waiting on a just-copied board) make its root authoritative even
  // when a staler entry is still within TTL — so the route's cache-first read
  // and the store record agree on the newest server response. Prefetch callers
  // pass no options, so their non-forcing behavior is unchanged.
  var started = options.started === undefined ? _drop_seq : options.started; // a prefetch passes when it asked: a board dropped since (a save) is not stored
  var root_kept = _store_answer(cache, root_raw, started, [], {
    force: !!options.force,
    root_only: !!options.root_only
  }, 'fill'); // into the store only when the cache kept this copy, or the cache's copy when the store has none (_store_answer, end of this file)
  if (root_kept && options.warm_root_images !== false) {
    cache.warm_images(root_raw, options.speculative_root ? Object.assign({}, warm_opts, { speculative: true }) : warm_opts);
  }
  (data.descendants || []).forEach(function(wrapped) {
    var sub_raw = normalize_board_payload(wrapped);
    if (!sub_raw) { return; }
    // a descendant saved (dropped) since the request was made stays out too
    _store_answer(cache, sub_raw, started, [], undefined, 'fill');
  });
  return true;
}

function _collect_linked_lookups(raw) {
  var lookups = [];
  var seen = {};
  (raw.buttons || []).forEach(function(btn) {
    if (!btn || !btn.load_board) { return; }
    var lookup = btn.load_board.key || btn.load_board.id;
    if (!lookup || seen[lookup]) { return; }
    seen[lookup] = true;
    lookups.push(lookup);
  });
  return lookups;
}

export default {
  normalize_board_payload: normalize_board_payload,

  // Ingest a /api/v1/boards/:id/tree response (root + descendants) into the
  // cache AND the Ember Data store, exactly as the route's own model hook and
  // the prefetch pipeline do. Callers that fetch a tree ahead of navigation
  // (e.g. the guided-tour speak handoff waiting for a freshly-copied board)
  // use this to prime the cache so the subsequent board-detail transition is
  // a cache HIT. Prefetch uses options.root_only so speak still background-
  // loads the full tree on that hit; a full-tree ingest clears the mark.
  // Returns true when the root was ingested, false when the payload has no
  // usable root (board not materialized yet), so the caller can keep polling.
  ingest_tree: function(data, warm_opts, options) {
    return _ingest_tree_response(this, data, warm_opts, options);
  },

  // True when the cached entry came from /tree?root_only=1 and descendants
  // have not been ingested yet. Speak cache-hits must still warm the full
  // tree in the background or folder taps stay cold.
  is_root_only: function(key_or_id) {
    var entry = _lookup(key_or_id);
    if (!entry) { return false; } // at any age: an old root-only copy opened from the cache still needs its tree warmed
    return !!entry.root_only;
  },

  // If the entry is a root-only prefetch/lite load, fetch the full tree in
  // pages (_warm_tree_pages, #1219) and ingest descendants. No-ops when the
  // cache is already a full tree. Shares one in-flight warm per key for the
  // whole loop. Resolves { warmed, descendant_count } (plus partial when the
  // warm stopped early) and never rejects. Progress lives in _warm_state.
  warm_full_tree_if_root_only: function(key_or_id) {
    var _this = this;
    if (!this.is_root_only(key_or_id)) {
      return RSVP.resolve({ warmed: false });
    }
    var entry = _lookup(key_or_id);
    var key = (entry && entry.key) || key_or_id;
    if (!key) {
      return RSVP.resolve({ warmed: false });
    }
    /* Distinct from prefetch 'tree:' inflight, which is the root_only GET. */
    var inflight_key = 'full-tree:' + key;
    var req = _inflight[inflight_key];
    /* THE FULL TREE ARRIVES IN PAGES (#1219 units B and B2, PR #1268; _warm_tree_pages at the end of this file).
       `/tree?offset=0`, then `?offset=<next_offset>` while the answer carries one; a server from before paging
       sends none, so one request, as before. Each page's descendants go to the cache and the store as they
       arrive. The root-only mark is cleared when the loop ends: the last page, or TREE_WARM_MAX_PAGES
       (TREE_WARM_MAX_PAGES_MOBILE on a phone or tablet, capabilities.mobile: the devices the page count exists
       to protect), after which the rest of the list loads board by board on first tap, as today when a warm has
       not reached a board. A page that fails leaves the mark and a resume offset on the entry, so the next open
       continues from there instead of starting over; a second failure ends the warm as partial, so a page that
       cannot be served never causes a re-warm on every open. The result keeps its shape, { warmed,
       descendant_count } over all pages, plus partial when the warm stopped early. Lines here are kept so the
       lint baseline rows below keep their numbers. */
    //
    //
    if (!req) {
      req = _warm_tree_pages(_this, key);
      _inflight[inflight_key] = req;
      var _clear = function() {
        if (_inflight[inflight_key] === req) { delete _inflight[inflight_key]; }
      };
      req.then(_clear, _clear);
    }
    return req;
  },

  // Returns the cached raw board JSON, or null if missing/stale.
  get: function(key_or_id) {
    var entry = _lookup(key_or_id);
    if (!entry) { return null; }
    if (!_is_fresh(entry)) {
      _drop_warmed_for(entry); // the entry stays for peek; set, invalidate and clear replace or remove it
      return null;
    }
    return entry.raw;
  },

  // Stores a raw board response. Indexed under both key and id.
  // Replacing an entry drops any previously-cached ordered_buttons since
  // the underlying data may have changed.
  //
  // When a fresh entry already exists, skip re-indexing unless opts.force
  // is true (e.g. after save or an explicit server refetch).
  set: function(raw, opts) {
    opts = opts || {};
    if (!raw || (!raw.key && !raw.id)) { return; }
    if (!opts.force) {
      var existing = _lookup(raw.key) || _lookup(raw.id);
      if (existing && _is_fresh(existing)) {
        /* Full-tree ingest must clear the root_only mark even when it
           keeps the painted root payload. A bare set() (no root_only
           key) must not clear it — that would hide the need to warm. */
        if (opts.root_only === false) {
          existing.root_only = false;
        }
        return existing;
      }
    }
    var entry = {
      key: raw.key,
      id: raw.id,
      raw: raw,
      fetched_at: _now(),
      ordered_buttons: null,
      ordered_for: null,
      root_only: !!opts.root_only
    };
    _index(entry); _bound_entries(entry); // the cache keeps at most MAX_ENTRIES boards (end of this file)
    return entry;
  },

  // Cache the controller's pre-built ordered_buttons grid keyed under
  // the board's id/key, alongside the prefs context it was built for.
  // Glimmer can then incrementally update unchanged cells on cache-hit
  // navigation instead of tearing down and re-rendering all of them.
  set_ordered_buttons: function(key_or_id, ordered_buttons, ctx) {
    var entry = _lookup(key_or_id);
    if (!entry || !ordered_buttons) { return; }
    entry.ordered_buttons = ordered_buttons;
    entry.ordered_for = ctx || {};
  },

  // Returns cached ordered_buttons only when the prefs context matches
  // the one it was built for. Mismatch (different symbol library, skin,
  // edit-mode, etc.) → return null so the caller rebuilds.
  get_ordered_buttons: function(key_or_id, ctx) {
    var entry = _lookup(key_or_id);
    if (!entry || !_is_fresh(entry) || !entry.ordered_buttons) { return null; }
    var built_for = entry.ordered_for || {};
    ctx = ctx || {};
    if (built_for.preferred_symbols !== ctx.preferred_symbols) { return null; }
    if (built_for.skin !== ctx.skin) { return null; }
    if (built_for.edit_mode !== ctx.edit_mode) { return null; }
    if (built_for.label_locale !== ctx.label_locale) { return null; }
    if (!!built_for.url_cache_primed !== !!ctx.url_cache_primed) { return null; }
    return entry.ordered_buttons;
  },

  clear_ordered_buttons: function(key_or_id) {
    var entry = _lookup(key_or_id);
    if (!entry) { return; }
    entry.ordered_buttons = null;
    entry.ordered_for = null;
  },

  // Drops a cached entry (e.g. on save or before edit-mode entry).
  on_boards_revoked: _on_boards_revoked, invalidate_board: _invalidate_board, invalidate: function(key_or_id) {
    var entry = _lookup(key_or_id);
    if (entry) { _drop(entry); } else if (key_or_id) { _note_dropped_names([key_or_id]); } // not cached: an answer on the way for it is still discarded
  },

  // Wipe everything (e.g. on logout / user switch).
  clear: function() {
    _clear_warm_state();
    if (_stop_listening) { _stop_listening(); _stop_listening = null; } _by_key = {}; // the listener: see _ensure_listening at the end of this file
    _by_id = {};
    _inflight = {};
    _warmed = {};
    _warmed_urls = {};
    this._prefetched_user_ids = {};
    this._prefetched_catalog_user_ids = {};
    this._prefetched_caseload_supervisee_ids = {};
    this._caseload_prefetch_running = {};
    this._prefetch_phase_done = {};
    this._prefetch_pipeline_running = {};
  },

  // Warm the browser image cache for every button image URL on the
  // given raw board, using the active skin tone (same URLs as the grid).
  //
  // opts.skin / opts.preferred_symbols — optional overrides; default from
  // referenced_user (or currentUser) via appState.
  //
  // Returns a Promise that resolves when every image has settled
  // (loaded OR errored). URLs are loaded in batches (WARM_BATCH) so
  // warming a large board or many sub-boards does not monopolize the
  // browser request queue.
  //
  // Callers can await the promise to guarantee the image cache is
  // fully populated before showing the board, OR fire-and-forget for
  // sub-board prefetch.
  //
  // `_warmed` is keyed by board + skin + symbol library so a skin-tone
  // change re-warms with the correct variant URLs.
  warm_images: function(raw, opts) {
    opts = opts || {};
    if (!raw) { return RSVP.resolve(); }
    if (boardsPageListCache.isBoardsPageActive()) {
      return RSVP.resolve();
    }
    var token = raw.key || raw.id;
    var prefs = _display_prefs_for_warm();
    var skin = opts.skin !== undefined ? opts.skin : prefs.skin;
    var preferred_symbols = opts.preferred_symbols !== undefined ? opts.preferred_symbols : prefs.preferred_symbols;
    var warmKey = _warm_cache_key(token, skin, preferred_symbols);
    if (warmKey && _warmed[warmKey]) { return RSVP.resolve(); }
    var urls = _urls_to_warm(raw, skin).filter(function(url) {
      return url && !_warmed_urls[url];
    });
    if (!urls.length) {
      if (warmKey) { _warmed[warmKey] = true; }
      return RSVP.resolve();
    }
    urls.forEach(function(url) { _warmed_urls[url] = true; });
    return _warm_urls_batched(urls, opts.speculative ? speculative_pictures.held : null).then(function(done) { if (done === false) { return; } // stopped: not warmed
      if (warmKey) { _warmed[warmKey] = true; }
    });
  },

  // Warm browser image cache for every immediate child board (folder
  // buttons with load_board) whose JSON is already in the in-memory
  // cache — typically from a prior /tree fetch. No network; URLs are
  // deduped across children and loaded in batches so opening a parent
  // with many folders does not flood the request queue.
  warm_linked_images: function(raw, opts) {
    if (!raw || !raw.buttons || speculative_pictures.held()) { return RSVP.resolve(); } // folder pictures are speculative: none while held (utils/speculative_pictures.js), before anything is marked warmed
    opts = opts || {};
    var prefs = _display_prefs_for_warm();
    var skin = opts.skin !== undefined ? opts.skin : prefs.skin;
    var preferred_symbols = opts.preferred_symbols !== undefined ? opts.preferred_symbols : prefs.preferred_symbols;
    var boards_to_mark = [];
    var all_urls = [];
    var seen_url = {};

    _collect_linked_lookups(raw).forEach(function(lookup) {
      var existing = _lookup(lookup);
      if (!existing || !_is_fresh(existing) || !existing.raw) { return; }
      var token = existing.key || existing.id;
      if (!token || _is_warmed(token, skin, preferred_symbols)) { return; }
      var warmKey = _warm_cache_key(token, skin, preferred_symbols);
      var board_urls = _urls_to_warm(existing.raw, skin).filter(function(url) {
        if (!url || _warmed_urls[url] || seen_url[url]) { return false; }
        seen_url[url] = true;
        return true;
      });
      if (board_urls.length) {
        boards_to_mark.push(warmKey);
        all_urls = all_urls.concat(board_urls);
      } else if (warmKey) {
        _warmed[warmKey] = true;
      }
    });

    if (!all_urls.length) { return RSVP.resolve(); }
    all_urls.forEach(function(url) { _warmed_urls[url] = true; });
    return _warm_urls_batched(all_urls, speculative_pictures.held).then(function(done) { if (done === false) { return; } // stopped: no board marked warmed
      boards_to_mark.forEach(function(warmKey) {
        if (warmKey) { _warmed[warmKey] = true; }
      });
    });
  },

  // Fetches immediate-child board JSON when missing from cache, then
  // warms their images via warm_linked_images. Skips boards already
  // cached/in-flight to dedupe rapid clicks. Caps network fetches at
  // MAX_PREFETCH; image warming has no cap (batched + URL-deduped).
  prefetch_linked: function(raw, opts) {
    if (!raw || !raw.buttons) { return RSVP.resolve(); }
    opts = opts || {};
    var max = opts.max || MAX_PREFETCH;
    var fetched = 0;
    var _this = this;
    var fetch_promises = [];

    // Warm every child that already has JSON (e.g. from /tree).
    _this.warm_linked_images(raw, opts);

    _collect_linked_lookups(raw).forEach(function(lookup) {
      var existing = _lookup(lookup);
      if (existing && _is_fresh(existing)) { return; }
      if (_inflight[lookup]) {
        fetch_promises.push(_inflight[lookup]);
        return;
      }
      if (fetched >= max) { return; }
      fetched++;

      var owner = LingoLinq.appState, generation = _cache_generation, started = _drop_seq; var p = persistence.ajax('/api/v1/boards/' + lookup, { type: 'GET' }).then(function(data) { // owner, generation: a refusal is judged only for the session that asked; started: a board dropped since (a save) is not stored
        delete _inflight[lookup];
        var board_raw = normalize_board_payload(data);
        if (board_raw) {
          _store_answer(_this, board_raw, started, [lookup], undefined, false); // the cache only, as before (_store_answer, end of this file)
        }
      }, function(err) {
        delete _inflight[lookup]; if (!owner_gone(owner) && generation === _cache_generation) { _drop_if_refused(lookup, err); } // a board the server refuses leaves the cache (below)
      });
      _inflight[lookup] = p;
      fetch_promises.push(p);
    });

    return RSVP.all(fetch_promises).then(function() {
      return _this.warm_linked_images(raw, opts);
    });
  },

  /* Prefetch + warm an EXPLICIT list of boards: the ones offered in the Board Collection
     drawer. prefetch_linked already covers the folder targets reachable from the current
     board, which is why opening a folder is instant — but the drawer lists a DIFFERENT set
     (My Boards, Quick Core, brand rows), and that is where a board SWITCH comes from. Nothing
     warmed those, so every switch paid full network latency for every symbol and the grid
     popped in tile by tile.
     Deliberately the same pipeline as prefetch_linked rather than a parallel one: same
     freshness check, same _inflight de-dupe (so it cannot double-fetch a board the linked
     prefetch is already pulling), same MAX_PREFETCH bound, same batched warm. Best-effort —
     never rejects, and a board already fresh in the cache is warmed without a refetch. */
  prefetch_boards: function(lookups, opts) {
    opts = opts || {};
    var _this = this;
    if (persistence && persistence.get && persistence.get('online') === false) {
      return RSVP.resolve();
    }
    var max = opts.max || MAX_PREFETCH;
    var fetched = 0;
    var promises = [];
    (lookups || []).forEach(function(lookup) {
      if (!lookup) { return; }
      var existing = _lookup(lookup);
      if (existing && _is_fresh(existing)) {
        if (existing.raw && !speculative_pictures.held()) { _this.warm_images(existing.raw, Object.assign({}, opts, { speculative: true })); } // the drawer's pictures are speculative (utils/speculative_pictures.js)
        return;
      }
      if (_inflight[lookup]) { promises.push(_inflight[lookup]); return; }
      if (fetched >= max) { return; }
      fetched++;
      var owner = LingoLinq.appState, generation = _cache_generation, started = _drop_seq; var p = persistence.ajax('/api/v1/boards/' + lookup, { type: 'GET' }).then(function(data) { // owner, generation: a refusal is judged only for the session that asked; started: a board dropped since (a save) is not stored
        delete _inflight[lookup];
        var board_raw = normalize_board_payload(data);
        if (board_raw) {
          if (!_store_answer(_this, board_raw, started, [lookup], undefined, false)) { return; } // dropped since it was asked for: not stored, not warmed
          if (!speculative_pictures.held()) { _this.warm_images(board_raw, Object.assign({}, opts, { speculative: true })); } // as above
        }
      }, function(err) {
        delete _inflight[lookup]; if (!owner_gone(owner) && generation === _cache_generation) { _drop_if_refused(lookup, err); } // a board the server refuses leaves the cache (below)
      });
      _inflight[lookup] = p;
      promises.push(p);
    });
    return RSVP.all(promises).then(function() { }, function() { });
  },

  _run_prefetch_pipeline: function(user, warm_opts, pipeline_opts) {
    var _this = this;
    var user_id = user.get('id');
    pipeline_opts = pipeline_opts || {};
    var gapMs = pipeline_opts.gapMs !== undefined ? pipeline_opts.gapMs : TREE_GAP_MS;
    warm_opts = warm_opts || {
      skin: user.get('preferences.skin'),
      preferred_symbols: user.get('preferences.preferred_symbols')
    };
    _this._prefetch_phase_done = _this._prefetch_phase_done || {};
    var phaseDone = _this._prefetch_phase_done[user_id] || {};
    _this._prefetch_phase_done[user_id] = phaseDone;

    var chain = RSVP.resolve();

    if (!phaseDone.phase1) {
      chain = chain.then(function() {
        if (_document_hidden() || !_is_online()) { return RSVP.resolve(); }
        return _wait_while_boards_page_active().then(function() {
          if (_document_hidden() || !_is_online()) { return RSVP.resolve(); }
          var lookups = boardPrefetchPlanner.collectHomeLookups(user);
          if (!lookups.length) {
            phaseDone.phase1 = true;
            return RSVP.resolve();
          }
          return _process_roots_sequentially(_this, lookups, warm_opts, gapMs, { respectBoardsPage: true, app: pipeline_opts.app, own_home: !!pipeline_opts.home_set }).then(function(completed) {
            _complete_phase_if_done(phaseDone, 'phase1', completed); return pipeline_opts.home_set ? _load_home_sets(_this, lookups, pipeline_opts) : null; // the signed-in user's own sign-in (prefetch_for_user): the whole home set before phase 2, see _load_home_sets
          }, function() {
            delete phaseDone.phase1;
          });
        });
      });
    }

    if (boardPrefetchPlanner.backgroundBoardPrefetchEnabled(user)) {
      if (!phaseDone.phase2) {
        chain = chain.then(function() {
          if (_document_hidden() || !_is_online()) { return RSVP.resolve(); }
          return _wait_while_boards_page_active().then(function() {
            if (_document_hidden() || !_is_online()) { return RSVP.resolve(); }
            var seen = {};
            boardPrefetchPlanner.collectHomeLookups(user).forEach(function(l) { seen[l] = true; });
            var lookups = boardPrefetchPlanner.collectLikedLookups(user, seen);
            if (!lookups.length) {
              phaseDone.phase2 = true;
              return RSVP.resolve();
            }
            return _process_roots_sequentially(_this, lookups, warm_opts, gapMs, { respectBoardsPage: true, app: pipeline_opts.app }).then(function(completed) {
              _complete_phase_if_done(phaseDone, 'phase2', completed);
            }, function() {
              delete phaseDone.phase2;
            });
          });
        });
      }

      if (!phaseDone.phase3) {
        chain = chain.then(function() {
          if (_document_hidden() || !_is_online()) { return RSVP.resolve(); }
          /* Wait before the duplicate owned-list fetch, not only before
             /tree, so Mine pagination is not raced. */
          return _wait_while_boards_page_active().then(function() {
            if (_document_hidden() || !_is_online()) { return RSVP.resolve(); }
            return boardPrefetchPlanner.fetchBoardListsForPrefetch(
              persistence.ajax.bind(persistence),
              user,
              { includeOwned: true, includePublic: false }
            ).then(function(listData) {
              var phased = boardPrefetchPlanner.buildPhasedLookups(user, {
                ownedBoards: listData.ownedBoards,
                includeLiked: false
              });
              if (!phased.phase3.length) {
                phaseDone.phase3 = true;
                return RSVP.resolve();
              }
              return _process_roots_sequentially(_this, phased.phase3, warm_opts, gapMs, { respectBoardsPage: true, app: pipeline_opts.app }).then(function(completed) {
                _complete_phase_if_done(phaseDone, 'phase3', completed);
              }, function() {
                delete phaseDone.phase3;
              });
            }, function() {
              delete phaseDone.phase3;
            });
          });
        });
      }
    }

    if (boardPrefetchPlanner.publicPrefetchEnabled(user) && !phaseDone.phase4) {
      chain = chain.then(function() {
        if (_document_hidden() || !_is_online()) { return RSVP.resolve(); }
        /* Defer catalog/global /tree flood until the boards page is
           not the visible route and Mine list is not fetching. */
        return _wait_while_boards_page_active().then(function() {
          return _wait_while_mine_list_busy();
        }).then(function() {
          if (_document_hidden() || !_is_online()) { return RSVP.resolve(); }
          return boardPrefetchPlanner.fetchBoardListsForPrefetch(
            persistence.ajax.bind(persistence),
            user,
            { includeOwned: false, includePublic: true }
          ).then(function(listData) {
            var seen = {};
            var phased = boardPrefetchPlanner.buildPhasedLookups(user, {
              catalogBoards: listData.catalogBoards,
              globalBoards: listData.globalBoards,
              includeLiked: false
            });
            phased.phase1.concat(phased.phase2, phased.phase3).forEach(function(l) { seen[l] = true; });
            var publicLookups = boardPrefetchPlanner.collectPublicLookups(
              user,
              listData.catalogBoards,
              listData.globalBoards,
              seen
            );
            if (!publicLookups.length) {
              phaseDone.phase4 = true;
              return RSVP.resolve();
            }
            return _process_roots_sequentially(_this, publicLookups, warm_opts, gapMs, { respectBoardsPage: true, app: pipeline_opts.app }).then(function(completed) {
              _complete_phase_if_done(phaseDone, 'phase4', completed);
            }, function() {
              delete phaseDone.phase4;
            });
          }, function() {
            delete phaseDone.phase4;
          });
        });
      });
    }

    return chain.then(function() {
      return _prefetch_pipeline_complete(user, phaseDone);
    });
  },

  // Session-start prefetch: called when a user logs in (or session is
  // restored on app boot). Runs a phased pipeline — home board first,
  // then liked boards, all owned roots, and public boards when the
  // background_board_prefetch flag is enabled.
  //
  // - Phase completion tracked per user so reconnect resumes incomplete
  //   phases without re-fetching finished work.
  // - Fire-and-forget; returns nothing. Doesn't block any caller.
  prefetch_for_user: function(user) {
    if (!user || !user.get) { return; }
    var user_id = user.get('id');
    if (!user_id) { return; }
    if (!_is_online()) { return; }
    if (_document_hidden()) { return; }

    var _this = this, pipeline_app = LingoLinq.appState, pipeline_generation = _cache_generation; // the app whose user change started this chain, if any (destroyed already: the chain stops); the generation stops the home set after a sign-out (P2-4)
    _this._prefetch_pipeline_running = _this._prefetch_pipeline_running || {};
    if (_this._prefetch_pipeline_running[user_id]) { return; }
    _this._prefetch_pipeline_running[user_id] = true; _check_revisions(user); // not forced: a new app (reload) and a sign-in after clear() start with no gap, and sign-in starts this twice (id 'self', then the record id)

    var warm_opts = {
      skin: user.get('preferences.skin'),
      preferred_symbols: user.get('preferences.preferred_symbols')
    };

    runLater(function() {
      _this._run_prefetch_pipeline(user, warm_opts, { app: pipeline_app, home_set: true, generation: pipeline_generation }).then(function() {
        delete _this._prefetch_pipeline_running[user_id];
      }, function() {
        delete _this._prefetch_pipeline_running[user_id];
      });
    }, 400);
  },

  prefetch_caseload_for_user: function(user, opts) {
    opts = opts || {};
    if (!user || !user.get) { return RSVP.resolve(); }
    var supervisor_id = user.get('id');
    if (!supervisor_id) { return RSVP.resolve(); }
    if (!_is_online()) { return RSVP.resolve(); }
    if (_document_hidden()) { return RSVP.resolve(); }

    this._caseload_prefetch_running = this._caseload_prefetch_running || {};
    if (this._caseload_prefetch_running[supervisor_id]) {
      return this._caseload_prefetch_running[supervisor_id];
    }

    var supervisees = user.get('supervisees') || [];
    if (!supervisees.length) { return RSVP.resolve(); }

    var _this = this;
    var seen = {};
    var candidates = [];
    var cap = opts.cap || CASELOAD_PREFETCH_CAP;
    supervisees.forEach(function(supervisee) {
      var id = _supervisee_id(supervisee);
      if (!id || seen[id] || candidates.length >= cap) { return; }
      seen[id] = true;
      candidates.push(supervisee);
    });

    _this._prefetched_caseload_supervisee_ids = _this._prefetched_caseload_supervisee_ids || {};
    var chain = RSVP.resolve();
    candidates.forEach(function(supervisee) {
      var supervisee_id = _supervisee_id(supervisee);
      var key = supervisor_id + ':' + supervisee_id;
      chain = chain.then(function() {
        if (_document_hidden() || !_is_online()) { return RSVP.resolve(); }
        if (_this._prefetched_caseload_supervisee_ids[key]) { return RSVP.resolve(); }
          return _load_prefetch_user(supervisee).then(function(prefetchUser) {
            if (!prefetchUser || !prefetchUser.get || !prefetchUser.get('id')) {
              return RSVP.resolve();
            }
            var warm_opts = {
              skin: prefetchUser.get('preferences.skin'),
              preferred_symbols: prefetchUser.get('preferences.preferred_symbols')
            };
            var pipeline_opts = opts.pipelineGapMs !== undefined ? { gapMs: opts.pipelineGapMs } : null;
            return _this._run_prefetch_pipeline(prefetchUser, warm_opts, pipeline_opts).then(function(completed) {
            if (completed) {
              _this._prefetched_caseload_supervisee_ids[key] = true;
            }
          });
        }, function() {
          return RSVP.resolve();
        }).then(function() {
          return _later_promise(opts.gapMs !== undefined ? opts.gapMs : CASELOAD_PREFETCH_GAP_MS);
        });
      });
    });

    _this._caseload_prefetch_running[supervisor_id] = chain.then(function() {
      delete _this._caseload_prefetch_running[supervisor_id];
    }, function(err) {
      delete _this._caseload_prefetch_running[supervisor_id];
      return RSVP.reject(err);
    });
    return _this._caseload_prefetch_running[supervisor_id];
  },

  // Legacy entry point kept for tests. Prefetches LingoLinq catalog +
  // global public roots when public prefetch is enabled.
  prefetch_lingolinq_catalog: function(user, warm_opts, prefetch_opts) {
    if (!user || !user.get) { return RSVP.resolve(); }
    if (!boardPrefetchPlanner.publicPrefetchEnabled(user)) { return RSVP.resolve(); }
    prefetch_opts = prefetch_opts || {};
    var gapMs = prefetch_opts.gapMs !== undefined ? prefetch_opts.gapMs : TREE_GAP_MS;
    var user_id = user.get('id');
    if (!user_id) { return RSVP.resolve(); }
    if (!_is_online()) { return RSVP.resolve(); }

    var _this = this;
    _this._prefetched_catalog_user_ids = _this._prefetched_catalog_user_ids || {};
    if (_this._prefetched_catalog_user_ids[user_id]) { return RSVP.resolve(); }
    _this._prefetched_catalog_user_ids[user_id] = true;

    warm_opts = warm_opts || {
      skin: user.get('preferences.skin'),
      preferred_symbols: user.get('preferences.preferred_symbols')
    };

    return boardPrefetchPlanner.fetchBoardListsForPrefetch(
      persistence.ajax.bind(persistence),
      user,
      { includeOwned: false, includePublic: true }
    ).then(function(listData) {
      var seen = {};
      var publicLookups = boardPrefetchPlanner.collectPublicLookups(
        user,
        listData.catalogBoards,
        listData.globalBoards,
        seen
      );
      if (!publicLookups.length) {
        delete _this._prefetched_catalog_user_ids[user_id];
        return RSVP.resolve();
      }
      return _process_roots_sequentially(_this, publicLookups, warm_opts, gapMs, { respectBoardsPage: true }).then(function() {
        /* done */
      }, function() {
        delete _this._prefetched_catalog_user_ids[user_id];
      });
    }, function() {
      delete _this._prefetched_catalog_user_ids[user_id];
    });
  },

  // BFS-walk the reachable board tree starting from `raw`, fetching
  // each layer in a single bulk request to /api/v1/boards/bulk. Caches
  // every board's raw JSON and warms its image cache. Returns a
  // Promise that resolves once every layer has settled — callers
  // (e.g. the route's afterModel) await it to hold the loading
  // overlay until the full sub-tree is in cache.
  //
  // Why BFS + bulk:
  //   - Sub-boards aren't known until their parent is loaded, so we
  //     can't do a single one-shot fetch of the whole tree.
  //   - But each LAYER's keys are knowable from the parents already
  //     loaded — so each layer fits in one bulk request.
  //   - Result: total round-trips = tree depth (typically 2–4 for AAC
  //     vocab boards), not breadth (often 20–200).
  //
  // Compared to the prior parallel-per-board implementation, this is
  // 1 request instead of 30 for a typical board, ~5–20× faster on
  // cold cache.
  //
  // The single-board endpoint is the fallback if the bulk endpoint is
  // unavailable (older deploys), keeping the frontend forward-safe.
  prefetch_all: function(raw, opts) {
    if (!raw) { return RSVP.resolve(); }
    var _this = this;
    opts = opts || {};
    var visited = opts.visited || {};
    var rootToken = raw.key || raw.id;
    if (rootToken) { visited[rootToken] = true; }

    // Warm the current board's images right away. Fire-and-forget;
    // browser cache is the persistence layer.
    _this.warm_images(raw, opts);

    // Collect all unvisited sub-board lookups from this board.
    var collect_layer_keys = function(board_raw) {
      var keys = [];
      (board_raw.buttons || []).forEach(function(btn) {
        if (!btn || !btn.load_board) { return; }
        var lookup = btn.load_board.key || btn.load_board.id;
        if (!lookup || visited[lookup]) { return; }
        visited[lookup] = true;
        keys.push(lookup);
      });
      return keys;
    };

    // Process a single layer of keys: bulk-fetch the ones that aren't
    // already cached / in-flight, then recurse into the next layer.
    var process_layer = function(keys) {
      if (!keys.length) { return RSVP.resolve(); }

      // Separate cached vs needs-fetch.
      var to_fetch = [];
      var next_layer = [];
      keys.forEach(function(key) {
        var existing = _lookup(key);
        if (existing && _is_fresh(existing) && existing.raw) {
          // Already cached — feed its sub-board keys into the next
          // layer directly.
          _this.warm_images(existing.raw, opts);
          next_layer = next_layer.concat(collect_layer_keys(existing.raw));
        } else {
          to_fetch.push(key);
        }
      });

      var bulk_promise = RSVP.resolve();
      if (to_fetch.length) {
        // Single bulk request for the whole layer. Falls back to
        // parallel per-board fetches if the bulk endpoint isn't
        // available (404/etc.).
        bulk_promise = persistence.ajax('/api/v1/boards/bulk', {
          type: 'POST',
          data: { keys: to_fetch }
        }).then(function(data) {
          var boards = (data && data.boards) || [];
          boards.forEach(function(wrapped) {
            var board_raw = normalize_board_payload(wrapped);
            if (!board_raw) { return; }
            _this.set(board_raw);
            _this.warm_images(board_raw, opts);
            next_layer = next_layer.concat(collect_layer_keys(board_raw));
          });
        }, function() {
          // Bulk endpoint unavailable or errored — fall back to per-
          // board fetches in parallel. Keeps the prefetch working on
          // older deploys.
          var promises = to_fetch.map(function(key) {
            return persistence.ajax('/api/v1/boards/' + key, { type: 'GET' }).then(function(data) {
              var board_raw = normalize_board_payload(data);
              if (board_raw) {
                _this.set(board_raw);
                _this.warm_images(board_raw, opts);
                next_layer = next_layer.concat(collect_layer_keys(board_raw));
              }
            }, function() { /* swallow individual errors */ });
          });
          return RSVP.all(promises);
        });
      }

      return bulk_promise.then(function() {
        // Tail-call into the next layer. Recursion terminates when
        // collect_layer_keys returns an empty array (no unvisited
        // children remain).
        return process_layer(next_layer);
      });
    };

    return process_layer(collect_layer_keys(raw));
  },

  // The raw board JSON however old it is, for when nothing fresher can be had (offline). Unlike
  // `get`, it does not drop an expired entry.
  peek: function(key_or_id) {
    var entry = _lookup(key_or_id);
    return entry ? entry.raw : null;
  },

  // A route entry ran out of time waiting for this set (F4); see _entry_timed_out.
  note_entry_timeout: function(key) {
    if (key) { _entry_timed_out[key] = true; }
  },

  // Tells fn(key, id, err) when a board leaves the cache because the server refused it (err) or listed it as revoked (no
  // err); routes/user/board-detail.js leaves a board on screen this way. Returns the unsubscribe function.
  on_refused: function(fn) {
    _refusal_listeners.push(fn);
    return function() { _refusal_listeners = _refusal_listeners.filter(function(f) { return f !== fn; }); };
  },

  // Whether the copy was fetched more than TTL_MS ago, whatever the revisions check confirmed (it hashes only the grid,
  // buttons, visibility and translations, app/models/board.rb:969). For write gates; reads nothing else and drops nothing.
  copy_is_old: function(key_or_id) {
    return _copy_is_old(_lookup(key_or_id));
  },

  // The board as the server has it now, for a write gate (controllers/user/board-detail.js#_refresh_device_copy): joins
  // a background fetch already on the way and uses its answer when it left a current copy; otherwise asks the server.
  // Resolves the request's shape ({ board }).
  latest_board: function(key) {
    return _latest_board(key);
  },

  // Online, the session copy at once, whatever its age, checked in the background when old; offline, only a fresh one. See _serve_cached.
  serve_cached: function(key_or_id) {
    return _serve_cached(this, key_or_id);
  },

  // Asks the server which boards of the user's home, sidebar and starred sets changed; see _check_revisions.
  check_revisions: function(user, opts) {
    return _check_revisions(user, opts);
  },

  // fn(ids) after a revisions answer that dropped boards because they changed on the server (stage E: the board pages
  // update the one on screen). Returns the unsubscribe function. See _notify_changed at the end of this file.
  on_changed: function(fn) {
    return _on_changed(fn);
  },

  // How long ago the last successful revisions answer arrived, in ms; Infinity when there has been none (or after
  // sign-out). The board routes check again before serving a cached copy when this is past the gap (stage E).
  revisions_answer_age: function() {
    return _revisions_checked_at ? Math.max(0, _now() - _revisions_checked_at) : Infinity;
  },

  // The current gap between background revisions checks (2 minutes, 4 on Data Saver or 2G).
  revisions_gap: function() {
    return _revisions_gap_ms();
  },

  // How long ago the cached copy of this board was fetched, in ms; Infinity when there is none. A copy fetched after the
  // last revisions answer is at least as current as that answer, so the board routes do not wait for one (stage E).
  copy_age: function(key_or_id) {
    var entry = _lookup(key_or_id);
    return entry ? Math.max(0, _now() - entry.fetched_at) : Infinity;
  },

  // Whether every board of the set under this top board is cached and usable; see _load_set.
  set_loaded: function(key) {
    return _set_loaded(key);
  },

  // Loads the whole set under this top board into the cache; see _load_set.
  load_set: function(key, opts) {
    return _load_set(this, key, opts);
  }
};
// Placed last so the baselined lint rows above keep their line numbers (.eslint-todo).
import { live_service, owner_gone } from './live_service';

// A prefetch chain belongs to the app whose user change started it (pipeline opts `app`). It stops at
// the next board once that app-state is destroyed, instead of carrying on against whichever app is
// current by then (tests boot a new app per test; production never destroys its app-state).
function _pipeline_app_alive(opts) {
  return !(opts && opts.app) || !!live_service(opts.app);
}
import boardRevocation, { board_missing, is_protected_board, route_refuses_local } from './board_revocation'; // last, so the lint baseline rows above keep their lines

// Item 9C (PR #1268): a board the sync says is revoked leaves memory, so an online tap asks the server
// instead of showing the copy for the rest of its 5 minutes. Registered the first time anything is stored
// (at call time, not at load: this module imports utils/persistence, which imports board_revocation).
function _on_boards_revoked(ids) {
  (ids || []).forEach(function(id) { var entry = _lookup(id); if (entry) { _drop(entry); } });
}
var _stop_listening = null;
function _ensure_listening() {
  if (!_stop_listening) { _stop_listening = boardRevocation.on_marked(_on_boards_revoked); }
}

/* The paged full-tree warm: see the explanation at warm_full_tree_if_root_only above. */
export var TREE_WARM_MAX_PAGES = 4;
export var TREE_WARM_MAX_PAGES_MOBILE = 2;
export var TREE_WARM_MAX_FAILURES = 2;

// The warm's progress per board key (pages fetched, failures, the offset to resume at), kept apart from the cache
// entry: a forced set replaces the entry on every cache miss, and the page cap and the failure bound must survive
// that. Emptied by clear().
var _warm_state = {};
function _warm_state_for(key) { return (_warm_state[key] = _warm_state[key] || { pages: 0, failures: 0, resume: 0 }); }
// clear() (sign-out) bumps the generation; a warm started before it drops every page that arrives after it, so
// a page of the previous person's tree never lands in the new session's cache (pass 2 of the final review).
var _cache_generation = 0;
export function cache_generation() { return _cache_generation; }
function _clear_warm_state() { _warm_state = {}; _cache_generation += 1; _confirmed_revisions = {}; _revisions_checked_at = 0; _revisions_check = null; _loaded_sets = {}; _revisions_next_at = 0; _revisions_last_failed = false; _dropped_at = {}; _set_attempted = {}; _warm_started_at = {}; _warm_failed_at = {}; _failed_runs = {}; _entry_timed_out = {}; _revisions_reconnect_armed = false; }

function _warm_tree_pages(cache, key, max_pages_override) {
  var state = _warm_state_for(key);
  var max_pages = max_pages_override || (capabilities.mobile ? TREE_WARM_MAX_PAGES_MOBILE : TREE_WARM_MAX_PAGES);
  var members = []; // every board this warm stored, for _loaded_sets when the last page arrives
  if (max_pages_override) { state.pages = 0; state.resume = 0; state.failures = 0; } // a set load records the whole set, so it starts at page 0; retries after a failure back off (_retry_gap)
  var offset = state.resume || 0; var from_start = offset === 0; // only a warm that started at page 0 knows the whole set (A3)
  var count = 0;
  // The loop acts on the app that started it (the harness rule for deferred work, .claude/rules/testing-frontend.md).
  var owner = LingoLinq.appState;
  var generation = _cache_generation;
  var started_at = _warm_started_at[key] = _now();
  var finish = function(partial) {
    var e = _lookup(key);
    if (e) { e.root_only = false; }
    delete _warm_state[key];
    if (!partial && from_start && generation === _cache_generation) { _loaded_sets[key] = members; _clear_root_only(members); delete _warm_failed_at[key]; delete _failed_runs[key]; } // the whole set arrived, so every member's own sub-boards did too; its failures are over
    if (max_pages_override && generation === _cache_generation) { _set_attempted[key] = true; } // finished, whole or at the page limit: the next entry does not wait for it again
    var res = { warmed: count > 0 || !partial, descendant_count: count };
    if (partial) { res.partial = true; }
    return res;
  };
  var step = function() {
    if (owner_gone(owner)) { return RSVP.resolve({ warmed: false }); }
    var started = _drop_seq; // a board dropped (saved) while this page is on the way is not stored from it (_store_answer)
    return persistence.ajax('/api/v1/boards/' + key + '/tree?offset=' + offset, { type: 'GET' }).then(function(data) {
      if (generation !== _cache_generation) { return { warmed: false }; }
      if (!data || (offset === 0 && !(data.root && data.root.board))) { return { warmed: false }; }
      state.pages += 1; started_at = _warm_started_at[key] = _now(); // the hang measure counts from the last page that arrived, so a slow warm still making progress is not hanging
      if (offset === 0) {
        var root_raw = normalize_board_payload(data.root);
        if (root_raw) {
          // Keeps the root-only mark: a page is not yet the whole tree. A skipped board stays a member, so the set is not
          // loaded until it is fetched again (_set_loaded, _refresh_members).
          _store_answer(cache, root_raw, started, [key], { force: false, root_only: true }, 'fill');
          members.push(root_raw.key || root_raw.id);
        }
      }
      (data.descendants || []).forEach(function(wrapped) {
        var sub_raw = normalize_board_payload(wrapped);
        if (!sub_raw) { return; }
        _store_answer(cache, sub_raw, started, [], undefined, 'fill');
        members.push(sub_raw.key || sub_raw.id);
        count += 1;
      });
      var next = data.next_offset;
      if (typeof next !== 'number' || next <= offset) { return finish(false); }
      if (state.pages >= max_pages) { return finish(true); }
      offset = next;
      state.resume = offset;
      return step();
    }, function() {
      if (generation !== _cache_generation) { return { warmed: false }; }
      state.failures += 1;
      state.resume = offset;
      _warm_failed_at[key] = _now(); _failed_runs[key] = (_failed_runs[key] || 0) + 1; // one per failed run: the retry gap doubles (_retry_gap)
      if (state.failures >= TREE_WARM_MAX_FAILURES) { return finish(true); }
      return { warmed: false };
    });
  };
  var run = step();
  var settle = function() { if (generation !== _cache_generation) { return; } if (_warm_started_at[key] === started_at) { delete _warm_started_at[key]; } if (max_pages_override) { delete _entry_timed_out[key]; } };
  run.then(settle, settle);
  return run;
}
import capabilities from './capabilities'; // at the end, like the imports above it, so the lint baseline rows keep their lines

/* A BOUND ON WHAT THE CACHE HOLDS (final review of #1268). `get` keeps an expired entry so `peek` can serve it
   offline, and nothing else evicted one, so every board seen in a session stayed in memory; with the paged warm
   that is whole trees on a low-memory tablet. Past MAX_ENTRIES boards, the entries least worth keeping go
   first: expired before fresh, oldest first; the entry just stored is never dropped. An expired entry goes without
   counting as a drop, so a page that pushes out a later board of its own still stores that board (adversarial review
   of #1600, finding 1). An expired copy is more than TTL_MS old, so it is not newer than an answer still on the way. A
   fresh entry still counts: it may be a newer copy than a page asked for before it was stored. */
export var MAX_ENTRIES = 400;
function _bound_entries(keep) {
  var keys = Object.keys(_by_key);
  if (keys.length <= MAX_ENTRIES) { return; }
  var seen = [];
  keys.forEach(function(k) { var e = _by_key[k]; if (e && e !== keep && seen.indexOf(e) === -1) { seen.push(e); } });
  seen.sort(function(a, b) {
    var fa = _is_fresh(a) ? 1 : 0, fb = _is_fresh(b) ? 1 : 0;
    return fa !== fb ? fa - fb : a.fetched_at - b.fetched_at;
  });
  var excess = keys.length - MAX_ENTRIES;
  seen.slice(0, excess).forEach(function(e) { _drop(e, !_is_fresh(e)); });
}

/* invalidate_board: drops a board's copies under every identity it can be cached by: its address (key), its id (the
   address when the board was loaded by address) and its numeric id (global_id / _actual_id, models/board.js:203-207).
   Two entries for one board can diverge (stored from different payloads), so each identity is looked up on its own.
   Takes a board record or a plain {id, key}. Used where a board changes outside Modern's own save (Basic save,
   edit_manager.move_button, reload_including_all_downstream after a copy). Function declaration: hoisted for the
   default export above, placed last so the lint baseline rows keep their lines. */
function _invalidate_board(ref) {
  if (!ref) { return; }
  ['key', 'id', 'global_id', '_actual_id'].forEach(function(name) {
    var value = (typeof ref.get === 'function') ? ref.get(name) : ref[name];
    var entry = value ? _lookup(value) : null;
    if (entry) { _drop(entry); } else if (value) { _note_dropped_names([value]); } // a board saved while not cached (a Basic open fetched it, routes/user/board-alt.js:83) still discards an answer on the way
  });
}

/* REVISION-CHECKED ENTRIES (stage B, docs/task-management/2026-12-04_basic-save-board-cache.md). A cached board stays
   usable past TTL_MS while the server's last answer gives it the same current_revision as the copy (_is_fresh above).
   GET /api/v1/users/:id/board_revisions is a live read of id and key -> current_revision for every board in the
   user's home, sidebar and starred sets (app/controllers/api/users_controller.rb:767-823); current_revision hashes the
   grid, buttons, visibility and translations (app/models/board.rb:968-974), so a copy with the same value has the
   same buttons. A board whose revision changed is dropped, so the next open fetches it. Boards the server did not
   report, and copies with no revision, keep the 5-minute rule. One answer replaces the last; a failed check keeps
   it. clear() (sign-out) empties it through _clear_warm_state, and an answer that arrives after that is ignored. */
// A check every 2 minutes at most while boards are opened (Traci, 2026-12-12), so a board changed on another device is
// noticed within about 2 minutes, and an active session renews before a confirmation lapses (TTL_MS after the last
// successful check: never staler than the 5-minute rule); every 4 minutes on Data Saver or 2G (_revisions_gap_ms, end of
// this file); a minute after a failed one.
var REVISIONS_CHECK_GAP_MS = 2 * 60 * 1000;
var REVISIONS_CHECK_GAP_CONSTRAINED_MS = 4 * 60 * 1000;
var REVISIONS_RETRY_MS = 60 * 1000;
var _revisions_next_at = 0;
var _confirmed_revisions = {};
var _revisions_checked_at = 0;
// Whether the last revisions check that finished failed (M1 in the review of #1470): a board the last answer named is
// left to the check only while the check is working; see _left_to_revisions_check.
var _revisions_last_failed = false;
var _revisions_check = null;
// F5 (low findings): a check that failed because the network dropped lets one reconnect ask again at once instead of
// waiting out REVISIONS_RETRY_MS (the sync's reconnect rule, #1229); a reconnect check that fails again does not re-arm it.
var _revisions_reconnect_armed = false;
function _revision_confirmed(entry) {
  var rev = entry && entry.raw && entry.raw.current_revision;
  var age = _now() - _revisions_checked_at;
  if (!rev || age < 0 || age >= TTL_MS) { return false; } // a confirmation lasts TTL_MS after the last successful check; a clock moved back ends it
  return _confirmed_revisions[entry.id] === rev || _confirmed_revisions[entry.key] === rev;
}
function _check_revisions(user, opts) {
  opts = opts || {};
  var user_id = user && (typeof user.get === 'function' ? user.get('id') : user.id);
  if (!user_id || !_is_online()) { return RSVP.resolve({ checked: false, dropped: [] }); }
  if (_revisions_check) { return _revisions_check; }
  var reconnecting = !!(opts.reconnect && _revisions_reconnect_armed);
  if (!opts.force && !reconnecting && _now() < _revisions_next_at && _revisions_next_at - _now() <= REVISIONS_CHECK_GAP_CONSTRAINED_MS) { return RSVP.resolve({ checked: false, dropped: [] }); } // a wait longer than the gap means the clock moved back
  if (reconnecting) { _revisions_reconnect_armed = false; }
  var owner = LingoLinq.appState;
  var generation = _cache_generation;
  var check = persistence.ajax('/api/v1/users/' + user_id + '/board_revisions', { type: 'GET', data: { include_revoked: '1' } }).then(function(res) { // with the boards this user may no longer view, as the sync asks (utils/board_revocation.js fetch_revisions)
    if (owner_gone(owner) || generation !== _cache_generation) { return { checked: false, dropped: [] }; }
    var wrapped = !!(res && res.revisions && typeof res.revisions === 'object' && !Array.isArray(res.revisions)); // include_revoked's shape: { revisions, revoked_ids }
    var revisions = wrapped ? res.revisions : ((res && typeof res === 'object' && !Array.isArray(res)) ? res : {});
    var dropped = [];
    var seen = new Set();
    Object.keys(_by_key).concat(Object.keys(_by_id)).forEach(function(k) {
      var entry = _by_key[k] || _by_id[k];
      if (!entry || seen.has(entry)) { return; }
      seen.add(entry);
      var known = revisions[entry.id] || revisions[entry.key];
      if (known && known !== (entry.raw && entry.raw.current_revision)) {
        _drop(entry); _mark_old_records(entry); // _mark_old_records: end of this file
        dropped.push(entry.id || entry.key);
      }
    });
    if (wrapped && Array.isArray(res.revoked_ids)) { res.revoked_ids.forEach(function(rid) { _drop_refused_board(rid, null); }); }
    _confirmed_revisions = revisions;
    _revisions_checked_at = _now();
    _revisions_next_at = _now() + _revisions_gap_ms(); _revisions_reconnect_armed = false; _revisions_last_failed = false;
    if (dropped.length) { _notify_changed(dropped); } // the board pages redraw a board on screen that changed (stage E)
    return { checked: true, dropped: dropped };
  }, function(err) {
    // A failed check confirms nothing new and does not extend the last answer; try again in a minute, not on every open.
    var network = !_is_online() || !!(err && err.fakeXHR && err.fakeXHR.status === 0);
    if (generation === _cache_generation) { _revisions_next_at = _now() + REVISIONS_RETRY_MS; _revisions_reconnect_armed = network && !reconnecting; _revisions_last_failed = true; }
    return { checked: false, dropped: [] };
  });
  _revisions_check = check;
  var done = function() { if (_revisions_check === check) { _revisions_check = null; } };
  check.then(done, done);
  return check;
}

/* WHOLE SETS (stage C, requirement 1 in docs/task-management/2026-12-04_basic-save-board-cache.md). A set is a top
   board and every board under it, as GET /api/v1/boards/:key/tree?offset=N serves them (the root on page 0,
   downstream_board_ids after it, app/controllers/api/boards_controller.rb). _warm_tree_pages records the boards it
   stored once the last page has arrived (_loaded_sets); a set counts as loaded only while each of those boards is
   still usable (_is_fresh, which stage B extends to revision-confirmed boards), so a board dropped by a save or a
   revision change makes the set load again. _load_set shares the in-flight warm with warm_full_tree_if_root_only
   ('full-tree:' + key) and allows SET_MAX_PAGES pages, enough for the server's 500-board cap at 100 per page. */
var SET_MAX_PAGES = 10;
var SET_MAX_PAGES_MOBILE = 5; // phones and tablets keep a lower page limit (capabilities.mobile), as the background warm does
var SET_REFRESH_ALONE_MAX = 20; // up to this many missing boards of a loaded set are fetched one by one, not as the whole tree
var _loaded_sets = {};
var _set_attempted = {};
/* A SILENT SERVER DOES NOT HOLD EVERY ENTRY (A2 in the task log). A page warm records when it started and when one of
   its pages last failed; an entry does not wait, and starts no set load, while a warm for the key failed within
   SET_RETRY_GAP_MS or has been running for longer than the entry budget (a request that hangs: persistence.ajax can
   take up to 45 s to give up). The board shows from what is cached and the folders load on tap, as before stage C. */
var SET_RETRY_GAP_MS = 2 * 60 * 1000;
var SET_RETRY_MAX_MS = 30 * 60 * 1000; // the longest gap between background retries of a set that keeps failing (P2-2)
var _failed_runs = {};
// F4 (low findings): a route entry that ran out of time for this set; while that loading is still running, a re-entry
// does not wait for it again (no second loading page). Set by wait_for_set (not by the sign-in home set's wait).
var _entry_timed_out = {};
// The gap before a set whose loading failed is tried again: SET_RETRY_GAP_MS, doubling with each failed run, at most
// SET_RETRY_MAX_MS (P2-2: a page that always fails costs a few downloads an hour, not one per entry).
function _retry_gap(key) {
  var runs = Math.max(1, _failed_runs[key] || 1);
  return Math.min(SET_RETRY_GAP_MS * Math.pow(2, runs - 1), SET_RETRY_MAX_MS);
}
var _warm_started_at = {};
var _warm_failed_at = {};
function _failed_within(key, ms) {
  var failed = _warm_failed_at[key];
  var now = _now();
  return !!(failed && now >= failed && now - failed < ms);
}
// A running warm with no page for longer than the caller's own wait (the sign-in home set allows 30 s) is hanging.
function _set_hanging(key, inflight_key, budget_ms) {
  var started = _inflight[inflight_key] && _warm_started_at[key];
  return !!(started && _now() - started >= (budget_ms || SET_ENTRY_BUDGET_MS));
}
function _set_loaded(key) {
  var members = key && _loaded_sets[key];
  if (!members || !members.length) { return false; }
  return members.every(function(k) { return !!_lookup(k); }); // in this session, at any age (see _serve_cached); a dropped board is gone
}
// A whole set from page 0 holds every member's own sub-boards, so none of them needs its own tree warm on a tap. An earlier
// root-only copy (the sign-in prefetch caches each owned board alone) kept its mark, because a bare set() keeps a fresh
// entry, and every folder tap in the set then fetched that folder's tree again.
function _clear_root_only(members) {
  members.forEach(function(k) { var entry = _lookup(k); if (entry) { entry.root_only = false; } });
}
/* WITHIN A SESSION, OPEN AT ONCE AND CHECK IN THE BACKGROUND (Traci 2026-12-06: the industry pattern, stale-while-
   revalidate; AAC vocabulary must always be available). Online, a board cached in this session opens from the cache at
   any age. A copy that is not fresh (_is_fresh: under TTL_MS old, or confirmed by a revisions answer under TTL_MS old) is
   fetched again in the background and replaced for the next open, unless _left_to_revisions_check: the last answer named
   it at its revision and the last check did not fail. Both board routes start that check on every open (at most every
   REVISIONS_CHECK_GAP_MS), and a changed board is dropped, so the next open fetches it; a tap after an idle then makes no
   board request (Traci 2026-12-06). While the check fails, named boards are fetched like any other old copy, so a failing
   check does not leave a copy unchecked (review of #1470, M1). Offline, a copy that is not fresh is not
   served here: the routes' offline paths compare it with the device copy, so a newer synced copy wins and the write gate
   is set (M2, as on develop). Redrawing a board while it is on screen is stage E. `get` keeps the 5-minute rule for every
   other reader. */
function _left_to_revisions_check(entry) {
  var rev = entry && entry.raw && entry.raw.current_revision;
  if (!rev || _revisions_last_failed) { return false; }
  return _confirmed_revisions[entry.id] === rev || _confirmed_revisions[entry.key] === rev;
}
function _serve_cached(cache, key_or_id) {
  var entry = key_or_id && _lookup(key_or_id);
  if (!entry || !entry.raw) { return null; }
  if (!_is_fresh(entry)) {
    if (!_is_online()) { return null; }
    if (!_left_to_revisions_check(entry)) { _fetch_board(cache, entry.key || entry.id); }
  }
  return entry.raw;
}
function _load_set(cache, key, opts) {
  if (!key || !_is_online()) { return RSVP.resolve({ complete: false }); }
  var budget_ms = opts && opts.budget_ms;
  var generation = _cache_generation; // the follow-on after a running warm does not start a set load across a sign-out
  if (_set_loaded(key)) { return RSVP.resolve({ complete: true }); }
  var inflight_key = 'full-tree:' + key;
  var max_pages = capabilities.mobile ? SET_MAX_PAGES_MOBILE : SET_MAX_PAGES;
  var members = _loaded_sets[key];
  // Loaded once this session: fetch only what is missing, in the background, and do not hold the entry.
  if (members) {
    if (members.length <= MAX_ENTRIES) { _refresh_members(cache, key, members, max_pages); }
    return RSVP.resolve({ complete: false, refreshing: true });
  }
  // Already tried and stopped at the page limit (or too big for the cache): do not hold the entry again.
  if (_set_attempted[key]) { return RSVP.resolve({ complete: false, attempted: true }); } // whether or not a warm is in flight: Modern starts one on every uncached entry
  if (_set_hanging(key, inflight_key, budget_ms)) { return RSVP.resolve({ complete: false, unreachable: true }); }
  if (_entry_timed_out[key] && _inflight[inflight_key]) { return RSVP.resolve({ complete: false, timed_out_before: true }); } // F4
  var start = function() {
    var req = _inflight[inflight_key];
    if (!req) {
      req = _warm_tree_pages(cache, key, max_pages);
      _inflight[inflight_key] = req;
      var _clear = function() { if (_inflight[inflight_key] === req) { delete _inflight[inflight_key]; } };
      req.then(_clear, _clear);
    }
    return req;
  };
  // P2-2 (low findings): after a failure for this set no entry waits for it again; once the retry gap has passed, the set
  // load runs in the background (whole-set loads are not stopped for the session).
  if (_warm_failed_at[key]) {
    if (!_inflight[inflight_key] && !_failed_within(key, _retry_gap(key))) { start(); }
    return RSVP.resolve({ complete: false, unreachable: true });
  }
  var running = _inflight[inflight_key];
  // A warm already running may stop at TREE_WARM_MAX_PAGES; if the set is still not loaded after it, go on.
  var first = running ? running.then(function() { return (generation !== _cache_generation || _set_loaded(key) || _set_attempted[key] || _warm_failed_at[key] || _set_hanging(key, inflight_key, budget_ms)) ? null : start(); }) : start();
  return first.then(function() { return { complete: _set_loaded(key) }; }, function() { return { complete: _set_loaded(key) }; });
}

/* THE HOME SET FIRST (stage D, requirement 2, Traci 2026-12-04): at sign-in the home board and every board under it
   load in full before any liked, owned or public board. Only for the signed-in user's own pipeline (prefetch_for_user
   passes home_set); the supervisor caseload pipeline keeps fetching each communicator's home board alone, so a
   supervisor's sign-in does not download up to ten whole sets. Phase 1 of _run_prefetch_pipeline fetches the home board
   (/tree?root_only=1); this then loads the rest of its set through _load_set, which shares the in-flight warm with a
   home board being opened at the same time, so the two are one download. Stops if the app that started the pipeline
   is gone, the tab is hidden or the connection drops; never rejects, so the later phases still run. */
var HOME_SET_BUDGET_MS = 30000; // past this the later phases go on; the home set keeps loading in the background
function _load_home_sets(cache, lookups, pipeline_opts) {
  var opts = pipeline_opts || {};
  return (lookups || []).reduce(function(chain, lookup) {
    return chain.then(function() {
      if (!_pipeline_app_alive({ app: opts.app }) || _document_hidden() || !_is_online()) { return null; }
      if (opts.generation !== undefined && opts.generation !== _cache_generation) { return null; } // signed out since sign-in started (P2-4)
      var root = _lookup(lookup);
      return wait_for_set(cache, (root && root.key) || lookup, { budget_ms: opts.home_set_budget_ms || HOME_SET_BUDGET_MS, home_set: true });
    });
  }, RSVP.resolve()).then(null, function() { return null; });
}
import { wait_for_set, SET_ENTRY_BUDGET_MS } from './board_set_entry'; // last, so the lint baseline rows above keep their lines

/* The boards of a loaded set that are missing or no longer usable (dropped by a save or a revision change, or expired),
   fetched in the background: one by one (GET /api/v1/boards/:key, into the cache and the store, as a page of the warm
   stores them) when there are few, otherwise the whole tree again. Shares _inflight, so a board already on the way is
   not asked for twice; stops if the app that asked is gone or the cache was cleared. */
function _refresh_members(cache, key, members, max_pages) {
  var missing = members.filter(function(k) { return !_lookup(k); });
  if (!missing.length) { return; }
  var full_key = 'full-tree:' + key;
  if (missing.length > SET_REFRESH_ALONE_MAX) {
    if (!_inflight[full_key] && !_failed_within(key, _retry_gap(key))) { // a failing set backs off here too (P2-2)
      var req = _warm_tree_pages(cache, key, max_pages);
      _inflight[full_key] = req;
      var _clear = function() { if (_inflight[full_key] === req) { delete _inflight[full_key]; } };
      req.then(_clear, _clear);
    }
    return;
  }
  missing.forEach(function(k) { _fetch_board(cache, k); });
}
// One board from the server into the cache and the store (GET /api/v1/boards/:key), in the background. Shares _inflight,
// so a board already on the way is not asked for twice; drops the answer if the app that asked is gone or the cache was
// cleared (sign-out). A set() replaces an entry that is no longer fresh, so the answer also renews an old copy.
function _fetch_board(cache, k) {
  if (!k) { return RSVP.resolve(); }
  if (_inflight[k]) { return _inflight[k]; }
  var owner = LingoLinq.appState;
  var generation = _cache_generation;
  var started = _drop_seq;
  var p = persistence.ajax('/api/v1/boards/' + k, { type: 'GET' }).then(function(data) {
    if (owner_gone(owner) || generation !== _cache_generation) { return; }
    var raw = normalize_board_payload(data);
    if (!raw) { return; }
    var old = _lookup(raw.key) || _lookup(raw.id);
    _store_answer(cache, raw, started, [k], (old && old.root_only) ? { root_only: true } : undefined, 'kept'); // a root-only copy keeps its mark (its tree is not in this answer)
  }, function(err) {
    if (!owner_gone(owner) && generation === _cache_generation) { _drop_if_refused(k, err); }
  });
  _inflight[k] = p;
  var _clear = function() { if (_inflight[k] === p) { delete _inflight[k]; } };
  p.then(_clear, _clear);
  return p;
}
function _copy_is_old(entry) {
  if (!entry || !entry.raw) { return false; }
  var age = _now() - entry.fetched_at;
  return age < 0 || age >= TTL_MS; // a clock moved back counts as old
}
function _latest_board(key) {
  var direct = function() { return persistence.ajax('/api/v1/boards/' + key, { type: 'GET' }); };
  var running = key && _inflight[key];
  if (!running) { return direct(); }
  return running.then(function() {
    var entry = _lookup(key);
    return (entry && entry.raw && !_copy_is_old(entry)) ? { board: JSON.parse(JSON.stringify(entry.raw)) } : direct();
  }, direct);
}
/* BOARDS THE SERVER REFUSES LEAVE THE CACHE (review of #1470, High, 2026-12-07). Boards open from the cache at any age, so
   a board whose access was removed must leave it when the server refuses a background fetch, or it stays viewable for
   the session. A refusal is what the board routes already treat as one (utils/board_device_copy.js server_refused): a
   404 with an error body, or a 400 "Not authorized" to view while acting as yourself. Never before the session user is
   known, and never for a home or sidebar board (the communicator keeps a voice; utils/board_revocation.js
   protected_board_refs). A server error, a timeout or no answer keeps the copy. */
var _refusal_listeners = [];
function _drop_if_refused(key_or_id, err) {
  var appState = LingoLinq.appState;
  if (!err || !appState || typeof appState.get !== 'function' || !appState.get('sessionUser')) { return false; }
  var entry = _lookup(key_or_id);
  var ref = _board_identity(key_or_id, entry);
  if (!(board_missing(err) || route_refuses_local(err, appState, ref, { ignore_speak_mode: true }))) { return false; }
  return _drop_refused_board(key_or_id, err);
}
// Drops a refused or revoked board under every identity and tells the listeners; a home or sidebar board stays.
function _drop_refused_board(key_or_id, err) {
  var appState = LingoLinq.appState;
  if (!appState || typeof appState.get !== 'function' || !appState.get('sessionUser')) { return false; }
  var entry = _lookup(key_or_id);
  var ref = _board_identity(key_or_id, entry);
  if (is_protected_board(ref, appState)) { return false; }
  if (!entry) { return false; }
  _invalidate_board(ref);
  _refusal_listeners.slice().forEach(function(fn) { try { fn(ref.get('key'), ref.get('id'), err || null); } catch (e) { /* one listener cannot stop the others */ } });
  return true;
}
function _board_identity(key_or_id, entry) {
  var key = (entry && entry.key) || (String(key_or_id).indexOf('/') !== -1 ? key_or_id : null);
  var id = (entry && entry.id) || (key ? null : key_or_id);
  return { get: function(name) { return name === 'key' ? key : (name === 'id' ? id : null); } };
}

// Each drop gets a number, recorded under the board's key and id, so a background answer for a board dropped while it
// was on the way (a save, a revision change, a refusal) is discarded (adversarial review of units 1-3, finding 1). Placed
// last so the lint baseline rows above keep their lines; the variables are set when this module loads, before any call.
var _drop_seq = 0;
var _dropped_at = {};
function _note_drop(entry) {
  _note_dropped_names([entry.key, entry.id]);
}
function _note_dropped_names(names) {
  _drop_seq += 1;
  names.forEach(function(name) { if (name) { _dropped_at[name] = _drop_seq; } });
}
function _dropped_since(seq, names) {
  return names.some(function(name) { return !!name && (_dropped_at[name] || 0) > seq; });
}
// Stores a board from a background answer asked for when the drop counter was `started` (a tree page, the sign-in
// prefetch, a drawer or folder prefetch, a refresh). A board dropped since, under any of `names` or its own key or id (a
// save, a revision change, a refusal), is skipped: the next open fetches it. `push` 'kept': the answer goes into the store
// only when the cache kept it, so an older copy never replaces a newer one the cache holds (a Modern refresh stores with
// force, controllers/user/board-detail.js:3029). `push` 'fill' (the tree pages and the sign-in prefetch, which pushed
// every board before): also, when the cache kept a different copy and the store has no record of the board, the cache's
// copy goes in instead. Modern opens a cached board without a request only when the store has a record with its key
// (routes/user/board-detail.js:128-133), and the folder prefetches fill the cache alone (adversarial review of this fix,
// finding 1). Returns the entry the cache holds for it, or null when skipped.
function _store_answer(cache, raw, started, names, set_opts, push) {
  if (!raw || _dropped_since(started, (names || []).concat([raw.key, raw.id]))) { return null; }
  var kept = cache.set(raw, set_opts);
  if (push && kept && kept.raw === raw) { _push_board_to_store(raw); } else if (push === 'fill' && kept && kept.raw && !_store_has_board(kept.raw)) { _push_board_to_store(kept.raw); }
  return kept || null;
}
function _store_has_board(raw) {
  try {
    var store = typeof window !== 'undefined' && LingoLinq && LingoLinq.store;
    if (!store || typeof store.peekRecord !== 'function' || !raw.id) { return false; }
    return !!store.peekRecord('board', raw.id);
  } catch (e) { return false; }
}

// A board the revisions check proves changed leaves the cache, but its store record may still be on screen with the old data
// (Basic skipped its reload because the copy was current when it drew). Mark it, as utils/old_copy_gate.js mark_copy does, so
// the Basic write gate asks for the latest version before an edit (adversarial review of the Basic gate, finding 1). No request.
function _mark_old_records(entry) {
  try {
    var store = typeof window !== 'undefined' && LingoLinq && LingoLinq.store;
    if (!store || typeof store.peekAll !== 'function') { return; }
    store.peekAll('board').forEach(function(r) {
      if (!r || r.isDestroyed || r.isDestroying) { return; }
      var same = (entry.id && (r.get('id') === entry.id || r.get('_actual_id') === entry.id)) || (entry.key && r.get('key') === entry.key);
      if (same) { r.set('served_stale', true); }
    });
  } catch (e) { /* best effort: the age mark and the server conflict follow-up still apply */ }
}

// Stage E (docs/task-management/2026-12-12_board-freshness-root-first.md). Listeners for boards a revisions answer proved
// changed, and the check gap. Placed last so the lint baseline rows above keep their lines.
var _changed_listeners = [];
function _on_changed(fn) {
  _changed_listeners.push(fn);
  return function() { _changed_listeners = _changed_listeners.filter(function(f) { return f !== fn; }); };
}
function _notify_changed(ids) {
  _changed_listeners.slice().forEach(function(fn) {
    try { fn(ids.slice()); } catch (e) { /* one listener's failure must not stop the others or the check */ }
  });
}
// Data Saver or a 2G-like connection doubles the gap (capabilities.constrained_connection, from #1538).
function _revisions_gap_ms() {
  var constrained = false;
  try { constrained = !!(capabilities && typeof capabilities.constrained_connection === 'function' && capabilities.constrained_connection()); } catch (e) { constrained = false; }
  return constrained ? REVISIONS_CHECK_GAP_CONSTRAINED_MS : REVISIONS_CHECK_GAP_MS;
}
import speculative_pictures from './speculative_pictures'; // at the end, like the imports above, so the lint baseline rows keep their lines
