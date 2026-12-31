import EmberObject from '@ember/object';
import { isTesting } from '@ember/debug';
import { set as emberSet, get as emberGet } from '@ember/object';
import {
  later as runLater,
  cancel as runCancel,
  run
} from '@ember/runloop';
import RSVP from 'rsvp';
import $ from 'jquery';
import LingoLinq from '../app';
import lingoLinqExtras from './extras';
import stashes from './_stashes';
import speecher from './speecher';
import i18n from './i18n';
import contentGrabbers from './content_grabbers';
import Utils from './misc';
import modal from './modal';
import capabilities from './capabilities'; import encode_ios_file_link from './ios_file_link';
import rewriteBrokenSymbolUrl from './symbol-url'; import { walk_stores_picture } from './database_picture';
import { observer } from '@ember/object';
import { computed } from '@ember/object';

var valid_stores = ['user', 'board', 'image', 'sound', 'settings', 'dataCache', 'buttonset'];
var loaded = (new Date()).getTime() / 1000;

// CRITICAL: Set window.persistence EARLY at module load time
// This ensures any code that runs before the service initializes has a safe placeholder
// The placeholder will be replaced by the real service instance when it initializes
if(!window.persistence || typeof window.persistence.get !== 'function') {
  if (!isTesting() && typeof window.Testem === 'undefined' && (window.LingoLinq || {}).verboseDebug) { console.log('[PERSISTENCE MODULE] Setting early window.persistence placeholder'); }
  window.persistence = {
    // Safe placeholder properties
    online: navigator.onLine !== false,
    syncing: false,
    last_sync_at: null,
    last_sync_stamp: null,
    sync_progress: null,
    sync_stamps: {},
    auto_sync: false,
    local_system: {},
    // Safe get method - returns null for any property access
    get: function(key) {
      // Check if we have a real service now (the placeholder may have been replaced)
      if(window._realPersistence && typeof window._realPersistence.get === 'function') {
        return window._realPersistence.get(key);
      }
      // Return safe defaults for common properties
      if(key === 'online') return this.online;
      if(key === 'syncing') return this.syncing;
      if(key === 'auto_sync') return this.auto_sync;
      if(key === 'last_sync_at') return this.last_sync_at;
      if(key === 'last_sync_stamp') return this.last_sync_stamp;
      if(key === 'sync_progress') return this.sync_progress;
      if(key === 'sync_stamps') return this.sync_stamps;
      if(key && key.indexOf('sync_progress.') === 0) {
        var progressKey = key.slice('sync_progress.'.length);
        return this.sync_progress ? this.sync_progress[progressKey] : null;
      }
      if(key && key.indexOf('local_system') === 0) return null;
      return null;
    },
    // Safe set method - stores property on placeholder
    set: function(key, value) {
      // Check if we have a real service now
      if(window._realPersistence && typeof window._realPersistence.set === 'function') {
        return window._realPersistence.set(key, value);
      }
      this[key] = value;
      return value;
    },
    // Placeholder for addObserver (used by some code)
    addObserver: function() {},
    removeObserver: function() {},
    // Placeholder for common methods - return promises that reject gracefully
    find: function() { return RSVP.reject({error: 'persistence not ready'}); },
    find_json: function() { return RSVP.reject({error: 'persistence not ready'}); },
    find_url: function() { return RSVP.reject({error: 'persistence not ready'}); },
    find_urls: function() { return RSVP.resolve([]); },
    store: function() { return RSVP.reject({error: 'persistence not ready'}); },
    store_json: function() { return RSVP.reject({error: 'persistence not ready'}); },
    store_url: function() { return RSVP.reject({error: 'persistence not ready'}); },
    remove: function() { return RSVP.resolve(); },
    remember_access: function() {},
    offline_reject: function() { return RSVP.reject({offline: true, error: 'not online'}); },
    ajax: function() {
      // Perform actual jQuery ajax call - this is critical for early requests like login
      var ajax_args = arguments;
      return new RSVP.Promise(function(resolve, reject) {
        $.ajax.apply(null, ajax_args).then(function(data) {
          resolve(data);
        }, function(xhr) {
          reject(xhr);
        });
      });
    },
    sync: function() { return RSVP.reject({error: 'persistence not ready'}); },
    check_for_updates: function() { return RSVP.resolve(); },
    get_important_ids: function() { return RSVP.resolve([]); },
    url_cache: {},
    known_missing: {},
    log: []
  };
}

// Safe getter helpers - use these instead of direct safeGet(getPersistence(), ) or safeGet(getStashes(), )
// These handle the case where the service isn't initialized yet
var getPersistence = function() {
  // Prefer window.persistence (service instance) over module-level persistence (class)
  if(window.persistence && typeof window.persistence.get === 'function') {
    if(window.persistence.isDestroyed || window.persistence.isDestroying) {
      return null;
    }
    return window.persistence;
  }
  return null;
};

function activePersistenceRoot() {
  var inst = getPersistence();
  if (inst && typeof inst.store === 'function') {
    return inst;
  }
  return persistence;
}

// Every object that may be carrying a known_missing negative-lookup cache.
// find() reads known_missing from activePersistenceRoot(), which is not always
// the same object store() ran its write against, so a clear that only touches
// one of them can leave a stale miss behind.
function persistenceRoots() {
  var roots = [];
  var add = function(root) {
    if(root && roots.indexOf(root) == -1) {
      roots.push(root);
    }
  };
  add(activePersistenceRoot());
  add(persistence);
  if(window.persistence && typeof window.persistence.get === 'function' && !window.persistence.isDestroyed && !window.persistence.isDestroying) {
    add(window.persistence);
  }
  return roots;
}

function clear_known_missing(store_name) {
  persistenceRoots().forEach(function(root) {
    root.known_missing = root.known_missing || {};
    root.known_missing[store_name] = {};
  });
}

function extrasIsReady() {
  var e = window.lingoLinqExtras;
  if (!e) { return false; }
  if (typeof e.get === 'function') {
    return !!e.get('ready');
  }
  return !!e.ready;
}

var getStashes = function() {
  // Prefer window.stashes (service instance) over module-level stashes
  if(window.stashes && typeof window.stashes.get === 'function') {
    return window.stashes;
  }
  if(stashes && typeof stashes.get === 'function') {
    return stashes;
  }
  return null;
};

// Safe property access - returns default value if persistence/stashes not available
var safeGet = function(instance, key, defaultValue) {
  if(instance && typeof instance.get === 'function') {
    try {
      return instance.get(key);
    } catch(e) {
      return defaultValue !== undefined ? defaultValue : null;
    }
  }
  return defaultValue !== undefined ? defaultValue : null;
};

// Safe property setter - does nothing if instance not available
var safeSet = function(instance, key, value) {
  if(instance && typeof instance.set === 'function' && !instance.isDestroyed && !instance.isDestroying) {
    try {
      return instance.set(key, value);
    } catch(e) {
      console.warn('[PERSISTENCE] safeSet failed for', key, e);
    }
  }
};

function time_promise(inputPromise, msg, ms) {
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
    setTimeout(function() {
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

var persistence = EmberObject.extend({
  setup: function(application) {
    if (!application || typeof application.register !== 'function') {
      return;
    }
    application.register('lingolinq:persistence', persistence, { instantiate: false, singleton: true });
    $.each(['model', 'controller', 'view', 'route'], function(i, component) {
      application.inject(component, 'persistence', 'lingolinq:persistence');
    });
    // Use window.persistence (new service) if available, otherwise use old persistence class
    // Note: The old persistence is a class, not an instance, so we need to use window.persistence
    var persistenceInstance = window.persistence;
    if (!persistenceInstance || typeof persistenceInstance.find !== 'function') {
      persistenceInstance = null;
    }
    if (persistenceInstance && typeof persistenceInstance.find === 'function') {
      persistenceInstance.find('settings', 'lastSync').then(function(res) {
        if (persistenceInstance && typeof persistenceInstance.set === 'function') {
          persistenceInstance.set('last_sync_at', res.last_sync);
          persistenceInstance.set('sync_stamps', res.stamps);
        }
      }, function() { });
    }
    try {
      if (lingoLinqExtras && typeof lingoLinqExtras.addObserver === 'function') {
        lingoLinqExtras.addObserver('ready', function() {
          var inst = window.persistence || persistenceInstance;
          if (!inst || typeof inst.find !== 'function' || typeof inst.set !== 'function') {
            return;
          }
          inst.find('settings', 'lastSync').then(function(res) {
            inst.set('last_sync_at', res.last_sync);
            inst.set('sync_stamps', res.stamps);
          }, function() {
            inst.set('last_sync_at', 1);
          });
        });
      }
    } catch (e) {
      console.warn('Error registering lingoLinqExtras observer:', e);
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
                persistence.validate_board(existing, item.data.raw);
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
              var root = activePersistenceRoot();
              root.known_missing = root.known_missing || {};
              root.known_missing[store] = root.known_missing[store] || {};
              root.known_missing[store][idx] = true;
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
    var root = activePersistenceRoot();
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
    if(!extrasIsReady()) {
      if(already_waited) {
        return RSVP.reject({error: "extras not ready"});
      } else {
        return new RSVP.Promise(function(resolve, reject) {
          if(lingoLinqExtras && lingoLinqExtras.advance && typeof lingoLinqExtras.advance.watch === 'function') {
            lingoLinqExtras.advance.watch('all', function() {
              // Use window.persistence (new service) if available, otherwise use old persistence class
              var persistenceInstance = window.persistence || persistence;
              if(persistenceInstance && typeof persistenceInstance.find === 'function') {
                resolve(persistenceInstance.find(store, key, wrapped, true));
              } else {
                reject({error: 'persistence instance not available'});
              }
            });
          } else {
            reject({error: 'lingoLinqExtras.advance.watch not available'});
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
        var root = activePersistenceRoot();
        if(root.known_missing && root.known_missing[store] && root.known_missing[store][key]) {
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
            return persistence.get_important_ids().then(function(ids) {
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
            var missRoot = activePersistenceRoot();
            missRoot.known_missing = missRoot.known_missing || {};
            missRoot.known_missing[store] = missRoot.known_missing[store] || {};
            missRoot.known_missing[store][key] = true;
            reject({error: "record not found: " + store + ' ' + key});
          }
        }, function(err) {
          var missRoot = activePersistenceRoot();
          missRoot.known_missing = missRoot.known_missing || {};
          missRoot.known_missing[store] = missRoot.known_missing[store] || {};
          missRoot.known_missing[store][key] = true;
          reject(err);
        });
      }, 0);
    });
    return res;
  },
  remember_access: function(lookup, store, id) {
    try {
      if(lookup == 'find' && store == 'board') {
        var recent_boards = safeGet(getStashes(), 'recent_boards') || [];
        recent_boards.unshift({id: id});
        var old_list = Utils.uniq(recent_boards.slice(0, 100), function(b) { return !b.id.toString().match(/^tmp_/) ? b.id : null; });
        var key = {};
        var list = [];
        old_list.forEach(function(b) {
          if(!key[b.id]) {
            list.push(b);
          }
        });
        stashes.persist('recent_boards', list);
      }
    } catch(e) { }
  },
  find_recent: function(store) {
    return new RSVP.Promise(function(resolve, reject) {
      if(store == 'board') {
        var promises = [];
        var board_ids = [];
        safeGet(getStashes(), 'recent_boards').forEach(function(board) {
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
                persistence.validate_board(existing, item.data.raw);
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
          var eventuals = persistence.eventual_store || [];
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
          promises.push(persistence.find('board', id).then(function(res) {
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
    if (typeof LingoLinq !== 'undefined' && LingoLinq.sync_testing) {
      return persistence.store(store, obj, key);
    }
    persistence.eventual_store = persistence.eventual_store || [];
    queue_eventual_store(persistence.eventual_store, store, obj, key); // one waiting save per record
    if(!persistence.eventual_store_timer) {
      persistence.eventual_store_timer = runLater(persistence, persistence.next_eventual_store, sync_test_delay(100));
    }
    return RSVP.resolve(obj);
  },
  refresh_after_eventual_stores: function() {
    if(persistence.eventual_store && persistence.eventual_store.length > 0) {
      persistence.refresh_after_eventual_stores.waiting = true;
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
    if(persistence.eventual_store_timer) {
      runCancel(persistence.eventual_store_timer);
      persistence.eventual_store_timer = null;
    }
    var keepGoing = false;
    try {
      var args = (persistence.eventual_store || []).shift();
      if(args) {
        track_eventual_write(persistence, persistence.store.apply(persistence, args)); // in flight until it settles: a sync's result waits for it (utils/sync_write_drain.js)
        keepGoing = persistence.eventual_store && persistence.eventual_store.length > 0;
      } else if(persistence.refresh_after_eventual_stores.waiting) {
        persistence.refresh_after_eventual_stores.waiting = false;
        if(LingoLinq.Board) {
          LingoLinq.Board.refresh_data_urls();
        }
      }
    } catch(e) { }
    if(LingoLinq.sync_testing) {
      if(keepGoing) {
        persistence.eventual_store_timer = runLater(persistence, persistence.next_eventual_store, 0);
      }
    } else {
      persistence.eventual_store_timer = runLater(persistence, persistence.next_eventual_store, 200);
    }
  },
  store: function(store, obj, key, eventually) {
    // TODO: more nuanced wipe of known_missing would be more efficient
    var root = activePersistenceRoot();
    clear_known_missing(store);

    var _this = this;

    return new RSVP.Promise(function(resolve, reject) {
      if(extrasIsReady()) {
        root.stores = root.stores || [];
        var promises = [];
        var store_method = eventually ? persistence.store_eventually : persistence.store;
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
          clear_known_missing(store);
          root.stores.push({object: obj});
          root.log = root.log || [];
          root.log.push({message: "Successfully stored object", object: obj, store: store, key: key});
          // Only report the save as complete once the local write has actually
          // landed; resolving earlier lets a find() issued by the caller race
          // the write, miss, and poison known_missing for that record.
          resolve(obj); try { note_board_written(root, store, obj); } catch(e) { } // a written board counts as saved at a stop (utils/sync_rollup.js); never blocks the write's promise
        }, function(error) {
          root.errors = root.errors || [];
          root.errors.push({error: error, message: "Failed to store object", object: obj, store: store, key: key}); note_failed_write(root, error); // a sync counts it, as the service copy does (utils/storage_failures.js; the adapter's queued writes land here, #1341)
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
  // - access_token: stored in stashes.get_object('auth_settings', true).access_token
  // - capabilities.access_token: synced from auth_settings (used in request headers)
  // - browserToken: stored in safeGet(getPersistence(), 'browserToken') and stashes
  // ============================================================================
  
  /**
   * Get browserToken with fallback chain for backwards compatibility
   * Checks multiple sources in order:
   * 1. safeGet(getPersistence(), 'browserToken') - primary storage
   * 2. safeGet(getStashes(), 'browserToken') - fallback storage
   * 3. null if not found
   * 
   * @returns {string|null} The browserToken or null if not found
   */
  getBrowserToken: function() {
    var token = null;
    
    // Guard: Check if persistence is an instance (has get method) or use window.persistence (new service)
    var persistenceInstance = null;
    if(persistence && typeof persistence.get === 'function') {
      // persistence is an instance
      persistenceInstance = persistence;
    } else if(window.persistence && typeof window.persistence.get === 'function') {
      // Use new service instance from window
      persistenceInstance = window.persistence;
    } else if(persistence && typeof persistence.create === 'function') {
      // persistence is a class, try to get instance from application
      // This is a fallback - ideally we should use window.persistence
      console.warn('[OLD PERSISTENCE] getBrowserToken: persistence is a class, not an instance. Using window.persistence fallback.');
      persistenceInstance = window.persistence;
    }
    
    // Primary source: persistence property
    if(persistenceInstance && typeof persistenceInstance.get === 'function') {
      token = persistenceInstance.get('browserToken');
      if(token && token !== 'none' && token !== '') {
        return token;
      }
    }
    
    // Fallback: stashes
    if(stashes && stashes.get) {
      token = safeGet(getStashes(), 'browserToken');
      if(token && token !== 'none' && token !== '') {
        // Sync back to persistence for consistency (if we have an instance)
        if(persistenceInstance && typeof persistenceInstance.set === 'function') {
          persistenceInstance.set('browserToken', token);
        }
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
      console.warn('[persistence.setBrowserToken] Attempted to set invalid browserToken', token);
      return;
    }
    
    // Guard: Check if persistence is an instance (has get method) or use window.persistence (new service)
    var persistenceInstance = null;
    if(persistence && typeof persistence.get === 'function') {
      // persistence is an instance
      persistenceInstance = persistence;
    } else if(window.persistence && typeof window.persistence.get === 'function') {
      // Use new service instance from window
      persistenceInstance = window.persistence;
    } else if(persistence && typeof persistence.create === 'function') {
      // persistence is a class, try to get instance from application
      console.warn('[OLD PERSISTENCE] setBrowserToken: persistence is a class, not an instance. Using window.persistence fallback.');
      persistenceInstance = window.persistence;
    }
    
    if(!persistenceInstance || typeof persistenceInstance.get !== 'function') {
      console.warn('[OLD PERSISTENCE] setBrowserToken: No valid persistence instance available');
      // Still try to store in stashes as fallback
      if(stashes && stashes.persist) {
        stashes.persist('browserToken', token);
      }
      return;
    }
    
    var old_token = persistenceInstance.get('browserToken');
    if(old_token !== token) {
      console.log('[persistence.setBrowserToken] Updating browserToken', {
        old_token_preview: old_token ? old_token.substring(0, 20) + '...' : 'none',
        new_token_preview: token.substring(0, 20) + '...'
      });
      
      // Store in persistence (primary)
      if(typeof persistenceInstance.set === 'function') {
        persistenceInstance.set('browserToken', token);
      }
      
      // Also store in stashes for persistence across sessions
      if(stashes && stashes.persist) {
        stashes.persist('browserToken', token);
      }
    }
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
    var validation = persistence.validateTokenFormat(token);
    
    if(!validation.valid) {
      console.warn('[persistence.migrateTokenIfNeeded] Cannot migrate invalid token', validation);
      return token;
    }
    
    if(validation.needsMigration && validation.format === 'old') {
      // For now, old format tokens are still accepted by the backend
      // This function can be extended in the future if migration is needed
      console.log('[persistence.migrateTokenIfNeeded] Token in old format, but still valid - no migration needed', {
        token_preview: token.substring(0, 20) + '...'
      });
      return token;
    }
    
    return token;
  },
  decrypt_json: function(str, encryption_settings) {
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
            return persistence.bg_parse_json(str);
          } catch(e) {
            return RSVP.reject({error: 'JSON parse failed on decrypted content', err: e});
          }
        });
      });
    } else {
      try {
        return persistence.bg_parse_json(str);
      } catch(e) {
        return RSVP.reject({error: 'JSON parse failed', err: e});
      }
    }
  },
  remote_json: function(url, encryption_settings) {
    var _this = this;
    return _this.find_json(url).then(null, function() {
      return persistence.ajax(url, {type: 'GET', dataType: 'text'}).then(function(data) {
        return persistence.decrypt_json(data.text, encryption_settings);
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
      // Fallback in case worker crashes or hangs for a very long time
      var fallbackTimeout = setTimeout(function() {
        if(persistence.bg_parser.callbacks[message_id]) {
          console.warn("Worker JSON parse timed out, falling back to sync parse.");
          delete persistence.bg_parser.callbacks[message_id];
          try {
            var json = JSON.parse(str);
            defer.resolve(json);
          } catch(e) {
            defer.reject({error: "exception parsing JSON on async timeout fallback", details: e});
          }
        }
      }, 15000); // 15 seconds

      var originalResolve = defer.resolve;
      var originalReject = defer.reject;
      defer.resolve = function(res) {
        clearTimeout(fallbackTimeout);
        delete persistence.bg_parser.callbacks[message_id];
        originalResolve.call(defer, res);
      };
      defer.reject = function(err) {
        clearTimeout(fallbackTimeout);
        delete persistence.bg_parser.callbacks[message_id];
        originalReject.call(defer, err);
      };

      try {
        persistence.bg_parser.worker.postMessage({id: message_id, str: str});
      } catch(e) {
        clearTimeout(fallbackTimeout);
        delete persistence.bg_parser.callbacks[message_id];
        try { defer.resolve(JSON.parse(str)); } catch(ee) { defer.reject(ee); }
      }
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
            persistence.bg_parse_json(decode_data_uri(uri)).then(function(json) {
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
              persistence.bg_parse_json(decode_data_uri(data_uri)).then(function(result) {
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
            persistence.bg_parse_json(res.text).then(function(json) { 
              resolve(json);
            }, function(err) {
              reject(err);
            });
          }, function(err) {
            if(err && err.message == 'error' && err.fakeXHR && err.fakeXHR.status == 0) {
              persistence.remove('dataCache', url);
              persistence.url_cache[url] = null;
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
          return persistence.bg_parse_json(decoded).then(function(result) {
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
          return persistence.ajax(capabilities.storage.fix_url(storage.local_url), {type: 'GET', dataType: 'text'}).then(function(res) {
            return persistence.bg_parse_json(res.text);
          }, function(err) {
            if(err && err.message == 'error' && err.fakeXHR && err.fakeXHR.status == 0) {
              persistence.remove('dataCache', storage.local_url);
              persistence.url_cache[storage.local_url] = null;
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
    } else if(this.url_uncache && this.url_uncache[url]) {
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
    if(_this.get('local_system.available') && _this.get('local_system.allowed') && safeGet(getStashes(), 'auth_settings')) {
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
  has_local_copy: function(url) { url = this.normalize_url(url); return !!(this.url_cache && this.url_cache[url] && (!this.url_uncache || !this.url_uncache[url])); }, // looked up under the key store_url_now saves under (normalize_url): a removed symbol under its live address, a protected picture without its user_token, which changes on every user load
  store_url_quick_check: function(url, type) {
    if(type == 'image' || type == 'sound') {
      return this.has_local_copy(url);
    }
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
      persistence.storing_urls = function() {
        if(drop_stale_head(persistence.urls_to_store, safeGet(getPersistence(), 'sync_progress')) > 0) { // items of a sync that is no longer running are resolved first, in a loop (utils/url_store_queue.js)
          var opts = persistence.urls_to_store.shift();
          var part_of_canceled = is_stale_item(opts, safeGet(getPersistence(), 'sync_progress'));
          if(!part_of_canceled) {
            persistence.store_url_now(opts.url, opts.type, opts.keep_big, opts.force_reload).then(function(res) {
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
    var max_watchers = 3;
    if(capabilities.mobile) {
      max_watchers = 2;
      if(capabilities.system == 'Android') {
        max_watchers = 1;
      }
    }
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

    url = rewriteBrokenSymbolUrl(url); var url_id = persistence.normalize_url(url); // a removed symbol is fetched from its live address (utils/symbol-url.js); only that rewrite, since the fetch needs any user_token that normalize_url strips
    var _this = persistence;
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

      if(capabilities.installed_app) { check_for_local = true; }
      if(check_for_local) {
        // skip the remote request if it's stored locally from a location we
        // know won't ever modify static assets
        lookup = lookup.then(null, function() {
          return persistence.find('dataCache', url_id).then(function(data) {
            // if it's a manual sync, always re-download untrusted resources
            if(force_reload && !trusted_not_to_change) {
              return RSVP.reject();
            // if we think it's stored locally but it's not in the cache, it needs to be repaired
            } else if(_this.has_local_copy(url)) {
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
          return new RSVP.Promise(function(xhr_resolve, xhr_reject) {
            var xhr = new XMLHttpRequest();
            xhr.addEventListener('load', function(r) {
              if(xhr.status == 200 && !is_web_page(xhr.getResponseHeader('Content-Type'))) {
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
            xhr.addEventListener('error', function(e) {
              xhr_reject({e:e, cors: true, error: 'URL lookup error'});
            });
            xhr.addEventListener('abort', function() { xhr_reject({cors: true, error: 'URL lookup aborted'}); });
            xhr.addEventListener('timeout', function() { xhr_reject({cors: true, error: 'URL lookup timeout'}); });
//            console.log("trying CORS request for " + url);
            // Adding the query parameter because I suspect that if a URL has already
            // been retrieved by the browser, it's not sending CORS headers on the
            // follow-up request, maybe?
            xhr.url = url;
            // TODO: xhr.open('GET', encodeURI(url) + (url.match(/\?/) ? '&' : '?') + "cr=1");
            xhr.open('GET', url + (url.match(/\?/) ? '&' : '?') + "cr=1");
            xhr.responseType = 'blob';
            xhr.timeout = 45000;
            xhr.send(null);
          });
        });
      }

      var fallback = lookup.then(null, function(res) {
        if(res && res.error && res.cors) {
          console.error("CORS request error: " + res.error);
        }
        var external_proxy = RSVP.reject();
        if(window.symbol_proxy_key) {
          external_proxy = persistence.ajax('https://www.opensymbols.org/api/v1/symbols/proxy?url=' + encodeURIComponent(url) + '&access_token=' + window.symbol_proxy_key, {type: 'GET'}).then(function(data) {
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
          return persistence.ajax('/api/v1/search/proxy?url=' + encodeURIComponent(url), {type: 'GET'}).then(function(data) {
            var object = {
              url: url,
              type: type,
              content_type: data.content_type,
              data_uri: data.data
            };
            return RSVP.resolve(object);
          }, function(xhr) {
            reject({error: "URL lookup failed during proxy for " + url});
          });
        });
      });

      var decrypt = fallback.then(function(object) {
        if(encryption_settings && (object.content_type || '').match(/json/)) {
          var str = object.data_uri && object.data_uri.match(/,/) && atob(object.data_uri.split(/,/)[1]);
          if(str && str.match(/^aes256-/)) {
            // if it's encrypted, decrypt it and keep only the parsed list
            // before continuing
            return persistence.decrypt_json(str, encryption_settings).then(function(res) {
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
        if(safeGet(getPersistence(), 'local_system.available') && safeGet(getPersistence(), 'local_system.allowed') && safeGet(getStashes(), 'auth_settings')) {
          // Encrypted extra_data JSON (button sets, etc.): IndexedDB dataCache
          // is sufficient. FileSystem writes for large JSON blobs often fail
          // (quota / Chrome PERSISTENT FS limits); readers take json_payload, else data_uri.
          if(type == 'json' && (object.data_uri || object.json_payload)) {
            if(!object.persisted) {
              object.persisted = true;
              object.url = url_id;
            }
            return activePersistenceRoot().store('dataCache', object, object.url).then(function() {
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
              local_system_filename = (file_code % 10000).toString() + "0000." + url_piece + "." + file_code.toString() + extension;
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
                  write_resolve(activePersistenceRoot().store('dataCache', object, object.url));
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
            return activePersistenceRoot().store('dataCache', object, object.url);
          } else {
            return object;
          }
        }
      }).then(function(object) {
        persistence.url_cache = persistence.url_cache || {};
        persistence.url_uncache = persistence.url_uncache || {};
        if(object.local_url) {
          var local_url = capabilities.storage.fix_url(object.local_url, type == 'image');
          persistence.url_cache[url_id] = local_url;
          persistence.url_uncache[url_id] = false;
          resolve(object);
        } else {
          persistence.url_uncache[url_id] = true;
          resolve(object);
        }
      }, function(err) {
        persistence.url_uncache = persistence.url_uncache || {};
        persistence.url_uncache[url_id] = true;
        if(type == 'json' && parsed_json_payload) {
          persistence.url_cache = persistence.url_cache || {};
          persistence.url_cache[url_id] = null;
          resolve({url: url_id, type: 'json', json_payload: parsed_json_payload});
          return;
        }
        var error = {error: "saving to data cache failed for " + url_id};
        if(err && err.name == "QuotaExceededError") {
          capabilities.storage.already_limited_size = true;
          stashes.persist('allow_local_filesystem_request', false);
          persistence.url_cache = persistence.url_cache || {};
          persistence.url_cache[url_id] = null;
          error.quota_maxed = true;
          safeSet(getPersistence(), 'local_system.allowed', false);
        } else if(err && (err.error == 'rejected' || err.error == 'already_rejected')) {
          // UI feedback sounds (beep, click, etc.) are optional; don't disable the
          // whole local cache path when filesystem quota is denied on a small mp3.
          if(type != 'sound') {
            capabilities.storage.already_limited_size = true;
            stashes.persist('allow_local_filesystem_request', false);
            persistence.url_cache = persistence.url_cache || {};
            persistence.url_cache[url_id] = null;
            error.quota_maxed = true;
            safeSet(getPersistence(), 'local_system.allowed', false);
          }
        }
        reject(error);
      });
    });
  },
  // TEMPORARILY DISABLED: Old persistence observers disabled during migration to new service
  /*
  enable_wakelock: observer('syncing', function() {
    // Guard: ensure this is valid before accessing it
    if(!this || typeof this.get !== 'function') {
      return;
    }
    try {
      if(this.get('syncing')) {
        capabilities.wakelock('sync', true);
      } else {
        capabilities.wakelock('sync', false);
      }
    } catch(e) {
      console.warn('Error in enable_wakelock observer:', e);
    }
  }),
  */
  syncing: computed('sync_status', function() {
    console.log('[OLD PERSISTENCE COMPUTED] syncing() called', {
      this: this,
      thisType: typeof this,
      hasGet: typeof (this && this.get),
      stack: new Error().stack.split('\n').slice(0, 10).join('\n')
    });
    // Guard: ensure this is valid before accessing it
    if(!this || typeof this.get !== 'function') {
      console.warn('[OLD PERSISTENCE COMPUTED] syncing: this is invalid', this);
      return false;
    }
    try {
      return this.get('sync_status') == 'syncing';
    } catch(e) {
      return false;
    }
  }),
  sync_failed: computed('sync_status', function() {
    // Guard: ensure this is valid before accessing it
    if(!this || typeof this.get !== 'function') {
      return false;
    }
    try {
      return this.get('sync_status') == 'failed';
    } catch(e) {
      return false;
    }
  }),
  sync_succeeded: computed('sync_status', function() {
    // Guard: ensure this is valid before accessing it
    if(!this || typeof this.get !== 'function') {
      return false;
    }
    try {
      return this.get('sync_status') == 'succeeded';
    } catch(e) {
      return false;
    }
  }),
  sync_finished: computed('sync_status', function() {
    // Guard: ensure this is valid before accessing it
    if(!this || typeof this.get !== 'function') {
      return false;
    }
    try {
      return this.get('sync_status') == 'finished';
    } catch(e) {
      return false;
    }
  }),
  update_sync_progress: function() {
    var progresses = (safeGet(getPersistence(), 'sync_progress') || {}).progress_for || {};
    var visited = 0;
    var to_visit = 0;
    var errors = [];
    for(var idx in progresses) {
      visited = visited + progresses[idx].visited;
      to_visit = to_visit + progresses[idx].to_visit;
      errors = errors.concat(progresses[idx].board_errors || []);
    }
    if(safeGet(getPersistence(), 'sync_progress')) {
      safeSet(getPersistence(), 'sync_progress.visited', visited);
      safeSet(getPersistence(), 'sync_progress.to_visit', to_visit);
      safeSet(getPersistence(), 'sync_progress.total', to_visit + visited);
      safeSet(getPersistence(), 'sync_progress.errored', errors.length);
      safeSet(getPersistence(), 'sync_progress.errors', errors);
    }
  },
  cancel_sync: function() {
    if(safeGet(getPersistence(), 'sync_progress')) {
      safeSet(getPersistence(), 'sync_progress.canceled', true);
    }
  },
  // SPEC R5 / plan 03 audit (2026-04-25): clears in-memory user-scoped caches on
  // sign-out. Called from services/session.js#invalidate when the
  // auth_spa_transition feature flag is enabled (plan 05 wires the call). SAFE
  // to call with no logged-in user. In-memory only — does NOT wipe IndexedDB /
  // SQLite (persistent offline cache survives sign-out by design, matching the
  // pre-SPA reload behavior).
  //
  // What is cleared:
  //   - sync_progress (root_user-keyed in-flight sync state)
  //   - last_sync_at, last_sync_stamp, last_sync_event_at, sync_stamps,
  //     sync_status (per-user sync metadata)
  //   - sync_actions queue + syncing_action_watchers counter
  //   - known_missing (per-user 404 cache; user B may see records user A could not)
  //   - urls_to_store queue + storing_url_watchers counter
  //   - eventual_store queue + its runLater timer
  //   - removals, stores, log, errors operation logs
  //
  // What is intentionally NOT cleared:
  //   - online, auto_sync, local_system, app_needs_update, primed (app/device-scoped)
  //   - url_cache / url_uncache (content-addressed; same URL = same local file
  //     regardless of user)
  //   - db_name and any IndexedDB / SQLite content (persistent — out of scope)
  //   - storing_urls function reference (it's logic, not state)
  clear_user_state: function() {
    var inst = getPersistence();
    // First cancel any in-flight sync so workers see canceled and exit cleanly.
    if(safeGet(inst, 'sync_progress')) {
      safeSet(inst, 'sync_progress.canceled', true);
    }
    // Per-user sync state.
    safeSet(inst, 'sync_progress', null);
    safeSet(inst, 'sync_status', null);
    safeSet(inst, 'last_sync_at', null);
    safeSet(inst, 'last_sync_stamp', null);
    safeSet(inst, 'last_sync_event_at', null);
    safeSet(inst, 'sync_stamps', {});

    // Per-user queues + paired worker counters. These are direct properties
    // on the persistence module object (not Ember-observed fields).
    persistence.sync_actions = [];
    persistence.syncing_action_watchers = 0;
    persistence.urls_to_store = [];
    persistence.storing_url_watchers = 0;
    persistence.eventual_store = [];
    if(persistence.eventual_store_timer) {
      try { runCancel(persistence.eventual_store_timer); } catch(e) { }
      persistence.eventual_store_timer = null;
    }
    if(persistence.refresh_after_eventual_stores) {
      persistence.refresh_after_eventual_stores.waiting = false;
    }

    // Per-user permission/visibility cache — must clear because user B may have
    // access to records that returned 404 for user A.
    persistence.known_missing = {};

    // Per-user operation logs. These are diagnostic and should not leak across
    // sessions.
    persistence.removals = [];
    persistence.stores = [];
    persistence.log = [];
    persistence.errors = [];
  },
  time_promise: time_promise,
  sync: function(user_id, force, ignore_supervisees, sync_reason) {
    if(!window.lingoLinqExtras || !window.lingoLinqExtras.ready) {
      return new RSVP.Promise(function(wait_resolve, wait_reject) {
        if(lingoLinqExtras && lingoLinqExtras.advance && typeof lingoLinqExtras.advance.watch === 'function') {
          lingoLinqExtras.advance.watch('all', function() {
            // Use window.persistence (new service) if available, otherwise use old persistence class
            var persistenceInstance = window.persistence || persistence;
            if(persistenceInstance && typeof persistenceInstance.sync === 'function') {
              wait_resolve(persistenceInstance.sync(user_id, force, ignore_supervisees, sync_reason));
            } else {
              wait_reject({error: 'persistence instance not available'});
            }
          });
        } else {
          wait_reject({error: 'lingoLinqExtras.advance.watch not available'});
        }
      });
    }

    sync_reason = sync_reason || 'manual_sync';
    if(sync_reason == 'manual_sync') {
      // When manual sync is triggered, assume a file storage
      // permission check is allowed
      capabilities.storage.already_limited_size = false;
      stashes.persist('allow_local_filesystem_request', true);
    }

    console.log('syncing for ' + user_id);
    var user_name = user_id;
    var eventuallies = [];
    if(this.get('online') && !ignore_supervisees && !sync_reason.match(/supervisee/) && !LingoLinq.sync_testing) {
      eventuallies.push(function() {
        stashes.push_log();
      });
      eventuallies.push(function() {
        stashes.track_daily_use();
      });
    }
    var sync_id = safeGet(getPersistence(), 'sync_progress.sync_id');
    if(!ignore_supervisees || !sync_id || safeGet(getPersistence(), 'sync_status.canceled')) {
      sync_id = "sync_for::" + user_name + "::" + (new Date()).getTime() + "::" + Math.random();
    }
    safeSet(getPersistence(), 'last_sync_event_at', (new Date()).getTime());

    this.set('sync_status', 'syncing');
    var synced_boards = [];
    // TODO: this could move to bg.js, that way it can run in the background
    // even if the app itself isn't running. whaaaat?! yeah.

    var sync_promise = new RSVP.Promise(function(sync_resolve, sync_reject) {
      if(!safeGet(getPersistence(), 'sync_progress.root_user')) {
        safeSet(getPersistence(), 'sync_progress', {
          root_user: user_id,
          sync_id: sync_id,
          progress_for: {
          }
        });
      }

      if(!user_id) {
        sync_reject({error: "failed to retrieve user, missing id"});
      }


      var check_first = function(callback) {
        if(!safeGet(getPersistence(), 'sync_progress') || safeGet(getPersistence(), 'sync_progress.canceled') || safeGet(getPersistence(), 'sync_progress.sync_id') != sync_id) {
          return function() {
            return RSVP.reject({error: 'canceled'});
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
          capabilities.dbman.db.executeSql("SELECT * FROM board LIMIT 1", function(r) { 
            res();
            sql_caught_up = true;
          }, function(e) { 
            res();
            sql_caught_up = true;
          });
          setTimeout(function() {
            if(!sql_caught_up) {
              console.log("Local DB Transactions Flushed");
              capabilities.dbman.db.abortAllPendingTransactions()
            }
            res();
          }, 1000);  
        });
      }

      // Prime the caches again, only do a hard prime if manually-triggered
      var prime_caches = check_db;
      if(!ignore_supervisees && !sync_reason.match(/supervisee/)) {
        prime_caches = check_db.then(check_first(function() {
          return time_promise(persistence.prime_caches(sync_reason == 'manual_sync').then(null, function() { return RSVP.resolve(); }), "priming caches");
        }));
      }


      var find_user = prime_caches.then(check_first(function() {
        return LingoLinq.store.findRecord('user', user_id).then(function(user) {
          if(sync_reason.match(/supervisee/)) {
            // already reloaded in sync_supervisees
            return user;
          } else {
            return time_promise(user.reload(), 'reloading root user', 5000).then(null, function() {
              sync_reject({error: "failed to retrieve user details"});
            });
          }
        }, function() {
          sync_reject({error: "failed to retrieve user details"});
        });
      }));

      // cache images used for keyboard spelling to work offline
      if(!ignore_supervisees && !LingoLinq.sync_testing) {
        eventuallies.push(function() {
          persistence.store_url('https://opensymbols.s3.amazonaws.com/libraries/mulberry/pencil%20and%20paper%202.svg', 'image', false, false).then(null, function() { });
          persistence.store_url('https://opensymbols.s3.amazonaws.com/libraries/mulberry/paper.svg', 'image', false, false).then(null, function() { });
          persistence.store_url('/images/lingolinq-board-icon.png', 'image', false, false).then(null, function() { });
          persistence.store_url('https://d18vdu4p71yql0.cloudfront.net/libraries/twemoji/274c.svg', 'image', false, false).then(null, function() { });
          persistence.store_url('https://opensymbols.s3.amazonaws.com/libraries/noun-project/Home-c167425c69.svg', 'image', false, false).then(null, function() { });
        });
      }

      if(window.appState && !ignore_supervisees && !LingoLinq.sync_testing) {
        // We only really care about checking free space if we're dealing with
        // a user who has supervisees, because we might need to purge old ones.
        // It's expensive to run so we just skip it for normal users.
        setTimeout(function() {
          window.appState.check_free_space().then(function(res) {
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

      var confirm_quota_for_user = time_promise(find_user.then(check_first(function(user) {
        if(user && !ignore_supervisees) {
          safeSet(getPersistence(), 'online', true);
          if(user.get('preferences.skip_supervisee_sync')) {
            ignore_supervisees = true;
          }
          user_name = user.get('user_name') || user_id;
          if(safeGet(getPersistence(), 'local_system.available') && user.get('preferences.home_board') &&
                    !safeGet(getPersistence(), 'local_system.allowed') && safeGet(getPersistence(), 'local_system.requires_confirmation') &&
                    safeGet(getStashes(), 'allow_local_filesystem_request')) {
            return new RSVP.Promise(function(check_resolve, check_reject) {
              capabilities.storage.root_entry().then(function() {
                safeSet(getPersistence(), 'local_system.allowed', true);
                check_resolve(user);
              }, function() {
                safeSet(getPersistence(), 'local_system.available', false);
                safeSet(getPersistence(), 'local_system.allowed', false);
                check_resolve(user);
              });
            });
          }
        }
        return user;
      })), "confirming quota");

      // Ensure the image filename cache is up-to-date
      var prime_image_cache = time_promise(confirm_quota_for_user.then(check_first(function(user) {
        if(!ignore_supervisees) {
          return capabilities.storage.list_files('image').then(function(images) {
            persistence.image_filename_cache = {};
            images.forEach(function(image) {
              persistence.image_filename_cache[image] = true;
            });
            return user;
          });
        } else {
          return user;
        }
      })), "re-priming image cache");

      prime_image_cache.then(check_first(function(user) {
        if(user) {
          var old_user_id = user_id;
          user_id = user.get('id');
          if(!safeGet(getPersistence(), 'sync_progress.root_user') || safeGet(getPersistence(), 'sync_progress.root_user') == old_user_id) {
            safeSet(getPersistence(), 'sync_progress', {
              root_user: user.get('id'),
              sync_id: safeGet(getPersistence(), 'sync_progress.sync_id'),
              progress_for: {
              }
            });
          }
        }
        // Phased board sync (owned + public roots) handled in sync_boards
        // when background_board_prefetch is enabled.

        var sync_log = [];

        var sync_promises = [];

        // Step 0: If extras isn't ready then there's nothing else to do
        if(!window.lingoLinqExtras || !window.lingoLinqExtras.ready) {
          sync_promises.push(RSVP.reject({error: "extras not ready"}));
        }
        if(!capabilities.db) {
          sync_promises.push(RSVP.reject({error: "db not initialized"}));
        }

        // Step 0.5: Check for an invalidated token
        if(LingoLinq.session && !LingoLinq.session.get('invalid_token')) {
          if(safeGet(getPersistence(), 'sync_progress.root_user') == user_id) {
            LingoLinq.session.check_token(false);
            if(user.get('single_org.image_url')) {
              // Store org image url for header rendering
              persistence.store_url(user.get('single_org.image_url'), 'image', false, false).then(function() {
              }, function() {
              });
            }
          }
        }

        var spread_out = function(callback, name) {
          spread_out.delay = (spread_out.delay || 0) + 1500;
          var delay = sync_test_delay(spread_out.delay);
          var userLabel = (user && user.get) ? user.get('user_name') : user_name;
          var promise = new RSVP.Promise(function(resolve, reject) {
            var runStep = function() {
              var wrapped = check_first(callback);
              var p = wrapped();
              promise.promise_name = (p.promise_name || promise.promise_name || 'unnamed') + " for " + userLabel;
              p.then(function(res) {
                resolve(res);
              }, function(err) {
                reject(err);
              });
            };
            if (delay === 0) {
              run(runStep);
            } else {
              runLater(runStep, delay);
            }
          });
          promise.promise_name = name + " for " + userLabel;
          sync_promises.push(promise);
        };

        // Step 1: If online
        // if there are any pending transactions, save them one by one
        // (needs to also support s3 uploading for locally-saved images/sounds)
        // (needs to be smart about handling conflicts)
        // http://www.cs.tufts.edu/~nr/pubs/sync.pdf
        if(safeGet(getPersistence(), 'sync_progress.root_user') == user_id) {
          spread_out(function() {
            return time_promise(persistence.sync_changed(), "syncing changed");
          }, "syncing changed");
        }

        var importantIds = [];

        // Step 2: If online
        // get the latest user profile information and settings
        spread_out(function() {
          // Timed promised cannot call store_url() which gets queued
          // so it calls store_url_now instead
          return time_promise(persistence.sync_user(user, importantIds), "sync user data");
        }, "sync user data");

        // Step 3: If online
        // check if the board set has changed at all, and if so
        // (or force == true) pull it all down locally
        // (add to settings.importantIds list)
        // (also download through proxy any image data URIs needed for board set)
        // (this takes the longest, so start it right away - no spread_out)
        var get_local_revisions = persistence.find('settings', 'synced_full_set_revisions').then(function(res) {
          if(safeGet(getPersistence(), 'sync_progress') && !safeGet(getPersistence(), 'sync_progress.full_set_revisions')) {
            safeSet(getPersistence(), 'sync_progress.full_set_revisions', res);
          }
          return check_first(function() {
            return persistence.sync_boards(user, importantIds, synced_boards, force);
          })();
        }, function() {
          return check_first(function() {
            return persistence.sync_boards(user, importantIds, synced_boards, force);
          })();
        });
        get_local_revisions.promise_name = "syncing boards for " + user.get('user_name');
        sync_promises.push(get_local_revisions);
          

        // Step 4: If user has any supervisees, sync them as well
        if(user && user.get('supervisees') && !ignore_supervisees) {
          spread_out(function() {
            var res = persistence.sync_supervisees(user, force);
            res.promise_name = "syncing supervisees";
            return res;
          }, "syncing supervisees");
        }

        // Step 5: Cache needed sound files
        if(!ignore_supervisees) {
          spread_out(function() {
            return time_promise(speecher.load_beep().then(null, function(err) {
              modal.warning(i18n.t('sound_sync_failed', "Sound effects failed to sync"));
              console.error("sound sync error", err);
              return RSVP.resolve();
            }), "syncing beep sounds");
          }, "syncing beep sounds");
        }

        // Step 6: Push stored logs
        if(!ignore_supervisees) {
          spread_out(function() {
            return time_promise(persistence.sync_logs(user), "pushing logs");
          }, "pushing logs");
        }

        // Step 7: Sync user tags
        spread_out(function() {
          return time_promise(persistence.sync_tags(user), "syncing tags");
        }, "syncing tags");

        // Step 8: Sync contacts
        spread_out(function() {
          return time_promise(persistence.sync_contacts(user), "syncing contacts", 2 * 60 * 1000);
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
          persistence.important_ids = Utils.uniq(importantIds, function(i) { return i; });
          persistence.store('settings', {ids: persistence.important_ids}, 'importantIds').then(function(r) {
            persistence.refresh_after_eventual_stores();
            sync_resolve(sync_log);
          }, function() {
            persistence.refresh_after_eventual_stores();
            sync_reject.apply(null, arguments);
          });
        }, function() {
          check_again.done = true;
          persistence.refresh_after_eventual_stores();
          sync_reject.apply(null, arguments);
        });
        if (!LingoLinq.sync_testing) {
          runLater(check_again, 5000);
        }
      })).then(null, function() {
        persistence.refresh_after_eventual_stores();
        sync_reject.apply(null, arguments);
      });

    }).then(function() {
      // make a list of all buttons in the set so we can figure out the button
      // sequence needed to get from A to B
      var track_buttons = persistence.sync_buttons(synced_boards);

      var complete_sync = track_buttons.then(function() {
        var last_sync = (new Date()).getTime() / 1000;
        if(safeGet(getPersistence(), 'sync_progress.root_user') == user_id) {
          var sync_stamps = safeGet(getPersistence(), 'sync_progress.sync_stamps');
          var statuses = safeGet(getPersistence(), 'sync_progress.board_statuses') || [];
          if(safeGet(getPersistence(), 'sync_progress.last_sync_stamp')) {
            safeSet(getPersistence(), 'last_sync_stamp', safeGet(getPersistence(), 'sync_progress.last_sync_stamp'));
          }
          var errors = safeGet(getPersistence(), 'sync_progress.errors') || []; boardRevocation.finish_sync(getPersistence(), user_id, errors);
          errors.forEach(function(error) {
            if(error.board_key || error.board_id) {
              var status = statuses.find(function(s) { return (s.key && s.key == error.board_key); });
              if(status) {
                status.error = error.error;
              } else {
                statuses.push({
                  id: error.board_id || error.board_key,
                  key: error.board_key || error.board_id,
                  error: error.error
                });
              }
            }
          });
          safeSet(getPersistence(), 'sync_progress', null);
          var sync_message = null;
          if(errors.length > 0) {
            safeSet(getPersistence(), 'sync_status', 'finished');
            stashes.persist('last_sync_status', 'finished');
            safeSet(getPersistence(), 'sync_errors', errors.length);
            sync_message = i18n.t('finished_with_errors', "Finished syncing %{user_id} with %{n} error(s)", {user_id: user_name, n: errors.length});
          } else {
            safeSet(getPersistence(), 'sync_status', 'succeeded');
            stashes.persist('last_sync_status', 'succeeded');
            sync_message = i18n.t('finised_without_errors', "Finished syncing %{user_id} without errors", {user_id: user_name});
          }
          console.log('synced!');
          persistence.store('settings', {last_sync: last_sync, stamps: sync_stamps}, 'lastSync').then(function(res) {
            safeSet(getPersistence(), 'last_sync_at', res.last_sync);
            safeSet(getPersistence(), 'sync_stamps', res.stamps);
            safeSet(getPersistence(), 'last_sync_event_at', (new Date()).getTime());
          }, function() {
            debugger;
          });
          var log = [].concat(safeGet(getPersistence(), 'sync_log') || []);
          log.push({
            user_id: user_name,
            reason: sync_reason,
            manual: force,
            issues: errors.length > 0,
            finished: new Date(),
            statuses: statuses,
            summary: sync_message
          });
          safeSet(getPersistence(), 'sync_log', record_sync_log(getPersistence(), log)); // utils/sync_log_store.js
          safeSet(getPersistence(), 'sync_log_rand', Math.random());
        }
        return RSVP.resolve(last_sync);
      });
      return complete_sync;
    }, function(err) {
      if(safeGet(getPersistence(), 'sync_progress.root_user') == user_id) {
        var statuses = safeGet(getPersistence(), 'sync_progress.board_statuses') || [];
        var stamps = safeGet(getPersistence(), 'sync_progress.sync_stamps');
        safeSet(getPersistence(), 'sync_progress', null);
        safeSet(getPersistence(), 'sync_status', 'failed');
        // if last sync attempt ended in failure and this attempt also 
        // failed, then set last_sync_at to prevent repeated attempts to sync
        if(safeGet(getStashes(), 'last_sync_status') == 'failed') {
          var last_sync = (new Date()).getTime() / 1000;
          persistence.store('settings', {last_sync: last_sync, stamps: stamps}, 'lastSync').then(function(res) {
            safeSet(getPersistence(), 'last_sync_at', res.last_sync);
            safeSet(getPersistence(), 'sync_stamps', stamps);
          }, function() { });
        }
        stashes.persist('last_sync_status', 'failed');
        safeSet(getPersistence(), 'sync_status_error', null);
        if(err.board_unauthorized) {
          safeSet(getPersistence(), 'sync_status_error', i18n.t('board_unauthorized', "One or more boards are private."));
        } else if(!safeGet(getPersistence(), 'online')) {
          safeSet(getPersistence(), 'sync_status_error', i18n.t('online_required_to_sync', "Must be online to sync."));
        }
        var message = (err && err.error) || "unspecified sync error";
        statuses = Utils.uniq(statuses, function(s) { return s.id; });
        var log = [].concat(safeGet(getPersistence(), 'sync_log') || []);
        log.push({
          user_id: user_name,
          manual: force,
          errored: true,
          finished: new Date(),
          statuses: statuses,
          summary: i18n.t('error_syncing_user', "Error syncing %{user_id}: ", {user_id: user_name}) + message
        });
        safeSet(getPersistence(), 'last_sync_event_at', (new Date()).getTime());
        safeSet(getPersistence(), 'sync_log', record_sync_log(getPersistence(), log)); // utils/sync_log_store.js
        if(err && err.error) {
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
    var store_image_promises = [];
    var queue_tags = new RSVP.Promise(function(resolve, reject) {
      var tag_ids = user.get('preferences.tag_ids') || [];
      var next_tag = function() {
        var tag_id = tag_ids.pop();
        if(tag_id) {
          LingoLinq.store.findRecord('tag', tag_id).then(function(tag) {
            if(tag.get('button.image_url')) {
              store_image_promises.push(persistence.store_url(tag.get('button.image_url'), 'image', false, false));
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
    return time_promise(queue_tags, "sync tags for " + user.get('user_name')).then(function() {
      return RSVP.all_wait(store_image_promises).then(null, function(err) {
        return RSVP.resolve([]);
      });
    });
  },
  sync_contacts: function(user) {
    var wait = RSVP.resolve();
    if(user.get('all_connections_promise')) {
      wait = time_promise(user.get('all_connections_promise'), "waiting for connections for " + user.get('user_name'));
    }
    var retrieve_list = wait.then(null, function() { return RSVP.resolve(); }).then(function() {
      var all_store_images = [];
      (user.get('supervisors') || []).forEach(function(sup) {
        if(LingoLinq.remote_url(sup.avatar_url) && !persistence.store_url_quick_check(sup.avatar_url, 'image')) {
          all_store_images.push(persistence.store_url_now(sup.avatar_url, 'image'));
        }
      });
      (user.get('contacts') || []).forEach(function(contact) {
        if(LingoLinq.remote_url(contact.image_url) && !persistence.store_url_quick_check(contact.image_url, 'image')) {
          all_store_images.push(persistence.store_url_now(contact.image_url, 'image'));
        }
      });
      return all_store_images;
    });
    return time_promise(retrieve_list, 'syncing contacts').then(function(list) {
      return RSVP.all_wait(list);
    });
  },
  sync_logs: function(user) {
    return time_promise(persistence.find('settings', 'bigLogs').then(function(res) {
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
        return persistence.store('settings', {logs: []}, 'bigLogs');
      }, function(err) {
        return persistence.store('settings', {logs: fails}, 'bigLogs');
      });
    }, function(err) {
      return RSVP.resolve([]);
    }), "syncing logs");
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
//       persistence.store('settings', {list: buttons_in_sequence}, 'syncedButtons').then(function(res) {
//         buttons_resolve();
//       }, function() {
//         buttons_reject();
//       });
//     });
  },
  sync_supervisees: function(user, force) {
    var sync_id = safeGet(getPersistence(), 'sync_progress.sync_id');
    return new RSVP.Promise(function(resolve, reject) {
      var supervisee_promises = [];
      user.get('supervisees').forEach(function(supervisee) {
        var find_supervisee = persistence.queue_sync_action('find_supervisee', sync_id, function() {
          return LingoLinq.store.findRecord('user', supervisee.id);
        });
        var reload_supervisee = find_supervisee.then(function(record) {
          if(!record.get('fresh') || force) {
            return time_promise(record.reload(), 'reload supervisor', 5000);
          } else {
            return record;
          }
        });

        var sync_supervisee = reload_supervisee.then(function(supervisee_user) {
          var permissions = supervisee_user.get('permissions');
          if(permissions && permissions.supervise) {
            var stamp = (safeGet(getPersistence(), 'sync_stamps') || {})[supervisee_user.get('id')];
            if(safeGet(getPersistence(), 'sync_progress')) {
              var stamps = safeGet(getPersistence(), 'sync_progress.sync_stamps') || {};
              stamps[supervisee_user.get('id')] = supervisee_user.get('sync_stamp');
              safeSet(getPersistence(), 'sync_progress.sync_stamps', stamps);
            }

            if(stamp >= supervisee_user.get('sync_stamp')) {
              console.log('supervisee already synced to current: ' + supervisee.user_name + " " + supervisee.id);
              return persistence.sync(supervisee.id, false, true, 'supervisee-synced');  
            } else {
              console.log('syncing supervisee: ' + supervisee.user_name + " " + supervisee.id);
              return persistence.sync(supervisee.id, force, true, 'supervisee');  
            }
            
          } else {
            return RSVP.reject({error: "supervise permission missing"});
          }
        });
        var complete = sync_supervisee.then(null, function(err) {
          console.log(err);
          console.error("supervisee sync failed"); boardRevocation.note_failure(getPersistence());
          modal.warning(i18n.t('supervisee_sync_failed', "Couldn't sync boards for supervisee \"" + supervisee.user_name + "\""));
          return RSVP.resolve({});
        });
        supervisee_promises.push(complete);
      });
      RSVP.all_wait(supervisee_promises).then(function() {
        resolve(user.get('supervisees'));
      }, function() {
        reject.apply(null, arguments);
      });
    });
  },
  fetch_inbox: function(user, force) {
    return new RSVP.Promise(function(resolve, reject) {
      var url = '/api/v1/users/' + user.get('id') + '/alerts';
      var parse_before_resolve = function(object) {
        object = object || {};
        var alertList = object.alert || [];
        (object.clears || []).forEach(function(id) {
          var ref = alertList.find(function(a) { return a.id == id; });
          if(ref && !ref.cleared) { emberSet(ref, 'cleared', true); }
        });
        (object.alerts || []).forEach(function(id) {
          var ref = alertList.find(function(a) { return a.id == id; });
          if(ref && ref.unread) { emberSet(ref, 'unread', false); }
        });
        resolve(object);
      };
      var fallback = function() {
        persistence.find('dataCache', url).then(function(data) {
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
        persistence.find('dataCache', url).then(null, function() { RSVP.resolve({object: {}}); }).then(function(data) {
          if(data && data.object && data.object.clears) {
            object.object.clears = [...new Set((object.object.clears || []).concat(data.object.clears || []))];
          }
          if(data && data.object && data.object.alerts) {
            object.object.alerts = [...new Set((object.object.alerts || []).concat(data.object.alerts || []))];
          }
          persistence.store('dataCache', object, object.url).then(function() {
            parse_before_resolve(object.object);
          }, function(err) { reject(err); });
        });
        return;
      }
      if(safeGet(getPersistence(), 'online') || force) {
        persistence.ajax(url, {type: 'GET'}).then(function(res) {
          var object = {
            url: url,
            type: 'json',
            content_type: 'json/object',
            object: res
          };
          persistence.find('dataCache', url).then(null, function() { RSVP.resolve({object: {}}); }).then(function(data) {
            if(data && data.object && data.object.clears) {
              object.object.clears = [...new Set((object.object.clears || []).concat(data.object.clears || []))];
            }
            if(data && data.object && data.object.alerts) {
              object.object.alerts = [...new Set((object.object.alerts || []).concat(data.object.alerts || []))];
            }
            persistence.store('dataCache', object, object.url).then(function() {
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
    if(!safeGet(getPersistence(), 'sync_progress') || safeGet(getPersistence(), 'sync_progress.canceled') || (sync_id && sync_id !== true && sync_id != safeGet(getPersistence(), 'sync_progress.sync_id'))) {
      return RSVP.reject({error: 'canceled'});
    }
    var lookups = safeGet(getPersistence(), 'sync_progress.key_lookups');
    var board_statuses = safeGet(getPersistence(), 'sync_progress.board_statuses');
    if(!lookups) {
      lookups = {};
      if(safeGet(getPersistence(), 'sync_progress')) {
        safeSet(getPersistence(), 'sync_progress.key_lookups', lookups);
      }
    }
    if(!board_statuses) {
      board_statuses = [];
      if(safeGet(getPersistence(), 'sync_progress')) {
        safeSet(getPersistence(), 'sync_progress.board_statuses', board_statuses);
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
      find_board = LingoLinq.store.findRecord('board', lookup_id);
      find_board = find_board.then(function(record) {
        var cache_mismatch = fresh_board_revisions && fresh_board_revisions[id] && fresh_board_revisions[id] != record.get('current_revision');
        var fresh = record.get('fresh') && !cache_mismatch;
        if(!fresh || key_for_id || partial_load) {
          local_full_set_revision = record.get('full_set_revision');
          // If the board is in the list of already-up-to-date, don't call reload
          if(record.get('permissions') && record.get('image_urls') && safely_cached_boards[id] && !cache_mismatch) {
            board_statuses.push({id: id, key: record.get('key'), status: 'cached'});
            return record;
          } else if(record.get('permissions') && fresh_board_revisions && fresh_board_revisions[id] && fresh_board_revisions[id] == record.get('current_revision')) {
            board_statuses.push({id: id, key: record.get('key'), status: 'cached'});
            return record;
          } else if(record.get('permissions') && allow_any_cached) {
            board_statuses.push({id: id, key: record.get('key'), status: 'cached'});
            return record;
          } else {
            board_statuses.push({id: id, key: record.get('key'), status: 're-downloaded'});
            record.set('button_set_needs_reload', true);
            return time_promise(record.reload(), "reload board", 5000);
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
    var inst = getPersistence() || this;
    if(!safeGet(inst, 'sync_progress') || safeGet(inst, 'sync_progress.canceled') || (sync_id && sync_id !== true && sync_id != safeGet(inst, 'sync_progress.sync_id'))) {
      return RSVP.resolve();
    }
    var defer = RSVP.defer();
    defer.callback = method;
    defer.descriptor = action;
    defer.id = (new Date()).getTime() + '-' + Math.random();
    inst.sync_actions = inst.sync_actions || [];
    if(capabilities.log_events) {
      console.warn("queueing sync action", defer.descriptor, defer.id);
    }
    inst.sync_actions.push(defer);
    var threads = capabilities.mobile ? 1 : 4;

    inst.syncing_action_watchers = inst.syncing_action_watchers || 0;
    if(inst.syncing_action_watchers < threads) {
      inst.syncing_action_watchers++;
      if(typeof inst.next_sync_action === 'function') {
        inst.next_sync_action();
      } else {
        persistence.next_sync_action();
      }
    }
    return defer.promise;
  },
  next_sync_action: function() {
    var inst = getPersistence() || this;
    inst.sync_actions = inst.sync_actions || [];
    var action = inst.sync_actions.shift();
    var next = function() {
      if (typeof LingoLinq !== 'undefined' && LingoLinq.sync_testing) {
        if(typeof inst.next_sync_action === 'function') {
          inst.next_sync_action();
        } else {
          persistence.next_sync_action();
        }
      } else {
        runLater(function() {
          if(typeof inst.next_sync_action === 'function') {
            inst.next_sync_action();
          } else {
            persistence.next_sync_action();
          }
        });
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
          if(inst.syncing_action_watchers) {
            inst.syncing_action_watchers--;
          }
          next();
        }, function(e) {
          action.reject(e);
          if(inst.syncing_action_watchers) {
            inst.syncing_action_watchers--;
          }
          next();
        });
      } catch(e) {
        action.reject(e);
        if(inst.syncing_action_watchers) {
          inst.syncing_action_watchers--;
        }
        next();
      }
    } else {
      if(inst.syncing_action_watchers) {
        inst.syncing_action_watchers--;
      }
      next();
    }
  },
  sync_boards: function(user, importantIds, synced_boards, force) {
    var sync_id = safeGet(getPersistence(), 'sync_progress.sync_id') || true;
    var full_set_revisions = {};
    var fresh_revisions = {};
    var board_errors = [];
    if(safeGet(getPersistence(), 'sync_progress.full_set_revisions')) {
      full_set_revisions = safeGet(getPersistence(), 'sync_progress.full_set_revisions');
    }
    var all_image_urls = safeGet(getPersistence(), 'sync_progress.all_image_urls') || {};
    if(safeGet(getPersistence(), 'sync_progress')) {
      safeSet(getPersistence(), 'sync_progress.all_image_urls', all_image_urls);
    }
    var all_sound_urls = safeGet(getPersistence(), 'sync_progress.all_sound_urls') || {};
    if(safeGet(getPersistence(), 'sync_progress')) {
      safeSet(getPersistence(), 'sync_progress.all_sound_urls', all_sound_urls);
    }
    var lookups = safeGet(getPersistence(), 'sync_progress.key_lookups');
    if(!lookups) {
      lookups = {};
      if(safeGet(getPersistence(), 'sync_progress')) {
        safeSet(getPersistence(), 'sync_progress.key_lookups', lookups);
      }
    }
    var board_statuses = safeGet(getPersistence(), 'sync_progress.board_statuses');
    if(!board_statuses) {
      board_statuses = [];
      if(safeGet(getPersistence(), 'sync_progress')) {
        safeSet(getPersistence(), 'sync_progress.board_statuses', board_statuses);
      }
    }

    var allow_any_cached = false;
    var get_remote_revisions = RSVP.resolve({});
    if(user) {
      get_remote_revisions = boardRevocation.fetch_revisions(getPersistence(), user, function(opts) { return persistence.ajax('/api/v1/users/' + user.get('id') + '/board_revisions', opts); }).then(function(res) {
        fresh_revisions = res;
        // Check for any missing or out-of-date boards here
        // instead of at request time, and make a batch request
        // for all of their record results at once (this should
        // result in much fewer http requests)
        return lingoLinqExtras.storage.find_all('board').then(function(list) {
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
                  lookups[brd.data.raw.key] = lookups[brd.data.raw.id]
                  board_statuses.push({id: brd.data.raw.id, key: brd.data.raw.key, status: 'cached'});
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
            if(safeGet(getPersistence(), 'sync_progress')) {
              safeSet(getPersistence(), 'sync_progress.pre_total', need_fresh_ids.length);
              safeSet(getPersistence(), 'sync_progress.pre_visited', 0);
            }
            var ids_left = [].concat(need_fresh_ids);
            return new RSVP.Promise(function(batch_resolve, batch_reject) {
              var next_batch = function() {
                if(ids_left.length > 0) {
                  var ids = ids_left.slice(0, 25);
                  ids_left = ids_left.slice(25);
                  persistence.ajax("/api/v1/users/" + user.get('id') + "/boards?ids=" + ids.join(','), {type: 'GET'}).then(function(list) {
                    if(safeGet(getPersistence(), 'sync_progress')) {
                      safeSet(getPersistence(), 'sync_progress.pre_visited', need_fresh_ids.length - ids_left.length);
                    }
                    if(list.length === 0) {
                      next_batch();
                    } else {
                    list.forEach(function(board_json) {
                      var json_api = { data: {
                        id: board_json.id,
                        type: 'board',
                        attributes: board_json
                      }};
                      var board_record = LingoLinq.store.push(json_api);
                      board_statuses.push({id: board_json.id, key: board_json.key, status: 'downloaded'});
                      lookups[board_json.id] = RSVP.resolve(board_record);
                      lookups[board_json.key] = lookups[board_json.id]
                      persistence.store('board', board_json, board_json.key).then(function(str) {
                        next_batch();
                      }, function(err) {
                        next_batch();
                      });
                    });
                    }
                  }, function(err) {
                    // On error, just stop trying to pre-batch and
                    // fall back to the old way
                    batch_resolve(res);
                  });  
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
        if(!safeGet(getPersistence(), 'online')) {
          return RSVP.reject({error: 'could not retrieve board revisions'})
        }
        if(safeGet(getPersistence(), 'sync_progress.root_user') != user.get('id')) {
          var stamps = safeGet(getPersistence(), 'sync_stamps') || {};
          if(stamps[user.get('id')] && stamps[user.get('id')] >= user.get('sync_stamp')) {
            // If the req errors for a supervisee, and the sync_stamp
            // is up-to-date from the last sync, don't try to reload boards
            allow_any_cached = true;
          }
        }
        return RSVP.resolve({});
      });
    }

    // all_image_urls is a hash of base urls, not skinned urls
    var get_images = get_remote_revisions.then(function() {
      return persistence.queue_sync_action('find_all_image_urls', sync_id, function() {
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
      return persistence.queue_sync_action('find_all_sound_urls', sync_id, function() {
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

    var sync_all_boards = get_sounds.then(function() {
      var startBoardSync = function() {
        return new RSVP.Promise(function(resolve, reject) {
        var persist = getPersistence();
        if(!persist || persist.isDestroyed || persist.isDestroying || !safeGet(persist, 'sync_progress') || safeGet(persist, 'sync_progress.canceled')) {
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
        var checked_linked_boards = {};

        var visited_boards = [];
        if(!safeGet(getPersistence(), 'sync_progress.progress_for')) {
          safeSet(getPersistence(), 'sync_progress.progress_for', {});
          safeGet(getPersistence(), 'sync_progress.progress_for')[user.get('id')] = {
            visited: visited_boards.length,
            to_visit: to_visit_boards.length,
            board_errors: board_errors
          };
          persistence.update_sync_progress();
        }
        var board_load_promises = [];
        var dead_thread = false;
        function nextBoard(defer) {
          if(dead_thread) { defer.reject({error: "someone else failed"}); return; }
          if(!safeGet(getPersistence(), 'sync_progress') || safeGet(getPersistence(), 'sync_progress.canceled')) {
            defer.resolve();
            return;
          }
          var p_for = safeGet(getPersistence(), 'sync_progress.progress_for');
          if(p_for) {
            p_for[user.get('id')] = {
              visited: visited_boards.length,
              to_visit: to_visit_boards.length,
              board_errors: board_errors
            };
          }
          persistence.update_sync_progress();
          var next = to_visit_boards.shift();
          var id = next && (next.id || next.key);
          var key = next && next.key;
          var source = next && next.visit_source;
          if(next && next.depth < 20 && id && !visited_boards.find(function(i) { return i == id; }) && !boardRevocation.skip_board(getPersistence(), user.get('id'), next)) {
            var local_full_set_revision = null;

            // check if there's a local copy that's already been loaded
            
            var find_board = time_promise(persistence.board_lookup(id, safely_cached_boards, fresh_revisions, sync_id, allow_any_cached), 'syncing board:' + id);

            find_board.then(function(board) {
              local_full_set_revision = board.get('local_full_set_revision');
              importantIds.push('board_' + id);
              var visited_board_promises = [];
              var content_promises = 0;
              var safely_cached = !!safely_cached_boards[board.id];
              // force a reload of the buttonset if the board changed
              if(offlineSyncSeeds.gets_button_set(next)) { // every board the sync starts from (utils/offline_sync_seeds.js)
                // Confirm if the button set is stored locally
                persistence.find('buttonset', board.get('id')).then(function(bs) {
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
//               safely_cached = safely_cached || (fresh_revisions[board.get('id')] && board.get('current_revision') == fresh_revisions[board.get('id']]);
              if(force == 'all_reload') { safely_cached = false; }
              if(safely_cached) {
                console.log("this board (" + board.get('key') + ") has already been cached locally");
              }
              synced_boards.push(board);
              visited_boards.push(id);

              if(LingoLinq.remote_url(board.get('icon_url_with_fallback')) && !persistence.store_url_quick_check(board.get('icon_url_with_fallback'), 'image')) {
                // store_url already has a queue, we don't need to fill the sync queue with these
                content_promises++;
                visited_board_promises.push(persistence.store_url(board.get('icon_url_with_fallback'), 'image', false, force, sync_id).then(null, function() {
                  console.log("icon url failed to sync, " + board.get('icon_url_with_fallback'));
                  return RSVP.resolve();
                }));
                importantIds.push("dataCache_" + board.get('icon_url_with_fallback'));
              }
              if(LingoLinq.remote_url(board.get('background.image')) && !persistence.store_url_quick_check(board.get('background.image'), 'image')) {
                content_promises++;
                visited_board_promises.push(persistence.store_url(board.get('background.image'), 'image', true, force, sync_id).then(null, function() {
                  console.log("bg url failed to sync, " + board.get('background.image'));
                  return RSVP.resolve();
                }));
                importantIds.push("dataCache_" + board.get('background.image'));
              }
              if(LingoLinq.remote_url(board.get('background.prompt.sound')) && !persistence.store_url_quick_check(board.get('background.prompt.sound'), 'sound')) {
                content_promises++;
                visited_board_promises.push(persistence.store_url(board.get('background.prompt.sound'), 'sound', true, force, sync_id).then(null, function() {
                  console.log("bg sound url failed to sync, " + board.get('background.prompt.sound'));
                  return RSVP.resolve();
                }));
                importantIds.push("dataCache_" + board.get('background.prompt.sound'));
              }

              if(next.image && !persistence.store_url_quick_check(next.image, 'image')) {
                content_promises++;
                visited_board_promises.push(//persistence.queue_sync_action('store_sidebar_image', sync_id, function() {
                  /*return*/ persistence.store_url(next.image, 'image', false, force, sync_id).then(null, function() {
                    return RSVP.reject({error: "sidebar icon url failed to sync, " + next.image});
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

                  if(walk_stores_picture(persistence.store_url_quick_check(personalized, 'image'), personalized, force)) { // a saved picture is not queued again, except a protected one on the Sync button (utils/database_picture.js)
                    content_promises++;
                    visited_board_promises.push(//persistence.queue_sync_action('store_button_image', sync_id, function() {
                      /*return*/ persistence.store_url(personalized, 'image', keep_big, force, sync_id).then(null, function() {
                        return RSVP.reject({error: "button image failed to sync, " + image.url});
                      })
                  /*})*/);
                    importantIds.push("dataCache_" + image.url);
                  }
                } else {
                  // If the device thinks the image is stored locally but
                  // it isn't, then go ahead and re-download it
                  var image_filename = image.url && image.url.split(/\/|\\/).pop();
                  if(!persistence.image_filename_cache[image_filename]) {
                    content_promises++;
                    visited_board_promises.push(
                      persistence.store_url(image.url, 'image', keep_big, force, sync_id).then(null, function() {
                        return RSVP.reject({error: "missing button image failed to sync, " + image.url});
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
                if(LingoLinq.remote_url(sound.url) && !persistence.store_url_quick_check(sound.url, 'sound')) {
                  visited_board_promises.push(//persistence.queue_sync_action('store_button_sound', sync_id, function() {
                     /*return*/ persistence.store_url(sound.url, 'sound', false, force, sync_id).then(null, function() {
                      return RSVP.reject({error: "button sound failed to sync, " + sound.url});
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
                var already_going_to_visit = to_visit_boards.find(function(b) { return (b.id == board.id || b.key == board.key) && (!board.link_disabled || board.link_disabled == b.link_disabled); });

                // if we've already confirmed the sub-board from a different board, you can
                // skip the check this time
                if(safely_cached_boards[board.id]) {// || checked_linked_boards[board.id]) {
                  return;
                }

                if(!already_visited && !already_going_to_visit) {
                  to_visit_boards.push({id: board.id, key: board.key, depth: next.depth + 1, link_disabled: board.link_disabled, visit_source: (emberGet(prior_board, 'key') || emberGet(prior_board, 'id'))});
                }
                var force_cache_check = true;
                if(safely_cached || force_cache_check) {
                  // (this check is here because it's possible to lose some data via leakage,
                  // since if a board is safely cached it's sub-boards should be as well,
                  // but unfortunately sometimes they're not)
                  var find = persistence.queue_sync_action('find_board', sync_id, function() {
                    return persistence.find('board', board.id);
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
                            if(persistence.has_local_copy(mapped_url)) {
                              valid = true;
                            }
                          } else if(all_image_urls[button.image_id]) {
                            // If there is at least a default image, you can use that
                            mapped_url = all_image_urls[button.image_id];
                            if(persistence.has_local_copy(mapped_url)) {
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
                            if(persistence.has_local_copy(mapped_url)) {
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
              RSVP.all_wait(visited_board_promises).then(function() {
                full_set_revisions[board.get('id')] = board.get('full_set_revision');
                schedule_sync_board_step(function() {
                  nextBoard(defer);
                }, safely_cached && visited_board_promises.length === 0 ? 50 : 75);
              }, function(err) {
                var msg = "board " + (key || id) + " failed to sync completely";
                if(typeof err == 'string') {
                  msg = msg + ": " + err;
                } else if(err && err.error) {
                  msg = msg + ": " + err.error;
                }
                if(source) {
                   msg = msg + ", linked from " + source;
                }
                board_errors.push({error: msg, board_id: id, board_key: key});
                schedule_sync_board_step(function() {
                  nextBoard(defer);
                }, 75);
              });
            }, function(err) {
              var board_unauthorized = (err && err.error == "Not authorized");
              if(next.link_disabled && board_unauthorized) {
                // TODO: if a link is disabled, can we get away with ignoring an unauthorized board?
                // Prolly, since they won't be using that board anyway without an edit.
                schedule_sync_board_step(function() {
                  nextBoard(defer);
                }, 75);
              } else {
                // TODO: if a board has been deleted
                if(err.error && err.error.error) {
                  err = err.error;
                }
                if(err && err.error == "Record not found" && err.deleted) {
                  board_errors.push({error: "board " + (key || id) + " has been deleted, linked from " + source, board_unauthorized: board_unauthorized, board_id: id, board_key: key});
                } else {
                  board_errors.push({error: "board " + (key || id) + " failed retrieval for syncing, linked from " + source, board_unauthorized: board_unauthorized, board_id: id, board_key: key});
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
            defer.resolve();
          } else {
            schedule_sync_board_step(function() {
              nextBoard(defer);
            }, 50);
          }
        }
        // Threaded lookups with a global limit to prevent
        // people with lots of supervisees from getting bogged down
        var n_threads = (typeof LingoLinq !== 'undefined' && LingoLinq.sync_testing) ? 1 : (capabilities.mobile ? 6 : 10);
        var add_thread = function(defer) {
          defer = defer || RSVP.defer();
          if(persistence.active_board_threads > n_threads) {
            schedule_sync_board_step(function() {
              add_thread(defer);
            }, 1000);
          } else {
            persistence.active_board_threads = (persistence.active_board_threads || 0) + 1;
            nextBoard(defer);
            defer.promise.then(function() {
              persistence.active_board_threads--;
            }, function() {
              persistence.active_board_threads--;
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
            persistence.urls_to_store = [];
            persistence.storing_url_watchers = 0;
            persistence.storing_urls = null;
            persistence.active_board_threads = 0;
            if (persistence.eventual_store_timer) {
              try { runCancel(persistence.eventual_store_timer); } catch (e) { /* torn down */ }
              persistence.eventual_store_timer = null;
            }
            persistence.eventual_store = [];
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
      return persistence.store('settings', full_set_revisions, 'synced_full_set_revisions');
    });
  },
  sync_user: function(user, importantIds) {
    return new RSVP.Promise(function(resolve, reject) {
      importantIds.push('user_' + user.get('id'));
      var lookup = time_promise(user.get('fresh') ? RSVP.resolve(user) : user.reload(), "getting latest user details", 5000);
      var find_user = lookup.then(function(u) {
        if(safeGet(getPersistence(), 'sync_progress.root_user') == u.get('id')) {
          safeSet(getPersistence(), 'sync_progress.last_sync_stamp', u.get('sync_stamp'));
        }
        if(safeGet(getPersistence(), 'sync_progress')) {
          var stamps = safeGet(getPersistence(), 'sync_progress.sync_stamps') || {};
          stamps[u.get('id')] = u.get('sync_stamp');
          safeSet(getPersistence(), 'sync_progress.sync_stamps', stamps);             
        }

        return RSVP.resolve(u);
      }, function() {
        reject({error: "failed to retrieve latest user details"});
      });

      // also download the latest avatar as a data uri
      var save_avatar = find_user.then(function(user) {
        // is this also a user object? does user = u work??
        if(safeGet(getPersistence(), 'sync_progress.root_user') == user.get('id')) {
          if(user.get('preferences.device') && !user.get('preferences.device.ever_synced') && user.save) {
            user.set('preferences.device.ever_synced', true);
            user.save();
          }
        }
        var url = user.get('avatar_url');
        if(url && !persistence.store_url_quick_check(url, 'image')) {
          return persistence.store_url_now(url, 'image');
        } else {
          return RSVP.resolve({});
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
    var sync_id = safeGet(getPersistence(), 'sync_progress.sync_id');
    return new RSVP.Promise(function(resolve, reject) {
      var changed = persistence.find_changed().then(null, function() {
        reject({error: "failed to retrieve list of changed records"});
      });

      changed.then(function(list) {
        var update_promises = [];
        var tmp_id_map = {};
        var re_updates = [];
        // TODO: need to better handle errors with updates and deletes
        list.forEach(function(item) {
          if(item.store == 'deletion') {
            var promise = persistence.queue_sync_action('find_deletion', sync_id, function() {
              return LingoLinq.store.findRecord(item.data.store, item.data.id).then(function(res) {
                res.deleteRecord();
                return res.save().then(function() {
                  return persistence.remove(item.store, item.data);
                }, function() { debugger; });
              }, function() {
                // if it's already deleted, there's nothing for us to do
                return RSVP.resolve();
              });
            });
            update_promises.push(promise);
          } else if(item.store == 'user' && has_command(item.data.raw)) { update_promises.push(replay_supervisor_commands(item.data.raw, function(id) { return persistence.queue_sync_action('find_changed_record', sync_id, function() { return LingoLinq.store.findRecord('user', id); }); }, replay_save_options)); } else if(item.store == 'board' || item.store == 'image' || item.store == 'sound' || item.store == 'user') {
            var find_record = null;
            var object = item.data.raw[item.store] || item.data.raw;
            var object_id = object.id;
            var tmp_id = null;
            if(object.id && object.id.match(/^tmp_/)) {
              tmp_id = object.id;
              object.id = null;
              find_record = RSVP.resolve(LingoLinq.store.createRecord(item.store, object));
            } else {
              find_record = persistence.queue_sync_action('find_changed_record', sync_id, function() {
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
                  return time_promise(record.reload(), "reload changed record", 10000);
                });
              } else {
                return record.save(replay_save_options(object, item.data));
              }
            });

            var result = save_item.then(function(record) {
              if(item.store == 'board' && JSON.stringify(object).match(/tmp_/)) { // TODO: if item has temporary pointers
                re_updates.push([item, record]);
              }
              if(tmp_id) {
                tmp_id_map[tmp_id] = record;
                return persistence.remove(item.store, {}, tmp_id);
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
      data[type.modelName].id = persistence.temporary_id();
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
      if (obj.meta) {
        return obj.meta;
      }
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
    var auth_settings = stashes.get_object('auth_settings', true) || {};
    var access_token = auth_settings.access_token;
    var capabilities_token = capabilities ? capabilities.access_token : 'capabilities not available';
    var browser_token = persistence.getBrowserToken();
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
        shouldRetry = attempt < maxRetries && safeGet(getPersistence(), 'online');
        console.log('[persistence.handleTokenError] Offline error detected', {attempt: attempt});
      } else if(error.fakeXHR && (error.fakeXHR.status === 0 || error.fakeXHR.status === undefined)) {
        errorType = 'network_error';
        shouldRetry = attempt < maxRetries && safeGet(getPersistence(), 'online');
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
    var ajax_args = arguments;
    if (ajax_args.length === 2 && typeof ajax_args[1] === 'object' && !ajax_args[1].timeout) {
      ajax_args[1].timeout = 45000;
    } else if (ajax_args.length === 1 && typeof ajax_args[0] === 'object' && !ajax_args[0].timeout) {
      ajax_args[0].timeout = 45000;
    }
    var local_request = ajax_args && ajax_args[0] && ajax_args[0].match && (ajax_args[0].match(/^file:\/\//) || ajax_args[0].match(/^http:\/\/localhost/));
    if(this.get('online') || local_request) {
      // TODO: is this wrapper necessary? what's it for? maybe can just listen on
      // global ajax for errors instead...
      return new RSVP.Promise(function(resolve, reject) {
        $.ajax.apply(null, ajax_args).then(function(data, message, xhr) {
          run(function() {
            if(data) {
              data.xhr = xhr;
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
      return RSVP.reject({offline: true, error: "not online", short_circuit: true});
    }
  },
  on_connect: observer('online', function() {
    if(!this || typeof this !== 'object' || typeof this.get !== 'function' || this.isDestroyed || this.isDestroying) {
      return;
    }
    var _this = this;
    try {
      var stashesRef = _this.stashes || getStashes();
      if(stashesRef && typeof stashesRef.set === 'function') {
        stashesRef.set('online', _this.get('online'));
      }
      if(_this.get('online') && (!LingoLinq.testing || LingoLinq.sync_testing)) {
        runLater(function() {
          if(_this.isDestroyed || _this.isDestroying) { return; }
          var stash = _this.stashes || getStashes();
          if(stash && typeof stash.get === 'function' && stash.get('auth_settings')) {
            if(typeof _this.check_for_needs_sync === 'function') {
              _this.check_for_needs_sync(true);
            }
          }
          if(typeof _this.getBrowserToken === 'function') {
            _this.tokens = {};
            if(LingoLinq.session) {
              LingoLinq.session.restore(!_this.getBrowserToken());
            }
          }
        }, sync_test_delay(500));
      }
    } catch(e) {
      console.warn('Error in on_connect observer:', e);
    }
  }),
  check_for_needs_sync: function(force) {
    try {
      var _this = this;
      if(!_this || typeof _this !== 'object' || typeof _this.get !== 'function') {
        _this = getPersistence();
        if(!_this || typeof _this !== 'object' || typeof _this.get !== 'function') {
          return false;
        }
      }
      force = (force === true);
      var stashesRef = _this.stashes || getStashes();
      if(!stashesRef || typeof stashesRef.get !== 'function') {
        return false;
      }

      if(stashesRef.get('auth_settings') && extrasIsReady()) {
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
                if(stashesRef.get('auth_settings') && !isTesting()) {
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
  // TEMPORARILY DISABLED: Old persistence observers disabled during migration to new service
  /*
  on_connect: observer('online', function() {
    // Guard: ensure this is valid before accessing it
    if(!this || typeof this.get !== 'function') {
      return;
    }
    try {
      if(stashes && typeof stashes.set === 'function') {
        stashes.set('online', this.get('online'));
      }
      if(this.get('online') && (!LingoLinq.testing || LingoLinq.sync_testing)) {
        var _this = this;
        runLater(function() {
          // TODO: maybe do a quick xhr to a static asset to make sure we're for reals online?
          if(stashes && typeof stashes.get === 'function' && safeGet(getStashes(), 'auth_settings')) {
            if(_this && typeof _this.check_for_needs_sync === 'function') {
              _this.check_for_needs_sync(true);
            }
          }
          if(_this) {
            _this.tokens = {};
          }
          if(LingoLinq.session && persistence && typeof persistence.getBrowserToken === 'function') {
            LingoLinq.session.restore(!persistence.getBrowserToken());
          }
        }, 500);
      }
    } catch(e) {
      console.warn('Error in on_connect observer:', e);
    }
  }),
  */
  // TEMPORARILY DISABLED: Old persistence observers disabled during migration to new service
  /*
  check_for_needs_sync: observer('refresh_stamp', 'last_sync_at', function(ref) {
    // Guard: ensure this is valid before accessing it
    if(!this || typeof this.get !== 'function') {
      return;
    }
    try {
      var force = (ref === true);
      var _this = this;

      if(!stashes || typeof stashes.get !== 'function') {
        return;
      }
      if(!persistence || typeof persistence.get !== 'function') {
        return;
      }

      if(safeGet(getStashes(), 'auth_settings') && window.lingoLinqExtras && window.lingoLinqExtras.ready) {
      // if last 2 sync attempts failed, last_sync_at should be set to prevent repeated attempts
      var synced = _this.get('last_sync_at') || 0;
      var syncable = safeGet(getPersistence(), 'online') && !isTesting() && !safeGet(getPersistence(), 'syncing');
      // default to checking every 5 minutes
      var interval = safeGet(getPersistence(), 'last_sync_stamp_interval') || (5 * 60 * 1000);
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
      } else if(safeGet(getPersistence(), 'auto_sync') === false || safeGet(getPersistence(), 'auto_sync') == null) {
        // on browsers, don't auto-sync until the user has manually synced at least once
        return false;
      } else if(synced > 0 && (now - synced) > (48 * 60 * 60) && syncable) {
        // if we haven't synced in 48 hours and we're online, do a background sync
        console.debug('syncing because it has been more than 48 hours');
        persistence.sync('self', null, null, 'long_time_since_sync:' + synced + ":" + now).then(null, function() { });
        return true;
      } else if(force || (syncable && _this.get('last_sync_stamp'))) {
        // don't check sync_stamp more than once every interval
        var last_check = safeGet(getPersistence(), 'last_sync_stamp_check');
        if(force || !last_check || (last_check < (new Date()).getTime() - interval)) {
          safeSet(getPersistence(), 'last_sync_stamp_check', (new Date()).getTime());
          persistence.ajax('/api/v1/users/self/sync_stamp', {type: 'GET'}).then(function(res) {
            safeSet(getPersistence(), 'last_sync_stamp_check', (new Date()).getTime());
            if(!safeGet(getPersistence(), 'last_sync_stamp') || res.sync_stamp != safeGet(getPersistence(), 'last_sync_stamp')) {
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
                persistence.sync('self', null, null, 'sync_stamp_changed:' + res.sync_stamp + ":" + _this.get('last_sync_stamp')).then(null, function() { });
              }
            }
            if(window.appState && window.appState.get('currentUser')) {
              window.appState.set('currentUser.last_sync_stamp_check', (new Date()).getTime());
              if(res.unread_messages !== undefined) {
                window.appState.set('currentUser.unread_messages', res.unread_messages);
              }
              if(res.unread_alerts !== undefined) {
                window.appState.set('currentUser.unread_alerts', res.unread_alerts);
              }
            }
          }, function(err) {
            safeSet(getPersistence(), 'last_sync_stamp_check', (new Date()).getTime());
            // TODO: if error implies no connection, consider marking as offline and checking for stamp more frequently
            if(err && err.result && err.result.invalid_token) {
              if(safeGet(getStashes(), 'auth_settings') && !isTesting()) {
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
  // TEMPORARILY DISABLED: Old persistence observers disabled during migration to new service
  /*
  check_for_sync_reminder: observer('refresh_stamp', 'last_sync_at', function() {
    // Guard: ensure this is valid before accessing it
    if(!this || typeof this.get !== 'function') {
      return;
    }
    try {
      var _this = this;
      if(!stashes || typeof stashes.get !== 'function') {
        return;
      }
      if(safeGet(getStashes(), 'auth_settings') && window.lingoLinqExtras && window.lingoLinqExtras.ready) {
      var synced = _this.get('last_sync_at') || 0;
      var now = (new Date()).getTime() / 1000;
      // if we haven't synced in 14 days, remind to sync
      if(synced > 0 && (now - synced) > (14 * 24 * 60 * 60) && !isTesting()) {
        if(persistence && typeof persistence.set === 'function') {
          safeSet(getPersistence(), 'sync_reminder', true);
        }
      } else {
        if(persistence && typeof persistence.set === 'function') {
          safeSet(getPersistence(), 'sync_reminder', false);
        }
      }
    } else {
      if(persistence && typeof persistence.set === 'function') {
        safeSet(getPersistence(), 'sync_reminder', false);
      }
    }
    } catch(e) {
      console.warn('Error in check_for_sync_reminder observer:', e);
    }
  }),
  */
  // TEMPORARILY DISABLED: Old persistence observers disabled during migration to new service
  /*
  check_for_new_version: observer('refresh_stamp', function() {
    // Guard: ensure persistence is valid before accessing it
    if(!persistence || typeof persistence.set !== 'function') {
      return;
    }
    try {
      if(window.LingoLinq.update_version) {
        safeSet(getPersistence(), 'app_needs_update', true);
      }
    } catch(e) {
      console.warn('Error in check_for_new_version observer:', e);
    }
  })
  */
}).create({online: (navigator.onLine)});
stashes.set('online', navigator.onLine);

window.addEventListener('online', function() {
  safeSet(getPersistence(), 'online', true);
});
window.addEventListener('offline', function() {
  safeSet(getPersistence(), 'online', false);
});
// Cordova notifies on the document object
document.addEventListener('online', function() {
  safeSet(getPersistence(), 'online', true);
});
document.addEventListener('offline', function() {
  safeSet(getPersistence(), 'online', false);
});
utilOnlineCheckInterval = setInterval(function() { // see stopUtilOnlineCheck at the end of this file
  var online = navigator.online_override || navigator.onLine;
  if(online === true && safeGet(getPersistence(), 'online') === false) {
    safeSet(getPersistence(), 'online', true);
  } else if(online === false && safeGet(getPersistence(), 'online') === true) {
    safeSet(getPersistence(), 'online', false);
  } else if(safeGet(getPersistence(), 'online') === false) {
    // making an AJAX call when offline should have very little overhead
    LingoLinq.session.check_token(false).then(function(res) {
      if(res && res.success === false) {
      } else {
        safeSet(getPersistence(), 'online', true);
      }
    }, function() { });
  }
}, 30000);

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
  findRecord: function(store, type, id, snapshot) {
    var _this = this; var asked_by = (snapshot && snapshot.adapterOptions) || {}; // sync_board, sync_reload: a sync's board requests (services/persistence.js board_lookup)
    var _super = this._super;
    return new RSVP.Promise(function(find_resolve, find_reject) {
      var after_data = function(local_data) {
        // first, try looking up the record locally
        var start_with_local = true; 
        var skip_db = false;
        // persistence.find(type.modelName, id, true);
        // original_find.then(function(data) { original_find.data = data; });
        // var find = original_find;

        var full_id = type.modelName + "_" + id;
        // Get the persistence instance safely - prefer window.persistence (service) over module-level
        var p = window.persistence || persistence;
        var isOnline = p && typeof p.get === 'function' ? p.get('online') : false;
        // force_reload should always hit the server, though it can return local data if there's a token error (i.e. session expired)
        if((persistence.force_reload == full_id || asked_by.sync_reload) && isOnline) { start_with_local = false; } //find.then(null, function() { }); find = RSVP.reject(); }
        // private browsing mode gets really messed up when you try to query local db, so just don't.
        var st = window.stashes || stashes;
        var stashesEnabled = st && typeof st.get === 'function' ? st.get('enabled') : true;
        if(!stashesEnabled) { skip_db = true; } //find.then(null, function() { }); find = RSVP.reject(); original_find = RSVP.reject(); }

        // this method will be called if a local result is found, or a force reload
        // is called but there wasn't a result available from the remote system
        var local_processed = function(data) {
          data.meta = data.meta || {};
          data.meta.local_result = true; if(asked_by.sync_board) { asked_by.sync_board.from_device = true; }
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
          // if nothing found locally and system is online (and it's not a local-only id), make a remote request
          var p = window.persistence || persistence;
          var isOnline = p && typeof p.get === 'function' ? p.get('online') : false;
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
            var isSyncing = p && typeof p.get === 'function' ? p.get('syncing') : false;
            if(!isSyncing && p && typeof p.remember_access === 'function') {
              p.remember_access('find', type.modelName, id);
            }
            var error = function(err) {
              var local_fallback = false;
              var tokenFallback = persistence.allowInvalidTokenLocalFallback(err, type, id, !!(p && typeof p.get === 'function' && p.get('online')));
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
                } else { if(sync_req && local_data) { persistence.find(type.modelName, id, true).then(null, function() { return null; }).then(function(row) { if(identity_now() !== late_started.token) { find_reject({error: 'session changed'}); return; } local_processed(row || local_data); }); return; } // the wait can be minutes: the device's copy as it is now, not as read before a save, and only for the person who asked
                  if(local_data) {
                    return local_processed(local_data)
                  } else {
                    return find_reject(err);
                  }
                }
              } else {
                return find_reject(err);
              }
            }; var sync_req = asked_by.sync_board; if(sync_req) { sync_req.downloading = true; find_reject = keep_opened_board(store, type.modelName, id, sync_req, find_resolve, find_reject); } // utils/sync_board_wait.js
            runLater(function limit() {
              // TODO: maybe just shorter timeout, check if persistence.offline and error then
              // it looks like these super calls is where it's getting eaten...
              if(error.skip) { return; } if(sync_req && sync_req.keep_waiting()) { setTimeout(limit, find_limits.caller_ms); return; } // a sync waits for a board still downloading (utils/sync_board_wait.js)
              error.skip = true; if(sync_req) { sync_req.downloading = false; }
              error({error: 'timeout'});
            }, find_limits.caller_ms); // utils/board_download.js
            var id_or_key = id; var identity_now = function() { return request_identity(capabilities, window.LingoLinq && window.LingoLinq.session, lingoLinqExtras.get_stashes()); }; var late_started = { at: (new Date()).getTime(), token: identity_now() }; // the request's token and acting user, for join_download and store_late_board (utils/request_identity.js)
            if((persistence.force_reload == full_id || asked_by.sync_reload) && type.modelName == 'board' && local_data && local_data.board && local_data.board.key) {
              id_or_key = local_data.board.key;
            }
            return (type.modelName == 'board' ? join_download('board_' + id_or_key, late_started.token, function() { late_started.row = copy_mark(local_data && local_data.board); return _this.ajax(_this.buildURL('board', id_or_key, null, 'findRecord'), 'GET', board_transport_options()); }, { sync: !!sync_req, forced: !sync_req && persistence.force_reload == full_id }) : _super.call(_this, store, type, id_or_key)).then(function(record) { // a board: one long attempt, joined by a second request (utils/board_download.js)
              // DEBUGGER HERE, when wifi is off this still gets
              // called a couple times, but eats the promise for some reason
              // TODO: maybe check if it's a problem in persistence.ajax
              if(error.skip) { if(type.modelName == 'board') { store_late_board(record, id, late_started, late_deps(persistence, identity_now)); } return; } // answered already: a board that arrived late is still kept
              error.skip = true; if(type.modelName == 'board' && identity_now() !== late_started.token) { find_reject({error: 'session changed'}); return; } // an answer fetched under another session is not stored or handed on (review of the #1322 fix)
              if(sync_req) { sync_req.downloading = false; } return (sync_req ? device_copy_to_keep(record, id, late_started, late_deps(persistence, identity_now)) : RSVP.resolve(null)).then(function(newer) { if(sync_req && identity_now() !== late_started.token) { find_reject({error: 'session changed'}); return; } if(newer) { sync_req.kept_edit = !!newer.board.changed; find_resolve(newer); return; } // saved on this device while the sync's answer was downloading: keep that
              if(record[type.modelName]) {
                delete record[type.modelName].local_result;
                var now = (new Date()).getTime();
                record[type.modelName].retrieved = now; if(type.modelName == 'board') { counters_board_fetched(counters_token(window.persistence), record.board.id); } // item 0.1: a board the server sent (utils/sync_counters.js)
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
              return persistence.store_eventually(type.modelName, record, ref_id).then(function() {
                find_resolve(record);
                // return RSVP.resolve(record);
              }, function() {
                find_reject({error: "failed to delayed-persist to local db"});
              }); });
            }, function(err) {
              if(error.skip) { return; }
              error.skip = true; if(sync_req) { sync_req.downloading = false; }
              error(err);
            });
          } else {
            if(skip_db) {
              return find_reject({offline: true, error: "not online"});
            } else {
              if(local_data) {
                return local_processed(local_data)
              } else {
                return find_reject({offline: true, error: "not online"});
              }
            }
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
      };

      persistence.find(type.modelName, id, true).then(function(data) {
        after_data(data);
      }, function(err) {
        after_data(null);
      })
    });
  },
  createRecord: function(store, type, obj) {
    var _this = this;
    if(safeGet(getPersistence(), 'online')) {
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
          persistence.store(type.modelName, record).then(function() {
            if(tmp_id) {
              persistence.remove('board', {}, tmp_id).then(function() {
                create_resolve(record);
              }, function() {
                create_reject({error: "failed to remove temporary record"});
              });
            } else {
              create_resolve(record);
            }
          }, function() {
            if(capabilities.installed_app || safeGet(getPersistence(), 'auto_sync')) {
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
      var record = persistence.convert_model_to_json(store, type.modelName, obj);
      record[type.modelName].changed = true;
      if(record[type.modelName].key && record[type.modelName].key.match(/^tmp_/)) {
        record[type.modelName].tmp_key = record[type.modelName].key;
      }
      if(record[type.modelName].id.match(/^tmp/) && ['board', 'image', 'sound'].indexOf(type.modelName) == -1) {
        // only certain record types can be created offline
        return persistence.offline_reject();
      }
      return persistence.store(type.modelName, record).then(function() {
        return RSVP.resolve(record);
      }, function() {
        return persistence.offline_reject();
      });
    }
  },
  updateRecord: function(store, type, obj) {
    var _this = this;
    return new RSVP.Promise(function(update_resolve, update_reject) {
      if(safeGet(getPersistence(), 'online')) {      
        if(obj.id.match(/^tmp[_\/]/)) {
          _this.createRecord(store, type, obj).then(function(res) {
            update_resolve(res);
          }, function(err) {
            update_reject(err);
          });
        } else {
          _this._super(store, type, obj).then(function(record) { supersede_queued(persistence.eventual_store, type.modelName, record);
            store_updated_record(persistence, type.modelName, obj, record).then(function() {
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
        var record = persistence.convert_model_to_json(store, type.modelName, obj);
        record[type.modelName].changed = true; offline_row_by_board_id(type.modelName, record); supersede_queued(persistence.eventual_store, type.modelName, record);
        var keep = function() { return keep_queued_keys(type.modelName, record).then(function() { return persistence.store(type.modelName, record); }); }; (type.modelName === 'user' ? in_turn(keep) : keep()).then(function() {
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
      var p = window.persistence || persistence;
      var isOnline = p && typeof p.get === 'function' ? p.get('online') : false;
      if(isOnline) {
        _this._super(store, type, obj).then(function(record) {
          persistence.remove(type.modelName, record).then(function() {
            delete_resolve(record);
          }, function() {
            delete_reject({error: "failed to delete in local db"});
          });
        }, function(err) {
          delete_reject(err);
        });
      } else {
        var record = persistence.convert_model_to_json(store, type.modelName, obj);
        persistence.remove(type.modelName, record, null, true).then(function() {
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
    var p = window.persistence || persistence;
    var isOnline = p && typeof p.get === 'function' ? p.get('online') : false;
    if(isOnline) {
      var res = this._super(store, type, query);
      return res;
    } else {
      return persistence.offline_reject();
    }
  }
};
// Note: window.persistence is set by the Ember service (app/services/persistence.js)
// Do NOT set window.persistence here - the service instance is the correct one to use

// Create a Proxy wrapper that safely handles .get() and .set() calls
// This ensures that files importing persistence from this module get safe access
// to the persistence service even before it's fully initialized
var persistenceProxy = new Proxy(persistence, {
  get: function(target, prop) {
    // For 'get' method, return a safe wrapper function
    if(prop === 'get') {
      return function(key) {
        // Try window.persistence first (the service instance)
        if(window.persistence && typeof window.persistence.get === 'function') {
          return window.persistence.get(key);
        }
        // Return null if persistence service not ready
        return null;
      };
    }
    // For 'set' method, return a safe wrapper function  
    if(prop === 'set') {
      return function(key, value) {
        // Try window.persistence first (the service instance)
        if(window.persistence && typeof window.persistence.set === 'function') {
          return window.persistence.set(key, value);
        }
        // Do nothing if persistence service not ready
        return undefined;
      };
    }
    // For all other properties, check window.persistence first, then fall back to target
    if(window.persistence && prop in window.persistence) {
      var val = window.persistence[prop];
      // If it's a function, bind it to window.persistence
      if(typeof val === 'function') {
        return val.bind(window.persistence);
      }
      return val;
    }
    // Fall back to the class/target for static properties and methods
    return target[prop];
  }
});

persistence.allowInvalidTokenLocalFallback = function(err, type, id, still_online) {
  if(!(err && (err.invalid_token || (err.result && err.result.invalid_token)))) {
    return null;
  }
  if(!still_online) { return true; }
  var modelName = type && type.modelName;
  return !(modelName === 'user' && (id === 'self' || id === 'me'));
};

// The module-level 30 s online poller above (search utilOnlineCheckInterval) runs on wall-clock
// time for the life of the page and writes `online` on the live service. Tests put persistence
// offline on purpose; a tick landing mid-test flipped it back online and a local-only save went to
// the server (the wandering "condition failed" flake, task log 2026-10-05_ci-test-stalls.md). The
// test harness stops it before each test (tests/helpers/jasmine.js). A bare `var` here keeps the
// value assigned when the module loaded; it is not reset.
var utilOnlineCheckInterval;
export function stopUtilOnlineCheck() {
  if (utilOnlineCheckInterval) {
    clearInterval(utilOnlineCheckInterval);
    utilOnlineCheckInterval = null;
  }
}
export function isUtilOnlineCheckRunning() {
  return !!utilOnlineCheckInterval;
}

export default persistenceProxy;
// Placed last so the import does not shift the ESLint baseline rows above. Imports are hoisted.
import boardRevocation from './board_revocation';
import { keep_queued_keys, replay_save_options, store_updated_record } from './preference_save'; import { has_command, in_turn, store_user_row, replay_supervisor_commands } from './queued_supervisor_command';
import offlineSyncSeeds from './offline_sync_seeds';
import { queue_eventual_store, supersede_queued } from './eventual_store_queue'; import { keep_opened_board } from './sync_board_wait';
import { is_permanent_upload_url } from './permanent_upload';
import { on_uploads_cdn, is_web_page } from './direct_fetch';
import { is_stale_item, drop_stale_head } from './url_store_queue';
import { find_limits, board_transport_options, join_download, late_deps, store_late_board, device_copy_to_keep, copy_mark } from './board_download'; import { record_sync_log } from './sync_log_store'; import { note_board_written } from './sync_rollup'; import { request_identity } from './request_identity'; // at the end so no baselined lint row shifts (see .eslint-todo)
import { token as counters_token, note_failure as counters_note_failure, board_fetched as counters_board_fetched } from './sync_counters'; // item 0.1

/* An offline save of a board loaded by its address (record id '<user>/<key>', numeric id in
   _actual_id; serializers/application.js keeps the address on saves, #1399) is stored under the
   numeric id. The sync replays it by that id and the response overwrites the same row, so the
   change is not left marked `changed` under the address and replayed on every later sync.
   Lookups by address still find it through the board store's `key` index (utils/dbman.js). */
function offline_row_by_board_id(model_name, record) {
  var row = model_name === 'board' && record && record.board;
  if(row && row._actual_id && /\//.test(String(row.id)) && !/^tmp/.test(String(row.id))) {
    row.id = row._actual_id;
  }
}
export { offline_row_by_board_id }; // for tests/unit/serializers/board-key-save-test.js
import { register_eventual_owner, track_eventual_write } from './sync_write_drain'; // a sync's result waits for this module's queued writes too (#1341)
import { note_failed_write } from './storage_failures'; // the failure branch of store counts a failed write (#1341)
register_eventual_owner(persistence); // the module-local instance the Ember Data adapter's findRecord queues on (utils/sync_write_drain.js)
