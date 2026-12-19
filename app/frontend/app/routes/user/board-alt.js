import Route from '@ember/routing/route';
import RSVP from 'rsvp';
import { set as emberSet } from '@ember/object';
import LingoLinq from '../../app';
import { later as runLater } from '@ember/runloop';
import { inject as service } from '@ember/service';
import boardDetailCache from '../../utils/board_detail_cache';

export default Route.extend({
  store: service('store'),
  stashes: service('stashes'),
  appState: service('app-state'),
  templateName: 'board',
  controllerName: 'board',
  model: function(params, transition) {
    var _this = this;
    var parentParams = this.paramsFor('user');
    var user_id = parentParams && parentParams.user_id;
    var boardname = params && params.boardname;
    if (!user_id || !boardname) {
      var res = LingoLinq.store.createRecord('board', { id: 'bad', key: (user_id || '') + '/' + (boardname || '') });
      res.set('lookup_key', (user_id || '') + '/' + (boardname || ''));
      res.set('error', { never_existed: true });
      return RSVP.resolve(res);
    }
    var key = user_id + '/' + boardname; var before = check_before_serving(boardDetailCache, _this.appState.get('currentUser'), !!boardDetailCache.peek(key), { key: key, transition: transition }); // up to 1 s for a new revisions answer, only on arriving from outside the board pages with an older cached copy; else in the background (utils/board_freshness.js)
    var find_board = function(allow_retry) {
      var params_key = key;
      if (_this.appState.get('referenced_user.preferences.home_board.key') == params_key) {
        params_key = _this.appState.get('referenced_user.preferences.home_board.id') || key;
      } else if (_this.appState.get('referenced_board.key') == params_key) {
        params_key = _this.appState.get('referenced_board.id') || key;
      }
      var lookupKey = params_key;
      if (params_key && params_key.indexOf('/') !== -1) {
        var lastSegment = params_key.split('/').pop();
        if (lastSegment && lastSegment.match(/^\d+_\d+/)) {
          lookupKey = lastSegment;
        }
      }
      // Cache-first: reuse JSON prefetched by board-detail / session
      // prefetch so classic view skips a network roundtrip when possible.
      var raw_by_key = boardDetailCache.serve_cached(key), served_key = raw_by_key ? key : lookupKey, raw_cached = raw_by_key || boardDetailCache.serve_cached(lookupKey); // the session copy at any age, checked in the background when old
      if (raw_cached) {
        try {
          var from_cache = _this.store.normalize('board', JSON.parse(JSON.stringify(raw_cached)));
          var cache_record = _this.store.push(from_cache);
          if (cache_record && !cache_record.get('should_reload')) {
            try {
              emberSet(cache_record, 'lookup_key', key);
            } catch (e) {
              runLater(function() {
                if (cache_record && !cache_record.get('isDestroyed') && !cache_record.get('isDestroying')) {
                  try { emberSet(cache_record, 'lookup_key', key); } catch (e2) { }
                }
              }, 100);
            }
            var warmKey = boardDetailCache.is_root_only(key) ? key : lookupKey; mark_copy(cache_record, boardDetailCache.copy_is_old(served_key)); // an old copy opens for speaking only (utils/old_copy_gate.js)
            boardDetailCache.warm_full_tree_if_root_only(warmKey);
            return _this.revoked_or(cache_record, key);
          }
        } catch (e) { /* fall through to identity-map peek / findRecord */ }
      }
      var cached = _this.store.peekAll('board').find(function(b) {
        if (!b) { return false; }
        var bKey = String(b.get('key'));
        var bId = String(b.get('id'));
        return bKey === String(key) || bId === String(key) || bKey === String(lookupKey) || bId === String(lookupKey);
      });
      if (cached) {
        var data = cached;
        try {
          emberSet(data, 'lookup_key', key);
        } catch (e) {
          runLater(function() {
            if (data && !data.get('isDestroyed') && !data.get('isDestroying')) {
              try { emberSet(data, 'lookup_key', key); } catch (e2) { }
            }
          }, 100);
        }
        return _this.revoked_or(data, key);
      }
      var obj = _this.store.findRecord('board', lookupKey);
      return obj.then(function(data) {
        if (data) {
          try {
            emberSet(data, 'lookup_key', key);
          } catch (e) {
            runLater(function() {
              if (data && !data.get('isDestroyed') && !data.get('isDestroying')) {
                try { emberSet(data, 'lookup_key', key); } catch (e2) { }
              }
            }, 100);
          }
        }
        return _this.revoked_or(data, key);
      }, function(err) {
        var error = err;
        if (err && err.errors) {
          error = err.errors[0];
        }
        if (error.status != '404' && allow_retry) {
          return find_board(false);
        } else {
          var res = LingoLinq.store.createRecord('board', { id: 'bad', key: key });
          res.set('lookup_key', key);
          res.set('error', error);
          _this.set('error_record', res);
          return RSVP.resolve(res);
        }
      });
    };
    // Entering a top board holds the page until its whole set is cached (utils/board_set_entry.js); a board-to-board
    // hop and an error page do not wait.
    return (before ? before.then(function() { return find_board(true); }) : find_board(true)).then(function(record) { // before is null when there is no wait
      if (!record || !record.get || record.get('id') === 'bad' || !is_set_entry(transition)) { return record; }
      // The server gave no answer (an owner found on the device, as revoked_or reads it below): do not load a set over it.
      if (!(_this.persistence && _this.persistence.get('online')) || getOwner(_this).lookup('route:user').get('owner_stand_in')) { return record; }
      return wait_for_set(boardDetailCache, record.get('key') || key).then(function() { return record; });
    });
  },
  // Offline with nothing to show, and the server did not refuse it: never a dead end.
  session: service('session'),
  router: service('router'),
  afterModel: function(model) {
    var error = model && model.get && model.get('id') === 'bad' && model.get('error');
    if(!error || error.unauthorized || error.revoked || !this.session.get('access_token')) { return; }
    if(this.persistence.get('online') === false || no_connection(error)) {
      return leave_unsaved_board(this.router, this.appState, this.persistence, boardDetailCache, model.get('key'));
    }
  },
  // While a board is on screen, watch for a newer version of it and redraw it at a quiet moment (stage E,
  // utils/board_freshness.js); stopped on leaving the page.
  activate: function() {
    this._super(...arguments);
    var _this = this;
    if(this._stop_freshness) { this._stop_freshness(); }
    this._stop_freshness = watch_freshness({
      owner: this.appState,
      cache: boardDetailCache,
      user: function() { return _this.appState.get('currentUser'); },
      current: function() { var record = basic_board(_this.appState).record; return record ? { id: record.get('id'), key: record.get('key'), actual_id: record.get('_actual_id') } : {}; },
      refresh: function(when_quiet) { update_on_screen(_this.appState, when_quiet, _this.store); }
    });
  },
  deactivate: function(transition) {
    this._super(...arguments);
    if(this._stop_freshness) { this._stop_freshness(); this._stop_freshness = null; }
    /* A Basic trial ends when its board page is left, however it is left (#1032): folder hops stay on this route, and
       the trial bar's own buttons clear it before leaving. A record that survived would count a later, unrelated board
       as still in the trial (utils/board_picker_landing.js#basic_try_for) and hide its "Set as Home". Modern does the
       same on its page (routes/user/board-detail.js#resetController), and like it keeps the trial through a loading
       page should Basic ever get one (no user.board-alt_loading exists today), since a slow folder hop would pass it. */
    if(!(transition && transition.to && transition.to.name === 'user.board-alt_loading')) { clear_basic_try(this.appState); }
  },
  willDestroy: function() {
    if(this._stop_freshness) { this._stop_freshness(); this._stop_freshness = null; }
    this._super(...arguments);
  },
  serialize: function(model) {
    var boardname;
    if (model && typeof model.get === 'function') {
      var key = model.get('key');
      if (key == null || key.indexOf('/') === -1) { boardname = ''; } else { boardname = key.split('/').slice(1).join('/'); }
    } else if (typeof model === 'string') {
      boardname = model;
    } else {
      boardname = (model && model.key) ? model.key.split('/').slice(1).join('/') : '';
    }
    return { boardname: boardname };
  },
  persistence: service('persistence'),
  // Offline, a board whose local copy is marked as no longer viewable by any
  // synced user resolves as the unavailable-board record (the same panel the
  // legacy board route shows, templates/board.hbs), never as the stale copy.
  // utils/board_revocation.js#blocks_view_route decides; it never blocks online.
  revoked_or: function(data, key) {
    var _this = this;
    // An owner found on the device means the server gave no answer, whatever `online` says.
    var online = !!(this.persistence && this.persistence.get('online')) && !getOwner(this).lookup('route:user').get('owner_stand_in');
    return boardRevocation.blocks_view_route(data, this.appState, online).then(function(blocked) {
      if(blocked) { return boardRevocation.unavailable_record(_this, key); }
      if(online) { return data; }
      // The board's tiles read url_cache as they render, as the Modern grid does.
      return within(load_copy_images(_this.persistence, { image_urls: data.get('image_urls') }), DEVICE_READ_WAIT_MS).then(function() { return data; });
    });
  },
  actions: {
    re_transition: function() {
      if (this.get('error_record')) {
        this.set('error_record.retrying', true);
      }
      this.refresh();
    },
  }
});
// Placed last so the import does not shift the ESLint baseline rows above. Imports are hoisted.
import boardRevocation from '../../utils/board_revocation';
import { DEVICE_READ_WAIT_MS, leave_unsaved_board, load_copy_images, within } from '../../utils/board_device_copy';
import { no_connection } from '../../utils/board_owner';
import { getOwner } from '@ember/application';
import { is_set_entry, wait_for_set } from '../../utils/board_set_entry'; // last, so the lint baseline rows above keep their lines
import { basic_board, mark_copy, update_on_screen } from '../../utils/old_copy_gate'; // last, so the lint baseline rows above keep their lines
import { check_before_serving, watch as watch_freshness } from '../../utils/board_freshness'; // last, like the imports above
import { clear_basic_try } from '../../utils/board_picker_landing'; // last, like the imports above
