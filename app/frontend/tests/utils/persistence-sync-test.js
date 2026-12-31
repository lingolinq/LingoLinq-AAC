import {
  describe,
  it,
  xit,
  expect,
  beforeEach,
  afterEach,
  waitsFor,
  runs,
  stub, retryLoopTesting
} from 'frontend/tests/helpers/jasmine';
import { queryLog, db_wait, fake_dbman } from 'frontend/tests/helpers/ember_helper';
import RSVP from 'rsvp';
import EmberObject from '@ember/object';
import persistence from '../../utils/persistence';
import speecher from '../../utils/speecher';
import lingoLinqExtras from '../../utils/extras';
import app_state from '../../utils/app_state';
import modal from '../../utils/modal';
import stashes from '../../utils/_stashes';
import editManager from '../../utils/edit_manager';
import capabilities from '../../utils/capabilities';
import contentGrabbers from '../../utils/content_grabbers';
import LingoLinq from '../../app';
import { run as emberRun, later, cancel as runCancel } from '@ember/runloop';
import { persistenceTarget } from '../helpers/persistence-stub'; import { pick_device_boards } from '../../utils/offline_board_list'; // the offline list reads the sync log (contract tests below)
import {
  syncSettled,
  cancelSyncTailWork,
  waitUntil,
  primeSyncBoardHarness,
  enableRealSyncBoards,
  cacheRealSyncBoards,
  unloadSyncStoreRecords,
  stubSoundTranscriptionCheck,
  clearLocalSyncDb
} from '../helpers/sync-test-cleanup';

function logById(logs, id) {
  return logs.find(function(l) { return l.id === id; });
}

function stubOnPersistence(method, replacement) {
  stub(persistence, method, replacement);
  var target = persistenceTarget();
  if (target && target !== persistence) {
    stub(target, method, replacement);
  }
}

function chainPersistenceAjax(overrideFn) {
  var target = persistenceTarget();
  var priorAjax = (target && typeof target.ajax === 'function') ? target.ajax : persistence.ajax;
  stubOnPersistence('ajax', function(url, opts) {
    if (typeof url !== 'string') {
      return priorAjax.apply(this, arguments);
    }
    var custom = overrideFn.apply(this, arguments);
    if (custom !== undefined) {
      return custom;
    }
    return priorAjax.apply(this, arguments);
  });
}

function cacheStoredUrl(url) {
  persistence.url_cache = persistence.url_cache || {};
  persistence.url_uncache = persistence.url_uncache || {};
  var target = persistenceTarget();
  if (target) {
    target.url_cache = target.url_cache || {};
    target.url_uncache = target.url_uncache || {};
  }
  var key = (target && target.normalize_url) ? target.normalize_url(url) : url;
  persistence.url_cache[key] = url;
  persistence.url_uncache[key] = false;
  if (target && target.url_cache) {
    target.url_cache[key] = url;
    target.url_uncache[key] = false;
  }
  if (key !== url) {
    persistence.url_cache[url] = url;
    persistence.url_uncache[url] = false;
    if (target && target.url_cache) {
      target.url_cache[url] = url;
      target.url_uncache[url] = false;
    }
  }
}

function resetSyncTestCaches() {
  persistence.url_cache = {};
  persistence.url_uncache = {};
  var target = persistenceTarget();
  if (target) {
    target.url_cache = {};
    target.url_uncache = {};
  }
}

var localPersistStores = ['settings', 'board', 'image', 'dataCache', 'sound', 'deletion'];

var syncFixtureImageUrls = {
  '1': 'http://www.example.com/pic1.png',
  '2': 'http://www.example.com/pic2.png'
};

function primeSyncUrlCache(urls) {
  persistence.url_cache = Object.assign({
    'http://example.com/board.png': 'data:image/png;base64,bbb'
  }, urls || {}, persistence.url_cache || {});
  persistence.url_uncache = persistence.url_uncache || {};
  var cacheTarget = persistenceTarget();
  if (cacheTarget) {
    cacheTarget.url_cache = persistence.url_cache;
    cacheTarget.url_uncache = persistence.url_uncache;
  }
}

function seedBoardInStore(board, opts) {
  opts = opts || {};
  var attrs = Object.assign({}, board, {
    current_revision: board.current_revision || board.full_set_revision
  });
  if (opts.fresh) {
    attrs.retrieved = (new Date()).getTime();
  }
  if (LingoLinq.store.peekRecord('board', attrs.id)) {
    return;
  }
  LingoLinq.store.push({ data: { type: 'board', id: attrs.id, attributes: attrs } });
}

function seedBoardsInStore(boards, opts) {
  boards.forEach(function(b) { seedBoardInStore(b, opts); });
}

function refreshBoardsInStore(boards, opts) {
  boards.forEach(function(board) {
    var attrs = Object.assign({}, board, {
      current_revision: board.current_revision || board.full_set_revision
    });
    if (opts && opts.fresh) {
      attrs.retrieved = (new Date()).getTime();
    }
    var existing = LingoLinq.store.peekRecord('board', board.id);
    if (existing) {
      try {
        LingoLinq.store.unloadRecord(existing);
      } catch (e) { /* already gone */ }
    }
    LingoLinq.store.push({ data: { type: 'board', id: attrs.id, attributes: attrs } });
  });
}

// Track reloads at the PROTOTYPE level, keyed by id -- not per record instance.
//
// Sync unloads and re-pushes board records mid-traversal (refreshBoardsInStore above,
// store.push in sync_boards), and Ember Data hands back a NEW instance each time. A stub
// installed on the instance that existed at setup time is silently discarded when that
// happens, so the board's real reload() runs and is never recorded: the reload genuinely
// occurred, but the assertion sees a missing key. That is an untracked-observation bug in
// the harness, not a missing reload in the code under test.
//
// Boards that are not being tracked still get their real reload(), so behaviour is unchanged
// for everything outside `boards`.
function stubBoardReloadTracking(boards, reloadsObj) {
  var tracked = {};
  boards.forEach(function(board) {
    tracked[String(board.id)] = true;
  });
  if (!LingoLinq.Board || !LingoLinq.Board.prototype || !LingoLinq.Board.prototype.reload) {
    return;
  }
  var origReload = LingoLinq.Board.prototype.reload;
  stub(LingoLinq.Board.prototype, 'reload', function() {
    var id = null;
    try {
      id = this && typeof this.get === 'function' ? String(this.get('id')) : null;
    } catch (e) {
      id = null;
    }
    if (id && tracked[id]) {
      reloadsObj[id] = true;
      return RSVP.resolve(this);
    }
    return origReload.apply(this, arguments);
  });
}

function localStorageImageEntry(img) {
  return {
    data: {
      id: img.id,
      raw: { id: img.id, url: img.url }
    }
  };
}

function primeLocalSyncStorage(imageSpecs) {
  stub(lingoLinqExtras.storage, 'store', function(store, record, key) {
    if (localPersistStores.indexOf(store) >= 0) {
      return capabilities.invoke({
        type: 'lingoLinqExtras',
        method: 'storage_store',
        options: { store: store, record: record }
      });
    }
    return RSVP.resolve(record);
  });
  stub(lingoLinqExtras.storage, 'find_all', function(store, ids) {
    if (store === 'image') {
      return RSVP.resolve((imageSpecs || []).map(localStorageImageEntry));
    }
    if (store === 'sound') {
      return RSVP.resolve([]);
    }
    return capabilities.invoke({
      type: 'lingoLinqExtras',
      method: 'storage_find_all',
      options: { store: store, ids: ids }
    });
  });
}

function ensureBoardAbsentFromLocalDb(boardId) {
  var repo = capabilities.dbman && capabilities.dbman.repo;
  if (repo && repo.board) {
    repo.board = repo.board.filter(function(r) {
      return String(r.id) !== String(boardId);
    });
  }
  if (LingoLinq.store && LingoLinq.store.peekRecord) {
    var peeked = LingoLinq.store.peekRecord('board', boardId);
    if (peeked) {
      try {
        LingoLinq.store.unloadRecord(peeked);
      } catch (e) { /* already gone */ }
    }
  }
}

function primeBoardCacheSyncHarness() {
  cancelSyncTailWork();
  unloadSyncStoreRecords();
  clearLocalSyncDb();
  resetSyncTestCaches();
  if (typeof app_state.set === 'function') {
    app_state.set('refresh_stamp', null);
    app_state.set('short_refresh_stamp', null);
    app_state.set('medium_refresh_stamp', null);
  }
  persistence.set('sync_log', null);
  persistence.set('sync_progress', null);
  persistence.set('sync_status', null);
  persistence.known_missing = {};
  LingoLinq.sync_testing_real_boards = false;
  var target = persistenceTarget();
  if (target && target.set) {
    target.set('sync_progress', null);
    target.set('sync_status', null);
    target.set('online', true);
  }
  persistence.set('online', true);
  chainPersistenceAjax(function(url, opts) {
    if (url.match(/\/boards\?ids=/)) {
      return RSVP.reject({});
    }
  });
}

function primeBoardRevisionsSyncHarness(onBoardSyncComplete) {
  cancelSyncTailWork();
  unloadSyncStoreRecords();
  clearLocalSyncDb();
  resetSyncTestCaches();
  if (typeof app_state.set === 'function') {
    app_state.set('refresh_stamp', null);
    app_state.set('short_refresh_stamp', null);
    app_state.set('medium_refresh_stamp', null);
  }
  persistence.set('sync_progress', null);
  persistence.set('sync_status', null);
  persistence.known_missing = {};
  enableRealSyncBoards(stubOnPersistence, onBoardSyncComplete);
  chainPersistenceAjax(function(url, opts) {
    if (url.match(/\/boards\?ids=/)) {
      return RSVP.reject({});
    }
  });
}

function boardAjaxGetResponse(boardId, boardKey, boardName) {
  return { board: {
    id: String(boardId),
    key: boardKey,
    name: boardName,
    permissions: { view: true, edit: true }
  }};
}

function primeSuperviseeSyncHarness() {
  cancelSyncTailWork();
  unloadSyncStoreRecords();
  clearLocalSyncDb();
  resetSyncTestCaches();
  persistence.set('sync_log', null);
  persistence.set('sync_progress', null);
  persistence.set('sync_status', null);
  LingoLinq.all_wait = true;
  LingoLinq.sync_testing_real_boards = false;
  var target = persistenceTarget();
  if (target && target.set) {
    target.set('sync_progress', null);
    target.set('sync_status', null);
    target.set('online', true);
  }
  persistence.set('online', true);
  primeSyncBoardHarness(stubOnPersistence);
  stubOnPersistence('sync_tags', function() { return RSVP.resolve(); });
  stubOnPersistence('sync_contacts', function() { return RSVP.resolve(); });
  stubOnPersistence('sync_logs', function() { return RSVP.resolve(); });
  stub(persistence, 'sync_tags', function() { return RSVP.resolve(); });
  stub(persistence, 'sync_contacts', function() { return RSVP.resolve(); });
  stubOnPersistence('find_changed', function() { return RSVP.resolve([]); });
  primeSyncUrlCache({
    'http://example.com/board.png': 'data:image/png;base64,bbb'
  });
}

function stubSuperviseeWarnings(warnings) {
  var capture = function(message) {
    warnings.push(message);
  };
  stub(modal, 'warning', capture);
  stub(modal, 'flash', function(text, type) {
    if (type === 'warning') {
      capture(text);
    }
  });
}

function primeFindChangedSyncHarness(userId, findChangedFn, opts) {
  opts = opts || {};
  cancelSyncTailWork();
  if (!opts.keepStore) {
    unloadSyncStoreRecords();
    clearLocalSyncDb();
  }
  persistence.set('sync_log', null);
  persistence.set('sync_progress', null);
  persistence.set('sync_status', null);
  LingoLinq.all_wait = true;
  queryLog.real_lookup = true;
  if (typeof app_state.set === 'function') {
    app_state.set('refresh_stamp', null);
    app_state.set('short_refresh_stamp', null);
    app_state.set('medium_refresh_stamp', null);
  }
  primeLocalSyncStorage([]);
  window.persistence = persistenceTarget() || persistence;
  var persistTarget = persistenceTarget();
  stubOnPersistence('find_changed', findChangedFn || function() {
    return lingoLinqExtras.storage.find_changed();
  });
  stubOnPersistence('sync_boards', function() {
    return RSVP.resolve({});
  });
  if (userId) {
    var userIdStr = String(userId);
    var prevFindRecord = LingoLinq.store.findRecord.bind(LingoLinq.store);
    stub(LingoLinq.store, 'findRecord', function(type, id) {
      return prevFindRecord.apply(this, arguments).then(function(rec) {
        if (type === 'user' && String(id) === userIdStr && rec && rec.reload) {
          stub(rec, 'reload', function() { return RSVP.resolve(rec); });
        }
        return rec;
      });
    });
  }
  return persistTarget;
}

function setSyncOnline(online, persistTarget) {
  persistence.set('online', online);
  if (persistTarget) {
    persistTarget.set('online', online);
  }
}

function finishFindChangedSyncTest() {
  cancelSyncTailWork();
  persistence.set('sync_progress', null);
  persistence.set('sync_status', null);
  unloadSyncStoreRecords();
  clearLocalSyncDb();
  resetSyncTestCaches();
  if (typeof app_state.set === 'function') {
    app_state.set('refresh_stamp', null);
    app_state.set('short_refresh_stamp', null);
    app_state.set('medium_refresh_stamp', null);
  }
  var target = persistenceTarget();
  if (target) {
    target.removals = [];
  }
  persistence.removals = [];
}

function waitForBoardsStored(boardIds) {
  return new RSVP.Promise(function(resolve, reject) {
    var attempts = 0;
    var tryFind = function() {
      RSVP.all_wait(boardIds.map(function(id) {
        return persistence.find('board', id);
      })).then(function() {
        resolve();
      }, function(err) {
        attempts++;
        if (attempts < 50) {
          setTimeout(tryFind, 50);
        } else {
          reject(err);
        }
      });
    };
    tryFind();
  });
}

function syncDoneWait() {
  if (persistence.get('sync_status') === 'syncing') {
    return false;
  }
  return syncSettled();
}

// Wait until the sync() promise flagged done AND harness async (board threads,
// url queue, eventual_store) has drained — prevents assert/cleanup racing the
// real sync_boards traversal that can finish after the sync() promise resolves.
function waitForSyncDoneAndSettled(doneFlag) {
  return !!(doneFlag && syncSettled());
}

function expectMissingLocalRecord(type, id) {
  return new RSVP.Promise(function(resolve) {
    var settled = false;
    var finish = function() {
      if (!settled) {
        settled = true;
        resolve(null);
      }
    };
    persistence.find(type, id).then(finish, finish);
    setTimeout(finish, 2000);
  });
}

function waitForBoardRaw(boardId, predicate, maxAttempts) {
  predicate = predicate || function(raw) {
    return raw && raw.buttons && raw.buttons[0];
  };
  maxAttempts = maxAttempts || (LingoLinq.sync_testing ? 240 : 40);
  return new RSVP.Promise(function(resolve, reject) {
    var attempts = 0;
    var boardRecordToRaw = function(record) {
      if (!record) {
        return null;
      }
      return {
        id: record.get('id'),
        key: record.get('key'),
        buttons: record.get('buttons'),
        grid: record.get('grid')
      };
    };
    var tryFind = function() {
      var handleRaw = function(raw) {
        if (predicate(raw)) {
          resolve(raw);
        } else if (attempts < maxAttempts) {
          attempts++;
          setTimeout(tryFind, 50);
        } else {
          reject(new Error('board ' + boardId + ' never reached expected state'));
        }
      };
      var peeked = LingoLinq.store && LingoLinq.store.peekRecord ?
        LingoLinq.store.peekRecord('board', String(boardId)) : null;
      if (peeked) {
        handleRaw(boardRecordToRaw(peeked));
        return;
      }
      if (LingoLinq.store && LingoLinq.store.findRecord) {
        LingoLinq.store.findRecord('board', String(boardId)).then(function(record) {
          handleRaw(boardRecordToRaw(record));
        }, function() {
          persistence.find('board', boardId).then(function(res) {
            handleRaw(res && res.raw);
          }, function() {
            lingoLinqExtras.storage.find('board', String(boardId)).then(function(res) {
              handleRaw(res && res.raw);
            }, function() {
              if (attempts < maxAttempts) {
                attempts++;
                setTimeout(tryFind, 50);
              } else {
                reject(new Error('board ' + boardId + ' not found'));
              }
            });
          });
        });
        return;
      }
      persistence.find('board', boardId).then(function(res) {
        handleRaw(res && res.raw);
      }, function() {
        lingoLinqExtras.storage.find('board', String(boardId)).then(function(res) {
          handleRaw(res && res.raw);
        }, function() {
          if (attempts < maxAttempts) {
            attempts++;
            setTimeout(tryFind, 50);
          } else {
            reject(new Error('board ' + boardId + ' not found'));
          }
        });
      });
    };
    tryFind();
  });
}

function boardHasPermanentButtonLinks(raw) {
  if (!raw || !raw.buttons || !raw.buttons[0]) {
    return false;
  }
  var btn = raw.buttons[0];
  return btn.image_id && !String(btn.image_id).match(/^tmp_/) &&
    btn.sound_id && !String(btn.sound_id).match(/^tmp_/) &&
    btn.load_board && btn.load_board.id && !String(btn.load_board.id).match(/^tmp_/);
}

function readSettingsAfterSync(key) {
  return new RSVP.Promise(function(resolve, reject) {
    var attempts = 0;
    var tryFind = function() {
      persistence.find('settings', key).then(function(res) {
        resolve(res);
      }, function(err) {
        attempts++;
        if (attempts < 25) {
          setTimeout(tryFind, 40);
        } else {
          reject(err);
        }
      });
    };
    tryFind();
  });
}

function stubStoreUrl(fn) {
  var wrap = function(url, type) {
    var ret = fn.apply(this, arguments);
    var finish = function(res) {
      if (url) {
        cacheStoredUrl(url);
      }
      return res;
    };
    if (ret && typeof ret.then === 'function') {
      return ret.then(finish);
    }
    return finish(ret);
  };
  stubOnPersistence('store_url', wrap);
  stubOnPersistence('store_url_now', wrap);
  stub(persistence, 'store_url', wrap);
  stub(persistence, 'store_url_now', wrap);
}

function requiredUrlsStored(stores, urls) {
  return urls.every(function(u) { return stores.indexOf(u) >= 0; });
}

function ensureUserReload(user) {
  if (!user || typeof user.get !== 'function') {
    return user;
  }
  var origReload = (typeof user.reload === 'function') ? user.reload.bind(user) : null;
  user.reload = function() {
    if (!origReload) {
      return RSVP.resolve(user);
    }
    return new RSVP.Promise(function(resolve) {
      var finished = false;
      origReload().then(function(reloaded) {
        finished = true;
        resolve(reloaded || user);
      }, function() {
        finished = true;
        resolve(user);
      });
      setTimeout(function() {
        if (!finished) {
          resolve(user);
        }
      }, 250);
    });
  };
  return user;
}

function primeSyncHarness() {
  lingoLinqExtras.set('ready', true);
  window.lingoLinqExtras = lingoLinqExtras;
  LingoLinq.sync_testing = true;
  LingoLinq.all_wait = true;
  if (!capabilities.db) {
    capabilities.db = {};
  }
  if (LingoLinq.session) {
    stub(LingoLinq.session, 'check_token', function() { });
  }
  stub(modal, 'error', function() { });
  stubSoundTranscriptionCheck();
  if (capabilities.storage) {
    if (capabilities.storage.list_files) {
      stub(capabilities.storage, 'list_files', function() { return RSVP.resolve([]); });
    }
    if (capabilities.storage.root_entry) {
      stub(capabilities.storage, 'root_entry', function() {
        return RSVP.resolve({
          getDirectory: function(_key, _opts, success) {
            success({
              createReader: function() {
                return { readEntries: function(cb) { cb([]); } };
              }
            });
          }
        });
      });
    }
  }
  if (lingoLinqExtras.storage && lingoLinqExtras.storage.find_all) {
    stub(lingoLinqExtras.storage, 'find_all', function() { return RSVP.resolve([]); });
  }
  if (lingoLinqExtras.storage && lingoLinqExtras.storage.store) {
    var realStorageStore = lingoLinqExtras.storage.store;
    stub(lingoLinqExtras.storage, 'store', function(store, record, key) {
      if (store === 'settings') {
        return realStorageStore.call(lingoLinqExtras.storage, store, record, key);
      }
      return RSVP.resolve(record);
    });
  }
  stubOnPersistence('sync_tags', function() { return RSVP.resolve(); });
  stubOnPersistence('sync_contacts', function() { return RSVP.resolve(); });
  stubOnPersistence('sync_logs', function() { return RSVP.resolve(); });
  if (LingoLinq.store) {
    var storeFind = LingoLinq.store.findRecord.bind(LingoLinq.store);
    stub(LingoLinq.store, 'findRecord', function(type) {
      return storeFind.apply(null, arguments).then(function(record) {
        if (type === 'user') {
          ensureUserReload(record);
        }
        return record;
      });
    });
  }
  if (LingoLinq.Board && LingoLinq.Board.refresh_data_urls) {
    stub(LingoLinq.Board, 'refresh_data_urls', function() { });
  }
  primeSyncBoardHarness(stubOnPersistence);
  var target = persistenceTarget();
  if (target) {
    target.primed = true;
    target.url_cache = {};
    target.url_uncache = {};
    if (target.eventual_store_timer) {
      try { runCancel(target.eventual_store_timer); } catch (e) { /* torn down */ }
      target.eventual_store_timer = null;
    }
    target.eventual_store = [];
  }
  persistence.primed = true;
}

describe("persistence-sync", function() {
  var app = null;
  var dbman;
  var pictureGrabber, soundGrabber;
  var dbg = function() {
    debugger;
  };
  beforeEach(function() {
    pictureGrabber = contentGrabbers.pictureGrabber;
    soundGrabber = contentGrabbers.soundGrabber;
    app = {
      register: function(key, obj, args) {
        app.registered = (key === 'lingolinq:persistence' && obj === persistence && args.singleton === true);
      },
      inject: function(component, name, key) {
        if(name === 'persistence' && key === 'lingolinq:persistence') {
          app.injections.push(component);
        }
      },
      injections: []
    };
    stashes.set('current_mode', 'default');
    app_state.set('currentBoardState', null);
    app_state.set('sessionUser', null);
    if (typeof app_state.set === 'function') {
      app_state.set('refresh_stamp', null);
      app_state.set('short_refresh_stamp', null);
      app_state.set('medium_refresh_stamp', null);
    }
    persistence.set('sync_log', null);
    persistence.set('sync_progress', null);
    persistence.set('sync_status', null);
    persistence.url_cache = {};
    persistence.url_uncache = {};
    persistence.important_ids = null;
    unloadSyncStoreRecords();
    stub(speecher, 'load_beep', function() { return RSVP.resolve({}); });
    var target = persistenceTarget();
    var pajax = target.ajax;
    stub(target, 'ajax', function(url, opts) {
      if (typeof url !== 'string') {
        return pajax.apply(this, arguments);
      }
      if(url.match(/board_revisions$/)) {
        return RSVP.resolve({});
      } else if(url.match(/\/boards\?/)) {
        return RSVP.resolve([]);
      } else if(url.match(/token_check/)) {
        return RSVP.resolve({});
      } else if(url.match(/search\/proxy/)) {
        return RSVP.resolve({
          url: (opts && opts.url) || url,
          content_type: 'image/png',
          data_uri: 'data:image/png;base64,abc'
        });
      } else {
        return pajax.apply(this, arguments);
      }
    });
    dbman = capabilities.dbman;
    capabilities.dbman = fake_dbman();
    primeSyncHarness();
    resetSyncTestCaches();
    cacheRealSyncBoards();
    if (typeof LingoLinq !== 'undefined') {
      LingoLinq.sync_testing_real_boards = false;
    }
    if (LingoLinq.Board && LingoLinq.Board.refresh_data_urls) {
      stub(LingoLinq.Board, 'refresh_data_urls', function() {});
    }
  });
  afterEach(function() {
    restoreSyncTestGlobals(); cancelSyncTailWork();
    unloadSyncStoreRecords();
    clearLocalSyncDb();
    capabilities.dbman = dbman;
    persistence.set('sync_progress', null);
    persistence.set('sync_status', null);
    persistence.url_cache = {};
    persistence.url_uncache = {};
    persistence.known_missing = {};
    persistence.important_ids = null;
    if (capabilities.dbman && capabilities.dbman.clear) {
      capabilities.dbman.clear('settings', function() {});
      capabilities.dbman.clear('deletion', function() {});
    }
    LingoLinq.all_wait = false;
    LingoLinq.sync_testing_real_boards = false;
  });

  var board = null;
  function push_board(callback) {
    db_wait(function() {
      LingoLinq.store.push({data: {type: 'board', id: '1234', attributes: {
        id: '1234',
        name: 'Best Board'
      }}});
      var record = null;
      LingoLinq.store.findRecord('board', '1234').then(function(res) {
        record = res;
      });
      var _this = this;
      waitsFor(function() { return record; });
      runs(function() {
        board = record;
        emberRun(_this, callback);
      });
    });
  }

  it("should return a promise", function() {
    db_wait(function() {
      queryLog.defineFixture({
        method: 'GET',
        type: 'user',
        response: RSVP.resolve({user: {id: '1', user_name: 'example'}}),
        id: '1'
      });
      var done = false;
      var res = persistence.sync(1);
      expect(persistence.get('sync_status')).toEqual('syncing');
      expect(res.then).not.toEqual(null);
      res.then(function() { done = true; }, function() { done = true; });
      waitsFor(function() { return done; });
      runs();
    });
  });

  it("should make sure the local db is available and error if not", function() {
    db_wait(function() {
      var error = null;
      var db = capabilities.db;
      capabilities.db = null;
      var called = false;
      var promise = new RSVP.Promise(function(resolve, reject) {
        called = true;
        resolve({user: {id: '134', user_name: 'fred'}});
      });
      queryLog.defineFixture({
        method: 'GET',
        type: 'user',
        response: promise,
        id: "134"
      });

      persistence.sync(134).then(function() {
        capabilities.db = db;
      }, function(str) {
        capabilities.db = db;
        error = str;
      });
      stub(modal, 'error', function() {});
      waitsFor(function() { return error; });
      runs(function() {
        expect(error).toEqual({error: "db not initialized"});
      });
    });
  });


  it("should try to find the specified user, which should then persist that user to the local db", function() {
    var called = false;
    var promise = new RSVP.Promise(function(resolve, reject) {
      called = true;
      resolve({user: {id: '134', user_name: 'fred'}});
    });
    queryLog.defineFixture({
      method: 'GET',
      type: 'user',
      response: promise,
      id: "134"
    });
    var done = false;
    persistence.sync(134).then(function() { done = true; }, function() { done = true; });
    waitsFor(function() { return called && done; });
    runs();
  });

  it("should call find_changed", function() {
    var called = false;
    stubOnPersistence( 'find_changed', function() {
      called = true;
      return RSVP.resolve([]);
    });
    queryLog.defineFixture({
      method: 'GET',
      type: 'user',
      response: RSVP.resolve({user: {id: '134', user_name: 'fred'}}),
      id: "134"
    });
    var done = false;
    persistence.sync(134).then(function() { done = true; }, function() { done = true; });
    waitsFor(function() { return called && done; });
    runs();
  });


  it("should save the specified user's avatar as a data-uri", function() {
    LingoLinq.all_wait = true;
    var called = false;
    stubStoreUrl( function(url, type) {
      called = (url === "http://example.com/pic.png" && type === 'image');
      return RSVP.resolve({url: "http://example.com/pic.png"});
    });
    stubOnPersistence( 'find_changed', function() { return RSVP.resolve([]); });
    queryLog.defineFixture({
      method: 'GET',
      type: 'user',
      response: RSVP.resolve({user: {id: '134', user_name: 'fred', avatar_url: 'http://example.com/pic.png'}}),
      id: "134"
    });
    var done = false;
    persistence.sync(134).then(function() { done = true; }, function() { done = true; });
    waitsFor(function() { return called && done; });
    runs();
  });

  it("should persist to the local db the list of important ids", function() {
    db_wait(function() {
      cancelSyncTailWork();
      unloadSyncStoreRecords();
      resetSyncTestCaches();
      var stores = [];
      stubStoreUrl( function(url, type) {
        stores.push(url);
        console.log(url);
        return RSVP.resolve({url: url});
      });
      stubOnPersistence( 'find_changed', function() { return RSVP.resolve([]); });

      queryLog.defineFixture({
        method: 'GET',
        type: 'user',
        response: RSVP.resolve({user: {
          id: '1340',
          user_name: 'fred',
          avatar_url: 'http://example.com/pic.png',
          preferences: {home_board: {id: '1145'}}
        }}),
        id: "1340"
      });
      queryLog.defineFixture({
        method: 'GET',
        type: 'board',
        response: RSVP.resolve({board: {
          id: '1145',
          image_url: 'http://example.com/board.png',
          buttons: [
            {id: '1', image_id: '202', sound_id: '303', load_board: {id: '1167'}}
          ],
          grid: {
            rows: 1,
            columns: 1,
            order: [['1']]
          }
        },
          image: [
            {id: '202', url: 'http://example.com/image.png'}
          ],
          sound: [
            {id: '303', url: 'http://example.com/sound.mp3'}
          ]
        }),
        id: '1145'
      });
      queryLog.defineFixture({
        method: 'GET',
        type: 'board',
        response: RSVP.resolve({board: {
          id: '1167',
          image_url: 'http://example.com/board.png',
          buttons: [
            {id: '1', image_id: '203', load_board: {id: '1145'}}
          ],
          grid: {
            rows: 1,
            columns: 1,
            order: [['1']]
          }
        },
          image: [
            {id: '203', url: 'http://example.com/image2.png'}
          ]
        }),
        id: '1167'
      });
      queryLog.defineFixture({
        method: 'GET',
        type: 'image',
        response: RSVP.resolve({image: {id: '202', url: 'http://example.com/image.png'}}),
        id: '202'
      });
      queryLog.defineFixture({
        method: 'GET',
        type: 'image',
        response: RSVP.resolve({image: {id: '203', url: 'http://example.com/image2.png'}}),
        id: '203'
      });
      queryLog.defineFixture({
        method: 'GET',
        type: 'sound',
        response: RSVP.resolve({sound: {id: '303', url: 'http://example.com/sound.mp3'}}),
        id: '303'
      });
      var ids = null;
      var syncDone = false;

      persistence.sync(1340).then(function() {
          syncDone = true;
          if (persistence.important_ids && persistence.important_ids.length >= 10) {
            ids = persistence.important_ids;
            return;
          }
          return readSettingsAfterSync('importantIds');
        }, function() {
          syncDone = true;
          if (persistence.important_ids && persistence.important_ids.length) {
            ids = persistence.important_ids;
          }
        }).then(function(res) {
          if ((!ids || ids.length < 10) && res && res.ids) {
            ids = res.ids;
          } else if ((!ids || ids.length < 10) && res && res.raw && res.raw.ids) {
            ids = res.raw.ids;
          }
        }, function() {
          if (persistence.important_ids && persistence.important_ids.length) {
            ids = persistence.important_ids;
          }
        });
      // `important_ids` is set on whichever persistence instance ran the sync. Reading it via
      // the imported `persistence` proxy forwards to `window.persistence`
      // (utils/persistence.js:4588), which in a FULL-SUITE run can be a different or
      // torn-down service instance than the one that synced -- so this wait could never
      // become true and burned the full 15s. (This test passes in module isolation and only
      // times out in the full suite, which is what pointed here.) Poll the resolved target too.
      waitsFor(function() {
        var target = persistenceTarget();
        return waitForSyncDoneAndSettled(syncDone) && (
          (ids && ids.length >= 10) ||
          (persistence.important_ids && persistence.important_ids.length >= 10) ||
          (target && target.important_ids && target.important_ids.length >= 10)
        );
      });
      runs(function() {
        if (!ids || ids.length < 10) {
          var target = persistenceTarget();
          ids = persistence.important_ids;
          if ((!ids || ids.length < 10) && target && target.important_ids) {
            ids = target.important_ids;
          }
        }
        expect(ids.length >= 10).toEqual(true);
        expect(ids.find(function(u) { return u === 'user_1340'; })).not.toEqual(null);
        expect(ids.find(function(u) { return u === 'dataCache_http://example.com/pic.png'; })).not.toEqual(null);
        expect(ids.find(function(u) { return u === 'image_202'; })).not.toEqual(null);
        expect(ids.find(function(u) { return u === 'dataCache_http://example.com/image.png'; })).not.toEqual(null);
        expect(ids.find(function(u) { return u === 'sound_303'; })).not.toEqual(null);
        expect(ids.find(function(u) { return u === 'dataCache_http://example.com/sound.mp3'; })).not.toEqual(null);
        expect(ids.find(function(u) { return u === 'board_1167'; })).not.toEqual(null);
        expect(ids.find(function(u) { return u === 'dataCache_http://example.com/image2.png'; })).not.toEqual(null);
        expect(ids.find(function(u) { return u === 'board_1145'; })).not.toEqual(null);
        expect(ids.find(function(u) { return u === 'dataCache_http://example.com/pic.png'; })).not.toEqual(null);
      });
    });
  });

  it("should traverse all the user's boards, saving their icons and buttons and sounds", function() {
    var stores = [];
    stubStoreUrl( function(url, type) {
      stores.push(url);
      return RSVP.resolve({url: url});
    });
    stubOnPersistence( 'find_changed', function() { return RSVP.resolve([]); });
    queryLog.defineFixture({
      method: 'GET',
      type: 'user',
      response: RSVP.resolve({user: {
        id: '134',
        user_name: 'fred',
        avatar_url: 'http://example.com/pic.png',
        preferences: {home_board: {id: '145'}}
      }}),
      id: "134"
    });
    queryLog.defineFixture({
      method: 'GET',
      type: 'board',
      response: RSVP.resolve({board: {
        id: '145',
        image_url: 'http://example.com/board.png',
        buttons: [
          {id: '1', image_id: '2', sound_id: '3', load_board: {id: '167'}}
        ],
        grid: { rows: 1, columns: 1, order: [['1']] }
      },
        image: [{id: '2', url: 'http://example.com/image.png'}],
        sound: [{id: '3', url: 'http://example.com/sound.mp3', transcription: 'beep', created: '2010-01-01'}]
      }),
      id: '145'
    });
    queryLog.defineFixture({
      method: 'GET',
      type: 'board',
      response: RSVP.resolve({board: {
        id: '167',
        image_url: 'http://example.com/board.png',
        buttons: [{id: '1', image_id: '22'}],
        grid: { rows: 1, columns: 1, order: [['1']] }
      },
        image: [{id: '22', url: 'http://example.com/image2.png'}]
      }),
      id: '167'
    });
    queryLog.defineFixture({
      method: 'GET',
      type: 'image',
      response: RSVP.resolve({image: {id: '2', url: 'http://example.com/image.png'}}),
      id: '2'
    });
    queryLog.defineFixture({
      method: 'GET',
      type: 'image',
      response: RSVP.resolve({image: {id: '22', url: 'http://example.com/image2.png'}}),
      id: '22'
    });
    queryLog.defineFixture({
      method: 'GET',
      type: 'sound',
      response: RSVP.resolve({sound: {id: '3', url: 'http://example.com/sound.mp3', transcription: 'beep', created: '2010-01-01'}}),
      id: '3'
    });
    var requiredUrls = [
      'http://example.com/pic.png',
      'http://example.com/board.png',
      'http://example.com/image.png',
      'http://example.com/sound.mp3',
      'http://example.com/image2.png'
    ];
    var syncFinished = false;
    persistence.sync(134).then(function() { syncFinished = true; }, function() { syncFinished = true; });
    waitsFor(function() {
      var status = persistence.get('sync_status');
      return syncFinished && status !== 'syncing' && status !== null;
    });
    runs(function() {
      requiredUrls.forEach(function(url) {
        expect(stores.indexOf(url)).toBeGreaterThan(-1);
      });
      cancelSyncTailWork();
      unloadSyncStoreRecords();
    });
  });

  it("should not get stuck in a circular reference for board links", function() {
    cancelSyncTailWork();
    unloadSyncStoreRecords();
    var stores = [];
    stubStoreUrl( function(url, type) {
      stores.push(url);
      return RSVP.resolve({url: url});
    });
    stubOnPersistence( 'find_changed', function() { return RSVP.resolve([]); });
    queryLog.defineFixture({
      method: 'GET',
      type: 'user',
      response: RSVP.resolve({user: {
        id: '134',
        user_name: 'fred',
        avatar_url: 'http://example.com/pic.png',
        preferences: {home_board: {id: '145'}}
      }}),
      id: "134"
    });
    queryLog.defineFixture({
      method: 'GET',
      type: 'board',
      response: RSVP.resolve({board: {
        id: '145',
        image_url: 'http://example.com/board.png',
        buttons: [
          {id: '1', image_id: '2', sound_id: '3', load_board: {id: '167'}}
        ],
        grid: {
          rows: 1,
          columns: 1,
          order: [['1']]
        }
      },
        image: [
          {id: '2', url: 'http://example.com/image.png'}
        ],
        sound: [
          {id: '3', url: 'http://example.com/sound.mp3', transcription: 'beep', created: '2010-01-01'}
        ]
      }),
      id: '145'
    });
    queryLog.defineFixture({
      method: 'GET',
      type: 'board',
      response: RSVP.resolve({board: {
        id: '167',
        image_url: 'http://example.com/board.png',
        buttons: [
          {id: '1', image_id: '22', load_board: {id: '145'}}
        ],
        grid: {
          rows: 1,
          columns: 1,
          order: [['1']]
        }
      },
        image: [
          {id: '22', url: 'http://example.com/image2.png'}
        ]
      }),
      id: '167'
    });
    queryLog.defineFixture({
      method: 'GET',
      type: 'image',
      response: RSVP.resolve({image: {id: '2', url: 'http://example.com/image.png'}}),
      id: '2'
    });
    queryLog.defineFixture({
      method: 'GET',
      type: 'image',
      response: RSVP.resolve({image: {id: '22', url: 'http://example.com/image2.png'}}),
      id: '22'
    });
    queryLog.defineFixture({
      method: 'GET',
      type: 'sound',
      response: RSVP.resolve({sound: {id: '3', url: 'http://example.com/sound.mp3', transcription: 'beep', created: '2010-01-01'}}),
      id: '3'
    });
    var requiredUrls = [
      'http://example.com/pic.png',
      'http://example.com/board.png',
      'http://example.com/image.png',
      'http://example.com/sound.mp3',
      'http://example.com/image2.png'
    ];
    var syncFinished = false;
    persistence.sync(134).then(function() { syncFinished = true; }, function() { syncFinished = true; });
    waitsFor(function() {
      var status = persistence.get('sync_status');
      return syncFinished && status !== 'syncing' && status !== null;
    });
    runs(function() {
      requiredUrls.forEach(function(url) {
        expect(stores.indexOf(url)).toBeGreaterThan(-1);
      });
      cancelSyncTailWork();
      unloadSyncStoreRecords();
    });
  });

  it("should persist to the local db the timestamp of the last sync", function() {
    db_wait(function() {
      cancelSyncTailWork();
      persistence.set('sync_progress', null);
      persistence.set('sync_status', null);
      unloadSyncStoreRecords();
      resetSyncTestCaches();
      stubStoreUrl( function(url, type) {
        console.log(url);
        return RSVP.resolve({url: url});
      });
      stubOnPersistence( 'find_changed', function() { return RSVP.resolve([]); });
      queryLog.defineFixture({
        method: 'GET',
        type: 'user',
        response: RSVP.resolve({user: {
          id: '1340',
          user_name: 'fred',
          avatar_url: 'http://example.com/pic.png',
          preferences: {home_board: {id: '1145'}}
        }}),
        id: "1340"
      });
      queryLog.defineFixture({
        method: 'GET',
        type: 'board',
        response: RSVP.resolve({board: {
          id: '1145',
          image_url: 'http://example.com/board.png',
          buttons: [
            {id: '1', image_id: '202', sound_id: '303', load_board: {id: '1167'}}
          ],
          grid: {
            rows: 1,
            columns: 1,
            order: [['1']]
          }
        },
          image: [
            {id: '202', url: 'http://example.com/image.png'}
          ],
          sound: [
            {id: '303', url: 'http://example.com/sound.mp3'}
          ]
        }),
        id: '1145'
      });
      queryLog.defineFixture({
        method: 'GET',
        type: 'board',
        response: RSVP.resolve({board: {
          id: '1167',
          image_url: 'http://example.com/board.png',
          buttons: [
            {id: '1', image_id: '203', load_board: {id: '1145'}}
          ],
          grid: {
            rows: 1,
            columns: 1,
            order: [['1']]
          }
        },
          image: [
            {id: '203', url: 'http://example.com/image2.png'}
          ]
        }),
        id: '1167'
      });
      queryLog.defineFixture({
        method: 'GET',
        type: 'image',
        response: RSVP.resolve({image: {id: '202', url: 'http://example.com/image.png'}}),
        id: '202'
      });
      queryLog.defineFixture({
        method: 'GET',
        type: 'image',
        response: RSVP.resolve({image: {id: '203', url: 'http://example.com/image2.png'}}),
        id: '203'
      });
      queryLog.defineFixture({
        method: 'GET',
        type: 'sound',
        response: RSVP.resolve({sound: {id: '303', url: 'http://example.com/sound.mp3'}}),
        id: '303'
      });
      var stamp = null;
      var done = false;
      var ts = (new Date()).getTime() / 1000;
      persistence.sync(1340).then(function() {
        var lastSyncAt = persistence.get('last_sync_at');
        if (lastSyncAt && lastSyncAt > (ts - 3)) {
          stamp = lastSyncAt;
          return;
        }
        return readSettingsAfterSync('lastSync');
      }, function() {
        stamp = persistence.get('last_sync_at');
      }).then(function(res) {
        if (!stamp && res) {
          stamp = res.last_sync || (res.raw && res.raw.last_sync);
        }
      }, function() {
        stamp = stamp || persistence.get('last_sync_at');
      }).then(function() {
        done = true;
      });
      waitsFor(function() { return done && stamp && stamp > (ts - 3); });
      runs(function() {
        expect(stamp > (ts - 3)).toEqual(true);
      });
    });
  });

   it("should resolve on completion", function() {
    db_wait(function() {
      var stores = [];
      stubStoreUrl( function(url, type) {
        stores.push(url);
        console.log(url);
        return RSVP.resolve({url: url});
      });
      stubOnPersistence( 'find_changed', function() { return RSVP.resolve([]); });
      queryLog.defineFixture({
        method: 'GET',
        type: 'user',
        response: RSVP.resolve({user: {
          id: '1340',
          user_name: 'fred',
          avatar_url: 'http://example.com/pic.png',
          preferences: {home_board: {id: '145'}}
        }}),
        id: "1340"
      });
      queryLog.defineFixture({
        method: 'GET',
        type: 'board',
        response: RSVP.resolve({board: {
          id: '145',
          image_url: 'http://example.com/board.png',
          buttons: [
            {id: '1', image_id: '2', sound_id: '3', load_board: {id: '167'}}
          ],
          grid: {
            rows: 1,
            columns: 1,
            order: [['1']]
          }
        },
          image: [
            {id: '2', url: 'http://example.com/image.png'}
          ],
          sound: [
            {id: '3', url: 'http://example.com/sound.mp3'}
          ]
        }),
        id: '145'
      });
      queryLog.defineFixture({
        method: 'GET',
        type: 'board',
        response: RSVP.resolve({board: {
          id: '167',
          image_url: 'http://example.com/board.png',
          buttons: [
            {id: '1', image_id: '2', load_board: {id: '178'}}
          ],
          grid: {
            rows: 1,
            columns: 1,
            order: [['1']]
          }
        },
          image: [
            {id: '2', url: 'http://example.com/image2.png'}
          ]
        }),
        id: '167'
      });
      queryLog.defineFixture({
        method: 'GET',
        type: 'board',
        response: RSVP.resolve({board: {
          id: '178',
          image_url: 'http://example.com/board.png',
          buttons: [
            {id: '1', image_id: '2', load_board: {id: '178'}}
          ],
          grid: {
            rows: 1,
            columns: 1,
            order: [['1']]
          }
        },
          image: [
            {id: '2', url: 'http://example.com/image2.png'}
          ]
        }),
        id: '178'
      });
      var done = false;
      persistence.sync(1340).then(function() {
        done = true;
      }, function() { done = true; });
      waitsFor(function() { return done; });
      runs();
    });
  });

 it("should resolve on completion, retrieving all boards", function() {
    db_wait(function() {
      cancelSyncTailWork();
      unloadSyncStoreRecords();
      clearLocalSyncDb();
      resetSyncTestCaches();
      persistence.set('sync_progress', null);
      persistence.set('sync_status', null);
      persistence.known_missing = {};
      var tailDone = false;
      enableRealSyncBoards(stubOnPersistence, function() { tailDone = true; });
      LingoLinq.all_wait = true;
      window.persistence = persistenceTarget() || persistence;
      if (typeof app_state.set === 'function') {
        app_state.set('refresh_stamp', null);
        app_state.set('short_refresh_stamp', null);
        app_state.set('medium_refresh_stamp', null);
      }
      var stores = [];
      stubStoreUrl( function(url, type) {
        stores.push(url);
        console.log(url);
        return RSVP.resolve({url: url});
      });
      stubOnPersistence( 'find_changed', function() { return RSVP.resolve([]); });
      queryLog.defineFixture({
        method: 'GET',
        type: 'user',
        response: RSVP.resolve({user: {
          id: '1340',
          user_name: 'fred',
          avatar_url: 'http://example.com/pic.png',
          preferences: {home_board: {id: '145'}}
        }}),
        id: "1340"
      });
      queryLog.defineFixture({
        method: 'GET',
        type: 'board',
        response: RSVP.resolve({board: {
          id: '145',
          image_url: 'http://example.com/board.png',
          buttons: [
            {id: '1', image_id: '2', sound_id: '3', load_board: {id: '167'}}
          ],
          grid: {
            rows: 1,
            columns: 1,
            order: [['1']]
          }
        },
          image: [
            {id: '2', url: 'http://example.com/image.png'}
          ],
          sound: [
            {id: '3', url: 'http://example.com/sound.mp3'}
          ]
        }),
        id: '145'
      });
      queryLog.defineFixture({
        method: 'GET',
        type: 'board',
        response: RSVP.resolve({board: {
          id: '167',
          image_url: 'http://example.com/board.png',
          buttons: [
            {id: '1', image_id: '2', load_board: {id: '145'}},
            {id: '2', image_id: '2', load_board: {id: '178'}}
          ],
          grid: {
            rows: 1,
            columns: 1,
            order: [['1']]
          }
        },
          image: [
            {id: '2', url: 'http://example.com/image2.png'}
          ]
        }),
        id: '167'
      });
      queryLog.defineFixture({
        method: 'GET',
        type: 'board',
        response: RSVP.resolve({board: {
          id: '178',
          image_url: 'http://example.com/board.png',
          buttons: [
            {id: '1', image_id: '2', load_board: {id: '145'}},
            {id: '2', image_id: '2', load_board: {id: '167'}},
            {id: '3', image_id: '2', load_board: {id: '178'}}
          ],
          grid: {
            rows: 1,
            columns: 1,
            order: [['1']]
          }
        },
          image: [
            {id: '2', url: 'http://example.com/image2.png'}
          ]
        }),
        id: '178'
      });
      var done = false;
      later(function() {
        cancelSyncTailWork();
        persistence.set('sync_status', null);
        persistence.set('sync_progress', null);
        persistence.sync(1340).then(function() {
          done = true;
        }, function() { done = true; });
      }, 50);
      waitsFor(function() { return waitForSyncDoneAndSettled(done) && tailDone; });
      runs(function() {
        var logs = queryLog;
        expect(logById(logs, '1340')).toNotEqual(undefined);
        expect(logById(logs, '145')).toNotEqual(undefined);
        expect(logById(logs, '167')).toNotEqual(undefined);
        expect(logById(logs, '178')).toNotEqual(undefined);
        cancelSyncTailWork();
        persistence.set('sync_progress', null);
        LingoLinq.sync_testing_real_boards = false;
      });
    });
  });

  it("should append to the sync log on board failure", function() {
    db_wait(function() {
      cancelSyncTailWork();
      unloadSyncStoreRecords();
      resetSyncTestCaches();
      var tailDone = false;
      enableRealSyncBoards(stubOnPersistence, function() { tailDone = true; });
      persistence.set('sync_log', null);
      persistence.set('sync_progress', null);
      persistence.set('sync_status', null);
      stubStoreUrl( function(url, type) {
        console.log(url);
        return RSVP.resolve({url: url});
      });
      stub(modal, 'error', function() { });
      stubOnPersistence( 'find_changed', function() { return RSVP.resolve([]); });
      queryLog.defineFixture({
        method: 'GET',
        type: 'user',
        response: RSVP.resolve({user: {
          id: '1340',
          user_name: 'fred',
          avatar_url: 'http://example.com/pic.png',
          preferences: {home_board: {id: '145'}}
        }}),
        id: "1340"
      });
      queryLog.defineFixture({
        method: 'GET',
        type: 'board',
        response: RSVP.resolve({board: {
          id: '145',
          image_url: 'http://example.com/board.png',
          buttons: [
            {id: '1', image_id: '2', sound_id: '3', load_board: {id: '167'}}
          ],
          grid: {
            rows: 1,
            columns: 1,
            order: [['1']]
          }
        }}),
        id: '145'
      });
      queryLog.defineFixture({
        method: 'GET',
        type: 'image',
        response: RSVP.resolve({image: {id: '2', url: 'http://example.com/image.png'}}),
        id: '2'
      });
      queryLog.defineFixture({
        method: 'GET',
        type: 'sound',
        response: RSVP.resolve({sound: {id: '3', url: 'http://example.com/sound.mp3', transcription: 'fixture'}}),
        id: '3'
      });

      var reject167 = RSVP.reject({error: "Not authorized"});
      reject167.then(null, function() { });
      queryLog.defineFixture({
        method: 'GET',
        type: 'board',
        response: reject167,
        id: '167'
      });

      cacheStoredUrl('http://example.com/pic.png');
      cacheStoredUrl('http://example.com/board.png');
      cacheStoredUrl('http://example.com/image.png');
      cacheStoredUrl('http://example.com/sound.mp3'); defineCrisisVocabularyFixture(); // every sync also starts from Crisis Vocabulary (#1221)

      var result = null;
      persistence.sync(1340).then(function(res) {
        result = res;
      });
      waitsFor(function() {
        return waitForSyncDoneAndSettled(result) && tailDone;
      });
      runs(function() {
        expect(logById(queryLog, '1340')).toNotEqual(undefined);
        expect(logById(queryLog, '145')).toNotEqual(undefined);
        expect(logById(queryLog, '167')).toNotEqual(undefined);

        var log = persistence.get('sync_log');
        expect(log.length).toEqual(1);
        expect(log[0].user_id).toEqual('fred');
        expect(log[0].issues).toEqual(true); expect(typeof (log[0].counters || {}).started).toEqual('number'); // item 0.1: a finished sync's entry carries its counters (utils/sync_counters.js); the boards it counts are tested through the real adapter ("a sync downloads and saves a board that was current in memory only", "records a board fetched by the batch download as answered"): this test's fixtures answer without it
        expect(log[0].statuses.length).toEqual(3); // the home board, its folder, and Crisis Vocabulary (#1221; updated 2026-11-08, approved)
        expect(log[0].statuses[0].id).toEqual('145');
        var failed = log[0].statuses.find(function(s) { return s.id == '167'; }) || {}; expect(failed.id).toEqual('167'); // found by id: Crisis Vocabulary also has an entry
        expect(failed.error).toEqual('board 167 failed retrieval for syncing, linked from 145');
        cancelSyncTailWork();
        persistence.set('sync_progress', null);
        LingoLinq.sync_testing_real_boards = false;
      });
    });
  });

  it("should append to the sync log on failure", function() {
    db_wait(function() {
      cancelSyncTailWork();
      unloadSyncStoreRecords();
      persistence.set('sync_log', null);
      persistence.set('sync_progress', null);
      persistence.set('sync_status', null);
      stub(modal, 'error', function() { });
      stubOnPersistence('find_changed', function() { return RSVP.resolve([]); });
      stubOnPersistence('sync_user', function() { return RSVP.resolve(); });
      var tailDone = false;
      stubOnPersistence('sync_boards', function() {
        tailDone = true;
        return RSVP.resolve({});
      });
      queryLog.defineFixture({
        method: 'GET',
        type: 'user',
        response: RSVP.resolve({user: {
          id: '1340',
          user_name: 'fred'
        }}),
        id: "1340"
      });
      var prevFind = LingoLinq.store.findRecord;
      stub(LingoLinq.store, 'findRecord', function(type, id) {
        return prevFind.apply(this, arguments).then(function(record) {
          if (type === 'user' && String(id) === '1340' && record) {
            stub(record, 'reload', function() {
              return RSVP.reject({error: 'failed to retrieve user details'});
            });
          }
          return record;
        });
      });

      var done = false;
      persistence.sync(1340).then(function() {
        done = true;
      }, function() {
        done = true;
      });
      waitsFor(function() {
        var log = persistence.get('sync_log');
        return done && tailDone && log && log.length === 1 && persistence.get('sync_status') === 'failed';
      });
      runs(function() {
        expect(logById(queryLog, '1340')).toNotEqual(undefined);

        var log = persistence.get('sync_log');
        expect(log.length).toEqual(1);
        expect(log[0].errored).toEqual(true); expect(typeof (log[0].counters || {}).started).toEqual('number'); // item 0.1: a failed sync's entry carries its counters too
        expect(log[0].user_id).toEqual(1340);
        cancelSyncTailWork();
        persistence.set('sync_progress', null);
      });
    });
  });

  it("should append to the sync log on success", function() {
    db_wait(function() {
      cancelSyncTailWork();
      unloadSyncStoreRecords();
      clearLocalSyncDb();
      resetSyncTestCaches();
      if (typeof app_state.set === 'function') {
        app_state.set('refresh_stamp', null);
        app_state.set('short_refresh_stamp', null);
        app_state.set('medium_refresh_stamp', null);
      }
      var tailDone = false;
      enableRealSyncBoards(stubOnPersistence, function() { tailDone = true; });
      persistence.set('sync_log', [{a: 1}]);
      persistence.set('sync_progress', null);
      persistence.set('sync_status', null);
      var stores = [];
      stubStoreUrl( function(url, type) {
        stores.push(url);
        console.log(url);
        return RSVP.resolve({url: url});
      });
      stubOnPersistence( 'find_changed', function() { return RSVP.resolve([]); });
      queryLog.defineFixture({
        method: 'GET',
        type: 'user',
        response: RSVP.resolve({user: {
          id: '1340',
          user_name: 'fred',
          avatar_url: 'http://example.com/pic.png',
          preferences: {home_board: {id: '145'}}
        }}),
        id: "1340"
      });
      queryLog.defineFixture({
        method: 'GET',
        type: 'board',
        response: RSVP.resolve({board: {
          id: '145',
          image_url: 'http://example.com/board.png',
          buttons: [
            {id: '1', image_id: '2', sound_id: '3', load_board: {id: '167'}}
          ],
          grid: {
            rows: 1,
            columns: 1,
            order: [['1']]
          }
        },
          image: [
            {id: '2', url: 'http://example.com/image.png'}
          ],
          sound: [
            {id: '3', url: 'http://example.com/sound.mp3'}
          ]
        }),
        id: '145'
      });
      queryLog.defineFixture({
        method: 'GET',
        type: 'board',
        response: RSVP.resolve({board: {
          id: '167',
          image_url: 'http://example.com/board.png',
          buttons: [
            {id: '1', image_id: '2', load_board: {id: '145'}},
            {id: '2', image_id: '2', load_board: {id: '178'}}
          ],
          grid: {
            rows: 1,
            columns: 1,
            order: [['1']]
          }
        },
          image: [
            {id: '2', url: 'http://example.com/image2.png'}
          ]
        }),
        id: '167'
      });
      queryLog.defineFixture({
        method: 'GET',
        type: 'board',
        response: RSVP.resolve({board: {
          id: '178',
          image_url: 'http://example.com/board.png',
          buttons: [
            {id: '1', image_id: '2', load_board: {id: '145'}},
            {id: '2', image_id: '2', load_board: {id: '167'}},
            {id: '3', image_id: '2', load_board: {id: '178'}}
          ],
          grid: {
            rows: 1,
            columns: 1,
            order: [['1']]
          }
        },
          image: [
            {id: '2', url: 'http://example.com/image2.png'}
          ]
        }),
        id: '178'
      });
      var done = false;
      later(function() {
        cancelSyncTailWork();
        persistence.set('sync_status', null);
        persistence.set('sync_progress', null);
        persistence.sync(1340).then(function() {
          done = true;
        }, function() { done = true; });
      }, 50);
      waitsFor(function() { return waitForSyncDoneAndSettled(done) && tailDone; });
      runs(function() {
        var logs = queryLog;
        expect(logById(logs, '1340')).toNotEqual(undefined);
        expect(logById(logs, '145')).toNotEqual(undefined);
        expect(logById(logs, '167')).toNotEqual(undefined);
        expect(logById(logs, '178')).toNotEqual(undefined);
        var log = persistence.get('sync_log');
        expect(log.length).toEqual(2);
        expect(log[0].a).toEqual(1);
        expect(log[1].user_id).toEqual('fred');
        cancelSyncTailWork();
        persistence.set('sync_progress', null);
        persistence.set('sync_status', null);
        LingoLinq.sync_testing_real_boards = false;
      });
    });
  });

  it("should skip board lookups that are already cached locally", function() {
    db_wait(function() {
      primeBoardCacheSyncHarness();
      var tailDone = false;
      enableRealSyncBoards(stubOnPersistence, function() { tailDone = true; });
      var stores = [];
      stubStoreUrl( function(url, type) {
        stores.push(url);
        console.log(url);
        return RSVP.resolve({url: url});
      });
      var b1 = {
        id: '145',
        image_url: 'http://example.com/board.png',
        full_set_revision: 'not_current',
        permissions: {},
        image_urls: {},
        buttons: [
          {id: '1', image_id: '2', sound_id: '3', load_board: {id: '167'}}
        ],
        grid: {
          rows: 1,
          columns: 1,
          order: [['1']]
        }
      };
      var b2 = {
        id: '167',
        full_set_revision: 'not_current',
        permissions: {},
        image_urls: {},
        image_url: 'http://example.com/board.png',
        buttons: [
          {id: '1', image_id: '2', load_board: {id: '145'}},
          {id: '2', image_id: '2', load_board: {id: '178'}}
        ],
        grid: {
          rows: 1,
          columns: 1,
          order: [['1']]
        }
      };
      var b3 = {
        id: '178',
        full_set_revision: 'current',
        permissions: {},
        image_url: 'http://example.com/board.png',
        buttons: [
          {id: '1', image_id: '2', load_board: {id: '145'}},
          {id: '2', image_id: '2', load_board: {id: '167'}},
          {id: '3', image_id: '2', load_board: {id: '179'}}
        ],
        grid: {
          rows: 1,
          columns: 1,
          order: [['1']]
        }
      };
      var b4 = {
        id: '179',
        full_set_revision: 'whatever',
        permissions: {},
        image_url: 'http://example.com/board.png',
        buttons: [
          {id: '1', image_id: '2'}
        ],
        grid: {
          rows: 1,
          columns: 1,
          order: [['1']]
        }
      };

      var revisions = {};
      revisions[b1.id] = b1.full_set_revision;
      revisions[b2.id] = b2.full_set_revision;
      revisions[b3.id] = b3.full_set_revision;
      revisions[b4.id] = b4.full_set_revision;

      primeLocalSyncStorage([
        {id: '2', url: 'http://www.example.com/pic.png'}
      ]);
      var store_promises = [];
      store_promises.push(persistence.store('board', b1, b1.id));
      store_promises.push(persistence.store('board', b2, b2.id));
      store_promises.push(persistence.store('board', b3, b3.id));
      store_promises.push(persistence.store('board', b4, b4.id));
      store_promises.push(persistence.store('image', {id: '2', url: 'http://www.example.com/pic.png'}, '2'));
      store_promises.push(persistence.store('sound', {id: '3', url: 'http://example.com/sound.mp3'}, '3'));
      store_promises.push(persistence.store('dataCache', {url: 'http://www.example.com/pic.png', content_type: 'image/png', data_uri: 'data:image/png;base64,a0a'}, 'http://www.example.com/pic.png'));
      store_promises.push(persistence.store('dataCache', {url: 'http://example.com/sound.mp3', content_type: 'audio/mp3', data_uri: 'data:audio/mp3;base64,eee'}, 'http://example.com/sound.mp3'));
      store_promises.push(persistence.store('settings', revisions, 'synced_full_set_revisions'));
      primeSyncUrlCache({
        'http://www.example.com/pic.png': 'data:image/png;base64,a0a',
        'http://example.com/sound.mp3': 'data:audio/mp3;base64,eee'
      });
      LingoLinq.store.push({ data: { type: 'sound', id: '3', attributes: { id: '3', url: 'http://example.com/sound.mp3' } } });

      var stored = false;
      RSVP.all_wait(store_promises).then(function() {
        return waitForBoardsStored(['145', '167', '178', '179']);
      }).then(function() {
        stored = true;
      }, function() {
        stored = true;
      });

      var done = false;
      var reloads = {};
      waitsFor(function() { return stored; });
      runs(function() {
        LingoLinq.all_wait = true;
        queryLog.real_lookup = true;

        b1.full_set_revision = 'current';
        b2.full_set_revision = 'current';
        b3.full_set_revision = 'current';
        b4.full_set_revision = 'current';
        seedBoardsInStore([b1, b2, b3, b4], { fresh: true });
        cacheStoredUrl('http://www.example.com/pic.png');
        cacheStoredUrl('http://example.com/sound.mp3');
        stubOnPersistence( 'find_changed', function() { return RSVP.resolve([]); });
        stub($, 'realAjax', function(options) {
          if(options.url === '/api/v1/users/1340') {
            return RSVP.resolve({user: {
              id: '1340',
              user_name: 'fred',
              avatar_url: 'http://example.com/pic.png',
              preferences: {home_board: {id: '145'}}
            }});
          } else if(options.url == '/api/v1/sounds/3') {
            return RSVP.resolve({ sound: { id: '3', url: 'http://example.com/sound.mp3' } });
          } else if(options.url == '/api/v1/boards/145') {
            reloads['145'] = true;
            return RSVP.resolve({
              board: b1
            });
          } else if(options.url == '/api/v1/boards/167') {
            reloads['167'] = true;
            return RSVP.resolve({
              board: b2
            });
          } else if(options.url == '/api/v1/boards/178') {
            reloads['178'] = true;
            return RSVP.resolve({
              board: b3
            });
          } else if(options.url == '/api/v1/boards/179') {
            reloads['179'] = true;
            return RSVP.resolve({
              board: b4
            });
          } else if(options.url && options.url.match(/\/api\/v1\/buttonsets\//)) {
            return RSVP.resolve({ buttonset: { buttons: [], full_set_revision: 'current' } });
          }
          return RSVP.reject({});
        });
        later(function() {
          window.persistence = persistenceTarget() || persistence;
          if (typeof app_state.set === 'function') {
            app_state.set('refresh_stamp', null);
            app_state.set('short_refresh_stamp', null);
            app_state.set('medium_refresh_stamp', null);
          }
          primeSyncUrlCache({
            'http://www.example.com/pic.png': 'data:image/png;base64,a0a',
            'http://example.com/sound.mp3': 'data:audio/mp3;base64,eee'
          });
          persistence.known_missing = {};
          cancelSyncTailWork();
          persistence.set('sync_status', null);
          persistence.set('sync_progress', null);
          persistence.sync(1340).then(function() {
            done = true;
          }, function() { done = true; });
        }, 50);
      });
      waitsFor(function() { return waitForSyncDoneAndSettled(done) && tailDone; });
      runs(function() {
        expect(done).toEqual(true);
        cancelSyncTailWork();
        persistence.set('sync_progress', null);
        LingoLinq.sync_testing_real_boards = false;
      });
    });
  });

  it("should not assume a board is cached locally if an image's dataCache is missing", function() {
    db_wait(function() {
      primeBoardCacheSyncHarness();
      persistence.known_missing = {};
      var tailDone = false;
      enableRealSyncBoards(stubOnPersistence, function() { tailDone = true; });
      var stores = [];
      stubStoreUrl( function(url, type) {
        stores.push(url);
        console.log(url);
        return RSVP.resolve({url: url});
      });
      var now = (new Date()).getTime();
      var b1 = {
        id: '145',
        image_url: 'http://example.com/board.png',
        permissions: {},
        full_set_revision: 'current',
        buttons: [
          {id: '1', image_id: '1', sound_id: '3', load_board: {id: '167'}}
        ],
        image_urls: syncFixtureImageUrls,
        grid: {
          rows: 1,
          columns: 1,
          order: [['1']]
        }
      };
      var b2 = {
        id: '167',
        full_set_revision: 'current',
        permissions: {},
        image_url: 'http://example.com/board.png',
        buttons: [
          {id: '1', image_id: '2', load_board: {id: '168'}},
          {id: '2', image_id: '2'}
        ],
        image_urls: syncFixtureImageUrls,
        grid: {
          rows: 1,
          columns: 1,
          order: [['1']]
        }
      };
      var b3 = {
        id: '168',
        full_set_revision: 'current',
        permissions: {},
        image_url: 'http://example.com/board.png',
        buttons: [
          {id: '1', image_id: '1'}
        ],
        image_urls: syncFixtureImageUrls,
        grid: {
          rows: 1,
          columns: 1,
          order: [['1']]
        }
      };

      var revisions = {};
      revisions[b1.id] = b1.full_set_revision;
      revisions[b2.id] = b2.full_set_revision;
      revisions[b3.id] = b3.full_set_revision;

      primeLocalSyncStorage([
        {id: '1', url: 'http://www.example.com/pic1.png'},
        {id: '2', url: 'http://www.example.com/pic2.png'}
      ]);
      var store_promises = [];
      store_promises.push(persistence.store('board', b1, b1.id));
      store_promises.push(persistence.store('board', b2, b2.id));
      store_promises.push(persistence.store('board', b3, b3.id));
      store_promises.push(persistence.store('image', {id: '1', url: 'http://www.example.com/pic1.png'}, '1'));
      store_promises.push(persistence.store('image', {id: '2', url: 'http://www.example.com/pic2.png'}, '2'));
      store_promises.push(persistence.store('dataCache', {url: 'http://www.example.com/pic1.png', content_type: 'image/png', data_uri: 'data:image/png;base64,a0a'}, 'http://www.example.com/pic1.png'));
      store_promises.push(persistence.store('settings', revisions, 'synced_full_set_revisions'));
      primeSyncUrlCache({
        'http://www.example.com/pic1.png': 'data:image/png;base64,a0a'
      });

      var stored = false;
      RSVP.all_wait(store_promises).then(function() {
        return waitForBoardsStored(['145', '167', '168']);
      }).then(function() {
        stored = true;
      }, function() {
        stored = true;
      });

      var done = false;
      var remote_checked_b1 = false;
      var remote_checked_b2 = false;
      var remote_checked_b3 = false;

      waitsFor(function() { return stored; });
      runs(function() {
        LingoLinq.all_wait = true;
        queryLog.real_lookup = true;
        ['145', '167', '168'].forEach(function(boardId) {
          var existing = LingoLinq.store.peekRecord('board', boardId);
          if (existing) {
            try {
              LingoLinq.store.unloadRecord(existing);
            } catch (e) { /* already gone */ }
          }
        });
        seedBoardInStore(b3, { fresh: true });

        stubOnPersistence( 'find_changed', function() { return RSVP.resolve([]); });
        stub($, 'realAjax', function(options) {
          if(options.url === '/api/v1/users/1340') {
            return RSVP.resolve({user: {
              id: '1340',
              user_name: 'fred',
              avatar_url: 'http://example.com/pic.png',
              preferences: {home_board: {id: '145'}}
            }});
          } else if(options.url == '/api/v1/boards/145') {
            remote_checked_b1 = true;
            return RSVP.resolve({
              board: b1
            });
          } else if(options.url == '/api/v1/boards/167') {
            remote_checked_b2 = true;
            return RSVP.resolve({
              board: b2
            });
          } else if(options.url == '/api/v1/boards/168') {
            remote_checked_b3 = true;
            return RSVP.resolve({
              board: b3
            });
          } else if(options.url && options.url.match(/\/api\/v1\/buttonsets\//)) {
            return RSVP.resolve({ buttonset: { buttons: [], full_set_revision: 'current' } });
          }
          return RSVP.reject({});
        });
        later(function() {
          window.persistence = persistenceTarget() || persistence;
          persistence.known_missing = {};
          cancelSyncTailWork();
          persistence.set('sync_status', null);
          persistence.set('sync_progress', null);
          persistence.sync(1340).then(function() {
            done = true;
          }, function() {
            done = true;
          });
        }, 50);
      });
      waitsFor(function() { return waitForSyncDoneAndSettled(done) && tailDone; });
      runs(function() {
        expect(remote_checked_b1).toEqual(true);
        expect(remote_checked_b2).toEqual(true);
        expect(remote_checked_b3).toEqual(false);
        cancelSyncTailWork();
        persistence.set('sync_progress', null);
        LingoLinq.sync_testing_real_boards = false;
      });
    });
  });

  it("should not assume a board is cached locally if an image's db entry missing", function() {
    db_wait(function() {
      primeBoardCacheSyncHarness();
      persistence.known_missing = {};
      var tailDone = false;
      enableRealSyncBoards(stubOnPersistence, function() { tailDone = true; });
      var stores = [];
      stubStoreUrl( function(url, type) {
        stores.push(url);
        console.log(url);
        return RSVP.resolve({url: url});
      });
      var now = (new Date()).getTime();
      var b1 = {
        id: '145',
        image_url: 'http://example.com/board.png',
        permissions: {},
        full_set_revision: 'current',
        buttons: [
          {id: '1', image_id: '1', sound_id: '3', load_board: {id: '167'}}
        ],
        image_urls: syncFixtureImageUrls,
        grid: {
          rows: 1,
          columns: 1,
          order: [['1']]
        }
      };
      var b2 = {
        id: '167',
        permissions: {},
        full_set_revision: 'current',
        image_url: 'http://example.com/board.png',
        image_urls: syncFixtureImageUrls,
        buttons: [
          {id: '1', image_id: '2', load_board: {id: '168'}},
          {id: '2', image_id: '2'}
        ],
        grid: {
          rows: 1,
          columns: 1,
          order: [['1']]
        }
      };
      var b3 = {
        id: '168',
        permissions: {},
        full_set_revision: 'current',
        image_url: 'http://example.com/board.png',
        image_urls: syncFixtureImageUrls,
        buttons: [
          {id: '1', image_id: '1'}
        ],
        grid: {
          rows: 1,
          columns: 1,
          order: [['1']]
        }
      };

      var revisions = {};
      revisions[b1.id] = b1.full_set_revision;
      revisions[b2.id] = b2.full_set_revision;
      revisions[b3.id] = b3.full_set_revision;

      primeLocalSyncStorage([
        {id: '1', url: 'http://www.example.com/pic1.png'}
      ]);
      var store_promises = [];
      store_promises.push(persistence.store('board', b1, b1.id));
      store_promises.push(persistence.store('board', b2, b2.id));
      store_promises.push(persistence.store('board', b3, b3.id));
      store_promises.push(persistence.store('image', {id: '1', url: 'http://www.example.com/pic1.png'}, '1'));
      store_promises.push(persistence.store('dataCache', {url: 'http://www.example.com/pic1.png', content_type: 'image/png', data_uri: 'data:image/png;base64,a0a'}, 'http://www.example.com/pic1.png'));
      store_promises.push(persistence.store('settings', revisions, 'synced_full_set_revisions'));
      primeSyncUrlCache({
        'http://www.example.com/pic1.png': 'data:image/png;base64,a0a'
      });

      var stored = false;
      RSVP.all_wait(store_promises).then(function() {
        return waitForBoardsStored(['145', '167', '168']);
      }).then(function() {
        stored = true;
      }, function() {
        stored = true;
      });

      var done = false;
      var remote_checked_b1 = false;
      var remote_checked_b2 = false;
      var remote_checked_b3 = false;

      waitsFor(function() { return stored; });
      runs(function() {
        LingoLinq.all_wait = true;
        queryLog.real_lookup = true;
        ['145', '167', '168'].forEach(function(boardId) {
          var existing = LingoLinq.store.peekRecord('board', boardId);
          if (existing) {
            try {
              LingoLinq.store.unloadRecord(existing);
            } catch (e) { /* already gone */ }
          }
        });
        seedBoardInStore(b3, { fresh: true });

        stubOnPersistence( 'find_changed', function() { return RSVP.resolve([]); });
        stub($, 'realAjax', function(options) {
          if(options.url === '/api/v1/users/1340') {
            return RSVP.resolve({user: {
              id: '1340',
              user_name: 'fred',
              avatar_url: 'http://example.com/pic.png',
              preferences: {home_board: {id: '145'}}
            }});
          } else if(options.url == '/api/v1/boards/145') {
            remote_checked_b1 = true;
            return RSVP.resolve({
              board: b1
            });
          } else if(options.url == '/api/v1/boards/167') {
            remote_checked_b2 = true;
            return RSVP.resolve({
              board: b2
            });
          } else if(options.url == '/api/v1/boards/168') {
            remote_checked_b3 = true;
            return RSVP.resolve({
              board: b3
            });
          } else if(options.url && options.url.match(/\/api\/v1\/buttonsets\//)) {
            return RSVP.resolve({ buttonset: { buttons: [], full_set_revision: 'current' } });
          }
          return RSVP.reject({});
        });
        later(function() {
          window.persistence = persistenceTarget() || persistence;
          if (typeof app_state.set === 'function') {
            app_state.set('refresh_stamp', null);
            app_state.set('short_refresh_stamp', null);
            app_state.set('medium_refresh_stamp', null);
          }
          persistence.known_missing = {};
          cancelSyncTailWork();
          persistence.set('sync_status', null);
          persistence.set('sync_progress', null);
          persistence.sync(1340).then(function() {
            done = true;
          }, function() {
            done = true;
          });
        }, 50);
      });
      waitsFor(function() { return waitForSyncDoneAndSettled(done) && tailDone; });
      runs(function() {
        expect(remote_checked_b1).toEqual(true);
        expect(remote_checked_b2).toEqual(true);
        expect(remote_checked_b3).toEqual(false);
        cancelSyncTailWork();
        persistence.set('sync_progress', null);
        LingoLinq.sync_testing_real_boards = false;
      });
    });
  });

  it("should not assume a board is cached locally if a board's db entry missing", function() {
    db_wait(function() {
      primeBoardCacheSyncHarness();
      persistence.known_missing = {};
      var tailDone = false;
      enableRealSyncBoards(stubOnPersistence, function() { tailDone = true; });
      var stores = [];
      stubStoreUrl( function(url, type) {
        stores.push(url);
        console.log(url);
        return RSVP.resolve({url: url});
      });
      var now = (new Date()).getTime();
      var b1 = {
        id: '145',
        image_url: 'http://example.com/board.png',
        permissions: {},
        full_set_revision: 'current',
        buttons: [
          {id: '1', image_id: '1', sound_id: '3', load_board: {id: '167'}}
        ],
        image_urls: syncFixtureImageUrls,
        grid: {
          rows: 1,
          columns: 1,
          order: [['1']]
        }
      };
      var b2 = {
        id: '167',
        permissions: {},
        full_set_revision: 'current',
        image_url: 'http://example.com/board.png',
        buttons: [
          {id: '1', image_id: '2', load_board: {id: '168'}},
          {id: '2', image_id: '2'}
        ],
        image_urls: syncFixtureImageUrls,
        grid: {
          rows: 1,
          columns: 1,
          order: [['1']]
        }
      };
      var b3 = {
        id: '168',
        permissions: {},
        full_set_revision: 'current',
        image_url: 'http://example.com/board.png',
        buttons: [
          {id: '1', image_id: '1'}
        ],
        image_urls: syncFixtureImageUrls,
        grid: {
          rows: 1,
          columns: 1,
          order: [['1']]
        }
      };

      var revisions = {};
      revisions[b1.id] = b1.full_set_revision;
      revisions[b2.id] = b2.full_set_revision;
      revisions[b3.id] = b3.full_set_revision;

      primeLocalSyncStorage([
        {id: '1', url: 'http://www.example.com/pic1.png'}
      ]);
      var store_promises = [];
      store_promises.push(persistence.store('board', b1, b1.id));
      store_promises.push(persistence.store('board', b3, b3.id));
      store_promises.push(persistence.store('image', {id: '1', url: 'http://www.example.com/pic1.png'}, '1'));
      store_promises.push(persistence.store('dataCache', {url: 'http://www.example.com/pic1.png', content_type: 'image/png', data_uri: 'data:image/png;base64,a0a'}, 'http://www.example.com/pic1.png'));
      store_promises.push(persistence.store('settings', revisions, 'synced_full_set_revisions'));
      primeSyncUrlCache({
        'http://www.example.com/pic1.png': 'data:image/png;base64,a0a'
      });

      var stored = false;
      RSVP.all_wait(store_promises).then(function() {
        return waitForBoardsStored(['145', '168']);
      }).then(function() {
        ensureBoardAbsentFromLocalDb('167');
        stored = true;
      }, function() {
        stored = true;
      });

      var done = false;
      var remote_checked_b1 = false;
      var remote_checked_b2 = false;
      var remote_checked_b3 = false;

      waitsFor(function() { return stored; });
      runs(function() {
        LingoLinq.all_wait = true;
        queryLog.real_lookup = true;
        ensureBoardAbsentFromLocalDb('167');
        ['145', '167', '168'].forEach(function(boardId) {
          var existing = LingoLinq.store.peekRecord('board', boardId);
          if (existing) {
            try {
              LingoLinq.store.unloadRecord(existing);
            } catch (e) { /* already gone */ }
          }
        });
        seedBoardInStore(b3, { fresh: true });


        stubOnPersistence( 'find_changed', function() { return RSVP.resolve([]); });
        stub($, 'realAjax', function(options) {
          if(options.url === '/api/v1/users/1340') {
            return RSVP.resolve({user: {
              id: '1340',
              user_name: 'fred',
              avatar_url: 'http://example.com/pic.png',
              preferences: {home_board: {id: '145'}}
            }});
          } else if(options.url == '/api/v1/boards/145') {
            remote_checked_b1 = true;
            return RSVP.resolve({
              board: b1
            });
          } else if(options.url == '/api/v1/boards/167') {
            remote_checked_b2 = true;
            return RSVP.resolve({
              board: b2
            });
          } else if(options.url == '/api/v1/boards/168') {
            remote_checked_b3 = true;
            return RSVP.resolve({
              board: b3
            });
          } else if(options.url && options.url.match(/\/api\/v1\/buttonsets\//)) {
            return RSVP.resolve({ buttonset: { buttons: [], full_set_revision: 'current' } });
          }
          return RSVP.reject({});
        });

        later(function() {
          window.persistence = persistenceTarget() || persistence;
          if (typeof app_state.set === 'function') {
            app_state.set('refresh_stamp', null);
            app_state.set('short_refresh_stamp', null);
            app_state.set('medium_refresh_stamp', null);
          }
          persistence.known_missing = {};
          cancelSyncTailWork();
          persistence.set('sync_status', null);
          persistence.set('sync_progress', null);
          ensureBoardAbsentFromLocalDb('167');
          persistence.sync(1340).then(function() {
            done = true;
          }, function() {
            done = true;
          });
        }, 50);
      });
      waitsFor(function() { return waitForSyncDoneAndSettled(done) && tailDone; });
      runs(function() {
        expect(remote_checked_b1).toEqual(true);
        expect(remote_checked_b2).toEqual(true);
        expect(remote_checked_b3).toEqual(false);
        cancelSyncTailWork();
        persistence.set('sync_progress', null);
        LingoLinq.sync_testing_real_boards = false;
      });
    });
  });

  it("should error if a required board isn't available", function() {
    db_wait(function() {
      cancelSyncTailWork();
      unloadSyncStoreRecords();
      persistence.set('sync_log', null);
      persistence.set('sync_progress', null);
      persistence.set('sync_status', null);
      var tailDone = false;
      enableRealSyncBoards(stubOnPersistence, function() { tailDone = true; });
      var stores = [];
      stubStoreUrl( function(url, type) {
        stores.push(url);
        console.log(url);
        return RSVP.resolve({url: url});
      });
      stub(modal, 'error', function() { });
      stubOnPersistence( 'find_changed', function() { return RSVP.resolve([]); });
      queryLog.defineFixture({
        method: 'GET',
        type: 'user',
        response: RSVP.resolve({user: {
          id: '1340',
          user_name: 'fred',
          avatar_url: 'http://example.com/pic.png',
          preferences: {home_board: {id: '145', key: 'aa/bb'}}
        }}),
        id: "1340"
      });
      queryLog.defineFixture({
        method: 'GET',
        type: 'board',
        response: RSVP.resolve({board: {
          id: '145',
          key: 'aa/bb',
          image_url: 'http://example.com/board.png',
          permissions: {},
          buttons: [
            {id: '1', image_id: '2', sound_id: '3', load_board: {id: '167', key: 'aa/cc'}}
          ],
          grid: {
            rows: 1,
            columns: 1,
            order: [['1']]
          }
        },
          image: [
            {id: '2', url: 'http://example.com/image.png'}
          ],
          sound: [
            {id: '3', url: 'http://example.com/sound.mp3'}
          ]
        }),
        id: '145'
      });

      var r = RSVP.reject({error: "Not authorized"});
      r.then(null, function() { });
      queryLog.defineFixture({
        method: 'GET',
        type: 'board',
        response: r,
        id: '167'
      });
      queryLog.defineFixture({
        method: 'GET',
        type: 'board',
        response: r,
        id: 'aa/cc'
      }); defineCrisisVocabularyFixture(); // every sync also starts from Crisis Vocabulary (#1221)

      var prevFindRecord = LingoLinq.store.findRecord.bind(LingoLinq.store);
      stub(LingoLinq.store, 'findRecord', function(type, id) {
        if (type === 'board' && (String(id) === '167' || String(id) === 'aa/cc')) {
          queryLog.log({
            method: 'GET',
            type: { modelName: 'board' },
            id: String(id)
          });
          return RSVP.reject({error: 'Not authorized'});
        }
        return prevFindRecord.apply(this, arguments);
      });

      var done = false;
      persistence.sync(1340).then(function() {
        done = true;
      }, function() {
        done = true;
      });
      waitsFor(function() {
        var log = persistence.get('sync_log');
        return done && log && log.length === 1;
      });
      runs(function() {
        var logs = queryLog;
        expect(logById(logs, '1340')).toNotEqual(undefined);
        expect(logById(logs, '145')).toNotEqual(undefined);
        expect(logById(logs, '167')).toNotEqual(undefined);
        expect(logById(logs, '178')).toEqual(undefined);

        logs = persistence.get('sync_log');
        expect(logs.length).toEqual(1);
        expect(logs[0].issues).toEqual(true);
        expect(logs[0].user_id).toEqual('fred');
        expect(logs[0].statuses[0].key).toEqual('aa/bb');
        expect((logs[0].statuses.find(function(s) { return s.key == 'aa/cc'; }) || {}).error).toEqual('board aa/cc failed retrieval for syncing, linked from aa/bb'); // found by key: Crisis Vocabulary also has an entry (#1221; updated 2026-11-08, approved)
        cancelSyncTailWork();
        persistence.set('sync_progress', null);
        LingoLinq.sync_testing_real_boards = false;
      });
    });
  });

 it("should not error if a link_disabled board isn't available", function() {
    db_wait(function() {
      cancelSyncTailWork();
      unloadSyncStoreRecords();
      persistence.set('sync_progress', null);
      persistence.set('sync_status', null);
      var stores = [];
      stubStoreUrl( function(url, type) {
        stores.push(url);
        console.log(url);
        return RSVP.resolve({url: url});
      });
      primeSyncUrlCache({
        'http://example.com/board.png': 'data:image/png;base64,bbb',
        'http://example.com/image.png': 'data:image/png;base64,ccc',
        'http://example.com/sound.mp3': 'data:audio/mp3;base64,ddd'
      });
      LingoLinq.store.push({ data: { type: 'image', id: '2', attributes: { id: '2', url: 'http://example.com/image.png' } } });
      LingoLinq.store.push({ data: { type: 'sound', id: '3', attributes: { id: '3', url: 'http://example.com/sound.mp3' } } });
      stubOnPersistence( 'find_changed', function() { return RSVP.resolve([]); });
      queryLog.defineFixture({
        method: 'GET',
        type: 'user',
        response: RSVP.resolve({user: {
          id: '1340',
          user_name: 'fred',
          avatar_url: 'http://example.com/pic.png',
          preferences: {home_board: {id: '145'}}
        }}),
        id: "1340"
      });
      queryLog.defineFixture({
        method: 'GET',
        type: 'board',
        response: RSVP.resolve({board: {
          id: '145',
          image_url: 'http://example.com/board.png',
          permissions: {},
          buttons: [
            {id: '1', image_id: '2', sound_id: '3', load_board: {id: '167'}, link_disabled: true}
          ],
          grid: {
            rows: 1,
            columns: 1,
            order: [['1']]
          }
        },
          image: [
            {id: '2', url: 'http://example.com/image.png'}
          ],
          sound: [
            {id: '3', url: 'http://example.com/sound.mp3'}
          ]
        }),
        id: '145'
      });

      var r = RSVP.reject({error: "Not authorized"});
      r.then(null, function() { });
      queryLog.defineFixture({
        method: 'GET',
        type: 'board',
        response: r,
        id: '167'
      });

      var done = false;
      persistence.sync(1340).then(function() {
        done = true;
      }, function() { done = true; });
      waitsFor(function() { return done; });
      runs(function() {
        var logs = queryLog;
        expect(logById(logs, '1340')).toNotEqual(undefined);
        expect(logById(logs, '145')).toNotEqual(undefined);
        expect(logById(logs, '167')).toNotEqual(undefined);
        cancelSyncTailWork();
        persistence.set('sync_progress', null);
      });
    });
  });

  it("should create any newly-created records from find_changed", function() {
    db_wait(function() {
      finishFindChangedSyncTest();
      var persistTarget = primeFindChangedSyncHarness('1340');
      setSyncOnline(false, persistTarget);
      var record = null;
      var found_record = null;
      var created = null;
      var boardKey = 'fred/create-31';

      stub($, 'realAjax', function(options) {
        if(options.url === '/api/v1/users/1340') {
          return RSVP.resolve({user: {
            id: '1340',
            user_name: 'fred'
          }});
        } else if(options.type === 'POST' && options.url === '/api/v1/boards') {
          var boardPayload = options.data && options.data.board;
          var payloadKey = boardPayload && boardPayload.key;
          if(payloadKey === boardKey || (payloadKey && payloadKey.match(/create-31/)) || (boardPayload && boardPayload.name === 'Create Sync Board 31')) {
            created = true;
            return RSVP.resolve({board: {
              id: '1998',
              key: boardKey,
              name: 'Create Sync Board 31'
            }});
          }
        } else if(options.type === 'PUT' && options.url === '/api/v1/boards/1998') {
          return RSVP.resolve({board: {
            id: '1998',
            key: boardKey,
            name: options.data.board.name || 'Create Sync Board 31'
          }});
        } else if(options.type === 'GET' && options.url === '/api/v1/boards/1998') {
          return RSVP.resolve({board: {
            id: '1998',
            key: boardKey,
            name: 'Create Sync Board 31'
          }});
        } else if(options.url && options.url.match(/\/api\/v1\/buttonsets\//)) {
          return RSVP.resolve({ buttonset: { buttons: [], full_set_revision: 'current' } });
        }
        return RSVP.reject({});
      });

      var board = LingoLinq.store.createRecord('board', {key: boardKey, name: "Create Sync Board 31"});
      board.save().then(function(res) {
        record = res;
      });

      waitsFor(function() { return record; });
      runs(function() {
        boardKey = record.get('key');
        var attempts = 0;
        var tryFind = function() {
          lingoLinqExtras.storage.find('board', boardKey).then(function(res) {
            found_record = res.raw;
          }, function() {
            attempts++;
            if (attempts < 50) {
              setTimeout(tryFind, 50);
            }
          });
        };
        tryFind();
      });
      var done = false;
      var found_record_id = null;
      waitsFor(function() { return found_record; });
      runs(function() {
        expect(!!found_record.id.match(/^tmp_/)).toEqual(true);
        expect(!!found_record.key.match(/^tmp_.+\/create-31/)).toEqual(true);
        expect(found_record.name).toEqual("Create Sync Board 31");
        later(function() {
          found_record_id = found_record.id;
          var findChangedPayload = function() {
            return RSVP.resolve([{
              store: 'board',
              data: {
                changed: true,
                raw: { board: found_record }
              }
            }]);
          };
          stub(persistence, 'find_changed', findChangedPayload);
          if (persistTarget && persistTarget !== persistence) {
            stub(persistTarget, 'find_changed', findChangedPayload);
          }
          setSyncOnline(true, persistTarget);
          LingoLinq.sync_testing = true;
          persistence.sync(1340).then(function() {
            done = true;
          }, function() {
            done = true;
          });
        });
      });
      var removed = false;
      waitsFor(function() { return done; }, 15000);
      runs(function() {
        cancelSyncTailWork();
        expect(created).toEqual(true);
        var attempts = 0;
        var checkRemoved = function() {
          persistence.find('board', found_record_id).then(function() {
            attempts++;
            if (attempts < 80) {
              setTimeout(checkRemoved, 100);
            }
          }, function() {
            removed = true;
          });
        };
        persistence.find('board', '1998').then(function() {
          checkRemoved();
        }, function() {
          attempts++;
          if (attempts < 80) {
            setTimeout(function() {
              persistence.find('board', '1998').then(function() {
                checkRemoved();
              });
            }, 100);
          }
        });
      });
      waitsFor(function() { return removed; }, 15000);
      runs(function() {
        LingoLinq.sync_testing = false;
        finishFindChangedSyncTest();
      });
    });
  });

  it("should update any changed records from find_changed", function() {
    db_wait(function() {
      var persistTarget = primeFindChangedSyncHarness('1567');
      var boardId = '9234';
      var boardKey = 'freddy/update-sync';
      var boardName = 'Update Sync Board 9234';
      var record = null;
      var updated_record = null;
      var remote_updated = null;

      stub($, 'realAjax', function(options) {
        if(options.type === 'GET' && options.url === "/api/v1/users/1567") {
          return RSVP.resolve({ user: {
            id: '1567',
            user_name: 'freddy'
          }});
        } else if(options.type === 'POST' && options.url === "/api/v1/boards") {
          if(options.data.board.name === boardName) {
            return RSVP.resolve({ board: {
              id: boardId,
              name: 'Righteous Board'
            }});
          }
        } else if(options.type === 'PUT' && options.url === "/api/v1/boards/" + boardId) {
          if(options.data.board.name === "My Gnarly Board") {
            remote_updated = true;
            return RSVP.resolve({ board: {
              id: boardId,
              name: 'Stellar Board'
            }});
          }
        } else if(options.type === 'GET' && options.url === "/api/v1/boards/" + boardId) {
          return RSVP.resolve(boardAjaxGetResponse(
            boardId,
            boardKey,
            remote_updated ? 'Stellar Board' : boardName
          ));
        }
        return RSVP.reject({});
      });

      var board = LingoLinq.store.createRecord('board', {key: boardKey, name: boardName});
      board.save().then(function(res) {
        record = res;
      });

      waitsFor(function() { return record; });
      runs(function() {
        later(function() {
          expect(record.get('id')).toEqual(boardId);
          expect(record.get('name')).toEqual("Righteous Board");
          setSyncOnline(false, persistTarget);
          record.set('name', 'My Gnarly Board');
          record.save().then(function() {
            setTimeout(function() {
              lingoLinqExtras.storage.find('board', boardId).then(function(res) {
                updated_record = res;
              });
            }, 50);
          }, function() { dbg(); });
        }, 50);
      });
      var done = false;
      waitsFor(function() { return updated_record; });
      runs(function() {
        later(function() {
          expect(updated_record.raw.id).toEqual(boardId);
          expect(updated_record.raw.name).toEqual("My Gnarly Board");
          expect(updated_record.changed).toEqual(true);
          setSyncOnline(true, persistTarget);
          persistence.sync('1567').then(function() {
            done = true;
          }, function() {
            done = true;
          });
        }, 10);
      });
      var final_record = null;
      waitsFor(function() { return done && remote_updated; });
      runs(function() {
        setTimeout(function() {
          lingoLinqExtras.storage.find('board', boardId).then(function(res) {
            final_record = res.raw;
          }, function() { dbg(); });
        }, 50);
      });
      waitsFor(function() { return final_record; });
      runs(function() {
        expect(final_record.name).toEqual("Stellar Board");
        finishFindChangedSyncTest();
      });
    });
  });

  xit("should delete from the server when sync is finally called 2", function() {
    push_board(function() {
      queryLog.real_lookup = true;
      primeLocalSyncStorage([]);
      window.persistence = persistenceTarget() || persistence;
      var persistTarget = persistenceTarget();
      stubOnPersistence('sync_boards', function() {
        return RSVP.resolve({});
      });
      stubOnPersistence('find_changed', function() {
        return RSVP.resolve([{
          store: 'deletion',
          data: { store: 'board', id: '1234', storageId: 'board_1234' }
        }]);
      });
      queryLog.defineFixture({
        method: 'GET',
        type: 'board',
        id: '1234',
        response: RSVP.resolve({board: {
          id: '1234',
          key: 'fred/cool',
          name: 'Best Board'
        }})
      });
      var prevFindRecord = LingoLinq.store.findRecord.bind(LingoLinq.store);
      stub(LingoLinq.store, 'findRecord', function(type, id) {
        return prevFindRecord.apply(this, arguments).then(function(rec) {
          if (type === 'user' && String(id) === '1256' && rec && rec.reload) {
            stub(rec, 'reload', function() { return RSVP.resolve(rec); });
          }
          return rec;
        });
      });
      setSyncOnline(false, persistTarget);
      var deletion_ready = false;
      lingoLinqExtras.storage.store('deletion', {
        store: 'board',
        id: '1234',
        storageId: 'board_1234'
      }).then(function() {
        deletion_ready = true;
      });
      var found_deletion = null;
      waitsFor(function() { return deletion_ready; });
      runs(function() {
        lingoLinqExtras.storage.find('deletion', 'board_1234').then(function() {
          found_deletion = true;
        });
      });

      stub($, 'realAjax', function(options) {
        if(options.url === '/api/v1/users/1256') {
          return RSVP.resolve({user: {
            id: '1256',
            user_name: 'fred'
          }});
        } else if(options.url === '/api/v1/boards/1234') {
          if(options.type === 'GET') {
            return RSVP.resolve({board: {
              id: '1234',
              key: 'fred/cool'
            }});
          } else if(options.type === 'DELETE' || options.type === 'delete') {
            return RSVP.resolve({board: {id: '1234'}});
          }
        }
        return RSVP.reject({});
      });
      waitsFor(function() { return found_deletion; });
      runs(function() {
        later(function() {
          setSyncOnline(true, persistTarget);
          persistence.sync(1256).then(null, function() { });
        }, 50);
      });
      waitsFor(function() {
        var target = persistenceTarget();
        var status = target && target.get ? target.get('sync_status') : persistence.get('sync_status');
        return !status || status !== 'syncing';
      });
      runs(function() {
        cancelSyncTailWork();
        persistence.set('sync_progress', null);
        persistence.set('sync_status', null);
      });
      runs();
    });
  });

  it("should error on failure updating a changed record", function() {
    db_wait(function() {
      cancelSyncTailWork();
      unloadSyncStoreRecords();
      persistence.set('sync_progress', null);
      persistence.set('sync_status', null);
      LingoLinq.all_wait = true;
      queryLog.real_lookup = true;
      primeLocalSyncStorage([]);
      window.persistence = persistenceTarget() || persistence;
      var persistTarget = persistenceTarget();
      var record = null;
      var updated_record = null;
      var remote_updated = null;

      stubOnPersistence('sync_boards', function() {
        return RSVP.resolve({});
      });

      var prevFindRecord = LingoLinq.store.findRecord.bind(LingoLinq.store);
      stub(LingoLinq.store, 'findRecord', function(type, id) {
        return prevFindRecord.apply(this, arguments).then(function(rec) {
          if (type === 'user' && String(id) === '1567' && rec && rec.reload) {
            stub(rec, 'reload', function() { return RSVP.resolve(rec); });
          }
          return rec;
        });
      });

      var board = LingoLinq.store.createRecord('board', {key: 'ok/cool', name: "My Awesome Board"});
      board.save().then(function(res) {
        record = res;
      });
      stub($, 'realAjax', function(options) {
        if(options.type === 'GET' && options.url === "/api/v1/users/1567") {
          return RSVP.resolve({ user: {
            id: '1567',
            user_name: 'freddy',
            avatar_url: 'data:image/png;base64,a0a'
          }});
        } else if(options.type === 'POST' && options.url === "/api/v1/boards") {
          if(options.data.board.name === "My Awesome Board") {
            return RSVP.resolve({ board: {
              id: '1234',
              name: 'Righteous Board'
            }});
          }
        } else if(options.type === 'PUT' && options.url === "/api/v1/boards/1234") {
          if(options.data.board.name === "My Gnarly Board") {
            remote_updated = true;
            return RSVP.reject({});
          }
        }
        return RSVP.reject({});
      });

      stubOnPersistence('find_changed', function() {
        if (!updated_record) {
          return RSVP.resolve([]);
        }
        return RSVP.resolve([
          {store: 'board', data: { raw: updated_record.raw }}
        ]);
      });
      stub(modal, 'error', function() { });

      waitsFor(function() { return record; });
      runs(function() {
        later(function() {
          expect(record.get('id')).toEqual("1234");
          expect(record.get('name')).toEqual("Righteous Board");
          persistence.set('online', false);
          if (persistTarget) {
            persistTarget.set('online', false);
          }
          record.set('name', 'My Gnarly Board');
          record.save().then(function() {
            setTimeout(function() {
              lingoLinqExtras.storage.find('board', '1234').then(function(res) {
                updated_record = res;
              });
            }, 50);
          }, function() { dbg(); });
        }, 50);
      });
      var error = null;
      waitsFor(function() { return updated_record; });
      runs(function() {
        later(function() {
          expect(updated_record.raw.id).toEqual("1234");
          expect(updated_record.raw.name).toEqual("My Gnarly Board");
          expect(updated_record.changed).toEqual(true);
          persistence.set('online', true);
          if (persistTarget) {
            persistTarget.set('online', true);
          }
          persistence.sync('1567').then(function() { dbg(); }, function(err) {
            error = err;
          });
        }, 50);
      });
      var final_record = null;
      waitsFor(function() { return error && remote_updated; });
      runs(function() {
        setTimeout(function() {
          lingoLinqExtras.storage.find('board', '1234').then(function(res) {
            final_record = res.raw;
          }, function() { dbg(); });
        }, 50);
      });
      waitsFor(function() { return final_record; });
      runs(function() {
        expect(final_record.name).toEqual("My Gnarly Board");
        expect(error.error).toEqual("failed to save offline record, board 1234");
        cancelSyncTailWork();
        persistence.set('sync_progress', null);
      });
    });
  });

  it("should error on failure creating a changed record", function() {
    db_wait(function() {
      cancelSyncTailWork();
      unloadSyncStoreRecords();
      persistence.set('sync_progress', null);
      persistence.set('sync_status', null);
      LingoLinq.all_wait = true;
      queryLog.real_lookup = true;
      primeLocalSyncStorage([]);
      window.persistence = persistenceTarget() || persistence;
      persistence.set('online', false);
      var persistTarget = persistenceTarget();
      if (persistTarget) {
        persistTarget.set('online', false);
      }
      var record = null;
      var found_record = null;
      var created = null;

      stubOnPersistence('sync_boards', function() {
        return RSVP.resolve({});
      });

      var prevFindRecord = LingoLinq.store.findRecord.bind(LingoLinq.store);
      stub(LingoLinq.store, 'findRecord', function(type, id) {
        return prevFindRecord.apply(this, arguments).then(function(rec) {
          if (type === 'user' && String(id) === '1340' && rec && rec.reload) {
            stub(rec, 'reload', function() { return RSVP.resolve(rec); });
          }
          return rec;
        });
      });

      stub($, 'realAjax', function(options) {
        if(options.url === '/api/v1/users/1340') {
          return RSVP.resolve({user: {
            id: '1340',
            user_name: 'fred',
            avatar_url: 'data:image/png;base64,a0a'
          }});
        } else if(options.type === 'POST' && options.url === '/api/v1/boards') {
          if(found_record && options.data.board.key === found_record.key) {
            created = true;
            return RSVP.reject({});
          }
        }
        return RSVP.reject({});
      });
      stub(modal, 'error', function() { });
      stubOnPersistence('find_changed', function() {
        if (!found_record) {
          return RSVP.resolve([]);
        }
        return RSVP.resolve([
          {store: 'board', data: {raw: {id: found_record.id, key: found_record.key, name: found_record.name} }}
        ]);
      });

      var board = LingoLinq.store.createRecord('board', {key: 'ok/cool', name: "My Awesome Board"});
      board.save().then(function(res) {
        record = res;
      });

      waitsFor(function() { return record; });
      runs(function() {
        var boardKey = (record && record.get) ? record.get('key') : ((record.board && record.board.key) || record.key);
        var attempts = 0;
        var tryFind = function() {
          lingoLinqExtras.storage.find('board', boardKey).then(function(res) {
            found_record = res.raw;
          }, function() {
            attempts++;
            if (attempts < 50) {
              setTimeout(tryFind, 50);
            }
          });
        };
        tryFind();
      });
      var error = null;
      waitsFor(function() { return found_record; });
      runs(function() {
        expect(!!found_record.id.match(/^tmp_/)).toEqual(true);
        expect(!!found_record.key.match(/^tmp_.+\/cool/)).toEqual(true);
        expect(found_record.name).toEqual("My Awesome Board");
        later(function() {
          persistence.set('online', true);
          if (persistTarget) {
            persistTarget.set('online', true);
          }
          persistence.sync(1340).then(function() { dbg(); }, function(err) {
            error = err;
          });
        });
      });
      waitsFor(function() { return error; });
      runs(function() {
        expect(created).toEqual(true);
        expect(!!error.error.match(/failed to save offline record, board tmp_/)).toEqual(true);
        cancelSyncTailWork();
        persistence.set('sync_progress', null);
      });
    });
  });

  it("should upload a locally-created image file during sync", function() {
    db_wait(function() {
      var persistTarget = primeFindChangedSyncHarness('1340');
      setSyncOnline(false, persistTarget);
      var obj = EmberObject.create({
      });
      var controller = EmberObject.extend({
        send: function(message) {
          this.sentMessages[message] = arguments;
        },
        model: EmberObject.create()
      }).create({
        'currentUser': EmberObject.create({user_name: 'bob', profile_url: 'http://www.bob.com/bob'}),
        sentMessages: {},
        id: '456',
        licenseOptions: [],
        'board': {model: obj}
      });
      stub(editManager, 'controller', controller);
      stub(app_state, 'controller', controller);
      var button = EmberObject.extend({
        findContentLocally: function() {
          this.foundContentLocally = true;
          return RSVP.resolve(true);
        }
      }).create();
      pictureGrabber.setup(button, controller);
      controller.set('image_preview', {url: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAUAAAAFCAYAAACNbyblAAAAHElEQVQI12P4//8/w38GIAXDIBKE0DHxgljNBAAO9TXL0Y4OHwAAAABJRU5ErkJggg=='});
      var button_set = false;
      stub(editManager, 'change_button', function(id, args) {
        if(id === '456' && args.image_id === '123') { button_set = true; }
      });
      pictureGrabber.select_image_preview();

      var record = null;
      waitsFor(function() { return controller.get('model.image'); });
      runs(function() {
        expect(!!controller.get('model.image.id').match(/^tmp_/)).toEqual(true);
        expect(controller.get('model.image.url')).toEqual('data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAUAAAAFCAYAAACNbyblAAAAHElEQVQI12P4//8/w38GIAXDIBKE0DHxgljNBAAO9TXL0Y4OHwAAAABJRU5ErkJggg==');
        expect(controller.get('image_preview')).toEqual(null);
        setTimeout(function() {
          lingoLinqExtras.storage.find('image', controller.get('model.image.id')).then(function(res) {
            record = res.raw;
          });
        }, 50);
      });

      stub($, 'realAjax', function(options) {
        if(options.url === '/api/v1/users/1340') {
          return RSVP.resolve({user: {
            id: '1340',
            user_name: 'fred',
            avatar_url: 'data:image/png;base64,a0a'
          }});
        } else if(options.type === 'POST' && options.url === '/api/v1/images') {
          return RSVP.resolve({image: {
            id: '1432',
            url: 'http://example.com/pic.png'
          }});
        } else if(options.type === 'GET' && options.url === '/api/v1/images/1432') {
          return RSVP.resolve({image: {
            id: '1432',
            url: 'http://example.com/pic.png'
          }});
        }
        return RSVP.reject({});
      });

      var done = false;
      waitsFor(function() { return record; });
      runs(function() {
        later(function() {
          expect(!!record.id.match(/^tmp_/)).toEqual(true);
          expect(record.url).toEqual('data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAUAAAAFCAYAAACNbyblAAAAHElEQVQI12P4//8/w38GIAXDIBKE0DHxgljNBAAO9TXL0Y4OHwAAAABJRU5ErkJggg==');
          setSyncOnline(true, persistTarget);
          persistence.sync(1340).then(function() {
            done = true;
          }, function() {
            done = true;
          });
        });
      });
      waitsFor(function() { return done; });
      runs(function() {
        finishFindChangedSyncTest();
      });
    });
  });

  it("should upload a locally-created sound file during sync", function() {
    db_wait(function() {
      var persistTarget = primeFindChangedSyncHarness('1340');
      setSyncOnline(false, persistTarget);
      var obj = EmberObject.create({
      });
      var controller = EmberObject.extend({
        send: function(message) {
          this.sentMessages[message] = arguments;
        },
        model: EmberObject.create()
      }).create({
        'currentUser': EmberObject.create({user_name: 'bob', profile_url: 'http://www.bob.com/bob'}),
        sentMessages: {},
        id: '456',
        licenseOptions: [],
        'board': {model: obj}
      });
      stub(app_state, 'controller', controller);
      stub(editManager, 'controller', controller);
      var button = EmberObject.extend({
        findContentLocally: function() {
          this.foundContentLocally = true;
          return RSVP.resolve(true);
        }
      }).create();
      soundGrabber.setup(button, controller);
      controller.set('sound_preview', {url: 'data:audio/mp3;base64,iVBORw0KGgoAAAANSUhEUgAAAAUAAAAFCAYAAACNbyblAAAAHElEQVQI12P4//8/w38GIAXDIBKE0DHxgljNBAAO9TXL0Y4OHwAAAABJRU5ErkJggg=='});
      var button_set = false;
      stub(editManager, 'change_button', function(id, args) {
        if(id === '456' && args.sound_id === '123') { button_set = true; }
      });
      stub(window, 'Audio', function() {
        var res = {};
        function check() {
          if(res.src && res.ondurationchange) {
            res.ondurationchange();
          } else {
            setTimeout(check, 10);
          }
        }
        setTimeout(check, 10);
        return res;
      });
      soundGrabber.select_sound_preview();

      var record = null;
      waitsFor(function() { return controller.get('model.sound'); });
      runs(function() {
        expect(!!controller.get('model.sound.id').match(/^tmp_/)).toEqual(true);
        expect(controller.get('model.sound.url')).toEqual('data:audio/mp3;base64,iVBORw0KGgoAAAANSUhEUgAAAAUAAAAFCAYAAACNbyblAAAAHElEQVQI12P4//8/w38GIAXDIBKE0DHxgljNBAAO9TXL0Y4OHwAAAABJRU5ErkJggg==');
        expect(controller.get('sound_preview')).toEqual(null);
        setTimeout(function() {
          lingoLinqExtras.storage.find('sound', controller.get('model.sound.id')).then(function(res) {
            record = res.raw;
          });
        }, 50);
      });

      stub($, 'realAjax', function(options) {
        if(options.url === '/api/v1/users/1340') {
          return RSVP.resolve({user: {
            id: '1340',
            user_name: 'fred',
            avatar_url: 'data:image/png;base64,a0a'
          }});
        } else if(options.type === 'POST' && options.url === '/api/v1/sounds') {
          return RSVP.resolve({sound: {
            id: '1432',
            url: 'http://example.com/pic.png'
          }});
        } else if(options.type === 'GET' && options.url === '/api/v1/sounds/1432') {
          return RSVP.resolve({sound: {
            id: '1432',
            url: 'http://example.com/pic.png'
          }});
        }
        return RSVP.reject({});
      });

      var done = false;
      waitsFor(function() { return record; });
      runs(function() {
        later(function() {
          expect(!!record.id.match(/^tmp_/)).toEqual(true);
          expect(record.url).toEqual('data:audio/mp3;base64,iVBORw0KGgoAAAANSUhEUgAAAAUAAAAFCAYAAACNbyblAAAAHElEQVQI12P4//8/w38GIAXDIBKE0DHxgljNBAAO9TXL0Y4OHwAAAABJRU5ErkJggg==');
          setSyncOnline(true, persistTarget);
          persistence.sync(1340).then(function() {
            done = true;
          }, function() {
            done = true;
          });
        });
      });
      waitsFor(function() { return done; });
      runs(function() {
        finishFindChangedSyncTest();
      });
    });
  });

  it("should clear changed status of successfully-updated records on partial sync", function() {
    db_wait(function() {
      var persistTarget = primeFindChangedSyncHarness('1567');
      var boardId = '9238';
      var boardKey = 'freddy/partial-sync';
      var boardName = 'Partial Sync Board 9238';
      var record = null;
      var updated_record = null;
      var remote_updated = null;

      stub($, 'realAjax', function(options) {
        if(options.type === 'GET' && options.url === "/api/v1/users/1567") {
          return RSVP.resolve({ user: {
            id: '1567',
            user_name: 'freddy'
          }});
        } else if(options.type === 'POST' && options.url === "/api/v1/boards") {
          if(options.data.board.name === boardName) {
            return RSVP.resolve({ board: {
              id: boardId,
              name: 'Righteous Board'
            }});
          }
        } else if(options.type === 'PUT' && options.url === "/api/v1/boards/" + boardId) {
          if(options.data.board.name === "My Gnarly Board") {
            remote_updated = true;
            return RSVP.resolve({ board: {
              id: boardId,
              name: 'Stellar Board'
            }});
          }
        } else if(options.type === 'GET' && options.url === "/api/v1/boards/" + boardId) {
          return RSVP.resolve(boardAjaxGetResponse(
            boardId,
            boardKey,
            remote_updated ? 'Stellar Board' : boardName
          ));
        }
        return RSVP.reject({});
      });

      var board = LingoLinq.store.createRecord('board', {key: boardKey, name: boardName});
      board.save().then(function(res) {
        record = res;
      });

      waitsFor(function() { return record; });
      runs(function() {
        later(function() {
          expect(record.get('id')).toEqual(boardId);
          expect(record.get('name')).toEqual("Righteous Board");
          setSyncOnline(false, persistTarget);
          record.set('name', 'My Gnarly Board');
          record.save().then(function() {
            setTimeout(function() {
              lingoLinqExtras.storage.find('board', boardId).then(function(res) {
                updated_record = res;
              });
            }, 50);
          }, function() { dbg(); });
        }, 50);
      });
      var done = false;
      waitsFor(function() { return updated_record; });
      runs(function() {
        later(function() {
          expect(updated_record.raw.id).toEqual(boardId);
          expect(updated_record.raw.name).toEqual("My Gnarly Board");
          expect(updated_record.changed).toEqual(true);
          setSyncOnline(true, persistTarget);
          persistence.sync('1567').then(function() {
            done = true;
          }, function() {
            done = true;
          });
        }, 50);
      });
      var final_record = null;
      waitsFor(function() { return done && remote_updated; });
      runs(function() {
        setTimeout(function() {
          lingoLinqExtras.storage.find('board', boardId).then(function(res) {
            final_record = res;
          }, function() { dbg(); });
        }, 50);
      });
      waitsFor(function() { return final_record; });
      runs(function() {
        expect(final_record.raw.name).toEqual("Stellar Board");
        expect(final_record.changed).toEqual(false);
        finishFindChangedSyncTest();
      });
    });
  });

  it("should update all board links to sub-boards, images and sounds containing temporary identifiers as part of sync", function() {
    db_wait(function() {
      finishFindChangedSyncTest();
      var persistTarget = primeFindChangedSyncHarness('1567');
      stub(contentGrabbers, 'save_record', function(record) {
        return record.save();
      });
      var serverBoardId = '9334';
      var tmpBoardId = '9335';
      var imageId = '9336';
      var soundId = '9337';
      var serverBoardName = 'Tmp Link Server Board 9334';
      var tmpBoardName = 'Tmp Link Temp Board 9335';

      stub($, 'realAjax', function(options) {
        if(options.type == 'GET' && options.url == "/api/v1/users/1567") {
          return RSVP.resolve({ user: {
            id: '1567',
            user_name: 'freddy',
            avatar_url: 'data:image/png;base64,a000'
          }});
        } else if(options.type == 'POST' && options.url == "/api/v1/boards") {
          var board = options.data.board;
          if(board.name == serverBoardName) {
            return RSVP.resolve({ board: {
              id: serverBoardId,
              name: 'Righteous Board',
              buttons: board.buttons,
              order: board.order
            }});
          } else if(options.data.board.name == tmpBoardName) {
            return RSVP.resolve({ board: {
              id: tmpBoardId,
              name: 'Previously-Temp Board',
              buttons: board.buttons,
              order: board.order
            }});
          }
        } else if(options.type == 'PUT' && options.url == '/api/v1/boards/' + serverBoardId) {
          var res = options.data.board;
          res.id = serverBoardId;
          return RSVP.resolve({ board: res });
        } else if(options.type == 'PUT' && options.url == '/api/v1/boards/' + tmpBoardId) {
          var res = options.data.board;
          res.id = tmpBoardId;
          return RSVP.resolve({ board: res });
        } else if(options.type == 'POST' && options.url == '/api/v1/images') {
          return RSVP.resolve({ image: {
            id: imageId
          }});
        } else if(options.type == 'POST' && options.url == '/api/v1/sounds') {
          return RSVP.resolve({ sound: {
            id: soundId
          }});
        } else if(options.type == 'GET' && options.url == '/api/v1/images/' + imageId) {
          return RSVP.resolve({ image: {
            id: imageId
          }});
        } else if(options.type == 'GET' && options.url == '/api/v1/sounds/' + soundId) {
          return RSVP.resolve({ sound: {
            id: soundId
          }});
        } else if(options.type == 'GET' && options.url == '/api/v1/boards/' + serverBoardId) {
          return RSVP.resolve(boardAjaxGetResponse(serverBoardId, 'freddy/tmp-link-server', 'Righteous Board'));
        } else if(options.type == 'GET' && options.url == '/api/v1/boards/' + tmpBoardId) {
          return RSVP.resolve(boardAjaxGetResponse(tmpBoardId, 'freddy/tmp-link-temp', 'Previously-Temp Board'));
        }
        return RSVP.reject({});
      });

      var server_board, tmp_board, tmp_image, tmp_sound;
      var new_image, new_board, new_sound;
      var board = LingoLinq.store.createRecord('board', {key: 'freddy/tmp-link-server', name: serverBoardName});
      board.save().then(function(res) {
        server_board = res;
      });

      var temps_made = false;
      waitsFor(function() { return server_board; });
      runs(function() {
        setSyncOnline(false, persistTarget);
        later(function() {
          // create a temporary image
          // create a temporary sound
          // create a temporary board
          expect(server_board.get('id')).toEqual(serverBoardId);
          expect(server_board.get('name')).toEqual("Righteous Board");

          var board2 = LingoLinq.store.createRecord('board', {key: 'freddy/tmp-link-temp', name: tmpBoardName});
          board2.save().then(function(res) {
            tmp_board = res;
          });

          var image = LingoLinq.store.createRecord('image', {
            data_url: 'data:image/png;base64,abc'
          });
          image.save().then(function(res) {
            tmp_image = { id: res.get('id') };
          });

          var sound = LingoLinq.store.createRecord('sound', {
            data_url: 'data:audio/wav;base64,abc'
          });
          sound.save().then(function(res) {
            tmp_sound = { id: res.get('id') };
          });
        }, 50);
      });

      var server_board_updated, tmp_board_updated;
      waitsFor(function() { return server_board && tmp_image && tmp_sound && tmp_board; });
      runs(function() {
        // update the server-side board with links to all three temporary records
        // update the temporary board with links to all three temporary records
        emberRun(function() {
          var buttons = [
            {
              id: 1,
              image_id: tmp_image.id,
              sound_id: tmp_sound.id,
              load_board: {
                id: tmp_board.get('id'),
                key: tmp_board.get('key')
              }
            },
            {
              id: 2,
              load_board: {
                id: server_board.get('id'),
                key: server_board.get('key')
              }
            }
          ];
          var grid = {
            rows: 2,
            columns: 2,
            order: [[1, 2], [null, null]]
          };
          server_board.set('buttons', buttons);
          server_board.set('grid', grid);
          server_board.save().then(function() {
            server_board_updated = true;
          });
          tmp_board.set('buttons', buttons);
          tmp_board.set('grid', grid);
          tmp_board.save().then(function() {
            tmp_board_updated = true;
          });
        });
      });
      var synced = false;
      var sync_done = false;
      waitsFor(function() { return server_board_updated && tmp_board_updated; });
      runs(function() {
        var tmp_board_id = tmp_board.get('id');
        var tmp_image_id = tmp_image.id;
        var tmp_sound_id = tmp_sound.id;
        cancelSyncTailWork();
        persistence.set('sync_status', null);
        persistence.set('sync_progress', null);
        setSyncOnline(true, persistTarget);
        later(function() {
          persistence.known_missing = {};
          var persistRoot = persistenceTarget() || persistence;
          if (persistRoot) {
            persistRoot.known_missing = {};
          }
          persistence.sync(1567).then(function() {
            sync_done = true;
            // Do not cancelSyncTailWork here — remap/tail work may still be
            // rewriting tmp_* button links. Wait for harness settle + permanent
            // IDs in local DB before clearing temps / asserting.
            waitUntil(function() { return syncSettled(); }).then(function() {
              return RSVP.all([
                waitForBoardRaw(serverBoardId, boardHasPermanentButtonLinks, 80),
                waitForBoardRaw(tmpBoardId, boardHasPermanentButtonLinks, 80),
                expectMissingLocalRecord('board', tmp_board_id),
                expectMissingLocalRecord('image', tmp_image_id),
                expectMissingLocalRecord('sound', tmp_sound_id)
              ]);
            }).then(function(results) {
              server_board = results[0];
              new_board = results[1];
              var buttonSource = (new_board && new_board.buttons && new_board.buttons[0]) ? new_board :
                (server_board && server_board.buttons && server_board.buttons[0]) ? server_board : null;
              if (buttonSource) {
                new_image = { id: buttonSource.buttons[0].image_id };
                new_sound = { id: buttonSource.buttons[0].sound_id };
              }
              tmp_board = null;
              tmp_image = null;
              tmp_sound = null;
              synced = true;
            }, function() {
              synced = false;
            });
          }, function() {
            sync_done = true;
            synced = true;
          });
        }, 50);
      });
      // make sure the temporary image has a permanent id
      // make sure the temporary sound has a permanent id
      // make sure the temporary board has a permanent id
      waitsFor(function() {
        return waitForSyncDoneAndSettled(sync_done) && synced && !tmp_image && !tmp_sound && !tmp_board &&
          new_image && new_sound && new_board && new_board.buttons && new_board.buttons[0] &&
          server_board && server_board.buttons && server_board.buttons[0] &&
          boardHasPermanentButtonLinks(new_board) && boardHasPermanentButtonLinks(server_board);
      });
      runs(function() {
        cancelSyncTailWork();
        // make sure the temporary board points to the permanent sound and image and board ids
        expect(new_board && new_board.buttons && new_board.buttons[0]).toBeTruthy();
        expect(server_board && server_board.buttons && server_board.buttons[0]).toBeTruthy();
        expect(!!new_board.buttons[0].image_id.match(/^tmp_/)).toEqual(false);
        expect(!!new_board.buttons[0].sound_id.match(/^tmp_/)).toEqual(false);
        expect(!!new_board.buttons[0].load_board.id.match(/^tmp_/)).toEqual(false);
        expect(new_board.buttons[0].image_id).toEqual(new_image.id);
        expect(new_board.buttons[0].sound_id).toEqual(new_sound.id);
        expect(new_board.buttons[0].load_board.id).toEqual(new_board.id);
        // make sure the server-side board points to the permanent sound and image and board ids
        expect(!!server_board.buttons[0].image_id.match(/^tmp_/)).toEqual(false);
        expect(!!server_board.buttons[0].sound_id.match(/^tmp_/)).toEqual(false);
        expect(!!server_board.buttons[0].load_board.id.match(/^tmp_/)).toEqual(false);
        expect(server_board.buttons[0].image_id).toEqual(new_image.id);
        expect(server_board.buttons[0].sound_id).toEqual(new_sound.id);
        expect(server_board.buttons[0].load_board.id).toEqual(new_board.id);
        finishFindChangedSyncTest();
      });
    });
  });

  it("should delete changed stuff", function() {
    db_wait(function() {
      var board_cleared = false;
      var image_cleared = false;
      var sound_cleared = false;
      capabilities.dbman.clear('board', function() {
        board_cleared = true;
      });
      capabilities.dbman.clear('image', function() {
        image_cleared = true;
      });
      capabilities.dbman.clear('sound', function() {
        sound_cleared = true;
      });
      waitsFor(function() { return board_cleared && image_cleared && sound_cleared; });
      runs();
    });
  });

  it("should try to sync supervisee-related boards if there are any", function() {
    db_wait(function() {
      primeSuperviseeSyncHarness();
      var stores = [];
      var warnings = [];
      stubSuperviseeWarnings(warnings);
      stubStoreUrl( function(url, type) {
        stores.push(url);
        return RSVP.resolve({url: url});
      });
      stubOnPersistence( 'find_changed', function() { return RSVP.resolve([]); });
      queryLog.defineFixture({
        method: 'GET',
        type: 'user',
        response: RSVP.resolve({user: {
          id: '1340',
          user_name: 'fred',
          avatar_url: 'http://example.com/pic.png',
          preferences: {home_board: {id: '145'}},
          supervisees: [
            {id: '1', user_name: 'fiona'},
            {id: '2', user_name: 'alastar'}
          ]
        }}),
        id: "1340"
      });
      queryLog.defineFixture({
        method: 'GET',
        type: 'user',
        response: RSVP.resolve({user: {
          id: '1',
          user_name: 'fiona',
          avatar_url: 'http://example.com/pic2.png',
          permissions: {supervise: true},
          preferences: {home_board: {id: '177'}},
          supervisees: [
            {id: '3', user_name: 'dwight'}
          ]
        }}),
        id: "1"
      });
      queryLog.defineFixture({
        method: 'GET',
        type: 'user',
        response: RSVP.resolve({user: {
          id: '2',
          user_name: 'alastar',
          avatar_url: 'http://example.com/pic3.png',
          permissions: {supervise: true},
          preferences: {home_board: {id: '179'}},
        }}),
        id: "2"
      });
      queryLog.defineFixture({
        method: 'GET',
        type: 'user',
        response: RSVP.resolve({user: {
          id: '3',
          user_name: 'dwight',
          avatar_url: 'http://example.com/pic4.png',
          permissions: {supervise: true},
          preferences: {home_board: {id: '179'}},
        }}),
        id: "3"
      });
      queryLog.defineFixture({
        method: 'GET',
        type: 'board',
        response: RSVP.resolve({board: {
          id: '145',
          image_url: 'http://example.com/board.png',
          permissions: {},
          buttons: [
            {id: '1', image_id: 'i1', sound_id: 's1', load_board: {id: '167'}}
          ],
          grid: {
            rows: 1,
            columns: 1,
            order: [['1']]
          }
        },
          image: [
            {id: 'i1', url: 'http://example.com/image.png'}
          ],
          sound: [
            {id: 's1', url: 'http://example.com/sound.mp3'}
          ]
        }),
        id: '145'
      });
      queryLog.defineFixture({
        method: 'GET',
        type: 'board',
        response: RSVP.resolve({board: {
          id: '167',
          image_url: 'http://example.com/board2.png',
          permissions: {},
          buttons: [
            {id: '1', image_id: 'i2', load_board: {id: '178'}}
          ],
          grid: {
            rows: 1,
            columns: 1,
            order: [['1']]
          }
        },
          image: [
            {id: 'i2', url: 'http://example.com/image2.png'}
          ]
        }),
        id: '167'
      });
      queryLog.defineFixture({
        method: 'GET',
        type: 'board',
        response: RSVP.resolve({board: {
          id: '178',
          image_url: 'http://example.com/board3.png',
          permissions: {},
          buttons: [
            {id: '1', image_id: 'i3', load_board: {id: '178'}}
          ],
          grid: {
            rows: 1,
            columns: 1,
            order: [['1']]
          }
        },
          image: [
            {id: 'i3', url: 'http://example.com/image3.png'}
          ]
        }),
        id: '178'
      });
      queryLog.defineFixture({
        method: 'GET',
        type: 'board',
        response: RSVP.resolve({board: {
          id: '177',
          image_url: 'http://example.com/board4.png',
          permissions: {},
          buttons: [
            {id: '1', image_id: 'i4'}
          ],
          grid: {
            rows: 1,
            columns: 1,
            order: [['1']]
          }
        },
          image: [
            {id: 'i4', url: 'http://example.com/image4.png'}
          ]
        }),
        id: '177'
      });
      queryLog.defineFixture({
        method: 'GET',
        type: 'board',
        response: RSVP.resolve({board: {
          id: '179',
          image_url: 'http://example.com/board5.png',
          permissions: {},
          buttons: [
            {id: '1', image_id: 'i5'}
          ],
          grid: {
            rows: 1,
            columns: 1,
            order: [['1']]
          }
        },
          image: [
            {id: 'i5', url: 'http://example.com/image5.png'}
          ]
        }),
        id: '179'
      });
      queryLog.defineFixture({
        method: 'GET',
        type: 'image',
        response: RSVP.resolve({image: {id: 'i1', url: 'http://example.com/image.png'}}),
        id: 'i1'
      });
      queryLog.defineFixture({
        method: 'GET',
        type: 'image',
        response: RSVP.resolve({image: {id: 'i2', url: 'http://example.com/image2.png'}}),
        id: 'i2'
      });
      queryLog.defineFixture({
        method: 'GET',
        type: 'image',
        response: RSVP.resolve({image: {id: 'i3', url: 'http://example.com/image3.png'}}),
        id: 'i3'
      });
      queryLog.defineFixture({
        method: 'GET',
        type: 'image',
        response: RSVP.resolve({image: {id: 'i4', url: 'http://example.com/image4.png'}}),
        id: 'i4'
      });
      queryLog.defineFixture({
        method: 'GET',
        type: 'image',
        response: RSVP.resolve({image: {id: 'i5', url: 'http://example.com/image5.png'}}),
        id: 'i5'
      });
      queryLog.defineFixture({
        method: 'GET',
        type: 'sound',
        response: RSVP.resolve({sound: {id: 's1', url: 'http://example.com/sound.mp3'}}),
        id: 's1'
      });
      var done = false;
      persistence.sync(1340).then(function() {
        done = true;
      }, function() { done = true; });
      waitsFor(function() { return done; });
      runs(function() {
        expect(warnings).toEqual([]);
        expect(stores.indexOf('http://example.com/pic.png')).toNotEqual(-1);
        expect(stores.indexOf('http://example.com/pic2.png')).toNotEqual(-1);
        expect(stores.indexOf('http://example.com/pic3.png')).toNotEqual(-1);
        expect(stores.indexOf('http://example.com/pic4.png')).toEqual(-1);
        expect(stores.indexOf('http://example.com/board.png')).toNotEqual(-1);
        expect(stores.indexOf('http://example.com/board2.png')).toNotEqual(-1);
        expect(stores.indexOf('http://example.com/board3.png')).toNotEqual(-1);
        expect(stores.indexOf('http://example.com/board4.png')).toNotEqual(-1);
        expect(stores.indexOf('http://example.com/board5.png')).toNotEqual(-1);
        expect(stores.indexOf('http://example.com/image.png')).toNotEqual(-1);
        expect(stores.indexOf('http://example.com/image2.png')).toNotEqual(-1);
        expect(stores.indexOf('http://example.com/image3.png')).toNotEqual(-1);
        expect(stores.indexOf('http://example.com/image4.png')).toNotEqual(-1);
        expect(stores.indexOf('http://example.com/image5.png')).toNotEqual(-1);
        cancelSyncTailWork();
        persistence.set('sync_progress', null);
      });
    });
  });

  it("should warn but not fail if a supervisee's data is irretrievable", function() {
    db_wait(function() {
      primeSuperviseeSyncHarness();
      var stores = [];
      var warnings = [];
      stubSuperviseeWarnings(warnings);
      stubStoreUrl( function(url, type) {
        stores.push(url);
        console.log(url);
        return RSVP.resolve({url: url});
      });
      stubOnPersistence( 'find_changed', function() { return RSVP.resolve([]); });
      queryLog.defineFixture({
        method: 'GET',
        type: 'user',
        response: RSVP.resolve({user: {
          id: '1340',
          user_name: 'fred',
          avatar_url: 'http://example.com/pic.png',
          preferences: {home_board: {id: '145'}},
          supervisees: [
            {id: '1', user_name: 'fiona'},
            {id: '2', user_name: 'alastar'}
          ]
        }}),
        id: "1340"
      });
      queryLog.defineFixture({
        method: 'GET',
        type: 'user',
        response: RSVP.resolve({user: {
          id: '1',
          user_name: 'fiona',
          avatar_url: 'http://example.com/pic2.png',
          preferences: {home_board: {id: '177'}},
          supervisees: [
            {id: '3', user_name: 'dwight'}
          ]
        }}),
        id: "1"
      });
      queryLog.defineFixture({
        method: 'GET',
        type: 'board',
        response: RSVP.resolve({board: {
          id: '145',
          image_url: 'http://example.com/board.png',
          permissions: {},
          buttons: [
            {id: '1', image_id: '2', sound_id: '3', load_board: {id: '167'}}
          ],
          grid: {
            rows: 1,
            columns: 1,
            order: [['1']]
          }
        },
          image: [
            {id: '2', url: 'http://example.com/image.png'}
          ],
          sound: [
            {id: '3', url: 'http://example.com/sound.mp3'}
          ]
        }),
        id: '145'
      });
      queryLog.defineFixture({
        method: 'GET',
        type: 'board',
        response: RSVP.resolve({board: {
          id: '167',
          image_url: 'http://example.com/board.png',
          permissions: {},
          buttons: [
            {id: '1', image_id: '2', load_board: {id: '178'}}
          ],
          grid: {
            rows: 1,
            columns: 1,
            order: [['1']]
          }
        },
          image: [
            {id: '2', url: 'http://example.com/image2.png'}
          ]
        }),
        id: '167'
      });
      queryLog.defineFixture({
        method: 'GET',
        type: 'board',
        response: RSVP.resolve({board: {
          id: '178',
          image_url: 'http://example.com/board.png',
          permissions: {},
          buttons: [
            {id: '1', image_id: '2', load_board: {id: '178'}}
          ],
          grid: {
            rows: 1,
            columns: 1,
            order: [['1']]
          }
        },
          image: [
            {id: '2', url: 'http://example.com/image2.png'}
          ]
        }),
        id: '178'
      });
      queryLog.defineFixture({
        method: 'GET',
        type: 'sound',
        response: RSVP.resolve({sound: {id: '3', url: 'http://example.com/sound.mp3'}}),
        id: '3'
      });
      var tailDone = false;
      enableRealSyncBoards(stubOnPersistence, function() { tailDone = true; });
      chainPersistenceAjax(function(url, opts) {
        if (url.match(/\/boards\?ids=/)) {
          return RSVP.reject({});
        }
      });
      var done = false;
      persistence.sync(1340).then(function() {
        done = true;
      }, function() { done = true; });
      waitsFor(function() { return waitForSyncDoneAndSettled(done) && tailDone; });
      runs(function() {
        expect(warnings.some(function(w) { return w.indexOf('fiona') >= 0; })).toEqual(true);
        expect(warnings.some(function(w) { return w.indexOf('alastar') >= 0; })).toEqual(true); var fred_log = (persistence.get('sync_log') || []).filter(function(e) { return e.user_id === 'fred'; }).pop() || {}; expect(((fred_log.counters || {}).failures || {}).supervisee).toEqual(2); // review of #1371 (M3): both failed supervisees are counted
        expect(stores.indexOf('http://example.com/pic.png')).toNotEqual(-1);
        expect(stores.indexOf('http://example.com/pic2.png')).toEqual(-1);
        expect(stores.indexOf('http://example.com/pic3.png')).toEqual(-1);
        expect(stores.indexOf('http://example.com/pic4.png')).toEqual(-1);
        expect(stores.indexOf('http://example.com/board.png')).toNotEqual(-1);
        expect(stores.indexOf('http://example.com/board2.png')).toEqual(-1);
        expect(stores.indexOf('http://example.com/board3.png')).toEqual(-1);
        expect(stores.indexOf('http://example.com/image3.png')).toEqual(-1);
        cancelSyncTailWork();
        persistence.set('sync_progress', null);
        LingoLinq.sync_testing_real_boards = false;
      });
    });
  });

  it("should sync sidebar boards if defined", function() {
    db_wait(function() {
      primeSuperviseeSyncHarness();
      var stores = [];
      stubStoreUrl( function(url, type) {
        stores.push(url);
        console.log(url);
        return RSVP.resolve({url: url});
      });
      stubOnPersistence( 'find_changed', function() { return RSVP.resolve([]); });
      queryLog.defineFixture({
        method: 'GET',
        type: 'user',
        response: RSVP.resolve({user: {
          id: '1340',
          user_name: 'fred',
          avatar_url: 'http://example.com/pic.png',
          preferences: {home_board: {id: '145'}, sidebar_boards: [{key: 'maxine/sword'}, {}, {key: 'fred/bacon'}]}
        }}),
        id: "1340"
      });
      queryLog.defineFixture({
        method: 'GET',
        type: 'board',
        response: RSVP.resolve({board: {
          id: '145',
          key: 'fred/home',
          image_url: 'http://example.com/board.png',
          permissions: {},
          buttons: [],
          grid: { rows: 1, columns: 1, order: [['1']] }
        }}),
        id: '145'
      });
      var found1 = false;
      queryLog.defineFixture({
        method: 'GET',
        type: 'board',
        response: RSVP.resolve({board: {
          id: 'maxine/sword',
          key: 'maxine/sword',
          permissions: {},
          buttons: [],
          grid: { rows: 1, columns: 1, order: [['1']] }
        }}).then(function(res) {
          found1 = true;
          return res;
        }),
        id: "maxine/sword"
      });
      var found2 = false;
      queryLog.defineFixture({
        method: 'GET',
        type: 'board',
        response: RSVP.resolve({board: {
          id: 'fred/bacon',
          key: 'fred/bacon',
          permissions: {},
          buttons: [],
          grid: { rows: 1, columns: 1, order: [['1']] }
        }}).then(function(res) {
          found2 = true;
          return res;
        }),
        id: "fred/bacon"
      });
      var done = false;
      persistence.sync(1340).then(function() {
        done = true;
      }, function() { done = true; });
      waitsFor(function() { return done; });
      runs(function() {
        expect(found1).toEqual(true);
        expect(found2).toEqual(true);
        cancelSyncTailWork();
        persistence.set('sync_progress', null);
        LingoLinq.sync_testing_real_boards = false;
      });
    });
  });

  it("should query for fresh board_revisions", function() {
    db_wait(function() {
      var tailDone = false;
      primeBoardRevisionsSyncHarness(function() { tailDone = true; });
      var revisions_called = false;
      chainPersistenceAjax(function(url, opts) {
        if (url == '/api/v1/users/1340/board_revisions') {
          revisions_called = true;
          return RSVP.resolve({
            '145': 'current',
            '167': 'current',
            '178': 'current',
            '179': 'current'
          });
        }
      });

      var stores = [];
      stubStoreUrl( function(url, type) {
        stores.push(url);
        console.log(url);
        return RSVP.resolve({url: url});
      });
      var b1 = {
        id: '145',
        image_url: 'http://example.com/board.png',
        full_set_revision: 'not_current',
        permissions: {},
        image_urls: {},
        buttons: [
          {id: '1', image_id: '2', sound_id: '3', load_board: {id: '167'}}
        ],
        grid: {
          rows: 1,
          columns: 1,
          order: [['1']]
        }
      };
      var b2 = {
        id: '167',
        full_set_revision: 'not_current',
        permissions: {},
        image_urls: {},
        image_url: 'http://example.com/board.png',
        buttons: [
          {id: '1', image_id: '2', load_board: {id: '145'}},
          {id: '2', image_id: '2', load_board: {id: '178'}}
        ],
        grid: {
          rows: 1,
          columns: 1,
          order: [['1']]
        }
      };
      var b3 = {
        id: '178',
        full_set_revision: 'current',
        permissions: {},
        image_urls: {},
        image_url: 'http://example.com/board.png',
        buttons: [
          {id: '1', image_id: '2', load_board: {id: '145'}},
          {id: '2', image_id: '2', load_board: {id: '167'}},
          {id: '3', image_id: '2', load_board: {id: '179'}}
        ],
        grid: {
          rows: 1,
          columns: 1,
          order: [['1']]
        }
      };
      var b4 = {
        id: '179',
        full_set_revision: 'whatever',
        permissions: {},
        image_urls: {},
        image_url: 'http://example.com/board.png',
        buttons: [
          {id: '1', image_id: '2'}
        ],
        grid: {
          rows: 1,
          columns: 1,
          order: [['1']]
        }
      };

      var revisions = {};
      revisions[b1.id] = b1.full_set_revision;
      revisions[b2.id] = b2.full_set_revision;
      revisions[b3.id] = b3.full_set_revision;
      revisions[b4.id] = b4.full_set_revision;

      persistence.url_uncache = {
        'http://www.example.com/pic.png': true
      };
      primeLocalSyncStorage([
        {id: '2', url: 'http://www.example.com/pic.png'}
      ]);
      var store_promises = [];
      store_promises.push(persistence.store('board', b1, b1.id));
      store_promises.push(persistence.store('board', b2, b2.id));
      store_promises.push(persistence.store('board', b3, b3.id));
      store_promises.push(persistence.store('board', b4, b4.id));
      store_promises.push(persistence.store('image', {id: '2', url: 'http://www.example.com/pic.png'}, '2'));
      store_promises.push(persistence.store('dataCache', {url: 'http://www.example.com/pic.png', content_type: 'image/png', data_uri: 'data:image/png;base64,a0a'}, 'http://www.example.com/pic.png'));
      store_promises.push(persistence.store('settings', revisions, 'synced_full_set_revisions'));


      var stored = false;
      RSVP.all_wait(store_promises).then(function() {
        return waitForBoardsStored(['145', '167', '178', '179']);
      }).then(function() {
        later(function() {
          stored = true;
        }, 100);
      }, function() {
        stored = true;
      });

      var done = false;
      waitsFor(function() { return stored; });
      runs(function() {
        LingoLinq.all_wait = true;
        queryLog.real_lookup = true;

        b1.full_set_revision = 'current';
        b2.full_set_revision = 'current';
        b3.full_set_revision = 'current';
        b4.full_set_revision = 'current';
        refreshBoardsInStore([b1, b2, b3, b4], { fresh: true });
        stubOnPersistence( 'find_changed', function() { return RSVP.resolve([]); });
        stub($, 'realAjax', function(options) {
          if(options.url === '/api/v1/users/1340') {
            return RSVP.resolve({user: {
              id: '1340',
              user_name: 'fred',
              avatar_url: 'http://example.com/pic.png',
              preferences: {home_board: {id: '145'}}
            }});
          } else if(options.url == '/api/v1/boards/145') {
            return RSVP.resolve({
              board: b1
            });
          } else if(options.url == '/api/v1/boards/167') {
            return RSVP.resolve({
              board: b2
            });
          } else if(options.url == '/api/v1/boards/178') {
            return RSVP.resolve({
              board: b3
            });
          } else if(options.url == '/api/v1/boards/179') {
            return RSVP.resolve({
              board: b4
            });
          } else if(options.url && options.url.match(/\/api\/v1\/buttonsets\//)) {
            return RSVP.resolve({ buttonset: { buttons: [], full_set_revision: 'current' } });
          }
          return RSVP.reject({});
        });
        later(function() {
          window.persistence = persistenceTarget() || persistence;
          persistence.known_missing = {};
          cancelSyncTailWork();
          persistence.set('sync_status', null);
          persistence.set('sync_progress', null);
          persistence.sync(1340).then(function() {
            done = true;
          }, function() { done = true; });
        }, 50);
      });
      waitsFor(function() { return waitForSyncDoneAndSettled(done) && tailDone; });
      runs(function() {
        expect(revisions_called).toEqual(true);
        cancelSyncTailWork();
        persistence.set('sync_progress', null);
        LingoLinq.sync_testing_real_boards = false;
      });
    });
  });

  it("should not try to download boards that match the fresh revision from board_revisions", function() {
    db_wait(function() {
      var tailDone = false;
      primeBoardRevisionsSyncHarness(function() { tailDone = true; });
      persistence.known_missing = {};
      var revisions_called = false;
      var reloads = {};

      var stores = [];
      stubStoreUrl( function(url, type) {
        stores.push(url);
        console.log(url);
        return RSVP.resolve({url: url});
      });
      var b1 = {
        id: '145',
        image_url: 'http://example.com/board.png',
        full_set_revision: 'not_current',
        permissions: {},
        current_revision: 'current',
        image_urls: {},
        buttons: [
          {id: '1', image_id: '2', sound_id: '3', load_board: {id: '167'}}
        ],
        grid: {
          rows: 1,
          columns: 1,
          order: [['1']]
        }
      };
      var b2 = {
        id: '167',
        full_set_revision: 'not_current',
        permissions: {},
        current_revision: 'current',
        image_urls: {},
        image_url: 'http://example.com/board.png',
        buttons: [
          {id: '1', image_id: '2', load_board: {id: '145'}},
          {id: '2', image_id: '2', load_board: {id: '178'}}
        ],
        grid: {
          rows: 1,
          columns: 1,
          order: [['1']]
        }
      };
      var b3 = {
        id: '178',
        full_set_revision: 'current',
        permissions: {},
        current_revision: 'not_current',
        image_urls: {},
        image_url: 'http://example.com/board.png',
        buttons: [
          {id: '1', image_id: '2', load_board: {id: '145'}},
          {id: '2', image_id: '2', load_board: {id: '167'}},
          {id: '3', image_id: '2', load_board: {id: '179'}}
        ],
        grid: {
          rows: 1,
          columns: 1,
          order: [['1']]
        }
      };
      var b4 = {
        id: '179',
        full_set_revision: 'whatever',
        permissions: {},
        current_revision: 'current',
        image_urls: {},
        image_url: 'http://example.com/board.png',
        buttons: [
          {id: '1', image_id: '2'}
        ],
        grid: {
          rows: 1,
          columns: 1,
          order: [['1']]
        }
      };

      chainPersistenceAjax(function(url, opts) {
        if (url == '/api/v1/users/1340/board_revisions') {
          revisions_called = true;
          return RSVP.resolve({
            '145': 'current',
            '167': 'current',
            '178': 'current',
            '179': 'current'
          });
        }
      });

      var revisions = {};
      revisions[b1.id] = b1.full_set_revision;
      revisions[b2.id] = b2.full_set_revision;
      revisions[b3.id] = b3.full_set_revision;
      revisions[b4.id] = b4.full_set_revision;

      persistence.url_uncache = {
        'http://www.example.com/pic.png': true
      };
      primeLocalSyncStorage([
        {id: '2', url: 'http://www.example.com/pic.png'}
      ]);
      var store_promises = [];
      store_promises.push(persistence.store('board', b1, b1.id));
      store_promises.push(persistence.store('board', b2, b2.id));
      store_promises.push(persistence.store('board', b3, b3.id));
      store_promises.push(persistence.store('board', b4, b4.id));
      store_promises.push(persistence.store('image', {id: '2', url: 'http://www.example.com/pic.png'}, '2'));
      store_promises.push(persistence.store('dataCache', {url: 'http://www.example.com/pic.png', content_type: 'image/png', data_uri: 'data:image/png;base64,a0a'}, 'http://www.example.com/pic.png'));
      store_promises.push(persistence.store('settings', revisions, 'synced_full_set_revisions'));


      var stored = false;
      RSVP.all_wait(store_promises).then(function() {
        return waitForBoardsStored(['145', '167', '178', '179']);
      }).then(function() {
        b1.full_set_revision = 'current';
        b2.full_set_revision = 'current';
        b3.full_set_revision = 'current';
        b4.full_set_revision = 'current';
        return persistence.store('settings', {
          '145': 'current',
          '167': 'current',
          '178': 'current',
          '179': 'current'
        }, 'synced_full_set_revisions');
      }).then(function() {
        if (typeof app_state.set === 'function') {
          app_state.set('refresh_stamp', null);
          app_state.set('short_refresh_stamp', null);
          app_state.set('medium_refresh_stamp', null);
        }
        refreshBoardsInStore([b1, b2, b3, b4], { fresh: true });
        return RSVP.all([
          persistence.store('board', b1, b1.id),
          persistence.store('board', b2, b2.id),
          persistence.store('board', b3, b3.id),
          persistence.store('board', b4, b4.id)
        ]);
      }).then(function() {
        later(function() {
          stored = true;
        }, 100);
      }, function() {
        dbg();
      });

      var done = false;
      waitsFor(function() { return stored; });
      runs(function() {
        LingoLinq.all_wait = true;
        queryLog.real_lookup = true;

        reloads = {};
        stubBoardReloadTracking([b1, b2, b3, b4], reloads);
        stubOnPersistence( 'find_changed', function() { return RSVP.resolve([]); });
        stub($, 'realAjax', function(options) {
          if(options.url === '/api/v1/users/1340') {
            return RSVP.resolve({user: {
              id: '1340',
              user_name: 'fred',
              avatar_url: 'http://example.com/pic.png',
              preferences: {home_board: {id: '145'}}
            }});
          } else if(options.url == '/api/v1/boards/145') {
            return RSVP.resolve({
              board: b1
            });
          } else if(options.url == '/api/v1/boards/167') {
            return RSVP.resolve({
              board: b2
            });
          } else if(options.url == '/api/v1/boards/178') {
            return RSVP.resolve({
              board: b3
            });
          } else if(options.url == '/api/v1/boards/179') {
            return RSVP.resolve({
              board: b4
            });
          } else if(options.url && options.url.match(/\/api\/v1\/buttonsets\//)) {
            return RSVP.resolve({ buttonset: { buttons: [], full_set_revision: 'current' } });
          }
          return RSVP.reject({});
        });
        later(function() {
          window.persistence = persistenceTarget() || persistence;
          persistence.known_missing = {};
          cancelSyncTailWork();
          persistence.set('sync_status', null);
          persistence.set('sync_progress', null);
          persistence.sync(1340).then(function() {
            done = true;
          }, function() { done = true; });
        }, 50);
      });
      waitsFor(function() { return waitForSyncDoneAndSettled(done) && tailDone; });
      runs(function() {
        expect(revisions_called).toEqual(true);
        expect(reloads['178']).toEqual(true);
        expect(reloads['145']).toEqual(undefined);
        expect(reloads['167']).toEqual(undefined);
        expect(reloads['179']).toEqual(undefined);
        cancelSyncTailWork();
        persistence.set('sync_progress', null);
        LingoLinq.sync_testing_real_boards = false;
      });
    });
  });

  it("should try to download boards that don't match the fresh revision from board_revisions, even if they otherwise seem ok", function() {
    db_wait(function() {
      var tailDone = false;
      primeBoardRevisionsSyncHarness(function() { tailDone = true; });
      persistence.known_missing = {};
      var revisions_called = false;
      var reloads = {};

      var stores = [];
      stubStoreUrl( function(url, type) {
        stores.push(url);
        console.log(url);
        return RSVP.resolve({url: url});
      });
      var b1 = {
        id: '145',
        image_url: 'http://example.com/board.png',
        full_set_revision: 'not_current',
        permissions: {},
        current_revision: 'not_current',
        image_urls: {},
        buttons: [
          {id: '1', image_id: '2', sound_id: '3', load_board: {id: '167'}}
        ],
        grid: {
          rows: 1,
          columns: 1,
          order: [['1']]
        }
      };
      var b2 = {
        id: '167',
        full_set_revision: 'not_current',
        permissions: {},
        current_revision: 'not_current',
        image_urls: {},
        image_url: 'http://example.com/board.png',
        buttons: [
          {id: '1', image_id: '2', load_board: {id: '145'}},
          {id: '2', image_id: '2', load_board: {id: '178'}}
        ],
        grid: {
          rows: 1,
          columns: 1,
          order: [['1']]
        }
      };
      var b3 = {
        id: '178',
        full_set_revision: 'current',
        permissions: {},
        current_revision: 'not_current',
        image_urls: {},
        image_url: 'http://example.com/board.png',
        buttons: [
          {id: '1', image_id: '2', load_board: {id: '145'}},
          {id: '2', image_id: '2', load_board: {id: '167'}},
          {id: '3', image_id: '2', load_board: {id: '179'}}
        ],
        grid: {
          rows: 1,
          columns: 1,
          order: [['1']]
        }
      };
      var b4 = {
        id: '179',
        full_set_revision: 'whatever',
        permissions: {},
        current_revision: 'not_current',
        image_urls: {},
        image_url: 'http://example.com/board.png',
        buttons: [
          {id: '1', image_id: '2'}
        ],
        grid: {
          rows: 1,
          columns: 1,
          order: [['1']]
        }
      };

      chainPersistenceAjax(function(url, opts) {
        if (url == '/api/v1/users/1340/board_revisions') {
          revisions_called = true;
          return RSVP.resolve({
            '145': 'current',
            '167': 'current',
            '178': 'current',
            '179': 'current'
          });
        }
      });

      var revisions = {};
      revisions[b1.id] = b1.full_set_revision;
      revisions[b2.id] = b2.full_set_revision;
      revisions[b3.id] = b3.full_set_revision;
      revisions[b4.id] = b4.full_set_revision;

      persistence.url_uncache = {
        'http://www.example.com/pic.png': true
      };
      primeLocalSyncStorage([
        {id: '2', url: 'http://www.example.com/pic.png'}
      ]);
      var store_promises = [];
      store_promises.push(persistence.store('board', b1, b1.id));
      store_promises.push(persistence.store('board', b2, b2.id));
      store_promises.push(persistence.store('board', b3, b3.id));
      store_promises.push(persistence.store('board', b4, b4.id));
      store_promises.push(persistence.store('image', {id: '2', url: 'http://www.example.com/pic.png'}, '2'));
      store_promises.push(persistence.store('dataCache', {url: 'http://www.example.com/pic.png', content_type: 'image/png', data_uri: 'data:image/png;base64,a0a'}, 'http://www.example.com/pic.png'));
      store_promises.push(persistence.store('settings', revisions, 'synced_full_set_revisions'));


      var stored = false;
      RSVP.all_wait(store_promises).then(function() {
        return waitForBoardsStored(['145', '167', '178', '179']);
      }).then(function() {
        b1.full_set_revision = 'current';
        b2.full_set_revision = 'current';
        b3.full_set_revision = 'current';
        b4.full_set_revision = 'current';
        if (typeof app_state.set === 'function') {
          app_state.set('refresh_stamp', null);
          app_state.set('short_refresh_stamp', null);
          app_state.set('medium_refresh_stamp', null);
        }
        refreshBoardsInStore([b1, b2, b3, b4], { fresh: true });
        return RSVP.all([
          persistence.store('board', b1, b1.id),
          persistence.store('board', b2, b2.id),
          persistence.store('board', b3, b3.id),
          persistence.store('board', b4, b4.id)
        ]);
      }).then(function() {
        later(function() {
          stored = true;
        }, 100);
      }, function() {
        stored = true;
      });

      var done = false;
      waitsFor(function() { return stored; });
      runs(function() {
        LingoLinq.all_wait = true;
        queryLog.real_lookup = true;

        reloads = {};
        stubBoardReloadTracking([b1, b2, b3, b4], reloads);
        [b1, b2, b3, b4].forEach(function(board) {
          var rec = LingoLinq.store.peekRecord('board', board.id);
          if (rec && rec.load_button_set) {
            stub(rec, 'load_button_set', function() {
              return RSVP.resolve(rec.get('buttons') || []);
            });
          }
        });
        stubOnPersistence( 'find_changed', function() { return RSVP.resolve([]); });
        stub($, 'realAjax', function(options) {
          if(options.url === '/api/v1/users/1340') {
            return RSVP.resolve({user: {
              id: '1340',
              user_name: 'fred',
              avatar_url: 'http://example.com/pic.png',
              preferences: {home_board: {id: '145'}}
            }});
          } else if(options.url == '/api/v1/boards/145') {
            return RSVP.resolve({
              board: b1
            });
          } else if(options.url == '/api/v1/boards/167') {
            return RSVP.resolve({
              board: b2
            });
          } else if(options.url == '/api/v1/boards/178') {
            return RSVP.resolve({
              board: b3
            });
          } else if(options.url == '/api/v1/boards/179') {
            return RSVP.resolve({
              board: b4
            });
          } else if(options.url && options.url.match(/\/api\/v1\/buttonsets\//)) {
            return RSVP.resolve({ buttonset: { buttons: [], full_set_revision: 'current' } });
          }
          return RSVP.reject({});
        });
        later(function() {
          window.persistence = persistenceTarget() || persistence;
          persistence.known_missing = {};
          cancelSyncTailWork();
          persistence.set('sync_status', null);
          persistence.set('sync_progress', null);
          persistence.sync(1340).then(function() {
            done = true;
          }, function() { done = true; });
        }, 50);
      });
      waitsFor(function() { return waitForSyncDoneAndSettled(done) && tailDone; });
      runs(function() {
        expect(revisions_called).toEqual(true);
        expect(reloads).toEqual({
          '145': true,
          '167': true,
          '178': true,
          '179': true
        });
        cancelSyncTailWork();
        persistence.set('sync_progress', null);
        LingoLinq.sync_testing_real_boards = false;
      });
    });
  });

  describe("board_lookup", function() {
    afterEach(function() {
      cancelSyncTailWork();
      unloadSyncStoreRecords();
      persistence.set('sync_progress', null);
      persistence.set('sync_status', null);
    });

    it("should set lookups", function() {
      var done = false;
      persistence.set('sync_progress', {});
      persistence.board_lookup('asdf', {}).then(null, function() {
        done = true;
      });
      waitsFor(function() { return done; });
      runs(function() {
        expect(persistence.get('sync_progress.key_lookups')['asdf']).toNotEqual(undefined);
        expect(persistence.get('sync_progress.board_statuses')).toEqual([]);
      });
    });

    it("should look up the same board only once", function() {
      persistence.set('sync_progress', {});
      var lookups = 0;
      stub(LingoLinq.store, 'findRecord', function(type, id) {
        if(type == 'board' && id == '1_00') {
          lookups++;
          var obj = EmberObject.create({
            fresh: true,
            permissions: {},
          });
          obj.reload = function() { return RSVP.resolve(obj); };
          return RSVP.resolve(obj);
        }
      });
      var dones = 0;
      var done_check = function() {
        dones++;
      };
      for(var idx = 0; idx < 3; idx++) {
        persistence.board_lookup('1_00', {}).then(done_check);
      }
      waitsFor(function() { return dones == 3; });
      runs(function() {
        expect(lookups).toEqual(1);
        expect(persistence.get('sync_progress.key_lookups')['1_00']).toNotEqual(undefined);
        expect(persistence.get('sync_progress.board_statuses')).toEqual([{
          id: '1_00', key: undefined, status: 'downloaded'
        }]);
      });
    });

    it("should reload if peeked", function() {
      persistence.set('sync_progress', {sync_id: 'reload-count'}); begin_counters('reload-count'); // review of #1371: board_lookup leaves the count of a reload to the adapter
      var rec = EmberObject.create({
        fresh: true
      });
      stub(rec, 'reload', function() {
        rec.reloaded = true;
        return RSVP.resolve(rec);
      });
      stub(LingoLinq.store, 'peekRecord', function(type, id) {
        if(type == 'board' && id == '1_00') {
          return rec;
        }
      });
      stub(LingoLinq.store, 'findRecord', function(type, id) {
        if(type == 'board' && id == '1_00') {
          rec.set('permissions', {});
          return RSVP.resolve(rec);
        }
      });
      var done = false;
      persistence.board_lookup('1_00', {}).then(function() {
        done = true;
      });
      waitsFor(function() { return done; });
      runs(function() {
        expect(persistence.get('sync_progress.key_lookups')['1_00']).toNotEqual(undefined);
        expect(persistence.get('sync_progress.board_statuses')).toEqual([{
          id: '1_00', key: undefined, status: 're-downloaded'
        }]);
        expect(rec.reloaded).toEqual(true); expect((counters_finish('reload-count') || {boards: {}}).boards.fetched).toEqual(0); // the adapter counts a reload the server answers (utils/persistence.js DSExtend; tested in "a sync downloads and saves a board that was current in memory only"); counting here too would count it twice
      });
    });

    it("should reload if a key passed as id", function() {
      persistence.set('sync_progress', {});
      var rec = EmberObject.create({
        fresh: true,
        key: 'as/df'
      });
      rec.set('id', '1_00');
      stub(rec, 'reload', function() {
        rec.reloaded = true;
        return RSVP.resolve(rec);
      });
      stub(LingoLinq.store, 'findRecord', function(type, id) {
        if(type == 'board' && id == 'as/df') {
          rec.set('permissions', {});
          return RSVP.resolve(rec);
        }
      });
      var done = false;

      persistence.board_lookup('as/df', {}).then(function() {
        done = true;
      });
      waitsFor(function() { return done; });
      runs(function() {
        expect(persistence.get('sync_progress.key_lookups')['as/df']).toNotEqual(undefined);
        expect(persistence.get('sync_progress.board_statuses')).toEqual([{
          id: 'as/df', key: 'as/df', status: 're-downloaded'
        }]);
        expect(rec.reloaded).toEqual(true);
      });
    });

    it("should reload if not fresh", function() {
      persistence.set('sync_progress', {});
      var rec = EmberObject.create({
        fresh: false
      });
      stub(rec, 'reload', function() {
        rec.reloaded = true;
        return RSVP.resolve(rec);
      });
      stub(LingoLinq.store, 'findRecord', function(type, id) {
        if(type == 'board' && id == '1_00') {
          rec.set('permissions', {});
          return RSVP.resolve(rec);
        }
      });
      var done = false;
      persistence.board_lookup('1_00', {}).then(function() {
        done = true;
      });
      waitsFor(function() { return done; });
      runs(function() {
        expect(persistence.get('sync_progress.key_lookups')['1_00']).toNotEqual(undefined);
        expect(persistence.get('sync_progress.board_statuses')).toEqual([{
          id: '1_00', key: undefined, status: 're-downloaded'
        }]);
        expect(rec.reloaded).toEqual(true);
      });
    });

    // Finding 1 (docs/task-management/2026-11-16_offline-boards-page.md): a reload the adapter answered from the device
    // copy (its old `retrieved` stamp) is not a server answer; only a record stamped after the ask is. The service's
    // board_lookup records which (sync_progress.answered), and the finished entry carries it for the offline list.
    it("records a reload as answered only when the server stamped it after the ask", function() {
      var target = persistenceTarget() || persistence;
      var long_ago = (new Date()).getTime() - 3600000;
      var lookup = function(id, restamp) {
        var rec = EmberObject.create({ id: id, key: 'other/' + id, fresh: false, retrieved: long_ago });
        stub(rec, 'reload', function() { if(restamp) { rec.set('retrieved', (new Date()).getTime()); } return RSVP.resolve(rec); });
        return rec;
      };
      var device_copy = lookup('1_d', false);
      var answer = lookup('1_s', true);
      stub(LingoLinq.store, 'findRecord', function(type, id) {
        var rec = id == '1_d' ? device_copy : answer;
        rec.set('permissions', {});
        return RSVP.resolve(rec);
      });
      target.set('sync_progress', {});
      var done = 0;
      target.board_lookup('1_d', {}).then(function() { done++; });
      target.board_lookup('1_s', {}).then(function() { done++; });
      waitsFor(function() { return done == 2; });
      runs(function() {
        var answered = Object.keys(target.get('sync_progress.answered') || {}).sort();
        expect(answered).toEqual(['1_s', 'other/1_s']);
        target.set('sync_progress', null);
      });
    });

    it("should not reload if fresh, numerical id and not peeked", function() {
      persistence.set('sync_progress', {});
      var rec = EmberObject.create({
        fresh: true,
        current_revision: 'asdf'
      });
      stub(rec, 'reload', function() {
        rec.reloaded = true;
        return RSVP.resolve(rec);
      });
      stub(LingoLinq.store, 'findRecord', function(type, id) {
        if(type == 'board' && id == '1_00') {
          rec.set('permissions', {});
          return RSVP.resolve(rec);
        }
      });
      var done = false;
      persistence.board_lookup('1_00', {}, {'1_00': 'asdf'}).then(function() {
        done = true;
      });
      waitsFor(function() { return done; });
      runs(function() {
        expect(persistence.get('sync_progress.key_lookups')['1_00']).toNotEqual(undefined);
        expect(persistence.get('sync_progress.board_statuses')).toEqual([{
          id: '1_00', key: undefined, status: 'downloaded'
        }]);
        expect(rec.reloaded).toEqual(undefined);
      });
    });

    it("should not reload if safely_cached without cache mismatch", function() {
      persistence.set('sync_progress', {});
      var rec = EmberObject.create({
        fresh: false
      });
      stub(rec, 'reload', function() {
        rec.reloaded = true;
        return RSVP.resolve(rec);
      });
      stub(LingoLinq.store, 'findRecord', function(type, id) {
        if(type == 'board' && id == '1_00') {
          rec.set('permissions', {});
          rec.set('image_urls', ['http://www.example.com/pic.png']);
          return RSVP.resolve(rec);
        }
      });
      var done = false;
      persistence.board_lookup('1_00', {'1_00': true}).then(function() {
        done = true;
      });
      waitsFor(function() { return done; });
      runs(function() {
        expect(persistence.get('sync_progress.key_lookups')['1_00']).toNotEqual(undefined);
        expect(persistence.get('sync_progress.board_statuses')).toEqual([{
          id: '1_00', key: undefined, status: 'cached'
        }]);
        expect(rec.reloaded).toEqual(undefined);
      });
    });

    it("should reload if safely_cached with cache mismatch", function() {
      persistence.set('sync_progress', {});
      var rec = EmberObject.create({
        fresh: false
      });
      stub(rec, 'reload', function() {
        rec.reloaded = true;
        return RSVP.resolve(rec);
      });
      stub(LingoLinq.store, 'findRecord', function(type, id) {
        if(type == 'board' && id == '1_00') {
          rec.set('permissions', {});
          return RSVP.resolve(rec);
        }
      });
      var done = false;
      persistence.board_lookup('1_00', {'1_00': true}, {'1_00': 'asdf'}).then(function() {
        done = true;
      });
      waitsFor(function() { return done; });
      runs(function() {
        expect(persistence.get('sync_progress.key_lookups')['1_00']).toNotEqual(undefined);
        expect(persistence.get('sync_progress.board_statuses')).toEqual([{
          id: '1_00', key: undefined, status: 're-downloaded'
        }]);
        expect(rec.reloaded).toEqual(true);
      });
    });

    it("should not reload if not safely_cached but has a cache match", function() {
      persistence.set('sync_progress', {});
      var rec = EmberObject.create({
        fresh: false,
        current_revision: 'asdf'
      });
      stub(rec, 'reload', function() {
        rec.reloaded = true;
        return RSVP.resolve(rec);
      });
      stub(LingoLinq.store, 'findRecord', function(type, id) {
        if(type == 'board' && id == '1_00') {
          rec.set('permissions', {});
          return RSVP.resolve(rec);
        }
      });
      var done = false;
      persistence.board_lookup('1_00', {}, {'1_00': 'asdf'}).then(function() {
        done = true;
      });
      waitsFor(function() { return done; });
      runs(function() {
        expect(persistence.get('sync_progress.key_lookups')['1_00']).toNotEqual(undefined);
        expect(persistence.get('sync_progress.board_statuses')).toEqual([{
          id: '1_00', key: undefined, status: 'cached'
        }]);
        expect(rec.reloaded).toEqual(undefined);
      });
    });

    it("should store board status on result", function() {
      persistence.set('sync_progress', {});
      var rec = EmberObject.create({
        fresh: false,
        current_revision: 'asdf'
      });
      stub(rec, 'reload', function() {
        rec.reloaded = true;
        return RSVP.resolve(rec);
      });
      stub(LingoLinq.store, 'findRecord', function(type, id) {
        if(type == 'board' && id == '1_00') {
          rec.set('permissions', {});
          return RSVP.resolve(rec);
        }
      });
      var done = false;
      persistence.board_lookup('1_00', {}, {'1_00': 'asdf'}).then(function() {
        done = true;
      });
      waitsFor(function() { return done; });
      runs(function() {
        expect(persistence.get('sync_progress.key_lookups')['1_00']).toNotEqual(undefined);
        expect(persistence.get('sync_progress.board_statuses')).toEqual([{
          id: '1_00', key: undefined, status: 'cached'
        }]);
        expect(rec.reloaded).toEqual(undefined);
      });
    });
  });

  // Offline copies of boards a synced user can no longer view (utils/board_revocation.js).
  // board_revisions (include_revoked=1) lists them as revoked_ids and leaves them out of the
  // revisions map. The sync must pass over such a board (it is not a sync error), and mark the
  // local copy once the whole sync succeeded; a failed revisions request marks nothing.
  // In the app the sync runs on services/persistence.js (the utils/persistence.js export forwards
  // to window.persistence). The 'utils' case hides the service's sync() so the utils copy's
  // sync and sync_boards run, keeping the hooks there covered too (state stays on the service).
  describe("revoked boards", function() {
    var denied_body = {error: 'Not authorized', unauthorized: true, permission: 'view', status: 400};

    function revokedBoards() {
      var grid = {rows: 1, columns: 1, order: [['1']]};
      return [
        {id: '1_145', key: 'fred/home', full_set_revision: 'current', permissions: {}, current_revision: 'current', image_urls: {}, image_url: 'http://example.com/board.png',
          buttons: [{id: '1', image_id: '2', load_board: {id: '1_167'}}], grid: grid},
        {id: '1_167', key: 'fred/next', full_set_revision: 'current', permissions: {}, current_revision: 'current', image_urls: {}, image_url: 'http://example.com/board.png',
          buttons: [{id: '1', image_id: '2', load_board: {id: '1_178'}}], grid: grid},
        {id: '1_178', key: 'other/shared', full_set_revision: 'current', permissions: {}, current_revision: 'current', image_urls: {}, image_url: 'http://example.com/board.png',
          buttons: [{id: '1', image_id: '2'}], grid: grid}
      ];
    }

    function runRevokedSync(revisionsAnswer, outcome, impl) {
      var tailDone = false;
      primeBoardRevisionsSyncHarness(function() { tailDone = true; });
      boardRevocation.reset_for_tests();
      persistence.known_missing = {};
      var boards = revokedBoards();
      var reloads = {};
      stubStoreUrl(function(url) { return RSVP.resolve({url: url}); });
      chainPersistenceAjax(function(url, opts) {
        if (url == '/api/v1/users/1340/board_revisions') {
          outcome.revisions_opts = opts;
          return revisionsAnswer();
        }
      });
      persistence.url_uncache = {'http://www.example.com/pic.png': true};
      primeLocalSyncStorage([{id: '2', url: 'http://www.example.com/pic.png'}]);
      var stored = false;
      var store_promises = boards.map(function(b) { return persistence.store('board', b, b.id); });
      store_promises.push(persistence.store('image', {id: '2', url: 'http://www.example.com/pic.png'}, '2'));
      store_promises.push(persistence.store('dataCache', {url: 'http://www.example.com/pic.png', content_type: 'image/png', data_uri: 'data:image/png;base64,a0a'}, 'http://www.example.com/pic.png'));
      store_promises.push(persistence.store('settings', {'1_145': 'current', '1_167': 'current', '1_178': 'current'}, 'synced_full_set_revisions'));
      RSVP.all_wait(store_promises).then(function() {
        return waitForBoardsStored(['1_145', '1_167', '1_178']);
      }).then(function() {
        // The revoked board's copy is old, as on a real device: without the revoked list the
        // sync would try to reload it and get the server's "Not authorized".
        refreshBoardsInStore([boards[0], boards[1]], { fresh: true });
        refreshBoardsInStore([boards[2]]);
        setTimeout(function() { stored = true; }, 100);
      }, function() { stored = true; });

      var done = false;
      waitsFor(function() { return stored; });
      runs(function() {
        LingoLinq.all_wait = true;
        queryLog.real_lookup = true;
        stubBoardReloadTracking([boards[0], boards[1]], reloads);
        stubOnPersistence('find_changed', function() { return RSVP.resolve([]); });
        stub(window.$, 'realAjax', function(options) {
          if(isCrisisVocabularyRequest(options.url)) { return RSVP.resolve({board: crisisVocabularyBoard()}); } if(options.url === '/api/v1/users/1340') { // every sync also starts from Crisis Vocabulary (#1221)
            return RSVP.resolve({user: {id: '1340', user_name: 'fred', avatar_url: 'http://example.com/pic.png', preferences: {home_board: {id: '1_145'}}}});
          } else if(options.url == '/api/v1/boards/1_178' || options.url == '/api/v1/boards/other/shared') {
            outcome.fetched_revoked = true;
            return RSVP.reject({status: 400, readyState: 4, responseJSON: Object.assign({}, denied_body), responseText: JSON.stringify(denied_body)});
          } else if(options.url && options.url.match(/\/api\/v1\/buttonsets\//)) {
            return RSVP.resolve({ buttonset: { buttons: [], full_set_revision: 'current' } });
          }
          return RSVP.reject({});
        });
        setTimeout(function() {
          window.persistence = persistenceTarget() || persistence;
          persistence.known_missing = {};
          cancelSyncTailWork();
          persistence.set('sync_status', null);
          persistence.set('sync_progress', null);
          var service = window.persistence;
          if(impl === 'utils') {
            window.persistence = utilsSyncWindow(service);
            // The harness points sync_boards at the service's traversal on both objects;
            // put the utils traversal back so this case runs utils/persistence.js end to end.
            var utilsSyncBoards = Object.getPrototypeOf(persistence).sync_boards;
            stub(persistence, 'sync_boards', function() {
              outcome.utils_traversal = true;
              return utilsSyncBoards.apply(this, arguments).then(function(res) { tailDone = true; return res; });
            });
          }
          var restore = function() { window.persistence = service; done = true; };
          outcome.ran_utils = (impl === 'utils' && !('sync' in window.persistence));
          persistence.sync(1340).then(restore, restore);
        }, 50);
      });
      waitsFor(function() { return waitForSyncDoneAndSettled(done) && tailDone; });
      runs(function() {
        var log = (persistenceTarget() || persistence).get('sync_log') || [];
        outcome.last_log = log[log.length - 1];
        outcome.reloads = reloads;
        var polls = 0;
        var poll = function() {
          lingoLinqExtras.storage.find('board', '1_178').then(function(rec) {
            outcome.revoked_raw = rec && rec.raw;
            polls++;
            if((rec && rec.raw && rec.raw.revoked) || polls > 30) {
              lingoLinqExtras.storage.find('board', '1_145').then(function(own) {
                outcome.own_raw = own && own.raw;
                outcome.checked = true;
              }, function() { outcome.checked = true; });
            } else {
              setTimeout(poll, 50);
            }
          }, function() { outcome.checked = true; });
        };
        poll();
      });
      waitsFor(function() { return outcome.checked; });
    }

    it("passes over a revoked board without a sync error, then marks its local copy", function() {
      db_wait(function() {
        var outcome = {};
        runRevokedSync(function() {
          return RSVP.resolve({revisions: {'1_145': 'current', 'fred/home': 'current', '1_167': 'current', 'fred/next': 'current'}, revoked_ids: ['1_178']});
        }, outcome, 'service');
        runs(function() {
          expect(outcome.revisions_opts.data.include_revoked).toEqual('1');
          expect(outcome.fetched_revoked).toEqual(undefined);
          expect(outcome.last_log && outcome.last_log.issues).toEqual(false);
          expect(outcome.revoked_raw && outcome.revoked_raw.revoked).toEqual(true);
          expect(outcome.revoked_raw && outcome.revoked_raw.key).toEqual('other/shared');
          expect(outcome.revoked_raw && outcome.revoked_raw.buttons && outcome.revoked_raw.buttons.length).toEqual(1);
          expect(outcome.own_raw && outcome.own_raw.revoked).toEqual(undefined);
          cancelSyncTailWork();
          persistence.set('sync_progress', null);
          LingoLinq.sync_testing_real_boards = false;
          boardRevocation.reset_for_tests();
        });
      });
    });

    it("marks nothing when the board_revisions request fails", function() {
      db_wait(function() {
        var outcome = {};
        runRevokedSync(function() {
          var rej = RSVP.reject({fakeXHR: {status: 500}, message: 'error', result: 'Internal Server Error'});
          rej.then(null, function() { });
          return rej;
        }, outcome, 'service');
        runs(function() {
          expect(outcome.revisions_opts && outcome.revisions_opts.data.include_revoked).toEqual('1');
          expect(!!(outcome.last_log && outcome.last_log.finished)).toEqual(true);
          expect(outcome.revoked_raw && outcome.revoked_raw.key).toEqual('other/shared');
          expect(outcome.revoked_raw && outcome.revoked_raw.revoked).toEqual(undefined);
          expect(outcome.own_raw && outcome.own_raw.revoked).toEqual(undefined);
          cancelSyncTailWork();
          persistence.set('sync_progress', null);
          LingoLinq.sync_testing_real_boards = false;
          boardRevocation.reset_for_tests();
        });
      });
    });

    // Finding 1 (docs/task-management/2026-11-16_offline-boards-page.md): the finished entry lists the boards the server
    // really answered for (`answered`), through the real transport, and not the board it refused.
    it("logs which boards the server answered for in the finished entry, through the real transport", function() {
      db_wait(function() {
        var outcome = {};
        runRevokedSync(function() {
          return RSVP.resolve({revisions: {'1_145': 'current', 'fred/home': 'current', '1_167': 'current', 'fred/next': 'current', '1_178': 'newer', 'other/shared': 'newer'}, revoked_ids: []});
        }, outcome, 'service');
        runs(function() {
          var answered = (outcome.last_log && outcome.last_log.answered) || [];
          expect(answered.length > 0).toEqual(true);
          expect(answered.indexOf('1_178')).toEqual(-1);
          expect(answered.indexOf('other/shared')).toEqual(-1);
          cancelSyncTailWork();
          persistence.set('sync_progress', null);
          LingoLinq.sync_testing_real_boards = false;
          boardRevocation.reset_for_tests();
        });
      });
    });

    // Part 4 (L4-B, 2026-11-20): a real refusal, through the real transport, adapter and Ember Data, is logged as
    // refused, so PR #1328's offline list can tell it from a bad connection (services/persistence.js, the walk's
    // failure branch; utils/board_revocation.js real_denial).
    it("logs the board the server refused as refused, through the real transport", function() {
      db_wait(function() {
        var outcome = {};
        // Not revoked, but newer on the server than the device's copy: the sync reloads it and the server refuses.
        runRevokedSync(function() {
          return RSVP.resolve({revisions: {'1_145': 'current', 'fred/home': 'current', '1_167': 'current', 'fred/next': 'current', '1_178': 'newer', 'other/shared': 'newer'}, revoked_ids: []});
        }, outcome, 'service');
        runs(function() {
          // The link carries only the id, so the refusal is its own error row, keyed by id (the merge matches by key).
          var rows = ((outcome.last_log && outcome.last_log.statuses) || []).filter(function(s) { return s.error && (s.id === '1_178' || s.key === 'other/shared'); });
          expect(outcome.fetched_revoked).toEqual(true);
          expect(rows.length).toEqual(1);
          expect(rows[0] && rows[0].error).toEqual('board 1_178 failed retrieval for syncing, linked from fred/next');
          expect(rows[0] && rows[0].refused).toEqual(true);
          // PR #1328's offline list reads this entry: another owner's liked board the server refused is hidden, even
          // though an earlier sync saw it (utils/offline_board_list.js seen_by_last_sync).
          var liked = { data: { id: '1_178', raw: { id: '1_178', key: 'other/shared', name: 'Shared', user_name: 'other', buttons: [], grid: { order: [] } } } };
          var seen_before = { user_id: outcome.last_log.user_id, statuses: [{ id: '1_178', key: 'other/shared', status: 'cached' }] };
          var person = EmberObject.create({ user_name: outcome.last_log.user_id, preferences: {}, stats: { starred_board_refs: [{ id: '1_178', key: 'other/shared' }] } });
          expect(pick_device_boards([liked], person, [seen_before]).map(function(b) { return b.key; })).toEqual(['other/shared']);
          expect(pick_device_boards([liked], person, [seen_before, outcome.last_log]).map(function(b) { return b.key; })).toEqual([]);
          cancelSyncTailWork();
          persistence.set('sync_progress', null);
          LingoLinq.sync_testing_real_boards = false;
          boardRevocation.reset_for_tests();
        });
      });
    });

    // utils/persistence.js: its own sync, request and sync_boards traversal. Its sync cannot
    // complete under LingoLinq.sync_testing (spread_out runs the step synchronously, before the
    // promise it names is assigned: a pre-existing test-mode defect), so this case covers the
    // request and the traversal hook; marking at completion is covered by the service case.
    it("utils implementation: requests the revoked list and passes over a revoked board", function() {
      db_wait(function() {
        var outcome = {};
        runRevokedSync(function() {
          return RSVP.resolve({revisions: {'1_145': 'current', 'fred/home': 'current', '1_167': 'current', 'fred/next': 'current'}, revoked_ids: ['1_178']});
        }, outcome, 'utils');
        runs(function() {
          var statuses = (outcome.last_log && outcome.last_log.statuses) || [];
          expect(outcome.ran_utils).toEqual(true);
          expect(outcome.utils_traversal).toEqual(true);
          expect(outcome.revisions_opts.data.include_revoked).toEqual('1');
          expect(outcome.revisions_opts.data.check_ids).toEqual(undefined);
          expect(statuses.map(function(s) { return s.id; }).sort()).toEqual(['1_145', '1_167', 'lingolinq/crisis-vocabulary']); // and Crisis Vocabulary (#1221; updated 2026-11-08, approved)
          expect(outcome.fetched_revoked).toEqual(undefined);
          cancelSyncTailWork();
          persistence.set('sync_progress', null);
          LingoLinq.sync_testing_real_boards = false;
          boardRevocation.reset_for_tests();
        });
      });
    });
  });

  // A sync the app starts on its own (a reason is passed) fails quietly and backs off; only a sync
  // the user started (no reason, 'manual_sync') shows the error popup. Decided 2026-10-26 when the
  // automatic checks were restored (docs/task-management/2026-10-26_restore-persistence-setup.md).
  var failSyncFor1340 = function(reason, errors) {
    cancelSyncTailWork();
    unloadSyncStoreRecords();
    persistence.set('sync_log', null);
    persistence.set('sync_progress', null);
    persistence.set('sync_status', null);
    persistence.set('auto_sync_backoff_until', null);
    persistence.set('auto_sync_failures', 0);
    stub(modal, 'error', function(msg) { errors.push(msg); });
    stubOnPersistence('find_changed', function() { return RSVP.resolve([]); });
    stubOnPersistence('sync_user', function() { return RSVP.resolve(); });
    stubOnPersistence('sync_boards', function() { return RSVP.resolve({}); });
    queryLog.defineFixture({
      method: 'GET',
      type: 'user',
      response: RSVP.resolve({user: {id: '1340', user_name: 'fred'}}),
      id: "1340"
    });
    var prevFind = LingoLinq.store.findRecord;
    stub(LingoLinq.store, 'findRecord', function(type, id) {
      return prevFind.apply(this, arguments).then(function(record) {
        if (type === 'user' && String(id) === '1340' && record) {
          stub(record, 'reload', function() {
            return RSVP.reject({error: 'failed to retrieve user details'});
          });
        }
        return record;
      });
    });
    var state = {done: false};
    persistence.sync(1340, null, null, reason).then(function() { state.done = true; }, function() { state.done = true; });
    return state;
  };

  it("should not show the error popup for a failed automatic sync, and should back off", function() {
    db_wait(function() {
      var errors = [];
      var before = (new Date()).getTime();
      var state = failSyncFor1340('sync_stamp_changed:a:b', errors);
      waitsFor(function() { return state.done && persistence.get('sync_status') === 'failed'; });
      runs(function() {
        expect(errors.length).toEqual(0);
        expect(persistence.get('auto_sync_backoff_until') > before).toEqual(true);
        persistence.set('auto_sync_backoff_until', null);
        persistence.set('auto_sync_failures', 0);
        cancelSyncTailWork();
        persistence.set('sync_progress', null);
      });
    });
  });

  it("should still show the error popup for a failed sync the user started", function() {
    db_wait(function() {
      var errors = [];
      var state = failSyncFor1340(undefined, errors);
      waitsFor(function() { return state.done && persistence.get('sync_status') === 'failed'; });
      runs(function() {
        expect(errors).toEqual(['failed to retrieve user details']);
        expect(persistence.get('auto_sync_backoff_until')).toEqual(null);
        cancelSyncTailWork();
        persistence.set('sync_progress', null);
      });
    });
  });

  // Pushing to the cloud, changing the home board and updating the sidebar start a sync with a
  // reason, but the user started them, so a failure still shows the popup and does not back off.
  it("should still show the error popup for a failed sync the user started with a reason", function() {
    db_wait(function() {
      var errors = [];
      var state = failSyncFor1340('push_to_cloud', errors);
      waitsFor(function() { return state.done && persistence.get('sync_status') === 'failed'; });
      runs(function() {
        expect(errors).toEqual(['failed to retrieve user details']);
        expect(persistence.get('auto_sync_backoff_until')).toEqual(null);
        cancelSyncTailWork();
        persistence.set('sync_progress', null);
      });
    });
  });

  // The sync check runs on every refresh_stamp tick. A long sync's event time is its start, and
  // last_sync_at is written only after the lastSync store resolves, so the finished sync must
  // record its event time when its status changes or the next tick starts a second full sync.
  it("should record the sync event time when a sync finishes, before the lastSync store resolves", function() {
    db_wait(function() {
      cancelSyncTailWork();
      unloadSyncStoreRecords();
      persistence.set('sync_progress', null);
      persistence.set('sync_status', null);
      stubOnPersistence('find_changed', function() { return RSVP.resolve([]); });
      stubOnPersistence('sync_user', function() { return RSVP.resolve(); });
      stubOnPersistence('sync_boards', function() { return RSVP.resolve({}); });
      queryLog.defineFixture({
        method: 'GET',
        type: 'user',
        response: RSVP.resolve({user: {id: '1340', user_name: 'fred'}}),
        id: "1340"
      });
      var svc = window.persistence;
      var at_finish = null;
      var finished = false;
      var store_done = false;
      // Read just after the status change (once every observer of it has run, as the check's next
      // tick would) but before the lastSync store resolves.
      var watcher = function() {
        var status = svc.get('sync_status');
        if(!finished && (status === 'succeeded' || status === 'finished')) {
          finished = true;
          Promise.resolve().then(function() {
            at_finish = {event_at: svc.get('last_sync_event_at'), store_done: store_done};
          });
        }
      };
      var store_watcher = function() { store_done = true; };
      svc.addObserver('last_sync_at', store_watcher);
      var done = false;
      persistence.sync(1340).then(function() { done = true; }, function() { done = true; });
      // As if the sync had started long ago.
      svc.set('last_sync_event_at', 1);
      svc.addObserver('sync_status', watcher);
      waitsFor(function() { return done && at_finish !== null; });
      runs(function() {
        svc.removeObserver('sync_status', watcher);
        svc.removeObserver('last_sync_at', store_watcher);
        expect(at_finish.store_done).toEqual(false);
        expect(at_finish.event_at > 1).toEqual(true);
        cancelSyncTailWork();
        persistence.set('sync_progress', null);
      });
    });
  });

  // last_sync_at drives the sync check observer synchronously, so a finished sync must record its
  // event time first; otherwise the check still sees the sync's start time and can start a second
  // full sync straight away after a long one.
  it("should record the sync event time before last_sync_at on success", function() {
    db_wait(function() {
      cancelSyncTailWork();
      unloadSyncStoreRecords();
      persistence.set('sync_progress', null);
      persistence.set('sync_status', null);
      stubOnPersistence('find_changed', function() { return RSVP.resolve([]); });
      stubOnPersistence('sync_user', function() { return RSVP.resolve(); });
      stubOnPersistence('sync_boards', function() { return RSVP.resolve({}); });
      queryLog.defineFixture({
        method: 'GET',
        type: 'user',
        response: RSVP.resolve({user: {id: '1340', user_name: 'fred'}}),
        id: "1340"
      });
      var svc = window.persistence;
      var seen = [];
      var watcher = function() { seen.push(svc.get('last_sync_event_at')); };
      var done = false;
      persistence.sync(1340).then(function() { done = true; }, function() { done = true; });
      var started_at = persistence.get('last_sync_event_at');
      svc.addObserver('last_sync_at', watcher);
      waitsFor(function() { return done && seen.length > 0; });
      runs(function() {
        svc.removeObserver('last_sync_at', watcher);
        expect(persistence.get('sync_status') === 'succeeded' || persistence.get('sync_status') === 'finished').toEqual(true);
        expect(seen[0] > started_at).toEqual(true);
        cancelSyncTailWork();
        persistence.set('sync_progress', null);
      });
    });
  });

  // Cancelling a sync used to leave sync_status 'failed' and only hide it with root_sync_canceled.
  // A later root sync cleared that flag before the rejection ran, so the stop was stored as a
  // failure. The rejection now leaves the status empty when this sync is still the active one,
  // and does not touch a newer sync's status. The stash stays the last real result. (#1230; the
  // sync_status expectation changed from 'failed' to null in "keep the Sync failed notice on this person's own sync", approved by Traci 2026-11-13.)
  it("should not remember a cancelled sync as a failed one", function() {
    db_wait(function() {
      cancelSyncTailWork();
      unloadSyncStoreRecords();
      persistence.set('sync_progress', null);
      persistence.set('sync_status', null);
      stashes.persist('last_sync_status', 'succeeded');
      var errors = [];
      stub(modal, 'error', function(msg) { errors.push(msg); });
      stubOnPersistence('find_changed', function() { return RSVP.resolve([]); });
      stubOnPersistence('sync_user', function() { return RSVP.resolve(); });
      stubOnPersistence('sync_boards', function() {
        persistence.cancel_sync();
        return RSVP.reject({error: 'canceled'});
      });
      queryLog.defineFixture({
        method: 'GET',
        type: 'user',
        response: RSVP.resolve({user: {id: '1340', user_name: 'fred'}}),
        id: "1340"
      });
      var done = false;
      persistence.sync(1340).then(function() { done = true; }, function() { done = true; });
      waitsFor(function() { return done; });
      runs(function() {
        expect(persistence.get('sync_status')).toEqual(null);
        expect(stashes.get('last_sync_status')).toEqual('succeeded');
        stashes.persist('last_sync_status', null);
        cancelSyncTailWork();
        persistence.set('sync_progress', null);
      });
    });
  });

  // #1230. Every new root sync cleared root_sync_canceled. The cancelled sync rejects later, no
  // longer sees that flag, and the failure branch has already stashed 'failed'. The notice stays
  // up after a reload, and the two-failure clock counts a sync the user stopped.
  it("should not remember a cancelled sync as failed when another sync starts before it stops", function() {
    db_wait(function() {
      cancelSyncTailWork();
      unloadSyncStoreRecords();
      persistence.set('sync_progress', null);
      persistence.set('sync_status', null);
      persistence.set('root_sync_canceled', false);
      persistence._canceled_sync_id = null;
      stashes.persist('last_sync_status', 'succeeded');
      var errors = [];
      stub(modal, 'error', function(msg) { errors.push(msg); });
      var reject_first = null;
      var gate = new RSVP.Promise(function(_resolve, reject) { reject_first = reject; });
      var boards = 0;
      stubOnPersistence('find_changed', function() { return RSVP.resolve([]); });
      stubOnPersistence('sync_user', function() { return RSVP.resolve(); });
      stubOnPersistence('sync_boards', function() {
        boards = boards + 1;
        if(boards === 1) {
          persistence.cancel_sync();
          // The next root sync starts while this one is still stopping. It used to clear the
          // cancel flag, so this rejection was stored as a failure.
          persistence.sync(1340).then(function() { }, function() { });
          return gate;
        }
        return RSVP.resolve({});
      });
      queryLog.defineFixture({
        method: 'GET',
        type: 'user',
        response: RSVP.resolve({user: {id: '1340', user_name: 'fred'}}),
        id: "1340"
      });
      var first_done = false;
      persistence.sync(1340).then(function() { first_done = true; }, function() { first_done = true; });
      waitsFor(function() { return boards === 1; });
      runs(function() { reject_first({error: 'canceled'}); });
      waitsFor(function() { return first_done; });
      runs(function() {
        expect(stashes.get('last_sync_status')).toEqual('succeeded');
        expect(persistence.get('sync_status') === 'failed').toEqual(false);
        stashes.persist('last_sync_status', null);
        cancelSyncTailWork();
        persistence.set('sync_progress', null);
      });
    });
  });

  // Pass 2 of the final review of #1268 (2026-11-11). A root sync requested while one runs is not run (its steps
  // skip: another sync id), but it took over _active_root_sync_id, so when the running sync was cancelled the
  // cancel branch no longer recognised it as the active one and left sync_status at 'syncing': the drawer stayed
  // up and automatic sync stopped (check_for_needs_sync refuses while syncing) until a reload.
  it("should not leave the status at syncing when a sync requested mid-sync is followed by a cancel", function() {
    db_wait(function() {
      cancelSyncTailWork();
      unloadSyncStoreRecords();
      persistence.set('sync_progress', null);
      persistence.set('sync_status', null);
      persistence.set('root_sync_canceled', false);
      persistence._canceled_sync_id = null;
      stashes.persist('last_sync_status', 'succeeded');
      stub(modal, 'error', function() { });
      var reject_first = null;
      var gate = new RSVP.Promise(function(_resolve, reject) { reject_first = reject; });
      var boards = 0;
      stubOnPersistence('find_changed', function() { return RSVP.resolve([]); });
      stubOnPersistence('sync_user', function() { return RSVP.resolve(); });
      stubOnPersistence('sync_boards', function() {
        boards = boards + 1;
        if(boards === 1) {
          // A request while this sync runs (a home board picked mid-sync), then the person cancels.
          persistence.sync(1341).then(function() { }, function() { });
          persistence.cancel_sync();
          return gate;
        }
        return RSVP.resolve({});
      });
      queryLog.defineFixture({
        method: 'GET',
        type: 'user',
        response: RSVP.resolve({user: {id: '1341', user_name: 'fred'}}),
        id: "1341"
      });
      var first_done = false;
      persistence.sync(1341).then(function() { first_done = true; }, function() { first_done = true; });
      waitsFor(function() { return boards === 1; });
      runs(function() { reject_first({error: 'canceled'}); });
      waitsFor(function() { return first_done; });
      runs(function() {
        expect(persistence.get('sync_status')).toEqual(null);
        stashes.persist('last_sync_status', null);
        cancelSyncTailWork();
        persistence.set('sync_progress', null);
      });
    });
  });

  // #1230. sync_status and last_sync_status are one result for the whole device. A supervisor
  // syncing a supervisee from that person's page is a root sync for the other id
  // (controllers/user/index.js). Its success or failure was written to the same place as the
  // supervisor's own sync, so the Modern notice and the sync drawer reported the wrong person.
  function stubSignedInUser(user_id) {
    var real = stashes.get_object.bind(stashes);
    stub(stashes, 'get_object', function(key, include_prefix) {
      if(key === 'auth_settings') { return {user_id: user_id, user_name: 'supervisor'}; }
      return real(key, include_prefix);
    });
  }
  function prepareOtherUserSync(user_id) {
    cancelSyncTailWork();
    unloadSyncStoreRecords();
    persistence.set('sync_progress', null);
    persistence.set('sync_status', null);
    persistence.set('root_sync_canceled', false);
    stubSignedInUser('1_9');
    stubOnPersistence('find_changed', function() { return RSVP.resolve([]); });
    stubOnPersistence('sync_user', function() { return RSVP.resolve(); });
    queryLog.defineFixture({
      method: 'GET',
      type: 'user',
      response: RSVP.resolve({user: {id: user_id, user_name: 'other'}}),
      id: user_id
    });
  }

  it("should not replace this person's sync result when someone else's sync succeeds", function() {
    db_wait(function() {
      prepareOtherUserSync('1_8');
      persistence.set('sync_status', 'failed');
      stashes.persist('last_sync_status', 'failed');
      stubOnPersistence('sync_boards', function() { return RSVP.resolve({}); });
      var done = false;
      persistence.sync('1_8').then(function() { done = true; }, function() { done = true; });
      waitsFor(function() { return done; });
      runs(function() {
        expect(persistence.get('sync_status')).toEqual('failed');
        expect(stashes.get('last_sync_status')).toEqual('failed');
        stashes.persist('last_sync_status', null);
        cancelSyncTailWork();
        persistence.set('sync_progress', null);
      });
    });
  });

  it("should not mark this person's sync as failed when someone else's sync fails", function() {
    db_wait(function() {
      prepareOtherUserSync('1_8');
      stashes.persist('last_sync_status', 'succeeded');
      stubOnPersistence('sync_boards', function() { return RSVP.reject({error: 'nope'}); });
      var done = false;
      persistence.sync('1_8').then(function() { done = true; }, function() { done = true; });
      waitsFor(function() { return done; });
      runs(function() {
        expect(persistence.get('sync_status')).toEqual(null);
        expect(stashes.get('last_sync_status')).toEqual('succeeded');
        stashes.persist('last_sync_status', null);
        cancelSyncTailWork();
        persistence.set('sync_progress', null);
      });
    });
  });

  it("should still record this person's sync result when the sync is for them", function() {
    db_wait(function() {
      prepareOtherUserSync('1_9');
      stashes.persist('last_sync_status', 'failed');
      stubOnPersistence('sync_boards', function() { return RSVP.resolve({}); });
      var done = false;
      persistence.sync('1_9').then(function() { done = true; }, function() { done = true; });
      waitsFor(function() { return done; });
      runs(function() {
        expect(persistence.get('sync_status')).toEqual('succeeded');
        expect(stashes.get('last_sync_status')).toEqual('succeeded');
        stashes.persist('last_sync_status', null);
        cancelSyncTailWork();
        persistence.set('sync_progress', null);
      });
    });
  });

  // Added 2026-11-07 (PR #1268). A device out of storage saved nothing, and the sync still reported
  // success, so the device looked ready offline with no boards on it. persistence.store never rejects
  // (see "should not reject (but log an error) on a failed storage attempt"), so the sync counts the
  // writes that failed while it ran (utils/storage_failures.js).
  function syncWithFailingWrites(writeError) {
    cancelSyncTailWork();
    unloadSyncStoreRecords();
    persistence.set('sync_progress', null);
    persistence.set('sync_status', null);
    persistence.set('sync_status_error', null);
    stub(capabilities.dbman, 'store_internal', function(store, record, success, error) { setTimeout(function() { error(writeError); }, 0); });
    stubOnPersistence('find_changed', function() { return RSVP.resolve([]); });
    stubOnPersistence('sync_user', function() { return RSVP.resolve(); });
    stubOnPersistence('sync_boards', function() {
      return persistence.store('board', {id: '1_77', key: 'fred/full'}, 'fred/full').then(function() { return RSVP.resolve(); });
    });
    queryLog.defineFixture({
      method: 'GET',
      type: 'user',
      response: RSVP.resolve({user: {id: '1340', user_name: 'fred'}}),
      id: "1340"
    });
    var state = {done: false};
    persistence.sync(1340).then(function() { state.done = true; }, function() { state.done = true; });
    return state;
  }

  it("should not report a sync as succeeded when the device ran out of storage", function() {
    db_wait(function() {
      var state = syncWithFailingWrites({error: 'error storing record in db', quota: true});
      waitsFor(function() { return state.done && persistence.get('sync_status') !== 'syncing'; });
      runs(function() {
        expect(persistence.get('sync_status')).toEqual('failed');
        expect(stashes.get('last_sync_status')).toEqual('failed');
        expect(persistence.get('sync_status_error')).toMatch(/out of storage/);
        stashes.persist('last_sync_status', null);
        persistence.set('sync_status_error', null);
        cancelSyncTailWork();
        persistence.set('sync_progress', null);
      });
    });
  });

  it("should not report a sync as succeeded when the device could not save its boards", function() {
    db_wait(function() {
      var state = syncWithFailingWrites({error: 'error storing record in db', quota: false});
      waitsFor(function() { return state.done && persistence.get('sync_status') !== 'syncing'; });
      runs(function() {
        expect(persistence.get('sync_status')).toEqual('failed');
        expect(persistence.get('sync_status_error')).toMatch(/could not save boards/);
        stashes.persist('last_sync_status', null);
        persistence.set('sync_status_error', null);
        cancelSyncTailWork();
        persistence.set('sync_progress', null);
      });
    });
  });

  // docs/task-management/2026-11-16_sync-details-no-percent.md (R2): a sync whose board writes failed ends through the
  // success branch. Its log entry says it did not finish, or Sync Details reads its rows as "ready offline" while the
  // drawer says the sync failed.
  it("should log a sync whose boards could not be saved as failed, for Sync Details", function() {
    db_wait(function() {
      var state = syncWithFailingWrites({error: 'error storing record in db', quota: true});
      waitsFor(function() { return state.done && persistence.get('sync_status') !== 'syncing'; });
      runs(function() {
        var log = persistence.get('sync_log') || [];
        var last = log[log.length - 1] || {};
        expect(last.errored).toEqual(true);
        expect(last.storage_failed).toEqual(true);
        stashes.persist('last_sync_status', null);
        persistence.set('sync_status_error', null);
        cancelSyncTailWork();
        persistence.set('sync_progress', null);
      });
    });
  });

  // Issue #1341 (docs/task-management/2026-11-29_sync-success-after-writes.md). The Ember Data adapter saves a
  // fetched board through the UTILS module's own store_eventually queue (utils/persistence.js findRecord), one
  // record every 200 ms. The sync said "succeeded" while boards were still queued or being written, and closing the
  // app then lost them. LingoLinq.sync_testing writes at once, so these tests queue the board as the app does: with
  // sync_testing off for the call, which arms the module's 100 ms timer. `write` decides when the device write of that
  // board answers. `walk_ends` 'writing' ends the walk once that write has started (the timer took the board off the
  // queue and it is in flight); 'queued' holds the timer, so the board is still queued when the walk ends. The status
  // is recorded when it leaves 'syncing', the moment the drawer shows the result.
  function utilsModuleOwn(prop) {
    var saved = window.persistence;
    window.persistence = null; // the Proxy then hands back the utils module-local instance, the one the adapter calls
    try { return persistence[prop]; } finally { window.persistence = saved; }
  }
  function releaseUtilsTimer() {
    if(utilsModuleOwn('eventual_store_timer') === 'held by test') { persistence.eventual_store_timer = null; } // no set trap: lands on the module instance
  }
  // Board writes a test held unanswered; endQueuedWriteSync answers them, so no pending write reaches the next test.
  var held_board_writes = [];
  function settleHeldBoardWrites() {
    var held = held_board_writes;
    held_board_writes = [];
    held.forEach(function(answer) { answer(); });
  }
  function syncWithQueuedBoardWrite(write, walk_ends, board_id) {
    board_id = board_id || '1_78';
    var board_key = 'fred/queued_' + board_id;
    releaseUtilsTimer();
    cancelSyncTailWork();
    unloadSyncStoreRecords();
    persistence.set('sync_progress', null);
    persistence.set('sync_status', null);
    persistence.set('sync_status_error', null);
    persistence.set('sync_log', null);
    var state = {done: false, board_written: false, write_started: false, at_result: null};
    // The module's harness stubs storage.store to write settings only (primeSyncHarness); this board's write is
    // answered here, as the device would.
    var harness_store = lingoLinqExtras.storage.store;
    stub(lingoLinqExtras.storage, 'store', function(store, record, key) {
      if(store === 'board' && record && record.id === board_id) {
        state.write_started = true;
        return new RSVP.Promise(function(resolve, reject) {
          var answered = false;
          var finish = function() { if(answered) { return; } answered = true; state.board_written = true; resolve(record); };
          var fail = function() { if(answered) { return; } answered = true; reject({error: 'error storing record in db'}); };
          held_board_writes.push(finish);
          write(finish, fail);
        });
      }
      return harness_store.call(lingoLinqExtras.storage, store, record, key);
    });
    stubOnPersistence('find_changed', function() { return RSVP.resolve([]); });
    stubOnPersistence('sync_user', function() { return RSVP.resolve(); });
    stubOnPersistence('sync_boards', function() {
      var progress = persistence.get('sync_progress');
      progress.board_statuses = [{id: board_id, key: board_key, status: 'downloaded'}];
      var queue_it = utilsModuleOwn('store_eventually');
      var was_testing = LingoLinq.sync_testing;
      LingoLinq.sync_testing = false;
      if(walk_ends === 'queued') { persistence.eventual_store_timer = 'held by test'; } // a timer already set: store_eventually only queues
      try { queue_it('board', {board: {id: board_id, key: board_key, name: 'Queued'}}, null); } finally { LingoLinq.sync_testing = was_testing; }
      if(walk_ends === 'queued') { return RSVP.resolve(); }
      return new RSVP.Promise(function(resolve) {
        var check = function() { if(state.write_started) { resolve(); } else { setTimeout(check, 10); } };
        check();
      });
    });
    queryLog.defineFixture({
      method: 'GET',
      type: 'user',
      response: RSVP.resolve({user: {id: '1340', user_name: 'fred'}}),
      id: "1340"
    });
    var observer = function() {
      var status = persistence.get('sync_status');
      if(status !== 'syncing' && !state.at_result) {
        state.at_result = {status: status, board_written: state.board_written, queued: (utilsModuleOwn('eventual_store') || []).length};
      }
    };
    persistence.addObserver('sync_status', observer);
    state.stop_observing = function() { persistence.removeObserver('sync_status', observer); };
    persistence.sync(1340).then(function() { state.done = true; }, function() { state.done = true; });
    return state;
  }
  function endQueuedWriteSync(state) {
    state.stop_observing();
    settleHeldBoardWrites();
    releaseUtilsTimer();
    stashes.persist('last_sync_status', null);
    persistence.set('sync_status_error', null);
    cancelSyncTailWork();
    persistence.set('sync_progress', null);
  }
  function lastLogRow(key) {
    var log = persistence.get('sync_log') || [];
    var last = log[log.length - 1] || {};
    return {entry: last, row: (last.statuses || []).find(function(s) { return s.key === key; })};
  }

  it("should not report a sync as succeeded while a board it downloaded is still being written to the device", function() {
    db_wait(function() {
      var state = syncWithQueuedBoardWrite(function(finish) { setTimeout(finish, 1500); }, 'writing'); // a slow device write
      waitsFor(function() { return state.done && state.at_result; }, 10000);
      runs(function() {
        expect(state.at_result.board_written).toEqual(true);
        expect(state.at_result.queued).toEqual(0);
        expect(state.at_result.status).toEqual('succeeded');
        endQueuedWriteSync(state);
      });
    });
  });

  it("should not report a sync as succeeded while a board it downloaded is still queued for the device", function() {
    db_wait(function() {
      var state = syncWithQueuedBoardWrite(function(finish) { setTimeout(finish, 0); }, 'queued');
      waitsFor(function() { return state.done && state.at_result; }, 10000);
      runs(function() {
        expect(state.at_result.board_written).toEqual(true);
        expect(state.at_result.queued).toEqual(0);
        expect(state.at_result.status).toEqual('succeeded');
        endQueuedWriteSync(state);
      });
    });
  });

  it("should end a sync whose board write never lands within the time limit, listing the board as not saved", function() {
    db_wait(function() {
      stub(persistenceTarget(), 'sync_write_limit_ms', 300);
      var state = syncWithQueuedBoardWrite(function() { }, 'writing'); // the device never answers
      waitsFor(function() { return state.done && state.at_result; }, 10000);
      runs(function() {
        expect(state.at_result.status).toEqual('finished');
        var found = lastLogRow('fred/queued_1_78');
        expect(found.entry.issues).toEqual(true);
        expect(!!(found.row && found.row.error)).toEqual(true);
        expect(state.write_started).toEqual(true);
        endQueuedWriteSync(state);
      });
    });
  });

  // An abandoned write (one that outlived a sync's whole time limit) must not hold every later sync for the full limit.
  it("should not hold a later sync for a board write an earlier sync gave up on", function() {
    db_wait(function() {
      stub(persistenceTarget(), 'sync_write_limit_ms', 300);
      var first = syncWithQueuedBoardWrite(function() { }, 'writing'); // the device never answers
      var second = null;
      var started = null;
      waitsFor(function() { return first.done && first.at_result; }, 5000);
      runs(function() {
        expect(first.at_result.status).toEqual('finished');
        first.stop_observing();
        stub(persistenceTarget(), 'sync_write_limit_ms', 20000);
        started = Date.now();
        second = syncWithQueuedBoardWrite(function(finish) { setTimeout(finish, 0); }, 'writing', '1_79');
      });
      waitsFor(function() { return second && second.done && second.at_result; }, 8000);
      runs(function() {
        expect(Date.now() - started < 5000).toEqual(true);
        expect(second.at_result.status).toEqual('succeeded');
        expect(second.at_result.board_written).toEqual(true);
        endQueuedWriteSync(second);
      });
    });
  });

  // PR #1268 ends a sync as failed when a board write failed. The adapter's queued writes go through the UTILS store,
  // whose failure branch did not count the failure, so a board whose queued write failed was listed as downloaded.
  it("should not report a sync as succeeded when a board's queued write failed", function() {
    db_wait(function() {
      var state = syncWithQueuedBoardWrite(function(finish, fail) { setTimeout(fail, 0); }, 'writing');
      waitsFor(function() { return state.done && state.at_result; }, 10000);
      runs(function() {
        expect(state.at_result.status).toEqual('failed');
        expect(lastLogRow('fred/queued_1_78').entry.storage_failed).toEqual(true);
        endQueuedWriteSync(state);
      });
    });
  });

  it("should end a sync cancelled while it waits for its board writes as cancelled, without waiting for them", function() {
    db_wait(function() {
      stub(persistenceTarget(), 'sync_write_limit_ms', 60000);
      var state = syncWithQueuedBoardWrite(function() { // the device never answers; Cancel is pressed while it waits
        setTimeout(function() { persistence.cancel_sync(); }, 300);
      }, 'writing');
      waitsFor(function() { return state.done; }, 10000);
      runs(function() {
        expect(persistence.get('sync_status')).toEqual(null);
        expect(lastLogRow('fred/queued_1_78').entry.canceled).toEqual(true);
        endQueuedWriteSync(state);
      });
    });
  });

  // Cancel pressed during the board walk, before the wait exists: cancel_sync has no wait to stop, so the wait must
  // not start for a cancelled sync (Codex review of #1450).
  it("should end a sync cancelled before it starts waiting for its board writes, without waiting for them", function() {
    db_wait(function() {
      stub(persistenceTarget(), 'sync_write_limit_ms', 60000);
      var state = syncWithQueuedBoardWrite(function() { // the device never answers; Cancel is pressed as the write starts
        persistence.cancel_sync();
      }, 'writing');
      waitsFor(function() { return state.done; }, 10000);
      runs(function() {
        expect(persistence.get('sync_status')).toEqual(null);
        endQueuedWriteSync(state);
      });
    });
  });

  // The sync stamps say which boards are already on the device, so after failed writes they stay as
  // they were and the next sync saves those boards again. The last sync time moves on, so automatic
  // syncs keep their usual pace instead of retrying a full download every half hour.
  it("should keep the sync stamps but move the last sync time after the device could not save", function() {
    db_wait(function() {
      persistence.set('sync_stamps', {kept: 1});
      persistence.set('last_sync_at', 5);
      var state = syncWithFailingWrites({error: 'error storing record in db', quota: true});
      waitsFor(function() { return state.done && persistence.get('sync_status') !== 'syncing'; });
      runs(function() {
        expect(persistence.get('sync_status')).toEqual('failed');
        expect(persistence.get('sync_stamps')).toEqual({kept: 1});
        expect(persistence.get('last_sync_at') > 5).toEqual(true);
        stashes.persist('last_sync_status', null);
        persistence.set('sync_status_error', null);
        persistence.set('sync_stamps', null);
        cancelSyncTailWork();
        persistence.set('sync_progress', null);
      });
    });
  });

  // Only the writes that fail while this sync runs count: an earlier failure does not fail a later,
  // healthy sync.
  it("should not fail a sync for a write that failed before it started", function() {
    db_wait(function() {
      var failing = true;
      var real = capabilities.dbman.store_internal;
      stub(capabilities.dbman, 'store_internal', function(store, record, success, error) {
        if(failing) { setTimeout(function() { error({error: 'error storing record in db', quota: true}); }, 0); return; }
        return real.apply(this, arguments);
      });
      var earlier = false;
      persistence.store('settings', {id: 'x'}, 'earlier').then(function() { earlier = true; });
      waitsFor(function() { return earlier; });
      runs(function() {
        failing = false;
        cancelSyncTailWork();
        unloadSyncStoreRecords();
        persistence.set('sync_progress', null);
        persistence.set('sync_status', null);
        stubOnPersistence('find_changed', function() { return RSVP.resolve([]); });
        stubOnPersistence('sync_user', function() { return RSVP.resolve(); });
        stubOnPersistence('sync_boards', function() { return RSVP.resolve(); });
        queryLog.defineFixture({
          method: 'GET',
          type: 'user',
          response: RSVP.resolve({user: {id: '1340', user_name: 'fred'}}),
          id: "1340"
        });
        var done = false;
        persistence.sync(1340).then(function() { done = true; }, function() { done = true; });
        waitsFor(function() { return done && persistence.get('sync_status') !== 'syncing'; });
        runs(function() {
          expect(persistence.get('sync_status')).toEqual('succeeded');
          stashes.persist('last_sync_status', null);
          cancelSyncTailWork();
          persistence.set('sync_progress', null);
        });
      });
    });
  });

  // #1229. A new device's only automatic sync is the 48-hour branch of check_for_needs_sync, which
  // needs last_sync_at of 1 (setup() when nothing is saved). Two failed syncs used to store
  // last_sync = now and close that branch for 48 hours. A device that has already synced still
  // gets that reset. The stored lastSync is read after the write's delay so the assertion is not
  // looking before the store's callback.
  function armFailingAutomaticSync(reloadErr) {
    cancelSyncTailWork();
    unloadSyncStoreRecords();
    persistence.set('sync_log', null);
    persistence.set('sync_progress', null);
    persistence.set('sync_status', null);
    persistence.set('online', true);
    stub(modal, 'error', function() { });
    stubOnPersistence('find_changed', function() { return RSVP.resolve([]); });
    stubOnPersistence('sync_user', function() { return RSVP.resolve(); });
    stubOnPersistence('sync_boards', function() { return RSVP.resolve({}); });
    queryLog.defineFixture({
      method: 'GET',
      type: 'user',
      response: RSVP.resolve({user: {id: '1340', user_name: 'fred'}}),
      id: '1340'
    });
    var prevFind = LingoLinq.store.findRecord;
    stub(LingoLinq.store, 'findRecord', function(type, id) {
      return prevFind.apply(this, arguments).then(function(record) {
        if(type === 'user' && String(id) === '1340' && record) {
          stub(record, 'reload', function() {
            return RSVP.reject(reloadErr || {error: 'failed to retrieve user details'});
          });
        }
        return record;
      });
    });
  }

  function runFailingAutomaticSync() {
    var state = {done: false, stored_last_sync: undefined};
    persistence.sync(1340, null, null, 'long_time_since_sync:1:2').then(function() { state.done = true; }, function() { state.done = true; });
    return state;
  }

  function readStoredLastSync(state, then) {
    setTimeout(function() {
      persistence.find('settings', 'lastSync').then(function(res) {
        state.stored_last_sync = res && res.last_sync;
        then();
      }, function() {
        state.stored_last_sync = null;
        then();
      });
    }, 30);
  }

  it('should keep a new device on the first-sync marker after two failed syncs, then sync again once the back-off has passed', function() {
    db_wait(function() {
      var savedAuth = stashes.get('auth_settings');
      var savedAuto = persistence.get('auto_sync'); var savedEventAt = persistence.get('last_sync_event_at');
      armFailingAutomaticSync();
      persistence.set('last_sync_at', 1);
      persistence.set('last_sync_stamp', null);
      persistence.set('auto_sync_backoff_until', null);
      persistence.set('auto_sync_failures', 0);
      stashes.persist('last_sync_status', null);
      var first = runFailingAutomaticSync();
      waitsFor(function() { return first.done && persistence.get('sync_status') === 'failed'; });
      runs(function() {
        expect(persistence.get('last_sync_at')).toEqual(1);
        expect(stashes.get('last_sync_status')).toEqual('failed');
        var second = runFailingAutomaticSync();
        waitsFor(function() { return second.done && persistence.get('sync_status') === 'failed'; });
        runs(function() {
          var read = false;
          readStoredLastSync(second, function() { read = true; });
          waitsFor(function() { return read; });
          runs(function() {
            expect(persistence.get('last_sync_at')).toEqual(1);
            expect(second.stored_last_sync == null || second.stored_last_sync <= 1).toEqual(true);
            persistence.set('auto_sync_backoff_until', null);
            persistence.set('last_sync_event_at', 1);
            persistence.set('auto_sync', true);
            persistence.set('last_sync_stamp', null);
            if(!stashes.get('auth_settings')) { stashes.set('auth_settings', {user_name: 'fred'}); }
            lingoLinqExtras.set('ready', true);
            window.lingoLinqExtras = lingoLinqExtras;
            var reasons = [];
            stub(emberDebug, 'isTesting', function() { return false; });
            stubOnPersistence('sync', function(id, force, ignore, reason) {
              reasons.push(reason);
              return RSVP.reject({error: 'stopped'});
            });
            expect(persistence.check_for_needs_sync()).toEqual(true);
            expect((reasons[0] || '').indexOf('long_time_since_sync:') === 0).toEqual(true);
            stashes.persist('last_sync_status', null);
            stashes.set('auth_settings', savedAuth);
            persistence.set('auto_sync', savedAuto);
            persistence.set('last_sync_at', null); persistence.set('last_sync_event_at', savedEventAt);
            persistence.set('auto_sync_backoff_until', null);
            persistence.set('auto_sync_failures', 0);
            cancelSyncTailWork();
            persistence.set('sync_progress', null);
          });
        });
      });
    });
  });

  it('should still move the last sync time after two failures once a device has synced', function() {
    db_wait(function() {
      armFailingAutomaticSync();
      persistence.set('last_sync_at', 50);
      persistence.set('auto_sync_backoff_until', null);
      persistence.set('auto_sync_failures', 0);
      stashes.persist('last_sync_status', 'failed');
      var state = runFailingAutomaticSync();
      waitsFor(function() { return state.done && persistence.get('sync_status') === 'failed'; });
      runs(function() {
        var read = false;
        readStoredLastSync(state, function() { read = true; });
        waitsFor(function() { return read; });
        runs(function() {
          expect(persistence.get('last_sync_at') > 50).toEqual(true);
          expect(state.stored_last_sync > 50).toEqual(true);
          stashes.persist('last_sync_status', null);
          persistence.set('last_sync_at', null);
          persistence.set('auto_sync_backoff_until', null);
          persistence.set('auto_sync_failures', 0);
          cancelSyncTailWork();
          persistence.set('sync_progress', null);
        });
      });
    });
  });

  it('should not move the first-sync marker when the device could not save its boards', function() {
    db_wait(function() {
      persistence.set('last_sync_at', 1);
      var state = syncWithFailingWrites({error: 'error storing record in db', quota: true});
      waitsFor(function() { return state.done && persistence.get('sync_status') !== 'syncing'; });
      runs(function() {
        expect(persistence.get('sync_status')).toEqual('failed');
        expect(persistence.get('last_sync_at')).toEqual(1);
        stashes.persist('last_sync_status', null);
        persistence.set('sync_status_error', null);
        persistence.set('last_sync_at', null);
        cancelSyncTailWork();
        persistence.set('sync_progress', null);
      });
    });
  });

  // #1229. A dropped request rejects as {fakeXHR: {status: 0}, message, result}
  // (utils/extras.js ajax_reject). The sync used to replace that with a plain
  // "failed to retrieve user details", so a reconnect could not tell it from a
  // server error. A 500 keeps its status and is not a network failure.
  it('should remember a dropped connection as a network failure', function() {
    db_wait(function() {
      armFailingAutomaticSync({fakeXHR: {status: 0}, message: 'error', result: 'error'});
      persistence.set('last_sync_at', 50);
      persistence.set('online', true);
      var svc = persistenceTarget() || persistence;
      svc._auto_sync_failure_network = false;
      var state = runFailingAutomaticSync();
      waitsFor(function() { return state.done && persistence.get('sync_status') === 'failed'; });
      runs(function() {
        expect(svc._auto_sync_failure_network).toEqual(true);
        svc._auto_sync_failure_network = false;
        svc._auto_sync_failure_at = null;
        stashes.persist('last_sync_status', null);
        persistence.set('last_sync_at', null);
        persistence.set('auto_sync_backoff_until', null);
        persistence.set('auto_sync_failures', 0);
        cancelSyncTailWork();
        persistence.set('sync_progress', null);
      });
    });
  });

  it('should not remember a server error as a network failure', function() {
    db_wait(function() {
      armFailingAutomaticSync({fakeXHR: {status: 500}, message: 'error', result: 'Internal Server Error'});
      persistence.set('last_sync_at', 50);
      persistence.set('online', true);
      var svc = persistenceTarget() || persistence;
      svc._auto_sync_failure_network = false;
      var state = runFailingAutomaticSync();
      waitsFor(function() { return state.done && persistence.get('sync_status') === 'failed'; });
      runs(function() {
        expect(svc._auto_sync_failure_network).toEqual(false);
        svc._auto_sync_failure_at = null;
        stashes.persist('last_sync_status', null);
        persistence.set('last_sync_at', null);
        persistence.set('auto_sync_backoff_until', null);
        persistence.set('auto_sync_failures', 0);
        cancelSyncTailWork();
        persistence.set('sync_progress', null);
      });
    });
  });

  // The user reload used to be replaced with a fixed string. Keeping the xhr as `cause` put the
  // response body on the object the failure branch logs (services/persistence.js). A dropped
  // connection is still remembered, without that body.
  it('should not keep the server response on a failed user reload', function() {
    db_wait(function() {
      var body = 'RESPONSE_BODY_MUST_NOT_LEAK';
      armFailingAutomaticSync({fakeXHR: {status: 500, responseText: body, responseJSON: {user_name: 'fred'}}, message: 'error', result: 'error'});
      persistence.set('last_sync_at', 50);
      persistence.set('online', true);
      var logged = [];
      stub(console, 'log', function(value) { logged.push(value); });
      var rejected = null;
      persistence.sync(1340, null, null, 'long_time_since_sync:1:2').then(function() { }, function(err) { rejected = err; });
      waitsFor(function() { return !!rejected && persistence.get('sync_status') === 'failed'; });
      runs(function() {
        expect(rejected.error).toEqual('failed to retrieve user details');
        expect(rejected.responseText).toEqual(undefined);
        expect(rejected.cause).toEqual(undefined);
        expect(JSON.stringify(rejected).indexOf(body) === -1).toEqual(true);
        expect(JSON.stringify(logged).indexOf(body) === -1).toEqual(true);
        var svc = persistenceTarget() || persistence;
        expect(svc._auto_sync_failure_network).toEqual(false);
        svc._auto_sync_failure_at = null;
        svc._auto_sync_failure_network = false;
        stashes.persist('last_sync_status', null);
        persistence.set('last_sync_at', null);
        persistence.set('auto_sync_backoff_until', null);
        persistence.set('auto_sync_failures', 0);
        cancelSyncTailWork();
        persistence.set('sync_progress', null);
      });
    });
  });

  // A linked board counts as cached when every picture it uses was saved, including pictures saved earlier in the
  // session: the sync's check reads the running service's maps, where saves are recorded (#1221).
  it("should treat a linked board as cached when its pictures are saved on the running service", function() {
    db_wait(function() {
      primeBoardCacheSyncHarness();
      persistence.known_missing = {};
      var tailDone = false;
      enableRealSyncBoards(stubOnPersistence, function() { tailDone = true; });
      var stores = [];
      stubStoreUrl( function(url, type) {
        stores.push(url);
        console.log(url);
        return RSVP.resolve({url: url});
      });
      var now = (new Date()).getTime();
      var b1 = {
        id: '145',
        image_url: 'http://example.com/board.png',
        permissions: {},
        full_set_revision: 'current',
        buttons: [
          {id: '1', image_id: '1', sound_id: '3', load_board: {id: '167'}}
        ],
        image_urls: syncFixtureImageUrls,
        grid: {
          rows: 1,
          columns: 1,
          order: [['1']]
        }
      };
      var b2 = {
        id: '167',
        full_set_revision: 'current',
        permissions: {},
        image_url: 'http://example.com/board.png',
        buttons: [
          {id: '1', image_id: '2', load_board: {id: '168'}},
          {id: '2', image_id: '2'}
        ],
        image_urls: syncFixtureImageUrls,
        grid: {
          rows: 1,
          columns: 1,
          order: [['1']]
        }
      };
      var b3 = {
        id: '168',
        full_set_revision: 'current',
        permissions: {},
        image_url: 'http://example.com/board.png',
        buttons: [
          {id: '1', image_id: '1'}
        ],
        image_urls: syncFixtureImageUrls,
        grid: {
          rows: 1,
          columns: 1,
          order: [['1']]
        }
      };

      var revisions = {};
      revisions[b1.id] = b1.full_set_revision;
      revisions[b2.id] = b2.full_set_revision;
      revisions[b3.id] = b3.full_set_revision;

      primeLocalSyncStorage([
        {id: '1', url: 'http://www.example.com/pic1.png'},
        {id: '2', url: 'http://www.example.com/pic2.png'}
      ]);
      var store_promises = [];
      store_promises.push(persistence.store('board', b1, b1.id));
      store_promises.push(persistence.store('board', b2, b2.id));
      store_promises.push(persistence.store('board', b3, b3.id));
      store_promises.push(persistence.store('image', {id: '1', url: 'http://www.example.com/pic1.png'}, '1'));
      store_promises.push(persistence.store('image', {id: '2', url: 'http://www.example.com/pic2.png'}, '2'));
      store_promises.push(persistence.store('dataCache', {url: 'http://www.example.com/pic1.png', content_type: 'image/png', data_uri: 'data:image/png;base64,a0a'}, 'http://www.example.com/pic1.png'));
      store_promises.push(persistence.store('dataCache', {url: 'http://www.example.com/pic2.png', content_type: 'image/png', data_uri: 'data:image/png;base64,b0b'}, 'http://www.example.com/pic2.png'));
      store_promises.push(persistence.store('settings', revisions, 'synced_full_set_revisions'));
      primeSyncUrlCache({
        'http://www.example.com/pic1.png': 'data:image/png;base64,a0a',
        'http://www.example.com/pic2.png': 'data:image/png;base64,b0b'
      });
      // primeSyncUrlCache keeps entries an earlier test left (they win the merge), so set these two directly on the
      // running service, where the sync's linked-board check reads them.
      var running = persistenceTarget();
      ['http://www.example.com/pic1.png', 'http://www.example.com/pic2.png'].forEach(function(u) {
        running.url_cache[u] = 'data:image/png;base64,' + (u.match(/pic1/) ? 'a0a' : 'b0b');
        delete running.url_uncache[u];
      });

      var stored = false;
      RSVP.all_wait(store_promises).then(function() {
        return waitForBoardsStored(['145', '167', '168']);
      }).then(function() {
        stored = true;
      }, function() {
        stored = true;
      });

      var done = false;
      var remote_checked_b1 = false;
      var remote_checked_b2 = false;
      var remote_checked_b3 = false;

      waitsFor(function() { return stored; });
      runs(function() {
        LingoLinq.all_wait = true;
        queryLog.real_lookup = true;
        ['145', '167', '168'].forEach(function(boardId) {
          var existing = LingoLinq.store.peekRecord('board', boardId);
          if (existing) {
            try {
              LingoLinq.store.unloadRecord(existing);
            } catch (e) { /* already gone */ }
          }
        });
        seedBoardInStore(b3, { fresh: true });

        stubOnPersistence( 'find_changed', function() { return RSVP.resolve([]); });
        stub(window.$, 'realAjax', function(options) {
          if(options.url === '/api/v1/users/1340') {
            return RSVP.resolve({user: {
              id: '1340',
              user_name: 'fred',
              avatar_url: 'http://example.com/pic.png',
              preferences: {home_board: {id: '145'}}
            }});
          } else if(options.url == '/api/v1/boards/145') {
            remote_checked_b1 = true;
            return RSVP.resolve({
              board: b1
            });
          } else if(options.url == '/api/v1/boards/167') {
            remote_checked_b2 = true;
            return RSVP.resolve({
              board: b2
            });
          } else if(options.url == '/api/v1/boards/168') {
            remote_checked_b3 = true;
            return RSVP.resolve({
              board: b3
            });
          } else if(options.url && options.url.match(/\/api\/v1\/buttonsets\//)) {
            return RSVP.resolve({ buttonset: { buttons: [], full_set_revision: 'current' } });
          }
          return RSVP.reject({});
        });
        window.setTimeout(function() { // a plain timer: the waitsFor below waits for it
          window.persistence = persistenceTarget() || persistence;
          persistence.known_missing = {};
          cancelSyncTailWork();
          persistence.set('sync_status', null);
          persistence.set('sync_progress', null);
          persistence.sync(1340).then(function() {
            done = true;
          }, function() {
            done = true;
          });
        }, 50);
      });
      waitsFor(function() { return waitForSyncDoneAndSettled(done) && tailDone; });
      runs(function() {
        expect(remote_checked_b1).toEqual(true);
        expect(remote_checked_b2).toEqual(false);
        expect(remote_checked_b3).toEqual(false);
        cancelSyncTailWork();
        persistence.set('sync_progress', null);
        LingoLinq.sync_testing_real_boards = false;
      });
    });
  });

  // #1212. The sync cut a board reload off after 5 s, though the adapter's own limit for a server request is 15 s
  // (utils/persistence.js find, `error({error: 'timeout'})`), and a board that failed was skipped with its whole folder
  // tree (services/persistence.js "failed retrieval for syncing"). Now the reload gets longer than the adapter's limit,
  // and when it still fails for a passing reason (timeout, no connection, a server error, too many requests) the
  // device's complete copy is kept so its folders are still synced. A refusal or a missing board fails as before.
  // Errors use the real shapes: the transport rejects with {fakeXHR, message, result} (utils/extras.js).
  describe("board reloads under a slow server (#1212)", function() {
    function storedBoard(complete) {
      var rec = EmberObject.create({ id: '1_1212', key: 'example/slow', fresh: false });
      if(complete) { rec.set('permissions', { view: true }); rec.set('image_urls', {}); }
      stub(LingoLinq.store, 'peekRecord', function() { return null; });
      stub(LingoLinq.store, 'findRecord', function(type, id) {
        if(type == 'board' && id == '1_1212') {
          if(!complete) { rec.set('permissions', { view: true }); }
          return RSVP.resolve(rec);
        }
      });
      return rec;
    }
    // onDevice false: the record is in memory only (as when Modern view pushed it from a /tree answer,
    // utils/board_detail_cache.js), with no row in the device database.
    // onDevice: what the device database answers for board 1_1212. Default: a row that can be opened offline.
    // false: no row (the record is in memory only, as when Modern view pushed it from a /tree answer,
    // utils/board_detail_cache.js). An object: that row.
    function lookupFailing(complete, err, onDevice) {
      persistence.set('sync_progress', {});
      var rec = storedBoard(complete);
      stub(rec, 'reload', function() { return RSVP.reject(err); });
      var target = persistenceTarget() || persistence;
      var priorFind = target.find;
      var res = { done: false, rec: rec, device_reads: [] };
      stubOnPersistence('find', function(store, key) {
        if(store === 'board') {
          res.device_reads.push(key);
          if(onDevice === false || key !== '1_1212') { return RSVP.reject({error: 'no record found'}); }
          return RSVP.resolve(onDevice || {id: '1_1212', key: 'example/slow', buttons: []});
        }
        return priorFind.apply(target, arguments);
      });
      persistence.board_lookup('1_1212', {}).then(function(b) { res.board = b; res.done = true; }, function(e) { res.error = e; res.done = true; });
      return res;
    }
    function lastStatus() {
      var list = persistence.get('sync_progress.board_statuses') || [];
      return list.length ? list[list.length - 1].status : null;
    }
    var xhrError = function(status, body) { return { fakeXHR: { status: status, responseJSON: body || {} }, message: 'error', result: 'error' }; };

    // docs/task-management/2026-11-16_sync-details-no-percent.md Part 2 (H): a stopped sync's entry may count a
    // re-downloaded board as saved only when its reload finished. A memory-only board whose reload timed out (parked by
    // the walk, dropped at the stop) must read as not saved.
    it("does not mark a board finished when its reload failed and the device has no copy", function() {
      var failing = lookupFailing(true, { error: 'timeout' }, false);
      waitsFor(function() { return failing.done; });
      runs(function() {
        expect(!!failing.error).toEqual(true);
        expect(lastStatus()).toEqual('re-downloaded');
        var rows = confirmed_statuses(persistence.get('sync_progress.board_statuses'), persistence.get('sync_progress'));
        expect(rows[rows.length - 1].status).toEqual('not_saved');
        persistence.set('sync_progress', null);
      });
    });

    it("marks a board finished when its reload finished", function() {
      persistence.set('sync_progress', {});
      var rec = storedBoard(true);
      // The reload's save runs through the real store, as the adapter's does (setup changed 2026-11-19, Traci's OK:
      // a board counts as saved once its write succeeds, utils/sync_rollup.js note_board_written).
      stub(rec, 'reload', function() { return persistence.store('board', {board: {id: '1_1212', key: 'example/slow'}}, null).then(function() { return rec; }); });
      var res = { done: false };
      persistence.board_lookup('1_1212', {}).then(function() { res.done = true; }, function() { res.done = true; res.failed = true; });
      waitsFor(function() { return res.done; });
      runs(function() {
        expect(res.failed).toEqual(undefined);
        expect(lastStatus()).toEqual('re-downloaded');
        var rows = confirmed_statuses(persistence.get('sync_progress.board_statuses'), persistence.get('sync_progress'));
        expect(rows[rows.length - 1].status).toEqual('re-downloaded');
        persistence.set('sync_progress', null);
      });
    });

    // board_lookup's other finishing path: a board the server just sent (fresh), with no reload. Its save runs through
    // the real store before the lookup answers (setup changed 2026-11-19, Traci's OK).
    it("marks a freshly downloaded board finished", function() {
      persistence.set('sync_progress', {});
      var rec = storedBoard(true);
      rec.set('fresh', true);
      var find = LingoLinq.store.findRecord;
      stub(LingoLinq.store, 'findRecord', function(type, id) {
        return persistence.store('board', {board: {id: '1_1212', key: 'example/slow'}}, null).then(function() { return find.call(LingoLinq.store, type, id); });
      });
      var res = { done: false };
      persistence.board_lookup('1_1212', {}).then(function() { res.done = true; }, function() { res.done = true; res.failed = true; });
      waitsFor(function() { return res.done; });
      runs(function() {
        expect(res.failed).toEqual(undefined);
        expect(lastStatus()).toEqual('downloaded');
        var rows = confirmed_statuses(persistence.get('sync_progress.board_statuses'), persistence.get('sync_progress'));
        expect(rows[rows.length - 1].status).toEqual('downloaded');
        persistence.set('sync_progress', null);
      });
    });

    // Part 3, unit F1: the adapter's save is only QUEUED when the fetch answers (store_eventually), so a finished
    // reload is not yet on the device. Until its write succeeds it is not saved at a stop; a failed write never is.
    it("does not count a reloaded board as saved while its save has not run", function() {
      persistence.set('sync_progress', {});
      var rec = storedBoard(true);
      stub(rec, 'reload', function() { return RSVP.resolve(rec); });
      var res = { done: false };
      persistence.board_lookup('1_1212', {}).then(function() { res.done = true; }, function() { res.done = true; res.failed = true; });
      waitsFor(function() { return res.done; });
      runs(function() {
        expect(res.failed).toEqual(undefined);
        var rows = confirmed_statuses(persistence.get('sync_progress.board_statuses'), persistence.get('sync_progress'));
        expect(rows[rows.length - 1].status).toEqual('not_saved');
        persistence.set('sync_progress', null);
      });
    });

    it("does not count a freshly downloaded board as saved while its save has not run", function() {
      persistence.set('sync_progress', {});
      var rec = storedBoard(true);
      rec.set('fresh', true);
      var res = { done: false };
      persistence.board_lookup('1_1212', {}).then(function() { res.done = true; }, function() { res.done = true; res.failed = true; });
      waitsFor(function() { return res.done; });
      runs(function() {
        expect(lastStatus()).toEqual('downloaded');
        var rows = confirmed_statuses(persistence.get('sync_progress.board_statuses'), persistence.get('sync_progress'));
        expect(rows[rows.length - 1].status).toEqual('not_saved');
        persistence.set('sync_progress', null);
      });
    });

    it("does not count a reloaded board as saved when its save failed", function() {
      persistence.set('sync_progress', {});
      var rec = storedBoard(true);
      var prior = lingoLinqExtras.storage.store; // the harness passes only 'settings' to the device; fail the board write
      stub(lingoLinqExtras.storage, 'store', function(store, record, key) {
        if(store === 'board') { return RSVP.reject({error: 'error storing record in db', quota: true}); }
        return prior.call(lingoLinqExtras.storage, store, record, key);
      });
      var svc = persistenceTarget() || persistence;
      var counts = { failed: svc.failed_writes, quota: svc.failed_writes_quota };
      stub(rec, 'reload', function() { return persistence.store('board', {board: {id: '1_1212', key: 'example/slow'}}, null).then(function() { return rec; }); });
      var res = { done: false };
      persistence.board_lookup('1_1212', {}).then(function() { res.done = true; }, function() { res.done = true; res.failed = true; });
      waitsFor(function() { return res.done; });
      runs(function() {
        var rows = confirmed_statuses(persistence.get('sync_progress.board_statuses'), persistence.get('sync_progress'));
        expect(rows[rows.length - 1].status).toEqual('not_saved');
        svc.failed_writes = counts.failed; svc.failed_writes_quota = counts.quota;
        persistence.set('sync_progress', null);
      });
    });

    // The adapter writes through utils/persistence.js's own store (its DSExtend is the one the adapter mixes in), not
    // the service's: the proxy sends persistence.store to the service, so that copy is reached through the prototype.
    it("counts a board written by the utils copy's store as saved", function() {
      persistence.set('sync_progress', {});
      var done = false;
      Object.getPrototypeOf(persistence).store.call(null, 'board', {board: {id: '1_1213', key: 'example/utils'}}, null).then(function() { done = true; });
      waitsFor(function() { return done; });
      runs(function() {
        var rows = confirmed_statuses([{ id: '1_1213', key: 'example/utils', status: 're-downloaded' }], persistence.get('sync_progress'));
        expect(rows[0].status).toEqual('re-downloaded');
        persistence.set('sync_progress', null);
      });
    });

    it("should give a board reload longer than the adapter's own request limit", function() {
      expect(BOARD_RELOAD_MS > 15000).toEqual(true); // the adapter rejects a server request at 15 s
      expect(BOARD_RELOAD_MS < 30000).toEqual(true); // and the whole board lookup is cut at 30 s
    });

    [
      ['the adapter timed out', { error: 'timeout' }],
      ['the sync timed out', { error: 'promise timed out:reload board' }],
      ['there was no connection', xhrError(0)],
      ['the server failed', xhrError(502)],
      ['the server was busy', xhrError(429)]
    ].forEach(function(row) {
      it("should keep the device's complete copy of a board when its refresh fails because " + row[0], function() {
        var res = lookupFailing(true, row[1]);
        waitsFor(function() { return res.done; });
        runs(function() {
          expect(res.error).toEqual(undefined);
          expect(res.board).toEqual(res.rec);
          expect(lastStatus()).toEqual('kept');
          expect(res.rec.get('button_set_needs_reload')).toEqual(false);
          persistence.set('sync_progress', null);
        });
      });
    });

    [
      ['the board is not allowed', xhrError(400, { error: 'Not authorized', unauthorized: true, permission: 'view' })],
      ['the board is gone', xhrError(404, { error: 'Record not found' })],
      ['the board was deleted', xhrError(404, { error: 'Record not found', deleted: true })],
      ['the reason is unknown', { message: 'something else' }]
    ].forEach(function(row) {
      it("should not keep the device's copy when " + row[0], function() {
        var res = lookupFailing(true, row[1]);
        waitsFor(function() { return res.done; });
        runs(function() {
          expect(res.board).toEqual(undefined);
          expect(res.error).toEqual(row[1]);
          persistence.set('sync_progress', null);
        });
      });
    });

    it("should not keep a board that is only in memory, with no copy on the device", function() {
      var err = { error: 'timeout' };
      var res = lookupFailing(true, err, false);
      waitsFor(function() { return res.done; });
      runs(function() {
        expect(res.board).toEqual(undefined);
        expect(res.error).toEqual(err); // the original failure, so the sync's one retry still applies
        expect(lastStatus()).toEqual('re-downloaded');
        persistence.set('sync_progress', null);
      });
    });

    it("should not keep a board whose device copy cannot be opened (no buttons)", function() {
      var err = { error: 'timeout' };
      var res = lookupFailing(true, err, {id: '1_1212', key: 'example/slow'});
      waitsFor(function() { return res.done; });
      runs(function() {
        expect(res.board).toEqual(undefined);
        expect(res.error).toEqual(err);
        expect(lastStatus()).toEqual('re-downloaded');
        persistence.set('sync_progress', null);
      });
    });

    it("should read the device copy by the board's id, also when the record is named by its key", function() {
      var res = lookupFailing(true, { error: 'timeout' });
      res.rec.set('id', 'example/slow'); // a board looked up by key (serializers/application.js)
      res.rec.set('global_id', '1_1212');
      waitsFor(function() { return res.done; });
      runs(function() {
        expect(res.device_reads).toEqual(['1_1212']);
        expect(res.board).toEqual(res.rec);
        expect(lastStatus()).toEqual('kept');
        persistence.set('sync_progress', null);
      });
    });

    it("should still fail a board with no complete copy on the device (a first sync)", function() {
      var res = lookupFailing(false, { error: 'timeout' }, false);
      waitsFor(function() { return res.done; });
      runs(function() {
        expect(res.board).toEqual(undefined);
        persistence.set('sync_progress', null);
      });
    });

    // A first sync has no stored copy to keep, so a board that timed out was lost with its folders. It is now tried
    // once more, later in the same sync (services/persistence.js nextBoard; utils/sync_board_fallback.js).
    function syncWithBoard167(response, twoParents, beforeSync) {
      cancelSyncTailWork();
      unloadSyncStoreRecords();
      resetSyncTestCaches();
      var state = { tailDone: false, result: null };
      enableRealSyncBoards(stubOnPersistence, function() { state.tailDone = true; });
      persistence.set('sync_log', null);
      persistence.set('sync_progress', null);
      persistence.set('sync_status', null);
      stubStoreUrl(function(url) { return RSVP.resolve({url: url}); });
      stub(modal, 'error', function() { });
      stubOnPersistence('find_changed', function() { return RSVP.resolve([]); });
      queryLog.defineFixture({ method: 'GET', type: 'user', id: '1340', response: RSVP.resolve({user: {
        id: '1340', user_name: 'fred', avatar_url: 'http://example.com/pic.png', preferences: {home_board: {id: '145'}}
      }})});
      queryLog.defineFixture({ method: 'GET', type: 'board', id: '145', response: RSVP.resolve({board: {
        id: '145', image_url: 'http://example.com/board.png',
        buttons: twoParents ? (twoParents === 'failing board first' ? [{id: '1', load_board: {id: '167', key: 'fred/slow'}}, {id: '2', load_board: {id: '160', key: 'fred/other'}}] : [{id: '1', load_board: {id: '160'}}, {id: '2', load_board: {id: '167'}}]) : [{id: '1', load_board: {id: '167'}}],
        grid: twoParents ? {rows: 1, columns: 2, order: [['1', '2']]} : {rows: 1, columns: 1, order: [['1']]}
      }})});
      if(twoParents) {
        queryLog.defineFixture({ method: 'GET', type: 'board', id: '160', response: RSVP.resolve({board: {
          id: '160', image_url: 'http://example.com/board.png',
          buttons: [{id: '1', load_board: {id: '167'}}], grid: {rows: 1, columns: 1, order: [['1']]}
        }})});
      }
      queryLog.defineFixture({ method: 'GET', type: 'board', id: '167', response: response });
      cacheStoredUrl('http://example.com/pic.png');
      cacheStoredUrl('http://example.com/board.png'); defineCrisisVocabularyFixture();
      if(beforeSync) { beforeSync(); }
      persistence.sync(1340).then(function(res) { state.result = res; });
      return state;
    }
    // A fixture response the adapter reads once per request (tests/helpers/ember_helper.js respondAndLog).
    function answers(list) {
      var r = { calls: 0 };
      r.then = function(ok, fail) {
        var answer = list[Math.min(r.calls, list.length - 1)];
        r.calls++;
        var p = answer.reject ? RSVP.reject(answer.reject) : RSVP.resolve(answer.resolve);
        return p.then(ok, fail);
      };
      return r;
    }
    var board167 = {board: {id: '167', image_url: 'http://example.com/board.png', buttons: [], grid: {rows: 1, columns: 1, order: [[null]]}}};
    function statusFor167() {
      var log = persistence.get('sync_log') || [];
      return ((log[0] && log[0].statuses) || []).find(function(s) { return s.id == '167'; }) || {};
    }

    it("should try a board that timed out once more later in the same sync", function() {
      db_wait(function() {
        var response = answers([{ reject: { error: 'timeout' } }, { resolve: board167 }]);
        var state = syncWithBoard167(response);
        waitsFor(function() { return waitForSyncDoneAndSettled(state.result) && state.tailDone; });
        runs(function() {
          // In this harness a board that loads is asked for twice (find, then reload: status 're-downloaded'; measured
          // with a fixture that succeeds at once), so: the failed request, then those two. Harness only: its findRecord
          // (tests/helpers/ember_helper.js) skips the adapter's `retrieved` stamp, so the board is never `fresh`.
          expect(response.calls).toEqual(3);
          expect(statusFor167().status).toEqual('re-downloaded');
          expect(statusFor167().error).toEqual(undefined);
          cancelSyncTailWork();
          persistence.set('sync_progress', null);
          LingoLinq.sync_testing_real_boards = false;
        });
      });
    });

    // The late answer of the timed-out request is stored on the device (utils/board_download.js store_late_board),
    // stamped then; the retry uses that copy instead of downloading the board again (the old code reloaded it:
    // 3 requests, 're-downloaded'). docs/task-management/2026-11-16_sync-late-copy-current.md.
    it("should use the copy stored late by a timed-out request when the board is tried again", function() {
      db_wait(function() {
        var late = { at: null };
        var base = answers([{ reject: { error: 'timeout' } }, { resolve: board167 }]);
        var response = { calls: 0, then: function(ok, fail) { if(base.calls === 0) { late.at = (new Date()).getTime(); } var p = base.then(ok, fail); response.calls = base.calls; return p; } };
        var state = syncWithBoard167(response, false, function() {
          var target = persistenceTarget() || persistence;
          var priorFind = target.find;
          stubOnPersistence('find', function(store, key) {
            if(store === 'board' && key == '167' && late.at) {
              return RSVP.resolve({ id: '167', key: 'fred/slow', image_url: 'http://example.com/board.png', buttons: [], grid: { rows: 1, columns: 1, order: [[null]] }, permissions: { view: true }, image_urls: {}, retrieved: late.at });
            }
            return priorFind.apply(target, arguments);
          });
        });
        waitsFor(function() { return waitForSyncDoneAndSettled(state.result) && state.tailDone; });
        runs(function() {
          expect(response.calls).toEqual(2); // the failed request, then the retry's find; no reload
          expect(statusFor167().status).toEqual('downloaded');
          expect(statusFor167().error).toEqual(undefined);
          cancelSyncTailWork();
          persistence.set('sync_progress', null);
          LingoLinq.sync_testing_real_boards = false;
        });
      });
    });

    // The drawer tells boards still to get from saved boards whose pictures wait (services/persistence.js parked_content);
    // a board whose lookup is parked is NOT saved, and must never be counted as content (review of a28508b74).
    it("counts a board waiting to be looked up again as not saved, for the drawer", function() {
      db_wait(function() {
        var seen = [];
        var real = persistence.update_sync_progress;
        stubOnPersistence('update_sync_progress', function() {
          var res = real.apply(this, arguments);
          var p = this.get('sync_progress');
          if(p && p.parked) { seen.push([p.parked, p.parked_content]); }
          return res;
        });
        var response = answers([{ reject: { error: 'timeout' } }, { resolve: board167 }]);
        var state = syncWithBoard167(response);
        waitsFor(function() { return waitForSyncDoneAndSettled(state.result) && state.tailDone; });
        runs(function() {
          expect(seen.length > 0).toEqual(true); // the walk reported the parked board while it waited
          expect(seen.every(function(s) { return s[0] === 1 && s[1] === 0; })).toEqual(true);
          cancelSyncTailWork();
          persistence.set('sync_progress', null);
          LingoLinq.sync_testing_real_boards = false;
        });
      });
    });

    it("should try a timed-out board three more times, then report it", function() { // was "once more"; changed with Traci's approval 2026-11-14 (utils/board_retry.js)
      db_wait(function() {
        var response = answers([{ reject: { error: 'timeout' } }]);
        var state = syncWithBoard167(response);
        waitsFor(function() { return waitForSyncDoneAndSettled(state.result) && state.tailDone; });
        runs(function() {
          expect(response.calls).toEqual(4);
          expect(statusFor167().error).toEqual('board 167 failed retrieval for syncing, linked from 145');
          cancelSyncTailWork();
          persistence.set('sync_progress', null);
          LingoLinq.sync_testing_real_boards = false;
        });
      });
    });

    it("should ask for a board linked from two places at most four times", function() {
      db_wait(function() {
        var response = answers([{ reject: { error: 'timeout' } }]);
        var state = syncWithBoard167(response, true);
        waitsFor(function() { return waitForSyncDoneAndSettled(state.result) && state.tailDone; });
        runs(function() {
          expect(response.calls).toEqual(4);
          cancelSyncTailWork();
          persistence.set('sync_progress', null);
          LingoLinq.sync_testing_real_boards = false;
        });
      });
    });

    // The failing board is reached first, and a board synced after it links to it too. It was reported once
    // already, so it is not queued again: one error row for it, not one per board that links to it. The home
    // board's links carry keys, as real links do: the sync takes two links with no key for the same board.
    it("should report a board that could not be fetched once, though a later board links to it too", function() {
      db_wait(function() {
        var response = answers([{ reject: { error: 'timeout' } }]);
        var state = syncWithBoard167(response, 'failing board first');
        waitsFor(function() { return waitForSyncDoneAndSettled(state.result) && state.tailDone; });
        runs(function() {
          var log = persistence.get('sync_log') || [];
          var rows = ((log[0] && log[0].statuses) || []).filter(function(s) { return s.id == '167'; });
          expect(response.calls).toEqual(4);
          expect(rows.length).toEqual(1);
          expect(rows[0] && rows[0].error).toEqual('board fred/slow failed retrieval for syncing, linked from 145');
          expect(logById(queryLog, '160')).toNotEqual(undefined);
          cancelSyncTailWork();
          persistence.set('sync_progress', null);
          LingoLinq.sync_testing_real_boards = false;
        });
      });
    });

    // Part 4 (L4-B): a board that failed only because its retries ran out is not marked refused (PR #1328 keeps it).
    it("does not mark a board refused when it failed only because its retries ran out", function() {
      db_wait(function() {
        var response = answers([{ reject: { error: 'timeout' } }]);
        var state = syncWithBoard167(response, 'failing board first');
        waitsFor(function() { return waitForSyncDoneAndSettled(state.result) && state.tailDone; });
        runs(function() {
          var log = persistence.get('sync_log') || [];
          var rows = ((log[0] && log[0].statuses) || []).filter(function(s) { return s.id == '167'; });
          expect(response.calls).toEqual(4);
          expect(rows[0] && rows[0].error).toEqual('board fred/slow failed retrieval for syncing, linked from 145');
          expect(!!rows[0] && 'refused' in rows[0]).toEqual(false);
          // PR #1328's offline list reads this entry: a board that failed only on retries is not hidden when an earlier
          // sync saw it (an untagged error decides nothing, utils/offline_board_list.js seen_by_last_sync).
          var liked = { data: { id: '167', raw: { id: '167', key: 'fred/slow', name: 'Slow', user_name: 'other', buttons: [], grid: { order: [] } } } };
          var person = EmberObject.create({ user_name: log[0].user_id, preferences: {}, stats: { starred_board_refs: [{ id: '167', key: 'fred/slow' }] } });
          var seen_before = { user_id: log[0].user_id, statuses: [{ id: '167', key: 'fred/slow', status: 'cached' }] };
          expect(pick_device_boards([liked], person, [seen_before, log[0]]).map(function(b) { return b.key; })).toEqual(['fred/slow']);
          cancelSyncTailWork();
          persistence.set('sync_progress', null);
          LingoLinq.sync_testing_real_boards = false;
        });
      });
    });

    // Codex re-review of #1322 (P2): a thread coming back from a retry wait took a download slot directly, past the
    // limit on concurrent downloads. Here the limit is full when the board is parked (as when other walks hold every
    // slot): the retry must not start until a slot frees.
    it("should start a retried board only when a download slot is free", function() {
      db_wait(function() {
        var target = persistenceTarget() || persistence;
        var held = 10;
        var response = answers([{ reject: { error: 'timeout' } }, { resolve: board167 }]);
        var first = response.then;
        var slots_at_retry = null;
        response.then = function(ok, fail) {
          if(response.calls === 0) { target.active_board_threads = (target.active_board_threads || 0) + held; } // every slot taken
          if(response.calls === 1) { slots_at_retry = target.active_board_threads; }
          return first.call(response, ok, fail);
        };
        var state = syncWithBoard167(response);
        var parked_at = null;
        waitsFor(function() { if(response.calls >= 1 && (persistence.get('sync_progress.parked') || 0) > 0) { parked_at = parked_at || Date.now(); } return parked_at && Date.now() - parked_at > 300; });
        runs(function() {
          expect(response.calls).toEqual(1); // the retry waits for a slot, though its 1 ms test wait is long over
          target.active_board_threads = target.active_board_threads - held; // the slots free up
          waitsFor(function() { return waitForSyncDoneAndSettled(state.result) && state.tailDone; });
          runs(function() {
            // The resumed thread took exactly one slot (the end-of-sync reset to 0 would hide a missing or extra one).
            expect(slots_at_retry).toEqual(1);
            expect(response.calls).toEqual(3); // the failed request, then find and reload (the harness asks twice; see "should try a board that timed out once more")
            expect(statusFor167().error).toEqual(undefined);
            cancelSyncTailWork();
            persistence.set('sync_progress', null);
            LingoLinq.sync_testing_real_boards = false;
          });
        });
      });
    });

    // A board whose wait is already over when its thread runs out of work comes back at once, and the thread keeps
    // its own slot (utils/board_retry.js wait, resume(items, true)). The retry clock (performance.now) runs fast here,
    // so the wait is over; the walk's other timers use Date.now and are unaffected.
    it("should retry at once, keeping its slot, a board whose wait is already over", function() {
      db_wait(function() {
        var target = persistenceTarget() || persistence;
        var realNow = window.performance.now.bind(window.performance);
        var jump = 0;
        var response = answers([{ reject: { error: 'timeout' } }, { resolve: board167 }]);
        stub(window.performance, 'now', function() {
          if(response.calls >= 1) { jump += 1000000; } // every read after the failed request is far past any retry wait
          return realNow() + jump;
        });
        var first = response.then;
        var slots_at_retry = null;
        response.then = function(ok, fail) {
          if(response.calls === 1) { slots_at_retry = target.active_board_threads; }
          return first.call(response, ok, fail);
        };
        var state = syncWithBoard167(response);
        waitsFor(function() { return waitForSyncDoneAndSettled(state.result) && state.tailDone; });
        runs(function() {
          expect(slots_at_retry).toEqual(1); // its own slot, not a second one
          expect(response.calls).toEqual(3);
          expect(statusFor167().error).toEqual(undefined);
          cancelSyncTailWork();
          persistence.set('sync_progress', null);
          LingoLinq.sync_testing_real_boards = false;
        });
      });
    });

    // Runs the walk with two threads: one looks up the slow board while the other walks a board that links to it.
    it("does not queue a board again while it is being looked up", function() {
      db_wait(function() {
        LingoLinq.sync_testing_threads = 2;
        var target = persistenceTarget() || persistence;
        var real = target.board_lookup;
        var asked = [];
        stubOnPersistence('board_lookup', function(id) {
          asked.push(String(id));
          return real.apply(target, arguments);
        });
        var response = { then: function(ok, fail) { // answered once the board that also links to it has been walked
          return new RSVP.Promise(function(resolve) { setTimeout(function() { resolve(board167); }, 1500); }).then(ok, fail);
        } };
        var state = syncWithBoard167(response, 'failing board first');
        waitsFor(function() { return waitForSyncDoneAndSettled(state.result) && state.tailDone; });
        runs(function() {
          LingoLinq.sync_testing_threads = null;
          expect(asked.indexOf('160') > asked.indexOf('167')).toEqual(true); // the other board was walked meanwhile
          expect(asked.filter(function(id) { return id === '167'; }).length).toEqual(1);
          cancelSyncTailWork();
          persistence.set('sync_progress', null);
          LingoLinq.sync_testing_real_boards = false;
        });
      });
    });

    it("writes nothing into the next sync when a board fails after its own sync ended", function() {
      db_wait(function() {
        var fail_now = null;
        var next_sync = { sync_id: 'the next sync', started_at: Date.now() };
        var response = { then: function(ok, fail) { return new RSVP.Promise(function(resolve, reject) { fail_now = reject; }).then(ok, fail); } };
        syncWithBoard167(response);
        var failed_at = null;
        waitsFor(function() {
          if(fail_now && !failed_at) {
            persistence.set('sync_progress', next_sync);
            fail_now({ error: 'timeout' });
            failed_at = Date.now();
          }
          return failed_at && Date.now() - failed_at > 300;
        });
        runs(function() {
          expect(next_sync.retried_lookups).toEqual(undefined);
          cancelSyncTailWork();
          persistence.set('sync_progress', null);
          LingoLinq.sync_testing_real_boards = false;
        });
      });
    });

    // The limit is the number of slots: with the only slot taken by another walk, the retry waits (it was one over).
    it("does not start a retried board when exactly every slot is taken", function() {
      db_wait(function() {
        var target = persistenceTarget() || persistence;
        var response = answers([{ reject: { error: 'timeout' } }, { resolve: board167 }]);
        var first = response.then;
        response.then = function(ok, fail) {
          if(response.calls === 0) { target.active_board_threads = (target.active_board_threads || 0) + 1; } // another walk holds one
          return first.call(response, ok, fail);
        };
        var state = syncWithBoard167(response);
        var parked_at = null;
        waitsFor(function() { if(response.calls >= 1 && (persistence.get('sync_progress.parked') || 0) > 0) { parked_at = parked_at || Date.now(); } return parked_at && Date.now() - parked_at > 300; });
        runs(function() {
          expect(response.calls).toEqual(1);
          target.active_board_threads = target.active_board_threads - 1;
          waitsFor(function() { return waitForSyncDoneAndSettled(state.result) && state.tailDone; });
          runs(function() {
            expect(statusFor167().error).toEqual(undefined);
            cancelSyncTailWork();
            persistence.set('sync_progress', null);
            LingoLinq.sync_testing_real_boards = false;
          });
        });
      });
    });

    it("should not try a board again when the server refused it", function() {
      db_wait(function() {
        var response = answers([{ reject: { error: 'Not authorized' } }, { resolve: board167 }]);
        var state = syncWithBoard167(response);
        waitsFor(function() { return waitForSyncDoneAndSettled(state.result) && state.tailDone; });
        runs(function() {
          expect(response.calls).toEqual(1);
          expect(statusFor167().error).toEqual('board 167 failed retrieval for syncing, linked from 145');
          cancelSyncTailWork();
          persistence.set('sync_progress', null);
          LingoLinq.sync_testing_real_boards = false;
        });
      });
    });
  });

  // board_lookup answers 'cached' (no download) when the copy in memory is current. In memory is not on the
  // device: Modern view pushes the boards of a /tree answer into the store without saving them. Once the sync has
  // read the device's board list, a board that is not in it is downloaded, which also saves it.
  describe("a board marked cached must be on the device (#1212)", function() {
    function lookupCurrent(deviceBoards, allowAnyCached, extra) {
      persistence.set('sync_progress', deviceBoards === undefined ? {} : { device_boards: deviceBoards, device_boards_read_at: 1000 });
      var rec = EmberObject.create(Object.assign({ id: '1_1213', key: 'example/current', fresh: false, current_revision: 'r1', permissions: { view: true }, image_urls: {} }, extra || {}));
      stub(rec, 'reload', function() { rec.reloaded = true; return RSVP.resolve(rec); });
      stub(LingoLinq.store, 'peekRecord', function() { return null; });
      stub(LingoLinq.store, 'findRecord', function(type, id) { if(type == 'board' && id == '1_1213') { return RSVP.resolve(rec); } });
      var res = { rec: rec, done: false };
      var revisions = allowAnyCached ? {} : {'1_1213': 'r1'};
      persistence.board_lookup('1_1213', {}, revisions, null, allowAnyCached).then(function() { res.done = true; }, function(e) { res.error = e; res.done = true; });
      return res;
    }
    function onlyStatus() {
      var list = persistence.get('sync_progress.board_statuses') || [];
      return list.map(function(s) { return s.status; });
    }

    // Follow-up item 2 (docs/task-management/2026-11-22-offline-boards-followup.md): a 'cached' row the server's revision
    // list confirmed is a server answer when the list came from a server that checks view permission (the wrapped
    // response, utils/board_revocation.js view_checked), so the offline list may let it end an older refusal; the same
    // match from the older flat map, or an allow_any_cached row (no server answer), is not.
    function lookupWithRevisions(revisions, allow_any_cached) {
      persistence.set('sync_progress', { device_boards: {'1_1213': true}, device_boards_read_at: 1000 });
      var rec = EmberObject.create({ id: '1_1213', key: 'example/current', fresh: false, current_revision: 'r1', permissions: { view: true }, image_urls: {} });
      stub(rec, 'reload', function() { rec.reloaded = true; return RSVP.resolve(rec); });
      stub(LingoLinq.store, 'peekRecord', function() { return null; });
      stub(LingoLinq.store, 'findRecord', function(type, id) { if(type == 'board' && id == '1_1213') { return RSVP.resolve(rec); } });
      var res = { done: false };
      persistence.board_lookup('1_1213', {}, revisions, null, allow_any_cached).then(function() { res.done = true; }, function() { res.done = true; });
      return res;
    }
    it("counts a revision-confirmed cached board as answered when the revision list was view-checked", function() {
      var res = lookupWithRevisions(boardRevocation.checked_revisions({'1_1213': 'r1'}), false);
      waitsFor(function() { return res.done; });
      runs(function() {
        expect(onlyStatus()).toEqual(['cached']);
        expect(Object.keys(persistence.get('sync_progress.answered') || {}).sort()).toEqual(['1_1213', 'example/current']);
        persistence.set('sync_progress', null);
      });
    });

    it("does not count a revision match from the older flat revision list as answered", function() {
      var res = lookupWithRevisions({'1_1213': 'r1'}, false);
      waitsFor(function() { return res.done; });
      runs(function() {
        expect(onlyStatus()).toEqual(['cached']);
        expect(persistence.get('sync_progress.answered')).toEqual(undefined);
        persistence.set('sync_progress', null);
      });
    });

    it("does not count an allow_any_cached board as answered", function() {
      var res = lookupWithRevisions(boardRevocation.checked_revisions({}), true);
      waitsFor(function() { return res.done; });
      runs(function() {
        expect(onlyStatus()).toEqual(['cached']);
        expect(persistence.get('sync_progress.answered')).toEqual(undefined);
        persistence.set('sync_progress', null);
      });
    });

    it("downloads a current board that is in memory but not among the device's boards", function() {
      var res = lookupCurrent({});
      waitsFor(function() { return res.done; });
      runs(function() {
        expect(res.rec.reloaded).toEqual(true);
        expect(onlyStatus()).toEqual(['re-downloaded']);
        persistence.set('sync_progress', null);
      });
    });

    [['its id', {'1_1213': true}], ['its key', {'example/current': true}]].forEach(function(row) {
      it("leaves a current board alone when the device has it under " + row[0], function() {
        var res = lookupCurrent(row[1]);
        waitsFor(function() { return res.done; });
        runs(function() {
          expect(res.rec.reloaded).toEqual(undefined);
          expect(onlyStatus()).toEqual(['cached']);
          persistence.set('sync_progress', null);
        });
      });
    });

    // The adapter stamps what it fetched from the server (`retrieved`) and stores what it fetches, so a board
    // fetched AFTER the sync read the device's boards is on the device though that list does not have it.
    it("leaves a current board alone when the adapter fetched it after the sync read the device's boards", function() {
      var res = lookupCurrent({}, false, { retrieved: 2000 });
      waitsFor(function() { return res.done; });
      runs(function() {
        expect(res.rec.reloaded).toEqual(undefined);
        expect(onlyStatus()).toEqual(['cached']);
        persistence.set('sync_progress', null);
      });
    });

    // A stamp from before the list was read proves nothing: had that fetch been saved, the row would be in the
    // list. (Its save can fail, on a full device, and the stamp stays on the record for the session.)
    it("downloads a current board whose record was fetched before the sync read the device's boards, and is not among them", function() {
      var res = lookupCurrent({}, false, { retrieved: 500 });
      waitsFor(function() { return res.done; });
      runs(function() {
        expect(res.rec.reloaded).toEqual(true);
        expect(onlyStatus()).toEqual(['re-downloaded']);
        persistence.set('sync_progress', null);
      });
    });

    it("downloads a board not on the device also when any cached copy would do (a supervisee whose revisions failed)", function() {
      var res = lookupCurrent({}, true);
      waitsFor(function() { return res.done; });
      runs(function() {
        expect(res.rec.reloaded).toEqual(true);
        expect(onlyStatus()).toEqual(['re-downloaded']);
        persistence.set('sync_progress', null);
      });
    });

    // Through a whole sync, with board rows kept in the harness's in-memory database (primeLocalSyncStorage; the
    // default harness answers an empty board list and drops board writes). The home board is current in memory, as after Modern view pushed it, and
    // the batch download fails, as it can under load.
    function syncWithHomeInMemory(storedFirst) {
      var state = { tailDone: false, done: false, boardRequests: 0 };
      primeBoardRevisionsSyncHarness(function() { state.tailDone = true; });
      primeLocalSyncStorage([]);
      var board = {id: '1_145', key: 'fred/home', full_set_revision: 'current', permissions: {}, current_revision: 'current', image_urls: {},
        image_url: 'http://example.com/board.png', buttons: [], grid: {rows: 1, columns: 1, order: [[null]]}};
      stubStoreUrl(function(url) { return RSVP.resolve({url: url}); });
      chainPersistenceAjax(function(url) {
        if(url == '/api/v1/users/1340/board_revisions') { return RSVP.resolve({revisions: {'1_145': 'current', 'fred/home': 'current'}, revoked_ids: []}); }
      });
      stubOnPersistence('find_changed', function() { return RSVP.resolve([]); });
      var ready = storedFirst ? persistence.store('board', board, board.id) : RSVP.resolve();
      ready.then(function() {
        refreshBoardsInStore([board]); // in memory, with no stamp from the adapter
        persistence.force_reload = null; // set by an earlier test's last reload; it would send this board's fetch past its row
        LingoLinq.all_wait = true;
        queryLog.real_lookup = true;
        stub(window.$, 'realAjax', function(options) {
          if(isCrisisVocabularyRequest(options.url)) { return RSVP.resolve({board: crisisVocabularyBoard()}); }
          if(options.url === '/api/v1/users/1340') {
            return RSVP.resolve({user: {id: '1340', user_name: 'fred', avatar_url: 'http://example.com/pic.png', preferences: {home_board: {id: '1_145'}}}});
          } else if(options.url == '/api/v1/boards/1_145') {
            state.boardRequests++;
            return RSVP.resolve({board: board});
          } else if(options.url && options.url.match(/\/api\/v1\/buttonsets\//)) {
            return RSVP.resolve({ buttonset: { buttons: [], full_set_revision: 'current' } });
          }
          return RSVP.reject({});
        });
        var finish = function() { state.done = true; };
        persistence.sync(1340).then(finish, finish);
      });
      return state;
    }
    function homeStatus() {
      var log = (persistenceTarget() || persistence).get('sync_log') || [];
      return (((log[log.length - 1] || {}).statuses || []).find(function(s) { return s.id == '1_145'; }) || {}).status;
    }
    function homeRowOnDevice() {
      var repo = (capabilities.dbman && capabilities.dbman.repo && capabilities.dbman.repo.board) || [];
      return repo.some(function(r) { return String(r.id).indexOf('1_145') !== -1; });
    }
    function endWholeSync() {
      cancelSyncTailWork();
      persistence.set('sync_progress', null);
      LingoLinq.sync_testing_real_boards = false;
      boardRevocation.reset_for_tests();
      ensureBoardAbsentFromLocalDb('1_145');
    }

    it("a sync downloads and saves a board that was current in memory only", function() {
      db_wait(function() {
        ensureBoardAbsentFromLocalDb('1_145');
        var state = syncWithHomeInMemory(false);
        waitsFor(function() { return waitForSyncDoneAndSettled(state.done) && state.tailDone; });
        runs(function() {
          expect(state.boardRequests).toEqual(1);
          expect(homeStatus()).toEqual('re-downloaded'); var counted = ((persistenceTarget() || persistence).get('sync_log') || []).slice(-1)[0] || {}; expect(((counted.counters || {}).boards || {}).fetched).toEqual(2); // item 0.1 (review of #1371): the reload the server answered and Crisis Vocabulary, each counted once by the adapter
          expect(homeRowOnDevice()).toEqual(true);
          endWholeSync();
        });
      });
    });

    // Follow-up item 2 (docs/task-management/2026-11-22-offline-boards-followup.md): a board on the device at the revision
    // the server lists but NOT in memory is confirmed by sync_boards' batch pre-step, which board_lookup then reuses; it
    // is a server answer, so the finished entry lists it in `answered`.
    function syncWithHomeOnDeviceOnly() {
      var state = { tailDone: false, done: false, boardRequests: 0 };
      primeBoardRevisionsSyncHarness(function() { state.tailDone = true; });
      primeLocalSyncStorage([]);
      var board = {id: '1_145', key: 'fred/home', full_set_revision: 'current', permissions: {}, current_revision: 'current', image_urls: {},
        image_url: 'http://example.com/board.png', buttons: [], grid: {rows: 1, columns: 1, order: [[null]]}};
      stubStoreUrl(function(url) { return RSVP.resolve({url: url}); });
      chainPersistenceAjax(function(url) {
        if(url == '/api/v1/users/1340/board_revisions') { return RSVP.resolve({revisions: {'1_145': 'current', 'fred/home': 'current'}, revoked_ids: []}); }
      });
      stubOnPersistence('find_changed', function() { return RSVP.resolve([]); });
      persistence.store('board', board, board.id).then(function() {
        var in_memory = LingoLinq.store.peekRecord('board', '1_145');
        if(in_memory) { in_memory.unloadRecord(); }
        persistence.force_reload = null;
        LingoLinq.all_wait = true;
        queryLog.real_lookup = true;
        stub(window.$, 'realAjax', function(options) {
          if(isCrisisVocabularyRequest(options.url)) { return RSVP.resolve({board: crisisVocabularyBoard()}); }
          if(options.url === '/api/v1/users/1340') {
            return RSVP.resolve({user: {id: '1340', user_name: 'fred', avatar_url: 'http://example.com/pic.png', preferences: {home_board: {id: '1_145'}}}});
          } else if(options.url == '/api/v1/boards/1_145') {
            state.boardRequests++;
            return RSVP.resolve({board: board});
          } else if(options.url && options.url.match(/\/api\/v1\/buttonsets\//)) {
            return RSVP.resolve({ buttonset: { buttons: [], full_set_revision: 'current' } });
          }
          return RSVP.reject({});
        });
        var finish = function() { state.done = true; };
        persistence.sync(1340).then(finish, finish);
      });
      return state;
    }
    it("records a board the batch pre-step confirmed (on the device, not in memory) as answered", function() {
      db_wait(function() {
        var state = syncWithHomeOnDeviceOnly();
        waitsFor(function() { return waitForSyncDoneAndSettled(state.done) && state.tailDone; });
        runs(function() {
          var log = (persistenceTarget() || persistence).get('sync_log') || [];
          var last = log[log.length - 1] || {};
          expect(state.boardRequests).toEqual(0);
          expect(homeStatus()).toEqual('cached');
          expect((last.answered || []).indexOf('1_145')).not.toEqual(-1);
          endWholeSync();
        });
      });
    });

    // Follow-up item 2: a board the device holds at an older revision than the server lists is fetched by sync_boards'
    // batch download (users#boards?ids=, which serves only boards the person can view), a server answer.
    it("records a board fetched by the batch download as answered", function() {
      db_wait(function() {
        var state = { tailDone: false, done: false };
        primeBoardRevisionsSyncHarness(function() { state.tailDone = true; });
        primeLocalSyncStorage([]);
        var board = {id: '1_145', key: 'fred/home', full_set_revision: 'current', permissions: {}, current_revision: 'current', image_urls: {},
          image_url: 'http://example.com/board.png', buttons: [], grid: {rows: 1, columns: 1, order: [[null]]}};
        var batch_urls = [];
        stubStoreUrl(function(url) { return RSVP.resolve({url: url}); });
        chainPersistenceAjax(function(url) {
          if(url == '/api/v1/users/1340/board_revisions') { return RSVP.resolve({revisions: {'1_145': 'current', 'fred/home': 'current'}, revoked_ids: []}); }
          if(url.indexOf('/api/v1/users/1340/boards?ids=') === 0) { batch_urls.push(url); return RSVP.resolve([board]); }
        });
        stubOnPersistence('find_changed', function() { return RSVP.resolve([]); });
        persistence.store('board', Object.assign({}, board, {current_revision: 'older', full_set_revision: 'older'}), board.id).then(function() {
          var in_memory = LingoLinq.store.peekRecord('board', '1_145');
          if(in_memory) { in_memory.unloadRecord(); }
          persistence.force_reload = null;
          LingoLinq.all_wait = true;
          queryLog.real_lookup = true;
          stub(window.$, 'realAjax', function(options) {
            if(isCrisisVocabularyRequest(options.url)) { return RSVP.resolve({board: crisisVocabularyBoard()}); }
            if(options.url === '/api/v1/users/1340') {
              return RSVP.resolve({user: {id: '1340', user_name: 'fred', avatar_url: 'http://example.com/pic.png', preferences: {home_board: {id: '1_145'}}}});
            } else if(options.url == '/api/v1/boards/1_145') {
              return RSVP.resolve({board: board});
            } else if(options.url && options.url.match(/\/api\/v1\/buttonsets\//)) {
              return RSVP.resolve({ buttonset: { buttons: [], full_set_revision: 'current' } });
            }
            return RSVP.reject({});
          });
          var finish = function() { state.done = true; };
          persistence.sync(1340).then(finish, finish);
        });
        waitsFor(function() { return waitForSyncDoneAndSettled(state.done) && state.tailDone; });
        runs(function() {
          var log = (persistenceTarget() || persistence).get('sync_log') || [];
          var last = log[log.length - 1] || {};
          expect(batch_urls.length).toEqual(1); var counted = ((persistenceTarget() || persistence).get('sync_log') || []).slice(-1)[0] || {}; expect(((counted.counters || {}).boards || {}).fetched).toEqual(2); // item 0.1 (review of #1371): 1_145 from the batch and Crisis Vocabulary from the adapter, each once
          expect(homeStatus()).toEqual('downloaded');
          expect((last.answered || []).indexOf('1_145')).not.toEqual(-1);
          endWholeSync();
        });
      });
    });

    // Review of #1450 (M1): the batch download saves boards with store() directly, not through the adapter's queue, so
    // the result's wait for queued writes did not see them, and the batch resolved on the first save of its last chunk.
    // A batched board's write that lands late must still land before the result appears.
    it("does not report the result before a board saved by the batch download is on the device", function() {
      db_wait(function() {
        var state = { tailDone: false, done: false, write_started: false, board_written: false, at_result: null };
        primeBoardRevisionsSyncHarness(function() { state.tailDone = true; });
        primeLocalSyncStorage([]);
        var board = {id: '1_145', key: 'fred/home', full_set_revision: 'current', permissions: {}, current_revision: 'current', image_urls: {},
          image_url: 'http://example.com/board.png', buttons: [], grid: {rows: 1, columns: 1, order: [[null]]}};
        // A second board the device does not have yet: the batch's chunk holds two boards, and the first save to settle
        // used to resolve the batch while the other was still being written.
        var other = Object.assign({}, board, {id: '1_146', key: 'fred/other'});
        stubStoreUrl(function(url) { return RSVP.resolve({url: url}); });
        chainPersistenceAjax(function(url) {
          if(url == '/api/v1/users/1340/board_revisions') { return RSVP.resolve({revisions: {'1_145': 'current', 'fred/home': 'current', '1_146': 'current', 'fred/other': 'current'}, revoked_ids: []}); }
          if(url.indexOf('/api/v1/users/1340/boards?ids=') === 0) { return RSVP.resolve([board, other]); }
        });
        stubOnPersistence('find_changed', function() { return RSVP.resolve([]); });
        persistence.store('board', Object.assign({}, board, {current_revision: 'older', full_set_revision: 'older'}), board.id).then(function() {
          var in_memory = LingoLinq.store.peekRecord('board', '1_145');
          if(in_memory) { in_memory.unloadRecord(); }
          persistence.force_reload = null;
          LingoLinq.all_wait = true;
          queryLog.real_lookup = true;
          // The other batched board's write answers 1.5 s later, as a slow device would (answered one layer above dbman: this
          // module's harness writes through primeLocalSyncStorage's storage.store).
          var local_store = lingoLinqExtras.storage.store;
          stub(lingoLinqExtras.storage, 'store', function(store, record, key) {
            var raw = record && record.raw;
            if(store === 'board' && !state.write_started && raw && raw.id === '1_146') {
              state.write_started = true;
              return new RSVP.Promise(function(resolve, reject) {
                setTimeout(function() {
                  local_store.call(lingoLinqExtras.storage, store, record, key).then(function(res) { state.board_written = true; resolve(res); }, reject);
                }, 1500);
              });
            }
            return local_store.call(lingoLinqExtras.storage, store, record, key);
          });
          stub(window.$, 'realAjax', function(options) {
            if(isCrisisVocabularyRequest(options.url)) { return RSVP.resolve({board: crisisVocabularyBoard()}); }
            if(options.url === '/api/v1/users/1340') {
              return RSVP.resolve({user: {id: '1340', user_name: 'fred', avatar_url: 'http://example.com/pic.png', preferences: {home_board: {id: '1_145'}}}});
            } else if(options.url == '/api/v1/boards/1_145') {
              return RSVP.resolve({board: board});
            } else if(options.url && options.url.match(/\/api\/v1\/buttonsets\//)) {
              return RSVP.resolve({ buttonset: { buttons: [], full_set_revision: 'current' } });
            }
            return RSVP.reject({});
          });
          var observer = function() {
            var status = persistence.get('sync_status');
            if(status && status !== 'syncing' && !state.at_result) { state.at_result = { status: status, board_written: state.board_written }; }
          };
          persistence.addObserver('sync_status', observer);
          state.stop_observing = function() { persistence.removeObserver('sync_status', observer); };
          var finish = function() { state.done = true; };
          persistence.sync(1340).then(finish, finish);
        });
        waitsFor(function() { return waitForSyncDoneAndSettled(state.done) && state.tailDone && state.at_result; }, 10000);
        runs(function() {
          state.stop_observing();
          expect([state.write_started, state.at_result.board_written, state.at_result.status].join(' ')).toEqual('true true succeeded'); // started, written when the result appeared, status
          endWholeSync();
        });
      });
    });

    // P18 (web memory): the batch download asks for one chunk of up to 25 boards at a time. It used to start the next
    // chunk on every saved board, so the rest of the chunks ran at once (each a large server answer) and the batch
    // step ended while they were still in flight. Sixty boards the device does not have: three chunks, with the
    // home board last, so a walk that starts early fetches it on its own.
    // opts.auto: answer each chunk after 50 ms; otherwise state.answer(i) answers chunk i.
    // opts.hold_saves: board saves wait until state.release_saves().
    function syncInChunks(opts) {
      var state = { tailDone: false, done: false, chunks: [], in_flight: 0, max_in_flight: 0, home_requests: 0, held: [] };
      primeBoardRevisionsSyncHarness(function() { state.tailDone = true; });
      primeLocalSyncStorage([]);
      var board_for = function(id) {
        return {id: id, key: id == '1_145' ? 'fred/home' : 'fred/b' + id, full_set_revision: 'current', permissions: {}, current_revision: 'current',
          image_urls: {}, image_url: 'http://example.com/board.png', buttons: [], grid: {rows: 1, columns: 1, order: [[null]]}};
      };
      var revisions = {};
      for(var i = 200; i < 259; i++) { revisions['1_' + i] = 'current'; }
      revisions['1_145'] = 'current';
      revisions['fred/home'] = 'current';
      var answer_chunk = function(chunk) {
        if(chunk.answered) { return; }
        chunk.answered = true;
        state.in_flight--;
        var ids = opts.answer_ids ? opts.answer_ids(state.chunks.indexOf(chunk), chunk.ids) : chunk.ids; // a chunk may leave out boards (opts.answer_ids)
        chunk.resolve(ids.map(board_for));
      };
      state.answer = function(i) { answer_chunk(state.chunks[i]); }; // called inside runs, which wraps it in a run loop
      stubStoreUrl(function(url) { return RSVP.resolve({url: url}); });
      chainPersistenceAjax(function(url, ajax_opts) {
        if(url == '/api/v1/users/1340/board_revisions') { state.revisions_asked = (state.revisions_asked || 0) + 1; if(opts.on_revisions) { opts.on_revisions(); } return RSVP.resolve({revisions: revisions, revoked_ids: []}); } // opts.on_revisions: something pressed while the device's boards are read, before any chunk
        if(url.indexOf('/api/v1/users/1340/boards?ids=') === 0) {
          var chunk = { url: url, opts: ajax_opts || {}, ids: url.split('ids=')[1].split(',') };
          state.chunks.push(chunk);
          state.in_flight++;
          state.max_in_flight = Math.max(state.max_in_flight, state.in_flight);
          var promise = new RSVP.Promise(function(resolve) { chunk.resolve = resolve; });
          if(opts.auto || (opts.auto_upto && state.chunks.length <= opts.auto_upto)) { setTimeout(function() { answer_chunk(chunk); }, 50); } // opts.auto_upto: only the first n chunks answer by themselves
          return promise;
        }
      });
      stubOnPersistence('find_changed', function() {
        if(opts.hold_changed) { return new RSVP.Promise(function(resolve) { state.changed = state.changed || []; state.changed.push(function() { resolve([]); }); }); } // opts.hold_changed: each sync's changed-records step waits until state.changed[i]() releases it
        return RSVP.resolve([]);
      });
      var local_store = lingoLinqExtras.storage.store;
      state.release_saves = function() { var held = state.held; state.held = []; held.forEach(function(go) { go(); }); };
      stub(lingoLinqExtras.storage, 'store', function(store, record, key) {
        if(opts.hold_saves && store === 'board') {
          return new RSVP.Promise(function(resolve, reject) {
            state.held.push(function() { local_store.call(lingoLinqExtras.storage, store, record, key).then(resolve, reject); });
          });
        }
        return local_store.call(lingoLinqExtras.storage, store, record, key);
      });
      persistence.force_reload = null;
      LingoLinq.all_wait = true;
      queryLog.real_lookup = true;
      stub(window.$, 'realAjax', function(options) {
        if(isCrisisVocabularyRequest(options.url)) { return RSVP.resolve({board: crisisVocabularyBoard()}); }
        if(options.url === '/api/v1/users/1340') {
          var user_json = {user: {id: '1340', user_name: 'fred', avatar_url: 'http://example.com/pic.png', preferences: {home_board: {id: '1_145'}}}};
          if(opts.hold_user && !state.user_held) { // opts.hold_user: the first user reload waits until state.release_user()
            return new RSVP.Promise(function(resolve) { state.user_held = true; state.release_user = function() { resolve(user_json); }; });
          }
          return RSVP.resolve(user_json);
        } else if(options.url == '/api/v1/boards/1_145') {
          state.home_requests++;
          return RSVP.resolve({board: board_for('1_145')});
        } else if(options.url && options.url.match(/\/api\/v1\/buttonsets\//)) {
          return RSVP.resolve({ buttonset: { buttons: [], full_set_revision: 'current' } });
        }
        return RSVP.reject({});
      });
      var finish = function() { state.done = true; };
      persistence.sync(1340).then(finish, finish);
      return state;
    }
    it("asks for one chunk of the batch download at a time", function() {
      db_wait(function() {
        var state = syncInChunks({auto: true});
        waitsFor(function() { return waitForSyncDoneAndSettled(state.done) && state.tailDone; }, 15000);
        runs(function() {
          expect([state.chunks.length, state.max_in_flight].join(' ')).toEqual('3 1'); // chunks asked for, most at once
          endWholeSync();
        });
      });
    });

    it("finishes the batch download before the walk starts, so a board in the last chunk is not fetched again", function() {
      db_wait(function() {
        var state = syncInChunks({auto: true});
        waitsFor(function() { return waitForSyncDoneAndSettled(state.done) && state.tailDone; }, 15000);
        runs(function() {
          expect([state.home_requests, homeStatus()].join(' ')).toEqual('0 downloaded'); // the home board's own requests, its status
          endWholeSync();
        });
      });
    });

    // The call sets no timeout of its own, so it got 8 s and then two retries of 20 s, and the server built each
    // abandoned answer again. One try of up to 30 s; a failure falls back to the board walk, which retries.
    it("asks for each chunk once, with a 30 second timeout", function() {
      db_wait(function() {
        var state = syncInChunks({auto: true});
        waitsFor(function() { return waitForSyncDoneAndSettled(state.done) && state.tailDone; }, 15000);
        runs(function() {
          expect(state.chunks.map(function(c) { return c.opts.timeout + '/' + c.opts.attempt; })).toEqual(['30000/3', '30000/3', '30000/3']);
          endWholeSync();
        });
      });
    });

    // The walk reads a downloaded board from the sync's lookups, set when the board is pushed; the result already
    // waits for the saves (track_eventual_write). So a slow device save must not hold back the next chunk.
    // This helper's waitsFor only sets the condition of the next runs, and each runs polls from the start, so a
    // sequence of steps is written as nested runs.
    it("asks for the next chunk while the last chunk's boards are still being saved", function() {
      db_wait(function() {
        var state = syncInChunks({hold_saves: true});
        waitsFor(function() { return state.chunks.length === 1; }, 5000);
        runs(function() {
          state.answer(0);
          waitsFor(function() { return state.chunks.length === 2; }, 5000);
          runs(function() {
            expect(state.held.length > 0).toEqual(true); // chunk 2 was asked for while chunk 1's saves were still held
            state.answer(1);
            waitsFor(function() { return state.chunks.length === 3; }, 5000);
            runs(function() {
              state.answer(2);
              // R5: a save that never finishes holds back neither the batch step nor the walk (it reads `lookups`): the
              // walk's lookup of the home board (last chunk) finishes while every save is still held (board_roots is
              // written after that lookup, services/persistence.js note_board_root).
              waitsFor(function() { var progress = (persistenceTarget() || persistence).get('sync_progress'); return !!(progress && progress.board_roots && progress.board_roots['1_145']); }, 5000);
              runs(function() {
                expect(state.held.length > 0).toEqual(true); // the walk looked up the home board with saves still held
                waitsFor(function() { state.release_saves(); return waitForSyncDoneAndSettled(state.done) && state.tailDone; }, 15000);
                runs(function() { endWholeSync(); });
              });
            });
          });
        });
      });
    });

    it("asks for no further chunk after the sync is cancelled", function() {
      db_wait(function() {
        var state = syncInChunks({});
        waitsFor(function() { return state.chunks.length === 1; }, 5000);
        runs(function() {
          (persistenceTarget() || persistence).cancel_sync();
          state.answer(0);
          var until = Date.now() + 300;
          waitsFor(function() { return Date.now() >= until; });
          runs(function() {
            expect(state.chunks.length).toEqual(1);
            waitsFor(function() { return waitForSyncDoneAndSettled(state.done); }, 15000);
            runs(function() { endWholeSync(); });
          });
        });
      });
    });

    // The same stop when a newer sync has taken over (a new sync_id).
    function stopsBetweenChunks(stop) {
      db_wait(function() {
        var state = syncInChunks({});
        waitsFor(function() { return state.chunks.length === 1; }, 5000);
        runs(function() {
          stop(persistenceTarget() || persistence);
          state.answer(0);
          var until = Date.now() + 300;
          waitsFor(function() { return Date.now() >= until; });
          runs(function() {
            expect(state.chunks.length).toEqual(1);
            waitsFor(function() { return waitForSyncDoneAndSettled(state.done); }, 15000);
            runs(function() { endWholeSync(); });
          });
        });
      });
    }
    it("asks for no further chunk after a newer sync took over", function() {
      stopsBetweenChunks(function(target) { target.set('sync_progress.sync_id', 'newer-sync'); });
    });

    // Cancel ends the batch step at once (the waker cancel_sync calls, utils/board_retry.js wake_parked); it used to
    // wait for the chunk in flight, up to 30 s. A chunk that answers after the cancel is not pushed or saved.
    it("ends the sync at once when Cancel is pressed while a chunk is downloading", function() {
      db_wait(function() {
        var state = syncInChunks({});
        waitsFor(function() { return state.chunks.length === 1; }, 5000);
        runs(function() {
          (persistenceTarget() || persistence).cancel_sync();
          waitsFor(function() { return waitForSyncDoneAndSettled(state.done); }, 5000);
          runs(function() {
            expect(state.done).toEqual(true);
            state.answer(0);
            var until = Date.now() + 300;
            waitsFor(function() { return Date.now() >= until; });
            runs(function() {
              expect([state.chunks.length, !!LingoLinq.store.peekRecord('board', '1_200')].join(' ')).toEqual('1 false'); // chunks asked for, a board of the late answer in the store
              endWholeSync();
            });
          });
        });
      });
    });

    // The drawer's Try now (components/sync-progress-drawer.js onTryNow) also calls wake_parked, to bring back parked
    // boards early. It must not end a batch download that is still running: only a cancelled or replaced sync does.
    it("keeps the batch download going when Try now is pressed while a chunk is downloading", function() {
      db_wait(function() {
        var state = syncInChunks({});
        waitsFor(function() { return state.chunks.length === 1; }, 5000);
        runs(function() {
          wake_parked((persistenceTarget() || persistence).get('sync_progress'));
          state.answer(0);
          waitsFor(function() { return state.chunks.length === 2; }, 5000);
          runs(function() {
            state.answer(1);
            waitsFor(function() { return state.chunks.length === 3; }, 5000);
            runs(function() {
              state.answer(2);
              waitsFor(function() { return waitForSyncDoneAndSettled(state.done) && state.tailDone; }, 15000);
              runs(function() {
                expect([state.home_requests, homeStatus()].join(' ')).toEqual('0 downloaded'); // the home board (last chunk) was not fetched on its own
                endWholeSync();
              });
            });
          });
        });
      });
    });

    // R5: a chunk answer may leave out boards (the server answers only boards the person can view) or be empty: the
    // batch step still goes on to the next chunk.
    it("goes on to the next chunk when a chunk's answer leaves out a board", function() {
      db_wait(function() {
        var state = syncInChunks({auto: true, answer_ids: function(i, ids) { return i === 0 ? ids.slice(1) : ids; }});
        waitsFor(function() { return waitForSyncDoneAndSettled(state.done) && state.tailDone; }, 15000);
        runs(function() {
          expect([state.chunks.length, state.home_requests, homeStatus()].join(' ')).toEqual('3 0 downloaded'); // chunks asked for, home fetched on its own, home status
          expect([!!LingoLinq.store.peekRecord('board', '1_201'), !!LingoLinq.store.peekRecord('board', '1_200')].join(' ')).toEqual('true false'); // the partial chunk's boards were kept; the left-out one was not invented
          endWholeSync();
        });
      });
    });
    it("goes on to the next chunk when a chunk's answer is empty", function() {
      db_wait(function() {
        var state = syncInChunks({auto: true, answer_ids: function(i, ids) { return i === 0 ? [] : ids; }});
        waitsFor(function() { return waitForSyncDoneAndSettled(state.done) && state.tailDone; }, 15000);
        runs(function() {
          expect([state.chunks.length, homeStatus()].join(' ')).toEqual('3 downloaded'); // chunks asked for, home status
          endWholeSync();
        });
      });
    });
    // A board the answer leaves out is fetched by the walk when the walk reaches it (here the home board, last chunk).
    it("leaves a board a chunk's answer left out to the walk", function() {
      db_wait(function() {
        var state = syncInChunks({auto: true, answer_ids: function(i, ids) { return ids.filter(function(id) { return id !== '1_145'; }); }});
        waitsFor(function() { return waitForSyncDoneAndSettled(state.done) && state.tailDone; }, 15000);
        runs(function() {
          expect([state.chunks.length, state.home_requests, homeStatus()].join(' ')).toEqual('3 1 downloaded'); // chunks asked for, home fetched on its own, home status
          endWholeSync();
        });
      });
    });

    // Cancel pressed while the device's boards are read, before the first chunk: nothing else checks the sync between
    // the revisions answer and the first request, so the check at the start of each batch step must stop it.
    it("asks for no chunk when Cancel is pressed before the batch download starts", function() {
      db_wait(function() {
        var state = syncInChunks({auto: true, on_revisions: function() { (persistenceTarget() || persistence).cancel_sync(); }});
        waitsFor(function() { return waitForSyncDoneAndSettled(state.done); }, 15000);
        runs(function() {
          expect([state.revisions_asked, state.chunks.length].join(' ')).toEqual('1 0'); // revisions asked for, chunks asked for
          endWholeSync();
        });
      });
    });

    // Try now, then Cancel, with a chunk in flight: Try now must leave the Cancel waker in place, so Cancel still ends
    // the sync at once.
    it("still ends the sync at once when Cancel follows Try now while a chunk is downloading", function() {
      db_wait(function() {
        var state = syncInChunks({});
        waitsFor(function() { return state.chunks.length === 1; }, 5000);
        runs(function() {
          wake_parked((persistenceTarget() || persistence).get('sync_progress'));
          (persistenceTarget() || persistence).cancel_sync();
          waitsFor(function() { return waitForSyncDoneAndSettled(state.done); }, 5000);
          runs(function() {
            expect([state.done, state.chunks.length].join(' ')).toEqual('true 1'); // sync ended, chunks asked for
            state.answer(0);
            endWholeSync();
          });
        });
      });
    });

    // An error while pushing a chunk's boards (a store push that throws) ends the batch step; the board walk then
    // fetches what is missing. Advancing after the loop must not leave the batch step, and so the sync, waiting.
    it("finishes the sync when pushing a board from a chunk throws", function() {
      db_wait(function() {
        var state = syncInChunks({auto: true});
        var push = LingoLinq.store.push;
        stub(LingoLinq.store, 'push', function(json) {
          if(json && json.data && json.data.id === '1_203') { throw new Error('push failed'); }
          return push.apply(LingoLinq.store, arguments);
        });
        waitsFor(function() { return waitForSyncDoneAndSettled(state.done) && state.tailDone; }, 15000);
        runs(function() {
          expect([state.done, state.chunks.length].join(' ')).toEqual('true 1'); // sync finished, chunks asked for
          endWholeSync();
        });
      });
    });

    // No-reload sign-out (auth_spa_transition): services/app-state.js clear_user_state stops the running sync
    // (stop_sync_for_sign_out). It used to keep running for the previous person: it fetched boards with the next
    // person's token and, at its end, logged "Finished syncing <them>" with their boards, which the next person's
    // Sync Details lists. What the sign-out leaves must not be read as the person's own: no log entry, no status, no
    // pause of automatic syncing (public cancel_sync pauses it), no stored last status.
    var sign_out = function() { try { app_state.clear_user_state(); } catch(e) { /* teardown unrelated to the sync, in a bare test owner */ } };
    var leftovers = function(target) {
      return [(target.get('sync_log') || []).length, target.get('sync_status') || null, target.get('auto_sync_backoff_until') || null, stashes.get('last_sync_status') || null];
    };
    it("stops the sync at sign-out while a chunk is downloading, and records nothing", function() {
      db_wait(function() {
        var state = syncInChunks({});
        waitsFor(function() { return state.chunks.length === 1; }, 5000);
        runs(function() {
          var target = persistenceTarget() || persistence;
          stashes.persist('last_sync_status', null); target.set('auto_sync_backoff_until', null); // so a pause or a stored status set by the sign-out shows
          sign_out();
          waitsFor(function() { return waitForSyncDoneAndSettled(state.done); }, 5000); // ends before the chunk answers
          runs(function() {
            state.answer(0);
            var until = Date.now() + 300;
            waitsFor(function() { return Date.now() >= until; });
            runs(function() {
              expect(JSON.stringify([state.chunks.length].concat(leftovers(target)))).toEqual('[1,0,null,null,null]'); // chunks asked for, log entries, status, pause of automatic sync, stored last status
              endWholeSync();
            });
          });
        });
      });
    });

    // Clearing sync_progress alone did not stop a sync whose user reload was still out: the step after it rebuilt
    // sync_progress without the sync's id, and the walk and its end ran as usual. The person who signs in next (here
    // the same one again) syncs on their own; the old sync's reload answers while that sync is downloading, and the
    // old sync touches nothing of it (it used to take over its sync_progress, or end it and log it as its own).
    it("stops a sync at sign-out while its user reloads, and leaves the next sync alone", function() {
      db_wait(function() {
        var state = syncInChunks({hold_user: true});
        waitsFor(function() { return state.user_held; }, 5000);
        runs(function() {
          var target = persistenceTarget() || persistence;
          stashes.persist('last_sync_status', null); target.set('auto_sync_backoff_until', null); // so a pause or a stored status set by the old sync shows
          sign_out();
          var next = { done: false }; var next_done = function() { next.done = true; };
          persistence.sync(1340).then(next_done, next_done);
          waitsFor(function() { return state.chunks.length === 1; }, 15000); // the next sync's first chunk is out
          runs(function() {
            var next_sync_id = target.get('sync_progress.sync_id');
            state.release_user();
            waitsFor(function() { return state.done; }, 15000); // the old sync ended, while the next one downloads
            runs(function() {
              var during = [target.get('sync_progress.sync_id') === next_sync_id, (target.get('sync_log') || []).length, target.get('auto_sync_backoff_until') || 'none', stashes.get('last_sync_status') || 'none'].join(' ');
              state.answer(0);
              waitsFor(function() { return state.chunks.length === 2; }, 5000);
              runs(function() {
                state.answer(1);
                waitsFor(function() { return state.chunks.length === 3; }, 5000);
                runs(function() {
                  state.answer(2);
                  waitsFor(function() { return waitForSyncDoneAndSettled(next.done) && state.tailDone; }, 15000);
                  runs(function() {
                    expect([during, state.chunks.length, (target.get('sync_log') || []).length, target.get('sync_status'), target.get('sync_progress') || null, homeStatus()].join(' ')).toEqual('true 0 none none 3 1 succeeded  downloaded'); // while the next sync ran: its progress kept, nothing logged, no pause of automatic sync, no stored status; then chunks, log entries, status, progress left, home board
                    endWholeSync();
                  });
                });
              });
            });
          });
        });
      });
    });

    // The same person signs out after the walk, while one of the sync's later steps is still out (here its
    // changed-records step), and signs back in. The old sync ends when that step answers, while the new sync is still
    // running: it must not end the new sync or log itself (it used to null the new sync's progress and log
    // "succeeded", moving the stamps).
    it("stops a sync at sign-out whose later step answers during the same person's next sync", function() {
      db_wait(function() {
        var state = syncInChunks({auto: true, hold_changed: true});
        var target = persistenceTarget() || persistence;
        waitsFor(function() { var progress = target.get('sync_progress'); return (state.changed || []).length === 1 && !!(progress && progress.board_roots && progress.board_roots['1_145']); }, 15000);
        runs(function() {
          var old_sync_id = target.get('sync_progress.sync_id');
          stashes.persist('last_sync_status', null); target.set('auto_sync_backoff_until', null); // so a pause or a stored status set by the old sync shows
          sign_out();
          var next = { done: false }; var next_done = function() { next.done = true; };
          persistence.sync(1340).then(next_done, next_done);
          waitsFor(function() { return state.changed.length === 2 && target.get('sync_progress.root_user') == '1340' && target.get('sync_progress.sync_id') !== old_sync_id; }, 15000); // the next sync is running
          runs(function() {
            var next_sync_id = target.get('sync_progress.sync_id');
            state.changed[0]();
            waitsFor(function() { return state.done; }, 15000); // the old sync ended, while the next one runs
            runs(function() {
              var during = [target.get('sync_progress.sync_id') === next_sync_id, (target.get('sync_log') || []).length, target.get('auto_sync_backoff_until') || 'none', stashes.get('last_sync_status') || 'none'].join(' ');
              state.changed[1]();
              waitsFor(function() { return waitForSyncDoneAndSettled(next.done) && state.tailDone; }, 15000);
              runs(function() {
                expect([during, (target.get('sync_log') || []).length, target.get('sync_status'), target.get('sync_progress') || null].join(' ')).toEqual('true 0 none none 1 succeeded '); // while the next sync ran: its progress kept, nothing logged, no pause of automatic sync, no stored status; then log entries, status, progress left
                endWholeSync();
              });
            });
          });
        });
      });
    });

    // The drawer's "Downloading boards: n so far." reads pre_visited (utils/sync_progress.js). It counts the boards each
    // chunk brought back, so a chunk that leaves boards out does not count them (it used to read asked minus left).
    it("counts the boards each chunk of the batch download brought back", function() {
      db_wait(function() {
        var state = syncInChunks({answer_ids: function(i, ids) { return i === 1 ? ids.slice(0, 10) : ids; }});
        var target = persistenceTarget() || persistence;
        var counts = [];
        waitsFor(function() { return state.chunks.length === 1; }, 15000);
        runs(function() {
          counts.push(target.get('sync_progress.pre_visited'));
          state.answer(0);
          waitsFor(function() { return state.chunks.length === 2; }, 5000);
          runs(function() {
            counts.push(target.get('sync_progress.pre_visited'));
            state.answer(1);
            waitsFor(function() { return state.chunks.length === 3; }, 5000);
            runs(function() {
              counts.push(target.get('sync_progress.pre_visited'));
              state.answer(2);
              waitsFor(function() { return waitForSyncDoneAndSettled(state.done) && state.tailDone; }, 15000);
              runs(function() {
                expect(counts.join(' ')).toEqual('0 25 35'); // before any answer, after 25 boards, after a chunk of 25 that brought back 10
                endWholeSync();
              });
            });
          });
        });
      });
    });

    it("a sync leaves alone a board that is current in memory and already on the device", function() {
      db_wait(function() {
        var state = syncWithHomeInMemory(true);
        waitsFor(function() { return waitForSyncDoneAndSettled(state.done) && state.tailDone; });
        runs(function() {
          expect(state.boardRequests).toEqual(0);
          expect(homeStatus()).toEqual('cached');
          expect(homeRowOnDevice()).toEqual(true);
          endWholeSync();
        });
      });
    });

    it("leaves a current board alone when the device's boards were not read (a lookup outside a full sync)", function() {
      var res = lookupCurrent(undefined);
      waitsFor(function() { return res.done; });
      runs(function() {
        expect(res.rec.reloaded).toEqual(undefined);
        expect(onlyStatus()).toEqual(['cached']);
        persistence.set('sync_progress', null);
      });
    });
  });

  // On a slow link a board's request outlives the adapter's 15 s limit, the sync parks the board (claim_board_retry),
  // and the late answer is still saved to the device (utils/board_download.js store_late_board). The retry found that
  // copy older than the 5-minute freshness window and reloaded it, by key, downloading the same board twice (0.8 Mbps:
  // 80.6 MB instead of 43 MB; docs/task-management/2026-11-16_sync-late-copy-current.md). A retried board whose device
  // row is complete and was stored during this sync is used as it is.
  describe("a board saved late in a sync is not downloaded again", function() {
    var MIN = 60 * 1000;
    function lookupRetried(opts) {
      opts = opts || {};
      var now = (new Date()).getTime();
      var id = opts.id || '1_1216';
      var res = { reloads: 0, pushes: [], device_reads: [], done: false };
      var progress = { started_at: now - 10 * MIN, device_boards: {}, device_boards_read_at: now - 10 * MIN + 1000, retried_lookups: {} };
      if(opts.retried !== false) { progress.retried_lookups[id] = 1; }
      persistence.set('sync_progress', progress);
      // Default: a complete record served from the device row, its stamp past the freshness window.
      var rec = EmberObject.create(Object.assign({ id: '1_1216', global_id: '1_1216', key: 'example/late', fresh: false, current_revision: 'r1', permissions: { view: true }, image_urls: {}, retrieved: now - 6 * MIN }, opts.inMemory || {}));
      stub(rec, 'reload', function() { res.reloads++; return RSVP.resolve(rec); });
      stub(LingoLinq.store, 'peekRecord', function() { return opts.peeked ? rec : null; });
      stub(LingoLinq.store, 'findRecord', function(type, lookup) { if(type == 'board' && (lookup == '1_1216' || lookup == 'example/late')) { return RSVP.resolve(rec); } });
      res.pushed = EmberObject.create({ id: '1_1216', key: 'example/late' });
      stub(LingoLinq.store, 'push', function(json) { if(opts.pushFails) { throw new Error('push failed'); } res.pushes.push(json); return res.pushed; });
      var target = persistenceTarget() || persistence;
      var priorFind = target.find;
      stubOnPersistence('find', function(store, key) {
        if(store === 'board') {
          res.device_reads.push(key);
          var row = opts.row === undefined ? { id: '1_1216', key: 'example/late', buttons: [], permissions: { view: true }, image_urls: {}, current_revision: 'r1', retrieved: now - 6 * MIN } : opts.row;
          return row ? RSVP.resolve(row) : RSVP.reject({ error: 'record not found: board ' + key });
        }
        return priorFind.apply(target, arguments);
      });
      res.rec = rec;
      res.now = now;
      persistence.board_lookup(id, {}, opts.revisions || {}).then(function(b) { res.board = b; res.done = true; }, function(e) { res.error = e; res.done = true; });
      return res;
    }
    function statuses() {
      return (persistence.get('sync_progress.board_statuses') || []).map(function(s) { return s.status; });
    }
    function expectReloaded(res) {
      expect(res.error).toEqual(undefined);
      expect(res.reloads).toEqual(1);
      expect(res.pushes.length).toEqual(0);
      expect(statuses()).toEqual(['re-downloaded']);
    }

    it("uses a retried board's complete copy stored during this sync, with no second download", function() {
      var res = lookupRetried();
      waitsFor(function() { return res.done; });
      runs(function() {
        expect(res.error).toEqual(undefined);
        expect(res.reloads).toEqual(0);
        expect(res.device_reads).toEqual(['1_1216']); // by global id: a key lookup scans every board row (#1212)
        expect(res.pushes.length).toEqual(1);
        var pushedData = (res.pushes[0] || {}).data || { attributes: {} };
        expect(pushedData.id).toEqual('1_1216');
        expect(pushedData.attributes.retrieved).toEqual(res.now - 6 * MIN);
        expect(res.board).toEqual(res.pushed);
        expect(res.pushed.get('button_set_needs_reload')).toEqual(true);
        expect(statuses()).toEqual(['downloaded']);
        persistence.set('sync_progress', null);
      });
    });

    // Modern view pushes the open board's /tree folders into the store with no stamp and no image urls
    // (utils/board_detail_cache.js); store_late_board writes only the device, so the record never learns of the copy.
    it("uses the device's copy when the record in memory is the lite one from a /tree answer", function() {
      var res = lookupRetried({ peeked: true, inMemory: { image_urls: undefined, retrieved: undefined } });
      waitsFor(function() { return res.done; });
      runs(function() {
        expect(res.error).toEqual(undefined);
        expect(res.reloads).toEqual(0);
        expect(res.pushes.length).toEqual(1);
        expect(res.board).toEqual(res.pushed);
        expect(statuses()).toEqual(['downloaded']);
        persistence.set('sync_progress', null);
      });
    });

    it("uses the device's copy when the server's listed revision matches it, though the lite record has none", function() {
      var res = lookupRetried({ peeked: true, inMemory: { image_urls: undefined, retrieved: undefined, current_revision: undefined }, revisions: { '1_1216': 'r1' } });
      waitsFor(function() { return res.done; });
      runs(function() {
        expect(res.error).toEqual(undefined);
        expect(res.reloads).toEqual(0);
        expect(res.pushes.length).toEqual(1);
        expect(statuses()).toEqual(['downloaded']);
        persistence.set('sync_progress', null);
      });
    });

    it("downloads the board as before when putting the device's copy in the store fails", function() {
      var res = lookupRetried({ pushFails: true });
      waitsFor(function() { return res.done; });
      runs(function() {
        expectReloaded(res);
        persistence.set('sync_progress', null);
      });
    });

    [
      ['the board was not retried', { retried: false }],
      ['the server lists a newer revision', { revisions: { '1_1216': 'r2' } }],
      ['the device copy is partial', { row: { id: '1_1216', key: 'example/late', buttons: [], permissions: { view: true }, retrieved: (new Date()).getTime() - 6 * MIN } }],
      ['the device copy was stored before this sync', { row: { id: '1_1216', key: 'example/late', buttons: [], permissions: { view: true }, image_urls: {}, retrieved: (new Date()).getTime() - 11 * MIN } }],
      ['the device has no copy', { row: null }],
      // Kept as before: by key, the lookup was not one a parked retry makes for a board it knows by id.
      ['the board is looked up by key', { id: 'example/late' }]
    ].forEach(function(row) {
      it("downloads a stale board again when " + row[0], function() {
        var res = lookupRetried(row[1]);
        waitsFor(function() { return res.done; });
        runs(function() {
          expectReloaded(res);
          persistence.set('sync_progress', null);
        });
      });
    });

    // The window is judged from when the sync started, so the sync must record it, and keep it when it re-creates its
    // progress after the user refresh (services/persistence.js sync, "re-priming image cache"). The user's answer is
    // held back 30 ms, so a start taken again at the re-creation would be later than that answer.
    it("a sync records when it started and keeps it through the re-creation of its progress", function() {
      db_wait(function() {
        ensureBoardAbsentFromLocalDb('1_145');
        var state = { tailDone: false, done: false, seen: [] };
        primeBoardRevisionsSyncHarness(function() { state.tailDone = true; });
        primeLocalSyncStorage([]);
        var board = {id: '1_145', key: 'fred/home', full_set_revision: 'current', permissions: {}, current_revision: 'current', image_urls: {},
          image_url: 'http://example.com/board.png', buttons: [], grid: {rows: 1, columns: 1, order: [[null]]}};
        stubStoreUrl(function(url) { return RSVP.resolve({url: url}); });
        chainPersistenceAjax(function(url) {
          if(url == '/api/v1/users/1340/board_revisions') { return RSVP.resolve({revisions: {'1_145': 'current', 'fred/home': 'current'}, revoked_ids: []}); }
        });
        stubOnPersistence('find_changed', function() { return RSVP.resolve([]); });
        persistence.force_reload = null;
        LingoLinq.all_wait = true;
        queryLog.real_lookup = true;
        stub(window.$, 'realAjax', function(options) {
          if(isCrisisVocabularyRequest(options.url)) { return RSVP.resolve({board: crisisVocabularyBoard()}); }
          if(options.url === '/api/v1/users/1340') {
            state.user_answered_at = (new Date()).getTime();
            return new RSVP.Promise(function(resolve) {
              window.setTimeout(function() { resolve({user: {id: '1340', user_name: 'fred', avatar_url: 'http://example.com/pic.png', preferences: {home_board: {id: '1_145'}}}}); }, 30); // a plain timer: the waitsFor below waits for the sync
            });
          } else if(options.url == '/api/v1/boards/1_145') {
            state.seen.push(persistence.get('sync_progress.started_at'));
            return RSVP.resolve({board: board});
          } else if(options.url && options.url.match(/\/api\/v1\/buttonsets\//)) {
            return RSVP.resolve({ buttonset: { buttons: [], full_set_revision: 'current' } });
          }
          return RSVP.reject({});
        });
        persistence.set('sync_progress', null);
        state.before = (new Date()).getTime();
        var finish = function() { state.done = true; };
        persistence.sync(1340).then(finish, finish);
        waitsFor(function() { return waitForSyncDoneAndSettled(state.done) && state.tailDone; });
        runs(function() {
          expect(state.seen.length).toEqual(1);
          expect(typeof state.seen[0]).toEqual('number');
          expect(state.seen[0] >= state.before).toEqual(true);
          expect(state.seen[0] <= state.user_answered_at).toEqual(true);
          cancelSyncTailWork();
          persistence.set('sync_progress', null);
          LingoLinq.sync_testing_real_boards = false;
          boardRevocation.reset_for_tests();
          ensureBoardAbsentFromLocalDb('1_145');
        });
      });
    });
  });

  // A liked board is one the sync starts from, so it gets its button set checked like the home board
  // (utils/offline_sync_seeds.js gets_button_set). A board it links to does not get its own.
  describe("button sets for the boards a sync starts from", function() {
    ['service', 'utils'].forEach(function(impl) { it(impl + " sync: checks the button set of a liked board, and not of a board it links to", function() {
      db_wait(function() {
        cancelSyncTailWork();
        unloadSyncStoreRecords();
        resetSyncTestCaches();
        var tailDone = false;
        enableRealSyncBoards(stubOnPersistence, function() { tailDone = true; });
        persistence.set('sync_log', null);
        persistence.set('sync_progress', null);
        persistence.set('sync_status', null);
        stubStoreUrl(function(url) { return RSVP.resolve({url: url}); });
        stub(modal, 'error', function() { });
        stubOnPersistence('find_changed', function() { return RSVP.resolve([]); });
        var target = persistenceTarget() || persistence;
        var priorFind = target.find;
        var buttonSetChecks = [];
        stubOnPersistence('find', function(store, key) {
          if(store === 'buttonset') {
            buttonSetChecks.push(key);
            return RSVP.resolve({full_set_revision: 'current', buttons: []});
          }
          return priorFind.apply(target, arguments);
        });
        var grid = {rows: 1, columns: 1, order: [['1']]};
        var liked = {id: '1_501', key: 'fred/liked', full_set_revision: 'current', permissions: {}, current_revision: 'current', image_urls: {},
          image_url: 'http://example.com/board.png', buttons: [{id: '1', label: 'more', load_board: {id: '1_502', key: 'fred/linked'}}], grid: grid};
        var linked = {id: '1_502', key: 'fred/linked', full_set_revision: 'current', permissions: {}, current_revision: 'current', image_urls: {},
          image_url: 'http://example.com/board.png', buttons: [], grid: {rows: 1, columns: 1, order: [[null]]}};
        queryLog.defineFixture({
          method: 'GET',
          type: 'user',
          response: RSVP.resolve({user: {
            id: '1340', user_name: 'fred', avatar_url: 'http://example.com/pic.png', preferences: {},
            stats: {starred_boards: 1, starred_board_refs: [{id: liked.id, key: liked.key, image_url: liked.image_url}]}
          }}),
          id: '1340'
        });
        queryLog.defineFixture({ method: 'GET', type: 'board', response: RSVP.resolve({board: liked}), id: liked.key });
        queryLog.defineFixture({ method: 'GET', type: 'board', response: RSVP.resolve({board: linked}), id: linked.id });
        cacheStoredUrl('http://example.com/pic.png');
        cacheStoredUrl('http://example.com/board.png');
        defineCrisisVocabularyFixture();

        var result = null;
        var service = window.persistence;
        var ranUtils = false;
        if(impl === 'utils') {
          // As in "revoked boards": hide the service's sync and put the utils traversal back.
          window.persistence = utilsSyncWindow(service);
          var utilsSyncBoards = Object.getPrototypeOf(persistence).sync_boards;
          stub(persistence, 'sync_boards', function() {
            ranUtils = true;
            return utilsSyncBoards.apply(this, arguments).then(function(res) { tailDone = true; return res; });
          });
        }
        var finish = function(res) { window.persistence = service; result = res || 'done'; };
        persistence.sync(1340).then(finish, finish);
        waitsFor(function() { return waitForSyncDoneAndSettled(result) && tailDone; });
        runs(function() {
          expect(ranUtils).toEqual(impl === 'utils');
          expect(logById(queryLog, linked.id)).toNotEqual(undefined);
          // The sync names a board by the id or key it was looked up with: a liked board is seeded by its key.
          var checked = function(board) { return buttonSetChecks.indexOf(board.id) !== -1 || buttonSetChecks.indexOf(board.key) !== -1; };
          expect(checked(liked)).toEqual(true);
          expect(checked(linked)).toEqual(false);
          // In this harness the utils copy's sync ends with "unspecified sync error" after the boards are done
          // (the "revoked boards" utils test ends the same way), so only the service run checks the outcome.
          var log = (persistenceTarget() || persistence).get('sync_log') || [];
          if(impl === 'service') { expect((log[log.length - 1] || {}).issues).toEqual(false); }
          cancelSyncTailWork();
          persistence.set('sync_progress', null);
          LingoLinq.sync_testing_real_boards = false;
        });
      });
    }); });
  });

  // A root sync requested while another runs did nothing: check_first skipped its steps (another sync id) and its
  // promise never settled, so a home board picked mid-sync waited for the next stamp check (5 to 10 minutes) while the
  // drawer said "ready". It now queues one follow-up per person, started when the running sync ends (section 19 of
  // docs/task-management/2026-11-10_offline-followup-proposals.md).
  describe("a sync requested while another runs", function() {
    var payload = null;
    var calls = null;
    var saved_auto_sync = null;
    function prepareFollowUp(user_id) {
      saved_auto_sync = persistence.get('auto_sync');
      persistence.set('auto_sync', true);
      cancelSyncTailWork();
      unloadSyncStoreRecords();
      persistence.set('sync_progress', null);
      persistence.set('sync_status', null);
      persistence.set('root_sync_canceled', false);
      persistence._canceled_sync_id = null;
      stub(modal, 'error', function() { });
      stubOnPersistence('find_changed', function() { return RSVP.resolve([]); });
      stubOnPersistence('sync_user', function() { return RSVP.resolve(); });
      calls = [];
      payload = {user: {id: user_id, user_name: 'fred', preferences: {home_board: {id: '145'}}}};
      queryLog.defineFixture({ method: 'GET', type: 'user', response: RSVP.resolve(payload), id: user_id });
    }
    // Records each board pass: whose sync, its seeds, force, and the reason the root sync runs for.
    function recordPass(user, force) {
      calls.push({ user_id: user.get('id'), seeds: offlineSyncSeeds.seeds(user).map(function(s) { return s.id || s.key; }), force: force, reason: persistenceTarget()._root_sync_reason, pending: persistenceTarget().get('follow_up_sync_pending') });
    }
    function settles(promise) {
      var state = { done: false, ok: null, err: null };
      promise.then(function() { state.done = true; state.ok = true; }, function(err) { state.done = true; state.ok = false; state.err = err; });
      return state;
    }
    function finish() {
      persistence.set('auto_sync', saved_auto_sync);
      stashes.persist('last_sync_status', null);
      cancelSyncTailWork();
      persistence.set('sync_progress', null);
    }

    it("runs one follow-up whose seeds include a home board picked mid-sync", function() {
      db_wait(function() {
        prepareFollowUp('1350');
        var follow = null;
        stubOnPersistence('sync_boards', function(user, ids, synced, force) {
          recordPass(user, force);
          if(calls.length === 1) {
            payload.user.preferences.home_board = {id: '200'};
            follow = settles(persistence.sync('1350', null, null, 'home_board_changed'));
          }
          return RSVP.resolve({});
        });
        var first = settles(persistence.sync('1350'));
        waitsFor(function() { return first.done && follow && follow.done && syncSettled(); });
        runs(function() {
          expect(first.ok).toEqual(true);
          expect(follow.ok).toEqual(true);
          expect(calls.length).toEqual(2);
          expect(calls[0].seeds.indexOf('145') >= 0 && calls[0].seeds.indexOf('200') < 0).toEqual(true);
          expect(calls[1].seeds.indexOf('200') >= 0).toEqual(true);
          expect(calls[1].reason).toEqual('home_board_changed');
          finish();
        });
      });
    });

    it("runs a single request once", function() {
      db_wait(function() {
        prepareFollowUp('1351');
        stubOnPersistence('sync_boards', function(user, ids, synced, force) { recordPass(user, force); return RSVP.resolve({}); });
        var first = settles(persistence.sync('1351'));
        waitsFor(function() { return first.done && syncSettled(); });
        runs(function() {
          expect(first.ok).toEqual(true);
          expect(calls.length).toEqual(1);
          expect(persistenceTarget().get('follow_up_sync_pending')).toEqual(false);
          finish();
        });
      });
    });

    it("folds two mid-sync requests for one person into one follow-up, keeping force and the latest reason", function() {
      db_wait(function() {
        prepareFollowUp('1352');
        var a = null, b = null;
        stubOnPersistence('sync_boards', function(user, ids, synced, force) {
          if(calls.length === 0) {
            a = settles(persistence.sync('1352', true, null, 'home_board_changed'));
            b = settles(persistence.sync('1352', null, null, 'sidebar_update'));
          }
          recordPass(user, force);
          return RSVP.resolve({});
        });
        var first = settles(persistence.sync('1352'));
        waitsFor(function() { return first.done && a && a.done && b && b.done && syncSettled(); });
        runs(function() {
          expect(calls.length).toEqual(2);
          expect(calls[0].pending).toEqual(true);
          expect(calls[1].user_id).toEqual('1352');
          expect(calls[1].force).toEqual(true);
          expect(calls[1].reason).toEqual('sidebar_update');
          expect(a.ok && b.ok).toEqual(true);
          expect(persistence.get('sync_status') === 'syncing').toEqual(false);
          finish();
        });
      });
    });

    it("keeps the request's promise pending until its follow-up ends, and rejects it when the follow-up fails", function() {
      db_wait(function() {
        prepareFollowUp('1353');
        var follow = null;
        var fail_second = null;
        var gate = new RSVP.Promise(function(_resolve, reject) { fail_second = reject; });
        stubOnPersistence('sync_boards', function(user, ids, synced, force) {
          recordPass(user, force);
          if(calls.length === 1) {
            follow = settles(persistence.sync('1353', null, null, 'home_board_changed'));
            return RSVP.resolve({});
          }
          return gate;
        });
        var first = settles(persistence.sync('1353'));
        waitsFor(function() { return first.done && follow && calls.length === 2; });
        runs(function() {
          expect(follow.done).toEqual(false);
          fail_second({error: 'boom'});
          waitsFor(function() { return follow.done; });
          runs(function() {
            expect(follow.ok).toEqual(false);
            finish();
          });
        });
      });
    });

    // A cancel drops the follow-ups requested before it at once, whether the cancelled sync then rejects or resolves
    // (the board walk resolves on cancel, services/persistence.js, startBoardSync and nextBoard).
    [['rejects', function() { return RSVP.reject({error: 'canceled'}); }], ['resolves', function() { return RSVP.resolve({}); }]].forEach(function(variant) {
      it("drops a request made before a cancel (the cancelled sync " + variant[0] + ")", function() {
        db_wait(function() {
          prepareFollowUp('1354');
          var follow = null;
          stubOnPersistence('sync_boards', function(user, ids, synced, force) {
            recordPass(user, force);
            if(calls.length === 1) {
              follow = settles(persistence.sync('1354', null, null, 'home_board_changed'));
              persistence.cancel_sync();
              expect(persistenceTarget().get('follow_up_sync_pending')).toEqual(false);
              return variant[1]();
            }
            return RSVP.resolve({});
          });
          var first = settles(persistence.sync('1354'));
          waitsFor(function() { return first.done && follow && follow.done && syncSettled(); });
          runs(function() {
            expect(calls.length).toEqual(1);
            expect(follow.ok).toEqual(false);
            expect(persistence.get('sync_status') === 'syncing').toEqual(false);
            finish();
          });
        });
      });

      it("runs a request made after a cancel (the cancelled sync " + variant[0] + ")", function() {
        db_wait(function() {
          prepareFollowUp('1355');
          var follow = null;
          stubOnPersistence('sync_boards', function(user, ids, synced, force) {
            recordPass(user, force);
            if(calls.length === 1) {
              persistence.cancel_sync();
              follow = settles(persistence.sync('1355', null, null, 'home_board_changed'));
              return variant[1]();
            }
            return RSVP.resolve({});
          });
          var first = settles(persistence.sync('1355'));
          waitsFor(function() { return first.done && follow && follow.done && syncSettled(); });
          runs(function() {
            expect(calls.length).toEqual(2);
            expect(follow.ok).toEqual(true);
            expect(persistence.get('sync_status') === 'syncing').toEqual(false);
            finish();
          });
        });
      });
    });

    it("does not queue an automatic reason, and does not overwrite the running sync's reason", function() {
      db_wait(function() {
        prepareFollowUp('1356');
        var auto = null;
        var reason_after = null;
        stubOnPersistence('sync_boards', function(user, ids, synced, force) {
          recordPass(user, force);
          if(calls.length === 1) {
            auto = settles(persistence.sync('1356', null, null, 'sync_stamp_changed:a:b'));
            reason_after = persistenceTarget()._root_sync_reason;
          }
          return RSVP.resolve({});
        });
        var first = settles(persistence.sync('1356', null, null, 'home_board_changed'));
        waitsFor(function() { return first.done && auto && auto.done && syncSettled(); });
        runs(function() {
          expect(reason_after).toEqual('home_board_changed');
          expect(calls.length).toEqual(1);
          expect(auto.ok).toEqual(true);
          finish();
        });
      });
    });

    it("does not start the follow-up on a device that went offline, and rejects its request", function() {
      db_wait(function() {
        prepareFollowUp('1357');
        var was_online = persistence.get('online');
        var follow = null;
        stubOnPersistence('sync_boards', function(user, ids, synced, force) {
          recordPass(user, force);
          if(calls.length === 1) {
            follow = settles(persistence.sync('1357', null, null, 'home_board_changed'));
            persistence.set('online', false);
          }
          return RSVP.resolve({});
        });
        var first = settles(persistence.sync('1357'));
        waitsFor(function() { return first.done && follow && follow.done && syncSettled(); });
        runs(function() {
          persistence.set('online', was_online);
          expect(calls.length).toEqual(1);
          expect(follow.ok).toEqual(false);
          expect((follow.err || {}).error).toEqual('not online');
          finish();
        });
      });
    });

    // Picking a home board starts a sync only while automatic sync is on (utils/home_board.js and the pickers); one
    // turned off mid-sync is respected when the follow-up would start.
    it("does not start a home-board follow-up once automatic sync was turned off", function() {
      db_wait(function() {
        prepareFollowUp('1361');
        var follow = null;
        stubOnPersistence('sync_boards', function(user, ids, synced, force) {
          recordPass(user, force);
          if(calls.length === 1) {
            follow = settles(persistence.sync('1361', null, null, 'home_board_changed'));
            persistence.set('auto_sync', false);
          }
          return RSVP.resolve({});
        });
        var first = settles(persistence.sync('1361'));
        waitsFor(function() { return first.done && follow && follow.done && syncSettled(); });
        runs(function() {
          expect(calls.length).toEqual(1);
          expect(follow.ok).toEqual(false);
          finish();
        });
      });
    });

    // After a web sign-in that skips the reload, the open database is still the previous person's
    // (services/persistence.js local_db_is_current_user); a follow-up must not write the signed-in person's boards into it.
    it("does not start a follow-up into a database that is not the signed-in person's", function() {
      db_wait(function() {
        prepareFollowUp('1362');
        var follow = null;
        stubOnPersistence('sync_boards', function(user, ids, synced, force) {
          recordPass(user, force);
          if(calls.length === 1) {
            follow = settles(persistence.sync('1362', null, null, 'home_board_changed'));
            stubOnPersistence('local_db_is_current_user', function() { return false; });
          }
          return RSVP.resolve({});
        });
        var first = settles(persistence.sync('1362'));
        waitsFor(function() { return first.done && follow && follow.done && syncSettled(); });
        runs(function() {
          expect(calls.length).toEqual(1);
          expect((follow.err || {}).error).toEqual('signed out');
          finish();
        });
      });
    });

    // The base waits for extras and then calls sync() again (the wrapper). That inner call must run once and settle the
    // outer promise, never wait behind the outer call (which has not taken sync_progress).
    it("does not queue the sync a not-ready call starts once extras are ready", function() {
      db_wait(function() {
        prepareFollowUp('1358');
        var watchers = [];
        window.lingoLinqExtras = lingoLinqExtras;
        lingoLinqExtras.set('ready', false);
        stub(lingoLinqExtras.advance, 'watch', function(kind, callback) { watchers.push(callback); });
        stubOnPersistence('sync_boards', function(user, ids, synced, force) { recordPass(user, force); return RSVP.resolve({}); });
        var first = settles(persistence.sync('1358'));
        lingoLinqExtras.set('ready', true);
        expect(watchers.length).toEqual(1);
        watchers[0]();
        waitsFor(function() { return first.done && syncSettled(); });
        runs(function() {
          expect(first.ok).toEqual(true);
          expect(calls.length).toEqual(1);
          finish();
        });
      });
    });

    // A follow-up for someone else (a supervisor's Sync on a communicator's page, controllers/user/index.js) never
    // writes sync_status, so it must not hold the signed-in person's drawer.
    it("runs a follow-up for another person without holding the drawer", function() {
      db_wait(function() {
        prepareFollowUp('1359');
        stubSignedInUser('1360');
        // The supervisor's own database is open; the stand-in's user name does not match the test database's name.
        stubOnPersistence('local_db_is_current_user', function() { return true; });
        queryLog.defineFixture({ method: 'GET', type: 'user', response: RSVP.resolve({user: {id: '1360', user_name: 'supervisor', preferences: {home_board: {id: '145'}}}}), id: '1360' });
        var follow = null;
        stubOnPersistence('sync_boards', function(user, ids, synced, force) {
          recordPass(user, force);
          if(calls.length === 1) {
            follow = settles(persistence.sync('1359', 'all_reload'));
            calls[0].pending_after_request = persistenceTarget().get('follow_up_sync_pending');
          }
          return RSVP.resolve({});
        });
        var first = settles(persistence.sync('1360'));
        waitsFor(function() { return first.done && follow && follow.done && syncSettled(); });
        runs(function() {
          expect(calls.length).toEqual(2);
          expect(calls[0].pending_after_request).toEqual(false);
          expect(calls[1].user_id).toEqual('1359');
          expect(calls[1].force).toEqual('all_reload');
          expect(persistence.get('sync_status') === 'syncing').toEqual(false);
          finish();
        });
      });
    });

    // A request can arrive after sign-out (callbacks scheduled a second after a home copy, models/user.js and
    // controllers/application.js). Sign-out drops what was queued (services/app-state.js clear_user_state), but this
    // one is queued later; it must not start when the old sync settles, for nobody or for the next person.
    it("does not start a follow-up queued for someone who has since signed out", function() {
      db_wait(function() {
        prepareFollowUp('1363');
        var auth = { user_id: '1363', user_name: 'fred' };
        var real = stashes.get_object.bind(stashes);
        stub(stashes, 'get_object', function(key, include_prefix) {
          if(key === 'auth_settings') { return auth; }
          return real(key, include_prefix);
        });
        var follow = null;
        stubOnPersistence('sync_boards', function(user, ids, synced, force) {
          recordPass(user, force);
          if(calls.length === 1) {
            follow = settles(persistence.sync('1363', null, null, 'home_board_changed'));
            auth = null;
          }
          return RSVP.resolve({});
        });
        var first = settles(persistence.sync('1363'));
        waitsFor(function() { return first.done && follow && follow.done && syncSettled(); });
        runs(function() {
          expect(calls.length).toEqual(1);
          expect((follow.err || {}).error).toEqual('signed out');
          finish();
        });
      });
    });

    // The signed-in person is asked for as 'self' (home-board flows, the Sync button) and by their real id (the user
    // page's reload, controllers/user/index.js `persistence.sync(model.id, 'all_reload')`). Both name one person, so
    // they make one follow-up, not two syncs of the same boards in a row (review of #1268, 2026-11-13).
    it("merges a request for 'self' and one for the signed-in person's id into one follow-up", function() {
      db_wait(function() {
        prepareFollowUp('1364');
        queryLog.defineFixture({ method: 'GET', type: 'user', response: RSVP.resolve(payload), id: 'self' });
        stubSignedInUser('1364');
        stubOnPersistence('local_db_is_current_user', function() { return true; });
        var by_self = null;
        var by_id = null;
        stubOnPersistence('sync_boards', function(user, ids, synced, force) {
          recordPass(user, force);
          if(calls.length === 1) {
            by_self = settles(persistence.sync('self', null, null, 'home_board_changed'));
            by_id = settles(persistence.sync('1364', 'all_reload'));
          }
          return RSVP.resolve({});
        });
        var first = settles(persistence.sync('1364'));
        waitsFor(function() { return first.done && by_self && by_self.done && by_id && by_id.done && syncSettled(); });
        runs(function() {
          expect(by_self.ok).toEqual(true);
          expect(by_id.ok).toEqual(true);
          expect(calls.length).toEqual(2);
          expect(calls[1].force).toEqual('all_reload');
          finish();
        });
      });
    });
  });

  // docs/task-management/2026-11-16_sync-details-no-percent.md (R1): with no finished sync, Sync Details shows what a
  // stopped sync saved, grouped by board. Only the finished sync's entry used to keep the groups (`roots`) and the
  // failures recorded so far; a stopped one now keeps them too.
  describe("a failed sync's log entry, for Sync Details", function() {
    it("keeps which board each row was reached from, and the failures recorded before it stopped", function() {
      db_wait(function() {
        cancelSyncTailWork();
        unloadSyncStoreRecords();
        persistence.set('sync_progress', null);
        persistence.set('sync_status', null);
        persistence._canceled_sync_id = null;
        var saved = { last_sync_status: stashes.get('last_sync_status'), last_sync_at: persistence.get('last_sync_at') };
        stub(modal, 'error', function() { });
        stubOnPersistence('find_changed', function() { return RSVP.resolve([]); });
        stubOnPersistence('sync_user', function() { return RSVP.resolve(); });
        var roots = {
          '1_1': { root: 'me/core', name: 'Quick Core 60', role: 'home board', key: 'me/core', id: '1_1' },
          'me/core': { root: 'me/core', name: 'Quick Core 60', role: 'home board', key: 'me/core', id: '1_1' },
          '1_10': { root: 'me/core', name: 'Feel', key: 'me/core-feel', id: '1_10' },
          'me/core-feel': { root: 'me/core', name: 'Feel', key: 'me/core-feel', id: '1_10' }
        };
        stubOnPersistence('sync_boards', function() {
          persistence.set('sync_progress.board_statuses', [{ id: '1_1', key: 'me/core', status: 'downloaded' }, { id: '1_10', key: 'me/core-feel', status: 're-downloaded' }]);
          persistence.set('sync_progress.board_roots', roots);
          persistence.set('sync_progress.errors', [{ board_id: '1_10', board_key: 'me/core-feel', error: 'board me/core-feel failed retrieval for syncing, linked from me/core' }]);
          return RSVP.reject({error: 'failed to sync boards'});
        });
        queryLog.defineFixture({ method: 'GET', type: 'user', response: RSVP.resolve({user: {id: '1372', user_name: 'fred'}}), id: '1372' });
        var done = null;
        persistence.sync('1372').then(function() { done = 'resolved'; }, function() { done = 'rejected'; });
        waitsFor(function() { return done && syncSettled(); });
        runs(function() {
          var log = persistence.get('sync_log') || [];
          var last = log[log.length - 1] || {};
          expect(last.errored).toEqual(true);
          expect((last.roots || {})['me/core-feel']).toEqual(roots['me/core-feel']);
          var feel = (last.statuses || []).filter(function(row) { return row.key === 'me/core-feel'; });
          expect(feel.some(function(row) { return !!row.error; })).toEqual(true);
          stashes.persist('last_sync_status', saved.last_sync_status); // the failure branch writes these (services/persistence.js)
          persistence.set('sync_status_error', null);
          persistence.set('last_sync_at', saved.last_sync_at);
          cancelSyncTailWork();
          persistence.set('sync_progress', null);
          persistence.set('sync_status', null);
        });
      });
    });
  });

  // docs/task-management/2026-11-16_sync-details-no-percent.md Part 2: a stopped sync's entry (Cancel or failure) keeps
  // only what was really saved (a download its lookup never finished reads 'not_saved', not an error), the errors every
  // user's walk recorded, read from the live arrays (the sync_progress.errors copy is refreshed only at each walk step),
  // and the roots. PR #1328's offline list hides another owner's liked board on such an error.
  describe("a stopped sync's log entry: only what was saved, and every failure recorded", function() {
    var feel_error = 'board kid/feel failed retrieval for syncing, linked from kid/home';
    var parked_root = { root: 'me/core', name: 'Parked', key: 'me/core-parked', id: '1_2' };
    function planted() {
      return {
        board_statuses: [{ id: '1_1', key: 'me/core', status: 're-downloaded' }, { id: '1_2', key: 'me/core-parked', status: 're-downloaded' }, { id: '1_1', key: 'me/core', status: 're-downloaded' }],
        board_roots: { 'me/core-parked': parked_root, '1_2': parked_root },
        boards_done: { '1_1': true, 'me/core': true },
        progress_for: { '1_root': { board_errors: [] }, '1_kid': { board_errors: [{ board_id: '1_9', board_key: 'kid/feel', error: feel_error }] } },
        errors: [] // the copy, not yet refreshed: the kid's error is only in the live array
      };
    }
    function rows_by_key(entry) {
      var by = {};
      (entry.statuses || []).forEach(function(r) { (by[r.key] = by[r.key] || []).push(r); });
      return by;
    }

    it("a cancel that resolves logs what it saved, what it did not, every user's failures and the roots", function() {
      var svc = persistenceTarget() || persistence; // the service: utils/persistence has no end_canceled_sync
      var prior = { log: svc.get('sync_log'), canceled: svc._canceled_sync_id, event_at: svc.get('last_sync_event_at') };
      try {
        svc._canceled_sync_id = 'S-part2';
        svc.set('sync_progress', planted()); begin_counters('S-part2', 5); // item 0.1
        expect(svc.end_canceled_sync('S-part2', 'self', 'fred', false)).toEqual(true);
        var log = svc.get('sync_log') || [];
        var last = log[log.length - 1] || {};
        expect(last.canceled).toEqual(true); expect((last.counters || {}).started).toEqual(5); // item 0.1: a cancelled sync's entry carries its counters
        expect(svc.get('sync_progress')).toEqual(null);
        var by = rows_by_key(last);
        expect((by['me/core'] || []).length).toEqual(1);
        expect(((by['me/core'] || [])[0] || {}).status).toEqual('re-downloaded');
        expect(((by['me/core-parked'] || [])[0] || {}).status).toEqual('not_saved'); // guarded reads: a wrong entry fails here instead of dying (a death leaves the beforeEach stubs to the next test)
        expect(!!((by['me/core-parked'] || [])[0] || {}).error).toEqual(false);
        expect(((by['kid/feel'] || [])[0] || {}).error).toEqual(feel_error);
        expect((last.roots || {})['me/core-parked']).toEqual(parked_root);
      } finally {
        svc._canceled_sync_id = prior.canceled;
        svc.set('sync_log', prior.log);
        svc.set('last_sync_event_at', prior.event_at);
        svc.set('sync_progress', null);
      }
    });

    it("a failed sync logs only confirmed downloads, live errors, and a copy-only error once", function() {
      db_wait(function() {
        cancelSyncTailWork();
        unloadSyncStoreRecords();
        persistence.set('sync_progress', null);
        persistence.set('sync_status', null);
        persistence._canceled_sync_id = null;
        var saved = { last_sync_status: stashes.get('last_sync_status'), last_sync_at: persistence.get('last_sync_at') };
        var copy_only = { board_id: '1_7', board_key: 'me/only-in-copy', error: 'board me/only-in-copy failed retrieval for syncing' };
        stub(modal, 'error', function() { });
        stubOnPersistence('find_changed', function() { return RSVP.resolve([]); });
        stubOnPersistence('sync_user', function() { return RSVP.resolve(); });
        stubOnPersistence('sync_boards', function() {
          var p = planted();
          Object.keys(p).forEach(function(k) { if(k !== 'errors') { persistence.set('sync_progress.' + k, p[k]); } });
          persistence.set('sync_progress.errors', [copy_only]);
          return RSVP.reject({error: 'failed to sync boards'});
        });
        queryLog.defineFixture({ method: 'GET', type: 'user', response: RSVP.resolve({user: {id: '1373', user_name: 'fred'}}), id: '1373' });
        var done = null;
        persistence.sync('1373').then(function() { done = 'resolved'; }, function() { done = 'rejected'; });
        waitsFor(function() { return done && syncSettled(); });
        runs(function() {
          var log = persistence.get('sync_log') || [];
          var last = log[log.length - 1] || {};
          expect(last.errored).toEqual(true);
          var by = rows_by_key(last);
          expect(((by['me/core'] || [])[0] || {}).status).toEqual('re-downloaded');
          expect(((by['me/core-parked'] || [])[0] || {}).status).toEqual('not_saved');
          expect(((by['kid/feel'] || [])[0] || {}).error).toEqual(feel_error);
          expect((by['me/only-in-copy'] || []).length).toEqual(1);
          stashes.persist('last_sync_status', saved.last_sync_status);
          persistence.set('sync_status_error', null);
          persistence.set('last_sync_at', saved.last_sync_at);
          cancelSyncTailWork();
          persistence.set('sync_progress', null);
          persistence.set('sync_status', null);
        });
      });
    });

    // Red-team review (2026-11-20): the tags a walk put on its errors (`refused`, the walk's failure branch; `content`,
    // utils/sync_rollup.js content_error) reach a stopped entry's rows through live_board_errors and with_errors, so
    // PR #1328 reads a refusal recorded before a Cancel or a failure, and does not read a picture failure as one.
    function planted_tagged() {
      var p = planted();
      p.progress_for['1_kid'].board_errors = [
        { board_id: '1_9', board_key: 'kid/feel', error: feel_error, refused: true },
        { board_id: '1_8', board_key: 'kid/pics', error: 'board kid/pics failed to sync completely: button image failed to sync, http://example.com/p.png', content: true }
      ];
      return p;
    }

    it("a cancel keeps the tags of the failures the walk recorded", function() {
      var svc = persistenceTarget() || persistence; // the service: utils/persistence has no end_canceled_sync
      var prior = { log: svc.get('sync_log'), canceled: svc._canceled_sync_id, event_at: svc.get('last_sync_event_at') };
      try {
        svc._canceled_sync_id = 'S-tags';
        svc.set('sync_progress', planted_tagged());
        expect(svc.end_canceled_sync('S-tags', 'self', 'fred', false)).toEqual(true);
        var log = svc.get('sync_log') || [];
        expect((log[log.length - 1] || {}).confirmed).toEqual(true); // its rows went through confirmed_statuses (Part 5)
        var by = rows_by_key(log[log.length - 1] || {});
        expect(((by['kid/feel'] || [])[0] || {}).refused).toEqual(true);
        expect('content' in ((by['kid/feel'] || [])[0] || {})).toEqual(false);
        expect(((by['kid/pics'] || [])[0] || {}).content).toEqual(true);
        expect('refused' in ((by['kid/pics'] || [])[0] || {})).toEqual(false);
      } finally {
        svc._canceled_sync_id = prior.canceled;
        svc.set('sync_log', prior.log);
        svc.set('last_sync_event_at', prior.event_at);
        svc.set('sync_progress', null);
      }
    });

    it("a failed sync keeps the tags of the failures the walk recorded", function() {
      db_wait(function() {
        cancelSyncTailWork();
        unloadSyncStoreRecords();
        persistence.set('sync_progress', null);
        persistence.set('sync_status', null);
        persistence._canceled_sync_id = null;
        var saved = { last_sync_status: stashes.get('last_sync_status'), last_sync_at: persistence.get('last_sync_at') };
        stub(modal, 'error', function() { });
        stubOnPersistence('find_changed', function() { return RSVP.resolve([]); });
        stubOnPersistence('sync_user', function() { return RSVP.resolve(); });
        stubOnPersistence('sync_boards', function() {
          var p = planted_tagged();
          Object.keys(p).forEach(function(k) { persistence.set('sync_progress.' + k, p[k]); });
          return RSVP.reject({error: 'failed to sync boards'});
        });
        queryLog.defineFixture({ method: 'GET', type: 'user', response: RSVP.resolve({user: {id: '1373', user_name: 'fred'}}), id: '1373' });
        var done = null;
        persistence.sync('1373').then(function() { done = 'resolved'; }, function() { done = 'rejected'; });
        waitsFor(function() { return done && syncSettled(); });
        runs(function() {
          var log = persistence.get('sync_log') || [];
          var last = log[log.length - 1] || {};
          expect(last.errored).toEqual(true);
          expect(last.confirmed).toEqual(true); // its rows went through confirmed_statuses (Part 5)
          var by = rows_by_key(last);
          expect(((by['kid/feel'] || [])[0] || {}).refused).toEqual(true);
          expect(((by['kid/pics'] || [])[0] || {}).content).toEqual(true);
          expect('refused' in ((by['kid/pics'] || [])[0] || {})).toEqual(false);
          stashes.persist('last_sync_status', saved.last_sync_status);
          persistence.set('sync_status_error', null);
          persistence.set('last_sync_at', saved.last_sync_at);
          cancelSyncTailWork();
          persistence.set('sync_progress', null);
          persistence.set('sync_status', null);
        });
      });
    });
  });

  // Part 2 unit T: a finished sync's entry keeps the content tag on a board whose pictures or sounds did not all save,
  // both on the board's own row and on a row added for an error alone; a lookup failure gets none (PR #1328 hides
  // another owner's liked board only on that).
  describe("a finished sync's log entry: content failures tagged", function() {
    it("keeps content on the board's row and on an error-only row, and none on a lookup failure", function() {
      db_wait(function() {
        cancelSyncTailWork();
        unloadSyncStoreRecords();
        persistence.set('sync_progress', null);
        persistence.set('sync_status', null);
        persistence._canceled_sync_id = null;
        var saved = { last_sync_status: stashes.get('last_sync_status'), last_sync_at: persistence.get('last_sync_at'), last_sync_stamp: persistence.get('last_sync_stamp'), last_sync_event_at: persistence.get('last_sync_event_at') };
        var core_error = 'board me/core failed to sync completely: button image failed to sync, http://example.com/p.png';
        var pics_error = 'board me/pics failed to sync completely: button image failed to sync, http://example.com/q.png';
        var gone_error = 'board me/gone failed retrieval for syncing, linked from me/core';
        stub(modal, 'error', function() { });
        stubOnPersistence('find_changed', function() { return RSVP.resolve([]); });
        stubOnPersistence('sync_user', function() { return RSVP.resolve(); });
        stubOnPersistence('sync_boards', function() {
          persistence.set('sync_progress.board_statuses', [{ id: '1_1', key: 'me/core', status: 'downloaded' }]);
          persistence.set('sync_progress.errors', [
            { board_id: '1_1', board_key: 'me/core', error: core_error, content: true },
            { board_id: '1_3', board_key: 'me/pics', error: pics_error, content: true },
            { board_id: '1_5', board_key: 'me/gone', error: gone_error }
          ]);
          return RSVP.resolve({});
        });
        queryLog.defineFixture({ method: 'GET', type: 'user', response: RSVP.resolve({user: {id: '1374', user_name: 'fred'}}), id: '1374' });
        var done = null;
        persistence.sync('1374').then(function() { done = 'resolved'; }, function() { done = 'rejected'; });
        waitsFor(function() { return done && syncSettled(); });
        runs(function() {
          var log = persistence.get('sync_log') || [];
          var last = log[log.length - 1] || {};
          var row = function(k) { return (last.statuses || []).filter(function(r) { return r.key === k; })[0] || {}; };
          expect(!!last.canceled || !!last.errored).toEqual(false);
          expect(row('me/core').error).toEqual(core_error);
          expect(row('me/core').content).toEqual(true);
          expect(row('me/pics').content).toEqual(true);
          expect(row('me/gone').error).toEqual(gone_error);
          expect('content' in row('me/gone')).toEqual(false);
          stashes.persist('last_sync_status', saved.last_sync_status);
          persistence.set('sync_status_error', null);
          persistence.set('last_sync_at', saved.last_sync_at);
          persistence.set('last_sync_stamp', saved.last_sync_stamp); persistence.set('last_sync_event_at', saved.last_sync_event_at);
          cancelSyncTailWork();
          persistence.set('sync_progress', null);
          persistence.set('sync_status', null);
        });
      });
    });
  });

  // Part 4 (L4-B, 2026-11-20): the finished-sync merge (services/persistence.js sync) keeps a refusal's tag, as it
  // keeps content, and clears it when a later untagged error overwrites the row.
  describe("a finished sync's log entry: refusals tagged", function() {
    it("keeps refused on the board's row and on an error-only row, none on an untagged error, and clears a stale one", function() {
      db_wait(function() {
        cancelSyncTailWork();
        unloadSyncStoreRecords();
        persistence.set('sync_progress', null);
        persistence.set('sync_status', null);
        persistence._canceled_sync_id = null;
        var saved = { last_sync_status: stashes.get('last_sync_status'), last_sync_at: persistence.get('last_sync_at'), last_sync_stamp: persistence.get('last_sync_stamp'), last_sync_event_at: persistence.get('last_sync_event_at') };
        var core_error = 'board me/core failed retrieval for syncing, linked from me/home';
        var pics_error = 'board me/pics failed retrieval for syncing, linked from me/home'; var stale_error = 'board me/stale failed retrieval for syncing, linked from me/home';
        var gone_error = 'board me/gone failed retrieval for syncing, linked from me/core';
        stub(modal, 'error', function() { });
        stubOnPersistence('find_changed', function() { return RSVP.resolve([]); });
        stubOnPersistence('sync_user', function() { return RSVP.resolve(); });
        stubOnPersistence('sync_boards', function() {
          persistence.set('sync_progress.board_statuses', [{ id: '1_1', key: 'me/core', status: 'downloaded' }, { id: '1_7', key: 'me/stale', status: 'downloaded' }]);
          persistence.set('sync_progress.errors', [
            { board_id: '1_1', board_key: 'me/core', error: core_error, refused: true },
            { board_id: '1_3', board_key: 'me/pics', error: pics_error, refused: true },
            { board_id: '1_7', board_key: 'me/stale', error: stale_error, refused: true },
            { board_id: '1_7', board_key: 'me/stale', error: stale_error },
            { board_id: '1_5', board_key: 'me/gone', error: gone_error }
          ]);
          return RSVP.resolve({});
        });
        queryLog.defineFixture({ method: 'GET', type: 'user', response: RSVP.resolve({user: {id: '1374', user_name: 'fred'}}), id: '1374' });
        var done = null;
        persistence.sync('1374').then(function() { done = 'resolved'; }, function() { done = 'rejected'; });
        waitsFor(function() { return done && syncSettled(); });
        runs(function() {
          var log = persistence.get('sync_log') || [];
          var last = log[log.length - 1] || {};
          var row = function(k) { return (last.statuses || []).filter(function(r) { return r.key === k; })[0] || {}; };
          expect(!!last.canceled || !!last.errored).toEqual(false);
          expect(row('me/core').error).toEqual(core_error);
          expect(row('me/core').refused).toEqual(true);
          expect(row('me/pics').refused).toEqual(true);
          expect(row('me/gone').error).toEqual(gone_error);
          expect('refused' in row('me/gone')).toEqual(false);
          expect(row('me/stale').error).toEqual(stale_error);
          expect('refused' in row('me/stale')).toEqual(false); // a later untagged error overwrites the row and clears the tag
          stashes.persist('last_sync_status', saved.last_sync_status);
          persistence.set('sync_status_error', null);
          persistence.set('last_sync_at', saved.last_sync_at);
          persistence.set('last_sync_stamp', saved.last_sync_stamp); persistence.set('last_sync_event_at', saved.last_sync_event_at);
          cancelSyncTailWork();
          persistence.set('sync_progress', null);
          persistence.set('sync_status', null);
        });
      });
    });
  });

  // Part 3, unit F2 (docs/task-management/2026-11-16_sync-details-no-percent.md): a sync that stops after a board write
  // failed (a full device) is logged storage_failed, as a finished one is, so Sync Details never shows its rows as
  // "Saved before the sync stopped" (utils/sync_log_store.js partial_result).
  describe("a stopped sync after a failed write: storage_failed", function() {
    // The suite's harness (primeSyncHarness) stubs lingoLinqExtras.storage.store so only 'settings' writes reach the
    // device database; a dbman stub never sees a board write here. Fail the board write at the layer persistence.store
    // calls, and let every other store through, so only the board's write fails.
    function failing_writes() {
      var prior = lingoLinqExtras.storage.store;
      stub(lingoLinqExtras.storage, 'store', function(store, record, key) {
        if(store === 'board') { return RSVP.reject({error: 'error storing record in db', quota: true}); }
        return prior.call(lingoLinqExtras.storage, store, record, key);
      });
    }
    function start(id) {
      cancelSyncTailWork();
      unloadSyncStoreRecords();
      persistence.set('sync_progress', null);
      persistence.set('sync_status', null);
      persistence._canceled_sync_id = null;
      stub(modal, 'error', function() { });
      stubOnPersistence('find_changed', function() { return RSVP.resolve([]); });
      stubOnPersistence('sync_user', function() { return RSVP.resolve(); });
      queryLog.defineFixture({ method: 'GET', type: 'user', response: RSVP.resolve({user: {id: id, user_name: 'fred'}}), id: id });
    }
    function counters() { var svc = persistenceTarget() || persistence; return { svc: svc, failed: svc.failed_writes, quota: svc.failed_writes_quota }; }
    function restore(saved, c) {
      c.svc.failed_writes = c.failed; c.svc.failed_writes_quota = c.quota;
      stashes.persist('last_sync_status', saved.last_sync_status);
      persistence.set('sync_status_error', null);
      persistence.set('last_sync_at', saved.last_sync_at);
      cancelSyncTailWork();
      persistence.set('sync_progress', null);
      persistence.set('sync_status', null);
    }

    it("a failed sync logs storage_failed and is not shown as saved before it stopped", function() {
      db_wait(function() {
        var c = counters();
        var saved = { last_sync_status: stashes.get('last_sync_status'), last_sync_at: persistence.get('last_sync_at') };
        start('1375');
        failing_writes();
        stubOnPersistence('sync_boards', function() {
          return persistence.store('board', {id: '1_77', key: 'fred/full'}, 'fred/full').then(function() {
            persistence.set('sync_progress.board_statuses', [{ id: '1_77', key: 'fred/full', status: 'downloaded' }]);
            return RSVP.reject({error: 'failed to sync boards'});
          });
        });
        var done = null;
        persistence.sync('1375').then(function() { done = 'resolved'; }, function() { done = 'rejected'; });
        waitsFor(function() { return done && syncSettled(); });
        runs(function() {
          var log = persistence.get('sync_log') || [];
          var last = log[log.length - 1] || {};
          expect(last.errored).toEqual(true);
          expect(last.storage_failed).toEqual(true);
          var shown = partial_result([last]); // Part 5: shown, with only what was written: the failed board is not saved
          expect(!!shown && shown.entry === last).toEqual(true);
          expect(((last.statuses || []).filter(function(r) { return r.key === 'fred/full'; })[0] || {}).status).toEqual('not_saved');
          restore(saved, c);
        });
      });
    });

    // Round-2 review (2026-11-21): a stop after a failed write still counts the board it DID write as saved. The first
    // board write goes through; the second fails, so only that board reads not saved.
    function one_failing_board_write() {
      var prior = lingoLinqExtras.storage.store;
      var boards = 0;
      stub(lingoLinqExtras.storage, 'store', function(store, record, key) {
        if(store === 'board') { boards++; if(boards > 1) { return RSVP.reject({error: 'error storing record in db', quota: true}); } }
        return prior.call(lingoLinqExtras.storage, store, record, key);
      });
    }
    function written_then_failed(stop) {
      return function() {
        return persistence.store('board', {id: '1_80', key: 'fred/written'}, 'fred/written').then(function() {
          return persistence.store('board', {id: '1_81', key: 'fred/full3'}, 'fred/full3');
        }).then(function() {
          persistence.set('sync_progress.board_statuses', [{ id: '1_80', key: 'fred/written', status: 'downloaded' }, { id: '1_81', key: 'fred/full3', status: 'downloaded' }]);
          return stop();
        });
      };
    }
    function expect_written_kept(last) {
      var row = function(k) { return (last.statuses || []).filter(function(r) { return r.key === k; })[0] || {}; };
      expect(last.storage_failed).toEqual(true);
      var shown = partial_result([last]);
      expect(!!shown && shown.entry === last).toEqual(true);
      expect(row('fred/written').status).toEqual('downloaded');
      expect(row('fred/full3').status).toEqual('not_saved');
    }

    it("a failed sync after a failed write keeps the board it wrote as saved", function() {
      db_wait(function() {
        var c = counters();
        var saved = { last_sync_status: stashes.get('last_sync_status'), last_sync_at: persistence.get('last_sync_at') };
        start('1377');
        one_failing_board_write();
        stubOnPersistence('sync_boards', written_then_failed(function() { return RSVP.reject({error: 'failed to sync boards'}); }));
        var done = null;
        persistence.sync('1377').then(function() { done = 'resolved'; }, function() { done = 'rejected'; });
        waitsFor(function() { return done && syncSettled(); });
        runs(function() {
          var log = persistence.get('sync_log') || [];
          var last = log[log.length - 1] || {};
          expect(last.errored).toEqual(true);
          expect_written_kept(last);
          restore(saved, c);
        });
      });
    });

    it("a cancelled sync after a failed write keeps the board it wrote as saved", function() {
      db_wait(function() {
        var c = counters();
        var saved = { last_sync_status: stashes.get('last_sync_status'), last_sync_at: persistence.get('last_sync_at') };
        start('1378');
        one_failing_board_write();
        stubOnPersistence('sync_boards', written_then_failed(function() { persistence.cancel_sync(); return RSVP.resolve({}); }));
        var done = null;
        persistence.sync('1378').then(function() { done = 'resolved'; }, function() { done = 'rejected'; });
        waitsFor(function() { return done && syncSettled(); });
        runs(function() {
          var log = persistence.get('sync_log') || [];
          var last = log[log.length - 1] || {};
          expect(last.canceled).toEqual(true);
          expect_written_kept(last);
          restore(saved, c);
        });
      });
    });

    it("a cancelled sync that resolves after a failed write logs storage_failed", function() {
      db_wait(function() {
        var c = counters();
        var saved = { last_sync_status: stashes.get('last_sync_status'), last_sync_at: persistence.get('last_sync_at') };
        start('1376');
        failing_writes();
        stubOnPersistence('sync_boards', function() {
          return persistence.store('board', {id: '1_78', key: 'fred/full2'}, 'fred/full2').then(function() {
            persistence.set('sync_progress.board_statuses', [{ id: '1_78', key: 'fred/full2', status: 'downloaded' }]);
            persistence.cancel_sync();
            return RSVP.resolve({});
          });
        });
        var done = null;
        persistence.sync('1376').then(function() { done = 'resolved'; }, function() { done = 'rejected'; });
        waitsFor(function() { return done && syncSettled(); });
        runs(function() {
          var log = persistence.get('sync_log') || [];
          var last = log[log.length - 1] || {};
          expect(last.canceled).toEqual(true);
          expect(last.storage_failed).toEqual(true);
          var shown = partial_result([last]); // Part 5: shown, with only what was written: the failed board is not saved
          expect(!!shown && shown.entry === last).toEqual(true);
          expect(((last.statuses || []).filter(function(r) { return r.key === 'fred/full2'; })[0] || {}).status).toEqual('not_saved');
          restore(saved, c);
        });
      });
    });

    it("end_canceled_sync checks only failures since its sync began, and none when it is not told when that was", function() {
      var svc = persistenceTarget() || persistence; // the service: utils/persistence has no end_canceled_sync
      var prior = { log: svc.get('sync_log'), canceled: svc._canceled_sync_id, event_at: svc.get('last_sync_event_at'), failed: svc.failed_writes, quota: svc.failed_writes_quota };
      var last = function() { var log = svc.get('sync_log') || []; return log[log.length - 1] || {}; };
      var plant = function() { svc.set('sync_progress', { board_statuses: [{ id: '1_1', key: 'me/core', status: 'cached' }] }); };
      try {
        svc.failed_writes = 5; // failures from before this sync (the counter lasts the session)
        svc._canceled_sync_id = 'S-f2a'; plant();
        expect(svc.end_canceled_sync('S-f2a', 'self', 'fred', false)).toEqual(true);
        expect(last().storage_failed).toEqual(undefined);
        svc._canceled_sync_id = 'S-f2b'; plant();
        expect(svc.end_canceled_sync('S-f2b', 'self', 'fred', false, 5)).toEqual(true);
        expect(last().storage_failed).toEqual(undefined);
        svc.failed_writes = 6;
        svc._canceled_sync_id = 'S-f2c'; plant();
        expect(svc.end_canceled_sync('S-f2c', 'self', 'fred', false, 5)).toEqual(true);
        expect(last().storage_failed).toEqual(true);
      } finally {
        svc.failed_writes = prior.failed; svc.failed_writes_quota = prior.quota;
        svc._canceled_sync_id = prior.canceled;
        svc.set('sync_log', prior.log);
        svc.set('last_sync_event_at', prior.event_at);
        svc.set('sync_progress', null);
      }
    });
  });

  // A cancelled sync whose board walk resolves (the walk resolves on cancel, services/persistence.js nextBoard) ended in
  // the success branch: 'succeeded' with "ready for offline use" in the drawer right after Cancel, the stash and the
  // sync clocks moved as if the boards were saved (section 22 of docs/task-management/2026-11-10_offline-followup-proposals.md).
  describe("a cancelled sync that resolves", function() {
    it("ends as canceled: no success, no moved sync clock, a canceled log entry", function() {
      db_wait(function() {
        cancelSyncTailWork();
        unloadSyncStoreRecords();
        persistence.set('sync_progress', null);
        persistence.set('sync_status', null);
        persistence.set('root_sync_canceled', false);
        persistence._canceled_sync_id = null;
        stashes.persist('last_sync_status', 'finished');
        var saved = { last_sync_at: persistence.get('last_sync_at'), last_sync_stamp: persistence.get('last_sync_stamp'), last_sync_event_at: persistence.get('last_sync_event_at') };
        var event_at_start = null;
        persistence.set('last_sync_at', 12345);
        persistence.set('last_sync_stamp', 'stamp-old');
        persistence.set('last_sync_event_at', 1);
        stub(modal, 'error', function() { });
        stubOnPersistence('find_changed', function() { return RSVP.resolve([]); });
        stubOnPersistence('sync_user', function() { return RSVP.resolve(); });
        stubOnPersistence('sync_boards', function() {
          persistence.set('sync_progress.last_sync_stamp', 'stamp-new');
          event_at_start = persistence.get('last_sync_event_at');
          persistence.cancel_sync();
          return RSVP.resolve({});
        });
        queryLog.defineFixture({ method: 'GET', type: 'user', response: RSVP.resolve({user: {id: '1370', user_name: 'fred'}}), id: '1370' });
        var done = null;
        persistence.sync('1370').then(function() { done = 'resolved'; }, function() { done = 'rejected'; });
        waitsFor(function() { return done && syncSettled(); });
        runs(function() {
          var log = persistence.get('sync_log') || [];
          var last = log[log.length - 1] || {};
          expect(persistence.get('sync_status')).toEqual(null);
          expect(persistence.get('sync_progress')).toEqual(null);
          expect(stashes.get('last_sync_status')).toEqual('finished');
          expect(persistence.get('last_sync_at')).toEqual(12345);
          expect(persistence.get('last_sync_stamp')).toEqual('stamp-old');
          expect(persistence.get('last_sync_event_at') > event_at_start).toEqual(true);
          expect(last.canceled).toEqual(true);
          stashes.persist('last_sync_status', null);
          persistence.set('last_sync_at', saved.last_sync_at);
          persistence.set('last_sync_stamp', saved.last_sync_stamp); persistence.set('last_sync_event_at', saved.last_sync_event_at);
          cancelSyncTailWork();
          persistence.set('sync_progress', null);
        });
      });
    });

    // docs/task-management/2026-11-15_persist-sync-log.md: a sync cancelled at a point where its walk REJECTS (seen on
    // the iOS WebKit run, cancel 2.5 s in) ends through the failure branch. It is still a cancel: logged as canceled,
    // not errored, so Sync Details neither says "didn't finish" nor shows its partial rows as the result.
    it("logs a cancelled sync whose walk rejects as canceled, not errored", function() {
      db_wait(function() {
        cancelSyncTailWork();
        unloadSyncStoreRecords();
        persistence.set('sync_progress', null);
        persistence.set('sync_status', null);
        persistence.set('root_sync_canceled', false);
        persistence._canceled_sync_id = null;
        stub(modal, 'error', function() { });
        stubOnPersistence('find_changed', function() { return RSVP.resolve([]); });
        stubOnPersistence('sync_user', function() { return RSVP.resolve(); });
        stubOnPersistence('sync_boards', function() {
          persistence.cancel_sync();
          return RSVP.reject({error: 'canceled'});
        });
        queryLog.defineFixture({ method: 'GET', type: 'user', response: RSVP.resolve({user: {id: '1371', user_name: 'fred'}}), id: '1371' });
        var done = null;
        persistence.sync('1371').then(function() { done = 'resolved'; }, function() { done = 'rejected'; });
        waitsFor(function() { return done && syncSettled(); });
        runs(function() {
          var log = persistence.get('sync_log') || [];
          var last = log[log.length - 1] || {};
          expect(last.canceled).toEqual(true);
          expect(!!last.errored).toEqual(false);
          cancelSyncTailWork();
          persistence.set('sync_progress', null);
          persistence.set('sync_status', null);
        });
      });
    });

    // Cancel pauses AUTOMATIC syncing (Traci, 2026-11-12): without it the stamp check started the cancelled sync again
    // about 5 minutes later, every time. The existing back-off is reused (30 minutes, doubling to 6 hours, reset by a
    // finished sync); a sync the person asks for is not held back by it.
    it("pauses automatic sync after Cancel, longer each time, while a requested sync still runs", function() {
      db_wait(function() {
        cancelSyncTailWork();
        unloadSyncStoreRecords();
        persistence.set('sync_progress', null);
        persistence.set('sync_status', null);
        persistence._canceled_sync_id = null;
        persistence.set('auto_sync_backoff_until', null);
        persistence.set('auto_sync_failures', 0);
        stub(modal, 'error', function() { });
        stubOnPersistence('find_changed', function() { return RSVP.resolve([]); });
        stubOnPersistence('sync_user', function() { return RSVP.resolve(); });
        var walks = 0;
        stubOnPersistence('sync_boards', function() { walks++; persistence.cancel_sync(); return RSVP.resolve({}); });
        queryLog.defineFixture({ method: 'GET', type: 'user', response: RSVP.resolve({user: {id: '1372', user_name: 'fred'}}), id: '1372' });
        var first = false;
        persistence.sync('1372').then(function() { first = true; }, function() { first = true; });
        waitsFor(function() { return first && syncSettled(); });
        runs(function() {
          var now = (new Date()).getTime();
          var until = persistence.get('auto_sync_backoff_until') || 0;
          expect(until > now + 29 * 60 * 1000 && until < now + 31 * 60 * 1000).toEqual(true);
          var second = false;
          persistence.sync('1372').then(function() { second = true; }, function() { second = true; });
          waitsFor(function() { return second && syncSettled(); });
          runs(function() {
            var now2 = (new Date()).getTime();
            var until2 = persistence.get('auto_sync_backoff_until') || 0;
            expect(walks).toEqual(2);
            expect(until2 > now2 + 59 * 60 * 1000 && until2 < now2 + 61 * 60 * 1000).toEqual(true);
            persistence.set('auto_sync_backoff_until', null);
            persistence.set('auto_sync_failures', 0);
            stashes.persist('last_sync_status', null);
            cancelSyncTailWork();
            persistence.set('sync_progress', null);
          });
        });
      });
    });

    // The sync replaces sync_progress once it has the user (services/persistence.js, after "re-priming image cache"),
    // and dropped `canceled` there: a cancel pressed while caches were priming never reached the board walk, which
    // then saved every board while the sync was reported as cancelled.
    it("keeps a cancel pressed while caches prime, so the board walk sees it", function() {
      db_wait(function() {
        cancelSyncTailWork();
        unloadSyncStoreRecords();
        persistence.set('sync_progress', null);
        persistence.set('sync_status', null);
        persistence._canceled_sync_id = null;
        stub(modal, 'error', function() { });
        stubOnPersistence('prime_caches', function() { persistence.cancel_sync(); return RSVP.resolve(); });
        stubOnPersistence('find_changed', function() { return RSVP.resolve([]); });
        stubOnPersistence('sync_user', function() { return RSVP.resolve(); });
        var seen = null;
        stubOnPersistence('sync_boards', function() { seen = persistence.get('sync_progress.canceled'); return RSVP.resolve({}); });
        queryLog.defineFixture({ method: 'GET', type: 'user', response: RSVP.resolve({user: {id: '1371', user_name: 'fred'}}), id: '1371' });
        var done = false;
        persistence.sync('1371').then(function() { done = true; }, function() { done = true; });
        waitsFor(function() { return done && syncSettled(); });
        runs(function() {
          expect(seen).toEqual(true);
          stashes.persist('last_sync_status', null);
          cancelSyncTailWork();
          persistence.set('sync_progress', null);
        });
      });
    });
  });

  it("should keep only the newest 5 entries in the sync log (docs/task-management/2026-11-15_persist-sync-log.md)", function() {
    db_wait(function() {
      cancelSyncTailWork();
      unloadSyncStoreRecords();
      clearLocalSyncDb();
      resetSyncTestCaches();
      if (typeof app_state.set === 'function') {
        app_state.set('refresh_stamp', null);
        app_state.set('short_refresh_stamp', null);
        app_state.set('medium_refresh_stamp', null);
      }
      var tailDone = false;
      enableRealSyncBoards(stubOnPersistence, function() { tailDone = true; });
      persistence.set('sync_log', [{a: 1}, {a: 2}, {a: 3}, {a: 4}, {a: 5}]);
      persistence.set('sync_progress', null);
      persistence.set('sync_status', null);
      var stores = [];
      stubStoreUrl( function(url, type) {
        stores.push(url);
        console.log(url);
        return RSVP.resolve({url: url});
      });
      stubOnPersistence( 'find_changed', function() { return RSVP.resolve([]); });
      queryLog.defineFixture({
        method: 'GET',
        type: 'user',
        response: RSVP.resolve({user: {
          id: '1340',
          user_name: 'fred',
          avatar_url: 'http://example.com/pic.png',
          preferences: {home_board: {id: '145'}}
        }}),
        id: "1340"
      });
      queryLog.defineFixture({
        method: 'GET',
        type: 'board',
        response: RSVP.resolve({board: {
          id: '145',
          image_url: 'http://example.com/board.png',
          buttons: [
            {id: '1', image_id: '2', sound_id: '3', load_board: {id: '167'}}
          ],
          grid: {
            rows: 1,
            columns: 1,
            order: [['1']]
          }
        },
          image: [
            {id: '2', url: 'http://example.com/image.png'}
          ],
          sound: [
            {id: '3', url: 'http://example.com/sound.mp3'}
          ]
        }),
        id: '145'
      });
      queryLog.defineFixture({
        method: 'GET',
        type: 'board',
        response: RSVP.resolve({board: {
          id: '167',
          image_url: 'http://example.com/board.png',
          buttons: [
            {id: '1', image_id: '2', load_board: {id: '145'}},
            {id: '2', image_id: '2', load_board: {id: '178'}}
          ],
          grid: {
            rows: 1,
            columns: 1,
            order: [['1']]
          }
        },
          image: [
            {id: '2', url: 'http://example.com/image2.png'}
          ]
        }),
        id: '167'
      });
      queryLog.defineFixture({
        method: 'GET',
        type: 'board',
        response: RSVP.resolve({board: {
          id: '178',
          image_url: 'http://example.com/board.png',
          buttons: [
            {id: '1', image_id: '2', load_board: {id: '145'}},
            {id: '2', image_id: '2', load_board: {id: '167'}},
            {id: '3', image_id: '2', load_board: {id: '178'}}
          ],
          grid: {
            rows: 1,
            columns: 1,
            order: [['1']]
          }
        },
          image: [
            {id: '2', url: 'http://example.com/image2.png'}
          ]
        }),
        id: '178'
      });
      var done = false;
      setTimeout(function() { // not the runloop's later (ember/no-runloop): a plain delay before the sync starts
        cancelSyncTailWork();
        persistence.set('sync_status', null);
        persistence.set('sync_progress', null);
        persistence.sync(1340).then(function() {
          done = true;
        }, function() { done = true; });
      }, 50);
      waitsFor(function() { return waitForSyncDoneAndSettled(done) && tailDone; });
      runs(function() {
        var logs = queryLog;
        expect(logById(logs, '1340')).toNotEqual(undefined);
        expect(logById(logs, '145')).toNotEqual(undefined);
        expect(logById(logs, '167')).toNotEqual(undefined);
        expect(logById(logs, '178')).toNotEqual(undefined);
        var log = persistence.get('sync_log');
        expect(log.length).toEqual(5);
        expect(log[0].a).toEqual(2);
        expect(log[4].user_id).toEqual('fred');
        cancelSyncTailWork();
        persistence.set('sync_progress', null);
        persistence.set('sync_status', null);
        LingoLinq.sync_testing_real_boards = false;
      });
    });
  });
  // A picture cut off by a dropped link (docs/task-management/2026-11-17_sync-picture-after-link-drop.md): the board was
  // saved, one of its button pictures was still downloading when the link went, and the board was reported failed and
  // never tried again, though the link came back. A passing failure (utils/sync_board_fallback.js passing_failure) is
  // now tried again later in the same sync; a picture that does not exist is still reported.
  describe("a picture cut off by a dropped link", function() {
    var BUTTON = 'http://example.com/button.png';
    var SOUND = 'http://example.com/sound.mp3';
    var SIDEBAR = 'http://example.com/sidebar.png';
    // How often this harness asks for the board in a sync with no retry: 3, measured with a picture that is not retried
    // (the 400 case below). A retry that walked the board again would ask more.
    var BOARD_145_REQUESTS = 3;
    // `failing`: the URL whose save `answer(n)` answers (the n-th try); every other save succeeds. `opts.answers`: more
    // URLs answered the same way, each counted in state.calls_for[url]; `opts.side`: more of fred/side's board record.
    function syncWith(failing, answer, opts) {
      opts = opts || {};
      cancelSyncTailWork();
      unloadSyncStoreRecords();
      resetSyncTestCaches();
      var state = { tailDone: false, result: null, calls: 0, types: [], sync_ids: [], calls_for: {} };
      enableRealSyncBoards(stubOnPersistence, function() { state.tailDone = true; });
      persistence.set('sync_log', null);
      persistence.set('sync_progress', null);
      persistence.set('sync_status', null);
      stubStoreUrl(function(url, type, keep_big, force, sync_id) {
        if(opts.answers && opts.answers[url]) { state.calls_for[url] = (state.calls_for[url] || 0) + 1; return opts.answers[url](state.calls_for[url]); }
        if(url !== failing) { return RSVP.resolve({url: url}); }
        state.calls++; state.types.push(type); state.sync_ids.push(sync_id); // a retry saves as the first try did (Cancel drops a queued save by its sync_id)
        return answer(state.calls);
      });
      stub(modal, 'error', function() { });
      stubOnPersistence('find_changed', function() { return RSVP.resolve([]); });
      queryLog.defineFixture({ method: 'GET', type: 'user', id: '1340', response: RSVP.resolve({user: {
        id: '1340', user_name: 'fred', avatar_url: 'http://example.com/pic.png',
        preferences: {home_board: {id: '145'}, sidebar_boards: [{key: 'fred/side', image: SIDEBAR}]}
      }})});
      queryLog.defineFixture({ method: 'GET', type: 'board', id: '145', response: RSVP.resolve({board: {
        id: '145', image_url: 'http://example.com/board.png', image_urls: {'2': BUTTON}, sound_urls: {'3': SOUND},
        buttons: [{id: '1', label: 'hi', image_id: '2', sound_id: '3'}], grid: {rows: 1, columns: 1, order: [['1']]}
      }})});
      queryLog.defineFixture({ method: 'GET', type: 'board', id: 'fred/side', response: RSVP.resolve({board: Object.assign({
        id: '1_146', key: 'fred/side', image_url: 'http://example.com/board.png', buttons: [], grid: {rows: 1, columns: 1, order: [[null]]}
      }, opts.side || {})})});
      cacheStoredUrl('http://example.com/pic.png');
      cacheStoredUrl('http://example.com/board.png'); defineCrisisVocabularyFixture();
      persistence.sync(1340).then(function(res) { state.result = res; });
      return state;
    }
    function dropped() { return RSVP.reject({error: 'URL lookup failed during proxy', fakeXHR: {status: 0}}); }
    function offline() { return RSVP.reject({error: 'URL lookup failed during proxy', offline: true}); }
    function saved(n) { return RSVP.resolve({url: 'saved-' + n}); }
    // A board whose content failed has two rows: its download, and the error (services/persistence.js board_errors).
    function errorFor(id) {
      var log = persistence.get('sync_log') || [];
      var rows = ((log[0] && log[0].statuses) || []).filter(function(s) { return (s.id == id || s.key == id) && s.error; });
      return rows.length ? rows.map(function(s) { return s.error; }).join(' | ') : undefined;
    }
    function requestsFor(id) { return queryLog.filter(function(l) { return l.id === id; }).length; }
    function finished(state) { return waitForSyncDoneAndSettled(state.result) && state.tailDone; }
    function done() {
      cancelSyncTailWork();
      persistence.set('sync_progress', null);
      LingoLinq.sync_testing_real_boards = false;
    }

    it("tries a button picture again when the link dropped while it downloaded, and does not report the board", function() {
      db_wait(function() {
        var state = syncWith(BUTTON, function(n) { return n === 1 ? dropped() : saved(n); });
        waitsFor(function() { return finished(state); });
        runs(function() {
          expect(state.calls).toEqual(2);
          expect(errorFor('145')).toEqual(undefined);
          expect((persistence.get('sync_log') || [])[0].issues).toNotEqual(true);
          expect(requestsFor('145')).toEqual(BOARD_145_REQUESTS); // the board is not asked for again; only the picture
          expect(state.types).toEqual(['image', 'image']);
          expect(state.sync_ids[0]).toNotEqual(undefined);
          expect(state.sync_ids[1]).toEqual(state.sync_ids[0]);
          done();
        });
      });
    });

    it("counts the waiting picture's board as saved content, not a board still to get, for the drawer", function() {
      db_wait(function() {
        var seen = [];
        var real = persistence.update_sync_progress;
        stubOnPersistence('update_sync_progress', function() {
          var res = real.apply(this, arguments);
          var p = this.get('sync_progress');
          if(p && p.parked) { seen.push([p.parked, p.parked_content]); }
          return res;
        });
        var state = syncWith(BUTTON, function(n) { return n === 1 ? dropped() : saved(n); });
        waitsFor(function() { return finished(state); });
        runs(function() {
          expect(state.calls).toEqual(2);
          expect(seen.length > 0).toEqual(true); // the walk reported the parked picture while it waited
          expect(seen.every(function(s) { return s[0] === 1 && s[1] === 1; })).toEqual(true);
          done();
        });
      });
    });

    it("tries a button picture again when the app counted itself offline", function() {
      db_wait(function() {
        var state = syncWith(BUTTON, function(n) { return n === 1 ? offline() : saved(n); });
        waitsFor(function() { return finished(state); });
        runs(function() {
          expect(state.calls).toEqual(2);
          expect(errorFor('145')).toEqual(undefined);
          done();
        });
      });
    });

    it("tries a button sound again", function() {
      db_wait(function() {
        var state = syncWith(SOUND, function(n) { return n === 1 ? dropped() : saved(n); });
        waitsFor(function() { return finished(state); });
        runs(function() {
          expect(state.calls).toEqual(2);
          expect(state.types).toEqual(['sound', 'sound']);
          expect(errorFor('145')).toEqual(undefined);
          done();
        });
      });
    });

    it("tries a sidebar board's icon again", function() {
      db_wait(function() {
        var state = syncWith(SIDEBAR, function(n) { return n === 1 ? dropped() : saved(n); });
        waitsFor(function() { return finished(state); });
        runs(function() {
          expect(state.calls).toEqual(2);
          expect(errorFor('fred/side')).toEqual(undefined);
          done();
        });
      });
    });

    it("reports the board when the picture still fails after the retries", function() {
      db_wait(function() {
        var state = syncWith(BUTTON, function() { return dropped(); });
        waitsFor(function() { return finished(state); });
        runs(function() {
          expect(state.calls).toEqual(4); // the first try, then three more (utils/board_retry.js), as for a board
          expect(errorFor('145')).toEqual('board 145 failed to sync completely: button image failed to sync, ' + BUTTON + ', linked from home board');
          done();
        });
      });
    });

    it("reports a picture that does not exist at once, without trying it again", function() {
      db_wait(function() {
        // the proxy answers 400 for any picture it could not get (search_controller.rb)
        var state = syncWith(BUTTON, function() { return RSVP.reject({error: 'URL lookup failed during proxy', fakeXHR: {status: 400}}); });
        waitsFor(function() { return finished(state); });
        runs(function() {
          expect(state.calls).toEqual(1);
          expect(errorFor('145')).toEqual('board 145 failed to sync completely: button image failed to sync, ' + BUTTON + ', linked from home board');
          expect(requestsFor('145')).toEqual(BOARD_145_REQUESTS);
          done();
        });
      });
    });

    // A liked or sidebar folder's icon is not the folder (Traci, 2026-11-18): when it cannot be saved, the folder is
    // saved, the sync succeeds, and the finished sync carries a warning naming it (the icon shows the placeholder).
    function warningFor(id) {
      var log = persistence.get('sync_log') || [];
      var rows = ((log[0] && log[0].statuses) || []).filter(function(s) { return (s.id == id || s.key == id) && s.warning; });
      return rows.length ? rows.map(function(s) { return s.warning; }).join(' | ') : undefined;
    }
    var SIDEBAR_WARNING = 'board fred/side saved without its picture: sidebar icon url failed to sync, ' + SIDEBAR + ', linked from sidebar board';

    it("warns, and does not fail the folder, when a sidebar icon still fails after the retries", function() {
      db_wait(function() {
        var state = syncWith(SIDEBAR, function() { return dropped(); });
        waitsFor(function() { return finished(state); });
        runs(function() {
          expect(state.calls).toEqual(4); // still tried again on a dropped link, as any picture
          expect(errorFor('fred/side')).toEqual(undefined);
          expect(warningFor('fred/side')).toEqual(SIDEBAR_WARNING);
          expect((persistence.get('sync_log') || [])[0].issues).toNotEqual(true);
          expect(persistence.get('sync_status')).toEqual('succeeded'); // no board error: board_revocation finish_sync gets none for an icon (it used to block its marks)
          done();
        });
      });
    });

    it("warns at once for a sidebar icon the server cannot get", function() {
      db_wait(function() {
        var state = syncWith(SIDEBAR, function() { return RSVP.reject({error: 'URL lookup failed during proxy', fakeXHR: {status: 400}}); });
        waitsFor(function() { return finished(state); });
        runs(function() {
          expect(state.calls).toEqual(1);
          expect(errorFor('fred/side')).toEqual(undefined);
          expect(warningFor('fred/side')).toEqual(SIDEBAR_WARNING);
          expect(persistence.get('sync_status')).toEqual('succeeded');
          done();
        });
      });
    });

    it("gives no warning when nothing failed", function() {
      db_wait(function() {
        var state = syncWith(SIDEBAR, function(n) { return saved(n); });
        waitsFor(function() { return finished(state); });
        runs(function() {
          expect(warningFor('fred/side')).toEqual(undefined);
          done();
        });
      });
    });

    // One board with both: its icon and a button picture (Traci, 2026-11-18; final review F2).
    var SIDE_BUTTON = 'http://example.com/side-button.png';
    var SIDE_WITH_BUTTON = {image_urls: {'5': SIDE_BUTTON}, buttons: [{id: '1', label: 'hey', image_id: '5'}], grid: {rows: 1, columns: 1, order: [['1']]}};
    function dead() { return RSVP.reject({error: 'URL lookup failed during proxy', fakeXHR: {status: 400}}); }

    it("still tries a folder's button picture again when its icon cannot be saved", function() {
      db_wait(function() {
        var answers = {}; answers[SIDE_BUTTON] = function(n) { return n === 1 ? dropped() : saved(n); };
        var state = syncWith(SIDEBAR, function() { return dead(); }, {side: SIDE_WITH_BUTTON, answers: answers});
        waitsFor(function() { return finished(state); });
        runs(function() {
          expect(state.calls_for[SIDE_BUTTON]).toEqual(2); // the dead icon did not hold back the button picture's retry
          expect(errorFor('fred/side')).toEqual(undefined);
          expect(warningFor('fred/side')).toEqual(SIDEBAR_WARNING);
          done();
        });
      });
    });

    it("words a folder's error by its button picture, not its icon", function() {
      db_wait(function() {
        var answers = {}; answers[SIDE_BUTTON] = function() { return dead(); };
        var state = syncWith(SIDEBAR, function() { return dropped(); }, {side: SIDE_WITH_BUTTON, answers: answers});
        waitsFor(function() { return finished(state); });
        runs(function() {
          expect(state.calls_for[SIDE_BUTTON]).toEqual(1);
          expect(errorFor('fred/side')).toEqual('board fred/side failed to sync completely: button image failed to sync, ' + SIDE_BUTTON + ', linked from sidebar board');
          done();
        });
      });
    });

    it("tries the icon again on the next sync after a warning", function() {
      db_wait(function() {
        var state = syncWith(SIDEBAR, function(n) { return n === 1 ? RSVP.reject({error: 'URL lookup failed during proxy', fakeXHR: {status: 400}}) : saved(n); }, {side: {full_set_revision: 'side-rev-1'}});
        var second = {result: null};
        var revisions = null;
        waitsFor(function() { return finished(state); });
        runs(function() {
          expect(warningFor('fred/side')).toEqual(SIDEBAR_WARNING);
          persistence.find('settings', 'synced_full_set_revisions').then(function(r) { revisions = r; }, function() { revisions = {}; });
        });
        waitsFor(function() { return revisions; });
        runs(function() {
          expect(revisions['fred/side']).toEqual('side-rev-1'); // the warned board is recorded as complete (this harness keys the record by its key), so the next sync finds it cached
          persistence.sync(1340).then(function(res) { second.result = res; }); // its icon is not on the device, so it is tried again
        });
        waitsFor(function() { return waitForSyncDoneAndSettled(second.result); });
        runs(function() {
          expect(state.calls).toEqual(2);
          var log = persistence.get('sync_log') || [];
          expect(log.length).toEqual(2);
          expect(log[1].statuses.filter(function(st) { return st.key === 'fred/side' && st.warning; }).length).toEqual(0); // the newest sync: saved, no warning
          done();
        });
      });
    });
  });
  // #1606 (docs/task-management/2026-12-19_supervisor-sync-all-supervisees.md): the user JSON carries at most 10
  // supervisees. The root sync reads the whole caseload once (utils/supervisee_snapshot.js) and step 4 walks it,
  // with at most 10 children syncing at once, each started only while the sync that asked for it still runs.
  describe("a supervisor's sync walks the whole caseload", function() {
    function caseload(n) {
      var res = [];
      for(var idx = 1; idx <= n; idx++) { res.push({id: String(2000 + idx), user_name: 'case' + String(idx).padStart(2, '0')}); }
      return res;
    }
    function defineSupervisees(list, opts) {
      list.forEach(function(s) {
        queryLog.defineFixture({method: 'GET', type: 'user', id: s.id, response: RSVP.resolve({user: {
          id: s.id, user_name: s.user_name, avatar_url: 'http://example.com/pic' + s.id + '.png',
          permissions: {supervise: !(opts && opts.no_supervise === s.id)}, preferences: {home_board: {id: '179'}}
        }})});
      });
    }
    // Child syncs are recorded and held (or answered at once); the root sync is not stubbed.
    function holdChildSyncs(state, hold) {
      var target = persistenceTarget() || persistence;
      var real = target.sync;
      var fake = function(id, force, ignore_supervisees, reason) {
        if(reason && String(reason).match(/supervisee/)) {
          state.started.push(id);
          state.in_flight++;
          state.max_in_flight = Math.max(state.max_in_flight, state.in_flight);
          var defer = RSVP.defer();
          state.held.push(function() { state.in_flight--; defer.resolve({}); });
          if(!hold) { state.held.pop()(); }
          return defer.promise;
        }
        return real.apply(this, arguments);
      };
      stub(target, 'sync', fake);
      if(target !== persistence) { stub(persistence, 'sync', fake); }
    }
    function supervisorRecord(list) {
      return EmberObject.create({id: '1340', user_name: 'fred', supervisees: list});
    }
    function startProgress(sync_id) {
      var target = persistenceTarget() || persistence;
      target.set('sync_progress', {root_user: '1340', sync_id: sync_id});
      return target;
    }

    it("syncs every supervisee in the list it is given, not the record's first 10", function() {
      db_wait(function() {
        primeSuperviseeSyncHarness();
        var warnings = [];
        stubSuperviseeWarnings(warnings);
        var full = caseload(12);
        defineSupervisees(full);
        var state = {started: [], held: [], in_flight: 0, max_in_flight: 0};
        holdChildSyncs(state, false);
        var target = startProgress('s1606a');
        var done = false;
        target.sync_supervisees(supervisorRecord(full.slice(0, 10)), false, full, 's1606a').then(function() { done = true; }, function() { done = true; });
        waitsFor(function() { return done; });
        runs(function() {
          expect(state.started.slice().sort()).toEqual(full.map(function(s) { return s.id; }).sort());
          expect(warnings).toEqual([]);
          target.set('sync_progress', null);
        });
      });
    });

    it("runs at most 10 supervisee syncs at once, and starts all of them", function() {
      db_wait(function() {
        primeSuperviseeSyncHarness();
        stubSuperviseeWarnings([]);
        var full = caseload(12);
        defineSupervisees(full);
        var state = {started: [], held: [], in_flight: 0, max_in_flight: 0};
        holdChildSyncs(state, true);
        var target = startProgress('s1606b');
        var done = false;
        target.sync_supervisees(supervisorRecord(full.slice(0, 10)), false, full, 's1606b').then(function() { done = true; }, function() { done = true; });
        // Nested: a runs() polls from the moment it is declared, and a second waitsFor before it replaces the first
        // (tests/helpers/jasmine.js), so the release step starts only after ten children have started.
        waitsFor(function() { return state.started.length >= 10; });
        runs(function() {
          // Release the held children one at a time, once per poll, until step 4 settles.
          waitsFor(function() { if(state.held.length) { state.held.shift()(); } return done; });
          runs(function() {
            expect(state.max_in_flight).toEqual(10);
            expect(state.started.length).toEqual(12);
            target.set('sync_progress', null);
          });
        });
      });
    });

    it("starts no supervisee sync once the sync that asked for them has ended, and warns about none", function() {
      db_wait(function() {
        primeSuperviseeSyncHarness();
        var warnings = [];
        stubSuperviseeWarnings(warnings);
        var full = caseload(3);
        defineSupervisees(full);
        var state = {started: [], held: [], in_flight: 0, max_in_flight: 0};
        holdChildSyncs(state, false);
        var target = startProgress('s1606c');
        target.set('sync_progress', null); // the sync ended (or was replaced) before step 4 ran
        var done = false;
        target.sync_supervisees(supervisorRecord(full), false, full, 's1606c').then(function() { done = true; }, function() { done = true; });
        waitsFor(function() { return done; });
        runs(function() {
          expect(state.started).toEqual([]);
          expect(warnings).toEqual([]);
        });
      });
    });

    it("does not sync a supervisee whose record lacks the supervise permission", function() {
      db_wait(function() {
        primeSuperviseeSyncHarness();
        var warnings = [];
        stubSuperviseeWarnings(warnings);
        var full = caseload(12);
        defineSupervisees(full, {no_supervise: '2011'});
        var state = {started: [], held: [], in_flight: 0, max_in_flight: 0};
        holdChildSyncs(state, false);
        var target = startProgress('s1606d');
        var done = false;
        target.sync_supervisees(supervisorRecord(full.slice(0, 10)), false, full, 's1606d').then(function() { done = true; }, function() { done = true; });
        waitsFor(function() { return done; });
        runs(function() {
          expect(state.started.indexOf('2011')).toEqual(-1);
          expect(state.started.length).toEqual(11);
          expect(warnings.some(function(w) { return w.indexOf('case11') >= 0; })).toEqual(true);
          target.set('sync_progress', null);
        });
      });
    });

    // A child's lookup can run after the sync ended or was canceled (queue_sync_action checks only when it queues). A
    // child sync() started then never settles (check_first turns every step into a no-op), and step 4 would wait on
    // it for good, so the check runs again just before sync().
    function endAfterLookup(target, how) {
      var real = target.queue_sync_action;
      stub(target, 'queue_sync_action', function(action, sync_id, method) {
        return real.apply(this, arguments).then(function(rec) {
          if(how === 'cancel') { target.set('sync_progress.canceled', true); } else { target.set('sync_progress', null); }
          return rec;
        });
      });
    }
    ['cancel', 'clear'].forEach(function(how) {
      it("calls no child sync() when the sync is " + (how === 'cancel' ? "canceled" : "ended") + " while a child's lookup is queued, and step 4 settles", function() {
        db_wait(function() {
          primeSuperviseeSyncHarness();
          var warnings = [];
          stubSuperviseeWarnings(warnings);
          var full = caseload(3);
          defineSupervisees(full);
          var state = {started: [], held: [], in_flight: 0, max_in_flight: 0};
          holdChildSyncs(state, false);
          var target = startProgress('s1606e' + how);
          var progress = target.get('sync_progress');
          endAfterLookup(target, how);
          var done = false;
          target.sync_supervisees(supervisorRecord(full), false, full, 's1606e' + how).then(function() { done = true; }, function() { done = true; });
          waitsFor(function() { return done; });
          runs(function() {
            expect(state.started).toEqual([]);
            expect(warnings).toEqual([]);
            if(how === 'cancel') { expect(!!(progress.revocation && progress.revocation.failed)).toEqual(true); } // a canceled sync settles nothing
            target.set('sync_progress', null);
          });
        });
      });
    });

    // The root sync reads the full list and hands it to step 4; when it cannot be read, step 4 gets the record's
    // list and the sync counts a supervisee failure, so Sync Details does not say "without errors".
    function rootSyncWithCaseload(answerList) {
      var state = {done: false, lists: []};
      primeSuperviseeSyncHarness();
      stubSuperviseeWarnings([]);
      stubStoreUrl(function(url) { return RSVP.resolve({url: url}); });
      var full = caseload(12);
      stubOnPersistence('sync_supervisees', function(user, force, list) {
        state.lists.push((list || user.get('supervisees') || []).map(function(s) { return s.id; }));
        return RSVP.resolve([]);
      });
      var finish = boardRevocation.finish_sync;
      stub(boardRevocation, 'finish_sync', function(persist) {
        var snap = (persist.get('sync_progress') || {}).supervisee_snapshot;
        state.decided_with = snap ? {complete: snap.complete, ids: snap.list.map(function(s) { return s.id; })} : null;
        return finish.apply(this, arguments);
      });
      chainPersistenceAjax(function(url) {
        if(url.match(/^\/api\/v1\/users\/1340\/supervisees/)) {
          return answerList ? RSVP.resolve({user: full, meta: {}}) : RSVP.reject({error: 'offline'});
        }
      });
      queryLog.defineFixture({method: 'GET', type: 'user', id: '1340', response: RSVP.resolve({user: {
        id: '1340', user_name: 'fred', avatar_url: 'http://example.com/pic.png', preferences: {home_board: {id: '145'}},
        supervisees: full.slice(0, 10)
      }})});
      queryLog.defineFixture({method: 'GET', type: 'board', id: '145', response: RSVP.resolve({board: {
        id: '145', image_url: 'http://example.com/board.png', permissions: {}, buttons: [], grid: {rows: 1, columns: 1, order: [[null]]}
      }})});
      persistence.sync(1340).then(function() { state.done = true; }, function() { state.done = true; });
      state.full = full;
      return state;
    }
    function fredCounters() {
      var log = ((persistenceTarget() || persistence).get('sync_log') || []).filter(function(e) { return e.user_id === 'fred'; }).pop() || {};
      return log.counters || {};
    }

    it("hands step 4 the full caseload read from the server", function() {
      db_wait(function() {
        var state = rootSyncWithCaseload(true);
        waitsFor(function() { return state.done; });
        runs(function() {
          expect(state.lists).toEqual([state.full.map(function(s) { return s.id; })]);
          expect(state.decided_with).toEqual({complete: true, ids: state.full.map(function(s) { return s.id; })}); // the revocation decision's list
          expect(((fredCounters().failures || {}).supervisee) || 0).toEqual(0);
          cancelSyncTailWork();
          persistence.set('sync_progress', null);
        });
      });
    });

    it("falls back to the record's list and counts a supervisee failure when the caseload cannot be read", function() {
      db_wait(function() {
        var state = rootSyncWithCaseload(false);
        waitsFor(function() { return state.done; });
        runs(function() {
          expect(state.lists).toEqual([state.full.slice(0, 10).map(function(s) { return s.id; })]);
          expect((fredCounters().failures || {}).supervisee).toEqual(1);
          cancelSyncTailWork();
          persistence.set('sync_progress', null);
        });
      });
    });
  });
  // test_wrap hands this spec's retry loop its name and the LIVE result buffer (tests/helpers/jasmine.js
  // runWithRetries). A wrong `results` there (one that always returns [], say) would hide a hung attempt's discarded
  // global failure from scripts/ci-retry-gate.sh. This runs on the real retry path, inside this pool module.
  describe("retry wiring", function() {
    it("hands runWithRetries this spec's name, three attempts and its live result buffer", function() {
      var opts = retryLoopTesting.last() || {};
      expect(opts.name).toEqual("persistence-sync retry wiring - hands runWithRetries this spec's name, three attempts and its live result buffer");
      expect(opts.maxAttempts).toEqual(3);
      var before = opts.results ? opts.results().length : -1;
      expect(before > 0).toEqual(true); // the expects above are in it
      expect(opts.results().length).toEqual(before + 1); // the expect just above was added to the same buffer
    });
  });
});
// Every sync also starts from Crisis Vocabulary (#1221, utils/offline_sync_seeds.js), so the tests that run a
// real sync answer it. Placed last so the ESLint baseline rows above do not move; function declarations are hoisted.
function crisisVocabularyBoard() {
  return {id: '1_900', key: 'lingolinq/crisis-vocabulary', full_set_revision: 'current', permissions: {}, current_revision: 'current',
    image_urls: {}, image_url: 'http://example.com/board.png', buttons: [], grid: {rows: 1, columns: 1, order: [[null]]}};
}
function isCrisisVocabularyRequest(url) {
  return !!url && /\/api\/v1\/boards\/(lingolinq\/crisis-vocabulary|1_900)(\?|$)/.test(url);
}
// Hides the service's sync() so persistence.sync runs the utils/persistence.js copy (state stays on the service).
function utilsSyncWindow(service) {
  utilsSyncWindowService = service; // restoreSyncTestGlobals puts it back even when the sync never settles
  return new Proxy(service, {
    has: function(target, prop) { return prop === 'sync' ? false : (prop in target); },
    get: function(target, prop) {
      if(prop === 'sync') { return undefined; }
      var val = target[prop];
      return typeof val === 'function' ? val.bind(target) : val;
    }
  });
}
function defineCrisisVocabularyFixture() {
  queryLog.defineFixture({ method: 'GET', type: 'board', response: RSVP.resolve({board: crisisVocabularyBoard()}), id: 'lingolinq/crisis-vocabulary' });
}
// Placed last so the import does not shift the ESLint baseline rows above. Imports are hoisted.
import boardRevocation from '../../utils/board_revocation';
import * as emberDebug from '@ember/debug';
import { BOARD_RELOAD_MS } from '../../utils/sync_board_fallback';
import offlineSyncSeeds from '../../utils/offline_sync_seeds';
import { confirmed_statuses } from '../../utils/sync_rollup';
import { partial_result } from '../../utils/sync_log_store';

// Run first in the top-level afterEach. Puts back what a test may leave when its own clean-up does not run (a sync that
// never settles): window.persistence while a utils-copy case ran (utilsSyncWindow), which a retry of the test would
// otherwise run against; the URL caches some tests write on the running service directly; and the force_reload marker
// that a record reload sets on this utils object (models/base.js) and a later board fetch reads.
var utilsSyncWindowService = null;
function restoreSyncTestGlobals() {
  if(utilsSyncWindowService) { window.persistence = utilsSyncWindowService; utilsSyncWindowService = null; }
  var target = persistenceTarget();
  if(target) { target.url_cache = {}; target.url_uncache = {}; }
  persistence.force_reload = null;
}
import { begin as begin_counters, finish as counters_finish } from '../../utils/sync_counters'; // item 0.1
import { wake_parked } from '../../utils/board_retry'; // what the drawer's Try now calls (P18 batch download test)
