import { inject as service } from '@ember/service';
import templateHelpers from '../utils/template_helpers';
import EmberObject from '@ember/object';
import { set as emberSet, get as emberGet } from '@ember/object';
import $ from 'jquery';
import RSVP from 'rsvp';
import { attr } from '@ember-data/model';
import BaseModel from './base';
import LingoLinq from '../app';
import LingoLinqImage from '../models/image';
import i18n from '../utils/i18n';
import persistence from '../utils/persistence';
import app_state from '../utils/app_state';
import stashes from '../utils/_stashes';
import word_suggestions from '../utils/word_suggestions';
import progress_tracker from '../utils/progress_tracker';
import { later as runLater } from '@ember/runloop';
import Utils from '../utils/misc';
import { computed } from '@ember/object';
import { opens_in_view_route } from '../utils/board_view';

var button_set_cache = {};

// Whether an id names a board the server has: its global id ("1_23") or its key ("sam/yesno", how
// sidebar boards are loaded). Not a board that exists only in the browser (an integration's "i123", an
// imported file's "b...") nor an "integrations/" or "obf/" address.
function is_server_board(id) {
  return /^\d/.test(id) || opens_in_view_route(id);
}

// Asks for a missing set's build without waiting for it. Prediction looks its sets up again as the person
// types, so a board is asked for once while its build is running (each request polls the server until the
// build ends), and after a failure not again for a minute.
var BUILD_RETRY_MS = 60 * 1000;
function request_build(id, generate) {
  var requests = LingoLinq.Buttonset.build_requests;
  var prior = requests[id];
  if(prior && (prior.running || Date.now() - prior.at < BUILD_RETRY_MS)) { return; }
  var request = requests[id] = {at: Date.now(), running: true};
  var ended = function() { request.running = false; };
  generate(id).then(ended, ended);
}

LingoLinq.Buttonset = BaseModel.extend({
  persistence: service('persistence'),
  stashes: service('stashes'),
  appState: service('app-state'),
  /** When loaded by board key, API id is global_id; serializer stores it here (see application serializer). */
  _actual_id: attr('string'),
  /** Global board id for comparisons with button.board_id and app state (see Board#global_id). */
  global_id: computed('id', '_actual_id', function() {
    return this.get('_actual_id') || this.get('id');
  }),
  key: attr('string'),
  root_url: attr('string'),
  buttons: attr('raw'),
  remote_enabled: attr('boolean'),
  name: attr('string'),
  full_set_revision: attr('string'),
  encryption_settings: attr('raw'),
  /** [[bucket prefix, CDN prefix], ...] from the server (Uploader.fronted_url_map); see front_image_urls. */
  image_url_map: attr('raw'),
  board_ids: computed('buttons', function() {
    return this.board_ids_for(null);
  }),
  board_ids_for: function(board_id) {
    var buttons = (board_id ? this.redepth(board_id) : this.get('buttons')) || [];
    var hash = {};
    buttons.forEach(function(b) { hash[b.board_id] = true; });
    var res = [];
    for(var id in hash) { res.push(id); }
    return res;
  },
  buttons_for_level: function(board_id, level) {
    var key = board_id + "," + level;
    var hash = this.get('board_level_counts') || {};
    if(hash[key]) { return hash[key]; }
    var board_ids = {};
    var boards_to_check = [{id: board_id}];
    var buttons = this.get('buttons') || [];
    var count = 0;
    while(boards_to_check.length > 0) {
      var board_to_check = boards_to_check.shift();
      board_ids[board_to_check.id] = true;
      buttons.forEach(function(button) {
        if(button.board_id == board_to_check.id) {
          var visible = !button.hidden;
          var linked = !!button.link_disabled;
          if(button.visible_level) {
            visible = button.visible_level <= level;
          }
          if(button.linked_level) {
            linked = button.linked_level <= level;
          }
          if(visible) {
            if(button.linked_board_id && linked) {
              if(!board_ids[button.linked_board_id]) {
                board_ids[button.linked_board_id] = true;
                boards_to_check.push({id: button.linked_board_id});
              }
            } else {
              count++;
            }
          }
        }
      });
    }
    hash[key] = count;
    this.set('board_level_counts', hash);
    return count;
  },
  load_buttons: function(force) {
    // Takes a button set that is known to be generated
    // and retrieves the button list for that set. Will
    // error if the button set needs to be generated first.
    var bs = this;
    var board_id = bs.get('global_id');
    // Serialize concurrent load_buttons on the same record (e.g. board-detail background
    // load_button_set() without force racing copy-modal load_button_set(true,...)).
    // Overlapping RSVP chains shared one model and could strand resolve/reject (infinite "Loading…").
    var prev = bs.__loadButtonsSerialTail || RSVP.resolve();
    // Safety timeout: if a previous call hung (e.g. server failure or stuck promise),
    // don't stall new ones forever. We'll wait at most this many ms for the tail. On timeout
    // we clear the stranded chain so the next call doesn't immediately time out again, and
    // emit telemetry so we can observe how often this fires in production.
    // Override LingoLinq.Buttonset.SERIAL_TAIL_TIMEOUT_MS in tests to keep them fast.
    var SERIAL_TAIL_TIMEOUT_MS = (LingoLinq.Buttonset && LingoLinq.Buttonset.SERIAL_TAIL_TIMEOUT_MS) || 30000;
    var wait = new RSVP.Promise(function(resolve) {
      var done = false;
      var timeoutId = null;
      var settle = function() {
        if(done) { return; }
        done = true;
        if(timeoutId !== null) {
          clearTimeout(timeoutId);
          timeoutId = null;
        }
        resolve();
      };
      prev.then(settle, settle);
      timeoutId = setTimeout(function() {
        if(done) { return; }
        try { LingoLinq.track_error('buttonset serial tail timed out for board ' + board_id); } catch(e) { }
        // Only clear the tail if it is still the hung previous promise; by the time the
        // timeout fires the tail has already been advanced to this call's wait.then(work)
        // chain, so an unconditional null here would drop the current active serialization.
        if(bs.__loadButtonsSerialTail === prev) {
          bs.__loadButtonsSerialTail = null;
        }
        settle();
      }, SERIAL_TAIL_TIMEOUT_MS);
    });
    var start_work = function() {
    // Tracks the active progress_tracker track id (if regenerate is called) so that
    // every settlement path (resolve, reject, master timeout) can untrack and stop
    // the 2.5s polling loop. Without this the poller leaks: track() returns an id,
    // but the previous code discarded it, so on timeout the promise rejected while
    // the poll continued forever.
    var active_track_id = null;
    var untrack_active = function() {
      if(active_track_id) {
        try { progress_tracker.untrack(active_track_id); } catch(e) { }
        active_track_id = null;
      }
    };
    // Stalled `started` threshold. If the Resque worker dies mid-flight (SIGKILL/OOM/
    // redeploy) while the Progress record is at status='started', the record never
    // advances. The poller keeps returning `started` and without this branch the
    // wrapping promise hangs until the 60s master timeout fires. 45s is generous for
    // legitimate large-board generation while still firing before the master timeout.
    var STARTED_STALL_MS = (LingoLinq.Buttonset && LingoLinq.Buttonset.STARTED_STALL_MS) || 45000;
    var work = new RSVP.Promise(function(resolve, reject) {
      var hash_mismatch = bs.get('buttons_loaded_hash') && bs.get('full_set_revision') != bs.get('buttons_loaded_hash');
      if(hash_mismatch) { force = true; }
      if(bs.get('root_url') && (!bs.get('buttons_loaded') || hash_mismatch || (force && !bs.get('buttons_force_loaded')))) {
        var regenerate = function(missing) {
          return bs.persistence.ajax('/api/v1/buttonsets/' + bs.get('id') + '/generate', {
            type: 'POST',
            data: (missing ? { missing: true } : {})
          }).then(function(data) {
            if(data.exists && data.url) {
              return RSVP.resolve(data.url);
            } else {
              return new RSVP.Promise(function(gen_res, gen_rej) {
                try {
                  if(!data.progress || !data.progress.status_url) {
                    gen_rej({error: 'generate response missing progress'});
                    return;
                  }
                  var started_seen_at = null;
                  var settle_gen_res = function(u) {
                    untrack_active();
                    gen_res(u);
                  };
                  var settle_gen_rej = function(err) {
                    untrack_active();
                    gen_rej(err);
                  };
                  active_track_id = progress_tracker.track(data.progress, function(event) {
                    try {
                      if(event.status == 'errored') {
                        settle_gen_rej({error: 'error while generating button set'});
                      } else if(event.status == 'finished' || event.finished_at) {
                        var r = event && event.result;
                        if(typeof r === 'string') {
                          try { r = JSON.parse(r) || {}; } catch(e) { }
                        }
                        var u = r && (r.url || r['url']);
                        if(u) {
                          settle_gen_res(u);
                        } else {
                          settle_gen_rej({error: 'progress finished without button set url', result: r});
                        }
                      } else if(event.status == 'started' || event.status == 'pending') {
                        if(started_seen_at === null) {
                          started_seen_at = Date.now();
                        } else if(Date.now() - started_seen_at > STARTED_STALL_MS) {
                          try { LingoLinq.track_error('buttonset progress stalled at ' + event.status + ' for board ' + board_id); } catch(e) { }
                          settle_gen_rej({error: 'generation_stalled', board_id: board_id, status: event.status});
                        }
                      }
                    } catch(e) {
                      settle_gen_rej({error: 'exception handling button set progress', details: e});
                    }
                  });
                } catch(e) {
                  gen_rej({error: 'exception setting up progress track', details: e});
                }
              });
            }
          });
        };
        // Every button list below comes from a stored button-set file, so give its pictures
        // the CDN address here, once, for every consumer.
        var front = function(list) {
          return LingoLinq.Buttonset.front_image_urls(list, bs.get('image_url_map'));
        };
        var process_buttons = function(buttons) {
          try {
            if(buttons && buttons.buttons && buttons.buttons.find) {
              buttons = buttons.buttons;
            }
            if(buttons && buttons.find) {
              buttons = front(buttons);
              bs.set('buttons_loaded', true);
              if(force) { bs.set('buttons_force_loaded', true); }
              bs.set('buttons_loaded_hash', bs.get('full_set_revision'));
              bs.set('buttons', buttons);
              if(!buttons.find(function(b) { return b.board_id == board_id; })) {
                return regenerate(true).then(function(url) {
                  bs.set('root_url', url);
                  return bs.persistence.store_json(url, null, bs.get('encryption_settings')).then(function(res) {
                    bs.set('buttons_loaded_hash', bs.get('full_set_revision'));
                    bs.set('buttons', front(res));
                    if(res && res.find && !res.find(function(b) { return b.board_id == board_id && b.depth == 0; })) {
                      bs.set('buttons', bs.redepth(board_id));
                    }
                    resolve(bs);
                  }, function(err) {
                    return bs.persistence.remote_json(url, bs.get('encryption_settings')).then(function(res) {
                      bs.set('buttons_loaded_hash', bs.get('full_set_revision'));
                      bs.set('buttons', front(res));
                      if(res && res.find && !res.find(function(b) { return b.board_id == board_id && b.depth == 0; })) {
                        bs.set('buttons', bs.redepth(board_id));
                      }
                      resolve(bs);
                    }, function() {
                      reject({error: 'not a valid buttonset result', details: err});
                    });
                  });
                }, function(err) {
                  reject({error: 'not a valid buttonset result', details: err});
                });
              } else if(!buttons.find(function(b) { return b.board_id == board_id && b.depth == 0; })) {
                bs.set('buttons', bs.redepth(board_id));
              }
            } else if(buttons && !buttons.find) {
              if(!bs.get('buttons') || bs.get('buttons.length') == 0) {
                bs.set('buttons', []);
                return regenerate(true).then(function(url) {
                  bs.set('root_url', url);
                  return bs.persistence.store_json(url, null, bs.get('encryption_settings')).then(function(res) {
                    bs.set('buttons_loaded_hash', bs.get('full_set_revision'));
                    bs.set('buttons', front(res));
                    resolve(bs);
                  }, function(err) {
                    reject({error: "not a valid buttonset result"});
                  });
                }, function(err) {
                  reject({error: "not a valid buttonset result"});
                });
              } else {
                LingoLinq.track_error("buttons has no find ", buttons);
                return reject({error: "not a valid buttonset result"});
              }
            }
            resolve(bs);
          } catch(e) {
            reject({error: "exception in process_buttons", details: e});
          }
        };
        var store_anyway = function(already_tried_local) {
          return bs.persistence.store_json(bs.get('root_url'), null, bs.get('encryption_settings')).then(function(res) {
            return process_buttons(res);
          }, function(err) {
            var remote_fallback = function() {
              return bs.persistence.remote_json(bs.get('root_url'), bs.get('encryption_settings')).then(function(buttons) {
                return process_buttons(buttons);
              }, function() {
                reject(err);
              });
            };
            var fallback = function() {
              if(already_tried_local) {
                remote_fallback();
              } else {
                // Something local is better than nothing,
                // even if we suspect it is out of date
                bs.persistence.find_json(bs.get('root_url')).then(function(buttons) {
                  return process_buttons(buttons);
                }, function() {
                  remote_fallback();
                });
              }  
            };
            try {
              // Try re-generating before giving up
              regenerate(true).then(function(url) {
                bs.set('root_url', url);
                return bs.persistence.store_json(url, null, bs.get('encryption_settings')).then(function(res) {
                  return process_buttons(res);
                }, function(err) {
                  fallback();
                });
              }, function(err) {
                if(err && err.error === 'generation_stalled') {
                  reject(err);
                } else {
                  fallback();
                }
              });
            } catch(e) {
              fallback();
            }
          });
        };
        if(force) {
          store_anyway(false);
        } else {
          bs.persistence.find_json(bs.get('root_url')).then(function(buttons) {
            return process_buttons(buttons);
          }, function() {
            store_anyway(true);
          });
        }
      } else if(bs.get('buttons') && bs.get('buttons').length) {
        resolve(bs);
      } else if(bs.get('remote_enabled') && board_id) {
        LingoLinq.Buttonset.load_button_set(board_id, true, bs.get('full_set_revision'), true).then(function(loaded_bs) {
          resolve(loaded_bs);
        }, function(err) {
          reject({error: 'root url not available', details: err});
        });
      } else {
        reject({error: 'root url not available'});
      }
    });
    // Master timeout on the work promise itself. The serial-tail timeout above only
    // unblocks the queue when a PREVIOUS work promise hangs; it does not bound the
    // current work. If the server-side buttonset generate job never reports back via
    // progress_tracker (job died mid-flight, Redis state poisoned, etc.) the inner
    // RSVP.Promise above will sit pending forever. Wrap it so callers (e.g. copy modal)
    // see a clean rejection instead of an indefinite "loading" state.
    // Override LingoLinq.Buttonset.WORK_TIMEOUT_MS in tests to keep them fast.
    var WORK_TIMEOUT_MS = (LingoLinq.Buttonset && LingoLinq.Buttonset.WORK_TIMEOUT_MS) || 60000;
    var work_with_timeout = new RSVP.Promise(function(resolve, reject) {
      var done = false;
      var timeoutId = null;
      var settle_resolve = function(v) {
        if(done) { return; }
        done = true;
        if(timeoutId !== null) { clearTimeout(timeoutId); timeoutId = null; }
        untrack_active();
        resolve(v);
      };
      var settle_reject = function(e) {
        if(done) { return; }
        done = true;
        if(timeoutId !== null) { clearTimeout(timeoutId); timeoutId = null; }
        untrack_active();
        reject(e);
      };
      work.then(settle_resolve, settle_reject);
      timeoutId = setTimeout(function() {
        if(done) { return; }
        var current_buttons = bs.get('buttons') || [];
        var buttons_count = current_buttons.length || 0;
        try { LingoLinq.track_error('buttonset load_buttons work timed out for board ' + board_id + ' (buttons.length=' + buttons_count + ')'); } catch(e) { }
        settle_reject({error: 'buttonset load timed out', board_id: board_id, buttons_count: buttons_count});
      }, WORK_TIMEOUT_MS);
    });
    return work_with_timeout;
    };
    var queued_work = wait.then(start_work, start_work);
    bs.__loadButtonsSerialTail = queued_work;
    return queued_work;
  },
  redepth: function(from_board_id) {
    var buttons = this.get('buttons') || [];
    var new_buttons = [];
    var boards_to_check = [{id: from_board_id, depth: 0}];
    var found_boards = [];
    var check_button = function(b) {
      if(b.board_id == board_to_check.id) {
        var new_b = $.extend({}, b, {depth: board_to_check.depth});
        new_buttons.push(new_b);
        if(b.linked_board_id && found_boards.indexOf(b.linked_board_id) == -1) {
          found_boards.push(b.linked_board_id);
          boards_to_check.push({id: b.linked_board_id, depth: board_to_check.depth + 1});
        }
      }
    };
    while(boards_to_check.length > 0) {
      var board_to_check = boards_to_check.shift();
      buttons.forEach(check_button);
      // make sure to keep the list breadth-first!
      boards_to_check.sort(function(a, b) { return b.depth - a.depth; });
    }
    buttons = new_buttons;
    return buttons;
  },
  button_steps: function(start_board_id, end_board_id, map, home_board_id, sticky_board_id) {
    var last_board_id = end_board_id;
    var updated = true;
    if(sticky_board_id != home_board_id && sticky_board_id != start_board_id) {
      // TODO: consider route only needing a single-home to go through sticky board
    }
    if(start_board_id == end_board_id) {
      return {buttons: [], steps: 0, final_board_id: end_board_id};
    } else if(end_board_id == home_board_id) {
      return {buttons: [], steps: 1, pre: 'true_home', final_board_id: end_board_id};
    }
    var sequences = [{final_board_id: end_board_id, buttons: []}];
    while(updated) {
      var new_sequences = [];
      updated = false;
      var shortest_sequence = null;
      sequences.forEach(function(seq) {
        var ups = map[(seq.buttons[0] || {board_id: seq.final_board_id}).board_id];
        if(seq.done) {
          shortest_sequence = Math.min(shortest_sequence || seq.steps, seq.steps);
          if(seq.steps <= shortest_sequence) {
            new_sequences.push(seq);
          }
        } else if(ups && ups.length > 0) {
          ups.forEach(function(btn) {
            var been_to_board = seq.buttons.find(function(b) { return b.board_id == btn.board_id; });
            if(!been_to_board && btn.board_id != btn.linked_board_id) {
              var new_seq = $.extend({}, seq);
              new_seq.buttons = [].concat(new_seq.buttons);
              new_seq.buttons.unshift(btn);
              if(!shortest_sequence || new_seq <= shortest_sequence) {
                updated = true;
                new_seq.steps = (new_seq.steps || 0) + 1;
                if(btn.home_lock) {
                  new_seq.sticky_board_id = new_seq.sticky_board_id || btn.linked_board_id;
                }
                if(btn.board_id == start_board_id) {
                  new_seq.done = true;
                } else if(btn.board_id == home_board_id && start_board_id != home_board_id) {
                  new_seq.pre = 'true_home';
                  new_seq.steps++;
                  new_seq.done = true;
                }
                shortest_sequence = Math.min(shortest_sequence || new_seq.steps, new_seq.steps);
                if(new_seq.steps <= shortest_sequence) {
                  new_sequences.push(new_seq);
                }
              }
            }
          });
        }
      });
      sequences = new_sequences;
    }
    return sequences.filter(function(s) { return s.done; }).sort(function(a, b) { return b.steps - a.steps; })[0];
  },
  board_map: function(button_sets, locale) {
    var _this = this;
    if(_this.last_board_map) {
      if(_this.last_board_map.list == button_sets) {
        return _this.last_board_map.result;
      }
    }
    var board_map = {};
    var all_buttons = [];
    var buttons = [];
    var buttons_hash = {all: {}};
    button_sets.forEach(function(bs, idx) {
      var button_set_buttons = bs.get('buttons');
      if(bs == _this) {
        button_set_buttons = _this.redepth(bs.get('global_id'));
      }
      (button_set_buttons || []).forEach(function(button) {
        if(button && locale && button.locale && button.locale.split(/-|_/)[0] != locale.split(/-|_/)[0]) {
          if(button.tr && button.tr[locale]) {
            button = Object.assign({}, button);
            button.label = button.tr[locale].label;
            button.vocalization = button.tr[locale].vocalization;
          }
        }
        var ref_id = button.id + ":" + button.board_id;
        if(!buttons_hash['all'][ref_id]) {
          all_buttons.push(button);
          if(!button.linked_board_id || button.force_vocalize || button.link_disabled) {
            buttons.push(button);
            buttons_hash['all'][ref_id] = true;
          }
        }
        if(button.linked_board_id && !button.link_disabled) {
          board_map[button.linked_board_id] = board_map[button.linked_board_id] || []
          if(!buttons_hash[button.linked_board_id] || !buttons_hash[button.linked_board_id][ref_id]) {
            board_map[button.linked_board_id].push(button);
            buttons_hash[button.linked_board_id] = buttons_hash[button.linked_board_id] || {};
            buttons_hash[button.linked_board_id][ref_id] = true;
          }
        }
      });
    });
    var result = {buttons: buttons, map: board_map, all_buttons: all_buttons};
    _this.last_board_map = {
      list: button_sets,
      result: result
    };
    return result;
  },
  find_sequence: function(str, from_board_id, user, include_home_and_sidebar, locale) {
    // TODO: consider optional support for keyboard for missing words
    if(str.length === 0) { return RSVP.resolve([]); }
    var query = str.toLowerCase();
    var query_start = query.split(/[^\w]/)[0];
    var query_pre = new RegExp(query_start.replace(/(.)/g, "($1)?"), 'i');
    var _this = this;
    from_board_id = from_board_id || _this.appState.get('currentBoardState.id');
    var button_sets = [_this];
    var lookups = [RSVP.resolve()];
    var home_board_id = (_this.appState.get('speak_mode') && (_this.stashes.get('temporary_root_board_state.id') || _this.stashes.get('root_board_state.id'))) || (user && user.get('preferences.home_board.id'));
    // find_sequence searches THIS button set, whose tree root is `this.global_id`. When the
    // board being searched is viewed outside the active speak-mode home tree (root_board_state
    // points at a different board set — e.g. browsing another board, or no home board set), the
    // session "home" is unreachable from here, so button_steps can never return to the root and
    // every cross-board sentence gets dropped.
    //
    // In SPEAK mode the set being searched IS the tree we are navigating: find-button loads the
    // navigation ROOT board's whole-tree set even when the user is on a sub-board (so words on a
    // parent/root board are searchable). Anchor return-navigation to that tree's own root
    // (`this.global_id`) regardless of where in the tree we currently sit, so `button_steps` can
    // emit a `true_home` step (→ the Back button on board-detail) to climb up to the parent/root
    // where a found word lives. Speak-gated so non-speak callers keep session-home behavior; the
    // non-speak on-root anchor below is preserved unchanged.
    if(_this.appState.get('speak_mode') && _this.get('global_id') && home_board_id != _this.get('global_id')) {
      home_board_id = _this.get('global_id');
    } else if(from_board_id && _this.get('global_id') && from_board_id == _this.get('global_id') && home_board_id != from_board_id) {
      home_board_id = from_board_id;
    }
    //    var buttons = this.get('buttons') || [];

    if(include_home_and_sidebar) {
      // add those buttons and uniqify the buttons list
      var add_buttons = function(key, home_lock) {
        var button_set = key && LingoLinq.store.peekRecord('buttonset', key);
        if(button_set) {
          button_set.set('home_lock_set', home_lock);
          button_sets.push(button_set);
        } else if(key) {
          lookups.push(LingoLinq.Buttonset.load_button_set(key).then(function(button_set) {
            button_set.set('home_lock_set', home_lock);
            button_sets.push(button_set);
          }, function() { return RSVP.resolve(); }));
        }
      };
      // probably skip the sidebar for now, highlighting the scrollable sidebar
      // is kind of a can of worms
      if(home_board_id != from_board_id) {
        add_buttons(home_board_id, false);
      }
    }

    var partial_matches = [];
    var all_buttons_enabled = true;
    var parts = query.match(/\b\w+\b/g);
    var cnt = 0;
    var buttons = [];
    var board_map = null;

    var build_board_map = RSVP.all_wait(lookups).then(function() {
      var res = _this.board_map(button_sets, locale);
      buttons = res.buttons;
      buttons.forEach(function(b) {
        b.lookup_parts = b.lookup_parts || [
          [b.label, b.label && b.label.toLowerCase().split(/\s+/)], 
          [b.vocalization, b.vocalization && b.vocalization.toLowerCase().split(/\s+/)]
        ];
      });
      board_map = res.map;
    });

    // check each button individually
    var button_sweep = build_board_map.then(function() {
      buttons.forEach(function(button, idx) {
        var lookups = button.lookup_parts;
        var found_some = false;
        // check for a match on either the label or vocalization
        lookups.forEach(function(arr) {
          var label = arr[0];
          if(found_some || !label) { return true; }
          var label_parts = arr[1];
          var running_totals = [];
          // iterate through all the parts of the query, looking for
          // any whole or partial matches
          parts.forEach(function(part, jdx) {
            // compare the first word in the button label
            // with each word in the query
            running_totals.push({
              keep_looking: true,
              start_part: jdx,
              next_part: jdx,
              label_part: 0,
              total_edit_distance: 0
            });
            running_totals.forEach(function(tot) {
              // if the label is still matching along the query
              // from where it started to the end of the label,
              // then add it as a partial match
              if(tot.keep_looking && tot.next_part == jdx) {
                if(!label_parts[tot.label_part]) {
                  // if the label is done, but there's more words
                  // in the query, we have a partial match
                } else {
                  // if we're not outside the bounds for edit
                  // distance, keep going for this starting point
                  var distance = word_suggestions.edit_distance(part, label_parts[tot.label_part]);
                  if(distance < Math.max(part.length, label_parts[tot.label_part].length) * 0.75) {
                    tot.label_part++;
                    tot.next_part++;
                    tot.total_edit_distance = tot.total_edit_distance + distance;
                  } else {
                    tot.keep_looking = false;
                  }
                }
                if(!label_parts[tot.label_part]) {
                  // if we got to the end of the label, we have a 
                  // partial match, otherwise there was more to 
                  // the label when the query ended, so no match
                  tot.valid = true;
                  tot.keep_looking = false;
                }
              }
            });
          });
          var matches = running_totals.filter(function(tot) { return tot.valid && tot.label_part == label_parts.length; });
          matches.forEach(function(match) {
            found_some = true;
            partial_matches.push({
              total_edit_distance: match.total_edit_distance,
              text: label,
              part_start: match.start_part,
              part_end: match.next_part,
              button: button
            });
          });
        });
      });
    });

    var sort_results = button_sweep.then(function() {
      partial_matches = partial_matches.sort(function(a, b) {
        if(a.total_edit_distance == b.total_edit_distance) {
          return a.button.depth - b.button.depth;
        }
        return a.total_edit_distance - b.total_edit_distance;
      });
    });


    var combos = [{
      sequence: true, 
      text: "", 
      next_part: 0, 
      parts_covered: 0, 
      imperfect_parts: 0,
      steps: [], 
      total_edit_distance: 0, 
      extra_steps: 0,
      current_sticky_board_id: _this.stashes.get('temporary_root_board_state.id') || home_board_id
    }];
    var build_combos = sort_results.then(function() {
      // Check all permutations, score for shortest access distance
      // combined with shortest edit distance
      // for 1 part, include 30-50 matches
      // for 2 parts, include 20 matches per level
      // for 3 parts, include 10 matches per level
      // for 4 parts, include 5 matches per level
      // for 5 parts, include 3 matches per level
      var matches_per_level = Math.floor(Math.max(3, Math.min(1 / Math.log(parts.length / 1.4 - 0.17) * Math.log(100), 50)));
//      console.log('matches', partial_matches);
      parts.forEach(function(part, part_idx) {
        var starters = partial_matches.filter(function(m) { return m.part_start == part_idx; });
        starters = starters.slice(0, matches_per_level);
        var new_combos = [];
        var combo_scores = [];
        combos.forEach(function(combo) {
          if(combo.next_part == part_idx) {
            starters.forEach(function(starter) {
              var dup = $.extend({}, combo);
              dup.steps = [].concat(dup.steps);
              var pre_id = (dup.steps[dup.steps.length - 1] || {}).board_id || from_board_id;
              // remember to expect auto-home if enabled for user and a prior button exists.
              // Only override when we actually have a sticky board — otherwise pre_id becomes
              // undefined and button_steps silently drops every combo built on the current board.
              if(dup.steps.length > 0 && user && user.get('preferences.auto_home_return') && combo.current_sticky_board_id) { pre_id = combo.current_sticky_board_id; }
              var button_steps = _this.button_steps(pre_id, starter.button.board_id, board_map, home_board_id, combo.current_sticky_board_id);
              if(button_steps) {
                var btn = $.extend({}, starter.button);
                btn.actual_button = true;
                dup.steps.push({sequence: button_steps, button: btn, board_id: button_steps.final_board_id});
                if(dup.steps.length > 1) { dup.multiple_steps = true; }
                dup.text = dup.text + (dup.text == "" ? "" : " ") + starter.text;
                dup.next_part = part_idx + (starter.part_end - starter.part_start);
                dup.parts_covered = dup.parts_covered + (starter.part_end - starter.part_start);
                if(starter.total_edit_distance > 0) {
                  dup.imperfect_parts = dup.imperfect_parts + (starter.part_end - starter.part_start);
                }
                dup.total_edit_distance = dup.total_edit_distance + starter.total_edit_distance;
                dup.extra_steps = dup.extra_steps + (button_steps.steps || 0);
                dup.total_steps = dup.steps.length + dup.extra_steps;
                if(button_steps.sticky_board_id) {
                  dup.current_sticky_board_id = button_steps.sticky_board_id;
                }
                new_combos.push(dup);
              }
            });
          } else {
            new_combos.push(combo);
          }
          // include what-if for skipping the current step,
          // as in, if I search for "I want to sleep" but the user 
          // doesn't have "to" then it should match for "I want sleep"
          // and preferably rank it higher than "I want top sleep", for example
          // (maybe add 1 edit distance point for dropped words)
          var dup = $.extend({}, combo);
          dup.next_part = part_idx + 1;
          new_combos.push(dup);
        });
        var cutoff = Math.floor(parts.length / 2);
        var parts_current_count = part_idx + 1;
        new_combos.forEach(function(combo) {
          // calculate match scores
          var primary_score = combo.total_edit_distance + (combo.extra_steps / (combo.parts_covered || 1) * 3);
          if(combo.total_edit_distance == 0) { primary_score = primary_score / 5; }
          // prioritize:
          // 1. covering the most steps
          // 2. perfect spelling matches
          // 2.5. having the most perfect spelling parts
          // 3. covering more steps than the cutoff
          // 4. minimal spelling changes and navigation steps
          // 5. minimal number of found buttons needed
          combo.match_scores = [parts_current_count - combo.parts_covered, combo.total_edit_distance ? ((combo.imperfect_parts || 0) + (parts_current_count - combo.parts_covered)) : 0, combo.parts_covered > cutoff ? (parts_current_count - combo.parts_covered + primary_score) : 1000, parts_current_count - combo.parts_covered + primary_score, combo.steps.length];
        });
        // limit results as we go so we don't balloon memory usage
        combos = new_combos.sort(function(a, b) {
          for(var idx = 0; idx < a.match_scores.length; idx++) {
            if(a.match_scores[idx] != b.match_scores[idx]) {
              return a.match_scores[idx] - b.match_scores[idx];
            }
          }
          return 0;
        }).slice(0, 25 * (part_idx + 1));
      });
    });

    // when searching for "I want to sleep" sort as follows:
    // - I want to sleep
    // - I want sleep
    // - I want top sleep
    // - I walk to sleep
    // - want sleep
    // - want
    // - sleep
    // If there are enough errorless matches, show those first,
    // then sort results w/ >50% coverage by edit distance and steps
    // then sort the rest by edit distance and steps
    // then sort by number of words covered (bonus for > 50% coverage)
    // finally by number of button hits required
    var sort_combos = build_combos.then(function() {
      combos.forEach(function(c) {
        var prefix = (c.text.match(query_pre) || [undefined]).indexOf(undefined) - 1;
        if(prefix < 0) { prefix = query_start.length; }
        // bonus for starting with the exactly-correct sequence of letters
        c.match_scores[2] = c.match_scores[2] - (prefix / 2);
      });
      combos = combos.filter(function(c) { return c.text; });
      combos = combos.sort(function(a, b) {
        for(var idx = 0; idx < a.match_scores.length; idx++) {
          if(a.match_scores[idx] != b.match_scores[idx]) {
            return a.match_scores[idx] - b.match_scores[idx];
          }
        }
        return 0;
      });
      combos = combos.slice(0, 10);
      return combos;
    });

    var images = LingoLinq.store.peekAll('image');
    var image_lookups = sort_combos.then(function(combos) {
      var image_lookup_promises = [];
      combos.forEach(function(combo) {
        combo.steps.forEach(function(step) {
          var button = step.button;
          if(button) {
            var image = images.find(function(img) { return img.get('id') === button.image_id; });
            if(image) {
              button.image = image.get('best_url');
            }
            emberSet(button, 'image', emberGet(button, 'image') || templateHelpers.path('images/blank.gif'));
            if(emberGet(button, 'image') && LingoLinqImage.personalize_url) {
              emberSet(button, 'image', LingoLinqImage.personalize_url(button.image, _this.appState.get('currentUser.protected_image_token'), _this.appState.get('referenced_user.preferences.skin'), button.no_skin));
            }
            emberSet(button, 'on_same_board', emberGet(button, 'steps') === 0);
  
            if(LingoLinq.remote_url(button.image)) {
              emberSet(button, 'original_image', button.image);
              word_suggestions.fallback_url().then(function(url) {
                emberSet(button, 'fallback_image', url);
              });
              var promise = _this.persistence.find_url(button.image, 'image').then(function(data_uri) {
                emberSet(button, 'image', data_uri);
              }, function() { });
              image_lookup_promises.push(promise);
              promise.then(null, function() { return RSVP.resolve() });
            }
          }
        });
      });
      return RSVP.all_wait(image_lookup_promises).then(function() {
        return combos;
      });
    });

    return image_lookups;
  },
  find_routes: function(words, locale, from_board_id, user) {
    var _this = this;
    var allow_inflections = !!(user && user.get('preferences.inflections_overlay'));
    var all_buttons_enabled = _this.stashes.get('all_buttons_enabled');

    var res = _this.board_map([_this]);
    var buttons = res.all_buttons || [];
    var map = res.map;
    var full = (words || []).join(' ').toLowerCase();
    if(from_board_id && from_board_id != _this.get('global_id')) {
      // re-depthify all the buttons based on the starting board
      buttons = _this.redepth(from_board_id);
    }

    var words_hash = {};
    var missing_words = {};
    var found_words = {};
    words.forEach(function(s, idx) { 
      words_hash[s.toLowerCase()] = idx + 1; 
      missing_words[s.toLowerCase()] = true; 
    });
    var find_spoken_buttons = new RSVP.Promise(function(resolve, reject) {
      var list = [];
      var matches = function(str) {
        var str_lower = str.toLowerCase().replace(/\s+/g, ' ');
        if(str.match(/\s/)) {
          if(full.indexOf(str_lower) != -1) {
            var parts = str_lower.split(/\s+/);
            var found = false;
            words.forEach(function(s, idx) {
              var slice = words.slice(idx, idx + parts.length);
              if(found == false && slice.join(' ') == str_lower) {
                slice.forEach(function(s) {
                  delete missing_words[s.toLowerCase()];
                });
                found = idx + 1;
              }
            });  
            return found || false;
          } else {
            return false;
          }
        } else {
          delete missing_words[str_lower];
          return words_hash[str_lower] || false;
        }
      };
      buttons.forEach(function(button) {
        var voc = button.vocalization;
        var lbl = button.label;
        if(button.tr && button.tr[locale]) {
          voc = button.tr[locale][1];
          lbl = button.tr[locale][0];
        }
        var matching = false;
        if(voc && !voc.match(/^:/)) {
          matching = matches(voc.toLowerCase());
        } else if(lbl) {
          matching = matches(lbl.toLowerCase());
        }
        if(allow_inflections && matching !== false) {
          var infl = (button.infl || {})[locale] || [];
          infl.forEach(function(s) { 
            if(!matching && matches(s)) {
              matching = matches(s);
            }
          });
        }
        if(matching !== false) { 
          if((!button.linked_board_id || button.link_disabled) && (!button.hidden || all_buttons_enabled)) {
            var str = ((voc && !voc.match(/^:/) ? voc : lbl) || '').toLowerCase();
            found_words[str] = found_words[str] || [];
            var button = $.extend({}, button);
            button.loc = matching;
            button.str = str;
            found_words[str].push(button);
            list.push(button); 
          }
        }
      });
      return resolve(list.slice().sort(function(a, b) { var x = emberGet(a, 'loc'), y = emberGet(b, 'loc'); return x < y ? -1 : (x > y ? 1 : 0); }));
    });

    var downs = {};
    var find_upstreams = find_spoken_buttons.then(function(found_buttons) {
      var repeat = true;
      var links = [];
      var reachable_board_ids = {};
      found_buttons.forEach(function(b) { reachable_board_ids[b.board_id] = true; });
      var linked_buttons = [];
      buttons.forEach(function(button) {
        if(button.linked_board_id && !button.link_disabled && (!button.hidden || all_buttons_enabled)) {
          linked_buttons.push($.extend({}, button));
          downs[button.board_id] = downs[button.board_id] || [];
          downs[button.board_id].push(button);
        }
      });
      while(repeat) {
        repeat = false;
        linked_buttons.forEach(function(button) {
          if(reachable_board_ids[button.linked_board_id]) {
            if(!button.added) {
              button.added = true;
              links.push(button);
            }
            if(!reachable_board_ids[button.board_id]) {
              repeat = true;
              reachable_board_ids[button.board_id] = true;
            }
          }
        });
      }
      return {found: found_buttons, links: links};
    });
    var sort_buttons = find_upstreams.then(function(sets) {
      var matches = sets.found.concat(sets.links);
      var hash = {};
      buttons.forEach(function(button) {
        hash[button.board_id] = hash[button.board_id] ||  [];
      });
      matches.forEach(function(button) {
        hash[button.board_id] = hash[button.board_id] ||  [];
        hash[button.board_id].push(button);
      })
      hash['missing'] = [];
      hash['found'] = [];
      var already = {};
      var found_strings = {};
      var board_id_votes = {};
      sets.found.forEach(function(btn) {
        board_id_votes[btn.board_id] = (board_id_votes[btn.board_id] || 0) + 1;
      });
      sets.found.forEach(function(btn) {
        var word = btn.str.toLowerCase();
        if(!already[word]) {
          already[word] = true;
        }
        var min_steps = null;
        var max_votes = 0;
        var best = null;
        var all_steps = [];
        (found_words[word] || []).forEach(function(btn) {
          var votes = board_id_votes[btn.board_id] || 0;
          var steps = _this.button_steps(from_board_id, btn.board_id, map, from_board_id, null);
          all_steps.push(steps);
          var do_update = false;
          if(min_steps == null) {
            do_update = true;
          } else if(votes > max_votes && steps.steps < min_steps + 2) {
            do_update = true;
          } else if(votes >= max_votes && steps.steps < min_steps + 2) {
          } else if(votes == max_votes && steps.steps < min_steps) {
            do_update = true;
          } else if(steps.steps < min_steps && votes > max_votes - (min_steps - steps.steps)) {
            do_update = true;
          }
          if(do_update) {
            min_steps = steps.steps;
            max_votes = votes;
            best = btn;
            best.sequence = steps;
          }
        });
        if(best) {
          [best].concat(best.sequence.buttons).forEach(function(btn) {
            emberSet(btn, 'focus_image', btn.image);
            if(btn.image) {
              _this.persistence.find_url(btn.image, 'image').then(function(data_uri) {
                emberSet(btn, 'focus_image', data_uri);
              }, function() { });
            }
          });
          if(!found_strings[word]) {
            found_strings[word] = true;
            hash['found'].push(best);
          }
        }
      });
      words.forEach(function(word) {
        if(already[word.toLowerCase()]) {
          return;
        }
        if(missing_words[word.toLowerCase()]) {
          hash['missing'].push(word.toLowerCase());
          already[word.toLowerCase()] = true;
        }
      });
      return hash;
    });
    return sort_buttons;
  },
  find_buttons: function(str, from_board_id, user, include_home_and_sidebar) {
    var matching_buttons = [];

    if(str.length === 0) { return RSVP.resolve([]); }
    var images = LingoLinq.store.peekAll('image');
    var _this = this;

    var traverse_buttons = new RSVP.Promise(function(traverse_resolve, traverse_reject) {
      var re = new RegExp("\\b" + str, 'i');
      var all_buttons_enabled = _this.stashes.get('all_buttons_enabled');
      var buttons = _this.get('buttons') || [];
      if(from_board_id && from_board_id != _this.get('global_id')) {
        // re-depthify all the buttons based on the starting board
        buttons = _this.redepth(from_board_id);
      }
  
      buttons.forEach(function(button, idx) {
        // TODO: optionally show buttons on link-disabled boards
        // TODO: include link board where add_vocalization=true
        if(!button.hidden || all_buttons_enabled) {
          var match_level = (button.label && button.label.match(re) && 3);
          match_level = match_level || (button.vocalization && button.vocalization.match(re) && 2);
          match_level = match_level || (button.label && word_suggestions.edit_distance(str, button.label) < Math.max(str.length, button.label.length) * 0.5 && 1);
          if(match_level) {
            button = $.extend({}, button, {match_level: match_level});
            button.on_this_board = (emberGet(button, 'depth') === 0);
            button.on_same_board = emberGet(button, 'on_this_board');
            button.actual_button = true;
            var path = [];
            var depth = button.depth || 0;
            var ref_button = button;
            var allow_unpreferred = false;
            var button_to_get_here = null;
            var check_for_match = function(parent_button) {
              if(!button_to_get_here && !parent_button.link_disabled && (!parent_button.hidden || all_buttons_enabled)) {
                if(parent_button.linked_board_id == ref_button.board_id && (allow_unpreferred || parent_button.preferred_link)) {
                  button_to_get_here = parent_button;
                }
              }
            };
            var find_same_button = function(b) { return b.board_id == button_to_get_here.board_id && b.id == button_to_get_here.id; };
            while(depth > 0) {
              button_to_get_here = null;
              allow_unpreferred = false;
              buttons.forEach(check_for_match);
              allow_unpreferred = true;
              buttons.forEach(check_for_match);
              if(!button_to_get_here) {
                // something bad happened
                depth = -1;
              } else {
                ref_button = button_to_get_here;
                depth = ref_button.depth;
                // check for loops, fail immediately
                if(path.find(find_same_button)) {
                  depth = -1;
                } else {
                  path.unshift(button_to_get_here);
                }
              }
              // hard limit on number of steps
              if(path.length > 15) {
                depth = -1;
              }
            }
            if(depth >= 0) {
              button.pre_buttons = path;
              matching_buttons.push(button);
            }
          }
        }
      });
      traverse_resolve();
    });

    var other_lookups = RSVP.resolve();

    var other_find_buttons = [];
    // TODO: include additional buttons if they are accessible from "home" or
    // the "sidebar" button sets.
    var home_board_id = _this.stashes.get('temporary_root_board_state.id') || _this.stashes.get('root_board_state.id') || (user && user.get('preferences.home_board.id'));

    if(include_home_and_sidebar && home_board_id) {
      other_lookups = new RSVP.Promise(function(lookup_resolve, lookup_reject) {
        var root_button_set_lookups = [];
        var button_sets = [];

        var lookup = function(key, home_lock, is_home) {
          if(!key) { return; }
          var button_set = button_set_cache[key];
          if(button_set && button_set.isDestroyed) {
            delete button_set_cache[key];
            button_set = null;
          }
          if(!button_set) {
            button_set = LingoLinq.store.peekRecord('buttonset', key);
          }
          var add_button_set = function(bs) {
            bs.set('home_lock_set', home_lock);
            button_sets.push({button_set: bs, is_home: !!is_home});
            button_set_cache[key] = bs;
          };
          if(button_set && !button_set.isDestroyed) {
            add_button_set(button_set);
          } else if(key) {
            console.log("extra load!");
            root_button_set_lookups.push(LingoLinq.Buttonset.load_button_set(key).then(function(loaded) {
              add_button_set(loaded);
            }, function() { return RSVP.resolve(); }));
          }
        };
        if(home_board_id) {
          lookup(home_board_id, undefined, true);
        }
        (_this.appState.get('sidebar_boards') || []).forEach(function(brd) {
          lookup(brd.id, brd.home_lock, false);
        });
        console.log("waiting on", root_button_set_lookups.length);
        RSVP.all_wait(root_button_set_lookups).then(function() {
          button_sets = Utils.uniq(button_sets, function(entry) { return entry.button_set.get('id'); });
          button_sets.forEach(function(entry) {
            var button_set = entry.button_set;
            var is_home = entry.is_home;
            if(button_set) {
              var promise = button_set.find_buttons(str).then(function(buttons) {
                buttons.forEach(function(button) {
                  button.meta_link = true;
                  button.on_this_board = false;
                  button.pre_buttons.unshift({
                    'id': -1,
                    'pre': is_home ? 'home' : 'sidebar',
                    'board_id': is_home ? 'home' : 'sidebar',
                    'board_key': is_home ? 'home' : 'sidebar',
                    'linked_board_id': button_set.get('global_id'),
                    'linked_board_key': button_set.get('key'),
                    'home_lock': button_set.get('home_lock_set'),
                    'label': is_home ? i18n.t('home', "Home") : i18n.t('sidebar_board', "Sidebar, %{board_name}", {hash: {board_name: button_set.get('name')}})
                  });
                  matching_buttons.push(button);
                });
              });
              other_find_buttons.push(promise);
            }
          });
          lookup_resolve();  
        }, function() {
          lookup_reject();
        });
      });
    }

    var lookups_ready = traverse_buttons.then(function() {
      return other_lookups;
    })

    var other_buttons = lookups_ready.then(function() {
      return RSVP.all_wait(other_find_buttons);
    });

    var sort_results = other_buttons.then(function() {
      matching_buttons = matching_buttons.sort(function(a, b) {
        var a_on_board = a.on_this_board ? 0 : 1;
        var b_on_board = b.on_this_board ? 0 : 1;
        if(a_on_board > b_on_board) {
          return 1;
        } else if(a_on_board < b_on_board) {
          return -1;
        } else {
          if(a.match_level > b.match_level) {
            return -1;
          } else if(a.match_level < b.match_level) {
            return 1;
          } else {
            if(a.label.toLowerCase() > b.label.toLowerCase()) {
              return 1;
            } else if(a.label.toLowerCase() < b.label.toLowerCase()) {
              return -1;
            } else {
              return ((a.pre_buttons || []).length) - ((b.pre_buttons || []).length);
            }
          }
        }
      });
      matching_buttons = Utils.uniq(matching_buttons, function(b) { return (b.id || b.label) + "::" + b.board_id; });
      matching_buttons = matching_buttons.slice(0, 50);
    });
    var image_lookups = sort_results.then(function() {
      var image_lookup_promises = [];
      matching_buttons.forEach(function(button) {
        image_lookup_promises.push(LingoLinq.Buttonset.fix_image(button, images));
      });
      return RSVP.all_wait(image_lookup_promises);
    });


    return image_lookups.then(function() {
      return matching_buttons;
    });
  }
});

LingoLinq.Buttonset.fix_image = function(button, images) {
  if(button.image && LingoLinqImage.personalize_url) {
    button.image = LingoLinqImage.personalize_url(button.image, app_state.get('currentUser.protected_image_token'), app_state.get('referenced_user.preferences.skin'), button.no_skin);
  }
  var image = images.find(function(img) { return img.get('id') === button.image_id; });
  /* An image record can sit in the store WITHOUT being materialized — peekAll surfaces records
     created by a relationship or still in flight — and `best_url` is
     `data_url || personalized_url || ""` (models/image.js:129-131), so such a record yields ''.
     Assigning that OVERWRITES the perfectly good url the server already put on the button, and
     the stamp below then turns the empty string into images/blank.gif: a 1x1 OPAQUE WHITE gif.
     So a button whose symbol was fine lost it to an unmaterialized record.
     utils/button.js:576 already refuses this exact record shape; this call site was the outlier.
     Only `!best_url` is tested — that is the whole mechanism. button.js also checks `isLoaded`,
     but a record that is not loaded yet but DOES carry a usable best_url should still be used,
     and discarding it here would send the button to blank.gif for no reason. */
  if(image && !image.get('best_url')) { image = null; }
  if(image) {
    button.image = image.get('best_url');
    button.image_license = image.get('license');
    button.hc = image.get('hc');
  }
  emberSet(button, 'image', emberGet(button, 'image') || templateHelpers.path('images/blank.gif'));

  emberSet(button, 'current_depth', (button.pre_buttons || []).length);
  if(LingoLinq.remote_url(button.image)) {
    word_suggestions.fallback_url().then(function(url) {
      emberSet(button, 'fallback_image', url);
    });
    emberSet(button, 'original_image', button.image);
    var promise = persistence.find_url(button.image, 'image').then(function(data_uri) {
      emberSet(button, 'image', data_uri);
    }, function() { });
    promise.then(null, function() { });
    return promise;
  }
  return RSVP.resolve();
};

/* A stored button-set file can hold picture addresses on the raw storage-bucket host, which
   does not load where the bucket blocks public reads, and which offline sync never caches
   (sync stores board pictures under the CDN address the board JSON serves). The server sends
   the bucket-to-CDN prefixes it uses itself (image_url_map, from Uploader.fronted_url_map).
   Only an exact prefix match is rewritten; any other address, and anything that is not a
   string, is returned unchanged. Changed buttons are copies, so a cached file is never edited. */
LingoLinq.Buttonset.front_image_urls = function(buttons, map) {
  if(!Array.isArray(buttons) || !Array.isArray(map) || map.length === 0) { return buttons; }
  return buttons.map(function(button) {
    var url = button && button.image;
    if(typeof url !== 'string') { return button; }
    for(var idx = 0; idx < map.length; idx++) {
      var pair = map[idx];
      if(Array.isArray(pair) && typeof pair[0] === 'string' && pair[0].length > 0 && typeof pair[1] === 'string' && url.indexOf(pair[0]) === 0) {
        return Object.assign({}, button, {image: pair[1] + url.substring(pair[0].length)});
      }
    }
    return button;
  });
};
LingoLinq.Buttonset.build_requests = {};
LingoLinq.Buttonset.load_button_set = function(id, force, full_set_revision, skipEmberRecordReload) {
  // use promises to make this call idempotent
  if(!id) { return RSVP.reject({error: 'missing button set id'}); }
  id = id.toString();
  LingoLinq.Buttonset.pending_promises = LingoLinq.Buttonset.pending_promises || {};
  if(force) { delete LingoLinq.Buttonset.pending_promises[id]; }
  var promise = LingoLinq.Buttonset.pending_promises[id];
  if(promise) { return promise; }
  if((id.match(/^b/) || id.match(/^i/)) && !is_server_board(id)) {
    return RSVP.reject();
  }

  var button_sets = LingoLinq.store.peekAll('buttonset');
  // peekAll can surface empty/unmaterialized records (e.g. during prefetch/
  // word-prediction warming), so guard each entry — same defense already used at
  // board.js#load_button_set and word_suggestions#button_sets_for_board_ids.
  var found = LingoLinq.store.peekRecord('buttonset', id) || button_sets.find(function(bs) {
    return bs && bs.get && bs.get('key') == id;
  });
  if(!found) {
    button_sets.forEach(function(bs) {
      if(!bs || !bs.get) { return; }
      // TODO: check board keys in addition to board ids
      if((bs.get('board_ids') || []).indexOf(id) != -1 || bs.get('key') == id) {
        if(bs.get('fresh') || !found) {
          found = bs;
        }
      }
    });
  }
  if(found && !force) {
    var board = LingoLinq.store.peekRecord('board', found.get('id'));
    if(!board || board.get('full_set_revision') == found.get('full_set_revision')) {
      if((found.get('buttons') && found.get('buttons').length) || found.get('root_url')) {
        // Must return load_buttons' promise — resolving found immediately races callers
        // (e.g. board.load_button_set skipEmberRecordReload) that chain another load_buttons.
        return found.load_buttons(force).then(function() { return found; });
      }
    }
  }
  var generate = function(id) {
    return new RSVP.Promise(function(resolve, reject) {
      persistence.ajax('/api/v1/buttonsets/' + id + '/generate', {
        type: 'POST',
        data: { }
      }).then(function(data) {
        var found_url = function(url) {
          LingoLinq.store.findRecord('buttonset', id).then(function(button_set) {
            var reload = RSVP.resolve();
            if(!button_set.get('root_url') || button_set.get('root_url') != url) {
              force = true;
              if(!skipEmberRecordReload) {
                reload = button_set.reload().then(null, function() { return RSVP.resolve(); });
              }
            }
            reload.then(function() {
              // Apply after reload: API payloads for remote buttonsets omit inline buttons
              // and may not include root_url until url_for catches up; generate already has the URL.
              if(url && (!button_set.get('root_url') || button_set.get('root_url') != url)) {
                button_set.set('root_url', url);
              }
              button_set.load_buttons(true).then(function() {
                resolve(button_set);
              }, function(err) {
                reject(err); 
              });
            });
          }, function(err) {
            reject({error: 'error while retrieving generated button set'});
          });
        };
        if(data.exists && data.url) {
          found_url(data.url); 
        } else if(!data.progress || !data.progress.status_url) {
          reject({error: 'generate response missing progress'});
        } else {
          progress_tracker.track(data.progress, function(event) {
            try {
              if(event.status == 'errored') {
                reject({error: 'error while generating button set'});
              } else if(event.status == 'finished' || event.finished_at) {
                var res = event.result;
                if(typeof res === 'string') {
                  try { res = JSON.parse(res) || {}; } catch(e) { }
                }
                var resultUrl = res && (res.url || res['url']);
                if(resultUrl) {
                  found_url(resultUrl);
                } else {
                  reject({error: 'progress finished without button set url', result: res});
                }
              }
            } catch(e) {
              reject({error: "exception tracking progress", details: e});
            }
          });  
        }
      }, function(err) {
        reject({error: "button set missing and could not be generated"});
      });
    });
  }

  var res = LingoLinq.store.findRecord('buttonset', id).then(function(button_set) {
    var reload = RSVP.resolve(button_set);
    // Force a reload if the revisions don't match
    var wrong_revision = full_set_revision && button_set.get('full_set_revision') != full_set_revision;
    // try to reload before checking for root_url 
    // to ensure we have the freshest result
    if(!skipEmberRecordReload && persistence.get('online') && (!button_set.get('fresh') || force || wrong_revision)) {
      reload = button_set.reload().then(null, function(err) {
        return RSVP.resolve(button_set) 
      });
    }
    var prior_root_url = button_set.get('root_url');
    return reload.then(function(button_set) {
      if(prior_root_url && !button_set.get('root_url')) {
        button_set.set('root_url', prior_root_url);
      }
      if(!button_set.get('root_url') && button_set.get('remote_enabled')) {
        // if root_url not available for the user, try to build one
        return generate(id);
      } else if((button_set.get('buttons') && button_set.get('buttons').length) || button_set.get('root_url')) {
        // otherwise you should be good to go
        return button_set.load_buttons(force);
      } else {
        return generate(id);
      }
    });
  }, function(err) {
    // if not found error, it may need to be regenerated
    if(err.error && err.error.error) {
      err = err.error;
    }
    // Check for 404/Record not found errors in various formats
    var isNotFound = false;
    var errorId = id; // Use the requested id as fallback
    
    // Check different error formats
    if(err.error == 'Record not found' || err.result == 'Record not found') {
      isNotFound = true;
      errorId = err.id || id;
    } else if(err.fakeXHR && err.fakeXHR.status === 404) {
      isNotFound = true;
      if(err.fakeXHR.responseJSON && err.fakeXHR.responseJSON.id) {
        errorId = err.fakeXHR.responseJSON.id;
      }
    } else if(err.errors && err.errors[0] && err.errors[0].status === 404) {
      isNotFound = true;
      if(err.errors[0].id) {
        errorId = err.errors[0].id;
      }
    }
    
    // If it's a 404 and the id is a global_id (starts with digits), try to generate
    if(isNotFound && errorId && errorId.match(/^\d/)) {
      return generate(errorId);
    }
    // A board loaded by key (a new account's sidebar copies, #1641): ask for the build, but answer now. Word
    // prediction loads every sidebar set before it suggests anything (utils/word_suggestions.js,
    // load_vocabulary_button_sets), so waiting for the server's queue here would hold the suggestions back.
    if(isNotFound && is_server_board(id)) {
      request_build(id, generate);
    }
    if(found) {
      return found.load_buttons(force).then(function() { return found; });
    } else {
      return RSVP.reject(err);
    }
  });
  LingoLinq.Buttonset.pending_promises[id] = res;
  // Backstop for a load that never settles. A native timer, cleared on settle: as a run-loop
  // timer it held every settled() (each `await visit`) for the full 30s after a load finished.
  var backstop = null;
  res.then(function() { clearTimeout(backstop); delete LingoLinq.Buttonset.pending_promises[id]; }, function() { clearTimeout(backstop); delete LingoLinq.Buttonset.pending_promises[id]; });
  backstop = setTimeout(function() {
    if(LingoLinq.Buttonset.pending_promises[id] == res) {
      delete LingoLinq.Buttonset.pending_promises[id];
    }
  }, 30000);
  return res;
};

LingoLinq.Buttonset.clear_button_set_cache = function() {
  button_set_cache = {};
};

export default LingoLinq.Buttonset;
