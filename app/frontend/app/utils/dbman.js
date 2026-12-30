/**
Copyright 2021, OpenAAC
Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:
The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.
THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
**/

import capabilities from './capabilities';
import { one_at_a_time } from './sqlite_row_queue';

var stores = {
  board: {key: 'board', key_path: 'id', indexes: ['key', 'tmp_key', 'changed']},
  image: {key: 'image', key_path: 'id', indexes: ['changed']},
  video: {key: 'video', key_path: 'id'},
  buttonset: {key: 'buttonset', key_path: 'id', indexes: []},
  tag: {key: 'tag', key_path: 'id', indexes: ['tag_id']},
  sound: {key: 'sound', key_path: 'id', indexes: ['changed']},
  user: {key: 'user', key_path: 'id', indexes: ['key', 'changed']},
  settings: {key: 'settings', key_path: 'storageId', indexes: ['changed']},
  dataCache: {key: 'dataCache', key_path: 'id', indexes: []},
  deletion: {key: 'deletion', key_path: 'storageId', indexes: []},
};

var console_debug = function(str) {
  if(console.debug) {
    console.debug(str);
  } else {
    console.log(str);
  }
};
var log_timing = function() {
  var start = (new Date()).getTime();
  var args = [];
  for(var idx = 0; idx < arguments.length; idx++) { args.push(arguments[idx]); }
  if(capabilities.log_events) {
    console.log.apply(null, args);
  }
  var done = function() {
    var end = (new Date()).getTime();
    args.unshift(end - start);
    if(capabilities.log_events) {
      console.debug.apply(null, args);
    }
  };
  return done;
};

var dbman = {
  dbversion: 4,
  not_ready: function(method, options, promise) {
    if(capabilities.db === undefined) {
      capabilities.queued_db_actions.push([method, options, promise]);
      return true;
    } else if(capabilities.db === false) {
      promise.reject({error: "db not initialized"});
      return true;
    }
    return false;
  },
  success: function(record) {
//    console.log(record);
  },
  error: function(err) {
    console.error(err);
  },
  find: function(store, key, success, error) {
    success = success || capabilities.dbman.success;
    error = error || capabilities.dbman.error;

    var other_index = null;
    // A button set is stored under its board's id and asked for by board key when the board was loaded by key
    // (a sidebar board, #1641)
    if((store == 'board' || store == 'buttonset') && key && key.match(/\//)) {
      other_index = key.match(/^tmp_/) ? 'tmp_key' : 'key';
    } else if(store == 'user' && key && !key.match(/^\d+_\d+$/)) {
      other_index = 'key';
    } else if(store == 'tag' && key && !key.match(/^\d+_\d+_/)) {
      other_index = 'tag_id';
    }
    if(other_index) {
      return capabilities.dbman.find_all(store, other_index, key, function(list) {
        var oldest = null;
        list.forEach(function(item) {
          if(item.data && (!oldest || oldest.persisted < item.data.persisted)) {
            oldest = item.data;
          }
        });
        if(oldest) {
          success(oldest);
        } else {
          error({error: "no record found for " + store + ":" + key});
        }
      }, error);
    }

    return capabilities.dbman.find_one(store, key, success, error);
  },
  uniqify_key: function(key, store, index) {
    var keys = [key];
    if(key && key.forEach) { keys = key; }
    var res = [];
    keys.forEach(function(k) {
      if(index == 'id' || index == 'storageId') {
        k = store + "::" + k;
      }
      res.push(k);
    });
    if(key && key.forEach) {
      return res;
    } else {
      return res[0];
    }
  },
  normalize_record: function(record, store) {
    if(record.raw) {
      record.raw = record.raw && capabilities.decrypt(record.raw);
    }
    if(record.id) {
      record.id = record.id.replace(new RegExp("^" + store + "::"), '');
    }
    if(record.storageId) {
      record.storageId = record.storageId.replace(new RegExp("^" + store + "::"), '');
    }
    return record;
  },
  find_one: function(store, key, success, error) {
    key = capabilities.dbman.uniqify_key(key, store, 'id');
    var normalize = capabilities.dbman.normalize_record;
    capabilities.dbman.find_one_internal(store, key, function(record) {
      success(normalize(record, store));
    }, error);
  },
  store: function(store, record, success, error) {
    success = success || capabilities.dbman.success;
    error = error || capabilities.dbman.error;
    if (!record) {
      if (error) {
        error({error: 'no record'});
      }
      return;
    }
    if (record.isDestroyed) {
      if (success) {
        success(record);
      }
      return;
    }
    if(record.id) {
      record.id = capabilities.dbman.uniqify_key(record.id, store, 'id');
    }
    if(record.storageId) {
      record.storageId = capabilities.dbman.uniqify_key(record.storageId, store, 'id');
    }
    if (typeof record.set === 'function') {
      if (!record.isDestroyed) {
        record.set('persisted', record.get('persisted') || (new Date()).getTime());
      }
    } else {
      record.persisted = record.persisted || (new Date()).getTime();
    }
    record.raw = capabilities.encrypt(record.raw);
    record.changed = record.changed || false;

    var normalize = capabilities.dbman.normalize_record;
    capabilities.dbman.store_internal(store, record, function(new_record) {
      success(normalize(record, store));
    }, error);
  },
  remove: function(store, key, success, error) {
    success = success || capabilities.dbman.success;
    error = error || capabilities.dbman.error;
    var remove_now = function(finished) {
      capabilities.dbman.find(store, key, function(res) {
        var id = capabilities.dbman.uniqify_key(res.id, store, 'id');
        capabilities.dbman.remove_internal(store, id, function() {
          success({id: key});
          finished();
        }, function(err) {
          error(err);
          finished();
        });
      }, function() {
        success({id: key});
        finished();
      });
    };
    if(dbman.db_type == 'sqlite_plugin') {
      // The lookup and the delete wait for any write of the same row (utils/sqlite_row_queue.js). Callers
      // remove by row id, which is the row a write uses; a removal by board key is not held.
      one_at_a_time(store + ' ' + capabilities.dbman.uniqify_key(key, store, 'id'), remove_now, dbman.row_write_watchdog_ms);
    } else {
      remove_now(function() { });
    }
  },
  clear: function(store, success, error) {
    success = success || capabilities.dbman.success;
    error = error || capabilities.dbman.error;

    capabilities.dbman.clear_internal(store, success, error);
  },
  find_all: function(store, index, key, success, error) {
    success = success || capabilities.dbman.success;
    error = error || capabilities.dbman.error;
    key = capabilities.dbman.uniqify_key(key, store, index);
    var normalize = capabilities.dbman.normalize_record;
    capabilities.dbman.find_all_internal(store, index, key, function(list) {
      var new_list = [];
      list.forEach(function(record) {
        var new_result = {
          store: record.store,
          data: normalize(record.data, store)
        };
        new_list.push(new_result);
      });
      success(new_list);
    }, error);
  },
  // Stuff under here exposes internals
  find_one_internal: function(store, key, success, error) {
    var done = log_timing('find_one', store, key);
    success = success || capabilities.dbman.success;
    error = error || capabilities.dbman.error;

    if(dbman.db_type == 'indexeddb') {
      // TODO: this is raising some kind of error mobile safari 8
      var transaction = null;
      try {
        transaction = capabilities.db.transaction([store], 'readonly');
      } catch(e) {
        capabilities.db_error = {
          message: e.message || e.getMessage(),
          store: store,
          key: key
        };
          error({error: "db transaction error for " + store + ", " + key + ": " + (e.message || e.getMessage())});
        return;
      }
      var getter = transaction.objectStore(store);
      var res = getter.get(key);
      res.onsuccess = function(event) {
        var record = event.target.result;
        if(record) {
          done();
          setTimeout(function() {
            success(record);
          }, 0);
        } else {
          done();
          error({error: "no record found for " + store + ":" + key});
        }
      };
      res.onerror = function() {
        done();
        error({error: "error retrieving record from db"});
      };
    } else if(dbman.db_type == 'sqlite_plugin') {
      var store_name = null;
      if(stores[store]) { store_name = store; }
      dbman.db.executeSql('SELECT * FROM ' + store + ' WHERE ref_id = ?', [key], function(result_set) {
        var row = null;
        if(result_set.rows && result_set.rows.length > 0) {
          row = result_set.rows.item(0);
        }
        var result = null;
        if(row && row.data) {
          try {
            result = JSON.parse(row.data);
          } catch(e) { }
        }
        if(result) {
          done();
          setTimeout(function() {
            success(result);
          }, 0);
        } else {
          done();
          error({error: "no record found for " + store + ":" + key});
        }
      }, function(err) {
        done();
        error({error: err.message});
      });
    } else {
      done();
      error({error: "unrecognized db_type, " + dbman.db_type});
    }
  },
  find_all_internal: function(store, index, key, success, error) {
    var done = log_timing('find_all', store, index, key);
    var keys = {};
    if(key && key.forEach) {
      key.forEach(function(k) { keys[k] = true; });
    } else if(key) {
      keys[key] = true;
      key = [key];
    }
    if(dbman.db_type == 'indexeddb') {
      var transaction = capabilities.db.transaction([store], 'readonly');
      var list = [];

      var s = transaction.objectStore(store);
      var res = s.openCursor();
      res.onsuccess = function(event) {
        var cursor = event.target.result;
        if(cursor) {
          if(!index || keys[cursor.value[index]]) {
            var data = cursor.value;
            list.push({
              store: store,
              data: data
            });
          }
          cursor.continue();
        } else {
          done();
          setTimeout(function() {
            success(list);
          }, 0);
        }
      };
      res.onerror = function() {
        done();
        error({error: "error retrieving records from db for " + store});
      };
    } else if(dbman.db_type == 'sqlite_plugin') {
      // Rows are parsed as each batch arrives, so earlier batches' raw strings can be freed.
      var list = [];
      var add_rows = function(rows) {
        rows.forEach(function(row) {
          var data = null;
          try {
            data = JSON.parse(row.data);
          } catch(e) { }
          if(data) {
            if(!index || keys[data[index]]) {
              list.push({
                store: store,
                data: data
              });
            }
          }
        });
      };
      var store_name = null;
      if(stores[store]) { store_name = store; }
      var where = '';
      var args = [];
      if(index == 'id' && key && key.forEach) {
        where = ' WHERE ref_id IN (';
        key.forEach(function(k, idx) {
          where = where + '?';
          args.push(k);
          if(idx < key.length - 1) {
            where = where + ',';
          }
        });
        where = where + ')';
      } else if(index == 'key' && store_name == 'board' && key && key.forEach) {
        where = ' WHERE key_id IN (';
        key.forEach(function(k, idx) {
          where = where + '?';
          args.push(k);
          if(idx < key.length - 1) {
            where = where + ',';
          }
        });
        where = where + ')';
      }
      dbman.read_sqlite_rows(store_name, where, args, add_rows, function() {
        done();
        setTimeout(function() {
          success(list);
        }, 0);
      }, function(err) {
        done();
        error({error: err.message});
      });
    } else {
      done();
      error({error: "unrecognized db_type, " + dbman.db_type});
    }
  },
  // A native sqlite call hands back its whole result as one string, which the Capacitor plugin
  // builds in the Java heap: one whole-table read of a 153 MB board table killed the Android app
  // on every launch (lingolinq_mobile#3). So the rows matching `where` are read in batches of at
  // most read_budget characters of data and ids_per_batch ids, and a row longer than the budget
  // is read in substr() pieces and joined. Unlike the single SELECT this replaces, the batches are
  // not one snapshot: a row written between batches comes back as it is when its batch runs, and
  // an oversized row comes back whole, as it was or as it became (see below).
  read_budget: 4000000,
  // How long one row's write or removal may go unfinished before later work on that row goes ahead anyway.
  // The clock includes time queued behind other statements, so it is long enough for a busy first sync;
  // it is a last resort for a lost callback or an error thrown in a lookup, not a timeout for slow writes.
  row_write_watchdog_ms: 300000,
  ids_per_batch: 500,
  read_sqlite_rows: function(store_name, where, args, each_batch, finished, failed) {
    var rows_of = function(result_set) {
      var rows = [];
      if(result_set.rows && result_set.rows.length) {
        for(var idx = 0; idx < result_set.rows.length; idx++) {
          rows.push(result_set.rows.item(idx));
        }
      }
      return rows;
    };
    dbman.db.executeSql('SELECT id, length(data) AS len FROM ' + store_name + where, args, function(result_set) {
      var budget = dbman.read_budget;
      var steps = [];
      var batch = [], batch_len = 0;
      rows_of(result_set).forEach(function(row) {
        var len = row.len || 0;
        if(len > budget) {
          steps.push({id: row.id, len: len});
          return;
        }
        if(batch.length > 0 && (batch_len + len > budget || batch.length >= dbman.ids_per_batch)) {
          steps.push({ids: batch});
          batch = [];
          batch_len = 0;
        }
        batch.push(row.id);
        batch_len = batch_len + len;
      });
      if(batch.length > 0) { steps.push({ids: batch}); }
      var next = function() {
        var step = steps.shift();
        if(!step) { return finished(); }
        if(step.ids) {
          var marks = step.ids.map(function() { return '?'; }).join(',');
          dbman.db.executeSql('SELECT * FROM ' + store_name + ' WHERE id IN (' + marks + ')', step.ids, function(result_set) {
            each_batch(rows_of(result_set));
            next();
          }, failed);
        } else {
          // The pieces of one row are read in one transaction, which keeps every other call (a
          // sync storing this row) out until they are done (the shell's bridge runs one call or
          // transaction at a time). It measures the row again first: a length that changed since
          // the size query means the pieces were cut for the old row, so it is read again. The
          // memory bound holds because that bridge runs each statement of a transaction as its
          // own native call; a plugin that returned a whole transaction as one result would not.
          var read_row = function(len, tries) {
            var current_len = null, parts = [];
            dbman.db.transaction(function(tx) {
              tx.executeSql('SELECT id, length(data) AS len FROM ' + store_name + ' WHERE id IN (?)', [step.id], function(tx, result_set) {
                var rows = rows_of(result_set);
                current_len = rows.length ? (rows[0].len || 0) : -1;
              });
              for(var start = 1; start <= len; start = start + budget) {
                tx.executeSql('SELECT substr(data, ?, ?) AS part FROM ' + store_name + ' WHERE id = ?', [start, budget, step.id], function(tx, result_set) {
                  var rows = rows_of(result_set);
                  parts.push(rows.length ? (rows[0].part || '') : '');
                });
              }
            }, failed, function() {
              // Removed since the size query: nothing to return.
              if(current_len === -1) { return next(); }
              if(current_len !== len) {
                if(tries < 3) { return read_row(current_len, tries + 1); }
                console.warn('dbman: ' + store_name + ' row ' + step.id + ' kept changing while it was read, skipped');
                return next();
              }
              each_batch([{id: step.id, data: parts.join('')}]);
              next();
            });
          };
          read_row(step.len, 1);
        }
      };
      next();
    }, failed);
  },
  store_internal: function(store, record, success, error) {
    var done = log_timing('store', store, record);
    if(dbman.db_type == 'indexeddb') {
      // Saved only when the transaction commits: a put request can succeed and its transaction still abort
      // at commit, which is where a device out of storage reports QuotaExceededError. `quota` tells the
      // caller which (utils/storage_failures.js). One answer per write.
      var transaction = capabilities.db.transaction([store], 'readwrite');
      var answered = false;
      var res = null;
      var answer = function(err) {
        if(answered) { return; }
        answered = true;
        done();
        if(err) {
          error({error: err.message || "error storing record in db", quota: err.name === 'QuotaExceededError'});
        } else {
          setTimeout(function() { success(record); }, 0);
        }
      };
      var failed = function() { answer(transaction.error || (res && res.error) || {}); };
      transaction.oncomplete = function() { answer(null); };
      transaction.onabort = failed;
      try {
        res = transaction.objectStore(store).put(record);
        res.onerror = failed;
      } catch(e) {
        answer(e || {});
      }
    } else if(dbman.db_type == 'sqlite_plugin') {
      var store_name = null;
      if(stores[store]) { store_name = store; }
      var ref_id = record.storageId || record.id;
      // The SELECT and the INSERT or UPDATE wait for any other write of this row (utils/sqlite_row_queue.js).
      one_at_a_time(store + ' ' + ref_id, function(finished) {
        dbman.db.executeSql('SELECT * FROM ' + store_name + ' WHERE ref_id=?', [ref_id], function(result_set) {
          try {
            var exists = result_set.rows && result_set.rows.length > 0;
            var args = [JSON.stringify(record)];
            var sql = exists ? 'UPDATE ' + store_name + ' SET data = ? ' : 'INSERT INTO ' + store_name + ' (data, ';
            var keys = ['?', '?'];
            if(store_name == 'board') {
              sql = sql + (exists ? ', key_id = ? ' : 'key_id, ');
              args.push(record.key);
              keys.push('?');
            }
            sql = sql + (exists ? 'WHERE ref_id=?' : 'ref_id) VALUES (' + keys.join(', ') + ')');
            args.push(ref_id);
            dbman.db.executeSql(sql, args, function() {
              done();
              setTimeout(function() {
                success(record);
              }, 0);
              finished();
            }, function(err) {
              console.log(err);
              done();
              // A full disk: the iOS plugin reports SQLite's rc 13 as "database or disk is full" (no SQLITE_FULL in
              // the text); `quota` makes the sync say the device is out of storage (utils/storage_failures.js).
              error({error: err.message, quota: /database or disk is full|disk is full|SQLITE_FULL/i.test((err && err.message) || '')});
              finished();
            });
          } catch(e) {
            // A record that cannot be turned into JSON: report it, rather than throwing into the bridge, which
            // drops the error and leaves the caller waiting forever.
            done();
            error({error: (e && e.message) || "error storing record in db"});
            finished();
          }
        }, function(err) {
          done();
          error({error: err.message});
          finished();
        });
      }, dbman.row_write_watchdog_ms);
    } else {
      done();
      error({error: "unrecognized db_type, " + dbman.db_type});
    }
  },
  remove_internal: function(store, id, success, error) {
    var done = log_timing('remove', store, id);
    if(dbman.db_type == 'indexeddb') {
      var transaction = capabilities.db.transaction([store], 'readwrite');
      try {
        var res = transaction.objectStore(store).delete(id);
        res.onsuccess = function(event) {
          if(capabilities.dbman.deletes) {
            capabilities.dbman.deletes.push({id: id});
          }
          done();
          setTimeout(function() {
            success({id: id});
          }, 0);
        };
        res.onerror = function(event) {
          done();
          error({error: "error removing record in db"});
        };
      } catch(e) { debugger; }
    } else if(dbman.db_type == 'sqlite_plugin') {
      var store_name = null;
      if(stores[store]) { store_name = store; }
      dbman.db.executeSql('DELETE FROM ' + store_name + ' WHERE ref_id=?', [id], function() {
        done();
        setTimeout(function() {
          success({id: id});
        }, 0);
      }, function(err) {
        done();
        error({error: err.message});
        console.log(err);
      });
    } else {
      done();
      error({error: "unrecognized db_type, " + dbman.db_type});
    }
  },
  clear_internal: function(store, success, error) {
    var done = log_timing('clear', store);
    if(dbman.db_type == 'indexeddb') {
      var transaction = capabilities.db.transaction([store], 'readwrite');
      var res = transaction.objectStore(store).clear();
      res.onsuccess = function(event) {
        done();
        setTimeout(function() {
          success({store: store});
        }, 0);
      };
      res.onerror = function() {
        done();
        error({error: "error clearing store"});
      };
    } else if(dbman.db_type == 'sqlite_plugin') {
      dbman.db.transaction(function(tx) {
        var store_name = null;
        if(stores[store]) { store_name = store; }
        tx.executeSql('DELETE FROM ' + store_name, []);
      }, function(err) {
        done();
        console.log(err);
        error({error: err.message});
      }, function() {
        done();
        setTimeout(function() {
          success({store: store});
        }, 0);
      });
    } else {
      done();
      error({error: "unrecognized db_type, " + dbman.db_type});
    }
  },
  delete_database: function(db_name) {
    var promise = capabilities.mini_promise();

    if(dbman.db_type == 'indexeddb') {
      try {
        capabilities.idb.deleteDatabase(db_name);
      } catch(e) {
        promise.reject({error: 'unexpected error deleting database'});
      }
      if(capabilities.db_name == db_name) {
        capabilities.db = false;
        capabilities.db_name = null;
      }
      promise.resolve(db_name);
    } else if(dbman.db_type == 'sqlite_plugin') {
      // https://github.com/litehelpers/Cordova-sqlite-storage
      if(dbman.sqlite && dbman.sqlite) {
        dbman.sqlite.deleteDatabase({name: db_name, location: 'default'}, function() {
          if(capabilities.db_name == db_name) {
            capabilities.db = false;
            capabilities.db_name = null;
          }
          promise.resolve(db_name);
        }, function(err) {
          promise.reject(err);
        });
      } else {
        promise.reject({error: "can't delete websql databases :-/"});
      }
    } else {
      promise.reject({error: "unrecognized db_type, " + dbman.db_type});
    }

    return promise;
  },
  setup_database: function(key, version, promise) {
    promise = promise || capabilities.mini_promise();

    dbman.db_type = 'indexeddb';
    if(window.sqlitePlugin) {
      dbman.sqlite = window.sqlitePlugin || window;
      dbman.db_type = 'sqlite_plugin';
    }

    if(dbman.db_type == 'indexeddb') {
      var request = {};
      var errored = false;
      try {
        request = capabilities.idb.open(key, version);
      } catch(e) {
        console.error("LINGOLINQ: unexpected db throw");
        console.log(e);
        errored = true;
      }
      request = request || {};
      request.onerror = function(event) {
        if(!dbman.setup_database.already_tried) {
          console.log('LINGOLINQ: db failed once, trying again');
          dbman.setup_database.already_tried = true;
          setTimeout(function() {
            dbman.setup_database(key, version, promise);
          }, 1000);
        } else {
          console.log(event);
          if(!dbman.setup_database.already_tried_deleting) {
            console.error("LINGOLINQ: db failed to initialize, deleting database..");
            dbman.delete_database(key);
            dbman.setup_database.already_tried_deleting = true;
            setTimeout(function() {
              dbman.setup_database(key, version, promise);
            }, 500);
          } else {
            if(!dbman.setup_database.already_tried_deleting_all) {
              console.error("LINGOLINQ: db failed to initialize even after deleting, deleting other databases");
              dbman.setup_database.already_tried_deleting_all = true;
              if(capabilities.idb.webkitGetDatabaseNames) {
                capabilities.idb.webkitGetDatabaseNames().onsuccess = function(res) {
                  if(res && res.target && res.target.result) {
                    var count = res.target.result.length;
                    for(var idx = 0; idx < count; idx++) {
                      var str = res.target.result[idx];
                      if (typeof str === 'string' && (str.indexOf('lingolinqStorage') === 0 || str.indexOf('openAACStorage') === 0)) {
                        dbman.delete_database(str);
                      }
                    }
                    if(count > 0) {
                      setTimeout(function() {
                        dbman.setup_database(key, version, promise);
                      }, 500);
                    } else {
                      console.error("LINGOLINQ: db failed to initialize after repeated attempts");
                      promise.reject("db failed after repeated attempts");
                    }
                  }
                };
              } else {
                console.error("LINGOLINQ: db failed to initialize after repeated attempts");
                promise.reject("db failed after repeated attempts");
              }
            } else {
              console.error("LINGOLINQ: db failed to initialize after repeated attempts");
              promise.reject("db failed after repeated attempts");
            }
          }
          dbman.db_error_event = event;
          dbman.db = false;
          capabilities.db = false;
        }
      };
      request.onsuccess = function(event) {
        console.log("LINGOLINQ: db succeeded");
        dbman.db = request.result;
        capabilities.db = request.result;
        setTimeout(function() {
          dbman.use_database(dbman.db, promise);
        }, 10);
      };

      request.onupgradeneeded = function(event) {
        var db = event.target.result;
        db.request = request;
        dbman.upgrade_database(db, event.oldVersion, version, promise);
      };

      request.onblocked = function(event) {
        // If some other tab is loaded with the database, then it needs to be closed
        // before we can proceed.
        alert("Please close all other tabs with this site open!");
      };

      if(errored) {
        request.onerror();
      }
    } else if(dbman.db_type == 'sqlite_plugin') {
      var open_success = function(db) {
        if(open_success.called) { return; }
        open_success.called = true;
        window.db = db;
        var needs_upgrade = false;
        var current_version = null;
        db.transaction(function(tx) {
          tx.executeSql('CREATE TABLE IF NOT EXISTS version (version TEXT)');
          tx.executeSql('SELECT * FROM version', [], function(tx, result_set) {
            var row = null;
            if(result_set.rows && result_set.rows.length > 0) {
              row = result_set.rows.item(0);
            }
            current_version = row && row.version;
            if(!current_version || current_version != version) {
              needs_upgrade = true;
            }
          });
        }, function(err) {
          console.log(err);
          promise.reject({error: err.message});
        }, function() {
          if(needs_upgrade) {
            dbman.upgrade_database(db, current_version, version, promise);
          } else {
            dbman.use_database(db, promise);
          }
        });
      };
      var open_error = function(err) {
        debugger
        promise.reject(err);
      };
      var open_args = [{name: key, location: 'default'}, open_success, open_error];
      if(capabilities.system == 'Android') {
        open_args[0].androidDatabaseProvider = 'system';
      }
      if(!window.sqlitePlugin) {
        open_args = ["sqlitex:" + key, '1.0', "LingoLinq db " + key, 10*1024*1024];
      }
      var db_res = dbman.sqlite.openDatabase.apply(null, open_args);
      setTimeout(function() {
        if(db_res && !open_success.called) {
          open_success(db_res);
        }
      }, 10);
    } else {
      promise.reject({error: "unrecognized db_type, " + dbman.db_type});
    }
    return promise;
  },
  upgrade_database: function(db, old_version, new_version, promise) {
    if(dbman.db_type == 'indexeddb') {
      var indexes_allowed = capabilities.system && capabilities.system != 'iOS';
      var done_after_upgrade = capabilities.system && capabilities.system == 'iOS';
      console.log("LINGOLINQ: db upgrade needed from " + (old_version || 0));

      var always_check = true;
      if(old_version < 1 || old_version > 99999 || always_check) {
        try {
          var store_names = db.objectStoreNames || [];
          var index_names;
          var keys = [];
          for(var key in stores) { keys.push(key); }
          keys.forEach(function(key) {
            var store = stores[key];
            if(!store_names.contains(store.key)) {
              var object_store = db.createObjectStore(store.key, { keyPath: store.key_path });
              var index_names = object_store.indexNames || [];
              (store.indexes || []).forEach(function(index) {
                if(!index_names.contains(index) && indexes_allowed) {
                  object_store.createIndex(index, index, {unique: false});
                }
              });
            }
          });
          setTimeout(function() {
            if(dbman.db) {
              var transaction = db.transaction(['settings'], 'readwrite');
              try {
                var res = transaction.objectStore('settings').delete('lastSync');
              } catch(e) { debugger; }
            }
          }, 2000);
        } catch(e) {
          console.error("LINGOLINQ: db migrations failed");
          console.error(e);
          db.request.onerror();
          db = null;
        }
        if(db && done_after_upgrade) {
          setTimeout(function() {
            if(!dbman.db) {
              dbman.db = db;
              capabilities.db = db;
              console.log("LINGOLINQ: db succeeded through onupgradeneeded");
              dbman.use_database(dbman.db, promise);
            }
          }, 100);
        }
      }
    } else if(dbman.db_type == 'sqlite_plugin') {
      console.log("LINGOLINQ: db upgrade needed from " + (old_version || 0));
      db.transaction(function(tx) {
        tx.executeSql('CREATE TABLE IF NOT EXISTS version (version VARCHAR)');
        var keys = [];
        for(var key in stores) { keys.push(key); }
        keys.forEach(function(key) {
          var store = stores[key];
          tx.executeSql('CREATE TABLE IF NOT EXISTS ' + store.key + ' (id INTEGER PRIMARY KEY ASC, ref_id TEXT, data TEXT)', []);
          tx.executeSql('CREATE INDEX IF NOT EXISTS ' + (store.key + '_id') + ' ON ' + store.key + ' (ref_id)', []);
          if(!old_version || old_version <= 3) {
            if(store.key == 'board') {
              try {
                tx.executeSql('ALTER TABLE ' + store.key + ' ADD key_id TEXT');
              } catch(e) { 
                console.error('error on key_id value', e);
              }
            }
          }
          if(store.key == 'board') {
            tx.executeSql('CREATE INDEX IF NOT EXISTS ' + (store.key + '_key_id') + ' ON ' + store.key + ' (key_id)', []);
          }
        });
        tx.executeSql('DELETE FROM version');
        tx.executeSql('INSERT INTO version (version) VALUES (?)', [new_version]);
        tx.executeSql("DELETE FROM settings WHERE ref_id='lastSync'");
      }, function(err) {
        console.log(err);
        promise.reject({error: err.message});
      }, function() {
        console.log("LINGOLINQ: db succeeded through upgrade check");
        dbman.use_database(db, promise);
      });
      // for each index (include 'id'), make sure there's a string column <key>_index
      // check for the existence of all stores, and necessary columns
    } else {
      promise.reject({error: "unrecognized db_type, " + dbman.db_type});
    }
  },
  use_database: function(db, promise) {
    if(dbman.db_type == 'indexeddb') {
      console_debug("LINGOLINQ: using indexedDB for offline sync"); // - " + capabilities.db_name);
      if(capabilities.mobile && capabilities.installed_app) {
        console.error("should be using sqlite but using indexeddb instead");
      }
      db.onerror = function(event) {
        // Generic error handler for all errors targeted at this database's
        // requests!
        var error = event.target && event.target.errorCode;
        error = error || (event.target && event.target.error && event.target.error.message);
        error = error || (event.target && event.target.__versionTransaction && event.target.__versionTransaction.error && event.target.__versionTransaction.error.message);
        error = error || "unknown error";
        console.log(event.target.error);
        if(event.target.error) {
          console.log(event.target.error.constructor && event.target.error.constructor.name);
        }
        console.log(event.target);
        console.error("Database error: " + error);
        promise.reject(error);
        // capabilities.db = false;
      };

      db.onversionchange = function(event) {
        db.close();
        alert("A new version of this page is ready. Please reload!");
        dbman.db = false;
        capabilities.db = false;
      };

      promise.resolve({database: db});
      // https://developer.mozilla.org/en-US/docs/IndexedDB/Using_IndexedDB
    } else if(dbman.db_type == 'sqlite_plugin') {
      capabilities.db = db;
      dbman.db = db;
      console_debug("LINGOLINQ: using sqlite plugin for offline sync");
      setTimeout(function() {
        promise.resolve({database: db});
      });
    } else {
      promise.reject({error: "unrecognized db_type, " + dbman.db_type});
    }
  }
};

export default dbman;
