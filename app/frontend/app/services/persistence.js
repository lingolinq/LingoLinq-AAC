import { isTesting } from '@ember/debug';
import Service from '@ember/service';
import EmberObject from '@ember/object';
import { set as emberSet, get as emberGet } from '@ember/object';
import {
  later as runLater,
  cancel as runCancel,
  run
} from '@ember/runloop';
import RSVP from 'rsvp';
import $ from 'jquery';
import LingoLinq from '../app';
import { inject as service } from '@ember/service';
import lingoLinqExtras from '../utils/extras';
import speecher from '../utils/speecher';
import i18n from '../utils/i18n';
import contentGrabbers from '../utils/content_grabbers';
import Utils from '../utils/misc';
import modal from '../utils/modal';
import capabilities from '../utils/capabilities'; import encode_ios_file_link from '../utils/ios_file_link';
import rewriteBrokenSymbolUrl from '../utils/symbol-url';
import { observer } from '@ember/object';
import { computed } from '@ember/object';

var valid_stores = ['user', 'board', 'image', 'sound', 'settings', 'dataCache', 'buttonset'];
var loaded = (new Date()).getTime() / 1000;

function time_promise(inputPromise, msg, ms, busy) { // busy(): true while a wait with its own limits is under way (utils/sync_board_wait.js)
  ms = ms || 30000;
  var wrapped = new RSVP.Promise(function(resolve, reject) {
    var done = false;
    RSVP.resolve(inputPromise).then(function(res) {
      done = true;
      resolve(res);
    }, function(err) {
      done = true;
      reject(err);
    });
    setTimeout(function expire() { if(!done && busy && busy()) { setTimeout(expire, ms); return; }
      if(!done) {
        LingoLinq.track_error("sync promise took too long:" + msg); counters_note_failure(counters_token(window.persistence), 'timeout'); // item 0.1 (utils/sync_counters.js)
        reject({error: 'promise timed out:' + msg});
      }
    }, ms);
  });
  wrapped.promise_name = msg;
  return wrapped;
}

function sync_test_delay(ms) {
  return (typeof LingoLinq !== 'undefined' && LingoLinq.sync_testing) ? 0 : ms;
}

function extrasIsReady() {
  var e = window.lingoLinqExtras;
  if (!e) { return false; }
  if (typeof e.get === 'function') {
    return !!e.get('ready');
  }
  return !!e.ready;
}

// Clear the negative-lookup cache for a store on the root that ran the write
// AND on window.persistence when that is a distinct live object, since find()
// reads known_missing off whichever of those it is called on.
function clear_known_missing(root, store_name) {
  var roots = [];
  if(root) { roots.push(root); }
  var win = window.persistence;
  if(win && win !== root && typeof win.get === 'function' && !win.isDestroyed && !win.isDestroying) {
    roots.push(win);
  }
  roots.forEach(function(r) {
    r.known_missing = r.known_missing || {};
    r.known_missing[store_name] = {};
  });
}

function schedule_sync_board_step(callback, delay) {
  if (typeof LingoLinq !== 'undefined' && LingoLinq.sync_testing) {
    if (delay && delay > 0) {
      runLater(callback, 1);
    } else {
      run(callback);
    }
  } else {
    runLater(callback, delay);
  }
}

var persistence = Service.extend({
  stashes: service('stashes'),


  // Helper method to safely get stashes instance (handles case where injection returns class)
  _getStashesInstance: function() {
    var stashes = this.stashes;
    // If stashes is a class (not an instance), try to get the instance
    if(stashes && typeof stashes.create === 'function') {
      // Try owner lookup
      try {
        var owner = this.get('owner') || (this.constructor && this.constructor.owner);
        if(owner && typeof owner.lookup === 'function') {
          var stashesService = owner.lookup('service:stashes');
          if(stashesService && typeof stashesService.get === 'function') {
            return stashesService;
          }
        }
      } catch(e) {
        // Ignore errors
      }
      return null;
    }
    // If stashes is already an instance, return it
    if(stashes && typeof stashes.get === 'function') {
      return stashes;
    }
    return null;
  },


  init() {
    this._super(...arguments);
    window.persistence = this;
    var _vb = (window.LingoLinq || {}).verboseDebug;
    try {
      if (_vb) {
        var initStack = new Error().stack;
        console.log('[PERSISTENCE INIT] ========== init() START ==========');
        console.log('[PERSISTENCE INIT] stashes:', this.stashes, 'stashes type:', typeof this.stashes);
        console.log('[PERSISTENCE INIT] Call stack:', initStack.split('\n').slice(0, 10).join('\n'));
      }
      
      // Fix stashes injection if container returned class instead of instance (rare; 00-eager-stashes initializer prevents this)
      if(this.stashes && typeof this.stashes.create === 'function') {
        if (_vb) { console.warn('[PERSISTENCE INIT] WARNING: this.stashes is a class, not an instance. Looking up instance.'); }
        try {
          var owner = this.get('owner') || (this.constructor && this.constructor.owner);
          if(owner && typeof owner.lookup === 'function') {
            var stashesService = owner.lookup('service:stashes');
            if(stashesService && typeof stashesService.get === 'function') {
              this.stashes = stashesService;
            }
          }
        } catch(e) {
          if (_vb) { console.warn('[PERSISTENCE INIT] Error looking up stashes service:', e); }
        }
      }
      
      
      // Initialize online property immediately - this is critical for early requests
      try {
        this.online = navigator.onLine !== false;
        if (_vb) { console.log('[PERSISTENCE INIT] online set to:', this.online); }
      } catch(e) {
        if (_vb) { console.warn('[PERSISTENCE INIT] Could not set online:', e); }
      }
      
      // TEMPORARILY DISABLED: Don't set properties in init to avoid triggering computed properties
      // Defer setup to ensure service is fully initialized before any observers fire
      /*
      runLater(() => {
        if(this && typeof this.set === 'function') {
          // Initialize properties after service is fully ready
          this.set('sync_status', null);
          this.set('online', navigator.onLine || false);
          // Call setup after properties are set
          this.setup();
        }
      }, 0);
      */
      // TEMPORARILY DISABLED: Don't call setup() to prevent observer firing
      // The error is happening when setup() is called, even though it returns early
      // This suggests that just calling setup() triggers computed property evaluation
      // which then triggers observers
      /*
      runLater(() => {
        console.log('[PERSISTENCE DEBUG] runLater callback', {
          this: this,
          thisType: typeof this,
          hasSetup: typeof (this && this.setup)
        });
        if(this && typeof this.setup === 'function') {
          console.log('[PERSISTENCE DEBUG] calling setup()');
          try {
            this.setup();
            console.log('[PERSISTENCE DEBUG] setup() completed');
          } catch(e) {
            console.error('[PERSISTENCE DEBUG] ERROR in setup():', e, e.stack);
          }
        } else {
          console.warn('[PERSISTENCE DEBUG] setup() not available');
        }
      }, 0);
      */
      // Deferred hooks (post-login sync, online listeners) without calling full setup().
      var _this = this;
      runLater(function() {
        if(!_this || _this.isDestroyed || _this.isDestroying) { return; }
        if(typeof _this._setupOnlineListeners === 'function' && !_this._online_listeners_ready) {
          _this._online_listeners_ready = true;
          _this._setupOnlineListeners();
        }
        if(typeof _this.schedulePostLoginSyncIfNeeded === 'function') {
          _this.schedulePostLoginSyncIfNeeded();
        }
      }, 0);
      if (_vb) {
        console.log('[PERSISTENCE INIT] Skipping setup() call to prevent observer firing');
        console.log('[PERSISTENCE INIT] ========== init() END ==========');
      }
    } catch(e) {
      console.error('[PERSISTENCE DEBUG] CRITICAL ERROR in init():', e, e.stack);
      // Log critical error
    }
  },

  setup: function() {
    try {
      if (this.stashes && typeof this.stashes.create === 'function') {
        try {
          var owner = (this.constructor && this.constructor.owner) || this.owner || (this.get && this.get('owner'));
          if (owner && typeof owner.lookup === 'function') {
            var stashesService = owner.lookup('service:stashes');
            if (stashesService && typeof stashesService.get === 'function') {
              this.stashes = stashesService;
            }
          }
          if (!this.stashes || typeof this.stashes.get !== 'function') {
            this.stashes = null;
          }
        } catch (e) {
          console.warn('[PERSISTENCE SETUP] Error fixing stashes injection:', e);
          this.stashes = null;
        }
      }

      var _this = this;
      runLater(function() {
        if (!_this || typeof _this.find !== 'function') {
          return;
        }
        _this.find('settings', 'lastSync').then(function(res) {
          if (_this && _this.set) {
            _this.set('last_sync_at', res.last_sync);
            _this.set('sync_stamps', res.stamps);
          }
        }, function() { });
      }, 0);
      runLater(function() {
        var extras = window.lingoLinqExtras || lingoLinqExtras;
        if (!extras) {
          return;
        }
        if (extras.get && typeof extras.get === 'function' && extras.get('ready')) {
          restore_sync_log(_this); restore_board_verdicts(_this); _this.find('settings', 'lastSync').then(function(res) {
            if (_this && _this.set) {
              _this.set('last_sync_at', res.last_sync);
              _this.set('sync_stamps', res.stamps);
            }
          }, function() {
            if (_this && _this.set) {
              _this.set('last_sync_at', 1);
            }
          });
        } else if (extras.addObserver && typeof extras.addObserver === 'function') {
          extras.addObserver('ready', function() {
            var service = window.persistence || _this;
            if (!service || !service.find || !service.set) {
              return;
            }
            restore_sync_log(service); restore_board_verdicts(service); service.find('settings', 'lastSync').then(function(res) { // the sync log is read on its own (utils/sync_log_store.js), never chained onto lastSync
              service.set('last_sync_at', res.last_sync);
              service.set('sync_stamps', res.stamps);
            }, function() {
              service.set('last_sync_at', 1);
            });
          });
        }
      }, 0);
    } catch (error) {
      console.warn('[PERSISTENCE SETUP] Error in setup():', error);
      throw error;
    }
  },
  test: function(method, args) {
    method.apply(this, args).then(function(res) {
      console.log(res);
    }, function() {
      console.error(arguments);
    });
  },
  push_records: function(store, keys) {
    var _this = this;
    var hash = {};
    var res = {};
    // Any non-found records will remain marked as missing
    keys.forEach(function(key) { hash[key] = true; });
    // Look in the in-memory store for matching records, mark them
    // as not missing if found
    LingoLinq.store.peekAll(store).forEach(function(item) {
      if(item) {
        var record = item;
        if(record && hash[record.get('id')]) {
          if(store == 'board' && record.get('permissions') === undefined) {
            // locally-cached board found from a list request doesn't count
          } else {
            hash[record.get('id')] = false;
            res[record.get('id')] = record;
          }
        }
      }
    });
    var any_missing = false;
    keys.forEach(function(key) { if(hash[key] === true) { any_missing = true; } });
    if(any_missing) {
      return new RSVP.Promise(function(resolve, reject) {
        return lingoLinqExtras.storage.find_all(store, keys).then(function(list) {
          list.forEach(function(item) {
            if(item.data && item.data.id && hash[item.data.id]) {
              hash[item.data.id] = false;
              // Only push to the memory cache if it's not already in
              // there, otherwise it might get overwritten if there
              // is a pending persistence.
              if(LingoLinq.store) {
                var existing = LingoLinq.store.peekRecord(store, item.data.raw.id);
                _this.validate_board(existing, item.data.raw);
                var json_api = { data: {
                  id: item.data.raw.id,
                  type: store,
                  attributes: item.data.raw
                }};
                if(existing) {
                  res[item.data.id] = existing;
                } else {
                  res[item.data.id] = LingoLinq.store.push(json_api);
                }
              }
            }
          });
          for(var idx in hash) {
            if(hash[idx] === true) {
              _this.known_missing = _this.known_missing || {};
              _this.known_missing[store] = _this.known_missing[store] || {};
              _this.known_missing[store][idx] = true;
            }
          }
          resolve(res);
        }, function(err) {
          reject(err);
        });
      });
    } else {
      return RSVP.resolve(res);
    }
  },
  get_important_ids: function() {
    var root = this;
    if(root.important_ids) {
      return RSVP.resolve(root.important_ids);
    } else {
      return lingoLinqExtras.storage.find('settings', 'importantIds').then(function(res) {
        root.important_ids = res.raw.ids || [];
        return root.important_ids;
      });
    }
  },
  find: function(store, key, wrapped, already_waited) {
    var _this_find = this;
    if(!extrasIsReady()) {
      if(already_waited) {
        return RSVP.reject({error: "extras not ready"});
      } else {
        return new RSVP.Promise(function(resolve, reject) {
          if(lingoLinqExtras && lingoLinqExtras.advance && lingoLinqExtras.advance.watch) {
            lingoLinqExtras.advance.watch('all', function() {
              resolve(_this_find.find(store, key, wrapped, true));
            });
          } else {
            reject({error: "extras not available"});
          }
        });
      }
    }
    if(!key) { /*debugger;*/ }
    var res = new RSVP.Promise(function(resolve, reject) {
      setTimeout(function() {
        if(valid_stores.indexOf(store) == -1) {
          reject({error: "invalid type: " + store});
          return;
        }
        if(_this_find.known_missing && _this_find.known_missing[store] && _this_find.known_missing[store][key]) {
  //         console.error('found a known missing!');
          reject({error: 'record known missing: ' + store + ' ' + key});
          return;
        }
        var id = RSVP.resolve(key);
        if(store == 'user' && key == 'self') {
          id = lingoLinqExtras.storage.find('settings', 'selfUserId').then(function(res) {
            return res.raw.id;
          });
        }
        var lookup = id.then(function(id) {
          return lingoLinqExtras.storage.find(store, id).then(function(record) {
            return _this_find.get_important_ids().then(function(ids) {
              return RSVP.resolve({record: record, importantIds: ids});
            }, function(err) {
              // if we've never synced then this will be empty, and that's ok
              if(err && err.error && err.error.match(/no record found/)) {
                return RSVP.resolve({record: record, importantIds: []});
              } else {
                return RSVP.reject({error: "failed to find settings result when querying " + store + ":" + key});
              }
            });
          }, function(err) {
            return RSVP.reject(err);
          });
        });
        lookup.then(function(res) {
          var record = res.record;
          var importantIds = res.importantIds;
          var ago = (new Date()).getTime() - (7 * 24 * 60 * 60 * 1000); // >1 week old is out of date
          // TODO: garbage collection for db??? maybe as part of sync..
          if(record && record.raw) {
            record.raw.important = !!importantIds.find(function(i) { return i == (store + "_" + key); });
          }
          // if we have the opportunity to get it from an online source and it's out of date,
          // we should use the online source
          if(record && record.raw && !record.important && record.persisted < ago) {
            record.raw.outdated = true;
          }

          if(store == 'dataCache' && capabilities.system == 'iOS' && record.raw && record.raw.local_url && record.raw.local_filename && record.raw.local_filename.match(/\%/)) {
            // Only on iOS:
            // URLs are stored unecoded, so they need to be encoded
            // before being used, and consistently encoded at least
            // on iOS or they won't be properly double-escaped
            // if the original filename had escaped characters (not a Capacitor link: utils/ios_file_link.js)
            record.raw.local_url = encode_ios_file_link(record.raw.local_url);
          }

          if(record) {
            var result = {};
            if(wrapped) {
              result[store] = record.raw;
            } else {
              result = record.raw;
            }
            resolve(result);
          } else {
            _this_find.known_missing = _this_find.known_missing || {};
            _this_find.known_missing[store] = _this_find.known_missing[store] || {};
            _this_find.known_missing[store][key] = true;
            reject({error: "record not found: " + store + ' ' + key});
          }
        }, function(err) {
          _this_find.known_missing = _this_find.known_missing || {};
          _this_find.known_missing[store] = _this_find.known_missing[store] || {};
          _this_find.known_missing[store][key] = true;
          reject(err);
        });
      }, 0);
    });
    return res;
  },
  remember_access: function(lookup, store, id) {
    try {
      if(lookup == 'find' && store == 'board' && this.stashes && this.stashes.get) {
        var recent_boards = this.stashes.get('recent_boards') || [];
        recent_boards.unshift({id: id});
        var old_list = Utils.uniq(recent_boards.slice(0, 100), function(b) { return !b.id.toString().match(/^tmp_/) ? b.id : null; });
        var key = {};
        var list = [];
        old_list.forEach(function(b) {
          if(!key[b.id]) {
            list.push(b);
          }
        });
        if(this.stashes.persist) {
          this.stashes.persist('recent_boards', list);
        }
      }
    } catch(e) { }
  },
  find_recent: function(store) {
    var _this = this;
    return new RSVP.Promise(function(resolve, reject) {
      if(store == 'board' && _this.stashes && _this.stashes.get) {
        var promises = [];
        var board_ids = [];
        var recent_boards = _this.stashes.get('recent_boards') || [];
        recent_boards.forEach(function(board) {
          board_ids.push(board.id);
        });

        var find_local = lingoLinqExtras.storage.find_all(store, board_ids).then(function(list) {
          var res = [];
          list.forEach(function(item) {
            if(item.data && item.data.id && !boardRevocation.is_revoked_raw(item.data.raw)) {
              // Only push to the memory cache if it's not already in
              // there, otherwise it might get overwritten if there
              // is a pending persistence.
              if(LingoLinq.store) {
                var existing = LingoLinq.store.peekRecord('board', item.data.raw.id);
                if(!existing) {
                  var json_api = { data: {
                    id: item.data.raw.id,
                    type: 'board',
                    attributes: item.data.raw
                  }};
                  res.push(LingoLinq.store.push(json_api));
                } else {
                  res.push(existing);
                }
                _this.validate_board(existing, item.data.raw);
              }
            }
          });
          return RSVP.resolve(res);
        });
        find_local.then(function(list) {
          resolve(list);
        }, function(err) {
          reject({error: 'find_all failed for ' + store});
        });
      } else {
        reject({error: 'unsupported type: ' + store});
      }
    });
  },
  validate_board: function(board, raw_board) {
    // If the revision hash doesn't match, that means that the model
    // in memory doesn't match what's in the local db.
    // If the model is newer, then there should be a pending storage
    // event persisting it, otherwise something is busted.
    if(board && raw_board) {
      if(board.get('current_revision') != raw_board.current_revision) {
        if(board.get('updated') > raw_board.updated) {
          var eventuals = (window.persistence || this).eventual_store || [];
          var found_persist = false;
          for(var idx = 0; idx < eventuals.length; idx++) {
            if(eventuals[idx] && eventuals[idx][1] && eventuals[idx][1].id == raw_board.id) {
              found_persist = true;
            }
          }
          if(!found_persist) {
            console.error('lost persistence task for', raw_board.id);
            console.log(board.get('current_revision'), raw_board.current_revision);
          }
        }
      }
    }
  },
  find_changed: function() {
    if(!extrasIsReady()) {
      return RSVP.resolve([]);
    }
    return lingoLinqExtras.storage.find_changed();
  },
  find_boards: function(str) {
    var re = new RegExp("\\b" + str, 'i');
    var get_important_ids =  lingoLinqExtras.storage.find('settings', 'importantIds').then(function(res) {
      return RSVP.resolve(res.raw.ids);
    });

    var get_board_ids = get_important_ids.then(function(ids) {
      var board_ids = [];
      ids.forEach(function(id) {
        if(id.match(/^board_/)) {
          board_ids.push(id.replace(/^board_/, ''));
        }
      });
      return board_ids;
    });

    var get_boards = get_board_ids.then(boardRevocation.without_revoked).then(function(ids) {
      var promises = [];
      var boards = [];
      var loaded_boards = LingoLinq.store.peekAll('board');
      ids.forEach(function(id) {
        var loaded_board = loaded_boards.find(function(b) { return b.get('id') === id; });
        if(loaded_board) {
          boards.push(loaded_board);
        } else {
          promises.push(this.find('board', id).then(function(res) {
            var json_api = { data: {
              id: res.id,
              type: 'board',
              attributes: res
            }};
            var obj = LingoLinq.store.push(json_api);
            boards.push(obj);
            return true;
          }));
        }
      });
      var res = RSVP.all(promises).then(function() {
        return boards;
      });
      promises.forEach(function(p) { p.then(null, function() { }); });
      return res;
    });

    var search_boards = get_boards.then(function(boards) {
      var matching_boards = [];
      boards.forEach(function(board) {
        var str = board.get('key') + " " + board.get('name') + " " + board.get('description');
        (board.get('buttons') || []).forEach(function(button) {
          str = str + " " + (button.label || button.vocalization);
        });
        if(str.match(re)) {
          matching_boards.push(board);
        }
      });
      return matching_boards;
    });

    return search_boards;
  },
  remove: function(store, obj, key, log_removal) {
    var _this = this;
    this.removals = this.removals || [];
    if(window.lingoLinqExtras && window.lingoLinqExtras.ready) {
      runLater(function() {
        var record = obj[store] || obj;
        record.id = record.id || key;
        var result = lingoLinqExtras.storage.remove(store, record.id).then(function() {
          return RSVP.resolve(obj);
        }, function(error) {
          return RSVP.reject(error);
        });

        if(log_removal) {
          result = result.then(function() {
            return lingoLinqExtras.storage.store('deletion', {store: store, id: record.id, storageId: (store + "_" + record.id)});
          });
        }

        result.then(function() {
          persistence.log = persistence.log || [];
          persistence.log.push({message: "Successfully removed object", object: obj, key: key});
          _this.removals.push({id: record.id});
        }, function(error) {
          persistence.errors = persistence.errors || [];
          persistence.errors.push({error: error, message: "Failed to remove object", object: obj, key: key});
        });
      }, 30);
    }

    return RSVP.resolve(obj);
  },
  store_eventually: function(store, obj, key) {
    var _this = this;
    if (typeof LingoLinq !== 'undefined' && LingoLinq.sync_testing) {
      return _this.store(store, obj, key);
    }
    _this.eventual_store = _this.eventual_store || [];
    queue_eventual_store(_this.eventual_store, store, obj, key); // one waiting save per record
    if(!_this.eventual_store_timer) {
      _this.eventual_store_timer = runLater(_this, _this.next_eventual_store, sync_test_delay(100));
    }
    return RSVP.resolve(obj);
  },
  refresh_after_eventual_stores: function() {
    if(this.eventual_store && this.eventual_store.length > 0) {
      this.refresh_after_eventual_stores.waiting = true;
    } else {
      // TODO: I can't figure out a reliable way to know for sure
      // when all the records can be looked up in the local store,
      // so I'm using timers for now. Luckily these lookups shouldn't
      // be very involved, especially once the record has been found.
      if(!LingoLinq.sync_testing && LingoLinq.Board && LingoLinq.Board.refresh_data_urls) {
        runLater(LingoLinq.Board.refresh_data_urls, 2000);
      }
    }
  },
  next_eventual_store: function() {
    var _this = window.persistence || this;
    if(!_this) { return; }
    if(_this.eventual_store_timer) {
      runCancel(_this.eventual_store_timer);
      _this.eventual_store_timer = null;
    }
    var keepGoing = false;
    try {
      var args = (_this.eventual_store || []).shift();
      if(args) {
        track_eventual_write(_this, _this.store.apply(_this, args)); // in flight until it settles: a sync's result waits for it (utils/sync_write_drain.js)
        keepGoing = _this.eventual_store && _this.eventual_store.length > 0;
      } else if(_this.refresh_after_eventual_stores && _this.refresh_after_eventual_stores.waiting) {
        _this.refresh_after_eventual_stores.waiting = false;
        if(LingoLinq.Board) {
          LingoLinq.Board.refresh_data_urls();
        }
      }
    } catch(e) { }
    if(LingoLinq.sync_testing) {
      if(keepGoing) {
        _this.eventual_store_timer = runLater(_this, _this.next_eventual_store, 0);
      }
    } else {
      _this.eventual_store_timer = runLater(_this, _this.next_eventual_store, 200);
    }
  },
  store: function(store, obj, key, eventually) {
    // TODO: more nuanced wipe of known_missing would be more efficient
    var root = this;
    if(!root || typeof root.known_missing === 'undefined') {
      root = window.persistence || this;
    }
    clear_known_missing(root, store);

    var _this = this;

    return new RSVP.Promise(function(resolve, reject) {
      if(extrasIsReady()) {
        root.stores = root.stores || [];
        var promises = [];
        var store_method = eventually ? _this.store_eventually : _this.store;
        if(valid_stores.indexOf(store) != -1) {
          var record = {raw: (obj[store] || obj)};
          if(store == 'settings') {
            record.storageId = key;
          }
          if(store == 'user') {
            record.raw.key = record.raw.user_name;
          }
          record.id = record.raw.id || key;
          record.key = record.raw.key;
          record.tmp_key = record.raw.tmp_key;
          record.changed = !!record.raw.changed;


          var store_promise = (store == 'user' ? store_user_row(record, function(row) { return lingoLinqExtras.storage.store(store, row, key); }) : lingoLinqExtras.storage.store(store, record, key)).then(function() { // an unsent supervision change stays on the row (#1704)
            if(store == 'user' && key == 'self') {
              return store_method.call(_this, 'settings', {id: record.id}, 'selfUserId').then(function() {
                return RSVP.resolve(record.raw);
              }, function() {
                return RSVP.reject({error: "selfUserId not persisted"});
              });
            } else {
              return RSVP.resolve(record.raw);
            }
          });
          promises.push(store_promise);
        }
        if(store == 'board' && obj.images) {
          obj.images.forEach(function(img) {
            // TODO: I don't think we need these anymore
            promises.push(store_method.call(_this, 'image', img, null));
          });
        }
        if(store == 'board' && obj.sounds) {
          obj.sounds.forEach(function(snd) {
            // TODO: I don't think we need these anymore
            promises.push(store_method.call(_this, 'sound', snd, null));
          });
        }
        RSVP.all(promises).then(function() {
          // Completely clear known_missing for the store when a new
          // record is persisted
          clear_known_missing(root, store);
          root.stores.push({object: obj});
          root.log = root.log || [];
          root.log.push({message: "Successfully stored object", object: obj, store: store, key: key});
          // Only report the save as complete once the local write has actually
          // landed; resolving earlier lets a find() issued by the caller race
          // the write, miss, and poison known_missing for that record.
          resolve(obj); try { note_board_written(root, store, obj); } catch(e) { } // a written board counts as saved at a stop (utils/sync_rollup.js); never blocks the write's promise
        }, function(error) {
          root.errors = root.errors || [];
          root.errors.push({error: error, message: "Failed to store object", object: obj, store: store, key: key}); note_failed_write(root, error); // a sync counts it (utils/storage_failures.js)
          // Deliberately resolve, not reject. store() has never rejected on a
          // failed write (see "should not reject (but log an error) on a failed
          // storage attempt"), and several callers fire-and-forget the returned
          // promise, so rejecting here would surface as an unhandled rejection.
          // Changing that contract is deferred to PERSIST-ARCH-02. What this
          // phase does change is the TIMING: the settlement now happens after
          // the write attempt has finished rather than before it has started.
          // Not resolving here at all would leave the promise pending forever,
          // which is strictly worse than the original bug.
          resolve(obj);
        });
      } else {
        // Unchanged pre-existing behavior: with extras not ready there is no
        // write to wait on, so store() resolves immediately as it always has.
        resolve(obj);
      }
    });
  },
  normalize_url: function(url) {
    if(url && url.match(/\%2520/)) {
      // TODO: did this bust everyone?
      // url = url.replace(/\%2520/g, '%20');
    }
    /* OpenSymbols removed arasaac/no_2.png (403 + XML); no.png is the live asset. */
    url = rewriteBrokenSymbolUrl(url);
    if(url && url.match(/user_token=[\w-]+$/)) {
      return url.replace(/[\?\&]user_token=[\w-]+$/, '');
    } else {
      return url;
    }
  },
  
  // ============================================================================
  // TOKEN MANAGEMENT SECTION
  // ============================================================================
  // This section handles all token-related functionality including:
  // - browserToken storage and retrieval
  // - Token format validation and migration
  // - Token error handling with retry logic
  //
  // Token Flow:
  // 1. User logs in -> session.confirm_authentication() -> sets access_token in auth_settings
  // 2. capabilities.access_token is synced from auth_settings (via observer/sync function)
  // 3. extras.js adds Authorization: Bearer header using capabilities.access_token
  // 4. browserToken is used for initial authentication (client_secret in login)
  // 5. access_token is used for all subsequent API requests
  //
  // Token Storage:
  // - access_token: stored in this.stashes.get_object('auth_settings', true).access_token
  // - capabilities.access_token: synced from auth_settings (used in request headers)
  // - browserToken: stored in this.get('browserToken') and stashes
  // ============================================================================
  
  /**
   * Get browserToken with fallback chain for backwards compatibility
   * Checks multiple sources in order:
   * 1. this.get('browserToken') - primary storage
   * 2. this.stashes.get('browserToken') - fallback storage
   * 3. null if not found
   * 
   * @returns {string|null} The browserToken or null if not found
   */
  getBrowserToken: function() {
    var token = null;
    
    // Primary source: persistence property
    token = this.get('browserToken');
    if(token && token !== 'none' && token !== '') {
      return token;
    }
    
    // Fallback: stashes
    if(this.stashes && this.stashes.get) {
      token = this.stashes.get('browserToken');
      if(token && token !== 'none' && token !== '') {
        // Sync back to persistence for consistency
        this.set('browserToken', token);
        return token;
      }
    }
    
    return null;
  },
  /**
   * Set browserToken and persist to multiple storage locations
   * Ensures browserToken is available across app restarts and session changes
   * 
   * @param {string} token - The browserToken to store
   */
  setBrowserToken: function(token) {
    if(!token || token === 'none' || token === '') {
      if ((window.LingoLinq || {}).verboseDebug) { console.warn('[this.setBrowserToken] Attempted to set invalid browserToken', token); }
      return;
    }
    
    var old_token = this.get('browserToken');
    if(old_token !== token) {
      if ((window.LingoLinq || {}).verboseDebug) {
        console.log('[this.setBrowserToken] Updating browserToken', {
          old_token_preview: old_token ? old_token.substring(0, 20) + '...' : 'none',
          new_token_preview: token.substring(0, 20) + '...'
        });
      }
      
      // Store in persistence (primary)
      this.set('browserToken', token);
      
      // Also store in stashes for persistence across sessions
      if(this.stashes && this.stashes.persist) {
        this.stashes.persist('browserToken', token);
      }
    }
  },
  /**
   * Persist the freshest browser token the server handed us on a response.
   * The server rotates the browser token (used as client_secret at login) and returns the
   * current one in the BROWSER_TOKEN header on EVERY response — extras.js captures it onto
   * fakeXHR.browserToken. Refreshing the stored token on every request keeps it from going
   * stale during a long session, which is what otherwise wedges the NEXT login with
   * "Invalid client_secret for client_id" (see
   * docs/task-management/2026-07-25-stale-browser-token-login-wedge.md).
   * setBrowserToken no-ops when the token is unchanged or empty, so this is cheap.
   *
   * @param {object} fake_xhr - the fakeXHR object attached to a response (may be undefined)
   */
  refresh_browser_token_from_response: function(fake_xhr) {
    try {
      if(fake_xhr && fake_xhr.browserToken) {
        this.setBrowserToken(fake_xhr.browserToken);
      }
    } catch(e) { /* best-effort: never fail a request over token bookkeeping */ }
  },
  /**
   * Validate token format for backwards/forwards compatibility
   * Supports both old and new token formats
   * 
   * @param {string} token - The token to validate
   * @returns {object} Validation result with {valid: boolean, format: string, needsMigration: boolean}
   */
  validateTokenFormat: function(token) {
    if(!token || typeof token !== 'string' || token === 'none' || token === '') {
      return {valid: false, format: 'invalid', needsMigration: false, error: 'Token is empty or invalid'};
    }
    
    // New format: device_id~hash (e.g., "abc123~def456...")
    // Pattern: alphanumeric device ID, followed by ~, followed by hash
    var newFormatPattern = /^[a-zA-Z0-9_-]+~[a-zA-Z0-9_\-~]+$/;
    
    // Old format: might be just a hash or different structure
    // Check if it contains ~ separator (new format indicator)
    var hasSeparator = token.indexOf('~') !== -1;
    
    if(hasSeparator && newFormatPattern.test(token)) {
      return {valid: true, format: 'new', needsMigration: false};
    } else if(!hasSeparator) {
      // Old format - might need migration, but could still be valid
      // Allow it for backwards compatibility
      return {valid: true, format: 'old', needsMigration: true, warning: 'Token appears to be in old format'};
    } else {
      // Invalid format
      return {valid: false, format: 'invalid', needsMigration: false, error: 'Token format is invalid'};
    }
  },
  /**
   * Migrate token to new format if needed
   * This is a placeholder for future migration logic if token format changes
   * 
   * @param {string} token - The token to potentially migrate
   * @returns {string} The token (possibly migrated) or original if no migration needed
   */
  migrateTokenIfNeeded: function(token) {
    var validation = this.validateTokenFormat(token);
    
    if(!validation.valid) {
      console.warn('[this.migrateTokenIfNeeded] Cannot migrate invalid token', validation);
      return token;
    }
    
    if(validation.needsMigration && validation.format === 'old') {
      // For now, old format tokens are still accepted by the backend
      // This function can be extended in the future if migration is needed
      console.log('[this.migrateTokenIfNeeded] Token in old format, but still valid - no migration needed', {
        token_preview: token.substring(0, 20) + '...'
      });
      return token;
    }
    
    return token;
  },
  decrypt_json: function(str, encryption_settings) {
    var _this = this;
    if(str.match(/^aes256-/)) {
      var te = new TextEncoder();
      str = str.replace(/^aes256-/, '');
      return window.crypto.subtle.importKey(
          "raw",
          te.encode(encryption_settings.key),
          { name: "AES-GCM", }, false, ["encrypt", "decrypt"]
      ).then(function(key) { 
        var bytes = Uint8Array.from(atob(str), c => c.charCodeAt(0));
        var iv_arr = Uint8Array.from(atob(encryption_settings.iv), c => c.charCodeAt(0));
        return window.crypto.subtle.decrypt(
          {
            name: "AES-GCM",
            iv: iv_arr,
            additionalData: te.encode(encryption_settings.hash),
            tagLength: 128
          },
          key,
          bytes
        ).then(function(res) {
          var buff = new Uint8Array(res);
          var str = buff.reduce((acc, i) => acc += String.fromCharCode.apply(null, [i]), '')
          try {
            return _this.bg_parse_json(str);
          } catch(e) {
            return RSVP.reject({error: 'JSON parse failed on decrypted content', err: e});
          }
        });
      });
    } else {
      try {
        return _this.bg_parse_json(str);
      } catch(e) {
        return RSVP.reject({error: 'JSON parse failed', err: e});
      }
    }
  },
  remote_json: function(url, encryption_settings) {
    var _this = this;
    return _this.find_json(url).then(null, function() {
      return _this.ajax(url, {type: 'GET', dataType: 'text'}).then(function(data) {
        return _this.decrypt_json(data.text, encryption_settings);
      });
    });
  },
  bg_parse_json: function(str) {
    if(!window.Worker) {
      try {
        return RSVP.resolve(JSON.parse(str))
      } catch(e) { 
        return RSVP.reject({error: "error parsing JSON without web worker"})
      }
    }
    if(!persistence.bg_parser) {
      persistence.bg_parser = {callbacks: {}};
      var blob = new Blob([
        'this.onmessage = function(message) {\n' +
          'try {\n' + 
            'postMessage({id: message.data.id, data: JSON.parse(message.data.str)});\n' +
          '} catch(e) { postMessage({id: message.data.id, error: true}); }\n' + 
        '};'
        ], { type: "text/javascript" });
      var workerUrl = window.URL.createObjectURL(blob);
  
      try {
        var w = new Worker(workerUrl/*"worker.js"*/);
        w.onmessage = function(message) {
          var cb = persistence.bg_parser.callbacks[message.data.id];
          if(cb) {
            if(message.data.error) {
              cb.reject({error: 'error parsing JSON on web worker'});
            } else {
              cb.resolve(message.data.data);
            }  
          }
        };
        // TODO: can't create workers this way on local server (installed app)
        persistence.bg_parser.worker = w;
      } catch(e) { }
    }
    var defer = RSVP.defer();
    var message_id = Math.random() + "." + (new Date()).getTime();
    persistence.bg_parser.callbacks[message_id] = defer;
    if(persistence.bg_parser.worker && persistence.bg_parser.worker.postMessage) {
      persistence.bg_parser.worker.postMessage({id: message_id, str: str});
      return defer.promise;  
    } else {
      try {
        var json = JSON.parse(str);
        return RSVP.resolve(json)
      } catch(e) {
        return RSVP.reject(e);
      }
    }
  },
  find_json: function(url) {
    // TODO: replace JSON.parse with webworker if too big:
    // https://stackoverflow.com/questions/10494285/is-delegating-json-parse-to-web-worker-worthwile-in-chrome-extension-ff-addon
    var _this = this;
    var decode_data_uri = function(data_uri) {
      var decoded = atob(data_uri.split(/,/)[1]);
      try {
        return decodeURIComponent(escape(decoded));
      } catch(e) {
        return decoded;
      }
    };
    return new RSVP.Promise(function(resolve, reject) {
      _this.find_url(url, 'json').then(function(uri) {
        if(uri && uri.json_payload) {
          resolve(uri.json_payload);
        } else if(Array.isArray(uri)) {
          resolve(uri);
        } else if(typeof(uri) == 'string' && uri.match(/^data:/)) {
          try {
            _this.bg_parse_json(decode_data_uri(uri)).then(function(json) {
              resolve(json);
            }, function(err) {
              LingoLinq.track_error("No JSON dataURI");
              reject({error: "No JSON dataURI result"});  
            });
          } catch(e) {
            LingoLinq.track_error("error parsing JSON data URI", e);
            reject({error: "Error parsing JSON dataURI"});
          }
        } else if(typeof(uri) == 'string' && uri.match(/^filesystem/) && capabilities.browser == 'Chrome') {
          var filename = uri.split(/\//).pop();
          capabilities.storage.get_file_url('json', filename, true).then(function(data_uri) {
            try {
              _this.bg_parse_json(decode_data_uri(data_uri)).then(function(result) {
                resolve(result || []);
              });
            } catch(e) {
              console.error("json storage", e);
              reject({error: "Error parsing JSON dataURI storage"});
            }
          }, function(err) {
            reject(err);
          });
        } else if(typeof(uri) == 'string') {
          var res = _this.ajax(uri + "?cr=" + Math.random(), {type: 'GET', dataType: 'text'});
          res.then(function(res) {
            _this.bg_parse_json(res.text).then(function(json) { 
              resolve(json);
            }, function(err) {
              reject(err);
            });
          }, function(err) {
            if(err && err.message == 'error' && err.fakeXHR && err.fakeXHR.status == 0) {
              _this.remove('dataCache', url);
              _this.url_cache[url] = null;
            }
            LingoLinq.track_error("JSON data retrieval error", (err || {}).error || err);
            reject(err);
          });
        } else {
          resolve(uri);
        }
      }, function(err) {
        var errorMsg = "JSON DATA find_url error";
        if (err && err.error == 'url not in storage') {
          // This is expected when URL isn't cached locally - log as warning instead of error
          console.warn(errorMsg + ": url not in storage", url);
        } else {
          LingoLinq.track_error(errorMsg, (err || {}).error || err);
        }
        reject(err);
      });
    });
  },
  store_json: function(url, json, encryption_settings) {
    var _this = this;
    if(json && url.match(/^cache:/)) {
      persistence.json_cache = persistence.json_cache || {};
      persistence.json_cache[url] = json;
    }
    return _this.store_url(url, 'json', encryption_settings).then(function(storage) {
      if(storage && storage.json_payload) {
        return RSVP.resolve(storage.json_payload);
      }
      var data_uri = storage && storage.data_uri ? storage.data_uri : storage;
      var result = undefined;
      var parse_uri = function(data_uri) {
        try {
          var decoded = atob(data_uri.split(/,/)[1]);
          try {
            decoded = decodeURIComponent(escape(decoded));
          } catch(e) { }
          return _this.bg_parse_json(decoded).then(function(result) {
            return result || [];
          });
        } catch(e) {
          console.error("json storage", e);
          return RSVP.reject({error: "Error parsing JSON dataURI storage"});
        }
      };
      if(typeof(data_uri) == 'string' && data_uri.match(/^data:/)) {
        return parse_uri(data_uri);
      } else if(!json && storage && storage.local_url) {
        // Guaranteed to be a local URL, retrieve via AJAX if available
        if(storage.local_filename && capabilities.browser == 'Chrome') {
          return new RSVP.Promise(function(uri_resolve, uri_reject) {
            capabilities.storage.get_file_url('json', storage.local_filename, true).then(function(data_uri) {
              parse_uri(data_uri).then(function(res) {
                uri_resolve(res);
              }, function(err) {
                uri_reject(err);
              });
            }, function(err) {
              uri_reject(err);
            })  
          });
        } else {
          return _this.ajax(capabilities.storage.fix_url(storage.local_url), {type: 'GET', dataType: 'text'}).then(function(res) {
            return _this.bg_parse_json(res.text);
          }, function(err) {
            if(err && err.message == 'error' && err.fakeXHR && err.fakeXHR.status == 0) {
              _this.remove('dataCache', storage.local_url);
              _this.url_cache[storage.local_url] = null;
            }
            return RSVP.reject(err);
          });  
        }
      } else {
        if(typeof(data_uri) == 'string' || result !== undefined) {
          return result || json;
        } else {
          console.error("nothing", url, json);
          return RSVP.reject({error: "No JSON dataURI storage result"});
        }  
      }
    });
  },
  find_url: function(url, type) {
    if(!this.primed) {
      if (isTesting()) {
        this.primed = true;
      } else {
      var _this = this;
      return new RSVP.Promise(function(res, rej) {
        runLater(function() {
          if(!_this || !_this.find_url) {
            rej({ error: 'persistence not ready' });
            return;
          }
          _this.find_url(url, type).then(function(r) { res(r); }, function(e) { rej(e); });
        }, 500);
      });
      }
    }
    url = this.normalize_url(url);
    // Looks like we changed all our images to the CDN without updating
    // the button sets. We should fix that on the backend, but this
    // should also help mitigate
    var alt_url = null;
    if(url && url.match(/^https\:\/\/s3\.amazonaws\.com\/opensymbols\//)) {
      alt_url = url.replace(/^https\:\/\/s3\.amazonaws\.com\/opensymbols\//, "https://d18vdu4p71yql0.cloudfront.net/");
    } else if(url && url.match(/^https\:\/\/opensymbols\.s3\.amazonaws\.com\//)) {
      alt_url = url.replace(/^https\:\/\/opensymbols\.s3\.amazonaws\.com\//, "https://d18vdu4p71yql0.cloudfront.net/");
    }
    // url_cache is a cache of all images that already have a data-uri loaded
    // url_uncache is all images that are known to not have a data-uri loaded
    if(this.url_cache && this.url_cache[url]) {
      return RSVP.resolve(this.url_cache[url]);
    } else if(this.url_cache && alt_url && this.url_cache[alt_url]) {
      return RSVP.resolve(this.url_cache[alt_url]);
    } else if((this.url_uncache && this.url_uncache[url]) || this.get('local_system.available') === false) { // no file storage: the picture is in the database
      var _this = this;
      var find = this.find('dataCache', url);
      return find.then(function(data) {
        _this.url_cache = _this.url_cache || {};
        var file_missing = _this.url_cache[url] === false;
        if(type == 'json' && data.json_payload) {
          return data.json_payload;
        } else if(data.local_url) {
          if(data.local_filename) {
            if(type == 'image' && _this.image_filename_cache && _this.image_filename_cache[data.local_filename]) {
              _this.url_cache[url] = capabilities.storage.fix_url(data.local_url, true);
              return _this.url_cache[url];
            } else if(type == 'sound' && _this.sound_filename_cache && _this.sound_filename_cache[data.local_filename]) {
              _this.url_cache[url] = capabilities.storage.fix_url(data.local_url);
              return _this.url_cache[url];
            } else {
              // confirm that the file is where it's supposed to be before returning
              return new RSVP.Promise(function(file_url_resolve, file_url_reject) {
                // apparently file system calls are really slow on ios
                if(data.local_url) {
                  var local_url = capabilities.storage.fix_url(data.local_url, type == 'image');
                  _this.url_cache[url] = local_url;
                  file_url_resolve(local_url);
                } else {
                  if(file_missing) {
                    capabilities.storage.get_file_url(type, data.local_filename).then(function(local_url) {
                      var local_url = capabilities.storage.fix_url(local_url, type == 'image');
                      _this.url_cache[url] = local_url;
                      file_url_resolve(local_url);
                    }, function() {
                      if(data.data_uri) {
                        file_url_resolve(data.data_uri);
                      } else {
                        file_url_reject({error: "missing local file"});
                      }
                    });
                  } else {
                    var local_url = capabilities.storage.fix_url(data.local_filename, type == 'image');
                    _this.url_cache[url] = local_url;
                    file_url_resolve(local_url);
                  }
                }
              });
            }
          }
          data.local_url = capabilities.storage.fix_url(data.local_url, type == 'image');
          _this.url_cache[url] = data.local_url;
          return data.local_url || data.data_uri;
        } else if(data.data_uri) {
          // methinks caching data URIs would fill up memory mighty quick, so let's not cache
          return data.data_uri;
        } else {
          return RSVP.reject({error: "no data URI or filename found for cached URL"});
        }
      });
    } else {
      return RSVP.reject({error: 'url not in storage'});
    }
  },
  prime_caches: function(check_file_system) {
    var now = (new Date()).getTime();
    console.log("LINGOLINQ: priming caches", check_file_system);
    var _this = this;
    _this.url_cache = _this.url_cache || {};
    _this.url_uncache = _this.url_uncache || {};
    _this.image_filename_cache = _this.image_filename_cache || {};
    _this.sound_filename_cache = _this.sound_filename_cache || {};
    var fn_cache = {};
    window.fn_cache = fn_cache;
    var prime_promises = [];
    if(_this.get('local_system.available') && _this.get('local_system.allowed') && _this.stashes && _this.stashes.get && _this.stashes.get('auth_settings')) {
    } else {
      _this.primed = true;
      console.log("LINGOLINQ: done priming caches", check_file_system, (new Date()).getTime() - now);
      return RSVP.reject({error: 'not enabled or no user set'});
    }
    runLater(function() {
      if(!_this.primed) { _this.primed = true; }
    }, 10000);

    prime_promises.push(new RSVP.Promise(function(res, rej) {
      // apparently file system calls are really slow on ios
      if(!check_file_system) { return res([]); }
      capabilities.storage.list_files('image').then(function(images) {
        images.forEach(function(image) {
          _this.image_filename_cache[image] = true;
        });
        res(images);
      }, function(err) { rej(err); });
    }));
    prime_promises.push(new RSVP.Promise(function(res, rej) {
      // apparently file system calls are really slow on ios
      if(!check_file_system) { return res([]); }
      capabilities.storage.list_files('sound').then(function(sounds) {
        sounds.forEach(function(sound) {
          _this.sound_filename_cache[sound] = true;
        });
        res(sounds);
      }, function(err) { rej(err); });
    }));
    var res = RSVP.all_wait(prime_promises).then(function() {
      return lingoLinqExtras.storage.find_all('dataCache').then(function(list) {
        var promises = [];
        list.forEach(function(item) {
          if(item.data && item.data.raw && item.data.raw.url && item.data.raw.type && item.data.raw.local_filename) {
            if(capabilities.system == 'iOS' && item.data.raw.local_filename.match(/\%/)) {
              // Only on iOS, if the filename has escaped characters, they
              // need to be double-escaped in the URL (not a Capacitor link: utils/ios_file_link.js)
              item.data.raw.local_url = encode_ios_file_link(item.data.raw.local_url);
            }
            _this.url_cache[item.data.raw.url] = null;
            _this.url_uncache[item.data.raw.url] = null;
            // if the image is found in the local directory listing, it's good
            if(item.data.raw.type == 'image' && item.data.raw.local_url && _this.image_filename_cache && _this.image_filename_cache[item.data.raw.local_filename]) {
              _this.url_cache[item.data.raw.url] = capabilities.storage.fix_url(item.data.raw.local_url, true);
              fn_cache[_this.url_cache[item.data.raw.url]] = item.data.raw.local_filename;
            // if the sound is found in the local directory listing, it's good
            } else if(item.data.raw.type == 'sound' && item.data.raw.local_url && _this.sound_filename_cache && _this.sound_filename_cache[item.data.raw.local_filename]) {
              _this.url_cache[item.data.raw.url] = capabilities.storage.fix_url(item.data.raw.local_url);
            } else {
              // apparently file system calls are really slow on ios (and android), so we skip for the first go-round
              // (fix_url compensates for directory structures changing on ios with updates)
              if(!check_file_system) {
                _this.url_cache[item.data.raw.url] = capabilities.storage.fix_url(item.data.raw.local_url);
              } else {
                promises.push(new RSVP.Promise(function(res, rej) {
                  // see if it's available as a file_url since it wasn't in the directory listing
                  capabilities.storage.get_file_url(item.data.raw.type, item.data.raw.local_filename).then(function(local_url) {
                    local_url = capabilities.storage.fix_url(local_url, item.data.raw.type == 'image');
                    _this.url_cache[item.data.raw.url] = local_url;
                    res(local_url);
                  }, function(err) {
                    _this.url_cache[item.data.raw.url] = false;
                    rej(err);
                  });
                }));
              }
            }
          // if no local_filename defined, then it's known to not be cached
          } else if(item.data && item.data.raw && item.data.raw.url) {
            _this.url_uncache[item.data.raw.url] = true;
          }
        });
        return RSVP.all_wait(promises).then(function() {
          return list;
        });
      });
    });
//     if(!_this.primed && capabilities.mobile && false) {
//       // css preload of all images on mobile
//       var style = document.createElement('style');
//       style.type = 'text/css';
//       var head = document.getElementsByTagName('head')[0];
//       var rules = [];
//       for(var idx in _this.url_cache) {
//         rules.push("url(\"" + _this.url_cache[idx] + "\")");
//       }
//       style.innerHTML = 'body::after { content: ' + (rules.join(' ')) + '; height: 0; position: absolute; left: -1000;}';
//       if(head) {
//         head.appendChild(style);
//       }
//     }
    res.then(function() {
      // Always set primed on success so find_url can resolve (was only set for mobile
      // localhost here, leaving web/desktop stuck in 500ms retry until the 10s fallback).
      if(!_this.primed && capabilities.mobile && capabilities.installed_app && location.host.match(/^localhost/)) {
        // When being served by a local file server, when you open a board
        // the images cascade into visibility unless you prefetch them,
        // so we try to do this while still letting other requests slip in.
        runLater(function() {
          // TODO: I think this maybe isn't necessary anymore
          var urls = [];
          for(var key in _this.url_cache) {
            urls.push(_this.url_cache[key]);
          }
          var next = function() {
            var url = urls.shift();
            if(url) {
              var img = new Image();
              img.onerror = function() { 
                var img2 = new Image();
                img2.onload = function() {
                  _this.url_cache[key] = img2.src;
                  runLater(next, 10); 
                }
                img2.onerror = function() {
                  setTimeout(function() {
                    var img3 = new Image();
                    img3.onload = function() {
                      _this.url_cache[key] = img3.src;
                      if(_this.url_uncache) {
                        delete _this.url_uncache[key];
                      }
                    }
                    // Sometimes the server returns a blank
                    // response for a valid resource, so we
                    // look it up again to make sure it's
                    // not actually missing
                    img3.src = capabilities.storage.fix_url(url, false) + "?cr=" + Math.random();
                    runLater(next, 20); 
                  }, 50);

                }
                // Some URLs are legacy-broken unless encoded
                img2.src = encodeURI(url);
              }
              img.onload = function() { runLater(next, 10); }
              img.src = url;
            } else {
              console.log("LINGOLINQ: done prefetching images", (new Date()).getTime() - now);
            }
          };
          var img_cache_threads = 2;
          for(var idx = 0; idx < img_cache_threads; idx++) {
            next();
          }
        });
      }
      _this.primed = true;
      console.log("LINGOLINQ: done priming caches", check_file_system, (new Date()).getTime() - now);
    }, function() { 
      console.log("LINGOLINQ: done priming caches", check_file_system, (new Date()).getTime() - now);
      _this.primed = true; 
    });
    return res;
  },
  url_cache: {},
  // One answer to "is a saved copy of this URL known?", read by the quick check, the reuse check in store_url_now
  // and the sync's linked-board check (#1221). The maps live on the running service: in this file the bare name
  // `persistence` is the service class, so writing through it was never seen by these readers.
  has_local_copy: function(url) { url = this.normalize_url(url); return !!(this.url_cache && this.url_cache[url] && (!this.url_uncache || !this.url_uncache[url])); }, // looked up under the key store_url_now saves under (normalize_url): a removed symbol under its live address, a protected picture without its user_token, which changes on every user load
  store_url_quick_check: function(url, type) {
    if(type == 'image' || type == 'sound') { return this.has_local_copy(url); }
    return false;
  },
  store_url: function store_url(url, type, keep_big, force_reload, sync_id) {
    persistence.urls_to_store = persistence.urls_to_store || [];
    var defer = RSVP.defer();
    var opts = {
      url: url,
      type: type,
      keep_big: keep_big,
      force_reload: force_reload,
      sync_id: sync_id,
      defer: defer
    };
    persistence.urls_to_store.push(opts);
    if(!persistence.storing_urls) {
      persistence.storing_url_watchers = 0;
      var _service = this;
      persistence.storing_urls = function() {
        var serviceInstance = window.persistence || _service; drop_stale_head(persistence.urls_to_store, serviceInstance.get('sync_progress')); // items of a sync that is no longer running, resolved in a loop (utils/url_store_queue.js)
        if(persistence.urls_to_store && persistence.urls_to_store.length > 0) {
          var opts = persistence.urls_to_store.shift();
          var part_of_canceled = is_stale_item(opts, serviceInstance.get('sync_progress'));
          if(!part_of_canceled) {
            save_or_join(serviceInstance, opts).then(function(res) { // the same picture is never saved twice at once (utils/picture_downloads.js)
              opts.defer.resolve(res);
              if(persistence.storing_urls) { persistence.storing_urls(); }
            }, function(err) {
              opts.defer.reject(err);
              if(persistence.storing_urls) { persistence.storing_urls(); }
            });
          } else {
            opts.defer.resolve({}); if(persistence.storing_urls) { persistence.storing_urls(); } // a worker must never stop here: stopping froze the queue after a cancel
          }
        } else {
          persistence.storing_url_watchers--;
        }
      };
    }
    // How many at once depends on the device (utils/picture_downloads.js picture_slots):
    //   desktop browser 6, desktop app 3;
    //   Android browser 3, Android app 1;
    //   iPhone and iPad 2.
    // Of those, the ones our own server answers stay at 3, 2 or 1 (through_server, in
    // store_url_now below).
    var max_watchers = picture_slots(capabilities);
    if(persistence.storing_url_watchers < max_watchers) {
      persistence.storing_url_watchers++;
      persistence.storing_urls();
    }
    return defer.promise;
  },
  store_url_now: function(url, type, keep_big, force_reload) {
    var encryption_settings = null;
    if(keep_big && keep_big.iv) {
      encryption_settings = keep_big;
      keep_big = false;
    }
    if(!type) { return RSVP.reject('type required for storing'); }
    if(!url) { console.error('url not provided'); return RSVP.reject('url required for storing'); }
    if(!window.lingoLinqExtras || !window.lingoLinqExtras.ready || url.match(/^data:/) || url.match(/^file:/) || url.match(/localhost:/) || url.match(/http:\/\/localhost/)) {
      return RSVP.resolve({
        url: url,
        type: type
      });
    }

    url = rewriteBrokenSymbolUrl(url); var url_id = this.normalize_url(url); // a removed symbol is fetched from its live address (utils/symbol-url.js); only that rewrite, since the fetch needs any user_token that normalize_url strips
    var _this = this; var count_token = counters_token(this); var fetched_bytes = null; // item 0.1: what this call fetched, counted once the device write resolves (utils/sync_counters.js)
    return new RSVP.Promise(function(resolve, reject) {
      var lookup = RSVP.reject();
      var parsed_json_payload = null;

      if(url && url.match(/^cache:/) && persistence.json_cache && persistence.json_cache[url]) {
        lookup = RSVP.resolve({
          url: url,
          type: type,
          content_type: 'text/json',
          data_uri: "data:text/json;base64," + btoa(unescape(encodeURIComponent(JSON.stringify(persistence.json_cache[url])))),
          local_filename: persistence.json_cache[url].filename
        });
      }

      var trusted_not_to_change = url.match(/opensymbols\.s3\.amazonaws\.com/) || url.match(/s3\.amazonaws\.com\/opensymbols/) ||
                  url.match(/lingolinq-usercontent\.s3\.amazonaws\.com/) || url.match(/s3\.amazonaws\.com\/lingolinq-usercontent/) ||
                  url.match(/d18vdu4p71yql0.cloudfront.net/) || url.match(/dc5pvf6xvgi7y.cloudfront.net/);
      var uploads_bucket = url.match(/lingolinq[^/]*-uploads\.s3\.amazonaws\.com/) ||
        url.match(/s3\.amazonaws\.com\/lingolinq[^/]*-uploads/);
      var cors_match = trusted_not_to_change || uploads_bucket || on_uploads_cdn(url, type) ||
        url.match(/api\/v\d+\/users\/.+\/protected_image/) || url.match(/api\/v\d+\/lang/);
      if(trusted_not_to_change && url.match(/usercontent/) && url.match(/\/extras\//)) {
        trusted_not_to_change = false;
      }
      trusted_not_to_change = trusted_not_to_change || ((type == 'image' || type == 'sound') && is_permanent_upload_url(url)); var check_for_local = !!trusted_not_to_change; // after cors_match: the fetch route is unchanged (utils/permanent_upload.js)

      var no_files = !(_this.get('local_system.available') && _this.get('local_system.allowed') && _this.stashes && _this.stashes.get && _this.stashes.get('auth_settings')); if(capabilities.installed_app || (no_files && picture_kept_in_database(url, type))) { check_for_local = true; } // no file storage: the row holds the picture (utils/database_picture.js)
      if(check_for_local) {
        // skip the remote request if it's stored locally from a location we
        // know won't ever modify static assets
        lookup = lookup.then(null, function() {
          return _this.find('dataCache', url_id).then(function(data) {
            // if it's a manual sync, always re-download untrusted resources
            if(force_reload && !trusted_not_to_change) {
              return RSVP.reject();
            // if we think it's stored locally but it's not in the cache, it needs to be repaired
            } else if(_this.has_local_copy(url) || (no_files && usable_database_copy(url, type, data))) {
              return RSVP.resolve(data);
            } else {
              return RSVP.reject();
            }
          });
        });
      }

      if(cors_match && window.FormData) {
        // try avoiding the proxy if we know the resource is CORS-enabled. Have to fall
        // back to plain xhr in order to get blob response
        lookup = lookup.then(null, function() {
          var ask = function() { return new RSVP.Promise(function(xhr_resolve, xhr_reject) {
            var xhr = new XMLHttpRequest(); var ticket = null;
            xhr.addEventListener('load', function(r) { counters_request_ended(ticket, { status: xhr.status });
              if(xhr.status == 200 && !is_web_page(xhr.getResponseHeader('Content-Type'))) { fetched_bytes = (xhr.response && typeof xhr.response.size === 'number') ? xhr.response.size : null;
                contentGrabbers.read_file(xhr.response).then(function(s) {
                  xhr_resolve({
                    url: url,
                    type: type,
                    content_type: xhr.getResponseHeader('Content-Type'),
                    data_uri: s.target.result
                  });
                }, function() {
                  xhr_reject({cors: true, error: 'URL processing failed'});
                });
              } else {
                console.log("LINGOLINQ: CORS request probably failed");
                xhr_reject({cors: true, error: 'URL lookup failed with ' + xhr.status});
              }
            });
            xhr.addEventListener('error', function(e) { counters_request_ended(ticket, { status: 0 });
              xhr_reject({e:e, cors: true, error: 'URL lookup error'});
            });
            xhr.addEventListener('abort', function() { counters_request_ended(ticket, { failure: 'other' }); xhr_reject({cors: true, error: 'URL lookup aborted'}); }); xhr.addEventListener('timeout', function() { counters_request_ended(ticket, { failure: 'timeout' }); xhr_reject({cors: true, error: 'URL lookup timeout'}); });
//            console.log("trying CORS request for " + url);
            // Adding the query parameter because I suspect that if a URL has already
            // been retrieved by the browser, it's not sending CORS headers on the
            // follow-up request, maybe?
            xhr.url = url;
            // TODO: xhr.open('GET', encodeURI(url) + (url.match(/\?/) ? '&' : '?') + "cr=1");
            xhr.open('GET', url + (url.match(/\?/) ? '&' : '?') + "cr=1");
            xhr.responseType = 'blob'; xhr.timeout = 45000; // the limit the second copy has (utils/persistence.js)
            ticket = counters_request_started(count_token); xhr.send(null);
          }); }; return is_server_picture(url) ? through_server(_this, server_slots(capabilities), ask) : ask();
        });
      }

      var fallback = lookup.then(null, function(res) {
        if(res && res.error && res.cors) {
          console.error("CORS request error: " + res.error);
        }
        var external_proxy = RSVP.reject();
        if(window.symbol_proxy_key) {
          external_proxy = _this.ajax('https://www.opensymbols.org/api/v1/symbols/proxy?url=' + encodeURIComponent(url) + '&access_token=' + window.symbol_proxy_key, {type: 'GET'}).then(function(data) { fetched_bytes = (data && typeof data.data === 'string') ? base64_bytes(data.data) : null; // item 0.1: counted like the app's own proxy below (review of #1371)
            var object = {
              url: url,
              type: type,
              content_type: data.content_type,
              data_uri: data.data
            };
            return RSVP.resolve(object);
          });
        }
        return external_proxy.then(null, function() {
          return through_server(_this, server_slots(capabilities), function() { return _this.ajax('/api/v1/search/proxy?url=' + encodeURIComponent(url), {type: 'GET'}); }).then(function(data) { fetched_bytes = (data && typeof data.data === 'string') ? base64_bytes(data.data) : null; // item 0.1: the decoded size of the proxy's base64 answer
            var object = {
              url: url,
              type: type,
              content_type: data.content_type,
              data_uri: data.data
            };
            return RSVP.resolve(object);
          }, function(xhr) {
            reject(Object.assign({error: "URL lookup failed during proxy for " + url}, failure_cause(xhr))); // only the status and offline flag (utils/board_content_retry.js)
          });
        });
      });

      var decrypt = fallback.then(function(object) {
        if(encryption_settings && (object.content_type || '').match(/json/)) {
          var str = object.data_uri && object.data_uri.match(/,/) && atob(object.data_uri.split(/,/)[1]);
          if(str && str.match(/^aes256-/)) {
            // if it's encrypted, decrypt it and keep only the parsed list
            // before continuing
            return _this.decrypt_json(str, encryption_settings).then(function(res) {
              parsed_json_payload = res;
              object.json_payload = res;
              // Saved once (#1221): neither the encrypted original nor a re-encoded
              // base64 copy of the same list is kept (a 1.73 MB list made a 4.2 MB
              // row). Every reader returns json_payload first (find_url, find_json,
              // store_json); JSON that is not encrypted still keeps its data URI.
              // Rows saved before this change keep both until they are replaced.
              object.data_uri = null;
              return object;
            });
          } else {
            return object;
          }
        } else {
          return object;
        }
      });

      var size_image = decrypt.then(function(object) {
        // don't resize already-saved images, non-images, or required-to-be-big images
        if(object.persisted || type != 'image' || capabilities.system != "Android" || keep_big) {
          return object;
        } else {
          return contentGrabbers.pictureGrabber.size_image(object.url, 50).then(function(res) {
            if(res.url && res.url.match(/^data/)) {
              object.data_uri = res.url;
              object.content_type = (res.url.split(/:/)[1] || "").split(/;/)[0] || "image/png";
            }
            return object;
          }, function() {
            return RSVP.resolve(object);
          });
        }
      });

      size_image.then(function(object) {
        // remember: persisted objects will not have a data_uri attribute, so this will be skipped for them
        if(_this.get('local_system.available') && _this.get('local_system.allowed') && _this.stashes && _this.stashes.get && _this.stashes.get('auth_settings')) {
          // Encrypted extra_data JSON (button sets, etc.): IndexedDB dataCache
          // is sufficient. FileSystem writes for large JSON blobs often fail
          // (quota / Chrome PERSISTENT FS limits); readers take json_payload, else data_uri.
          if(type == 'json' && (object.data_uri || object.json_payload)) {
            if(!object.persisted) {
              object.persisted = true;
              object.url = url_id;
            }
            return _this.store('dataCache', object, object.url).then(function() {
              return object;
            });
          }
          if(object.data_uri) {
            var local_system_filename = object.local_filename;
            if(!local_system_filename) {
              var file_code = 0;
              for(var idx = 0; idx < url.length; idx++) { file_code = file_code + url.charCodeAt(idx); }
              var pieces = url.split(/\?/)[0].split(/\//);
              var extension = contentGrabbers.file_type_extensions[object.content_type];
              if(!extension) {
                if(object.content_type.match(/^image\//) || object.content_type.match(/^audio\//)) {
                  extension = "." + object.content_type.split(/\//)[1].split(/\+/)[0];
                }
              }
              var url_extension = pieces[pieces.length - 1].split(/\./).pop();
              if(!extension && url_extension) {
                extension = "." + url_extension;
              }
              // Strip escape characters before saving
              var url_piece = decodeURIComponent(pieces.pop());
              // Sanitize to avoid illegal filesystem path characters (for native/cordova storage)
              // Replace path separators and other invalid characters with underscores
              url_piece = url_piece.replace(/[\/\\:*?"<>|]/g, '_');
              // Collapse whitespace into underscores
              url_piece = url_piece.replace(/\s+/g, '_');
              if(url_piece.length > 20) {
                url_piece = url_piece.substring(0, 20);
              }
              extension = extension || ".png";
              local_system_filename = (file_code % 10000).toString() + "0000." + url_piece + "." + file_code.toString() + "-" + url_fingerprint(url) + extension; // the fingerprint tells apart two addresses the rest cannot (utils/picture_downloads.js)
            }
            var svg = null;
            if(object.data_uri.match(/svg/)) {
              try {
                svg = atob(object.data_uri.split(/,/)[1]);
                if((svg.match(/<svg/) || []).length > 1) { console.error('data_uri had double-content'); }
              } catch(e) { }
            }
            return new RSVP.Promise(function(write_resolve, write_reject) {
              var blob = contentGrabbers.data_uri_to_blob(object.data_uri);
              if(svg && blob.size > svg.length) { console.error('blob generation caused double-content'); }
              // For some reason, writing to an existing file that is larger than what
              // is to be written doesn't properly end the file at the shorter point. Maybe I'm doing something wrong?
              var then_write = function() {
                // We remove escapable characters (i.e. %20) from the filename before saving to prevent iOS issues
                capabilities.storage.write_file(type, local_system_filename, blob).then(function(res) {
                  object.data_uri = null;
                  object.local_filename = local_system_filename;
                  object.local_url = res;
                  object.persisted = true;
                  object.url = url_id;
                  write_resolve(_this.store('dataCache', object, object.url));
                }, function(err) { write_reject(err); });
              };
              // this is a promise-lite, to it can't handle reframing rejects into resolves
              capabilities.storage.remove_file(type, local_system_filename).then(then_write, then_write);
            });
          } else {
            return object;
          }
        } else {
          if(!object.persisted) {
            object.persisted = true;
            object.url = url_id;
            return _this.store('dataCache', object, object.url);
          } else {
            return object;
          }
        }
      }).then(function(object) {
        if(fetched_bytes !== null) { counters_media_saved(count_token, type, fetched_bytes); } _this.url_cache = _this.url_cache || {}; // item 0.1: pictures and sounds only, after the device write (utils/sync_counters.js)
        _this.url_uncache = _this.url_uncache || {};
        if(object.local_url) {
          var local_url = capabilities.storage.fix_url(object.local_url, type == 'image');
          _this.url_cache[url_id] = local_url;
          _this.url_uncache[url_id] = false;
          resolve(object);
        } else {
          _this.url_uncache[url_id] = true;
          resolve(object);
        }
      }, function(err) {
        _this.url_uncache = _this.url_uncache || {};
        _this.url_uncache[url_id] = true;
        if(type == 'json' && parsed_json_payload) {
          _this.url_cache = _this.url_cache || {};
          _this.url_cache[url_id] = null;
          resolve({url: url_id, type: 'json', json_payload: parsed_json_payload});
          return;
        }
        var error = {error: "saving to data cache failed for " + url_id};
        if(err && err.name == "QuotaExceededError") {
          capabilities.storage.already_limited_size = true;
          if(_this.stashes && _this.stashes.persist) {
            _this.stashes.persist('allow_local_filesystem_request', false);
          }
          _this.url_cache = _this.url_cache || {};
          _this.url_cache[url_id] = null;
          error.quota_maxed = true;
          _this.set('local_system.allowed', false);
        } else if(err && (err.error == 'rejected' || err.error == 'already_rejected')) {
          // UI feedback sounds (beep, click, etc.) are optional; don't disable the
          // whole local cache path when filesystem quota is denied on a small mp3.
          if(type != 'sound') {
            capabilities.storage.already_limited_size = true;
            if(_this.stashes && _this.stashes.persist) {
              _this.stashes.persist('allow_local_filesystem_request', false);
            }
            _this.url_cache = _this.url_cache || {};
            _this.url_cache[url_id] = null;
            error.quota_maxed = true;
            _this.set('local_system.allowed', false);
          }
        }
        reject(error);
      });
    });
  },
  // TEMPORARILY COMMENTED OUT TO TEST IF THIS IS CAUSING THE ERROR
  /*
  enable_wakelock: observer('syncing', function() {
    try {
      // Guard: check this before assigning to _this
      if(!this || typeof this !== 'object') {
        console.warn('enable_wakelock observer: this is invalid', this);
        return;
      }
      var _this = this;
      if(typeof _this.get !== 'function') {
        return;
      }
      if(_this.get('syncing')) {
        capabilities.wakelock('sync', true);
      } else {
        capabilities.wakelock('sync', false);
      }
    } catch(e) {
      console.warn('Error in enable_wakelock observer:', e);
    }
  }),
  */
  syncing: computed('sync_status', {
    set: function(key, value) {
      // Ember 5 forbids set() on a computed lacking a setter. Tests and
      // legacy callers assign `syncing` directly; reflect it into the
      // backing `sync_status` (which the real sync flow drives) so the
      // getter stays consistent.
      if(value) {
        this.set('sync_status', 'syncing');
      } else if(this.get('sync_status') == 'syncing') {
        this.set('sync_status', null);
      }
      return !!value;
    },
    get: function() {
    // Defensive: wrap entire function to catch any errors
    var _vb = (window.LingoLinq || {}).verboseDebug;
    try {
      var computedStack = new Error().stack;
      if (_vb) {
        console.log('[PERSISTENCE COMPUTED] syncing() called', {
          this: this,
          thisType: typeof this,
          hasGet: typeof (this && this.get),
          stack: computedStack.split('\n').slice(0, 10).join('\n')
        });
      }
      // Check this at the very start, before any operations
      if(typeof this === 'undefined' || this === null) {
        if (_vb) { console.warn('[PERSISTENCE COMPUTED] syncing: this is undefined/null'); }
        return false;
      }
      var _this = this;
      // Double-check _this is valid before using it
      if(!_this || typeof _this !== 'object') {
        if (_vb) { console.warn('[PERSISTENCE COMPUTED] syncing: this is invalid, trying window.persistence'); }
        _this = window.persistence;
        if(!_this || typeof _this !== 'object') {
          if (_vb) { console.warn('[PERSISTENCE COMPUTED] syncing: window.persistence also invalid'); }
          return false;
        }
      }
      // Check if get method exists before calling it
      if(typeof _this.get !== 'function') {
        if (_vb) {
          console.error('[PERSISTENCE COMPUTED] syncing: _this.get is not a function!', {
            _this: _this,
            _thisType: typeof _this,
            hasGet: typeof _this.get,
            getValue: _this.get
          });
        }
        return false;
      }
      // Safely get sync_status
      var syncStatus = _this.get('sync_status');
      var result = syncStatus == 'syncing';
      if (_vb) { console.log('[PERSISTENCE COMPUTED] syncing: result', result, 'syncStatus:', syncStatus); }
      return result;
    } catch(e) {
      if (_vb) { console.error('[PERSISTENCE COMPUTED] ERROR in syncing computed:', e, e.stack); }
      return false;
    }
    }
  }),
  sync_failed: computed('sync_status', function() {
    try {
      if(typeof this === 'undefined' || this === null) {
        return false;
      }
      var _this = this;
      if(!_this || typeof _this !== 'object') {
        _this = window.persistence;
        if(!_this || typeof _this !== 'object') {
          return false;
        }
      }
      if(typeof _this.get !== 'function') {
        return false;
      }
      var syncStatus = _this.get('sync_status');
      return syncStatus == 'failed';
    } catch(e) {
      console.error('[PERSISTENCE DEBUG] ERROR in sync_failed computed:', e);
      return false;
    }
  }),
  sync_succeeded: computed('sync_status', function() {
    try {
      if(typeof this === 'undefined' || this === null) {
        return false;
      }
      var _this = this;
      if(!_this || typeof _this !== 'object') {
        _this = window.persistence;
        if(!_this || typeof _this !== 'object') {
          return false;
        }
      }
      if(typeof _this.get !== 'function') {
        return false;
      }
      var syncStatus = _this.get('sync_status');
      return syncStatus == 'succeeded';
    } catch(e) {
      return false;
    }
  }),
  sync_finished: computed('sync_status', function() {
    try {
      if(typeof this === 'undefined' || this === null) {
        return false;
      }
      var _this = this;
      if(!_this || typeof _this !== 'object') {
        _this = window.persistence;
        if(!_this || typeof _this !== 'object') {
          return false;
        }
      }
      if(typeof _this.get !== 'function') {
        return false;
      }
      var syncStatus = _this.get('sync_status');
      return syncStatus == 'finished';
    } catch(e) {
      return false;
    }
  }),
  update_sync_progress: function() {
    var progresses = (this.get('sync_progress') || {}).progress_for || {};
    var visited = 0;
    var to_visit = 0;
    var errors = []; var parked = 0; var parked_content = 0; // boards waiting to be tried again (utils/board_retry.js): the drawer's "waiting for a better connection"
    for(var idx in progresses) {
      visited = visited + progresses[idx].visited;
      to_visit = to_visit + progresses[idx].to_visit;
      errors = errors.concat(progresses[idx].board_errors || []); parked = parked + (progresses[idx].parked || 0); parked_content = parked_content + (progresses[idx].parked_content || 0);
    }
    if(this.get('sync_progress')) {
      this.set('sync_progress.visited', visited); this.set('sync_progress.parked', parked); this.set('sync_progress.parked_content', parked_content);
      this.set('sync_progress.to_visit', to_visit);
      this.set('sync_progress.total', to_visit + visited);
      this.set('sync_progress.errored', errors.length);
      this.set('sync_progress.errors', errors);
    }
  },
  cancel_sync: function() {
    if(this.get('sync_progress')) {
      this.set('sync_progress.canceled', true); wake_parked(this.get('sync_progress')); // a thread waiting to retry a board resumes now and stops (utils/board_retry.js)
    }
  },
  time_promise: time_promise,
  sync: function(user_id, force, ignore_supervisees, sync_reason) {
    var _this_sync = this;
    if(!window.lingoLinqExtras || !window.lingoLinqExtras.ready) {
      return new RSVP.Promise(function(wait_resolve, wait_reject) {
        if(lingoLinqExtras && lingoLinqExtras.advance && lingoLinqExtras.advance.watch) {
          lingoLinqExtras.advance.watch('all', function() {
            wait_resolve(_this_sync.sync(user_id, force, ignore_supervisees, sync_reason));
          });
        } else {
          wait_reject({error: "extras not available"});
        }
      });
    }

    sync_reason = sync_reason || 'manual_sync';
    if(sync_reason == 'manual_sync') {
      // When manual sync is triggered, assume a file storage
      // permission check is allowed
      capabilities.storage.already_limited_size = false;
      if(this.stashes && this.stashes.persist) {
        this.stashes.persist('allow_local_filesystem_request', true);
      }
    }

    console.log('syncing for ' + user_id);
    var user_name = user_id;
    var eventuallies = [];
    if(this.get('online') && !ignore_supervisees && !sync_reason.match(/supervisee/) && !LingoLinq.sync_testing) {
      var _this = this;
      eventuallies.push(function() {
        if(_this.stashes && _this.stashes.push_log) {
          _this.stashes.push_log();
        }
      });
      eventuallies.push(function() {
        if(_this.stashes && _this.stashes.track_daily_use) {
          _this.stashes.track_daily_use();
        }
      });
    }
    var sync_id = this.get('sync_progress.sync_id');
    if(!ignore_supervisees || !sync_id || this.get('sync_status.canceled')) {
      sync_id = "sync_for::" + user_name + "::" + (new Date()).getTime() + "::" + Math.random();
    }
    var absorbed = !ignore_supervisees && this.get('sync_progress.sync_id') && this.get('sync_progress.sync_id') !== sync_id; this._this_call_sync_id = sync_id; if(!ignore_supervisees && !absorbed) { this._active_root_sync_id = sync_id; } this.set('last_sync_event_at', (new Date()).getTime()); // a root sync requested while another runs does not run (check_first skips its steps); it must not take over the running sync's id, or a cancel of that sync leaves the status at 'syncing' (final review of #1268)

    var status_user = this.get('sync_progress.root_user') || user_id; if(this.sync_status_is_for_signed_in_user(status_user)) { this.set('sync_status', 'syncing'); } var writes_before = failed_write_count(this); // writes that fail during this sync end it as failed (utils/storage_failures.js). A root sync for someone else must not set this, or the notice and drawer report their sync as yours (#1230).
    var synced_boards = [];
    // TODO: this could move to bg.js, that way it can run in the background
    // even if the app itself isn't running. whaaaat?! yeah.

    var sync_promise = new RSVP.Promise(function(sync_resolve, sync_reject) {
      if(!_this_sync.get('sync_progress.root_user')) {
        _this_sync.set('sync_progress', {
          root_user: user_id,
          sync_id: sync_id, started_at: (new Date()).getTime(), // when this sync started (utils/sync_board_fallback.js copy_from_this_sync)
          progress_for: {
          }
        }); begin_counters(sync_id, _this_sync.get('sync_progress.started_at')); // item 0.1 (utils/sync_counters.js)
      }

      if(!user_id) {
        sync_reject({error: "failed to retrieve user, missing id"});
      }


      var check_first = function(callback) {
        if(!_this_sync.get('sync_progress') || _this_sync.get('sync_progress.canceled') || _this_sync.get('sync_progress.sync_id') != sync_id) {
          return function() {
            return RSVP.resolve();
          };
        } else {
          return callback;
        }
      };

      var check_db = RSVP.resolve();
      if(capabilities.dbman.db_type == 'sqlite_plugin' && !sync_reason.match(/supervisee/)) {
        // Test if the local storage connection is live and, if not, reset
        check_db = new RSVP.Promise(function(res, rej) {
          var sql_caught_up = false;
          capabilities.dbman.db.executeSql('SELECT * FROM board LIMIT 1', function(r) {
            res();
            sql_caught_up = true;
          }, function(e) {
            res();
            sql_caught_up = true;
          });
          setTimeout(function() {
            if(!sql_caught_up) {
              console.log("Local DB Transactions Flushed");
              capabilities.dbman.db.abortAllPendingTransactions();
            }
            res();
          }, 1000);
        });
      }

      // Prime the caches again, only do a hard prime if manually-triggered
      var prime_caches = check_db;
      if(!ignore_supervisees && !sync_reason.match(/supervisee/)) {
        prime_caches = check_db.then(check_first(function() {
          return _this_sync.time_promise(_this_sync.prime_caches(sync_reason == 'manual_sync').then(null, function() { return RSVP.resolve(); }), "priming caches");
        }));
      }


      var find_user = prime_caches.then(check_first(function() {
        return LingoLinq.store.findRecord('user', user_id).then(function(user) {
          if(sync_reason.match(/supervisee/)) {
            // already reloaded in sync_supervisees
            return user;
          } else {
            return _this_sync.time_promise(user.reload(), 'reloading root user', USER_RELOAD_MS).then(null, function(reloadErr) { // utils/sync_board_fallback.js
              sync_reject({error: "failed to retrieve user details", network: sync_error_is_network(reloadErr)});
            });
          }
        }, function(findErr) {
          sync_reject({error: "failed to retrieve user details", network: sync_error_is_network(findErr)});
        });
      }));

      // cache images used for keyboard spelling to work offline
      if(!ignore_supervisees && !LingoLinq.sync_testing) {
        eventuallies.push(function() {
          _this_sync.store_url('https://opensymbols.s3.amazonaws.com/libraries/mulberry/pencil%20and%20paper%202.svg', 'image', false, false).then(null, function() { });
          _this_sync.store_url('https://opensymbols.s3.amazonaws.com/libraries/mulberry/paper.svg', 'image', false, false).then(null, function() { });
          _this_sync.store_url('/images/lingolinq-board-icon.png', 'image', false, false).then(null, function() { });
          _this_sync.store_url('https://d18vdu4p71yql0.cloudfront.net/libraries/twemoji/274c.svg', 'image', false, false).then(null, function() { });
          _this_sync.store_url('https://opensymbols.s3.amazonaws.com/libraries/noun-project/Home-c167425c69.svg', 'image', false, false).then(null, function() { });
        });
      }

      if(window.app_state && !ignore_supervisees && !LingoLinq.sync_testing) {
        eventuallies.push(function() {
          window.app_state.check_free_space().then(function(res) {
            if(res && res.too_little) {
              modal.error(i18n.t('too_little_free_space', "Your device is almost out of free space, you may need to delete some data to make room for LingoLinq"));
            }
          }, function() { });
        });
      }

      var next_eventually = function() {
        check_first(function() {
          var eventually = eventuallies.shift();
          if(eventually) {
            eventually();
            runLater(function() {
              next_eventually();
            }, 5000);
          }
        })();
      };
      next_eventually();

      var confirm_quota_for_user = _this_sync.time_promise(find_user.then(check_first(function(user) {
        if(user && !ignore_supervisees) {
          _this_sync.set('online', true);
          if(user.get('preferences.skip_supervisee_sync')) {
            ignore_supervisees = true;
          }
          user_name = user.get('user_name') || user_id;
          if(_this_sync.get('local_system.available') && user.get('preferences.home_board') &&
                    !_this_sync.get('local_system.allowed') && _this_sync.get('local_system.requires_confirmation') &&
                    _this_sync.stashes && _this_sync.stashes.get && _this_sync.stashes.get('allow_local_filesystem_request')) {
            return new RSVP.Promise(function(check_resolve, check_reject) {
              capabilities.storage.root_entry().then(function() {
                _this_sync.set('local_system.allowed', true);
                check_resolve(user);
              }, function() {
                _this_sync.set('local_system.available', false);
                _this_sync.set('local_system.allowed', false);
                check_resolve(user);
              });
            });
          }
        }
        return user;
      })), "confirming quota");

      // Ensure the image filename cache is up-to-date
      var prime_image_cache = _this_sync.time_promise(confirm_quota_for_user.then(check_first(function(user) {
        if(!ignore_supervisees && _this_sync.get('local_system.available') !== false) { // no file storage (Safari): nothing to list, and listing rejects
          return capabilities.storage.list_files('image').then(function(images) {
            _this_sync.image_filename_cache = {};
            images.forEach(function(image) {
              _this_sync.image_filename_cache[image] = true;
            });
            return user;
          });
        } else {
          return user;
        }
      })), "re-priming image cache");

      prime_image_cache.then(check_first(function(user) {
        if(_this_sync.sync_signed_out(sync_id)) { return RSVP.reject({error: 'canceled'}); } if(user) { // a sync stopped at sign-out goes no further: the steps below would read the next person's sync_progress (stop_sync_for_sign_out)
          var old_user_id = user_id;
          user_id = user.get('id');
          if(!_this_sync.get('sync_progress.root_user') || _this_sync.get('sync_progress.root_user') == old_user_id) {
            _this_sync.set('sync_progress', {
              root_user: user.get('id'),
              sync_id: _this_sync.get('sync_progress.sync_id'), canceled: _this_sync.get('sync_progress.canceled'), started_at: _this_sync.get('sync_progress.started_at') || (new Date()).getTime(), // a cancel pressed while caches primed must reach the board walk, and the start time stays the sync's own
              progress_for: {
              }
            });
          }
        }
        // Phased board sync (owned + public roots) handled in sync_boards
        // when background_board_prefetch is enabled.

        var sync_log = [];

        var sync_promises = []; var supervisee_snapshot = (user && !ignore_supervisees && user.get('supervisees') && _this_sync.get('sync_progress.root_user') == user_id) ? (function(tok) { return snapshot_for_sync(_this_sync.get('sync_progress'), user, function(url, opts) { return _this_sync.ajax(url, opts); }, function() { counters_note_failure(tok, 'supervisee'); }); })(counters_token(_this_sync)) : null; // #1606: the whole caseload, read once for step 4 and the revocation decision (utils/supervisee_snapshot.js)

        // Step 0: If extras isn't ready then there's nothing else to do
        if(!window.lingoLinqExtras || !window.lingoLinqExtras.ready) {
          sync_promises.push(RSVP.reject({error: "extras not ready"}));
        }
        if(!capabilities.db) {
          sync_promises.push(RSVP.reject({error: "db not initialized"}));
        }

        // Step 0.5: Check for an invalidated token
        if(LingoLinq.session && !LingoLinq.session.get('invalid_token')) {
          if(_this_sync.get('sync_progress.root_user') == user_id) {
            LingoLinq.session.check_token(false);
            if(user.get('single_org.image_url')) {
              // Store org image url for header rendering
              _this_sync.store_url(user.get('single_org.image_url'), 'image', false, false).then(function() {
              }, function() {
              });
            }
          }
        }

        var spread_out = function(callback, name) {
          var step = LingoLinq.sync_testing ? 0 : 1500;
          spread_out.delay = (spread_out.delay || 0) + step;
          var delay = spread_out.delay;
          var promise = new RSVP.Promise(function(resolve, reject) {
            runLater(function() { // a step of a sync stopped at sign-out does not run either (stop_sync_for_sign_out)
              var p = ((_this_sync.get('sync_progress.sync_id') && _this_sync.get('sync_progress.sync_id') !== sync_id) || _this_sync.sync_signed_out(sync_id)) ? RSVP.resolve() : callback(); // a step of a sync that already ended (a failure settles at the first failed step) must not run under the next sync
              var userLabel = (user && typeof user.get === 'function') ? user.get('user_name') : user_id;
              promise.promise_name = (p.promise_name || promise.promise_name || 'unnamed') + " for " + userLabel;
              p.then(function(res) {
                resolve(res);
              }, function(err) {
                reject(err);
              })
            }, delay);
          });
          promise.promise_name = name + " for " + ((user && typeof user.get === 'function') ? user.get('user_name') : user_id);
          sync_promises.push(promise);
        };

        // Step 1: If online
        // if there are any pending transactions, save them one by one
        // (needs to also support s3 uploading for locally-saved images/sounds)
        // (needs to be smart about handling conflicts)
        // http://www.cs.tufts.edu/~nr/pubs/sync.pdf
        if(_this_sync.get('sync_progress.root_user') == user_id) {
          spread_out(function() {
            return _this_sync.time_promise(_this_sync.sync_changed(), "syncing changed");
          }, "syncing changed");
        }

        var importantIds = [];

        // Step 2: If online
        // get the latest user profile information and settings
        spread_out(function() {
          // Timed promised cannot call store_url() which gets queued
          // so it calls store_url_now instead
          return _this_sync.time_promise(_this_sync.sync_user(user, importantIds), "sync user data");
        }, "sync user data");

        // Step 3: If online
        // check if the board set has changed at all, and if so
        // (or force == true) pull it all down locally
        // (add to settings.importantIds list)
        // (also download through proxy any image data URIs needed for board set)
        // (this takes the longest, so start it right away - no spread_out)
        var get_local_revisions = _this_sync.find('settings', 'synced_full_set_revisions').then(function(res) {
          if(_this_sync.get('sync_progress') && !_this_sync.get('sync_progress.full_set_revisions')) {
            _this_sync.set('sync_progress.full_set_revisions', res);
          }
          return _this_sync.sync_boards(user, importantIds, synced_boards, force);
        }, function() {
          return _this_sync.sync_boards(user, importantIds, synced_boards, force);
        });
        get_local_revisions.promise_name = "syncing boards for " + user.get('user_name');
        sync_promises.push(get_local_revisions);
          

        // Step 4: If user has any supervisees, sync them as well
        if(user && user.get('supervisees') && !ignore_supervisees) {
          spread_out(function() {
            var res = RSVP.resolve(supervisee_snapshot).then(function(snap) { return _this_sync.sync_supervisees(user, force, snap ? snap.list : null, sync_id); }); // #1606: the snapshot's list, and this sync's id to start children under
            res.promise_name = "syncing supervisees";
            return res;
          }, "syncing supervisees");
        }

        // Step 5: Cache needed sound files
        if(!ignore_supervisees) {
          spread_out(function() {
            return _this_sync.time_promise(speecher.load_beep().then(null, function(err) {
              modal.warning(i18n.t('sound_sync_failed', "Sound effects failed to sync"));
              console.error("sound sync error", err);
              return RSVP.resolve();
            }), "syncing beep sounds");
          }, "syncing beep sounds");
        }

        // Step 6: Push stored logs
        if(!ignore_supervisees) {
          spread_out(function() {
            return _this_sync.time_promise(_this_sync.sync_logs(user), "pushing logs");
          }, "pushing logs");
        }

        // Step 7: Sync user tags
        spread_out(function() {
          return _this_sync.time_promise(_this_sync.sync_tags(user), "syncing tags");
        }, "syncing tags");

        // Step 8: Sync contacts
        spread_out(function() {
          return _this_sync.time_promise(_this_sync.sync_contacts(user), "syncing contacts", 2 * 60 * 1000);
        }, "syncing contacts");

        // reject on any errors
        var check_again = function() {
          if(!check_again.done) {
            sync_promises.forEach(function(p, idx) { p.promise_name = p.promise_name || ("unnamed " + idx + " for " + user.get('user_name')); });
            var pending = sync_promises.filter(function(p) {
              return p._state != 1 && p._state != 2;
            }).map(function(p) { return p.promise_name });
            console.log("Sync waiting on", pending);
            if (!LingoLinq.sync_testing) {
              runLater(check_again, 5000);
            }
          }
        };
        RSVP.all_wait(sync_promises).then(function() {
          check_again.done = true;
          // Step 4: If online
          // store the list ids to settings.importantIds so they don't get expired
          // even after being offline for a long time. Also store lastSync somewhere
          // that's easy to get to (localStorage much?) for use in the interface.
          if(!_this_sync.sync_signed_out(sync_id)) { persistence.important_ids = Utils.uniq(importantIds, function(i) { return i; }); } // a sync stopped at sign-out keeps nothing (stop_sync_for_sign_out)
          (_this_sync.sync_signed_out(sync_id) ? RSVP.resolve() : _this_sync.store('settings', {ids: persistence.important_ids}, 'importantIds')).then(function(r) {
            _this_sync.refresh_after_eventual_stores();
            sync_resolve(sync_log);
          }, function() {
            _this_sync.refresh_after_eventual_stores();
            sync_reject.apply(null, arguments);
          });
        }, function() {
          check_again.done = true;
          _this_sync.refresh_after_eventual_stores();
          sync_reject.apply(null, arguments);
        });
        if (!LingoLinq.sync_testing) {
          runLater(check_again, 5000);
        }
      })).then(null, function() {
        _this_sync.refresh_after_eventual_stores();
        sync_reject.apply(null, arguments);
      });

    }).then(function() {
      // make a list of all buttons in the set so we can figure out the button
      // sequence needed to get from A to B
      var track_buttons = _this_sync.sync_buttons(synced_boards);

      var complete_sync = track_buttons.then(function() { return _this_sync.sync_signed_out(sync_id) ? RSVP.resolve() : _this_sync.await_sync_writes(user_id); }).then(function() { // the result waits for the boards' queued writes (await_sync_writes, last reopen below; #1341)
        var last_sync = (new Date()).getTime() / 1000;
        if(_this_sync.get('sync_progress.root_user') == user_id && !_this_sync.sync_signed_out(sync_id) && !_this_sync.end_canceled_sync(sync_id, user_id, user_name, force, writes_before)) { // a sync stopped at sign-out records nothing (stop_sync_for_sign_out); a cancelled sync whose walk resolved ends as cancelled, before anything below moves the stamps or the clock
          var sync_stamps = _this_sync.get('sync_progress.sync_stamps'); var board_roots = _this_sync.get('sync_progress.board_roots') || {}; var answered = answered_refs(_this_sync.get('sync_progress')); // answered: boards the server really answered for (utils/sync_board_fallback.js note_answered); // which board each one was reached from, for Sync Details (utils/sync_rollup.js)
          var statuses = _this_sync.get('sync_progress.board_statuses') || [];
          if(_this_sync.get('sync_progress.last_sync_stamp')) {
            _this_sync.set('last_sync_stamp', _this_sync.get('sync_progress.last_sync_stamp'));
          }
          var errors = _this_sync.get('sync_progress.errors') || []; boardRevocation.finish_sync(_this_sync, user_id, errors);
          errors.forEach(function(error) {
            if(error.board_key || error.board_id) {
              var status = statuses.find(function(s) { return (s.key && s.key == error.board_key); });
              if(status) {
                status.error = error.error; if(error.content) { status.content = true; } else { delete status.content; } if(error.refused) { status.refused = true; } else { delete status.refused; } // utils/sync_rollup.js content_error; refused: the walk's failure branch
              } else {
                statuses.push({
                  id: error.board_id || error.board_key,
                  key: error.board_key || error.board_id,
                  error: error.error, ...(error.content ? { content: true } : {}), ...(error.refused ? { refused: true } : {})
                });
              }
            }
          });
          _this_sync.set('sync_progress', null);
          var sync_message = null;
          var storage_failed = end_sync_if_storage_failed(_this_sync, writes_before, _this_sync.sync_status_is_for_signed_in_user(user_id)); if(storage_failed) { sync_message = storage_failed; } else if(errors.length > 0) {
            if(_this_sync.sync_status_is_for_signed_in_user(user_id)) { _this_sync.set('sync_status', 'finished'); }
            if(_this_sync.stashes && _this_sync.stashes.persist && _this_sync.sync_status_is_for_signed_in_user(user_id)) {
              _this_sync.stashes.persist('last_sync_status', 'finished');
            }
            _this_sync.set('sync_errors', errors.length);
            sync_message = i18n.t('finished_with_errors', "Finished syncing %{user_id} with %{n} error(s)", {user_id: user_name, n: errors.length});
          } else {
            if(_this_sync.sync_status_is_for_signed_in_user(user_id)) { _this_sync.set('sync_status', 'succeeded'); }
            if(_this_sync.stashes && _this_sync.stashes.persist && _this_sync.sync_status_is_for_signed_in_user(user_id)) {
              _this_sync.stashes.persist('last_sync_status', 'succeeded');
            }
            sync_message = i18n.t('finised_without_errors', "Finished syncing %{user_id} without errors", {user_id: user_name});
          }
          console.log('synced!');
          (storage_failed ? RSVP.resolve({last_sync: last_sync, stamps: _this_sync.get('sync_stamps')}) : _this_sync.store('settings', {last_sync: last_sync, stamps: sync_stamps}, 'lastSync')).then(function(res) { // after failed writes the stamps stay, so the next sync saves those boards again; the time moves on only once a sync has finished (sync_clock_advances_on_failure)
            _this_sync.set('last_sync_event_at', (new Date()).getTime());
            _this_sync.set('sync_stamps', res.stamps);
            if(!storage_failed || _this_sync.sync_clock_advances_on_failure()) { _this_sync.set('last_sync_at', res.last_sync); }
          }, function() {
            debugger;
          });
          var log = [].concat(_this_sync.get('sync_log') || []);
          log.push({
            user_id: user_name,
            reason: sync_reason,
            manual: force,
            issues: errors.length > 0, errored: storage_failed ? true : undefined, storage_failed: storage_failed ? true : undefined, answered: answered.length ? answered : undefined, // answered: read by the offline list (utils/offline_board_list.js); // the boards' writes failed: it did not finish (Sync Details, utils/sync_log_store.js partial_result)
            finished: new Date(),
            statuses: statuses, roots: board_roots, counters: finish_counters(sync_id, { storage_failures: failed_write_count(_this_sync) - writes_before }) || undefined, // item 0.1 (utils/sync_counters.js)
            summary: sync_message
          });
          _this_sync.set('sync_log', record_sync_log(_this_sync, log)); // newest 5, saved for the owner (utils/sync_log_store.js)
          _this_sync.set('sync_log_rand', Math.random());
        }
        return RSVP.resolve(last_sync);
      });
      return complete_sync;
    }, function(err) {
      if(_this_sync.get('sync_progress.root_user') == user_id && !_this_sync.sync_signed_out(sync_id)) { // a sync stopped at sign-out records nothing (stop_sync_for_sign_out)
        var statuses = confirmed_statuses(_this_sync.get('sync_progress.board_statuses') || [], _this_sync.get('sync_progress')); // a download not finished at the stop is not saved (utils/sync_rollup.js)
        var stamps = _this_sync.get('sync_progress.sync_stamps'); var stopped_roots = _this_sync.get('sync_progress.board_roots') || {}; var stopped_errors = live_board_errors(_this_sync.get('sync_progress')); // kept in its log entry, for Sync Details' cards after a stop
        _this_sync.set('sync_progress', null);
        if(_this_sync._canceled_sync_id === sync_id) { if(_this_sync._active_root_sync_id === sync_id && _this_sync.sync_status_is_for_signed_in_user(user_id)) { _this_sync.set('sync_status', null); } } else if(_this_sync.sync_status_is_for_signed_in_user(user_id)) { _this_sync.set('sync_status', 'failed'); }
        // if last sync attempt ended in failure and this attempt also
        // failed, then set last_sync_at to prevent repeated attempts to sync. Someone else's failure must not move this person's clock (#1230).
        if(_this_sync._canceled_sync_id !== sync_id && _this_sync.sync_status_is_for_signed_in_user(user_id) && _this_sync.stashes.get('last_sync_status') == 'failed' && _this_sync.sync_clock_advances_on_failure()) {
          var last_sync = (new Date()).getTime() / 1000;
          _this_sync.store('settings', {last_sync: last_sync, stamps: stamps}, 'lastSync').then(function(res) {
            _this_sync.set('last_sync_at', res.last_sync);
            _this_sync.set('sync_stamps', stamps);
          }, function() { });
        }
        if(_this_sync.stashes && _this_sync.stashes.persist && _this_sync._canceled_sync_id !== sync_id && _this_sync.sync_status_is_for_signed_in_user(user_id)) {
          _this_sync.stashes.persist('last_sync_status', 'failed');
        }
        if(_this_sync._canceled_sync_id !== sync_id && _this_sync.sync_status_is_for_signed_in_user(user_id)) { _this_sync.set('sync_status_error', capabilities.db ? null : i18n.t('device_storage_unavailable', "This device can't save boards right now. Try restarting the app.")); }
        if(err.board_unauthorized) {
          if(_this_sync._canceled_sync_id !== sync_id && _this_sync.sync_status_is_for_signed_in_user(user_id)) { _this_sync.set('sync_status_error', i18n.t('board_unauthorized', "One or more boards are private.")); }
        } else if(!_this_sync.get('online')) {
          if(_this_sync._canceled_sync_id !== sync_id && _this_sync.sync_status_is_for_signed_in_user(user_id)) { _this_sync.set('sync_status_error', i18n.t('online_required_to_sync', "Must be online to sync.")); }
        }
        var message = (err && err.error) || "unspecified sync error";
        statuses = Utils.uniq(statuses, function(s) { return s.id; });
        var log = [].concat(_this_sync.get('sync_log') || []);
        log.push({
          user_id: user_name,
          manual: force,
          errored: _this_sync._canceled_sync_id !== sync_id, canceled: _this_sync._canceled_sync_id === sync_id || undefined, storage_failed: writes_failed_since(_this_sync, writes_before) || undefined, // a board write failed: its written rows still show, and the failed board reads not saved (utils/sync_rollup.js confirmed_statuses; utils/sync_log_store.js partial_result) // a cancel that ended through this branch is still a cancel (docs/task-management/2026-11-15_persist-sync-log.md)
          finished: new Date(),
          counters: finish_counters(sync_id, { storage_failures: failed_write_count(_this_sync) - writes_before }) || undefined, statuses: with_errors(statuses, stopped_errors), roots: stopped_roots, confirmed: true, // grouped and with the failures it recorded, as the finished sync's entry (utils/sync_rollup.js); confirmed: its rows went through confirmed_statuses (utils/sync_log_store.js partial_result)
          summary: _this_sync._canceled_sync_id === sync_id ? i18n.t('sync_canceled_summary', "Sync canceled") : i18n.t('error_syncing_user', "Error syncing %{user_id}: ", {user_id: user_name}) + message
        });
        _this_sync.set('last_sync_event_at', (new Date()).getTime());
        _this_sync.set('sync_log', record_sync_log(_this_sync, log)); _this_sync.set('sync_log_rand', Math.random()); // utils/sync_log_store.js
        if(err && err.error && !_this_sync.sync_is_automatic()) {
          modal.error(err.error);
        }
        console.log(err);
      }
      return RSVP.reject(err);
    });
    this.set('sync_promise', sync_promise);
    return sync_promise;
  },
  sync_tags: function(user) {
    var store_image_promises = []; var _this = this; var started = Date.now(); // `this` is undefined in the callbacks below (ES module); `started`: utils/optional_picture.js picture_ms_left
    var queue_tags = new RSVP.Promise(function(resolve, reject) {
      var tag_ids = user.get('preferences.tag_ids') || [];
      var next_tag = function() {
        var tag_id = tag_ids.pop();
        if(tag_id) {
          LingoLinq.store.findRecord('tag', tag_id).then(function(tag) {
            if(tag.get('button.image_url') && !_this.store_url_quick_check(tag.get('button.image_url'), 'image')) { // a picture already on the device is not queued again (as sync_contacts)
              store_image_promises.push(_this.store_url(tag.get('button.image_url'), 'image', false, false));
              runLater(next_tag, 500);
            } else {
              runLater(next_tag, 500);
            }
          }, function(err) {
            runLater(next_tag, 500);
            // TODO: handle tag storage errors as warnings, not failures
          });
        } else {
          resolve();
        }
      };
      runLater(next_tag, 500);
    });
    return this.time_promise(queue_tags, "sync tags for " + user.get('user_name')).then(function() {
      return optional_picture(RSVP.all_wait(store_image_promises), _this.time_promise, picture_ms_left(started, _this.get('optional_picture_ms'))).then(null, function(err) { // tag pictures never hold "syncing tags" past its 30 s
        return RSVP.resolve([]);
      });
    });
  },
  sync_contacts: function(user) {
    var wait = RSVP.resolve(); var _this = this; var sync_id = this.get('sync_progress.sync_id'); // utils/optional_picture.js
    if(user.get('all_connections_promise')) {
      wait = this.time_promise(user.get('all_connections_promise'), "waiting for connections for " + user.get('user_name'));
    }
    var retrieve_list = wait.then(null, function() { return RSVP.resolve(); }).then(function() {
      var all_store_images = [];
      (user.get('supervisors') || []).forEach(function(sup) {
        if(LingoLinq.remote_url(sup.avatar_url) && !_this.store_url_quick_check(sup.avatar_url, 'image')) {
          all_store_images.push(optional_picture(_this.store_url(sup.avatar_url, 'image', false, false, sync_id), _this.time_promise, _this.get('optional_picture_ms')));
        }
      });
      (user.get('contacts') || []).forEach(function(contact) {
        if(LingoLinq.remote_url(contact.image_url) && !_this.store_url_quick_check(contact.image_url, 'image')) {
          all_store_images.push(optional_picture(_this.store_url(contact.image_url, 'image', false, false, sync_id), _this.time_promise, _this.get('optional_picture_ms')));
        }
      });
      return all_store_images;
    });
    return this.time_promise(retrieve_list, 'syncing contacts').then(function(list) {
      return RSVP.all_wait(list);
    });
  },
  sync_logs: function(user) { // Known defect, left unfixed on purpose (reviewed 2026-11-24); see the notes on the lines below.
    return this.time_promise(this.find('settings', 'bigLogs').then(function(res) { // No device can hold a 'settings'/'bigLogs' row. Its only creator, a stashes 'big_logs' observer removed in #490 (2026-07), never ran: nothing sets 'big_logs' (those setters were committed already commented out in 2017: services/stashes.js:921, utils/_stashes.js:807), and its first-row path called the misspelled RSVP.resvole, which throws. The copy of this function in utils/persistence.js also writes 'bigLogs', but only after finding a row.
      res = res || {};
      var fails = [];
      var log_promises = [];
      (res.logs || []).forEach(function(data) {
        var log = LingoLinq.store.createRecord('log', {
          events: data
        });
        log.cleanup();
        log_promises.push(log.save().then(null, function(err) {
          fails.push(data);
          return RSVP.reject({error: 'log failed to save'});
        }));
      });
      return RSVP.all_wait(log_promises).then(function() {
        return this.store('settings', {logs: []}, 'bigLogs'); // Defect: `this` is undefined in this callback, so this would throw. Unreachable: see the rejection handler below.
      }, function(err) {
        return this.store('settings', {logs: fails}, 'bigLogs'); // Same defect, same reason it never runs.
      });
    }, function(err) { // With no 'bigLogs' record, find_one rejects with "no record found" (utils/dbman.js:247 for IndexedDB, :275 for SQLite), so this step ends here with [].
      return RSVP.resolve([]);
    }), "syncing logs"); // A fix would change no behaviour and removing the step is a product decision; if anything writes 'bigLogs' again, fix the two calls above first.
  },
  sync_buttons: function(synced_boards) {
    return RSVP.resolve();
//     return new RSVP.Promise(function(buttons_resolve, buttons_reject) {
//       var buttons_in_sequence = [];
//       synced_boards.forEach(function(board) {
//         var images = board.get('local_images_with_license');
//         // TODO: add them in "proper" order, whatever that means
//         board.get('buttons').forEach(function(button) {
//           button.board_id = board.get('id');
//           if(button.load_board) {
//             button.load_board_id = button.load_board.id;
//           }
//           var image = images.find(function(i) { return i.get('id') == button.image_id; });
//           if(image) {
//             button.image = image.get('url');
//           }
//           // TODO: include the image here, if it makes things easier. Sync
//           // can be a more expensive process than find_button should be..
//           buttons_in_sequence.push(button);
//         });
//       });
//       this.store('settings', {list: buttons_in_sequence}, 'syncedButtons').then(function(res) {
//         buttons_resolve();
//       }, function() {
//         buttons_reject();
//       });
//     });
  },
  sync_supervisees: function(user, force, list, root_sync_id) { // #1606: walks `list` (the sync's caseload snapshot) when given, at most SUPERVISEE_SYNC_LIMIT at once (utils/supervisee_snapshot.js)
    var _this = this;
    var sync_id = root_sync_id || this.get('sync_progress.sync_id'); var supervisees = list || user.get('supervisees') || []; var still_running = function() { var progress = _this.get('sync_progress'); return !!(progress && (!sync_id || progress.sync_id === sync_id)); }; var canceled = function() { if(!_this.get('sync_progress.canceled')) { return false; } boardRevocation.note_failure(_this); return true; }; // a child starts only while the sync that asked for it runs: a child sync() with no progress makes itself the root (sync, sync_progress set when there is no root_user). A canceled sync settles nothing (note_failure) and starts no child: a child sync() started on canceled progress never settles (check_first), and a lookup queued before the cancel still runs (next_sync_action)
    return new RSVP.Promise(function(resolve, reject) {
      var supervisee_promises = [];
      var jobs = supervisees.map(function(supervisee) { return function() { if(!still_running() || canceled()) { return RSVP.resolve({}); }
        var find_supervisee = _this.queue_sync_action('find_supervisee', sync_id, function() {
          return LingoLinq.store.findRecord('user', supervisee.id);
        });
        var reload_supervisee = find_supervisee.then(function(record) {
          if(!record.get('fresh') || force) {
            return _this.time_promise(record.reload(), 'reload supervisor', 5000);
          } else {
            return record;
          }
        });

        var sync_supervisee = reload_supervisee.then(function(supervisee_user) {
          var permissions = supervisee_user.get('permissions');
          if(permissions && permissions.supervise) { if(!still_running() || canceled()) { return RSVP.resolve({}); }
            var stamp = (_this.get('sync_stamps') || {})[supervisee_user.get('id')];
            if(_this.get('sync_progress')) {
              var stamps = _this.get('sync_progress.sync_stamps') || {};
              stamps[supervisee_user.get('id')] = supervisee_user.get('sync_stamp');
              _this.set('sync_progress.sync_stamps', stamps);
            }

            if(stamp >= supervisee_user.get('sync_stamp')) {
              console.log('supervisee already synced to current: ' + supervisee.user_name + " " + supervisee.id);
              return _this.sync(supervisee.id, false, true, 'supervisee-synced');
            } else {
              console.log('syncing supervisee: ' + supervisee.user_name + " " + supervisee.id);
              return _this.sync(supervisee.id, force, true, 'supervisee');
            }

          } else {
            return RSVP.reject({error: "supervise permission missing"});
          }
        });
        var complete = sync_supervisee.then(null, function(err) {
          console.log(err);
          console.error("supervisee sync failed"); boardRevocation.note_failure(_this); counters_note_failure(counters_token(_this), 'supervisee'); // item 0.1: the sync log counts it (utils/sync_counters.js; item 1.9)
          modal.warning(i18n.t('supervisee_sync_failed', "Couldn't sync boards for supervisee \"" + supervisee.user_name + "\""));
          return RSVP.resolve({});
        });
        return complete; };
      }); supervisee_promises = start_limited(jobs, SUPERVISEE_SYNC_LIMIT);
      RSVP.all_wait(supervisee_promises).then(function() {
        resolve(supervisees);
      }, function() {
        reject.apply(null, arguments);
      });
    });
  },
  fetch_inbox: function(user, force) {
    var _this = this;
    return new RSVP.Promise(function(resolve, reject) {
      var url = '/api/v1/users/' + user.get('id') + '/alerts';
      var parse_before_resolve = function(object) {
        object = object || {};
        var alertList = object.alert;
        if (!alertList || !Array.isArray(alertList)) {
          alertList = [];
        }
        var clears = object.clears;
        if (!clears || !Array.isArray(clears)) {
          clears = [];
        }
        var alertIds = object.alerts;
        if (!alertIds || !Array.isArray(alertIds)) {
          alertIds = [];
        }
        clears.forEach(function(id) {
          var ref = alertList.find(function(a) { return a.id == id; });
          if(ref && !ref.cleared) { emberSet(ref, 'cleared', true); }
        });
        alertIds.forEach(function(id) {
          var ref = alertList.find(function(a) { return a.id == id; });
          if(ref && ref.unread) { emberSet(ref, 'unread', false); }
        });
        resolve(object);
      };
      var fallback = function() {
        _this.find('dataCache', url).then(function(data) {
          data.object.url = data.url;
          parse_before_resolve(data.object);
        }, function(err) {
          reject(err);
        });
      };
      if(force && force.persist) {
        var object = {
          url: url,
          type: 'json',
          content_type: 'json/object',
          object: force.persist
        };
        _this.find('dataCache', url).then(null, function() { RSVP.resolve({object: {}}); }).then(function(data) {
          if(data && data.object && data.object.clears) {
            object.object.clears = [...new Set((object.object.clears || []).concat(data.object.clears || []))];
          }
          if(data && data.object && data.object.alerts) {
            object.object.alerts = [...new Set((object.object.alerts || []).concat(data.object.alerts || []))];
          }
          _this.store('dataCache', object, object.url).then(function() {
            parse_before_resolve(object.object);
          }, function(err) { reject(err); });
        });
        return;
      }
      if(_this.get('online') || force) {
        var _this_find_url = _this;
        _this_find_url.ajax(url, {type: 'GET'}).then(function(res) {
          var object = {
            url: url,
            type: 'json',
            content_type: 'json/object',
            object: res
          };
          _this.find('dataCache', url).then(null, function() { RSVP.resolve({object: {}}); }).then(function(data) {
            if(data && data.object && data.object.clears) {
              object.object.clears = [...new Set((object.object.clears || []).concat(data.object.clears || []))];
            }
            if(data && data.object && data.object.alerts) {
              object.object.alerts = [...new Set((object.object.alerts || []).concat(data.object.alerts || []))];
            }
            _this.store('dataCache', object, object.url).then(function() {
              parse_before_resolve(object.object);
            }, function(err) { reject(err); });
          });
        }, function(err) {
          if(force) {
            reject(err);
          } else {
            fallback();
          }
        });
      } else {
        fallback();
      }
    });
  },
  board_lookup: function(id, safely_cached_boards, fresh_board_revisions, sync_id, allow_any_cached) {
    var _this = this;
    if(!_this.get('sync_progress') || _this.get('sync_progress.canceled') || (sync_id && sync_id !== true && sync_id != _this.get('sync_progress.sync_id'))) {
      return RSVP.reject({error: 'canceled'});
    }
    var lookups = _this.get('sync_progress.key_lookups');
    var board_statuses = _this.get('sync_progress.board_statuses');
    if(!lookups) {
      lookups = {};
      if(_this.get('sync_progress')) {
        _this.set('sync_progress.key_lookups', lookups);
      }
    }
    if(!board_statuses) {
      board_statuses = [];
      if(_this.get('sync_progress')) {
        _this.set('sync_progress.board_statuses', board_statuses);
      }
    }
    var lookup_id = id;
    if(lookups[id] && !lookups[id].then) { lookup_id = lookups[id].get('id'); }

    var peeked = LingoLinq.store.peekRecord('board', lookup_id);
    var key_for_id = lookup_id.match(/\//);
    var partial_load = peeked && (!peeked.get('permissions') || !peeked.get('image_urls'));
    if(peeked && (!peeked.get('permissions') || !peeked.get('image_urls'))) { peeked = null; }
    var find_board = null;
    // because of async, it's possible that two threads will try
    // to look up the same board independently, especially with supervisees
    if(lookups[id] && lookups[id].then) {
      find_board = lookups[id];
    } else {
      var wait_until = (new Date()).getTime() + wait_limit_ms(); var stopped = function() { return !_this.get('sync_progress') || _this.get('sync_progress.canceled') || (sync_id && sync_id !== true && sync_id != _this.get('sync_progress.sync_id')); }; var new_request = function() { return sync_request(wait_until, stopped); }; var find_req = new_request(); find_req.first = !LingoLinq.store.peekRecord('board', lookup_id); find_board = _this.time_promise(LingoLinq.store.findRecord('board', lookup_id, {backgroundReload: false, adapterOptions: {sync_board: find_req}}).then(function(record) { return find_req.failure ? RSVP.reject(find_req.failure) : record; }), 'find board', 30000, find_req.busy); // waits while the board is still downloading (utils/sync_board_wait.js); no background reload: the branches below decide whether to reload
      var unsaved = false; find_board = find_board.then(function(record) { return (peeked && record.get('fresh')) ? _this.time_promise(_this.find('board', record.get('global_id') || record.get('id')), 'device board row').then(function(row) { unsaved = !row.changed && !!row.current_revision && !!record.get('current_revision') && row.current_revision != record.get('current_revision'); return record; }, function(err) { unsaved = !(err && typeof err.error === 'string' && err.error.indexOf('promise timed out') === 0); return record; }) : record; }).then(function(record) { // unsaved: was in memory already, and the device has no copy, or another revision (utils/old_copy_gate.js write_server_copy, or a failed save); a read that ran out of time says neither
        var cache_mismatch = fresh_board_revisions && fresh_board_revisions[id] && fresh_board_revisions[id] != record.get('current_revision');
        var fresh = record.get('fresh') && !cache_mismatch && !unsaved;
        if(!fresh || key_for_id || partial_load) {
          local_full_set_revision = record.get('full_set_revision');
          // If the board is in the list of already-up-to-date, don't call reload
          if(record.get('permissions') && record.get('image_urls') && safely_cached_boards[id] && !cache_mismatch && !unsaved) {
            board_statuses.push({id: id, key: record.get('key'), status: 'cached'});
            return record;
          } else if(record.get('permissions') && fresh_board_revisions && fresh_board_revisions[id] && fresh_board_revisions[id] == record.get('current_revision') && !unsaved && known_on_device(_this.get('sync_progress'), record)) {
            board_statuses.push({id: id, key: record.get('key'), status: 'cached'}); if(boardRevocation.view_checked(fresh_board_revisions)) { note_answered(_this.get('sync_progress'), record); } // the server's revision list confirmed it (a view-checked board_revisions answer lists only boards the person can view)
            return record;
          } else if(record.get('permissions') && allow_any_cached && !unsaved && known_on_device(_this.get('sync_progress'), record)) {
            board_statuses.push({id: id, key: record.get('key'), status: 'cached'});
            return record;
          } else {
            return (key_for_id ? RSVP.resolve(null) : _this.board_stored_this_sync(id, record, fresh_board_revisions && fresh_board_revisions[id])).then(function(copy) { if(stopped()) { return RSVP.reject({error: 'canceled'}); } if(copy) { board_statuses.push({id: id, key: copy.get('key'), status: 'downloaded'}); copy.set('button_set_needs_reload', true); note_answered(_this.get('sync_progress'), copy); return copy; } // a parked board whose late answer this sync stored is not downloaded again (board_stored_this_sync below); a lookup by key reloads as before, and so does a copy the server's revisions list says is old
            board_statuses.push({id: id, key: record.get('key'), status: 're-downloaded'}); record.set('button_set_needs_reload', true);
            var asked = (new Date()).getTime(); var req = new_request(); return _this.time_promise(record.reload(true, {adapterOptions: {sync_board: req, sync_reload: true}}), "reload board", BOARD_RELOAD_MS, req.busy).then(function(rec) { note_answered(_this.get('sync_progress'), rec, asked); return check_reloaded(rec, board_statuses, id, req); }, function(err) { return keep_stored_board(record, err, board_statuses, id, function(rec) { return _this.device_board_row(rec); }); }); }); // #1212 (utils/sync_board_fallback.js)
          }
        } else {
          board_statuses.push({id: id, key: record.get('key'), status: 'downloaded'});
          record.set('button_set_needs_reload', true);
          return record;
        }
      });
      if(!lookups[id]) {
        lookups[id] = find_board;
      }
    }

    var local_full_set_revision = null;

    return find_board.then(function(board) {
      lookups[id] = RSVP.resolve(board);
      board.set('local_full_set_revision', local_full_set_revision);
      return board;
    });
  },
  queue_sync_action: function(action, sync_id, method) {
    if(!this.get('sync_progress') || this.get('sync_progress.canceled') || (sync_id && sync_id !== true && sync_id != this.get('sync_progress.sync_id'))) {
      return RSVP.resolve();
    }
    var defer = RSVP.defer();
    defer.callback = method;
    defer.descriptor = action;
    defer.id = (new Date()).getTime() + '-' + Math.random();
    this.sync_actions = this.sync_actions || [];
    if(capabilities.log_events) {
      console.warn("queueing sync action", defer.descriptor, defer.id);
    }
    this.sync_actions.push(defer);
    var threads = capabilities.mobile ? 1 : 4;

    this.syncing_action_watchers = this.syncing_action_watchers || 0;
    if(this.syncing_action_watchers < threads) {
      this.syncing_action_watchers++;
      this.next_sync_action();
    }
    return defer.promise;
  },
  next_sync_action: function() {
    var _this = this;
    _this.sync_actions = _this.sync_actions || [];
    var action = _this.sync_actions.shift();
    var next = function() {
      if (typeof LingoLinq !== 'undefined' && LingoLinq.sync_testing) {
        _this.next_sync_action();
      } else {
        runLater(function() { _this.next_sync_action(); });
      }
    };
    if(action && action.callback) {
      var start = (new Date()).getTime();
      if(capabilities.log_events) {
        console.warn("executing sync action", action.descriptor, action.id);
      }
      try {
        action.callback().then(function(r) {
          if(capabilities.log_events) {
            var end = (new Date()).getTime();
            console.warn(end - start, "done executing sync action", action.descriptor, action.id);
          }
          action.resolve(r);
          next();
        }, function(e) {
          action.reject(e);
          next();
        });
      } catch(e) {
        action.reject(e);
        next();
      }
    } else {
      if(_this.syncing_action_watchers) {
        _this.syncing_action_watchers--;
      }
    }
  },
  sync_boards: function(user, importantIds, synced_boards, force) {
    var _this = this;
    var sync_id = _this.get('sync_progress.sync_id') || true;
    var full_set_revisions = {};
    var fresh_revisions = {};
    var board_errors = [];
    if(this.get('sync_progress.full_set_revisions')) {
      full_set_revisions = this.get('sync_progress.full_set_revisions');
    }
    var all_image_urls = this.get('sync_progress.all_image_urls') || {};
    if(this.get('sync_progress')) {
      this.set('sync_progress.all_image_urls', all_image_urls);
    }
    var all_sound_urls = this.get('sync_progress.all_sound_urls') || {};
    if(this.get('sync_progress')) {
      this.set('sync_progress.all_sound_urls', all_sound_urls);
    }
    var lookups = this.get('sync_progress.key_lookups');
    if(!lookups) {
      lookups = {};
      if(this.get('sync_progress')) {
        this.set('sync_progress.key_lookups', lookups);
      }
    }
    var board_statuses = this.get('sync_progress.board_statuses');
    if(!board_statuses) {
      board_statuses = [];
      if(this.get('sync_progress')) {
        this.set('sync_progress.board_statuses', board_statuses);
      }
    }

    var allow_any_cached = false;
    var get_remote_revisions = RSVP.resolve({});
    if(user) {
      get_remote_revisions = boardRevocation.fetch_revisions(_this, user, function(opts) { return _this.ajax('/api/v1/users/' + user.get('id') + '/board_revisions', opts); }).then(function(res) {
        fresh_revisions = res;
        // Check for any missing or out-of-date boards here
        // instead of at request time, and make a batch request
        // for all of their record results at once (this should
        // result in much fewer http requests)
        return lingoLinqExtras.storage.find_all('board').then(function(list) { note_device_boards(_this.get('sync_progress'), list); // what 'cached' may trust (utils/sync_board_fallback.js)
          var need_fresh_ids = [];
          var missing_ids = {};
          for(var key_or_id in fresh_revisions) {
            // Only check board ids, not boad keys
            if(key_or_id && !key_or_id.match(/\//) && key_or_id.match(/_/)) {
              missing_ids[key_or_id] = true;              
            }
          }
          // Check these revisions against the local copies and
          // batch-request updated records for any that
          // are out of date
          list.forEach(function(brd) {
            if(brd && brd.data && brd.data.id && fresh_revisions[brd.data.id]) {
              delete missing_ids[brd.data.id];
              if(brd.data.raw.current_revision == fresh_revisions[brd.data.id]) {
                if(!LingoLinq.store.peekRecord('board', brd.data.id)) {
                  // push already-cached record to the store
                  var json_api = { data: {
                    id: brd.data.raw.id,
                    type: 'board',
                    attributes: brd.data.raw
                  }};
                  var board_record = LingoLinq.store.push(json_api);
                  lookups[brd.data.raw.id] = RSVP.resolve(board_record);
                  lookups[brd.data.raw.key] = lookups[brd.data.raw.id];
                  board_statuses.push({id: brd.data.raw.id, key: brd.data.raw.key, status: 'cached'}); if(boardRevocation.view_checked(fresh_revisions)) { note_answered(_this.get('sync_progress'), board_record); } // confirmed by the server's revision list (utils/sync_board_fallback.js note_answered)
                }
              } else {
                // add it to the list of boards that need to be retrieved
                need_fresh_ids.push(brd.data.id);
              }
            }
          });
      
          Object.keys(missing_ids).forEach(function(id) {
            if(missing_ids[id]) {
              need_fresh_ids.push(id);
            }
          });
          // Try to download in chunks instead of as individual records, if possible
          if(need_fresh_ids.length > 0 && need_fresh_ids.length < 100) {
            var _this_sync_boards = _this;
            if(_this_sync_boards.get('sync_progress')) {
              _this_sync_boards.set('sync_progress.pre_total', need_fresh_ids.length);
              if(typeof _this_sync_boards.get('sync_progress.pre_visited') !== 'number') { _this_sync_boards.set('sync_progress.pre_visited', 0); } // one count for the sync: a supervisee's batch adds to it (read by utils/sync_progress.js)
            }
            var ids_left = [].concat(need_fresh_ids);
            return new RSVP.Promise(function(batch_resolve, batch_reject) {
              // One chunk at a time (P18): the next chunk is asked for once this chunk's boards are pushed, and the batch
              // step ends only after the last chunk. The walk reads these boards from `lookups`, set below, so it need
              // not wait for the saves; the sync's result already waits for them (track_eventual_write).
              // Cancelled or replaced: the walk stops on the same check (board_lookup), so the batch step ends.
              var batch_stopped = function() { return !_this_sync_boards.get('sync_progress') || _this_sync_boards.get('sync_progress.canceled') || (sync_id && sync_id !== true && sync_id != _this_sync_boards.get('sync_progress.sync_id')); };
              register_parking(_this_sync_boards.get('sync_progress'), {wake: function() { if(batch_stopped()) { batch_resolve(res); } }}); // Cancel (cancel_sync sets canceled, then calls wake_parked, utils/board_retry.js) ends the batch step at once, not after the chunk in flight; the drawer's Try now also calls wake_parked and leaves a running batch alone
              var next_batch = function() {
                if(batch_stopped()) { batch_resolve(res); return; }
                if(ids_left.length > 0) {
                  var ids = ids_left.slice(0, 25);
                  ids_left = ids_left.slice(25);
                  _this_sync_boards.ajax("/api/v1/users/" + user.get('id') + "/boards?ids=" + ids.join(','), {type: 'GET', timeout: 30000, attempt: 3}).then(function(list) { if(batch_stopped()) { batch_resolve(res); return; } // an answer after Cancel or a newer sync is dropped, not pushed or saved; one try of up to 30 s: with no timeout of its own the call got 8 s and two 20 s retries (utils/extras.js:185-190, :362), and the server built each abandoned answer again; a failure falls back to the board walk below, which retries each board
                    if(_this_sync_boards.get('sync_progress')) {
                      _this_sync_boards.set('sync_progress.pre_visited', (_this_sync_boards.get('sync_progress.pre_visited') || 0) + (Array.isArray(list) ? list.length : 0)); // boards received, so a short answer does not overcount
                    }
                    list.forEach(function(board_json) {
                      var json_api = { data: {
                        id: board_json.id,
                        type: 'board',
                        attributes: board_json
                      }};
                      var board_record = LingoLinq.store.push(json_api);
                      board_statuses.push({id: board_json.id, key: board_json.key, status: 'downloaded'}); if(boardRevocation.view_checked(fresh_revisions)) { note_answered(_this_sync_boards.get('sync_progress'), board_record); } counters_board_fetched(counters_token(_this_sync_boards), board_json.id); // fetched from the server this sync; counted for item 0.1 (utils/sync_counters.js; a reload is counted by the adapter, utils/persistence.js DSExtend)
                      lookups[board_json.id] = RSVP.resolve(board_record);
                      lookups[board_json.key] = lookups[board_json.id]
                      track_eventual_write(_this_sync_boards, _this_sync_boards.store('board', board_json, board_json.key)); // tracked: the sync's result waits for this save (await_sync_writes; utils/sync_write_drain.js, which also handles a failed write); a written board is noted by the store's own hook (utils/sync_rollup.js note_board_written)
                    });
                    next_batch();
                  }, function(err) {
                    // On error, just stop trying to pre-batch and
                    // fall back to the old way
                    batch_resolve(res);
                  }).then(null, function() { batch_resolve(res); }); // a throw while pushing this chunk's boards (the handler above) ends the batch step the same way; the walk fetches what is missing
                } else {
                  batch_resolve(res);
                }  
              };
              next_batch();
            });
          } else {
            return res;
          }
        });
      }, function() {
        if(!_this.get('online')) {
          return RSVP.reject({error: 'could not retrieve board revisions'})
        }
        if(_this.get('sync_progress.root_user') != user.get('id')) {
          var stamps = _this.get('sync_stamps') || {};
          if(stamps[user.get('id')] && stamps[user.get('id')] >= user.get('sync_stamp')) {
            // If the req errors for a supervisee, and the sync_stamp
            // is up-to-date from the last sync, don't try to reload boards
            allow_any_cached = true; if(_this.get('sync_progress.device_boards')) { return RSVP.resolve({}); } return lingoLinqExtras.storage.find_all('board').then(function(list) { note_device_boards(_this.get('sync_progress'), list); return {}; }, function() { return {}; }); // "any cached copy" still means one on the device: read its boards unless this sync already has (the list is the whole table, not one user's)
          }
        }
        return RSVP.resolve({});
      });
    }

    // all_image_urls is a hash of base urls, not skinned urls
    var get_images = get_remote_revisions.then(function() {
      return _this.queue_sync_action('find_all_image_urls', sync_id, function() {
        if(Object.keys(all_image_urls).length == 0) {
          return lingoLinqExtras.storage.find_all('image').then(function(list) {
            list.forEach(function(img) {
              if(img.data && img.data.id && img.data.raw && img.data.raw.url) {
                all_image_urls[img.data.id] = img.data.raw.url;
              }
            });
          });
        } else {
          return RSVP.resolve();
        }
      });
    });

    var all_sound_urls = {};
    var get_sounds = get_images.then(function() {
      return _this.queue_sync_action('find_all_sound_urls', sync_id, function() {
        if(Object.keys(all_sound_urls).length == 0) {
          return lingoLinqExtras.storage.find_all('sound').then(function(list) {
            list.forEach(function(snd) {
              if(snd.data && snd.data.id && snd.data.raw && snd.data.raw.url) {
                all_sound_urls[snd.data.id] = snd.data.raw.url;
              }
            });
          });
        } else {
          return RSVP.resolve();
        }
      });
    });

    var sync_all_boards = get_sounds.then(function(soundRes) {
      var _sync = _this;
      var startBoardSync = function() {
      return new RSVP.Promise(function(resolve, reject) {
        if(!_sync || _sync.isDestroyed || _sync.isDestroying || !_sync.get('sync_progress') || _sync.get('sync_progress.canceled') || (sync_id !== true && _sync.get('sync_progress.sync_id') !== sync_id)) { // another sync now holds sync_progress (a follow-up after a cancel)
          resolve();
          return;
        }
        if(!user || user.isDestroyed || user.isDestroying || typeof user.get !== 'function') {
          resolve();
          return;
        }
        // Home, sidebar, starred and Crisis Vocabulary (#1221; utils/offline_sync_seeds.js). Not the person's
        // other boards, the starter copies made at sign-up, or public boards: to have a board on the device, star it.
        var to_visit_boards = offlineSyncSeeds.seeds(user);
        var safely_cached_boards = {};
        var looking_up = []; var checked_linked_boards = {}; var unreachable_boards = {}; var parking = create_parking(schedule_sync_board_step); register_parking(_sync.get('sync_progress'), parking); // boards this sync could not get: reported once, not queued again by a board that links to them (#1212); parked ones are tried again later (utils/board_retry.js)

        var visited_boards = [];
        if(!_sync.get('sync_progress.progress_for')) {
          _sync.set('sync_progress.progress_for', {});
          _sync.get('sync_progress.progress_for')[user.get('id')] = {
            visited: visited_boards.length,
            to_visit: to_visit_boards.length,
            board_errors: board_errors
          };
          _sync.update_sync_progress();
        }
        var board_load_promises = [];
        var dead_thread = false; var walk_ended = function() { return !_sync.get('sync_progress') || _sync.get('sync_progress.canceled') || (sync_id !== true && _sync.get('sync_progress.sync_id') !== sync_id); }; // also read by the lookup's failure handler, which must not write into the next sync
        function nextBoard(defer) {
          if(dead_thread) { defer.reject({error: "someone else failed"}); return; }
          if(walk_ended()) { // a thread woken after its sync ended must not walk on under the next one
            defer.resolve();
            return;
          }
          var p_for = _sync.get('sync_progress.progress_for');
          if(p_for) {
            p_for[user.get('id')] = {
              visited: visited_boards.length,
              to_visit: to_visit_boards.length + parking.size(), // a parked board is still to do
              board_errors: board_errors, parked: parking.size(), parked_content: parking.count(is_content_entry) // parked_content: saved boards whose pictures or sounds wait (utils/board_content_retry.js)
            };
          }
          _sync.update_sync_progress();
          var next = to_visit_boards.shift();
          var id = next && (next.id || next.key);
          var key = next && next.key;
          var source = next && next.visit_source;
          if(next && next.content_retry) { retry_content(next, { sync_progress: _sync.get('sync_progress'), store: function(item) { return _sync.store_url(item.url, item.type, item.keep_big, force, sync_id); }, saved: function(board) { full_set_revisions[board.id] = board.full_set_revision; }, park: function(entry, retry) { parking.park(entry, retry); }, fail: function(board_error) { board_errors.push(board_error); }, warn: function(warning) { note_warning(_sync.get('sync_progress.board_statuses'), warning); }, on_device: function(item) { return _sync.store_url_quick_check(item.url, item.type); }, then: function() { schedule_sync_board_step(function() { nextBoard(defer); }, 75); } }); } else if(next && next.depth < 20 && id && !visited_boards.find(function(i) { return i == id; }) && !boardRevocation.skip_board(_this, user.get('id'), next)) { // first branch: a board's parked content, only its failed saves again; the board is not walked again (utils/board_content_retry.js)
            var local_full_set_revision = null;

            // check if there's a local copy that's already been loaded
            
            var find_board = _sync.time_promise(_sync.board_lookup(id, safely_cached_boards, fresh_revisions, sync_id, allow_any_cached), 'syncing board:' + id, lookup_limit_ms()); looking_up.push(next); var looked_up = function() { looking_up.splice(looking_up.indexOf(next), 1); }; find_board.then(looked_up, looked_up); // while it is looked up, a board linking to it does not queue it again (already_going_to_visit below)

            find_board.then(function(board) {
              local_full_set_revision = board.get('local_full_set_revision');
              importantIds.push('board_' + id);
              var visited_board_promises = [];
              var content_promises = 0;
              var safely_cached = !!safely_cached_boards[board.id];
              // force a reload of the buttonset if the board changed
              if(offlineSyncSeeds.gets_button_set(next)) { // every board the sync starts from (utils/offline_sync_seeds.js)
                // Confirm if the button set is stored locally
                _sync.find('buttonset', board.get('id')).then(function(bs) {
                  if(bs.full_set_revision != local_full_set_revision && !bs.buttons && !safely_cached) {
                    board.load_button_set(!safely_cached);
                  }
                }, function(err) {
                  board.load_button_set(!safely_cached);
                })
              }
              // If the retrieved board's revision matches the synced cache's revision,
              // then this board and all its children should be already in the db.
              var cache_mismatch = fresh_revisions && fresh_revisions[board.get('id')] && fresh_revisions[board.get('id')] != board.get('current_revision');
              // If the synced revision code matches the current copy, and there's nothing fresher that's been downloaded since, then it should be safely cached
              safely_cached = safely_cached || (full_set_revisions[board.get('id')] && board.get('full_set_revision') == full_set_revisions[board.get('id')] && !cache_mismatch);
              // If the board has been loaded locally but not via sync, then this check will return true even though the content hasn't
              // been saved for offline use. That would be wrong, and mildly offensive.
//               safely_cached = safely_cached || (fresh_revisions[board.get('id')] && board.get('current_revision') == fresh_revisions[board.get('id')]);
              if(force == 'all_reload') { safely_cached = false; }
              if(safely_cached) {
                console.log("this board (" + board.get('key') + ") has already been cached locally");
              }
              synced_boards.push(board); note_board_root(_sync.get('sync_progress'), next, {id: board.get('id'), key: board.get('key'), name: board.get('name')}); // utils/sync_rollup.js
              visited_boards.push(id);

              if(LingoLinq.remote_url(board.get('icon_url_with_fallback')) && !_sync.store_url_quick_check(board.get('icon_url_with_fallback'), 'image')) {
                // store_url already has a queue, we don't need to fill the sync queue with these
                content_promises++;
                visited_board_promises.push(_sync.store_url(board.get('icon_url_with_fallback'), 'image', false, force, sync_id).then(null, function() {
                  console.log("icon url failed to sync, " + board.get('icon_url_with_fallback'));
                  return RSVP.resolve();
                }));
                importantIds.push("dataCache_" + board.get('icon_url_with_fallback'));
              }
              if(LingoLinq.remote_url(board.get('background.image')) && !_sync.store_url_quick_check(board.get('background.image'), 'image')) {
                content_promises++;
                visited_board_promises.push(_sync.store_url(board.get('background.image'), 'image', true, force, sync_id).then(null, function() {
                  console.log("bg url failed to sync, " + board.get('background.image'));
                  return RSVP.resolve();
                }));
                importantIds.push("dataCache_" + board.get('background.image'));
              }
              if(LingoLinq.remote_url(board.get('background.prompt.sound')) && !_sync.store_url_quick_check(board.get('background.prompt.sound'), 'sound')) {
                content_promises++;
                visited_board_promises.push(_sync.store_url(board.get('background.prompt.sound'), 'sound', true, force, sync_id).then(null, function() {
                  console.log("bg sound url failed to sync, " + board.get('background.prompt.sound'));
                  return RSVP.resolve();
                }));
                importantIds.push("dataCache_" + board.get('background.prompt.sound'));
              }

              if(next.image && !_sync.store_url_quick_check(next.image, 'image')) {
                content_promises++;
                visited_board_promises.push(//this.queue_sync_action('store_sidebar_image', sync_id, function() {
                  /*return*/ _sync.store_url(next.image, 'image', false, force, sync_id).then(null, function(err) {
                    return RSVP.reject(content_failure("sidebar icon url failed to sync, " + next.image, err, {url: next.image, type: 'image', keep_big: false, optional: true})); // utils/board_content_retry.js; optional: a liked or sidebar folder's icon warns, never fails its folder
                  })
               /*})*/);
                importantIds.push("dataCache_" + next.image);
              }

              // TODO: at this point we need to know all the syncing
              // users so we can store for all of their skin preferences
              var all_skins = ['default', user.get('preferences.skin') || 'default'];
              var symbol_sets = [user.get('preferences.preferred_symbols') || 'original'];
              if(!user.get('preferences.skip_supervisee_sync') && user.get('supervisees')) {
                user.get('supervisees').forEach(function(sup) {
                  all_skins.push(sup.skin || 'default');
                  symbol_sets.push(sup.symbols || 'original');
                })
              }
    
              var image_map = board.map_image_urls(all_image_urls, Utils.uniq(all_skins, function(i) { return i; }), Utils.uniq(symbol_sets, function(i) { return i; }));
              image_map.forEach(function(image) {
                importantIds.push("image_" + image.id);
                var keep_big = !!(board.get('grid.rows') < 3 || board.get('grid.columns') < 6);
                if(LingoLinq.remote_url(image.url)) {
                  // TODO: should this be app_state.currentUser instead of the currently-syncing user?
                  var personalized = image.url;
                  if(LingoLinq.Image && LingoLinq.Image.personalize_url) {
                    personalized = LingoLinq.Image.personalize_url(image.url, user.get('protected_image_token'), user.get('preferences.skin'));
                  }

                  if(walk_stores_picture(_sync.store_url_quick_check(personalized, 'image'), personalized, force)) { // a saved picture is not queued again, except a protected one on the Sync button (utils/database_picture.js)
                    content_promises++;
                    visited_board_promises.push(//_sync.queue_sync_action('store_button_image', sync_id, function() {
                      /*return*/ _sync.store_url(personalized, 'image', keep_big, force, sync_id).then(null, function(err) {
                        return RSVP.reject(content_failure("button image failed to sync, " + image.url, err, {url: personalized, type: 'image', keep_big: keep_big}));
                      })
                  /*})*/);
                    importantIds.push("dataCache_" + image.url);
                  }
                } else {
                  // If the device thinks the image is stored locally but
                  // it isn't, then go ahead and re-download it
                  var image_filename = image.url && image.url.split(/\/|\\/).pop();
                  _sync.image_filename_cache = _sync.image_filename_cache || {};
                  if(!_sync.image_filename_cache[image_filename]) {
                    content_promises++;
                    visited_board_promises.push(
                      _sync.store_url(image.url, 'image', keep_big, force, sync_id).then(null, function(err) {
                        return RSVP.reject(content_failure("missing button image failed to sync, " + image.url, err, {url: image.url, type: 'image', keep_big: keep_big}));
                      })
                   );
                  }
                }
              });
              if(board.get('image_urls')) {
                // Includes just the default URLs
                var urls = board.get('image_urls'); //(user.get('preferences.skin'));
                for(var image_id in urls) {
                  all_image_urls[image_id] = urls[image_id];
                }
              }
              board.map_sound_urls(all_sound_urls).forEach(function(sound) {
//               board.get('local_sounds_with_license').forEach(function(sound) {
                importantIds.push("sound_" + sound.id);
                if(LingoLinq.remote_url(sound.url) && !_sync.store_url_quick_check(sound.url, 'sound')) {
                  visited_board_promises.push(//this.queue_sync_action('store_button_sound', sync_id, function() {
                     /*return*/ _sync.store_url(sound.url, 'sound', false, force, sync_id).then(null, function(err) {
                      return RSVP.reject(content_failure("button sound failed to sync, " + sound.url, err, {url: sound.url, type: 'sound', keep_big: false}));
                     })
                  /*})*/);
                  importantIds.push("dataCache_" + sound.url);
                }
              });
              var prior_board = board;
              board.get('linked_boards').forEach(function(board) {
                // don't re-visit if we've already grabbed it for this sync
                var already_visited = visited_boards.find(function(i) { return i == board.id || i == board.key; });
                // don't add to the list if already planning to visit (and either
                // the planned visit doesn't have link_disabled flag or the
                // two entries match for the link_disabled flag)
                var already_going_to_visit = to_visit_boards.concat(looking_up.filter(function(b) { return same_board(b, board); })).find(function(b) { return (b.id == board.id || b.key == board.key) && (!board.link_disabled || board.link_disabled == b.link_disabled); });

                // if we've already confirmed the sub-board from a different board, you can
                // skip the check this time
                if(safely_cached_boards[board.id]) {// || checked_linked_boards[board.id]) {
                  return;
                }

                if(!already_visited && !already_going_to_visit && !unreachable_boards[board.id] && !unreachable_boards[board.key]) {
                  to_visit_boards.push(Object.assign({id: board.id, key: board.key, depth: next.depth + 1, link_disabled: board.link_disabled, visit_source: (emberGet(prior_board, 'key') || emberGet(prior_board, 'id'))}, root_for_link(next))); // a folder carries its board's root (utils/sync_rollup.js)
                }
                var force_cache_check = true;
                if(safely_cached || force_cache_check) {
                  // (this check is here because it's possible to lose some data via leakage,
                  // since if a board is safely cached it's sub-boards should be as well,
                  // but unfortunately sometimes they're not)
                  var find = _sync.queue_sync_action('find_board', sync_id, function() {
                    return _sync.find('board', board.id);
                  });
                  // for every linked board, check all the board's buttons. If all the images
                  // and sounds are already in the cache then mark the board as safely cached.
                  visited_board_promises.push(
                    find.then(function(b) {
                      var necessary_finds = [];
                      // this is probably a protective thing, but I have no idea why anymore,
                      // it may not even be necessary anymore
                      var tmp_board = LingoLinq.store.createRecord('board', $.extend({}, b, {id: null}));
                      var missing_image_ids = [];
                      var missing_sound_ids = [];
                      // TODO: does this need to be just for the current user, or the whole map?
                      var local_image_map = tmp_board.variant_image_urls(user.get('preferences.skin')) || {};
                      var local_sound_map = tmp_board.get('sound_urls') || {};
                      tmp_board.get('used_buttons').forEach(function(button) {
                        if(button.image_id) {
                          var valid = false;
                          var mapped_url = local_image_map[button.image_id]; // || all_image_urls[button.image_id];
                          if(mapped_url) {
                            if(_sync.has_local_copy(mapped_url)) {
                              valid = true;
                            }
                          } else if(all_image_urls[button.image_id]) {
                            // If there is at least a default image, you can use that
                            mapped_url = all_image_urls[button.image_id];
                            if(_sync.has_local_copy(mapped_url)) {
                              valid = true;
                            }
                          }
                          if(!valid && !String(button.image_id).match(/^tmp_/)) {
                            missing_image_ids.push(button.image_id);
                          }
                        }
                        if(button.sound_id) {
                          var valid = false;
                          var mapped_url = all_sound_urls[button.sound_id] || local_sound_map[button.sound_id];
                          if(mapped_url) {
                            if(_sync.has_local_copy(mapped_url)) {
                              valid = true;
                            }
                          }
                          if(!valid && !String(button.sound_id).match(/^tmp_/)) {
                            missing_sound_ids.push(button.sound_id);
                          }
                        }
                      });
                      necessary_finds.push(new RSVP.Promise(function(res, rej) {
                        if(missing_image_ids.length > 0) {
                          rej({error: 'missing image ids', ids: missing_image_ids});
                        } else if(missing_sound_ids.length > 0) {
                          rej({error: 'missing sound ids', ids: missing_sound_ids});
                        } else {
                          res();
                        }
                      }));
                      return RSVP.all_wait(necessary_finds).then(function() {
                        var cache_mismatch = fresh_revisions && fresh_revisions[board.id] && fresh_revisions[board.id] != b.current_revision;
                        if(!cache_mismatch) {
                          safely_cached_boards[board.id] = true;
                        }
                        checked_linked_boards[board.id] = true;
                      }, function(error) {
                        if(safely_cached) {
                          console.log(error);
                          console.log("should have been safely cached, but board content wasn't in db:" + board.id);
                        }
                        checked_linked_boards[board.id] = true;
                        return RSVP.resolve();
                      });
                    }, function(error) {
                      if(safely_cached) {
                        console.log(error);
                        console.log("should have been safely cached, but board wasn't in db:" + board.id);
                      }
                      checked_linked_boards[board.id] = true;
                      return RSVP.resolve();
                    })
                  );
                }
              });

              if(safely_cached && content_promises > 0) {
                console.log("EXPECTED NO BOARD CONTENT SAVES BUT THERE WERE " + content_promises);
              }
              var content_failures = []; settle_content(visited_board_promises, content_failures).then(function() { // every save settles before the board is judged (utils/board_content_retry.js)
                full_set_revisions[board.get('id')] = board.get('full_set_revision');
                schedule_sync_board_step(function() {
                  nextBoard(defer);
                }, safely_cached && visited_board_promises.length === 0 ? 50 : 75);
              }, function(err) { var judged = judge_content(content_failures, _sync.get('sync_progress'), id, function(item) { return _sync.store_url_quick_check(item.url, item.type); }); judged.warn.forEach(function(f) { note_warning(_sync.get('sync_progress.board_statuses'), content_warning({id: id, key: key || board.get('key'), visit_source: source}, f)); }); if(judged.retry) { parking.park(content_entry(next, judged.park, {id: board.get('id'), full_set_revision: board.get('full_set_revision')}), judged.retry); schedule_sync_board_step(function() { nextBoard(defer); }, 75); return; } if(!judged.fail) { full_set_revisions[board.get('id')] = board.get('full_set_revision'); schedule_sync_board_step(function() { nextBoard(defer); }, 75); return; } err = judged.fail; // utils/board_content_retry.js judge_content: passing failures parked and tried again; an optional save (the folder's icon) only warns, and the board is complete; otherwise the board error, worded by its first required failure
                var msg = "board " + (key || id) + " failed to sync completely";
                if(typeof err == 'string') {
                  msg = msg + ": " + err;
                } else if(err && err.error) {
                  msg = msg + ": " + err.error;
                }
                if(source) {
                   msg = msg + ", linked from " + source;
                }
                board_errors.push(content_error(msg, id, key)); // tagged content: the board was reached (utils/sync_rollup.js)
                schedule_sync_board_step(function() {
                  nextBoard(defer);
                }, 75);
              });
            }, function(err) { if(walk_ended()) { nextBoard(defer); return; } var retry = claim_board_retry(_sync.get('sync_progress'), id, err); if(retry) { unreachable_boards[id] = true; if(key) { unreachable_boards[key] = true; } parking.park(next, retry); schedule_sync_board_step(function() { nextBoard(defer); }, 75); return; } // a passing failure: parked, and tried again after a growing wait, up to 3 more times; this thread walks on (utils/board_retry.js)
              var board_unauthorized = (err && err.error == "Not authorized");
              if(next.link_disabled && board_unauthorized) {
                // TODO: if a link is disabled, can we get away with ignoring an unauthorized board?
                // Prolly, since they won't be using that board anyway without an edit.
                schedule_sync_board_step(function() {
                  nextBoard(defer);
                }, 75);
              } else {
                unreachable_boards[id] = true; if(key) { unreachable_boards[key] = true; } note_board_root(_sync.get('sync_progress'), next, {id: id, key: key}); var refused = boardRevocation.real_denial(err); // refused: read from the error as it arrived, before the unwrap below (utils/board_revocation.js real_denial; PR #1328 hides a liked board only on it). TODO: if a board has been deleted
                if(err.error && err.error.error) {
                  err = err.error;
                }
                if(err && err.error == "Record not found" && err.deleted) {
                  board_errors.push({error: "board " + (key || id) + " has been deleted, linked from " + source, board_unauthorized: board_unauthorized, board_id: id, board_key: key, refused: true});
                } else {
                  board_errors.push({error: "board " + (key || id) + " failed retrieval for syncing, linked from " + source, board_unauthorized: board_unauthorized, board_id: id, board_key: key, ...(refused ? { refused: true } : {})});
                }
                schedule_sync_board_step(function() {
                  nextBoard(defer);
                }, 75);
              }
            });
          } else if(!next) {
            // TODO: mark this defer's promise as waiting (needs to be unmarked at each
            // nextBoard call), then set a longer timeout before calling nextBoard,
            // and only resolve when *all* the promises are waiting.
            if(!parking.wait(retry_delay, function() { _this.active_board_threads--; }, function(back, kept_slot) { to_visit_boards.unshift.apply(to_visit_boards, back); if(kept_slot) { nextBoard(defer); return; } when_slot_free(function() { return _this.active_board_threads >= n_threads; }, schedule_sync_board_step, function() { _this.active_board_threads++; nextBoard(defer); }); })) { defer.resolve(); } // parked boards: one thread waits for them, its slot given back (utils/board_retry.js); otherwise this thread ends
          } else {
            schedule_sync_board_step(function() {
              nextBoard(defer);
            }, 50);
          }
        }
        // Threaded lookups with a global limit to prevent
        // people with lots of supervisees from getting bogged down
        var n_threads = (typeof LingoLinq !== 'undefined' && LingoLinq.sync_testing) ? (LingoLinq.sync_testing_threads || 1) : 6; // the browsers' connections per server; was 10 on desktop. Each thread holds its slot until its board's download ends (utils/sync_board_wait.js)
        var add_thread = function(defer) {
          defer = defer || RSVP.defer();
          if(_this.active_board_threads >= n_threads) {
            schedule_sync_board_step(function() {
              add_thread(defer);
            }, 1000);
          } else {
            _this.active_board_threads = (_this.active_board_threads || 0) + 1;
            nextBoard(defer);
            defer.promise.then(function() {
              _this.active_board_threads--;
            }, function() {
              _this.active_board_threads--;
            });  
          }
          if(!defer.added) {
            defer.added = true;
            board_load_promises.push(defer.promise);
          }
        };
        for(var threads = 0; threads < n_threads; threads++) {
          add_thread();
        }
        RSVP.all_wait(board_load_promises).then(function() {
          if (typeof LingoLinq !== 'undefined' && LingoLinq.sync_testing) {
            _this.urls_to_store = [];
            _this.storing_url_watchers = 0;
            _this.storing_urls = null;
            _this.active_board_threads = 0;
            if (_this.eventual_store_timer) {
              try { runCancel(_this.eventual_store_timer); } catch (e) { /* torn down */ }
              _this.eventual_store_timer = null;
            }
            _this.eventual_store = [];
          }
          resolve(full_set_revisions);
        }, function(err) {
          dead_thread = true;
          reject.apply(null, arguments);
        });
      });
      };

      return startBoardSync(null);
    });

    return sync_all_boards.then(function(full_set_revisions) {
      return _this.store('settings', full_set_revisions, 'synced_full_set_revisions');
    });
  },
  sync_user: function(user, importantIds) {
    if(!user || typeof user.get !== 'function') {
      return RSVP.reject({error: 'no user'});
    }
    var _this = this;
    return new RSVP.Promise(function(resolve, reject) {
      importantIds.push('user_' + user.get('id'));
      var lookup = _this.time_promise(user.get('fresh') ? RSVP.resolve(user) : user.reload(), "getting latest user details", 5000);
      var find_user = lookup.then(function(u) {
        if(_this.get('sync_progress.root_user') == u.get('id')) {
          _this.set('sync_progress.last_sync_stamp', u.get('sync_stamp'));
        }
        if(_this.get('sync_progress')) {
          var stamps = _this.get('sync_progress.sync_stamps') || {};
          stamps[u.get('id')] = u.get('sync_stamp');
          _this.set('sync_progress.sync_stamps', stamps);
        }

        return RSVP.resolve(u);
      }, function(reloadErr) {
        reject({error: "failed to retrieve latest user details", network: sync_error_is_network(reloadErr)});
      });

      // also download the latest avatar as a data uri
      var save_avatar = find_user.then(function(user) {
        // is this also a user object? does user = u work??
        if(_this.get('sync_progress.root_user') == user.get('id')) {
          if(user.get('preferences.device') && !user.get('preferences.device.ever_synced') && user.save) {
            user.set('preferences.device.ever_synced', true);
            user.save();
          }
        }
        var url = user.get('avatar_url'); var sidebar = save_sidebar_pictures(_this, user, importantIds); // the Alert button's picture (utils/sidebar_pictures.js)
        if(url && !_this.store_url_quick_check(url, 'image')) {
          return RSVP.all([optional_picture(_this.store_url_now(url, 'image'), _this.time_promise, _this.get('optional_picture_ms')), sidebar]).then(function(saved) { return saved[0]; }); // never fails the sync, unless storage is full
        } else {
          return sidebar.then(function() { return {}; });
        }
      });

      save_avatar.then(function(object) {
        if(object.url) {
          importantIds.push("dataCache_" + object.url);
        }
        resolve();
      }, function(err) {
        if(err && err.quota_maxed) {
          reject({error: "failed to save user avatar, storage is full"});
        } else {
          reject({error: "failed to save user avatar"});
        }
      });
    });
  },
  sync_changed: function() {
    var _this = this;
    var sync_id = this.get('sync_progress.sync_id');
    return new RSVP.Promise(function(resolve, reject) {
      var changed = _this.find_changed().then(null, function() {
        reject({error: "failed to retrieve list of changed records"});
      });

      changed.then(function(list) {
        var update_promises = [];
        var tmp_id_map = {};
        var re_updates = [];
        // TODO: need to better handle errors with updates and deletes
        list.forEach(function(item) {
          if(item.store == 'deletion') {
            var promise = _this.queue_sync_action('find_deletion', sync_id, function() {
              return LingoLinq.store.findRecord(item.data.store, item.data.id).then(function(res) {
                res.deleteRecord();
                return res.save().then(function() {
                  return _this.remove(item.store, item.data);
                }, function() { debugger; });
              }, function() {
                // if it's already deleted, there's nothing for us to do
                return RSVP.resolve();
              });
            });
            update_promises.push(promise);
          } else if(item.store == 'user' && has_command(item.data.raw)) { update_promises.push(replay_supervisor_commands(item.data.raw, function(id) { return _this.queue_sync_action('find_changed_record', sync_id, function() { return LingoLinq.store.findRecord('user', id); }); }, replay_save_options)); } else if(item.store == 'board' || item.store == 'image' || item.store == 'sound' || item.store == 'user') {
            var find_record = null;
            var object = item.data.raw[item.store] || item.data.raw;
            var object_id = object.id;
            var tmp_id = null;
            if(object.id && object.id.match(/^tmp_/)) {
              tmp_id = object.id;
              object.id = null;
              find_record = RSVP.resolve(LingoLinq.store.createRecord(item.store, object));
            } else {
              find_record = _this.queue_sync_action('find_changed_record', sync_id, function() {
                return LingoLinq.store.findRecord(item.store, object.id).then(null, function() {
                  return RSVP.reject({error: "failed to retrieve " + item.store + " " + object.id + "for updating"});
                });
              });
            }
            var save_item = find_record.then(function(record) {
              // TODO: check for conflicts before saving...
              record.setProperties(object);
              if(!record.get('id') && (item.store == 'image' || item.store == 'sound')) {
                record.set('data_url', object.data_url);
                return contentGrabbers.save_record(record).then(function() {
                  return _this.time_promise(record.reload(), "reload changed record", 10000);
                });
              } else {
                return record.save(replay_save_options(object, item.data)).then(function(saved) { return forget_refused_preserve(item.store, object, saved || record, LingoLinq.store); });
              }
            });

            var result = save_item.then(function(record) {
              if(item.store == 'board' && JSON.stringify(object).match(/tmp_/)) { // TODO: if item has temporary pointers
                re_updates.push([item, record]);
              }
              if(tmp_id) {
                tmp_id_map[tmp_id] = record;
                return _this.remove(item.store, {}, tmp_id);
              }
              return RSVP.resolve();
            }, function() {
              return RSVP.reject({error: "failed to save offline record, " + item.store + " " + object_id});
            });

            update_promises.push(result);
          }
        });
        RSVP.all_wait(update_promises).then(function() {
          if(re_updates.length > 0) {
            var re_update_promises = [];
            re_updates.forEach(function(update) {
              var item = update[0];
              var record = update[1];
              if(item.store == 'board') {
                var sourceButtons = record.get('buttons');
                if(sourceButtons) {
                  var buttons = [];
                  for(var idx = 0; idx < sourceButtons.length; idx++) {
                    var button = Object.assign({}, sourceButtons[idx]);
                    if(button.load_board) {
                      button.load_board = Object.assign({}, button.load_board);
                    }
                    if(tmp_id_map[button.image_id]) {
                      button.image_id = tmp_id_map[button.image_id].get('id');
                    }
                    if(tmp_id_map[button.sound_id]) {
                      button.sound_id = tmp_id_map[button.sound_id].get('id');
                    }
                    if(button.load_board && tmp_id_map[button.load_board.id]) {
                      var board = tmp_id_map[button.load_board.id];
                      button.load_board = {
                        id: board.get('id'),
                        key: board.get('key')
                      };
                    }
                    buttons.push(button);
                  }
                  record.set('buttons', buttons);
                }
              } else {
                debugger;
              }
              // TODO: update any tmp_ids from item in record using tmp_id_map
              re_update_promises.push(record.save());
            });
            RSVP.all_wait(re_update_promises).then(function() {
              resolve();
            }, function(err) {
              reject(err);
            });
          } else {
            resolve();
          }
        }, function(err) {
          reject(err);
        });
      });
    });
  },
  temporary_id: function() {
    return "tmp_" + Math.random().toString() + (new Date()).getTime().toString();
  },
  convert_model_to_json: function(store, modelName, record) {
    var type = store.modelFor(modelName);
    var data = {};
    var serializer = store.serializerFor(type.modelName);

    var snapshot = record; //._createSnapshot();
    serializer.serializeIntoHash(data, type, snapshot, { includeId: true, localCopy: true });

    // TODO: mimic any server-side changes that need to happen to make the record usable
    if(!data[type.modelName].id) {
      data[type.modelName].id = this.temporary_id();
    }
    if(type.mimic_server_processing) {
      data = type.mimic_server_processing(snapshot.record, data);
    }

    return data;
  },
  offline_reject: function() {
    return RSVP.reject({offline: true, error: "not online"});
  },
  meta: function(store, obj) {
    if(obj) {
      // store.query() returns a RecordArray; .get() is deprecated on array-like results (ED 4+).
      if(Array.isArray(obj) && obj.modelName) {
        return obj.meta || null;
      }
      if(typeof obj.get === 'function' && obj.get('meta')) {
        return obj.get('meta');
      }
      if(typeof obj.get === 'function' && obj.get('id')) {
        var res = lingoLinqExtras.meta('GET', store, obj.get('id'));
        res = res || lingoLinqExtras.meta('PUT', store, obj.get('id'));
        res = res || lingoLinqExtras.meta('GET', store, obj.get('user_name') || obj.get('key'));
        return res;
      }
    } else if(!obj) {
      return lingoLinqExtras.meta('POST', store, null);
    }
    return null;
  },
  /**
   * Debug utility to log current token state for troubleshooting
   * Call this method to see the state of all tokens in the system
   * 
   * Usage: persistence.debug_tokens()
   * 
   * @returns {object} Object containing all token state information
   */
  debug_tokens: function() {
    var auth_settings = this.stashes.get_object('auth_settings', true) || {};
    var access_token = auth_settings.access_token;
    var capabilities_token = capabilities ? capabilities.access_token : 'capabilities not available';
    var browser_token = this.getBrowserToken();
    var session_token = LingoLinq.session ? LingoLinq.session.get('access_token') : 'session not available';
    
    var token_state = {
      auth_settings: {
        access_token: access_token ? access_token.substring(0, 20) + '...' : 'none',
        user_name: auth_settings.user_name || 'none',
        user_id: auth_settings.user_id || 'none',
        has_token: !!access_token
      },
      capabilities: {
        access_token: capabilities_token && capabilities_token !== 'capabilities not available' ? 
          capabilities_token.substring(0, 20) + '...' : capabilities_token,
        has_token: !!(capabilities_token && capabilities_token !== 'capabilities not available' && capabilities_token !== 'none'),
        in_sync: access_token === capabilities_token
      },
      browserToken: {
        token: browser_token ? browser_token.substring(0, 20) + '...' : 'none',
        has_token: !!browser_token,
        source: browser_token ? 'found' : 'not found'
      },
      session: {
        access_token: session_token && session_token !== 'session not available' ? 
          session_token.substring(0, 20) + '...' : session_token,
        isAuthenticated: LingoLinq.session ? LingoLinq.session.get('isAuthenticated') : false,
        invalid_token: LingoLinq.session ? LingoLinq.session.get('invalid_token') : false,
        has_token: !!(session_token && session_token !== 'session not available' && session_token !== 'none')
      },
      sync_status: {
        tokens_synced: access_token === capabilities_token && access_token === session_token,
        warnings: []
      }
    };
    
    // Add warnings for sync issues
    if(access_token && capabilities_token && access_token !== capabilities_token) {
      token_state.sync_status.warnings.push('access_token and capabilities.access_token are out of sync');
    }
    if(access_token && session_token && access_token !== session_token && session_token !== 'session not available') {
      token_state.sync_status.warnings.push('access_token and session.access_token are out of sync');
    }
    if(!access_token && (capabilities_token && capabilities_token !== 'capabilities not available' && capabilities_token !== 'none')) {
      token_state.sync_status.warnings.push('capabilities.access_token exists but auth_settings.access_token is missing');
    }
    if(!browser_token && access_token) {
      token_state.sync_status.warnings.push('browserToken is missing (may be needed for login)');
    }
    
    // Log to console
    console.group('[persistence.debug_tokens] Token State');
    console.log('Auth Settings:', token_state.auth_settings);
    console.log('Capabilities:', token_state.capabilities);
    console.log('Browser Token:', token_state.browserToken);
    console.log('Session:', token_state.session);
    console.log('Sync Status:', token_state.sync_status);
    if(token_state.sync_status.warnings.length > 0) {
      console.warn('Warnings:', token_state.sync_status.warnings);
    }
    console.groupEnd();
    
    return token_state;
  },
  /**
   * Handle token-related errors with retry logic and proper error classification
   * 
   * @param {object} error - The error object from an AJAX request
   * @param {function} retryFn - Function to retry the request (optional)
   * @param {number} attempt - Current attempt number (for exponential backoff)
   * @returns {object} Error classification and handling result
   */
  handleTokenError: function(error, retryFn, attempt) {
    attempt = attempt || 1;
    var maxRetries = 3;
    var baseDelay = 1000; // 1 second base delay
    
    // Classify the error type
    var errorType = 'unknown';
    var shouldRetry = false;
    var needsReauth = false;
    
    if(error && error.result) {
      var result = error.result;
      
      // Check for token-related errors
      if(result.invalid_token || result.error === 'Invalid token' || result.error === 'Expired token') {
        errorType = 'invalid_token';
        needsReauth = true;
        shouldRetry = false; // Don't retry invalid tokens
        console.warn('[persistence.handleTokenError] Invalid or expired token detected', {
          error: result.error,
          invalid_token: result.invalid_token
        });
      } else if(result.error === 'Token needs refresh') {
        errorType = 'token_refresh_needed';
        needsReauth = true;
        shouldRetry = false; // Token refresh should be handled separately
        console.warn('[persistence.handleTokenError] Token needs refresh');
      } else if(result.error === 'not online' || error.offline) {
        errorType = 'offline';
        shouldRetry = attempt < maxRetries && this.get('online');
        console.log('[persistence.handleTokenError] Offline error detected', {attempt: attempt});
      } else if(error.fakeXHR && (error.fakeXHR.status === 0 || error.fakeXHR.status === undefined)) {
        errorType = 'network_error';
        shouldRetry = attempt < maxRetries && this.get('online');
        console.log('[persistence.handleTokenError] Network error detected', {
          status: error.fakeXHR.status,
          attempt: attempt
        });
      } else if(error.fakeXHR && error.fakeXHR.status >= 500) {
        errorType = 'server_error';
        shouldRetry = attempt < maxRetries;
        console.log('[persistence.handleTokenError] Server error detected', {
          status: error.fakeXHR.status,
          attempt: attempt
        });
      }
    }
    
    // Handle retry with exponential backoff
    if(shouldRetry && retryFn && typeof retryFn === 'function') {
      var delay = baseDelay * Math.pow(2, attempt - 1); // Exponential backoff: 1s, 2s, 4s
      console.log('[persistence.handleTokenError] Retrying request after delay', {
        attempt: attempt + 1,
        maxRetries: maxRetries,
        delay: delay,
        errorType: errorType
      });
      
      return new RSVP.Promise(function(resolve, reject) {
        runLater(function() {
          retryFn(attempt + 1).then(resolve, function(retryError) {
            // If retry also fails, handle it recursively
            if(attempt + 1 < maxRetries) {
              persistence.handleTokenError(retryError, retryFn, attempt + 1).then(resolve, reject);
            } else {
              reject(retryError);
            }
          });
        }, delay);
      });
    }
    
    // Return error classification
    return RSVP.reject({
      error: error,
      errorType: errorType,
      needsReauth: needsReauth,
      shouldRetry: shouldRetry,
      attempt: attempt
    });
  },
  ajax: function() {
    var _this = this;
    var ajax_args = arguments;
    var local_request = ajax_args && ajax_args[0] && ajax_args[0].match && (ajax_args[0].match(/^file:\/\//) || ajax_args[0].match(/^http:\/\/localhost/));
    var is_online = this.get('online');
    if (is_online === false) {
      var override = navigator.online_override;
      var nav_online = (override !== undefined && override !== null) ? !!override : navigator.onLine;
      if (nav_online === true) {
        console.log('[PERSISTENCE AJAX] Service reported offline but navigator indicates online. Overriding.');
        this.set('online', true);
        is_online = true;
      }
    }
    if(is_online || local_request) {
      // TODO: is this wrapper necessary? what's it for? maybe can just listen on
      // global ajax for errors instead...
      return new RSVP.Promise(function(resolve, reject) {
        $.ajax.apply(null, ajax_args).then(function(data, message, xhr) {
          run(function() {
            if(data) {
              data.xhr = xhr;
              // Keep the stored browser token fresh on every successful response.
              _this.refresh_browser_token_from_response(data.meta && data.meta.fakeXHR);
            }
            resolve(data);
          });
        }, function(xhr) {
          // TODO: for some reason, safari returns the promise instead of the promise's
          // result to this handler. I'm sure it's something I'm doing wrong, but I haven't
          // been able to figure it out yet. This is a band-aid.
          if(xhr.then) { console.log("received the promise instead of the promise's result.."); }
          var promise = xhr.then ? xhr : RSVP.reject(xhr);
          promise.then(null, function(xhr) {
            // Keep the stored browser token fresh even on error responses (the server still
            // returns a fresh BROWSER_TOKEN header — e.g. the 400 from a stale client_secret).
            _this.refresh_browser_token_from_response(xhr && xhr.fakeXHR);
            var allow_offline_error = false;
            if(allow_offline_error) { // TODO: check for offline error in xhr
              reject(xhr, {offline: true, error: "not online"});
            } else {
              reject(xhr);
            }
          });
        });
      });
    } else {
      counters_note_failure(counters_token(this), 'offline'); return RSVP.reject({offline: true, error: "not online", short_circuit: true}); // item 0.1 (utils/sync_counters.js)
    }
  },
  on_connect: observer('online', function() {
    if(!this || typeof this !== 'object' || typeof this.get !== 'function' || !this.stashes) {
      return;
    }
    var _this = this;
    try {
      if(_this.stashes && typeof _this.stashes.set === 'function') {
        _this.stashes.set('online', _this.get('online'));
      }
      if(_this.get('online') && (!LingoLinq.testing || LingoLinq.sync_testing)) {
        runLater(function() {
          if(_this.isDestroyed || _this.isDestroying) { return; }
          if(_this.stashes && typeof _this.stashes.get === 'function' && _this.stashes.get('auth_settings')) {
            _this.check_for_needs_sync(true, 'reconnect');
          }
          if(typeof _this.getBrowserToken === 'function') {
            _this.tokens = {};
            if(LingoLinq.session) {
              LingoLinq.session.restore(!_this.getBrowserToken());
            }
          }
        }, 500);
      }
    } catch(e) {
      console.warn('Error in on_connect observer:', e);
    }
  }),
  // After login, schedule a background sync check (10s delay so the UI can settle).
  schedulePostLoginSyncIfNeeded: function() {
    var _this = this;
    if(isTesting()) { return; }
    runLater(function() {
      try {
        var svc = _this || window.persistence;
        if(!svc || typeof svc.get !== 'function' || svc.isDestroyed || svc.isDestroying) { return; }
        var stashesSvc = svc.stashes;
        if(!stashesSvc || typeof stashesSvc.get !== 'function') { return; }
        if(stashesSvc.get('allow_local_filesystem_request') === false) {
          capabilities.storage.already_limited_size = true;
        }
        if(!stashesSvc.get_object || typeof stashesSvc.get_object !== 'function') { return; }
        if(!stashesSvc.get_object('just_logged_in', false)) { return; }
        if(!stashesSvc.get('auth_settings')) { return; }
        if(svc._post_login_check_pending) { return; }
        svc._post_login_check_pending = true;
        runLater(function() {
          svc._post_login_check_pending = false;
          if(svc.isDestroyed || svc.isDestroying) { return; }
          if(typeof svc.check_for_needs_sync === 'function') {
            svc.check_for_needs_sync(true);
            stashesSvc.persist_object('just_logged_in', null, false);
          }
        }, svc.post_login_sync_delay || 10 * 1000);
      } catch(e) {
        console.warn('schedulePostLoginSyncIfNeeded:', e);
      }
    }, 0);
  },

  check_for_needs_sync: function(force) {
    try {
      var _this = this;
      if(!_this || typeof _this !== 'object' || typeof _this.get !== 'function') {
        _this = window.persistence;
        if(!_this || typeof _this !== 'object' || typeof _this.get !== 'function') {
          return false;
        }
      }
      force = (force === true);
      if(!_this.stashes || typeof _this.stashes.get !== 'function') {
        return false;
      }

      if(_this.stashes.get('auth_settings') && extrasIsReady()) {
        var synced = _this.get('last_sync_at') || 0;
        var syncable = _this.get('online') && !isTesting() && !_this.get('syncing');
        var interval = _this.get('last_sync_stamp_interval') || (5 * 60 * 1000);
        interval = interval + (0.2 * interval * Math.random());
        if(_this.get('last_sync_event_at')) {
          syncable = syncable && (_this.get('last_sync_event_at') < ((new Date()).getTime() - interval));
        }
        var now = (new Date()).getTime() / 1000;
        if(!isTesting() && capabilities.mobile && !force && loaded && (now - loaded) < (30) && synced > 1) {
          return false;
        } else if(_this.get('auto_sync') === false || _this.get('auto_sync') == null) {
          return false;
        } else if(synced > 0 && (now - synced) > (48 * 60 * 60) && syncable) {
          console.debug('syncing because it has been more than 48 hours');
          _this.sync('self', null, null, 'long_time_since_sync:' + synced + ":" + now).then(null, function() { });
          return true;
        } else if(force || (syncable && _this.get('last_sync_stamp'))) {
          var last_check = _this.get('last_sync_stamp_check');
          if(force || !last_check || (last_check < (new Date()).getTime() - interval)) {
            _this.set('last_sync_stamp_check', (new Date()).getTime());
            _this.ajax('/api/v1/users/self/sync_stamp', {type: 'GET'}).then(function(res) {
              if(_this.isDestroyed || _this.isDestroying) { return; }
              _this.set('last_sync_stamp_check', (new Date()).getTime());
              if(!_this.get('last_sync_stamp') || res.sync_stamp != _this.get('last_sync_stamp')) {
                var not_still_changing = false;
                var cutoff = window.moment && window.moment(res.sync_stamp).add(5, 'minutes');
                var now_m = window.moment && window.moment();
                if(now_m && now_m.toISOString().substring(0, 10) != res.sync_stamp.substring(0, 10)) {
                  not_still_changing = true;
                } else if(cutoff) {
                  not_still_changing = cutoff < window.moment();
                } else {
                  not_still_changing = true;
                }
                if(not_still_changing) {
                  console.debug('syncing because sync_stamp has changed');
                  _this.sync('self', null, null, 'sync_stamp_changed:' + res.sync_stamp + ":" + _this.get('last_sync_stamp')).then(null, function() { });
                }
              }
              if(window.app_state && window.app_state.get('currentUser')) {
                window.app_state.set('currentUser.last_sync_stamp_check', (new Date()).getTime());
                if(res.unread_messages != null) {
                  window.app_state.set('currentUser.unread_messages', res.unread_messages);
                }
                if(res.unread_alerts != null) {
                  window.app_state.set('currentUser.unread_alerts', res.unread_alerts);
                }
              }
            }, function(err) {
              if(_this.isDestroyed || _this.isDestroying) { return; }
              _this.set('last_sync_stamp_check', (new Date()).getTime());
              if(err && err.result && err.result.invalid_token) {
                if(_this.stashes && _this.stashes.get && _this.stashes.get('auth_settings') && !isTesting()) {
                  if(LingoLinq.session && !LingoLinq.session.get('invalid_token')) {
                    LingoLinq.session.check_token(false);
                  }
                }
              }
            });
            return true;
          }
        }
      }
      return false;
    } catch(e) {
      console.warn('Error in check_for_needs_sync:', e);
      return false;
    }
  },

  // TEMPORARILY DISABLED TO DEBUG INITIALIZATION ERROR
  /*
  check_for_needs_sync: observer('refresh_stamp', 'last_sync_at', function(ref) {
    try {
      // Guard: check this before assigning to _this - use window.persistence as fallback
      var _this = this;
      if(!_this || typeof _this !== 'object' || typeof _this.get !== 'function') {
        // Fallback to window.persistence if this is undefined
        _this = window.persistence;
        if(!_this || typeof _this !== 'object' || typeof _this.get !== 'function') {
          console.warn('check_for_needs_sync observer: this and window.persistence are invalid');
          return;
        }
      }
      var force = (ref === true);
      // Guard: ensure service is fully initialized before accessing anything
      if(!_this.stashes || typeof _this.stashes.get !== 'function') {
        return;
      }

      if(_this.stashes.get('auth_settings') && window.lingoLinqExtras && window.lingoLinqExtras.ready) {
      // if last 2 sync attempts failed, last_sync_at should be set to prevent repeated attempts
      var synced = _this.get('last_sync_at') || 0;
      var syncable = _this.get('online') && !isTesting() && !_this.get('syncing');
      // default to checking every 5 minutes
      var interval = _this.get('last_sync_stamp_interval') || (5 * 60 * 1000);
      interval = interval + (0.2 * interval * Math.random()); // jitter
      if(_this.get('last_sync_event_at')) {
        // don't background sync too often
        syncable = syncable && (_this.get('last_sync_event_at') < ((new Date()).getTime() - interval));
      }
      var now = (new Date()).getTime() / 1000;
      if(!isTesting() && capabilities.mobile && !force && loaded && (now - loaded) < (30) && synced > 1) {
        // on mobile, don't auto-sync until 30 seconds after bootup, unless it's never been synced
        // NOTE: the db is keyed to the user, so you'll always have a user-specific last_sync_at
        return false;
      } else if(_this.get('auto_sync') === false || _this.get('auto_sync') == null) {
        // on browsers, don't auto-sync until the user has manually synced at least once
        return false;
      } else if(synced > 0 && (now - synced) > (48 * 60 * 60) && syncable) {
        // if we haven't synced in 48 hours and we're online, do a background sync
        console.debug('syncing because it has been more than 48 hours');
        _this.sync('self', null, null, 'long_time_since_sync:' + synced + ":" + now).then(null, function() { });
        return true;
      } else if(force || (syncable && _this.get('last_sync_stamp'))) {
        // don't check sync_stamp more than once every interval
        var last_check = _this.get('last_sync_stamp_check');
        if(force || !last_check || (last_check < (new Date()).getTime() - interval)) {
          _this.set('last_sync_stamp_check', (new Date()).getTime());
          _this.ajax('/api/v1/users/self/sync_stamp', {type: 'GET'}).then(function(res) {
            _this.set('last_sync_stamp_check', (new Date()).getTime());
            if(!_this.get('last_sync_stamp') || res.sync_stamp != _this.get('last_sync_stamp')) {
              var not_still_changing = false;
              var cutoff = window.moment && window.moment(res.sync_stamp).add(5, 'minutes');
              var now = window.moment && window.moment();
              if(now && now.toISOString().substring(0, 10) != res.sync_stamp.substring(0, 10)) {
                // if the sync_stamp is more than a day off, it
                // should run even if changes have been happening receently
                not_still_changing = true;
              } else if(cutoff) {
                // updated sync_stamp was more than 5 minutes ago,
                // (prevents repeat syncs while mid-edit)
                not_still_changing = cutoff < window.moment();
              } else {
                not_still_changing = true;
              }
              if(not_still_changing) {
                console.debug('syncing because sync_stamp has changed');
                _this.sync('self', null, null, 'sync_stamp_changed:' + res.sync_stamp + ":" + _this.get('last_sync_stamp')).then(null, function() { });
              }
            }
            if(window.app_state && window.app_state.get('currentUser')) {
              window.app_state.set('currentUser.last_sync_stamp_check', (new Date()).getTime());
              if(res.unread_messages != null) {
                window.app_state.set('currentUser.unread_messages', res.unread_messages);
              }
              if(res.unread_alerts != null) {
                window.app_state.set('currentUser.unread_alerts', res.unread_alerts);
              }
            }
          }, function(err) {
            _this.set('last_sync_stamp_check', (new Date()).getTime());
            // TODO: if error implies no connection, consider marking as offline and checking for stamp more frequently
            if(err && err.result && err.result.invalid_token) {
              if(_this.stashes && _this.stashes.get && _this.stashes.get('auth_settings') && !isTesting()) {
                if(LingoLinq.session && !LingoLinq.session.get('invalid_token')) {
                  LingoLinq.session.check_token(false);
                }
              }
            }
          });
          return true;
        }
      }
      }
      return false;
    } catch(e) {
      console.warn('Error in check_for_needs_sync observer:', e);
      return false;
    }
  }),
  */
  // TEMPORARILY DISABLED TO DEBUG INITIALIZATION ERROR
  /*
  check_for_sync_reminder: observer('refresh_stamp', 'last_sync_at', function() {
    try {
      // Guard: check this before assigning to _this - use window.persistence as fallback
      var _this = this;
      if(!_this || typeof _this !== 'object' || typeof _this.get !== 'function') {
        // Fallback to window.persistence if this is undefined
        _this = window.persistence;
        if(!_this || typeof _this !== 'object' || typeof _this.get !== 'function') {
          return;
        }
      }
      // Guard: ensure service is fully initialized before accessing stashes
      if(!_this.stashes || typeof _this.stashes.get !== 'function') {
        return;
      }
    if(_this.stashes.get('auth_settings') && window.lingoLinqExtras && window.lingoLinqExtras.ready) {
      var synced = _this.get('last_sync_at') || 0;
      var now = (new Date()).getTime() / 1000;
      // if we haven't synced in 14 days, remind to sync
      if(synced > 0 && (now - synced) > (14 * 24 * 60 * 60) && !isTesting()) {
        _this.set('sync_reminder', true);
      } else {
        _this.set('sync_reminder', false);
      }
    } else {
      _this.set('sync_reminder', false);
    }
    } catch(e) {
      console.warn('Error in check_for_sync_reminder observer:', e);
    }
  }),
  */
  // TEMPORARILY DISABLED TO DEBUG INITIALIZATION ERROR
  /*
  check_for_new_version: observer('refresh_stamp', function() {
    try {
      // Guard: check this before assigning to _this - use window.persistence as fallback
      var _this = this;
      if(!_this || typeof _this !== 'object' || typeof _this.set !== 'function') {
        // Fallback to window.persistence if this is undefined
        _this = window.persistence;
        if(!_this || typeof _this !== 'object' || typeof _this.set !== 'function') {
          return;
        }
      }
      if(window.LingoLinq && window.LingoLinq.update_version) {
        _this.set('app_needs_update', true);
      }
    } catch(e) {
      console.warn('Error in check_for_new_version observer:', e);
    }
  }),
  */
  
  _setupOnlineListeners: function() {
    var _this = this;
    this.set('online', navigator.onLine);

    // Sync/token restore on reconnect is handled by the on_connect observer
    // when online flips to true; only update state here to avoid duplicate work.
    window.addEventListener('online', function() {
      if(_this.isDestroyed || _this.isDestroying) { return; }
      _this.set('online', true);
    });
    window.addEventListener('offline', function() {
      if(_this.isDestroyed || _this.isDestroying) { return; }
      _this.set('online', false);
    });
    // Cordova notifies on the document object
    document.addEventListener('online', function() {
      if(_this.isDestroyed || _this.isDestroying) { return; }
      _this.set('online', true);
    });
    document.addEventListener('offline', function() {
      if(_this.isDestroyed || _this.isDestroying) { return; }
      _this.set('online', false);
    });
    this._online_check_interval = setInterval(function() { // handle kept so the test harness can stop this wall-clock poller
      try {
        // Guard: ensure service is still valid before accessing properties
        if(!_this || typeof _this.get !== 'function' || _this.isDestroyed || _this.isDestroying) {
          return;
        }
        var online = navigator.online_override || navigator.onLine;
        if(online === true && _this.get('online') === false) {
          _this.set('online', true);
        } else if(online === false && _this.get('online') === true) {
          _this.set('online', false);
        } else if(_this.get('online') === false) {
          // making an AJAX call when offline should have very little overhead
          if(LingoLinq && LingoLinq.session && typeof LingoLinq.session.check_token === 'function') {
            LingoLinq.session.check_token(false).then(function(res) {
              if(res && res.success === false) {
              } else {
                if(_this && typeof _this.set === 'function' && !_this.isDestroyed && !_this.isDestroying) {
                  _this.set('online', true);
                }
              }
            }, function() { });
          }
        }
      } catch(e) {
        console.warn('[persistence] Error in online check interval:', e);
      }
    }, 30000);
  }
});

// Attach DSExtend for backward compatibility with adapters
persistence.DSExtend = {
  grabRecord: function(type, id, opts) {
    // 1. Try to peek for the record
    //    - If peeked but no permissions defined, ignore it
    //    - Otherwise return peeked result
    // 2. Next try local persistence lookup
    //    - If found, push the record and return it
    // 3. Last try calling findRecord as before
    // opts:
    //    - any: allow peeked result even if incomplete
    //    - local: fail instead of trying remote call
    //    - remote: do a .reload unless it's a remote result
  },
  findRecord: function(store, type, id) {
    var _this = this;
    var _super = this._super;
    // Capture window.persistence as fallback in case _this becomes null
    // Use a function to get the current persistence instance (with fallback)
    var getPersistence = function() {
      try {
        // First try _this
        if(_this && typeof _this === 'object' && typeof _this.get === 'function' && !_this.isDestroyed && !_this.isDestroying) {
          return _this;
        }
        // Fallback to window.persistence
        if(window.persistence && typeof window.persistence === 'object' && typeof window.persistence.get === 'function') {
          return window.persistence;
        }
        // Last resort: return a safe stub object that won't crash
        console.warn('[PERSISTENCE] getPersistence: Both _this and window.persistence are null/invalid');
        return null;
      } catch(e) {
        console.error('[PERSISTENCE] getPersistence error:', e);
        return null;
      }
    };
    return new RSVP.Promise(function(find_resolve, find_reject) {
      var after_data = function(local_data) {
        // Wrap in try-catch to catch any null access errors
        try {
          // Guard: ensure persistence is valid before any operations, use fallback if needed
          var persistence = getPersistence();
          if(!persistence || typeof persistence.get !== 'function') {
            return find_reject({error: 'persistence service not available'});
          }
        // first, try looking up the record locally
        var start_with_local = true; 
        var skip_db = false;
        // this.find(type.modelName, id, true);
        // original_find.then(function(data) { original_find.data = data; });
        // var find = original_find;

        var full_id = type.modelName + "_" + id;
        // force_reload should always hit the server, though it can return local data if there's a token error (i.e. session expired)
        try {
          // Re-check persistence is still valid before accessing it
          var persistenceForCheck = persistence;
          if(!persistenceForCheck || typeof persistenceForCheck.get !== 'function') {
            persistenceForCheck = getPersistence();
          }
          if(persistenceForCheck && typeof persistenceForCheck.get === 'function') {
            try {
              // Double-check right before calling .get() to handle race conditions
              var persistenceForOnlineCheck = getPersistence();
              if(persistenceForOnlineCheck && typeof persistenceForOnlineCheck.get === 'function' && !persistenceForOnlineCheck.isDestroyed && !persistenceForOnlineCheck.isDestroying) {
                if((window.persistence && window.persistence.force_reload == full_id) && persistenceForOnlineCheck.get('online')) { 
                  start_with_local = false; 
                }
              }
            } catch(e) {
              console.warn('[PERSISTENCE] Error checking online status in after_data:', e);
            }
            // private browsing mode gets really messed up when you try to query local db, so just don't.
            try {
              if(!persistenceForCheck.stashes || !persistenceForCheck.stashes.get || !persistenceForCheck.stashes.get('enabled')) { 
                skip_db = true; 
              }
            } catch(e) {
              console.warn('[PERSISTENCE] Error checking stashes in after_data:', e);
              skip_db = false;
            }
          } else {
            // If persistence is not available, default to safe behavior
            start_with_local = true;
            skip_db = false;
          }
        } catch(e) {
          console.warn('[PERSISTENCE] Error in after_data checks:', e);
          // Default to safe behavior: try local first, allow DB
          start_with_local = true;
          skip_db = false;
        }

        // this method will be called if a local result is found, or a force reload
        // is called but there wasn't a result available from the remote system
        var local_processed = function(data) {
          data.meta = data.meta || {};
          data.meta.local_result = true;
          if(data[type.modelName] && data.meta && data.meta.local_result) {
            data[type.modelName].local_result = true;
          }
          lingoLinqExtras.meta_push({
            method: 'GET',
            model: type.modelName,
            id: id,
            meta: data.meta
          });
          find_resolve(data);
          // return RSVP.resolve(data);
        };

        var check_remote = function() {
          // Wrap entire function in try-catch to catch any null access errors
          try {
            // if nothing found locally and system is online (and it's not a local-only id), make a remote request
            // Guard: ensure persistence is valid before any operations, use fallback if needed
            var persistence = getPersistence();
            if(!persistence || typeof persistence.get !== 'function') {
              return find_reject({error: 'persistence service not available'});
            }
            var isOnline = false;
            try {
              // Re-check persistence is still valid right before calling .get()
              var persistenceForOnline = getPersistence();
              if(!persistenceForOnline || typeof persistenceForOnline.get !== 'function' || persistenceForOnline.isDestroyed || persistenceForOnline.isDestroying) {
                console.warn('[PERSISTENCE] persistence service became invalid before checking online status');
                return find_reject({error: 'persistence service not available'});
              }
              // Double-check right before the actual .get() call
              if(!persistenceForOnline || typeof persistenceForOnline.get !== 'function') {
                console.warn('[PERSISTENCE] persistence service became invalid between check and .get() call');
                return find_reject({error: 'persistence service not available'});
              }
              isOnline = persistenceForOnline.get('online');
            } catch(e) {
              console.warn('[PERSISTENCE] Error checking online status:', e);
              // If it's a null reference error, return a specific error
              if(e && (e.message && e.message.indexOf('null') !== -1 || e.message && e.message.indexOf('Cannot read') !== -1)) {
                return find_reject({error: 'persistence service became null during operation'});
              }
              return find_reject({error: 'persistence service error'});
            }
          if(isOnline && !id.match(/^tmp[_\/]/) && !id.match(/^tmpimg_/)) {
            // For 'self' user requests, check if we have a token before making the request
            // This prevents 401 errors during app initialization when token isn't loaded yet
            if(type.modelName === 'user' && id === 'self') {
              var has_token = (capabilities && capabilities.access_token && capabilities.access_token !== 'none' && capabilities.access_token !== '') ||
                              (LingoLinq.session && LingoLinq.session.get && LingoLinq.session.get('access_token'));
              if(!has_token) {
                // No token available, skip remote request and use local data or reject
                if(skip_db) {
                  return find_reject({error: 'authentication required', unauthorized: true});
                } else {
                  if(local_data) {
                    return local_processed(local_data);
                  } else {
                    return find_reject({error: 'authentication required', unauthorized: true});
                  }
                }
              }
            }
            // Re-fetch persistence to ensure it's still valid before accessing it
            var persistenceForRemember = getPersistence();
            if(persistenceForRemember && typeof persistenceForRemember.get === 'function' && !persistenceForRemember.isDestroyed && !persistenceForRemember.isDestroying) {
              try {
                // Double-check persistence is still valid right before calling .get()
                var persistenceForSyncing = getPersistence();
                if(persistenceForSyncing && typeof persistenceForSyncing.get === 'function' && !persistenceForSyncing.isDestroyed && !persistenceForSyncing.isDestroying) {
                  if(!persistenceForSyncing.get('syncing')) {
                    if(typeof persistenceForSyncing.remember_access === 'function') {
                      persistenceForSyncing.remember_access('find', type.modelName, id);
                    }
                  }
                }
              } catch(e) {
                console.warn('[PERSISTENCE] Error checking syncing status:', e);
              }
            }
            var error = function(err) {
              var local_fallback = false;
              var tokenFallback = persistence.allowInvalidTokenLocalFallback(err, type, id, !!(getPersistence() && getPersistence().get && getPersistence().get('online')));
              if(tokenFallback === true) { local_fallback = true; }
              else if(tokenFallback === false) { local_fallback = false; }
              else if(err && err.errors && err.errors[0] && err.errors[0].status && err.errors[0].status.toString().substring(0, 1) == '5') {
                // for server errors, allow local results as a fallback
                local_fallback = true;
              } else if(err && err.fakeXHR && err.fakeXHR.status === 0) {
                // for connection errors, allow local results as a fallback
                local_fallback = true;
              } else if(err && err.fakeXHR && err.fakeXHR.status && err.fakeXHR.status.toString().substring(0, 1) == '5') {
                // for other 500 errors, allow local results as a fallback
                local_fallback = true;
              } else if(err && err.fakeXHR && err.fakeXHR.status === 401) {
                // for 401 Unauthorized errors, allow local results as a fallback
                // This handles cases where the request is made before authentication is complete
                local_fallback = true;
              } else if(err && err.errors && err.errors[0] && err.errors[0].status === 401) {
                // for 401 errors in Ember Data format, allow local results as a fallback
                local_fallback = true;
              } else if(err && err.errors && err.errors[0] && err.errors[0].unauthorized) {
                // for unauthorized errors, allow local results as a fallback
                local_fallback = true;
              } else {
                // any other exceptions?
              }
              if(err && !err.error && err.errors) {
                err.error = err.errors[0];
              }
              if(local_fallback) {
                if(skip_db) {
                  find_reject(err);
                } else {
                  if(local_data) {
                    return local_processed(local_data)
                  } else {
                    return find_reject(err);
                  }
                }
              } else {
                return find_reject(err);
              }
            };
            runLater(function() {
              // TODO: maybe just shorter timeout, check if persistence.offline and error then
              // it looks like these super calls is where it's getting eaten...
              // Guard: ensure error function is still valid before calling it
              try {
                if(error && error.skip) { return; }
                if(error && typeof error === 'function') {
                  error.skip = true;
                  error({error: 'timeout'});
                }
              } catch(e) {
                console.warn('[PERSISTENCE] Error in timeout callback:', e);
              }
            }, 15000);
            var id_or_key = id;
            // Re-fetch persistence to ensure it's still valid
            var persistenceForCheck = getPersistence();
            if((persistenceForCheck && persistenceForCheck.force_reload == full_id) || (window.persistence && window.persistence.force_reload == full_id)) {
              if(type.modelName == 'board' && local_data && local_data.board && local_data.board.key) {
                id_or_key = local_data.board.key;
              }
            }
            // Guard: ensure persistence is still valid before calling super, use fallback if needed
            var persistenceForSuper = getPersistence();
            if(!persistenceForSuper || typeof persistenceForSuper !== 'object' || typeof persistenceForSuper.get !== 'function' || persistenceForSuper.isDestroyed || persistenceForSuper.isDestroying) {
              console.warn('[PERSISTENCE] persistence service not available for _super.call()');
              return find_reject({error: 'persistence service not available'});
            }
            // Wrap the entire promise chain in a try-catch to catch any errors
            // Double-check persistence is still valid right before calling _super (race condition protection)
            try {
              var finalPersistenceCheck = getPersistence();
              if(!finalPersistenceCheck || typeof finalPersistenceCheck !== 'object' || typeof finalPersistenceCheck.get !== 'function' || finalPersistenceCheck.isDestroyed || finalPersistenceCheck.isDestroying) {
                console.warn('[PERSISTENCE] persistence service became invalid right before _super.call()');
                return find_reject({error: 'persistence service not available'});
              }
              // Use the freshly checked persistence instance
              persistenceForSuper = finalPersistenceCheck;
              return _super.call(persistenceForSuper, store, type, id_or_key).then(function(record) {
                // Wrap in try-catch to handle any errors in the promise callback
                try {
                  // DEBUGGER HERE, when wifi is off this still gets
                  // called a couple times, but eats the promise for some reason
                  // TODO: maybe check if it's a problem in persistence.ajax
                  if(error.skip) { return; }
                  error.skip = true;
                  // mark the retrieved timestamp for freshness checks
                  if(record && record[type.modelName]) {
                    delete record[type.modelName].local_result;
                    var now = (new Date()).getTime();
                    record[type.modelName].retrieved = now;
                    if(record.images) {
                      record.images.forEach(function(i) { i.retrieved = now; });
                    }
                    if(record.sounds) {
                      record.sounds.forEach(function(i) { i.retrieved = now; });
                    }
                  }
                  var ref_id = null;
                  if(type.modelName == 'user' && id == 'self') {
                    ref_id = 'self';
                  }
                  // store the result locally for future offline access
                  // Guard: ensure persistence is still valid before calling store_eventually, use fallback if needed
                  var persistenceForStore = getPersistence();
                  if(!persistenceForStore || typeof persistenceForStore.store_eventually !== 'function') {
                    find_resolve(record);
                    return RSVP.resolve(record);
                  }
                  return persistenceForStore.store_eventually(type.modelName, record, ref_id).then(function() {
                    find_resolve(record);
                    // return RSVP.resolve(record);
                  }, function() {
                    find_reject({error: "failed to delayed-persist to local db"});
                  });
                } catch(e) {
                  console.error('[PERSISTENCE] Error in _super.then callback:', e);
                  find_resolve(record); // Resolve anyway to prevent hanging
                  return RSVP.resolve(record);
                }
              }, function(err) {
                // Wrap error handler in try-catch
                try {
                  if(error.skip) { return; }
                  error.skip = true;
                  error(err);
                } catch(e) {
                  console.error('[PERSISTENCE] Error in error handler:', e);
                  find_reject({error: 'error handler failed'});
                }
              });
            } catch(e) {
              console.error('[PERSISTENCE] Error calling _super:', e);
              return find_reject({error: 'failed to call super: ' + (e.message || 'unknown')});
            }
          } else {
            // Use fallback if _this is not available
            var persistenceForOffline = getPersistence();
            if(skip_db) {
              return find_reject(persistenceForOffline && persistenceForOffline.offline_reject ? persistenceForOffline.offline_reject() : {error: 'offline'});
            } else {
              if(local_data) {
                return local_processed(local_data)
              } else {
                return find_reject(persistenceForOffline && persistenceForOffline.offline_reject ? persistenceForOffline.offline_reject() : {error: 'offline'});
              }
            }
          }
          } catch(e) {
            console.error('[PERSISTENCE] Error in check_remote:', e);
            return find_reject({error: 'persistence service error: ' + (e.message || 'unknown')});
          }
        };

        if(start_with_local && !skip_db) {
          if(local_data) {
            return local_processed(local_data);
          } else {
            skip_db = true; // already checked db
            return check_remote();
          }
        } else {
          return check_remote();
        }
        } catch(e) {
          console.error('[PERSISTENCE] Error in after_data:', e);
          return find_reject({error: 'persistence service error: ' + (e.message || 'unknown')});
        }
      };

      // Guard: ensure persistence is valid before calling find, use fallback if needed
      var persistenceForFind = getPersistence();
      if(!persistenceForFind || typeof persistenceForFind.find !== 'function') {
        return find_reject({error: 'persistence service not available'});
      }
      persistenceForFind.find(type.modelName, id, true).then(function(data) {
        after_data(data);
      }, function(err) {
        after_data(null);
      })
    });
  },
  createRecord: function(store, type, obj) {
    var _this = this;
    if(_this.get('online')) {
      return new RSVP.Promise(function(create_resolve, create_reject) {
        var tmp_id = null, tmp_key = null;
  //       if(obj.id && obj.id.match(/^tmp[_\/]/)) {
  //         tmp_id = obj.id;
  //         tmp_key = obj.attr('key');
  //         var record = obj.record;
  //         record.set('id', null);
  //         obj = record._createSnapshot();
  //       }
        _this._super(store, type, obj).then(function(record) {
          if(obj.record && obj.record.tmp_key) {
            record[type.modelName].tmp_key = obj.record.tmp_key;
          }
          _this.store(type.modelName, record).then(function() {
            if(tmp_id) {
              _this.remove('board', {}, tmp_id).then(function() {
                create_resolve(record);
              }, function() {
                create_reject({error: "failed to remove temporary record"});
              });
            } else {
              create_resolve(record);
            }
          }, function() {
            if(capabilities.installed_app || _this.get('auto_sync')) {
              create_reject({error: "failed to create in local db"});
            } else {
              create_resolve(record);
            }
          });
        }, function(err) {
          create_reject(err);
        });
      });
    } else {
      var record = _this.convert_model_to_json(store, type.modelName, obj);
      record[type.modelName].changed = true;
      if(record[type.modelName].key && record[type.modelName].key.match(/^tmp_/)) {
        record[type.modelName].tmp_key = record[type.modelName].key;
      }
      if(record[type.modelName].id.match(/^tmp/) && ['board', 'image', 'sound'].indexOf(type.modelName) == -1) {
        return _this.offline_reject();
      }
      return _this.store(type.modelName, record).then(function() {
        return RSVP.resolve(record);
      }, function() {
        return _this.offline_reject();
      });
    }
  },
  updateRecord: function(store, type, obj) {
    var _this = this;
    return new RSVP.Promise(function(update_resolve, update_reject) {
      if(_this.get('online')) {
        if(obj.id.match(/^tmp[_\/]/)) {
          _this.createRecord(store, type, obj).then(function(res) {
            update_resolve(res);
          }, function(err) {
            update_reject(err);
          });
        } else {
          _this._super(store, type, obj).then(function(record) {
            store_updated_record(_this, type.modelName, obj, record).then(function() {
              update_resolve(record);
            }, function() {
              // Server succeeded; local cache failed. Resolve anyway so caller does not see false error.
              console.warn('updateRecord: server succeeded but local store failed', type.modelName);
              update_resolve(record);
            });
          }, function(err) {
            update_reject(err);
          });
        }
      } else {
        var record = _this.convert_model_to_json(store, type.modelName, obj);
        record[type.modelName].changed = true;
        var keep = function() { return keep_queued_keys(type.modelName, record).then(function() { return _this.store(type.modelName, record); }); }; (type.modelName === 'user' ? in_turn(keep) : keep()).then(function() {
          update_resolve(record);
        }, function() {
          update_reject({offline: true, error: "not online"});
        });
      }
    });
  },
  deleteRecord: function(store, type, obj) {
    // need raw object
    var _this = this;
    return new RSVP.Promise(function(delete_resolve, delete_reject) {
      if(_this.get('online')) {
        _this._super(store, type, obj).then(function(record) {
          _this.remove(type.modelName, record).then(function() {
            delete_resolve(record);
          }, function() {
            delete_reject({error: "failed to delete in local db"});
          });
        }, function(err) {
          delete_reject(err);
        });
      } else {
        var record = _this.convert_model_to_json(store, type.modelName, obj);
        _this.remove(type.modelName, record, null, true).then(function() {
          delete_resolve(record);
        }, function(err) {
          delete_reject(err);
        });
      }
    });
  },
  findAll: function(store, type, id) {
    debugger;
  },
  query: function(store, type, query) {
    if(this.get('online')) {
      var res = this._super(store, type, query);
      return res;
    } else {
      return this.offline_reject();
    }
  }
};

// window.persistence will be set in initializer after service is created

// Defined after DSExtend so adding it does not shift ember/no-runloop
// fingerprints inside findRecord. Online user/self must not resolve from
// IndexedDB on an invalid token; boards and offline self still can.
persistence.allowInvalidTokenLocalFallback = function(err, type, id, still_online) {
  if(!(err && (err.invalid_token || (err.result && err.result.invalid_token)))) {
    return null;
  }
  if(!still_online) { return true; }
  var modelName = type && type.modelName;
  return !(modelName === 'user' && (id === 'self' || id === 'me'));
};

// Sync startup and checks restored 2026-10-26. CoughDrop ran these for every view from its
// persistence setup() and observers; the January 2026 service migration switched them off
// (887351945), so a new device never synced on its own and only Modern view prepared local files.
// See docs/task-management/2026-10-26_restore-persistence-setup.md. Added with reopen, after the
// class, so the ESLint baseline rows above do not shift.
var AUTO_SYNC_BACKOFF_MS = 30 * 60 * 1000;
var AUTO_SYNC_BACKOFF_MAX_MS = 6 * 60 * 60 * 1000;
var RECONNECT_FAILURE_WINDOW_MS = 5 * 1000;
// A dropped request is {fakeXHR: {status: 0}, message, result} (utils/extras.js ajax_reject;
// fakeXHR leaves status 0 when the browser reports none). persistence.ajax rejects
// {offline: true, short_circuit: true} when it already knows there is no connection.
// time_promise rejects {error: 'promise timed out:...'} when the request never returns.
function network_error_shape(err) {
  if(!err) { return false; }
  if(err.offline || err.short_circuit) { return true; }
  var xhr = err.fakeXHR || (err._result && err._result.fakeXHR);
  if(xhr && xhr.status === 0) { return true; }
  return typeof err.error === 'string' && err.error.indexOf('promise timed out:') === 0;
}
function sync_error_is_network(err) {
  // `network: true` is the sanitized reload failure (no xhr, so no response body).
  if(err && err.network === true) { return true; }
  return network_error_shape(err) || network_error_shape(err && err.cause);
}
persistence.reopen({
  init() {
    this._super(...arguments);
    if(!isTesting()) {
      // Every route and component injects this service, so a startup error must not stop it
      // being created (setup() rethrows); the app then runs without automatic sync.
      try {
        this.start_sync_state();
      } catch(e) {
        console.warn('[PERSISTENCE] start_sync_state failed:', e);
      }
    }
  },
  // Load the device's last sync time (setup(); a device with no saved sync sets 1, which starts its
  // first sync through check_for_needs_sync's 48-hour branch), turn on the periodic check, and
  // prepare local files once the device is ready.
  start_sync_state: function() {
    var _this = this;
    _this.set('_sync_checks_enabled', true);
    _this.setup();
    if(lingoLinqExtras && lingoLinqExtras.advance && typeof lingoLinqExtras.advance.watch === 'function') {
      lingoLinqExtras.advance.watch('device', function() {
        if(_this.isDestroyed || _this.isDestroying) { return; }
        _this.prepare_local_files();
      });
    }
  },
  // Detect device file storage and prime the local file caches, once per app start. Without this,
  // synced pictures are not saved as files (prime_caches and the file writers read local_system).
  // Modern view's board route waits on the same promise (routes/user/board-detail.js).
  prepare_local_files: function() {
    var _this = this;
    if(_this.get('primed')) { return RSVP.resolve(); }
    if(!_this.stashes || typeof _this.stashes.get !== 'function' || !_this.stashes.get('auth_settings')) {
      return RSVP.resolve();
    }
    if(_this._prepare_local_files_promise) { return _this._prepare_local_files_promise; }
    var ensure_local = RSVP.resolve();
    var local = _this.get('local_system');
    if(!local || local.available === undefined) {
      ensure_local = capabilities.storage.status().then(function(res) {
        if(_this.isDestroyed || _this.isDestroying) { return; }
        if(res.available && !res.requires_confirmation) {
          res.allowed = true;
        }
        _this.set('local_system', res);
      }, function() {
        return RSVP.resolve();
      });
    }
    var clear_if_unprimed = function() {
      if(!_this.get('primed')) { _this._prepare_local_files_promise = null; }
    };
    _this._prepare_local_files_promise = ensure_local.then(function() {
      var local_after = _this.get('local_system');
      if(_this.isDestroyed || _this.isDestroying || !local_after || !local_after.available || !local_after.allowed) {
        _this.primed = true; // nothing to prime, and find_url waits on this
        return RSVP.resolve();
      }
      return _this.prime_caches(true).then(null, function() {
        return RSVP.resolve();
      });
    }).then(clear_if_unprimed, clear_if_unprimed);
    return _this._prepare_local_files_promise;
  },
  // CoughDrop re-ran the sync check on every app tick and whenever last_sync_at changed. The method
  // limits server stamp checks to the user's interval. Off until start_sync_state runs.
  sync_check_watcher: observer('refresh_stamp', 'last_sync_at', function() {
    if(!this.get('_sync_checks_enabled') || this.isDestroyed || this.isDestroying) { return; }
    this.check_for_needs_sync();
  }),
  check_for_needs_sync: function(force, trigger) {
    // A forced check skips the method's own "already syncing" test; never start a second sync.
    if(this.get('syncing')) { return false; }
    // After the web sign-in that skips the reload, the open database is still the signed-out one,
    // and syncing would write this user's boards into it. Wait for the next app start.
    if(!this.local_db_is_current_user()) { return false; }
    // Only the sign-in check skips the back-off. A reconnect (on_connect) is forced so it checks at
    // once, but on a flaky network it would otherwise retry the failed sync on every reconnect.
    var skips_backoff = force === true && trigger !== 'reconnect';
    var in_backoff = this.get('auto_sync_backoff_until') > (new Date()).getTime();
    // One reconnect may pass the back-off after a dropped connection, or a failure that
    // landed within a few seconds of the offline flip. The skip is then blocked until
    // that back-off ends, so a flaky link cannot retry on every reconnect. #1229.
    var skip_for_reconnect = trigger === 'reconnect' && in_backoff && this.reconnect_may_skip_backoff();
    if(!skips_backoff && in_backoff && !skip_for_reconnect) { return false; }
    if(skip_for_reconnect) {
      this._reconnect_skip_block_until = this.get('auto_sync_backoff_until');
      this._auto_sync_failure_at = null;
      this._auto_sync_failure_network = false;
    }
    // A device that has never finished a sync cannot get in through the stamp check. Login already
    // copied the server stamp (services/app-state.js:4180), and the failure branch sets
    // last_sync_event_at, so the 48-hour branch is not syncable for about five minutes. Start that
    // sync directly. A device that has synced still uses the stamp check.
    if(skip_for_reconnect && !this.sync_clock_advances_on_failure() && this.get('online') && this.get('auto_sync') !== false && this.get('auto_sync') != null && extrasIsReady()) {
      var syncedAt = this.get('last_sync_at') || 0;
      var nowSeconds = (new Date()).getTime() / 1000;
      this.sync('self', null, null, 'long_time_since_sync:' + syncedAt + ':' + nowSeconds).then(null, function() { });
      return true;
    }
    return this._super(...arguments);
  },
  // The database is chosen once per app start from the signed-in user (capabilities.setup_database).
  // Unknown (no database name, or signed out) counts as the current user's.
  local_db_is_current_user: function() {
    var match = (capabilities.db_name || '').match(/^lingolinqStorage::(.*)===/);
    var auth = this.stashes && typeof this.stashes.get_object === 'function' && this.stashes.get_object('auth_settings', true);
    if(!match || !auth || !auth.user_name) { return true; }
    return match[1] === auth.user_name;
  },
  sync: function(user_id, force, ignore_supervisees, sync_reason) {
    if(ignore_supervisees) { return this._super(...arguments); }
    this._root_sync_reason = sync_reason || 'manual_sync';
    // A cancelled sync ends in the failure branch, which stashes last_sync_status 'failed'. The user
    // stopped it, so put back the last real result (read after a reload by the Modern home notice,
    // and by the two-failures pause). The cancel is the sync id, not one flag: the next root sync
    // used to clear that flag before this rejection ran, so the stop was stored as a failure (#1230).
    var _this = this;
    var last_status = this.stashes && this.stashes.get('last_sync_status');
    var promise = this._super(...arguments);
    var my_id = this._this_call_sync_id;
    if(my_id && my_id !== this._canceled_sync_id) { this.set('root_sync_canceled', false); }
    return promise.then(null, function(err) {
      if(my_id && my_id === _this._canceled_sync_id && !_this.isDestroyed && _this.stashes) {
        _this.stashes.persist('last_sync_status', last_status);
        if(_this.get('sync_progress.sync_id') === my_id) { _this.set('sync_progress', null); }
      } else if(_this.sync_is_automatic()) {
        _this._auto_sync_failure_at = (new Date()).getTime();
        _this._auto_sync_failure_network = _this.sync_failure_is_network(err);
      }
      return RSVP.reject(err);
    });
  },
  cancel_sync: function() {
    if(this.get('sync_progress')) {
      this._canceled_sync_id = this.get('sync_progress.sync_id');
      this.set('root_sync_canceled', true);
    }
    return this._super(...arguments);
  },
  // Only check_for_needs_sync starts a sync with these reasons. Every other sync came from something
  // the user did (the Sync button, pushing to the cloud, changing the home board or the sidebar),
  // and supervisee syncs share their root sync's reason.
  sync_is_automatic: function() {
    return reason_is_automatic(this._root_sync_reason);
  },
  // A failure may move last_sync_at only after a finished sync (a time greater than the
  // sentinel 1). That sentinel is a new device's only way into check_for_needs_sync's
  // 48-hour branch. Login copies a stamp first (services/app-state.js, the sessionUser
  // observer), so last_sync_stamp is not this signal. #1229.
  sync_clock_advances_on_failure: function() {
    return (this.get('last_sync_at') || 0) > 1;
  },
  // True when this automatic failure, or the error it replaced, is a dropped connection.
  sync_failure_is_network: function(err) {
    return sync_error_is_network(err);
  },
  // The offline event can arrive after the failure. Record it so a reconnect can see
  // that the two were a few seconds apart (check_for_needs_sync, trigger 'reconnect').
  offline_flip_watcher: observer('online', function() {
    if(this.isDestroyed || this.isDestroying) { return; }
    if(this.get('online') === false) { this._offline_at = (new Date()).getTime(); }
  }),
  reconnect_may_skip_backoff: function() {
    if(this._reconnect_skip_block_until > (new Date()).getTime()) { return false; }
    var failedAt = this._auto_sync_failure_at;
    if(!failedAt) { return false; }
    if(this._auto_sync_failure_network) { return true; }
    var offlineAt = this._offline_at || 0;
    return Math.abs(offlineAt - failedAt) < RECONNECT_FAILURE_WINDOW_MS;
  },
  // A sync the app started on its own backs off after failing (30 minutes, doubling to 6 hours)
  // instead of retrying every interval; a sync that completes resets it. Decided 2026-10-26.
  sync_backoff_watcher: observer('sync_status', function() {
    var status = this.get('sync_status');
    if(status === 'succeeded' || status === 'finished') {
      // last_sync_at is set only once the lastSync store resolves; until then the check would see
      // this sync's start time and could start another full sync, so record the finish now.
      this.set('last_sync_event_at', (new Date()).getTime());
      this.set('auto_sync_failures', 0);
      this.set('auto_sync_backoff_until', null);
      this._auto_sync_failure_at = null;
      this._auto_sync_failure_network = false;
      this._reconnect_skip_block_until = null;
    } else if(status === 'failed' && this.sync_is_automatic() && this.get('online')) {
      // Not after a failure while offline: coming back online retries that one (on_connect).
      var failures = (this.get('auto_sync_failures') || 0) + 1;
      var wait = Math.min(AUTO_SYNC_BACKOFF_MS * Math.pow(2, failures - 1), AUTO_SYNC_BACKOFF_MAX_MS);
      this.set('auto_sync_failures', failures);
      this.set('auto_sync_backoff_until', (new Date()).getTime() + wait);
    }
  }),
  // The device has one sync_status and one stashed last_sync_status. Those belong to the
  // signed-in person. A root sync for someone else (a supervisee's profile Sync button passes
  // that person's global id, controllers/user/index.js) still runs and still clears
  // sync_progress, but it must not publish a result. 'self', a null id, and a missing
  // signed-in id keep the old behavior: tests and a sync that starts before login still
  // publish. auth_settings.user_id (session token check) and the user record id are both
  // the global id (session_controller.rb token_check, lib/json_api/user.rb). #1230.
  sync_status_is_for_signed_in_user: function(user_id) {
    if(user_id == null || user_id === 'self') { return true; }
    var auth = this.stashes && this.stashes.get_object && this.stashes.get_object('auth_settings', true);
    if(!auth || auth.user_id == null || auth.user_id === '') { return true; }
    return String(user_id) === String(auth.user_id);
  }
});

export default persistence;
// Placed last so the import does not shift the ESLint baseline rows above. Imports are hoisted.
import boardRevocation from '../utils/board_revocation';
import { keep_queued_keys, replay_save_options, store_updated_record } from '../utils/preference_save'; import { has_command, in_turn, store_user_row, replay_supervisor_commands } from '../utils/queued_supervisor_command';
import { note_failed_write, failed_write_count, end_sync_if_storage_failed, writes_failed_since } from '../utils/storage_failures';
import offlineSyncSeeds from '../utils/offline_sync_seeds';
import { queue_eventual_store } from '../utils/eventual_store_queue';
import { is_permanent_upload_url } from '../utils/permanent_upload'; import { picture_slots, server_slots, save_or_join, is_server_picture, through_server, url_fingerprint } from '../utils/picture_downloads';
import { on_uploads_cdn, is_web_page } from '../utils/direct_fetch';
import { picture_kept_in_database, usable_database_copy, walk_stores_picture } from '../utils/database_picture';
import { sync_request, wait_limit_ms, lookup_limit_ms, same_board } from '../utils/sync_board_wait'; import { BOARD_RELOAD_MS, USER_RELOAD_MS, keep_stored_board, check_reloaded, claim_board_retry, note_device_boards, known_on_device, stored_this_sync, note_answered, answered_refs } from '../utils/sync_board_fallback'; import { create_parking, register_parking, wake_parked, retry_delay, when_slot_free } from '../utils/board_retry'; import { note_board_root, root_for_link, with_errors, confirmed_statuses, live_board_errors, content_error, note_board_written, note_warning } from '../utils/sync_rollup'; import { record_sync_log, restore_sync_log } from '../utils/sync_log_store'; import { restore_board_verdicts } from '../utils/board_verdicts';
import { usable_copy } from '../utils/board_device_copy';
import { reason_is_automatic, merge_follow_up } from '../utils/sync_follow_up';

// A root sync requested while another runs used to do nothing: the base gave it its own id, check_first (in sync
// above) skipped every step because sync_progress kept the running sync's id, and its promise never settled. A home
// board picked mid-sync then waited for the next stamp check while the drawer said "ready". Now each person gets one
// pending follow-up, started when the running sync settles (section 19 of
// docs/task-management/2026-11-10_offline-followup-proposals.md). This reopen wraps the root sync wrapper above, so
// it decides before that wrapper writes _root_sync_reason. Placed last so the ESLint baseline rows above do not move.
persistence.reopen({
  // True while a follow-up for the signed-in person waits; the sync drawer stays on 'syncing' (services/sync-notice.js).
  follow_up_sync_pending: false,
  // Sync Details offers Cancel while the person's own sync runs or waits behind another one (a supervisor's sync of a
  // communicator never writes sync_status, yet the drawer says syncing through follow_up_sync_pending).
  sync_cancelable: computed('sync_status', 'follow_up_sync_pending', function() {
    return this.get('sync_status') === 'syncing' || !!this.get('follow_up_sync_pending');
  }),
  // The signed-in person's id from the session (auth_settings), or null when nobody is signed in.
  signed_in_auth_user_id: function() {
    var auth = this.stashes && this.stashes.get_object && this.stashes.get_object('auth_settings', true);
    return (auth && auth.user_id) || null;
  },
  sync: function(user_id, force, ignore_supervisees, sync_reason) {
    if(ignore_supervisees) { return this._super(...arguments); }
    var running = this.running_root_sync();
    if(running) {
      if(reason_is_automatic(sync_reason)) { return running.promise; }
      return this.queue_follow_up_sync(user_id, force, sync_reason);
    }
    // Entries left behind by a sync that stopped being tracked without settling: nothing will start them.
    if(!this._starting_follow_up && this._follow_up_syncs && this._follow_up_syncs.length) { this.drop_follow_up_syncs({error: "sync stopped"}); }
    var promise = this._super(...arguments);
    var my_id = this._this_call_sync_id;
    // Tracked only once the base passed its "extras not ready" wait and took sync_progress (sync above): the waiting
    // call comes back through this method, and tracking the outer call would queue the inner one behind it forever.
    if(my_id && this.get('sync_progress.sync_id') === my_id) {
      var _this = this;
      var mine = { id: my_id, promise: promise };
      this._running_root_sync = mine;
      var settled = function() {
        if(_this._running_root_sync !== mine) { return; }
        _this._running_root_sync = null;
        _this.start_follow_up_sync();
      };
      promise.then(settled, settled);
    }
    return promise;
  },
  // The tracked root sync, while sync_progress still carries its id (stop_sync_for_sign_out and cleanup clear sync_progress).
  running_root_sync: function() {
    var running = this._running_root_sync;
    return (running && running.id === this.get('sync_progress.sync_id')) ? running : null;
  },
  queue_follow_up_sync: function(user_id, force, sync_reason) {
    var queue = this._follow_up_syncs = this._follow_up_syncs || [];
    // One entry per person: 'self' and the signed-in person's own id name the same person (the user page reloads by
    // model.id, controllers/user/index.js; the home-board flows and the Sync button ask for 'self').
    var me = this.signed_in_auth_user_id();
    var person = function(id) { return (id === 'self' || (me && String(id) === String(me))) ? 'self' : String(id); };
    var entry = queue.find(function(e) { return person(e.user_id) === person(user_id); });
    if(!entry) {
      entry = { user_id: user_id, queued_for: this.signed_in_auth_user_id() }; // who was signed in when it was asked for
      entry.promise = new RSVP.Promise(function(resolve, reject) { entry.resolve = resolve; entry.reject = reject; });
      // A caller without a rejection handler (components/push-to-cloud.js) must not raise an unhandled rejection
      // when its follow-up is dropped; callers that listen still get the rejection.
      entry.promise.then(null, function() { });
      queue.push(entry);
    }
    merge_follow_up(entry, force, sync_reason);
    this.note_follow_up_syncs();
    return entry.promise;
  },
  start_follow_up_sync: function() {
    var queue = this._follow_up_syncs || [];
    if(!queue.length || this.isDestroyed || this.isDestroying) { return; }
    // A device that went offline would only report "Sync failed"; a database that is not the signed-in person's must
    // not receive their boards (check_for_needs_sync refuses the same).
    if(!this.get('online')) { this.drop_follow_up_syncs({error: "not online"}); return; }
    if(!this.local_db_is_current_user()) { this.drop_follow_up_syncs({error: "signed out"}); return; }
    var entry = queue.shift();
    // Asked for in a session that has since ended (a callback that ran after sign-out): never start it for the next
    // person, or on the login page.
    if(entry.queued_for !== this.signed_in_auth_user_id()) {
      entry.reject({error: "signed out"});
      this.note_follow_up_syncs();
      this.start_follow_up_sync();
      return;
    }
    if(entry.needs_auto_sync && !this.get('auto_sync')) {
      entry.reject({error: "automatic sync is off"});
      this.note_follow_up_syncs();
      this.start_follow_up_sync();
      return;
    }
    // Started before the drawer flag is recomputed, so sync_status is already 'syncing' when the hold lifts.
    var promise;
    this._starting_follow_up = true;
    try {
      promise = this.sync(entry.user_id, entry.force, null, entry.reason);
    } finally {
      this._starting_follow_up = false;
    }
    this.note_follow_up_syncs();
    promise.then(entry.resolve, entry.reject);
  },
  // Rejects every pending follow-up at once: on cancel, at sign-out (services/app-state.js clear_user_state), and when
  // a follow-up cannot start.
  drop_follow_up_syncs: function(err) {
    var queue = this._follow_up_syncs || [];
    this._follow_up_syncs = [];
    this.note_follow_up_syncs();
    queue.forEach(function(entry) { entry.reject(err); });
  },
  // A follow-up for someone else (a supervisor's Sync on a communicator's page) never writes sync_status, so only the
  // signed-in person's holds the drawer.
  note_follow_up_syncs: function() {
    var _this = this;
    var mine = (this._follow_up_syncs || []).some(function(entry) { return _this.sync_status_is_for_signed_in_user(entry.user_id); });
    if(this.get('follow_up_sync_pending') !== mine) { this.set('follow_up_sync_pending', mine); }
  },
  // A cancelled sync can still resolve: the board walk resolves once it reads the cancel (nextBoard). Called by the base
  // sync's success branch before it writes anything: the boards were not all saved, so it reports no success, stashes no
  // result and moves neither the sync clock nor the stamps (the next sync must still run). It records the event time
  // (as the failure branch does) so the automatic check does not restart a sync right after Cancel, and logs the cancel.
  // Section 22 of docs/task-management/2026-11-10_offline-followup-proposals.md. Returns true when it ended the sync.
  end_canceled_sync: function(sync_id, user_id, user_name, force, writes_before) {
    if(!sync_id || this._canceled_sync_id !== sync_id) { return false; }
    // What the cancelled sync saved and what failed, read before sync_progress is cleared: as the failure branch, only
    // downloads that finished count as saved, and every user's recorded errors are kept with the roots (Sync Details'
    // stopped cards; PR #1328's offline list hides another owner's liked board on its error).
    var progress = this.get('sync_progress');
    var reached = Utils.uniq(confirmed_statuses((progress && progress.board_statuses) || [], progress), function(s) { return s.id; });
    var statuses = with_errors(reached, live_board_errors(progress));
    var roots = (progress && progress.board_roots) || {};
    // A board write failed since the sync began (`writes_before`, from sync): as the failure branch. Not told when it
    // began, nothing is checked (the count lasts the session, utils/storage_failures.js).
    var storage_failed = writes_before !== undefined && writes_failed_since(this, writes_before);
    this.set('sync_progress', null);
    if(this._active_root_sync_id === sync_id && this.sync_status_is_for_signed_in_user(user_id)) { this.set('sync_status', null); }
    var log = [].concat(this.get('sync_log') || []);
    log.push({ user_id: user_name, manual: force, canceled: true, finished: new Date(), statuses: statuses, roots: roots, confirmed: true, storage_failed: storage_failed || undefined, summary: i18n.t('sync_canceled_summary', "Sync canceled"), counters: finish_counters(sync_id, { storage_failures: writes_before !== undefined ? failed_write_count(this) - writes_before : 0 }) || undefined }); // item 0.1 (utils/sync_counters.js)
    this.set('sync_log', record_sync_log(this, log)); // utils/sync_log_store.js
    this.set('sync_log_rand', Math.random());
    this.set('last_sync_event_at', (new Date()).getTime());
    return true;
  },
  // Requests made before a cancel are dropped at once; one made after it queues and runs when the cancelled sync ends.
  // Cancelling a running sync also pauses automatic syncing (Traci, 2026-11-12): otherwise the stamp check started it
  // again about 5 minutes later, every time.
  cancel_sync: function() {
    this.drop_follow_up_syncs({error: "canceled"});
    if(this.get('sync_progress') && !this.get('sync_progress.canceled')) { this.pause_automatic_sync(); }
    var res = this._super(...arguments);
    // A sync waiting for its queued writes stops waiting, after the cancel is recorded above, and ends as cancelled
    // (end_canceled_sync). The writes go on in the background.
    if(this._sync_write_drain) { this._sync_write_drain.stop(); }
    return res;
  },
  // Before a root sync reports its result: wait until the records it queued for the device (the adapter's
  // store_eventually, both persistence copies) are written, at most SYNC_WRITES_MS (`sync_write_limit_ms` in tests).
  // The status stays 'syncing' meanwhile, so the drawer keeps saying it is saving. At the limit, each board the sync
  // downloaded that is not yet on the device becomes an error, so the sync ends 'finished' and Sync Details lists the
  // board as not saved. Supervisees' syncs run inside the root sync, so only the root waits; Cancel stops the wait
  // (cancel_sync above). Issue #1341, docs/task-management/2026-11-29_sync-success-after-writes.md.
  await_sync_writes: function(user_id) {
    var _this = this;
    if(this.get('sync_progress.root_user') != user_id || this.get('sync_progress.canceled')) { return RSVP.resolve(); } // cancelled during the walk: no wait for Cancel to stop (#1450 review)
    var owners = eventual_owners(this);
    if(!writes_pending(owners)) { return RSVP.resolve(); }
    var drain = drain_eventual_stores(owners, { limit_ms: this.sync_write_limit_ms || SYNC_WRITES_MS });
    this._sync_write_drain = drain;
    return drain.promise.then(function(res) {
      if(_this._sync_write_drain === drain) { _this._sync_write_drain = null; }
      var progress = _this.get('sync_progress');
      if(res.result !== 'timed_out' || !progress || progress.canceled) { return; }
      var unsaved = unsaved_board_errors(progress, i18n.t('sync_board_not_saved_yet', "Not saved on this device yet. Sync again to save it."));
      if(unsaved.length > 0) { _this.set('sync_progress.errors', (progress.errors || []).concat(unsaved)); }
    });
  },
  // The device's copy of a board, when it opens offline (utils/board_device_copy.js usable_copy), or a rejection. By
  // global id: a key lookup scans every board row (#1212). Used by board_lookup's reload branch above.
  device_board_row: function(record) {
    return time_promise(this.find('board', record.get('global_id') || record.get('id')), 'device board row').then(function(row) {
      return usable_copy(row) ? row : RSVP.reject({error: 'no usable copy'});
    });
  },
  // For a parked board being tried again (board_lookup's reload branch above), the device's complete copy stored
  // during this sync, put in the store as the sync puts a cached row (sync_boards, "push already-cached record"), or
  // null when there is none, or putting it in the store fails, and the board is downloaded as before
  // (utils/sync_board_fallback.js stored_this_sync). `listed_revision` is the server's revision for the board, if listed.
  board_stored_this_sync: function(id, record, listed_revision) {
    var _this = this;
    return stored_this_sync(this.get('sync_progress'), id, record, function(rec) { return _this.device_board_row(rec); }, listed_revision).then(function(row) {
      return row ? LingoLinq.store.push({ data: { id: row.id, type: 'board', attributes: row } }) : null;
    }).then(null, function() { return null; });
  },
  // The back-off that follows a failed automatic sync (sync_backoff_watcher): 30 minutes, doubling to 6 hours, reset by a
  // finished sync. It only gates check_for_needs_sync, so the Sync button and the syncs a person's own changes start
  // still run. No failure time is recorded, so a reconnect does not skip it (reconnect_may_skip_backoff).
  pause_automatic_sync: function() {
    var count = (this.get('auto_sync_failures') || 0) + 1;
    var wait = Math.min(AUTO_SYNC_BACKOFF_MS * Math.pow(2, count - 1), AUTO_SYNC_BACKOFF_MAX_MS);
    this.set('auto_sync_failures', count);
    this.set('auto_sync_backoff_until', (new Date()).getTime() + wait);
  },
  // No-reload sign-out (auth_spa_transition; services/app-state.js clear_user_state): the running sync stops and
  // leaves nothing for the next person. Not cancel_sync: it pauses automatic syncing, which the next person would
  // inherit, and logs "Sync canceled" under the previous person's name (end_canceled_sync). The sync's id is kept
  // (sync_signed_out) because clearing sync_progress alone does not stop it: the step after the user reload rebuilds
  // sync_progress without the id, and then the walk runs and the sync's end logs and sets its status.
  stop_sync_for_sign_out: function() {
    var progress = this.get('sync_progress');
    if(progress && progress.sync_id) { this._signed_out_syncs = this._signed_out_syncs || {}; this._signed_out_syncs[progress.sync_id] = true; }
    if(progress) { this.set('sync_progress.canceled', true); wake_parked(progress); } // a parked board retry resumes now and stops
    this.set('sync_progress', null);
    this.set('sync_status', null);
    if(this._sync_write_drain) { this._sync_write_drain.stop(); } // a sync waiting for its queued writes stops waiting, as on Cancel
  },
  sync_signed_out: function(sync_id) {
    return !!(sync_id && sync_id !== true && this._signed_out_syncs && this._signed_out_syncs[sync_id]);
  }
});
import { is_stale_item, drop_stale_head } from '../utils/url_store_queue';
import { optional_picture, picture_ms_left } from '../utils/optional_picture'; import { save_sidebar_pictures } from '../utils/sidebar_pictures';
import { failure_cause, content_failure, settle_content, content_entry, retry_content, is_content_entry, judge_content, content_warning } from '../utils/board_content_retry';
import { forget_refused_preserve } from '../utils/refused_preserve';
import { begin as begin_counters, finish as finish_counters, token as counters_token, request_started as counters_request_started, request_ended as counters_request_ended, note_failure as counters_note_failure, media_saved as counters_media_saved, board_fetched as counters_board_fetched, base64_bytes } from '../utils/sync_counters'; // item 0.1
import { eventual_owners, track_eventual_write, writes_pending, drain_eventual_stores, unsaved_board_errors, SYNC_WRITES_MS } from '../utils/sync_write_drain'; // a sync's result waits for its queued writes (#1341)
import { snapshot_for_sync, start_limited, SUPERVISEE_SYNC_LIMIT } from '../utils/supervisee_snapshot'; // last, so the line-anchored lint baseline holds (#1606)
