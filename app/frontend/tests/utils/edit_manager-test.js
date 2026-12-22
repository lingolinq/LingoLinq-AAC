import {
  describe,
  it,
  expect,
  beforeEach,
  afterEach,
  waitsFor,
  runs,
  stub,
  xit
} from 'frontend/tests/helpers/jasmine';
import { queryLog, persistenceTarget, boardModelStub } from 'frontend/tests/helpers/ember_helper';
import RSVP from 'rsvp';
import { cancel_pending_media, when_media_settled, reset_pending_media, begin_pending_media, finish_pending_media } from '../../utils/pending_media';
import { begin_dialog_edit, end_dialog_edit, settle_dialog_edit } from '../../utils/dialog_edit';
import { record_level_form_basis } from '../../utils/level_form';
import editManager from '../../utils/edit_manager';
import Button from '../../utils/button';
import app_state from '../../utils/app_state';
import modal from '../../utils/modal';
import stashes from '../../utils/_stashes';
import contentGrabbers from '../../utils/content_grabbers';
import persistence from '../../utils/persistence';
import boardDetailCache from '../../utils/board_detail_cache';
import progress_tracker from '../../utils/progress_tracker';
import LingoLinq from '../../app';
import EmberObject, { observer, set as emberSet, computed, defineProperty } from '@ember/object';
import { later } from '@ember/runloop';
import $ from 'jquery';

import boundClasses from '../../utils/bound_classes';
import i18n from '../../utils/i18n';

var testBoardDom = null;

function wireTestAppStateController(boardRef) {
  var controllerStub = EmberObject.create({
    current_mode: 'edit',
    send: function(action) {
      boardRef.sent_messages.push(action);
    },
    highlight_button: function() {
      boardRef.sent_messages.push('highlight_button');
    },
    toggleMode: function(val) {
      this._toggleModeVal = val;
    }
  });
  stub(app_state, 'controller', controllerStub);
  if (LingoLinq.appState && typeof LingoLinq.appState.set === 'function' && !LingoLinq.appState.isDestroyed) {
    LingoLinq.appState.set('controller', controllerStub);
  }
  return controllerStub;
}

function ensureTestBoardDom(boardId) {
  boardId = boardId || 'test-board-1';
  if (typeof document === 'undefined') {
    return;
  }
  if (testBoardDom && testBoardDom.parentNode) {
    testBoardDom.parentNode.removeChild(testBoardDom);
  }
  testBoardDom = document.createElement('div');
  testBoardDom.className = 'board';
  testBoardDom.setAttribute('data-id', boardId);
  document.body.appendChild(testBoardDom);
}

function stashesForTests() {
  if (LingoLinq.appState && LingoLinq.appState.get) {
    return LingoLinq.appState.get('stashes') || LingoLinq.appState.stashes || stashes;
  }
  return window.stashes || stashes;
}

function stubOnPersistence(method, replacement) {
  stub(persistence, method, replacement);
  var target = persistenceTarget();
  if (target && target !== persistence && typeof target[method] !== 'undefined') {
    stub(target, method, replacement);
  }
}

function stubBatchPartsOfSpeechAjax() {
  stubOnPersistence('ajax', function(url) {
    if (url === '/api/v1/search/batch_parts_of_speech') {
      return RSVP.resolve({ results: {} });
    }
  });
}

function stubBoardReload(boardId, payload) {
  queryLog.defineFixture({
    method: 'GET',
    type: 'board',
    id: boardId,
    response: RSVP.resolve(payload)
  });
}

function prepareMoveTargetBoard(boardId, options) {
  options = options || {};
  var record = LingoLinq.store.peekRecord('board', boardId);
  if (!record) {
    record = LingoLinq.store.createRecord('board', {
      id: boardId,
      key: boardId,
      grid: { order: [[null]] },
      buttons: [],
      permissions: options.permissions || {}
    });
  } else {
    record.setProperties({
      key: boardId,
      grid: { order: [[null]] },
      buttons: [],
      permissions: options.permissions || {}
    });
  }
  var clone = null;
  stub(record, 'reload', function() {
    return RSVP.resolve(record);
  });
  if (options.cloneId) {
    clone = LingoLinq.store.peekRecord('board', options.cloneId);
    if (!clone) {
      clone = LingoLinq.store.createRecord('board', {
        id: options.cloneId,
        key: options.cloneId,
        grid: { order: [[null]] },
        buttons: [],
        permissions: options.permissions || {}
      });
    }
    stub(record, 'create_copy', function() {
      return RSVP.resolve(clone);
    });
    stub(clone, 'reload', function() {
      return RSVP.resolve(clone);
    });
    stub(clone, 'save', function() {
      if (options.onSave) {
        options.onSave(clone);
      }
      return RSVP.resolve(clone);
    });
  } else {
    stub(record, 'save', function() {
      if (options.onSave) {
        options.onSave(record);
      }
      return RSVP.resolve(record);
    });
  }
  var originalFind = LingoLinq.store.findRecord.bind(LingoLinq.store);
  stub(LingoLinq.store, 'findRecord', function(type, id) {
    if (type === 'board' && id === boardId) {
      return RSVP.resolve(record);
    }
    if (options.cloneId && type === 'board' && id === options.cloneId) {
      return RSVP.resolve(clone);
    }
    return originalFind(type, id);
  });
  return record;
}

function syncAppStateSession(user, boardState) {
  if (boardState) {
    app_state.set('currentBoardState', boardState);
    if (LingoLinq.appState && typeof LingoLinq.appState.set === 'function') {
      LingoLinq.appState.set('currentBoardState', boardState);
    }
  }
  if (user) {
    app_state.set('sessionUser', user);
    if (LingoLinq.appState && typeof LingoLinq.appState.set === 'function') {
      LingoLinq.appState.set('sessionUser', user);
    }
  }
}

function enableSpeakModeForDisplayTests() {
  app_state.set('speak_mode', true);
  if (LingoLinq.appState && typeof LingoLinq.appState.set === 'function') {
    LingoLinq.appState.set('speak_mode', true);
  }
}

function prepareDisplayController(boardRef) {
  boardRef.setProperties({
    width: 800,
    height: 600,
    extra_pad: 0,
    inner_pad: 0,
    base_text_height: 16
  });
  boardRef.update_button_symbol_class = function() {};
}

function stubCopyBoardSideEffects(boardRecord) {
  stub(boardRecord, 'reload_including_all_downstream', function() {});
  stub(boardRecord, 'load_button_set', function() { return RSVP.resolve(); });
}

function setEditMode(enabled) {
  if (enabled) {
    stashesForTests().persist('current_mode', 'edit');
    var boardState = { key: 'test/board', id: 'test-board-1' };
    app_state.set('currentBoardState', boardState);
    if (LingoLinq.appState && typeof LingoLinq.appState.set === 'function') {
      LingoLinq.appState.set('currentBoardState', boardState);
      LingoLinq.appState.set('edit_mode', true);
    }
  } else {
    stashesForTests().persist('current_mode', 'default');
    if (LingoLinq.appState && typeof LingoLinq.appState.set === 'function') {
      LingoLinq.appState.set('edit_mode', false);
    }
  }
}

function setupEditBoard(boardRef, buttonGrid) {
  buttonGrid = buttonGrid || [[]];
  boardRef.set('ordered_buttons', buttonGrid);
  boundClasses.setup(true);
  editManager.setup(boardRef, LingoLinq.appState, persistenceTarget(), stashesForTests());
  return boardRef;
}

function editButton(boardRef, id, attrs) {
  attrs = Object.assign({}, attrs || {});
  if (attrs.image_id) {
    attrs.local_image_url = attrs.local_image_url || 'data:image/png;base64,test';
  }
  if (attrs.sound_id) {
    attrs.local_sound_url = attrs.local_sound_url || 'data:audio/wav;base64,test';
  }
  return Button.create(Object.assign({ id: id }, attrs));
}

function copyBoardUser(attrs) {
  var user = EmberObject.create(Object.assign({
    id: '999',
    copy_level: null,
    preferences: {}
  }, attrs || {}));
  user.save = function() { return RSVP.resolve(user); };
  return user;
}

function stubPictureSearch(handler) {
  if (typeof window !== 'undefined' && window.cg) {
    stub(window.cg, 'picture_search', handler);
  }
  if (contentGrabbers.pictureGrabber) {
    stub(contentGrabbers.pictureGrabber, 'picture_search', handler);
  }
}

function stubPictureGrabber(method, handler) {
  if (typeof window !== 'undefined' && window.cg) {
    stub(window.cg, method, handler);
  }
  if (contentGrabbers.pictureGrabber) {
    stub(contentGrabbers.pictureGrabber, method, handler);
  }
}

function prepareSaveGrid(boardRef, buttonDefs, priorButtons) {
  buttonDefs = buttonDefs || [];
  var grid = [];
  var flat = [];
  buttonDefs.forEach(function(row) {
    var gridRow = [];
    row.forEach(function(def) {
      if (def === null) {
        gridRow.push(editManager.fake_button());
      } else {
        var btn = editButton(boardRef, def.id, def);
        gridRow.push(btn);
        flat.push(btn);
      }
    });
    grid.push(gridRow);
  });
  setupEditBoard(boardRef, grid);
  boardRef.get('model').set('buttons', priorButtons || []);
  return flat;
}

function setAllReady() {
  var allReady = true;
  if(!this.get('pending_buttons')) { return; }
  this.get('pending_buttons').forEach(function(b) {
    if(b.get('content_status') != 'ready') { allReady = false; }
  });
  this.set('all_ready', allReady);
}

describe('editManager', function() {
  var board = null;

  beforeEach(function() {
    var model = boardModelStub({
      id: 'test-board-1',
      set_all_ready: observer('pending_buttons', 'pending_buttons.@each', 'pending_buttons.@each.content_status', setAllReady),
      find_content_locally: function() {
        this.set('found_content_locally', true);
        return RSVP.resolve();
      },
      translated_buttons: function() {
        return this.get('buttons');
      },
      clear_real_time_changes: function() { }
    });
    board = EmberObject.extend({
      model: model,
      redraw_if_needed: function() {
        this.redraw();
      },
      redraw: function() {
      }
    }).create({ sent_messages: [] });
    prepareDisplayController(board);
    wireTestAppStateController(board);
    ensureTestBoardDom('test-board-1');
    editManager.Button = Button;
    editManager.controller = null;
    if (LingoLinq.appState) {
      editManager.register_services(LingoLinq.appState, persistenceTarget(), stashesForTests());
    }
  });

  afterEach(function() {
    if (testBoardDom && testBoardDom.parentNode) {
      testBoardDom.parentNode.removeChild(testBoardDom);
      testBoardDom = null;
    }
    // get_edited_image / retrieve_badge leave a pending-request callback on the singleton (holding
    // that test's promise) until the editor answers; drop it so no later test's editor message can
    // resolve this test's request.
    editManager.imageEditingCallback = null;
    editManager.badgeEditingCallback = null;
  });

  describe("setup", function() {
    it("should set board on init", function() {
      editManager.setup(board);
      expect(editManager.controller).toEqual(board);
    });
    it("should reset history and counters", function() {
      editManager.setup(board);
      editManager.setProperties({
        history: [1,2,3],
        future: [1,2],
        lastChange: {a: 1},
        bogus_id_counter :12
      });
      editManager.setup(board);
      expect(editManager.get('history')).toEqual([]);
      expect(editManager.get('future')).toEqual([]);
      expect(editManager.lastChange).toEqual({});
      expect(editManager.bogus_id_counter).toEqual(0);
      expect(editManager.controller.get('noRedo')).toEqual(true);
      expect(editManager.controller.get('noUndo')).toEqual(true);
    });
  });

  describe("preview levels", function() {
    it("should ignore plain button objects that do not implement apply_level", function() {
      var applied = null;
      editManager.controller = EmberObject.create({
        ordered_buttons: [[
          {id: 'plain-button'},
          Button.create({
            id: 'ember-button',
            apply_level: function(level) {
              applied = level;
            }
          })
        ]]
      });
      stub(editManager, 'update_color_key_id', function() { });
      expect(function() {
        editManager.apply_preview_level(10);
      }).not.toThrow();
      expect(applied).toEqual(10);
    });
  });

  describe("state", function() {
    it("should create a deep copy of state on clone_state", function() {
      expect(editManager.clone_state()).toEqual(undefined);

      var button = Button.create({
        id: 1482,
        label: "ham and cheese"
      });
      board.set('ordered_buttons', [[
        button
      ]]);
      editManager.setup(board);
      var clone = editManager.clone_state();
      expect(clone.length).toEqual(1);
      expect(clone[0].length).toEqual(1);
      var clone_button = clone[0][0];
      expect(clone_button).not.toEqual(button);
      expect(clone_button.get('pending')).toEqual(false);
      expect(clone_button.get('id')).toEqual(1482);
      expect(clone_button.get('label')).toEqual('ham and cheese');
    });
    it("should strip board-detail display_as_hidden from plain speak grid cells", function() {
      board.set('ordered_buttons', [[
        { id: 1482, label: 'know', display_as_hidden: true, hidden: true }
      ]]);
      editManager.setup(board);
      var clone = editManager.clone_state();
      var clone_button = clone[0][0];
      expect(typeof clone_button.get).toEqual('function');
      expect(clone_button.get('id')).toEqual(1482);
      emberSet(clone_button, 'hidden', false);
      expect(clone_button.get('display_as_hidden')).toEqual(false);
    });
    it("should not include image and sound in deep copy, but they should be retrieved anyway", function() {
      var old = editManager.Button;
      var called = false;
      editManager.Button = Button.extend({
        findContentLocally: function() {
          called = true;
          expect(this.get('image')).toEqual(undefined);
          expect(this.get('image_id')).toEqual('9');
          this._super();
        }
      });
      editManager.Button.attributes = Button.attributes;
      LingoLinq.store.push({data: {type: 'image', id: '9', attributes: {
        id: '9',
        url: 'http://www.example.com/pic.png'
      }}});
      var button = editManager.Button.create({
        id: 1482,
        label: "ham and cheese",
        image_id: '9'
      });
      waitsFor(function() { return button.get('image'); });
      runs(function() {
        expect(button.get('image.id')).toEqual('9');
        expect(button.raw().image).toEqual(null);
        board.set('ordered_buttons', [[
          button
        ]]);
        editManager.setup(board);
        var clone = editManager.clone_state();
        expect(called).toEqual(true);
        var clone_button = clone[0][0];
        expect(clone_button).not.toEqual(button);
        expect(clone_button.get('image_id')).toEqual('9');
        editManager.Button = old;
      });
    });

    it("should allow saving the current board state", function() {
      editManager.setup(board);
      var button = Button.create({
        id: 1482,
        label: "ham and cheese"
      });
      board.set('ordered_buttons', [[
        button
      ]]);
      editManager.save_state();
      expect(editManager.get('future')).toEqual([]);
      var history = editManager.get('history');
      expect(history.length).toEqual(1);
      var state = history[0];
      expect(state.length).toEqual(1);
      expect(state[0].length).toEqual(1);
      var clone_button = state[0][0];
      expect(clone_button).not.toEqual(button);
      expect(clone_button.get('pending')).toEqual(false);
      expect(clone_button.get('id')).toEqual(1482);
      expect(clone_button.get('label')).toEqual('ham and cheese');
    });

    it("should clear future edits (redo) on state change", function() {
      editManager.setup(board);
      editManager.set('future', [{}]);
      var button = Button.create({
        id: 1482,
        label: "ham and cheese"
      });
      board.set('ordered_buttons', [[
        button
      ]]);
      editManager.save_state();
      expect(editManager.get('future')).toEqual([]);
    });

    it("should not save the same edit to history more than once", function() {
      editManager.setup(board);
      var button = Button.create({
        id: 1482,
        label: "ham and cheese"
      });
      board.set('ordered_buttons', [[
        button
      ]]);
      editManager.save_state({button_id: 1482, changes: {}});
      expect(editManager.get('history').length).toEqual(1);
      editManager.save_state({button_id: 1482, changes: {}});
      expect(editManager.get('history').length).toEqual(1);
      editManager.save_state({button_id: 1482, changes: {}});
      expect(editManager.get('history').length).toEqual(1);
      editManager.save_state({mode: 'paint', paint_id: 1234567});
      expect(editManager.get('history').length).toEqual(2);
      editManager.save_state({mode: 'paint', paint_id: 1234567});
      expect(editManager.get('history').length).toEqual(2);
      editManager.save_state({mode: 'paint', paint_id: 1234567});
      expect(editManager.get('history').length).toEqual(2);
      editManager.save_state({mode: 'paint', paint_id: 12345678});
      expect(editManager.get('history').length).toEqual(3);
      editManager.save_state({});
      expect(editManager.get('history').length).toEqual(4);
      editManager.save_state({});
      expect(editManager.get('history').length).toEqual(5);
    });
    it("should properly clear history", function() {
      editManager.setup(board);
      editManager.set('history', [{}, {}]);
      editManager.set('future', [{}, {}]);
      editManager.lastChange = {a: 1};
      editManager.clear_history();
      expect(editManager.get('history')).toEqual([]);
      expect(editManager.get('future')).toEqual([]);
      expect(editManager.lastChange).toEqual({});
    });
    it("should properly set noRedo and noUndo", function() {
      editManager.setup(board);
      expect(board.get('noRedo')).toEqual(true);
      expect(board.get('noUndo')).toEqual(true);
      editManager.set('history', [{}, {}]);
      expect(board.get('noRedo')).toEqual(true);
      expect(board.get('noUndo')).toEqual(false);
      editManager.set('future', [{}, {}]);
      expect(board.get('noRedo')).toEqual(false);
      expect(board.get('noUndo')).toEqual(false);
      editManager.set('history', []);
      expect(board.get('noRedo')).toEqual(false);
      expect(board.get('noUndo')).toEqual(true);
    });
  });

  describe("start_edit_mode", function() {
    // start_edit_mode was removed from edit_manager; mode entry is via app-state/stashes now.
    it("should not call toggleMode if long_press_edit not enabled", null);
    it("should call toggleMode if long_press_edit enabled", null);
    it("should open the pin confirmation dialog if protected", null);
  });

  describe("grid_for", function() {
    function localeAppState(label, vocalization) {
      var app = editManager.appState || LingoLinq.appState;
      if(app && typeof app.set === 'function') {
        app.set('label_locale', label);
        app.set('vocalization_locale', vocalization);
      }
    }

    it("should build overlay slots from Language-tab translations when the board hash is empty", function() {
      var button = editButton(board, 9, {
        label: 'say',
        vocalization: 'say',
        part_of_speech: 'verb',
        translations: [{
          locale: 'es',
          code: 'es',
          label: 'decir',
          inflections: ['digo', 'dices', 'dice', 'decimos', 'dicen', 'dije', 'diciendo', 'dicho']
        }]
      });
      board.set('locale', 'en');
      board.set('translations', { '9': { en: { label: 'say' }, es: { label: 'decir' } } });
      setupEditBoard(board, [[button]]);
      localeAppState('es', 'es');
      var grid = editManager.grid_for(9);
      expect(grid).not.toEqual(null);
      var byLoc = {};
      grid.forEach(function(slot) { byLoc[slot.location] = slot.label; });
      expect(byLoc.nw).toEqual('digo');
      expect(byLoc.n).toEqual('dices');
      expect(byLoc.ne).toEqual('dice');
      expect(byLoc.w).toEqual('decimos');
      expect(byLoc.e).toEqual('dicen');
      expect(byLoc.sw).toEqual('dije');
      expect(byLoc.s).toEqual('diciendo');
      expect(byLoc.se).toEqual('dicho');
      expect(byLoc.c).toEqual('decir');
    });

    it("should still use button.inflections for the current locale", function() {
      var button = editButton(board, 4, {
        label: 'walk',
        part_of_speech: 'verb',
        inflections: ['walked', 'walks', 'will walk', 'walking']
      });
      board.set('locale', 'en');
      board.set('translations', {});
      setupEditBoard(board, [[button]]);
      localeAppState('en', 'en');
      var grid = editManager.grid_for(4);
      expect(grid).not.toEqual(null);
      var byLoc = {};
      grid.forEach(function(slot) { byLoc[slot.location] = slot.label; });
      expect(byLoc.nw).toEqual('walked');
      expect(byLoc.n).toEqual('walks');
      expect(byLoc.ne).toEqual('will walk');
      expect(byLoc.w).toEqual('walking');
    });

    it("should fill empty Spanish overlay slots for hablar", function() {
      var button = editButton(board, 11, {
        label: 'hablar',
        vocalization: 'hablar',
        part_of_speech: 'verb'
      });
      board.set('locale', 'es');
      board.set('translations', {});
      if(board.get('model') && board.get('model').set) {
        board.get('model').set('locale', 'es');
        board.get('model').set('translations', {});
      }
      setupEditBoard(board, [[button]]);
      localeAppState('es', 'es');
      var grid = editManager.grid_for(11);
      expect(grid).not.toEqual(null);
      var byLoc = {};
      grid.forEach(function(slot) { byLoc[slot.location] = slot.label; });
      expect(byLoc.nw).toEqual('hablo');
      expect(byLoc.n).toEqual('hablas');
      expect(byLoc.ne).toEqual('habla');
      expect(byLoc.w).toEqual('hablamos');
      expect(byLoc.e).toEqual('hablan');
      expect(byLoc.sw).toEqual('hablé');
      expect(byLoc.s).toEqual('hablando');
      expect(byLoc.se).toEqual('hablado');
      expect(byLoc.c).toEqual('hablar');
    });

    it("should fill empty Spanish overlay slots for decir from the irregular table", function() {
      var button = editButton(board, 12, {
        label: 'decir',
        part_of_speech: 'verb'
      });
      if(board.get('model') && board.get('model').set) {
        board.get('model').set('locale', 'es');
        board.get('model').set('translations', {});
      }
      setupEditBoard(board, [[button]]);
      localeAppState('es', 'es');
      var grid = editManager.grid_for(12);
      expect(grid).not.toEqual(null);
      var byLoc = {};
      grid.forEach(function(slot) { byLoc[slot.location] = slot.label; });
      expect(byLoc.nw).toEqual('digo');
      expect(byLoc.n).toEqual('dices');
      expect(byLoc.ne).toEqual('dice');
      expect(byLoc.w).toEqual('decimos');
      expect(byLoc.e).toEqual('dicen');
      expect(byLoc.sw).toEqual('dije');
      expect(byLoc.s).toEqual('diciendo');
      expect(byLoc.se).toEqual('dicho');
    });

    it("should fill empty Spanish overlay slots for pensar from stem-change rules", function() {
      var button = editButton(board, 14, {
        label: 'pensar',
        part_of_speech: 'verb'
      });
      if(board.get('model') && board.get('model').set) {
        board.get('model').set('locale', 'es');
        board.get('model').set('translations', {});
      }
      setupEditBoard(board, [[button]]);
      localeAppState('es', 'es');
      var grid = editManager.grid_for(14);
      expect(grid).not.toEqual(null);
      var byLoc = {};
      grid.forEach(function(slot) { byLoc[slot.location] = slot.label; });
      expect(byLoc.nw).toEqual('pienso');
      expect(byLoc.n).toEqual('piensas');
      expect(byLoc.w).toEqual('pensamos');
      expect(byLoc.sw).toEqual('pensé');
      expect(byLoc.s).toEqual('pensando');
    });

    it("should fill empty Spanish overlay slots for gato as a noun", function() {
      var button = editButton(board, 15, {
        label: 'gato',
        part_of_speech: 'noun'
      });
      if(board.get('model') && board.get('model').set) {
        board.get('model').set('locale', 'es');
        board.get('model').set('translations', {});
      }
      setupEditBoard(board, [[button]]);
      localeAppState('es', 'es');
      var grid = editManager.grid_for(15);
      expect(grid).not.toEqual(null);
      var byLoc = {};
      grid.forEach(function(slot) { byLoc[slot.location] = slot.label; });
      expect(byLoc.n).toEqual('gatos');
      expect(byLoc.s).toEqual('gata');
      expect(byLoc.e).toEqual('gatas');
      expect(byLoc.nw).toEqual('no gato');
    });

    it("should fill empty Spanish overlay slots for rojo as an adjective", function() {
      var button = editButton(board, 16, {
        label: 'rojo',
        part_of_speech: 'adjective'
      });
      if(board.get('model') && board.get('model').set) {
        board.get('model').set('locale', 'es');
        board.get('model').set('translations', {});
      }
      setupEditBoard(board, [[button]]);
      localeAppState('es', 'es');
      var grid = editManager.grid_for(16);
      expect(grid).not.toEqual(null);
      var byLoc = {};
      grid.forEach(function(slot) { byLoc[slot.location] = slot.label; });
      expect(byLoc.n).toEqual('rojos');
      expect(byLoc.s).toEqual('roja');
      expect(byLoc.ne).toEqual('más rojo');
      expect(byLoc.e).toEqual('rojísimo');
    });

    it("should not conjugate a Spanish noun as a verb", function() {
      var button = editButton(board, 13, {
        label: 'lugar',
        part_of_speech: 'noun'
      });
      if(board.get('model') && board.get('model').set) {
        board.get('model').set('locale', 'es');
        board.get('model').set('translations', {});
      }
      setupEditBoard(board, [[button]]);
      localeAppState('es', 'es');
      var grid = editManager.grid_for(13);
      expect(grid).not.toEqual(null);
      var byLoc = {};
      grid.forEach(function(slot) { byLoc[slot.location] = slot.label; });
      expect(byLoc.n).toEqual('lugares');
      expect(byLoc.nw).toEqual('no lugar');
      expect(byLoc.ne).toEqual(undefined);
    });

    it("should fill empty Spanish overlay slots for yo as a pronoun", function() {
      var button = editButton(board, 17, {
        label: 'yo',
        part_of_speech: 'pronoun'
      });
      if(board.get('model') && board.get('model').set) {
        board.get('model').set('locale', 'es');
        board.get('model').set('translations', {});
      }
      setupEditBoard(board, [[button]]);
      localeAppState('es', 'es');
      var grid = editManager.grid_for(17);
      expect(grid).not.toEqual(null);
      var byLoc = {};
      grid.forEach(function(slot) { byLoc[slot.location] = slot.label; });
      expect(byLoc.c).toEqual('yo');
      expect(byLoc.n).toEqual('me');
      expect(byLoc.w).toEqual('mi');
      expect(byLoc.e).toEqual('mí');
      expect(byLoc.s).toEqual('mío');
      expect(byLoc.ne).toEqual('conmigo');
      expect(byLoc.nw).toEqual('mis');
      expect(byLoc.se).toEqual('no yo');
    });
  });

  describe("change_button", function() {
    it("should allow clearing known attributes on buttons", function() {
      var button = editButton(board, 123, { label: 'happen', chicken: true });
      setupEditBoard(board, [[button]]);
      editManager.clear_button(123);
      expect(button.get('label')).toEqual('');
      expect(button.get('image')).toEqual(null);
      expect(button.get('empty')).toEqual(true);
      expect(button.get('chicken')).toEqual(true);
    });

    it("should error gracefully when it can't find the button", function() {
      setupEditBoard(board, [[]]);
      expect(function() { editManager.change_button(1, {}); }).not.toThrow();

    });
    it("should update attributes on the button when found", function() {
      var button = editButton(board, 123, { label: 'happen' });
      setupEditBoard(board, [[button]]);
      editManager.change_button(123, {label: 'square', horse: 'radish'});
      expect(button.get('label')).toEqual('square');
      expect(button.get('horse')).toEqual('radish');
      expect(editManager.lastChange).toEqual({button_id: 123, changes: ['label', 'horse']});
    });
    it("should mirror image.best_url to image_url and local_image_url", function() {
      var button = editButton(board, 123, {
        label: 'wipe',
        image_url: 'https://example.com/old.png',
        image_id: 1
      });
      setupEditBoard(board, [[button]]);
      var image = EmberObject.create({
        url: 'https://example.com/new.png',
        best_url: 'https://example.com/new.png'
      });
      image.get = function(key) { return this[key]; };
      editManager.change_button(123, { image: image, image_id: 456 });
      expect(button.get('local_image_url')).toEqual('https://example.com/new.png');
      expect(button.get('image_url')).toEqual('https://example.com/new.png');
      expect(button.get('image_id')).toEqual(456);
      expect(button.get('image')).toEqual(image);
    });
    it("should add the prior state to the edit history", function() {
      var button = editButton(board, 123, { label: 'happen' });
      setupEditBoard(board, [[]]);
      editManager.clear_button(1);
      board.set('ordered_buttons', [[button]]);
      editManager.change_button(123, {label: 'square', horse: 'radish'});
      var history = editManager.get('history');
      expect(history.length).toEqual(2);
      expect(history[0].length).toEqual(1);
      expect(history[0][0].length).toEqual(0);
      expect(history[1].length).toEqual(1);
      expect(history[1][0].length).toEqual(1);
      expect(history[1][0][0].id).toEqual(123);
      expect(history[1][0][0].label).toEqual('happen');
    });
    it("should mark cleared buttons as empty", function() {
      var button = editButton(board, 123, { label: 'happen', chicken: true });
      setupEditBoard(board, [[button]]);
      editManager.clear_button(123);
      expect(button.get('empty')).toEqual(true);
    });
  });

  describe("stashed buttons", function() {
    it("should allow stashing a button", function() {
      stashes.persist('stashed_buttons', []);
      editManager.setup(board);
      var b = Button.create({id: 333, label: 'heel'});
      board.set('ordered_buttons', [[b]]);
      editManager.stash_button(333);
      expect(stashes.get('stashed_buttons').length).toEqual(1);
      expect(stashes.get('stashed_buttons')[0].label).toEqual('heel');
    });

    it("should fail gracefully if the button to stash is not found", function() {
      stashes.persist('stashed_buttons', []);
      editManager.setup(board);
      board.set('ordered_buttons', [[]]);
      editManager.stash_button(333);
      expect(stashes.get('stashed_buttons')).toEqual([]);
    });

    it("should retrieve button's raw attributes when preparing to apply", function() {
      editManager.setup(board);
      var button = Button.create({label: 'mighty', yearling: 'water'});
      expect(board.get('model.finding_target')).not.toEqual(true);
      editManager.get_ready_to_apply_stashed_button(button);
      expect(board.get('model.finding_target')).toEqual(true);
      expect(editManager.stashedButtonToApply).toEqual({label: 'mighty'});

      var called = false;
      stub(window.console, 'error', function(msg) {
        called = (msg === "raw buttons won't work");
      });
      editManager.get_ready_to_apply_stashed_button(button.raw());
      expect(called).toEqual(true);
    });
    it("should retrieve image and sound records when a stash is applied", function() {
      var image = LingoLinq.store.push({data: {type: 'image', id: '9', attributes: {
        id: '9',
        url: 'http://www.example.com/pic.png'
      }}});
      var button = Button.create({
        id: 1482,
        label: "ham and cheese",
        image_id: '9'
      });
      var button2 = Button.create({id: 1483});
      board.set('ordered_buttons', [[button, button2]]);
      editManager.setup(board);
      editManager.stash_button(1482);
      var list = stashes.get('stashed_buttons');
      var stash = list.pop();
      stashes.persist('stashed_buttons', list);
      expect(stash.image).toEqual(undefined);
      editManager.get_ready_to_apply_stashed_button(button);
      expect(editManager.stashedButtonToApply).toEqual(button.raw());
      editManager.apply_stashed_button(1483);
      expect(button2.get('label')).toEqual('ham and cheese');
      expect(button2.get('image')).toEqual(image);
    });
    it("should apply a stashed button properly", function() {
      editManager.setup(board);
      var b = Button.create({id: 'cat', vocalization: 'meow'});
      board.set('ordered_buttons', [[b]]);
      editManager.stashedButtonToApply = {label: 'hiss'};
      editManager.apply_stashed_button('cat');
      expect(b.get('label')).toEqual('hiss');
      // Changed 2026-12-11 with Traci's approval (PR #1537): the stash replaces the cell (utils/stash_apply.js), so
      // the cell's own vocalization does not stay. It used to assert 'meow'.
      expect(b.get('vocalization')).toEqual(null);
    });
    // models/board.js `levels` tracks buttons.@each.level_modifications; change_button copies each change onto
    // the board's own button list, and a bare assignment there failed Ember's tracking assertion.
    it("should clear a button whose levels the board is tracking", function() {
      editManager.setup(board);
      var b = Button.create({id: 'cat', label: 'cat', level_modifications: {pre: {hidden: true}, 3: {hidden: false}}});
      board.set('ordered_buttons', [[b]]);
      var model = board.get('model');
      model.set('buttons', [{id: 'cat', label: 'cat', level_modifications: {pre: {hidden: true}, 3: {hidden: false}}}]);
      defineProperty(model, 'tracked_levels', computed('buttons.@each.level_modifications', function() {
        return this.get('buttons').filter(function(button) { return !!button.level_modifications; }).length;
      }));
      expect(model.get('tracked_levels')).toEqual(1);
      expect(function() { editManager.clear_button('cat'); }).not.toThrow();
      expect(model.get('tracked_levels')).toEqual(0);
    });
    it("should not keep the tile's shown picture, sentence setting or other-language words", function() {
      editManager.setup(board);
      var b = Button.create({id: 'cat', label: 'cat', image_id: '9', image_url: 'http://www.example.com/cat.png',
        local_image_url: 'http://www.example.com/cat-local.png', local_sound_url: 'http://www.example.com/meow.mp3',
        translations: [{locale: 'es', code: 'es', label: 'gato'}], translations_hash: {es: {label: 'gato'}},
        painted_part_of_speech: 'noun'});
      b.setProperties({prevent_adding_to_vocalization: true, force_add_to_vocalization: false});
      board.set('ordered_buttons', [[b]]);
      editManager.get_ready_to_apply_stashed_button(Button.create({label: 'dog', image_id: '12'}));
      editManager.apply_stashed_button('cat');
      expect([b.get('image_id'), b.get('image_url'), b.get('local_image_url'), b.get('local_sound_url')]).toEqual(['12', null, null, null]);
      // An observer rebuilds translations from the new label, as an empty list; Save stores none then (process_for_saving).
      expect([(b.get('translations') || []).length, b.get('translations_hash'), b.get('painted_part_of_speech')]).toEqual([0, null, null]);
      expect([b.get('prevent_adding_to_vocalization'), b.get('force_add_to_vocalization')]).toEqual([null, null]);
    });
    it("should make each applied stash its own undo step", function() {
      editManager.setup(board);
      var b = Button.create({id: 'cat', label: 'cat'});
      board.set('ordered_buttons', [[b]]);
      editManager.get_ready_to_apply_stashed_button(Button.create({label: 'apple'}));
      editManager.apply_stashed_button('cat');
      editManager.get_ready_to_apply_stashed_button(Button.create({label: 'kiwi'}));
      editManager.apply_stashed_button('cat');
      expect(editManager.get('history').length).toEqual(2);
      editManager.undo();
      expect(board.get('ordered_buttons')[0][0].get('label')).toEqual('apple');
    });
    it("should not keep the cell's levels, sound or picture when the stash has none", function() {
      editManager.setup(board);
      var b = Button.create({id: 'cat', label: 'cat', image_id: '9', sound_id: '4', hidden: true,
        level_modifications: {pre: {hidden: true}, 3: {hidden: false}}, level_style: 'basic', hidden_level: 3});
      board.set('ordered_buttons', [[b]]);
      editManager.get_ready_to_apply_stashed_button(Button.create({label: 'apple'}));
      editManager.apply_stashed_button('cat');
      expect([b.get('label'), b.get('image_id'), b.get('sound_id'), b.get('hidden'), b.get('level_modifications')]).toEqual(['apple', null, null, null, null]);
      expect(b.get('level_style')).toEqual(undefined);
      expect(editManager.get('history').length).toEqual(1);
      editManager.undo();
      var back = board.get('ordered_buttons')[0][0];
      expect([back.get('label'), back.get('level_modifications'), back.get('level_style')]).toEqual(['cat', {pre: {hidden: true}, 3: {hidden: false}}, 'basic']);
    });
    it("should not error if trying to apply a stashed button but none set", function() {
      expect(function() { editManager.apply_stashed_button(123); }).not.toThrow();
    });
    it("should properly handle apply_to_target", function() {
      var last_call = null;
      stub(editManager, 'switch_buttons', function(id, swap_id) {
        last_call = ['switch', id, swap_id];
      });
      stub(editManager, 'apply_stashed_button', function(id) {
        last_call = ['stash', id];
      });
      editManager.setup(board);
      board.set('model.finding_target', true);
      editManager.apply_to_target(123);
      expect(board.get('model.finding_target')).toEqual(false);
      expect(last_call).toEqual(null);
      editManager.swapId = 456;
      editManager.apply_to_target(234);
      expect(last_call).toEqual(['switch', 234, 456]);
      editManager.stashedButtonToApply = {};
      editManager.apply_to_target(345);
      expect(last_call).toEqual(['switch', 345, 456]);
      editManager.swapId = null;
      editManager.apply_to_target(456);
      expect(last_call).toEqual(['stash', 456]);
    });
  });

  describe("swapping buttons", function() {
    it("should properly handle apply_to_target", function() {
      var last_call = null;
      stub(editManager, 'switch_buttons', function(id, swap_id) {
        last_call = ['switch', id, swap_id];
      });
      stub(editManager, 'apply_stashed_button', function(id) {
        last_call = ['stash', id];
      });
      editManager.setup(board);
      board.set('model.finding_target', true);
      editManager.apply_to_target(123);
      expect(board.get('model.finding_target')).toEqual(false);
      expect(last_call).toEqual(null);
      editManager.swapId = 456;
      editManager.apply_to_target(234);
      expect(last_call).toEqual(['switch', 234, 456]);
      editManager.stashedButtonToApply = {};
      editManager.apply_to_target(345);
      expect(last_call).toEqual(['switch', 345, 456]);
      editManager.swapId = null;
      editManager.apply_to_target(456);
      expect(last_call).toEqual(['stash', 456]);
    });

    it("should properly initialize swap process", function() {
      editManager.setup(board);
      var b = Button.create({id: 123});
      board.set('ordered_buttons', [[b]]);
      editManager.prep_for_swap(123);
      expect(editManager.swapId).toEqual(123);
      expect(board.get('model.finding_target')).toEqual(true);
      expect(b.get('for_swap')).toEqual(true);
    });

    it("should not error in prep if button not found", function() {
      editManager.setup(board);
      board.set('ordered_buttons', [[]]);
      editManager.prep_for_swap(123);
      expect(editManager.swapId).toEqual(null);
      expect(board.get('model.finding_target')).not.toEqual(true);
    });

    it("should properly switch buttons", function() {
      var a = Button.create({id: 123, label: 'peanut butter', for_swap: true});
      var b = Button.create({id: 987, label: 'jelly', for_swap: true});
      editManager.setup(board);
      editManager.swapId = 888;
      board.set('ordered_buttons', [[a, b]]);
      editManager.switch_buttons(123, 987);
      expect(a.get('for_swap')).toEqual(false);
      expect(b.get('for_swap')).toEqual(false);
      expect(editManager.swapId).toEqual(null);
      var buttons = board.get('ordered_buttons');
      expect(buttons.length).toEqual(1);
      expect(buttons[0].length).toEqual(2);
      expect(buttons[0][0].id).toEqual(987);
      expect(buttons[0][1].id).toEqual(123);
      var state = editManager.get('history').pop();
      expect(state.length).toEqual(1);
      expect(state[0].length).toEqual(2);
      expect(state[0][0].id).toEqual(123);
      expect(state[0][1].id).toEqual(987);
    });
    it("should fail gracefully if either of the buttons isn't found", function() {
      var a = Button.create({id: 123, label: 'peanut butter', for_swap: true});
      var b = Button.create({id: 987, label: 'jelly', for_swap: true});
      editManager.setup(board);
      editManager.swapId = 888;
      board.set('ordered_buttons', [[a, b]]);
      editManager.switch_buttons(123, 876);
      var buttons = board.get('ordered_buttons');
      expect(buttons.length).toEqual(1);
      expect(buttons[0].length).toEqual(2);
      expect(buttons[0][0].id).toEqual(123);
      expect(buttons[0][1].id).toEqual(987);

      editManager.switch_buttons(234, 987);
      buttons = board.get('ordered_buttons');
      expect(buttons.length).toEqual(1);
      expect(buttons[0].length).toEqual(2);
      expect(buttons[0][0].id).toEqual(123);
      expect(buttons[0][1].id).toEqual(987);

      editManager.switch_buttons(234, 876);
      buttons = board.get('ordered_buttons');
      expect(buttons.length).toEqual(1);
      expect(buttons[0].length).toEqual(2);
      expect(buttons[0][0].id).toEqual(123);
      expect(buttons[0][1].id).toEqual(987);
    });

    it("should ask before swapping onto a folder button", function() {
      var opts = null;
      var template = null;
      stub(modal, 'open', function(t, o) {
        template = t;
        opts = o;
      });
      var a = Button.create({id: 123, label: 'peanut butter', for_swap: true});
      var b = Button.create({id: 987, label: 'jelly', for_swap: true, load_board: {key: 'a/b'}});
      editManager.setup(board);
      editManager.swapId = 888;
      board.set('ordered_buttons', [[a, b]]);
      editManager.switch_buttons(123, 987);
      expect(a.get('for_swap')).toEqual(true);
      expect(b.get('for_swap')).toEqual(true);
      expect(editManager.swapId).toEqual(888);
      var buttons = board.get('ordered_buttons');
      expect(buttons.length).toEqual(1);
      expect(buttons[0].length).toEqual(2);
      expect(buttons[0][0].id).toEqual(123);
      expect(buttons[0][1].id).toEqual(987);
      expect(template).toEqual('swap-or-drop-button');
      expect(opts.button).not.toEqual(null);
      expect(opts.button.get('id')).toEqual(123);
      expect(opts.folder).not.toEqual(null);
      expect(opts.folder.get('id')).toEqual(987);
    });

    it("should not ask when swapping onto a folder button if decision is specified", function() {
      var a = Button.create({id: 123, label: 'peanut butter', for_swap: true});
      var b = Button.create({id: 987, label: 'jelly', for_swap: true, load_board: {key: 'a/b'}});
      editManager.setup(board);
      editManager.swapId = 888;
      board.set('ordered_buttons', [[a, b]]);
      editManager.switch_buttons(123, 987, 'swap');
      expect(a.get('for_swap')).toEqual(false);
      expect(b.get('for_swap')).toEqual(false);
      expect(editManager.swapId).toEqual(null);
      var buttons = board.get('ordered_buttons');
      expect(buttons.length).toEqual(1);
      expect(buttons[0].length).toEqual(2);
      expect(buttons[0][0].id).toEqual(987);
      expect(buttons[0][1].id).toEqual(123);
    });

    describe("move_button", function() {
      it("should do nothing on invalid ids", function() {
        var cleared = false;
        stub(editManager, 'clear_button', function() {
          cleared = true;
        });
        editManager.setup(board);

        editManager.move_button(1, 2).then(null, function() { });
        expect(cleared).toEqual(false);

        var a = Button.create({id: 123, label: 'peanut butter', for_swap: true});
        var b = Button.create({id: 987, label: 'jelly', for_swap: true, load_board: {key: 'a/b'}});
        board.set('model.buttons', [a.raw(), b.raw()]);
        board.set('ordered_buttons', [[a, b]]);

        var errored = 0;
        editManager.move_button(a.get('id'), 0).then(null, function() {
          errored = 1;
        });
        waitsFor(function() { return errored === 1; });
        runs(function() {
          editManager.move_button(b.get('id'), 0).then(null, function() {
            errored = 2;
          });
        });

        waitsFor(function() { return errored === 2; });
        runs(function() {
          editManager.move_button(b.get('id'), a.get('id')).then(null, function() {
            errored = 3;
          });
        });

        waitsFor(function() { return errored === 3; });
        runs();
      });

      // Changed 2026-12-11 with Traci's approval (PR #1537): the dropped button is cleared only once the folder's board
      // has it, so this failing move (no fixture for a/b) keeps it. It used to assert the button was cleared.
      it("should keep the dropped button when the move fails", function() {
        var cleared = false;
        stub(editManager, 'clear_button', function() {
          cleared = true;
        });
        editManager.setup(board);

        editManager.move_button(1, 2).then(null, function() { });
        expect(cleared).toEqual(false);
        var a = Button.create({id: 123, label: 'peanut butter', for_swap: true});
        var b = Button.create({id: 987, label: 'jelly', for_swap: true, load_board: {key: 'a/b'}});
        board.set('model.buttons', [a.raw(), b.raw()]);
        board.set('ordered_buttons', [[a, b]]);

        var errored = false;
        editManager.move_button(a.get('id'), b.get('id')).then(null, function() {
          errored = true;
        });
        waitsFor(function() { return errored; });
        runs(function() {
          expect(cleared).toEqual(false);
        });
      });

      it("should keep the dropped button when the folder's board fails to save", function() {
        editManager.setup(board);
        var cleared = [];
        stub(editManager, 'clear_button', function(id) { cleared.push(id); });
        prepareMoveTargetBoard('a/b', {permissions: {edit: true}});
        stub(LingoLinq.store.peekRecord('board', 'a/b'), 'save', function() { return RSVP.reject({error: 'save failed'}); });
        var a = Button.create({id: 123, label: 'peanut butter', for_swap: true});
        var b = Button.create({id: 987, label: 'jelly', for_swap: true, load_board: {key: 'a/b'}});
        board.set('model.buttons', [a.raw(), b.raw()]);
        board.set('ordered_buttons', [[a, b]]);
        var failed = null;
        editManager.move_button(a.get('id'), b.get('id')).then(null, function(err) { failed = err; });
        waitsFor(function() { return failed; });
        runs(function() {
          expect(failed).toEqual({error: 'save failed'});
          expect(cleared).toEqual([]);
        });
      });

      it("should clear the dropped button once the folder's board has it", function() {
        editManager.setup(board);
        var cleared = [];
        stub(editManager, 'clear_button', function(id) { cleared.push(id); });
        prepareMoveTargetBoard('a/b', {permissions: {edit: true}});
        var a = Button.create({id: 123, label: 'peanut butter', for_swap: true});
        var b = Button.create({id: 987, label: 'jelly', for_swap: true, load_board: {key: 'a/b'}});
        board.set('model.buttons', [a.raw(), b.raw()]);
        board.set('ordered_buttons', [[a, b]]);
        var success = false;
        editManager.move_button(a.get('id'), b.get('id')).then(function(res) { success = res; });
        expect(cleared).toEqual([]);
        waitsFor(function() { return success; });
        runs(function() {
          expect(cleared).toEqual([123]);
          expect(success.button.get('label')).toEqual('peanut butter');
        });
      });

      // Draft 5: the folder's board takes the button through raw(), which has no words in other languages and none
      // of Button Settings' unsaved level form; those become saved data only when the source board is saved
      // (process_for_saving), and the moved button has left it by then.
      function moveIntoFolder(setupSource) {
        editManager.setup(board);
        stub(editManager, 'clear_button', function() { });
        prepareMoveTargetBoard('a/b', {permissions: {edit: true}});
        var a = Button.create({id: 123, label: 'peanut butter', for_swap: true});
        var b = Button.create({id: 987, label: 'jelly', for_swap: true, load_board: {key: 'a/b'}});
        board.set('model.buttons', [a.raw(), b.raw()]);
        board.set('model.translations', {'123': {es: {label: 'mantequilla de mani'}}});
        board.set('ordered_buttons', [[a, b]]);
        if(setupSource) { setupSource(a); }
        var out = {done: false};
        editManager.move_button(123, 987).then(function() {
          out.moved = LingoLinq.store.peekRecord('board', 'a/b').get('buttons')[0];
          out.done = true;
        });
        return out;
      }
      function spanishLabel(moved) {
        var es = ((moved && moved.translations) || []).find(function(t) { return t.locale == 'es'; });
        return es && es.label;
      }

      it("should carry the button's saved words in other languages into the folder", function() {
        var out = moveIntoFolder();
        waitsFor(function() { return out.done; });
        runs(function() { expect(spanishLabel(out.moved)).toEqual('mantequilla de mani'); });
      });

      it("should carry words changed in Button Settings but not yet saved", function() {
        var out = moveIntoFolder(function(a) { a.set('translations_hash', {es: {label: 'crema de cacahuate'}}); });
        waitsFor(function() { return out.done; });
        runs(function() { expect(spanishLabel(out.moved)).toEqual('crema de cacahuate'); });
      });

      it("should carry a level rule removed in Button Settings but not yet saved", function() {
        var out = moveIntoFolder(function(a) {
          a.set('level_modifications', {pre: {hidden: true}, '2': {hidden: false}});
          a.set('level_style', 'none');
        });
        waitsFor(function() { return out.done; });
        runs(function() { expect(out.moved.level_modifications || null).toEqual(null); });
      });

      it("should carry an advanced level rule set in Button Settings but not yet saved", function() {
        var out = moveIntoFolder(function(a) {
          a.set('level_style', 'advanced');
          a.set('level_json', '{"pre":{"hidden":true},"3":{"hidden":false}}');
        });
        waitsFor(function() { return out.done; });
        runs(function() { expect(out.moved.level_modifications).toEqual({pre: {hidden: true}, '3': {hidden: false}}); });
      });

      // Draft 2: a level cleared in Button Settings' Basic form removes its rule (see "clearing Button Settings' Basic
      // levels" for the save).
      it("should carry a hide rule cleared in Button Settings, showing the button at every level", function() {
        var out = moveIntoFolder(function(a) {
          a.setProperties({level_modifications: {pre: {hidden: true}, '3': {hidden: false}}, level_style: 'basic', hidden_level: '', link_disabled_level: '', hidden: true});
        });
        waitsFor(function() { return out.done; });
        runs(function() {
          expect(out.moved.level_modifications || null).toEqual(null);
          expect(out.moved.hidden).toEqual(false);
        });
      });

      it("should carry a link rule cleared in Button Settings, keeping the person's own Hide", function() {
        var out = moveIntoFolder(function(a) {
          a.setProperties({level_modifications: {pre: {link_disabled: true}, '3': {link_disabled: false}}, level_style: 'basic', hidden_level: '', link_disabled_level: '', hidden: true, link_disabled: true});
        });
        waitsFor(function() { return out.done; });
        runs(function() {
          expect(out.moved.level_modifications || null).toEqual(null);
          expect(out.moved.link_disabled).toEqual(false);
          expect(out.moved.hidden).toEqual(true);
        });
      });

      it("should carry a rule removed by 'No Level Overrides', keeping the person's own Hide from its override", function() {
        var out = moveIntoFolder(function(a) {
          a.setProperties({level_modifications: {pre: {hidden: true}, '3': {hidden: false}, override: {hidden: true}}, level_style: 'none', hidden: true});
        });
        waitsFor(function() { return out.done; });
        runs(function() {
          expect(out.moved.level_modifications || null).toEqual(null);
          expect(out.moved.hidden).toEqual(true);
        });
      });

      it("should not turn Button Settings' empty language slots into words", function() {
        var out = moveIntoFolder(function(a) { // fr as Button Settings opens it; de as closing leaves it (components/button-settings.js _runClosing)
          a.set('translations_hash', {es: {label: 'crema de cacahuate'}, fr: {}, de: {inflections: null}}); });
        waitsFor(function() { return out.done; });
        runs(function() {
          var locales = (out.moved.translations || []).map(function(t) { return t.locale; });
          expect(locales).toEqual(['es']);
        });
      });

      it("should keep a language slot that has a word but no label", function() {
        var out = moveIntoFolder(function(a) { a.set('translations_hash', {es: {label: 'crema de cacahuate'}, fr: {vocalization: 'beurre'}, de: {inflections: null}}); });
        waitsFor(function() { return out.done; });
        runs(function() {
          var locales = (out.moved.translations || []).map(function(t) { return t.locale; });
          expect(locales).toEqual(['es', 'fr']);
        });
      });

      it("should leave the source button's levels alone when the move is refused", function() {
        editManager.setup(board);
        prepareMoveTargetBoard('a/b', {permissions: {view: true}});
        var a = Button.create({id: 123, label: 'peanut butter', for_swap: true});
        var b = Button.create({id: 987, label: 'jelly', for_swap: true, load_board: {key: 'a/b'}});
        board.set('model.buttons', [a.raw(), b.raw()]);
        board.set('ordered_buttons', [[a, b]]);
        a.set('level_modifications', {pre: {hidden: true}, '2': {hidden: false}});
        a.set('level_style', 'none');
        var refused = null;
        editManager.move_button(123, 987).then(null, function(err) { refused = err; });
        waitsFor(function() { return refused; });
        runs(function() {
          expect(refused).toEqual({error: 'view only'});
          expect(a.get('level_modifications')).toEqual({pre: {hidden: true}, '2': {hidden: false}});
        });
      });

      // Drop on a folder whose board is view-only, then "Copy the Board" (components/swap-or-drop-button.js move_button).
      it("should move the dropped button, not an empty one, when the folder's board is copied after a view-only refusal", function() {
        editManager.setup(board);
        prepareMoveTargetBoard('a/b', {permissions: {view: true}, cloneId: 'c/d'});
        var a = Button.create({id: 123, label: 'peanut butter', for_swap: true});
        var b = Button.create({id: 987, label: 'jelly', for_swap: true, load_board: {key: 'a/b'}});
        board.set('model.buttons', [a.raw(), b.raw()]);
        board.set('ordered_buttons', [[a, b]]);
        var refused = null;
        var success = null;
        editManager.move_button(a.get('id'), b.get('id')).then(null, function(err) { refused = err; });
        waitsFor(function() { return refused; });
        runs(function() {
          expect(refused).toEqual({error: 'view only'});
          expect(board.get('ordered_buttons')[0][0].get('label')).toEqual('peanut butter');
          editManager.move_button(a.get('id'), b.get('id'), 'copy').then(function(res) { success = res; });
        });
        waitsFor(function() { return success; });
        runs(function() {
          expect(success.button.get('label')).toEqual('peanut butter');
          expect(board.get('ordered_buttons')[0][0].get('label')).toEqual('');
        });
      });

      it("should add the button to the linked board's list if the user has edit permissions", function() {
        editManager.setup(board);
        var matched = false;
        prepareMoveTargetBoard('a/b', {
          permissions: {edit: true},
          onSave: function() { matched = true; }
        });

        var a = Button.create({id: 123, label: 'peanut butter', for_swap: true});
        var b = Button.create({id: 987, label: 'jelly', for_swap: true, load_board: {key: 'a/b'}});
        board.set('model.buttons', [a.raw(), b.raw()]);
        board.set('ordered_buttons', [[a, b]]);
        var success = false;
        editManager.move_button(a.get('id'), b.get('id')).then(function(res) {
          success = res;
        });
        waitsFor(function() { return matched && success; });
        runs(function() {
          expect(success.visible).toEqual(true);
          expect(success.button).toNotEqual(null);
        });
      });

      // The target folder is saved here, so its copy in the in-memory board cache is out of date; both pages read that
      // cache first on the next open (routes/user/board-alt.js:43-46, routes/user/board-detail.js:145-146).
      it("should drop the target folder's copy from the board cache after saving it", function() {
        editManager.setup(board);
        boardDetailCache.clear();
        boardDetailCache.set({id: 'a/b', key: 'a/b', buttons: []});
        boardDetailCache.set({id: '1_99', key: 'example/other', buttons: []});
        var saved = false;
        prepareMoveTargetBoard('a/b', {
          permissions: {edit: true},
          onSave: function() { saved = true; }
        });

        var a = Button.create({id: 123, label: 'peanut butter', for_swap: true});
        var b = Button.create({id: 987, label: 'jelly', for_swap: true, load_board: {key: 'a/b'}});
        board.set('model.buttons', [a.raw(), b.raw()]);
        board.set('ordered_buttons', [[a, b]]);
        var done = false;
        editManager.move_button(a.get('id'), b.get('id')).then(function() { done = true; });
        waitsFor(function() { return saved && done; });
        runs(function() {
          expect(boardDetailCache.peek('a/b')).toEqual(null);
          expect(!!boardDetailCache.peek('example/other')).toEqual(true);
          boardDetailCache.clear();
        });
      });

      it("should fail if the user has no view permissions", function() {
        editManager.setup(board);
        var matched = false;
        var fake_board = EmberObject.create();
        var res = {board: {
          id: 'a/b',
          key: 'a/b',
          name: 'Yellow Board',
          grid: {
            order: [[null]]
          }
        }};
        var message = null;
        stub(modal, 'success', function(text) {
          message = text;
        });
        queryLog.defineFixture({
          method: 'GET',
          type: 'board',
          id: 'a/b',
          response: RSVP.resolve(res)
        });


        var a = Button.create({id: 123, label: 'peanut butter', for_swap: true});
        var b = Button.create({id: 987, label: 'jelly', for_swap: true, load_board: {key: 'a/b'}});
        board.set('model.buttons', [a.raw(), b.raw()]);
        board.set('ordered_buttons', [[a, b]]);
        var error = false;
        editManager.move_button(a.get('id'), b.get('id'), 'copy').then(null, function(res) {
          error = res;
        });
        waitsFor(function() { return error; });
        runs(function() {
          expect(error).toEqual({error: "not authorized"});
        });
      });

      it("should fail if the user has only view permissions and no cloning decision has been made", function() {
        editManager.setup(board);
        var matched = false;
        var fake_board = EmberObject.create();
        var res = {board: {
          id: 'a/b',
          key: 'a/b',
          name: 'Yellow Board',
          grid: {
            order: [[null]]
          },
          permissions: {view: true}
        }};
        var message = null;
        stub(modal, 'success', function(text) {
          message = text;
        });
        queryLog.defineFixture({
          method: 'GET',
          type: 'board',
          id: 'a/b',
          response: RSVP.resolve(res)
        });

        var a = Button.create({id: 123, label: 'peanut butter', for_swap: true});
        var b = Button.create({id: 987, label: 'jelly', for_swap: true, load_board: {key: 'a/b'}});
        board.set('model.buttons', [a.raw(), b.raw()]);
        board.set('ordered_buttons', [[a, b]]);
        var error = false;
        editManager.move_button(a.get('id'), b.get('id')).then(null, function(res) {
          error = res;
        });
        waitsFor(function() { return error; });
        runs(function() {
          expect(error).toEqual({error: "view only"});
        });
      });

      it("should add the button a cloned version of the board if the user has only view permissions", function() {
        editManager.setup(board);
        var matched = false;
        prepareMoveTargetBoard('a/b', {
          permissions: {view: true},
          cloneId: 'c/d',
          onSave: function() { matched = true; }
        });

        var a = Button.create({id: 123, label: 'peanut butter', for_swap: true});
        var b = Button.create({id: 987, label: 'jelly', for_swap: true, load_board: {key: 'a/b'}});
        board.set('model.buttons', [a.raw(), b.raw()]);
        board.set('ordered_buttons', [[a, b]]);
        var success = false;
        editManager.move_button(a.get('id'), b.get('id'), 'copy').then(function(res) {
          success = res;
        });
        waitsFor(function() { return matched; });
        runs();
        waitsFor(function() { return success; });
        runs(function() {
          expect(success.visible).toEqual(true);
          expect(success.button).toNotEqual(null);
          var ob = board.get('ordered_buttons');
          expect(ob[0][1].load_board.key).toEqual('c/d');
        });
      });
    });
  });

  describe("multiple edits", function() {
    it("should aggregate multiple edits into a single undo", function() {
      editManager.setup(board);
      var button = Button.create({
        id: 1482,
        label: "ham and cheese"
      });
      board.set('ordered_buttons', [[
        button
      ]]);
      editManager.save_state({button_id: 1482, changes: {}});
      expect(editManager.get('history').length).toEqual(1);
      editManager.save_state({button_id: 1482, changes: {}});
      expect(editManager.get('history').length).toEqual(1);
      editManager.save_state({button_id: 1482, changes: {}});
      expect(editManager.get('history').length).toEqual(1);
    });
    it("should aggregate multiple paints into a single undo", function() {
      editManager.setup(board);
      var button = Button.create({
        id: 1482,
        label: "ham and cheese"
      });
      board.set('ordered_buttons', [[
        button
      ]]);
      editManager.save_state({mode: 'paint', paint_id: 1234567});
      expect(editManager.get('history').length).toEqual(1);
      editManager.save_state({mode: 'paint', paint_id: 1234567});
      expect(editManager.get('history').length).toEqual(1);
      editManager.save_state({mode: 'paint', paint_id: 1234567});
      expect(editManager.get('history').length).toEqual(1);
      editManager.save_state({mode: 'paint', paint_id: 12345678});
      expect(editManager.get('history').length).toEqual(2);
    });
    it("shouldn't aggregate edits on different buttons", function() {
      editManager.setup(board);
      var button = Button.create({
        id: 1482,
        label: "ham and cheese"
      });
      board.set('ordered_buttons', [[
        button
      ]]);
      editManager.save_state({button_id: 1482, changes: {}});
      expect(editManager.get('history').length).toEqual(1);
      editManager.save_state({button_id: 1483, changes: {}});
      expect(editManager.get('history').length).toEqual(2);
    });
    it("shouldn't aggregate edits on the same button for different attributes", function() {
      editManager.setup(board);
      var button = Button.create({
        id: 1482,
        label: "ham and cheese"
      });
      board.set('ordered_buttons', [[
        button
      ]]);
      editManager.save_state({button_id: 1482, changes: ['ears', 'nose']});
      expect(editManager.get('history').length).toEqual(1);
      editManager.save_state({button_id: 1482, changes: ['ears', 'nose']});
      expect(editManager.get('history').length).toEqual(1);
      editManager.save_state({button_id: 1482, changes:['nose']});
      expect(editManager.get('history').length).toEqual(2);
    });
    it("should aggregate edits on the same button for different edits to the same attributes", function() {
      editManager.setup(board);
      var button = Button.create({
        id: 1482,
        label: "ham and cheese"
      });
      board.set('ordered_buttons', [[
        button
      ]]);
      editManager.change_button(1482, {label: 'chicken and waffles'});
      expect(editManager.get('history').length).toEqual(1);
      editManager.change_button(1482, {label: 'cheese and crackers'});
      expect(editManager.get('history').length).toEqual(1);
    });
  });

  describe("undo/redo", function() {
    it("should allow undoing an edit", function() {
      editManager.setup(board);
      board.set('ordered_buttons', [[]]);
      editManager.set('history', [[[{id: 1}]]]);
      editManager.undo();
      expect(editManager.get('history').length).toEqual(0);
      expect(board.get('ordered_buttons')).toEqual([[{id: 1}]]);
    });
    it("should not do anything on undo when undo is empty", function() {
      editManager.setup(board);
      editManager.undo();
      editManager.undo();
      editManager.undo();
      editManager.set('future', [{}]);
      editManager.undo();
      expect(editManager.get('future')).toEqual([{}]);
    });
    it("should not do anything on redo when redo is empty", function() {
      editManager.setup(board);
      editManager.redo();
      editManager.redo();
      editManager.set('history', [{}]);
      editManager.redo();
      expect(editManager.get('history')).toEqual([{}]);
    });
    it("should populate future on undo commands", function() {
      editManager.setup(board);
      board.set('ordered_buttons', [[]]);
      editManager.set('history', [[[{id: 1}]]]);
      editManager.undo();
      expect(editManager.get('history').length).toEqual(0);
      expect(editManager.get('future').length).toEqual(1);
      expect(editManager.get('future')[0].length).toEqual(1);
      expect(editManager.get('future')[0][0].length).toEqual(0);
      expect(board.get('ordered_buttons')).toEqual([[{id: 1}]]);
    });
    it("should populate history on redo commands", function() {
      editManager.setup(board);
      board.set('ordered_buttons', [[]]);
      editManager.set('future', [[[{id: 1}]]]);
      editManager.redo();
      expect(editManager.get('future').length).toEqual(0);
      expect(editManager.get('history').length).toEqual(1);
      expect(editManager.get('history')[0].length).toEqual(1);
      expect(editManager.get('history')[0][0].length).toEqual(0);
      expect(board.get('ordered_buttons')).toEqual([[{id: 1}]]);
    });
    it("should allow redoing an edit after undo", function() {
      editManager.setup(board);
      board.set('ordered_buttons', [[]]);
      var b = Button.create({id: 133});
      editManager.set('future', [[[b]]]);
      editManager.redo();
      expect(editManager.get('future').length).toEqual(0);
      expect(editManager.get('history').length).toEqual(1);
      expect(editManager.get('history')[0].length).toEqual(1);
      expect(editManager.get('history')[0][0].length).toEqual(0);
      expect(board.get('ordered_buttons')).toEqual([[b]]);
      editManager.undo();
      expect(editManager.get('history').length).toEqual(0);
      expect(editManager.get('future').length).toEqual(1);
      expect(editManager.get('future')[0].length).toEqual(1);
      expect(editManager.get('future')[0][0].length).toEqual(1);
      expect(editManager.get('future')[0][0][0].get('id')).toEqual(b.get('id'));
      expect(board.get('ordered_buttons').length).toEqual(1);
      expect(board.get('ordered_buttons')[0].length).toEqual(0);
      editManager.redo();
      expect(editManager.get('future').length).toEqual(0);
      expect(editManager.get('history').length).toEqual(1);
      expect(editManager.get('history')[0].length).toEqual(1);
      expect(editManager.get('history')[0][0].length).toEqual(0);
      expect(board.get('ordered_buttons')[0][0].get('id')).toEqual(b.get('id'));
    });

    it("should clear redo history after undo and then another edit", function() {
      editManager.setup(board);
      var b = Button.create({id: 9124});
      board.set('ordered_buttons', [[]]);
      editManager.set('history', [[[b]]]);
      editManager.undo();
      expect(editManager.get('history').length).toEqual(0);
      expect(editManager.get('future').length).toEqual(1);
      editManager.clear_button(9124);
      expect(editManager.get('history').length).toEqual(1);
      expect(editManager.get('future').length).toEqual(0);
    });

    // change_button also writes each edit into board.buttons, which Modern's shift observer reads back
    // over ordered_buttons (controllers/user/board-detail.js _apply_shift_to_ordered_buttons), so undo
    // and redo must put board.buttons back too (docs/task-management/2026-12-06_editor-undo-save.md).
    describe("board.buttons follows undo and redo", function() {
      var labelOf = function(list, id) {
        var found = (list || []).find(function(b) { return String(b.id) === String(id); });
        return found ? found.label : 'missing';
      };
      var start = function(buttons) {
        editManager.setup(board);
        board.set('model.buttons', buttons.map(function(b) { return Object.assign({}, b); }));
        board.set('ordered_buttons', [buttons.map(function(b) { return Button.create(Object.assign({}, b)); })]);
      };

      it("puts back a changed label, and redo brings it back", function() {
        start([{id: 1, label: 'apple'}, {id: 4, label: 'dog'}]);
        editManager.change_button(4, {label: 'dogx'});
        expect(labelOf(board.get('model.buttons'), 4)).toEqual('dogx');
        editManager.undo();
        expect(labelOf(board.get('model.buttons'), 4)).toEqual('dog');
        expect(board.get('ordered_buttons')[0][1].get('label')).toEqual('dog');
        editManager.redo();
        expect(labelOf(board.get('model.buttons'), 4)).toEqual('dogx');
        expect(labelOf(board.get('model.buttons'), 1)).toEqual('apple');
      });

      it("puts back a cleared label", function() {
        start([{id: 4, label: 'dog'}]);
        editManager.change_button(4, {label: ''});
        editManager.undo();
        expect(labelOf(board.get('model.buttons'), 4)).toEqual('dog');
      });

      it("takes away a label added to a button that had none", function() {
        start([{id: 4}]);
        editManager.change_button(4, {label: 'cup'});
        editManager.undo();
        expect(labelOf(board.get('model.buttons'), 4)).toEqual(undefined);
      });

      it("does not share objects between board.buttons and the stored copies", function() {
        start([{id: 4, label: 'dog'}]);
        editManager.change_button(4, {label: 'dogx'});
        editManager.undo();
        // focusing a label field starts a new undo step (components/label-field.js handleFocusIn)
        editManager.clear_text_edit();
        editManager.change_button(4, {label: 'dogz'});
        expect(editManager.get('history').length).toEqual(1);
        editManager.undo();
        expect(labelOf(board.get('model.buttons'), 4)).toEqual('dog');
      });
    });

    // The copies undo and redo put back have to hold everything Save reads from a button
    // (docs/task-management/2026-12-11_button-settings-undo.md).
    describe("other buttons' unsaved work", function() {
      var tile = function(idx) { return board.get('ordered_buttons')[0][idx]; };
      var start = function() {
        editManager.setup(board);
        board.set('preview_levels_mode', false);
        board.set('model.buttons', [{id: 1, label: 'apple'}, {id: 2, label: 'ball'}]);
        board.set('ordered_buttons', [[Button.create({id: 1, label: 'apple'}), Button.create({id: 2, label: 'ball'})]]);
      };
      var edit_and_undo = function() {
        editManager.change_button(2, {label: 'bat'});
        editManager.undo();
      };
      var saved = function(idx) { return editManager.process_for_saving().buttons[idx]; };

      it("keeps a level set in Button Settings, through undo and redo", function() {
        start();
        tile(0).setProperties({level_style: 'basic', hidden_level: 3});
        edit_and_undo();
        expect(saved(0).level_modifications).toEqual({pre: {hidden: true}, 3: {hidden: false}});
        editManager.redo();
        expect(saved(0).level_modifications).toEqual({pre: {hidden: true}, 3: {hidden: false}});
      });

      it("does not keep 'no levels' for a button that never had any", function() {
        start();
        tile(0).set('level_style', 'none');
        edit_and_undo();
        expect(tile(0).get('level_style')).toEqual(undefined);
      });

      it("keeps 'no levels' for a button whose levels were removed", function() {
        start();
        tile(0).setProperties({level_style: 'none', level_modifications: {pre: {hidden: true}, 3: {hidden: false}}});
        edit_and_undo();
        expect(saved(0).level_modifications).toEqual(null);
      });

      // Button Settings leaves its level form on the button, with the levels the form was made from
      // (utils/level_form.js). A level painted or removed after the dialog closed is the newer edit.
      describe("levels changed after Button Settings closed", function() {
        var LEVEL = {pre: {hidden: true}, 1: {hidden: false}};

        it("saves a level painted on a button that had none", function() {
          start();
          tile(0).setProperties({level_style: 'none', level_form_basis: 'null'});
          tile(0).set('level_modifications', JSON.parse(JSON.stringify(LEVEL)));
          expect(saved(0).level_modifications).toEqual(LEVEL);
        });

        it("saves levels removed from a button that had some", function() {
          start();
          tile(0).setProperties({level_style: 'basic', hidden_level: 1, level_form_basis: JSON.stringify(LEVEL)});
          tile(0).set('level_modifications', null);
          expect(saved(0).level_modifications).toEqual(null);
        });

        it("still saves the level chosen in Button Settings when nothing changed the levels since", function() {
          start();
          tile(0).setProperties({level_style: 'basic', hidden_level: 3, level_form_basis: 'null'});
          expect(saved(0).level_modifications).toEqual({pre: {hidden: true}, 3: {hidden: false}});
        });

        it("keeps that through undoing another button's edit", function() {
          start();
          tile(0).setProperties({level_style: 'none', level_form_basis: 'null'});
          tile(0).set('level_modifications', JSON.parse(JSON.stringify(LEVEL)));
          edit_and_undo();
          expect(saved(0).level_modifications).toEqual(LEVEL);
        });

        // Clear inside Button Settings: the dialog closes after the clear and records the emptied levels.
        it("clearing the button clears a level chosen in Button Settings", function() {
          start();
          tile(0).setProperties({level_style: 'basic', hidden_level: 3});
          editManager.clear_button(1);
          record_level_form_basis(tile(0));
          // Save leaves out an empty button; the cell is filled again before Save.
          editManager.change_button(1, {label: 'kiwi'});
          expect(saved(0).label).toEqual('kiwi');
          expect(saved(0).level_modifications).toEqual(null);
        });

        // Save builds the levels from the Basic form (utils/edit_manager.js process_for_saving). The level a button
        // shows from is the lowest with a rule (utils/button.js apply_level; the server's visible_level).
        it("moves a level changed in Button Settings instead of adding a second one", function() {
          start();
          tile(0).set('level_modifications', {pre: {hidden: true}, 3: {hidden: false}});
          tile(0).setProperties({level_style: 'basic', hidden_level: 5});
          expect(saved(0).level_modifications).toEqual({pre: {hidden: true}, 5: {hidden: false}});
        });

        it("keeps both rules when the hidden and link levels are the same", function() {
          start();
          tile(0).setProperties({level_style: 'basic', hidden_level: 4, link_disabled_level: 4});
          expect(saved(0).level_modifications).toEqual({pre: {hidden: true, link_disabled: true}, 4: {hidden: false, link_disabled: false}});
        });

        it("keeps the link level when only the hidden level moves", function() {
          start();
          tile(0).set('level_modifications', {pre: {hidden: true, link_disabled: true}, 3: {hidden: false}, 6: {link_disabled: false}});
          tile(0).setProperties({level_style: 'basic', hidden_level: 5, link_disabled_level: 6});
          expect(saved(0).level_modifications).toEqual({pre: {hidden: true, link_disabled: true}, 5: {hidden: false}, 6: {link_disabled: false}});
        });

        it("the paint tool's Clear All Level Settings clears a level chosen in Button Settings", function() {
          start();
          tile(0).setProperties({level_style: 'basic', hidden_level: 3, level_form_basis: 'null'});
          editManager.set_paint_mode('level', 'clear', NaN); // what the paint-level dialog sends (components/paint-level.js)
          editManager.paint_button(1);
          editManager.clear_paint_mode();
          expect(saved(0).level_modifications).toEqual(null);
        });
      });

      // Draft 2 (Traci, 2026-12-17 and 2026-12-18): the Basic form opens showing the button's rule
      // (utils/level_form.js level_form_for); a level cleared to "[  ]" (id '', app/app.js board_levels) removes that
      // rule, and the other rule stays. A tile built at a display level below the rule's level carries the level's
      // hidden: true and link_disabled: true (models/board.js apply_button_level), which Save copies.
      describe("clearing Button Settings' Basic levels", function() {
        var form = function(rule, hidden_level, link_disabled_level, tile_values) {
          tile(0).setProperties(Object.assign({level_modifications: rule, level_style: 'basic', hidden_level: hidden_level, link_disabled_level: link_disabled_level}, tile_values));
        };

        it("removes a hide rule, and the button shows at every level on this save and the next", function() {
          start();
          form({pre: {hidden: true}, 3: {hidden: false}}, '', '', {hidden: true});
          var first = editManager.process_for_saving().buttons[0];
          expect(first.level_modifications || null).toEqual(null);
          expect(first.hidden).toEqual(false);
          var second = editManager.process_for_saving().buttons[0];
          expect(second.level_modifications || null).toEqual(null);
          expect(second.hidden).toEqual(false);
        });

        it("removes a link rule and keeps the person's own Hide, which has no override", function() {
          start();
          form({pre: {link_disabled: true}, 3: {link_disabled: false}}, '', '', {hidden: true, link_disabled: true});
          var out = saved(0);
          expect(out.level_modifications || null).toEqual(null);
          expect(out.link_disabled).toEqual(false);
          expect(out.hidden).toEqual(true);
        });

        it("removes only the hide rule when both rules are at one level and only the hide level is cleared", function() {
          start();
          form({pre: {hidden: true, link_disabled: true}, 3: {hidden: false, link_disabled: false}}, '', 3, {hidden: true, link_disabled: true});
          var out = saved(0);
          expect(out.level_modifications).toEqual({pre: {link_disabled: true}, 3: {link_disabled: false}});
          expect(out.hidden).toEqual(false);
        });

        it("removes only the link rule when the two rules are at different levels and only the link level is cleared", function() {
          start();
          form({pre: {hidden: true, link_disabled: true}, 3: {hidden: false}, 6: {link_disabled: false}}, 3, '', {hidden: true, link_disabled: true});
          var out = saved(0);
          expect(out.level_modifications).toEqual({pre: {hidden: true}, 3: {hidden: false}});
          expect(out.link_disabled).toEqual(false);
        });

        it("removes both rules when both levels are cleared", function() {
          start();
          form({pre: {hidden: true, link_disabled: true}, 3: {hidden: false, link_disabled: false}}, '', '', {hidden: true, link_disabled: true});
          var out = saved(0);
          expect(out.level_modifications || null).toEqual(null);
          expect(out.hidden).toEqual(false);
          expect(out.link_disabled).toEqual(false);
        });

        it("keeps the person's own override when the rule goes, and the button follows it", function() {
          start();
          form({pre: {hidden: true}, 3: {hidden: false}, override: {hidden: true}}, '', '', {hidden: true});
          var out = saved(0);
          expect(out.level_modifications).toEqual({override: {hidden: true}});
          expect(out.hidden).toEqual(true);
        });

        it("removes the rule from before every level too, when the override shows the button", function() {
          start();
          form({pre: {hidden: true}, 3: {hidden: false}, override: {hidden: false}}, '', '', {hidden: false});
          var out = saved(0);
          expect(out.level_modifications).toEqual({override: {hidden: false}});
          expect(out.hidden).toEqual(false);
        });

        it("saves a same-level rule unchanged when both dropdowns are left as they opened", function() {
          start();
          form({pre: {hidden: true, link_disabled: true}, 3: {hidden: false, link_disabled: false}}, 3, 3, {hidden: true, link_disabled: true});
          expect(saved(0).level_modifications).toEqual({pre: {hidden: true, link_disabled: true}, 3: {hidden: false, link_disabled: false}});
        });

        it("removes only the link rule when both rules are at one level and only the link level is cleared", function() {
          start();
          form({pre: {hidden: true, link_disabled: true}, 3: {hidden: false, link_disabled: false}}, 3, '', {hidden: true, link_disabled: true});
          var out = saved(0);
          expect(out.level_modifications).toEqual({pre: {hidden: true}, 3: {hidden: false}});
          expect(out.link_disabled).toEqual(false);
        });

        it("moves one rule and removes the other when one level changes and the other is cleared", function() {
          start();
          form({pre: {hidden: true, link_disabled: true}, 3: {hidden: false, link_disabled: false}}, 5, '', {hidden: true, link_disabled: true});
          var out = saved(0);
          expect(out.level_modifications).toEqual({pre: {hidden: true}, 5: {hidden: false}});
          expect(out.link_disabled).toEqual(false);
        });

        it("removes the rule when the form recorded the levels it was made from", function() {
          start();
          var rule = {pre: {hidden: true}, 3: {hidden: false}};
          form(rule, '', '', {hidden: true, level_form_basis: JSON.stringify(rule)});
          var out = saved(0);
          expect(out.level_modifications || null).toEqual(null);
          expect(out.hidden).toEqual(false);
        });

        // Same cause, other forms: the rule goes and the tile's level-given value must not be saved in its place.
        it("'No Level Overrides' removes the rule and the button shows at every level", function() {
          start();
          tile(0).setProperties({level_modifications: {pre: {hidden: true}, 3: {hidden: false}}, level_style: 'none', hidden: true});
          var out = saved(0);
          expect(out.level_modifications || null).toEqual(null);
          expect(out.hidden).toEqual(false);
        });

        // A tick of Hide or Disable link on a button with a level rule saves an override (Button.set_attribute).
        it("'No Level Overrides' removes the rule and keeps the person's own Hide from its override", function() {
          start();
          tile(0).setProperties({level_modifications: {pre: {hidden: true}, 3: {hidden: false}, override: {hidden: true}}, level_style: 'none', hidden: true});
          var out = saved(0);
          expect(out.level_modifications || null).toEqual(null);
          expect(out.hidden).toEqual(true);
        });

        it("'No Level Overrides' removes the rule and keeps the person's own Disable link from its override", function() {
          start();
          tile(0).setProperties({level_modifications: {pre: {link_disabled: true}, 3: {link_disabled: false}, override: {link_disabled: true}}, level_style: 'none', link_disabled: true});
          var out = saved(0);
          expect(out.level_modifications || null).toEqual(null);
          expect(out.link_disabled).toEqual(true);
        });

        it("an Advanced rule with no hide rule left shows the button at every level", function() {
          start();
          tile(0).setProperties({level_modifications: {pre: {hidden: true}, 3: {hidden: false}}, level_style: 'advanced', level_json: '{}', hidden: true});
          expect(saved(0).hidden).toEqual(false);
        });

        it("keeps a rule the form showed as blank", function() {
          start();
          // Hidden before every level with no level that shows it: the hide dropdown opens blank.
          form({pre: {hidden: true, link_disabled: true}, 3: {link_disabled: false}}, '', 3, {hidden: true, link_disabled: true});
          var out = saved(0);
          // Save moves a value no level changes onto the button itself (apply_level_form), so it stays hidden there.
          expect(out.level_modifications).toEqual({pre: {link_disabled: true}, 3: {link_disabled: false}});
          expect(out.hidden).toEqual(true);
        });

        it("keeps a rule the Basic form could not show when the style is switched to Basic", function() {
          start();
          var rule = {pre: {hidden: true}, 3: {hidden: false, label: 'APPLE'}};
          form(JSON.parse(JSON.stringify(rule)), '', '', {level_json: JSON.stringify(rule)});
          expect(saved(0).level_modifications).toEqual(rule);
        });
      });

      it("keeps words typed in another language, and its own copy of them", function() {
        start();
        var words = [{locale: 'es', code: 'es', label: 'manzana'}];
        tile(0).setProperties({translations: words, translations_hash: {es: {label: 'manzana'}}});
        edit_and_undo();
        emberSet(words[0], 'label', 'changed');
        expect(saved(0).translations).toEqual([{locale: 'es', code: 'es', label: 'manzana'}]);
      });

      it("undoes a setting that is edited in place", function() {
        start();
        tile(0).set('video', {id: 'abc', popup: true, start: '5'});
        editManager.save_state();
        tile(0).set('video.start', '30');
        editManager.undo();
        expect(tile(0).get('video')).toEqual({id: 'abc', popup: true, start: '5'});
        editManager.redo();
        expect(tile(0).get('video.start')).toEqual('30');
      });

      it("keeps a label edited on a translated board", function() {
        start();
        board.get('model').set('contextualized_buttons', function() { return [{id: 1, label: 'apple'}, {id: 2, label: 'ball'}]; });
        editManager.change_button(1, {label: 'avocado'});
        edit_and_undo();
        expect(editManager.find_button(1).get('label')).toEqual('avocado');
      });

      // The level preview hides buttons for show only.
      [undefined, false, true].forEach(function(hidden) {
        it("leaves hidden as it was after undo and redo in a level preview, for hidden " + hidden, function() {
          start();
          tile(0).set('hidden', hidden);
          board.setProperties({preview_levels_mode: true, preview_level: 1});
          editManager.apply_preview_level(1);
          editManager.change_button(2, {label: 'bat'});
          editManager.undo();
          expect(tile(0).get('hidden')).toEqual(true);
          editManager.clear_preview_levels();
          expect(!!tile(0).get('hidden')).toEqual(!!hidden);
          board.setProperties({preview_levels_mode: true, preview_level: 1});
          editManager.apply_preview_level(1);
          editManager.redo();
          editManager.clear_preview_levels();
          expect(!!tile(0).get('hidden')).toEqual(!!hidden);
        });
      });

      it("shows buttons with no hidden value again after a level preview", function() {
        start();
        editManager.apply_preview_level(1);
        editManager.apply_preview_level(2);
        editManager.clear_preview_levels();
        expect(saved(0).hidden).toEqual(false);
      });
    });

    // Button Settings writes to the button on the board before change_button runs
    // (docs/task-management/2026-12-11_button-settings-undo.md).
    describe("a visit to Button Settings", function() {
      var cell = function() { return board.get('ordered_buttons')[0][0]; };
      var open = function(attrs) {
        editManager.setup(board);
        board.set('model.buttons', [Object.assign({id: 4}, attrs)]);
        board.set('ordered_buttons', [[Button.create(Object.assign({id: 4}, attrs))]]);
        return begin_dialog_edit(editManager, 4);
      };
      var type = function(key, values) {
        values.forEach(function(value) {
          cell().set(key, value);
          var change = {}; change[key] = value;
          editManager.change_button(4, change);
        });
      };

      it("is undone in one step, back to what was there when it opened, and redone in one step", function() {
        var visit = open({label: 'dog'});
        type('label', ['w', 'wo', 'wolf']);
        type('vocalization', ['h', 'howl']);
        cell().set('background_color', '#f00');
        cell().set('hidden', true);
        editManager.change_button(4, {vocalization: 'howl', background_color: '#f00'});
        end_dialog_edit(editManager, visit);
        expect(editManager.get('history').length).toEqual(1);
        editManager.undo();
        expect(cell().get('label')).toEqual('dog');
        expect(cell().get('vocalization')).toEqual(undefined);
        expect(cell().get('background_color')).toEqual(undefined);
        expect(!!cell().get('hidden')).toEqual(false);
        expect(board.get('model.buttons')[0].label).toEqual('dog');
        editManager.redo();
        expect(cell().get('label')).toEqual('wolf');
        expect(cell().get('vocalization')).toEqual('howl');
        expect(cell().get('hidden')).toEqual(true);
      });

      it("has its undo step from the first change, so leaving still asks about unsaved changes", function() {
        open({label: 'dog'});
        expect(editManager.get('history').length).toEqual(0);
        type('label', ['w']);
        expect(editManager.get('history').length).toEqual(1);
      });

      it("is undoable when the only change never went through change_button", function() {
        var visit = open({label: 'dog'});
        cell().set('hidden', true);
        end_dialog_edit(editManager, visit);
        expect(editManager.get('history').length).toEqual(1);
        editManager.undo();
        expect(!!cell().get('hidden')).toEqual(false);
      });

      it("makes no step when nothing was changed or sent", function() {
        var visit = open({label: 'dog'});
        end_dialog_edit(editManager, visit);
        expect(editManager.get('history').length).toEqual(0);
      });

      // Fields Save reads that are not Button.attributes (docs/task-management/2026-12-13_button-settings-undo-visit.md).
      it("is undoable when only the Language tab's words changed", function() {
        var visit = open({label: 'dog', translations_hash: {es: {label: 'perro'}}});
        cell().set('translations_hash', {es: {label: 'lobo'}});
        end_dialog_edit(editManager, visit);
        expect(editManager.get('history').length).toEqual(1);
      });

      it("is undoable when only the level chosen in its form changed", function() {
        var visit = open({label: 'dog'});
        cell().set('level_style', 'basic');
        cell().set('hidden_level', 2);
        end_dialog_edit(editManager, visit);
        expect(editManager.get('history').length).toEqual(1);
      });

      it("makes no step for the words and level form that opening itself wrote", function() {
        var visit = open({label: 'dog', translations_hash: {es: {label: 'perro'}}});
        cell().set('translations_hash', {es: {label: 'perro'}, fr: {label: 'chien'}});
        cell().set('level_style', 'none');
        cell().set('level_json', '{}');
        settle_dialog_edit(editManager, visit);
        end_dialog_edit(editManager, visit);
        expect(editManager.get('history').length).toEqual(0);
      });

      // Closing writes an empty inflections list into the words of every language it built a form for
      // (components/button-settings.js _runClosing), changed or not. Empty is the same as never set.
      it("makes no step for the empty inflections closing writes", function() {
        var visit = open({label: 'dog', translations_hash: {en: {}, es: {label: 'perro'}}});
        settle_dialog_edit(editManager, visit);
        cell().get('translations_hash').en.inflections = null;
        cell().get('translations_hash').es.inflections = null;
        end_dialog_edit(editManager, visit);
        expect(editManager.get('history').length).toEqual(0);
      });

      it("is undoable when the inflections a language had were cleared", function() {
        var visit = open({label: 'dog', translations_hash: {es: {label: 'perro', inflections: ['perros']}}});
        settle_dialog_edit(editManager, visit);
        cell().get('translations_hash').es.inflections = null;
        end_dialog_edit(editManager, visit);
        expect(editManager.get('history').length).toEqual(1);
      });

      ['pending_image', 'pending_sound'].forEach(function(field) {
        it("is undoable while a " + field + " the person chose is still saving", function() {
          var visit = open({label: 'dog'});
          var token = begin_pending_media(cell(), field, 'user');
          end_dialog_edit(editManager, visit);
          expect(editManager.get('history').length).toEqual(1);
          finish_pending_media(token, 'landed');
          reset_pending_media();
        });
      });

      it("keeps the edits before and after it as their own steps", function() {
        var visit = open({label: 'dog'});
        end_dialog_edit(editManager, visit);
        editManager.change_button(4, {label: 'cat'});
        visit = begin_dialog_edit(editManager, 4);
        type('label', ['w', 'wolf']);
        end_dialog_edit(editManager, visit);
        editManager.change_button(4, {label: 'cow'});
        expect(editManager.get('history').length).toEqual(3);
        ['wolf', 'cat', 'dog'].forEach(function(label) {
          editManager.undo();
          expect(cell().get('label')).toEqual(label);
        });
      });

      it("leaves alone a picture that arrives on another button while it is open", function() {
        editManager.setup(board);
        var buttons = [{id: 4, label: 'dog'}, {id: 5, label: 'cup'}, {id: 6, label: 'hat'}];
        board.set('model.buttons', buttons.map(function(b) { return Object.assign({}, b); }));
        board.set('ordered_buttons', [buttons.map(function(b) { return Button.create(Object.assign({}, b)); })]);
        var visit = begin_dialog_edit(editManager, 4);
        type('label', ['wolf']);
        // the automatic symbol writes its picture with no undo step (editManager.lucky_symbols)
        board.get('ordered_buttons')[0][1].set('image_id', 'img_cup');
        board.get('model.buttons')[1].image_id = 'img_cup';
        editManager.change_button(6, {image_id: 'img_hat'}); // a picked picture's upload landing
        end_dialog_edit(editManager, visit);
        editManager.undo();
        expect(cell().get('label')).toEqual('dog');
        expect(board.get('ordered_buttons')[0][1].get('image_id')).toEqual('img_cup');
        expect(board.get('ordered_buttons')[0][2].get('image_id')).toEqual('img_hat');
        expect(board.get('model.buttons').map(function(b) { return [b.label, b.image_id]; })).toEqual([['dog', undefined], ['cup', 'img_cup'], ['hat', 'img_hat']]);
      });

      it("ends when the history is cleared", function() {
        open({label: 'dog'});
        editManager.clear_history();
        editManager.change_button(4, {label: 'cat'});
        editManager.clear_text_edit();
        editManager.change_button(4, {label: 'cow'});
        expect(editManager.get('history').length).toEqual(2);
      });
    });

    // A picture or sound still uploading when the person presses undo or redo (utils/pending_media.js).
    describe("during an upload", function() {
      afterEach(function() { reset_pending_media(); });
      var current = function(id) { return editManager.find_button(id); };

      it("keeps the loading state on the button undo or redo rebuilt", function() {
        editManager.setup(board);
        var b = Button.create({id: 9301, label: 'cat'});
        board.set('ordered_buttons', [[b]]);
        editManager.change_button(9301, {label: 'dog'});
        var token = begin_pending_media(current(9301), 'pending_image', 'user');
        editManager.undo();
        expect(current(9301) === b).toEqual(false);
        expect(current(9301).get('label')).toEqual('cat');
        expect(current(9301).get('pending')).toEqual(true);
        editManager.redo();
        expect(current(9301).get('pending')).toEqual(true);
        finish_pending_media(token, 'landed');
        expect(current(9301).get('pending')).toEqual(false);
      });

      it("keeps the redo list when the upload lands, and redo keeps the picture", function() {
        editManager.setup(board);
        var b = Button.create({id: 9302, label: 'cat', image_id: 'img_old'});
        board.set('ordered_buttons', [[b]]);
        editManager.change_button(9302, {label: 'dog'});
        var token = begin_pending_media(current(9302), 'pending_image', 'user');
        editManager.undo();
        expect(editManager.get('future').length).toEqual(1);
        editManager.change_button(9302, {image_id: 'img_new', _media_landing: token});
        finish_pending_media(token, 'landed');
        expect(current(9302).get('image_id')).toEqual('img_new');
        expect(editManager.get('future').length).toEqual(1);
        editManager.redo();
        expect(current(9302).get('label')).toEqual('dog');
        expect(current(9302).get('image_id')).toEqual('img_new');
      });

      it("puts a picture that lands after undo into board.buttons when redo brings it back", function() {
        editManager.setup(board);
        board.set('model.buttons', [{id: 9304, label: 'cat', image_id: 'img_old'}]);
        board.set('ordered_buttons', [[Button.create({id: 9304, label: 'cat', image_id: 'img_old'})]]);
        editManager.change_button(9304, {label: 'dog'});
        var token = begin_pending_media(current(9304), 'pending_image', 'user');
        editManager.undo();
        editManager.change_button(9304, {image_id: 'img_new', _media_landing: token});
        finish_pending_media(token, 'landed');
        editManager.redo();
        var raw = board.get('model.buttons')[0];
        expect(raw.label).toEqual('dog');
        expect(raw.image_id).toEqual('img_new');
      });

      it("lets undo take the landed picture back off", function() {
        editManager.setup(board);
        var b = Button.create({id: 9303, label: 'cat', image_id: 'img_old'});
        board.set('ordered_buttons', [[b]]);
        editManager.change_button(9303, {label: 'dog'});
        var token = begin_pending_media(current(9303), 'pending_image', 'user');
        editManager.change_button(9303, {image_id: 'img_new', _media_landing: token});
        // the afterRender re-apply (services/content-grabbers.js) sends the same landing again
        editManager.change_button(9303, {image_id: 'img_new', _media_landing: token});
        finish_pending_media(token, 'landed');
        expect(current(9303).get('image_id')).toEqual('img_new');
        editManager.undo();
        expect(current(9303).get('label')).toEqual('dog');
        expect(current(9303).get('image_id')).toEqual('img_old');
        // a copy taken before the upload began keeps its own picture
        editManager.undo();
        expect(current(9303).get('label')).toEqual('cat');
        expect(current(9303).get('image_id')).toEqual('img_old');
        editManager.redo();
        editManager.redo();
        expect(current(9303).get('image_id')).toEqual('img_new');
      });

      it("undoes two overlapping landings in order, without bringing either picture back", function() {
        editManager.setup(board);
        var a = Button.create({id: 9305, label: 'cat', image_id: 'img_a_old'});
        var b = Button.create({id: 9306, label: 'dog', image_id: 'img_b_old'});
        board.set('ordered_buttons', [[a, b]]);
        var token_a = begin_pending_media(current(9305), 'pending_image', 'user');
        var token_b = begin_pending_media(current(9306), 'pending_image', 'user');
        editManager.change_button(9305, {image_id: 'img_a_new', _media_landing: token_a});
        finish_pending_media(token_a, 'landed');
        editManager.change_button(9306, {image_id: 'img_b_new', _media_landing: token_b});
        finish_pending_media(token_b, 'landed');
        editManager.undo();
        expect(current(9305).get('image_id')).toEqual('img_a_new');
        expect(current(9306).get('image_id')).toEqual('img_b_old');
        editManager.undo();
        expect(current(9305).get('image_id')).toEqual('img_a_old');
        expect(current(9306).get('image_id')).toEqual('img_b_old');
        editManager.redo();
        editManager.redo();
        expect(current(9305).get('image_id')).toEqual('img_a_new');
        expect(current(9306).get('image_id')).toEqual('img_b_new');
      });

      it("a picture landing on an empty cell is not empty when redo brings it back", function() {
        editManager.setup(board);
        var b = Button.create({id: 9307, empty: true});
        board.set('ordered_buttons', [[b]]);
        editManager.change_button(9307, {background_color: 'rgb(255, 255, 0)'});
        expect(current(9307).get('empty')).toEqual(true);
        var token = begin_pending_media(current(9307), 'pending_image', 'user');
        editManager.undo();
        editManager.change_button(9307, {image_id: 'img_new', _media_landing: token});
        finish_pending_media(token, 'landed');
        expect(current(9307).get('empty')).toEqual(false);
        editManager.redo();
        expect(current(9307).get('background_color')).toEqual('rgb(255, 255, 0)');
        expect(current(9307).get('image_id')).toEqual('img_new');
        expect(current(9307).get('empty')).toEqual(false);
      });

      // services/content-grabbers.js lands a recording with {sound, sound_id, _media_landing}.
      it("keeps the redo list when a recording lands, and redo keeps the sound", function() {
        editManager.setup(board);
        var b = Button.create({id: 9308, label: 'cat'});
        board.set('ordered_buttons', [[b]]);
        editManager.change_button(9308, {label: 'dog'});
        var token = begin_pending_media(current(9308), 'pending_sound', 'user');
        editManager.undo();
        var sound = EmberObject.create({id: 'snd_new', best_url: 'https://example.com/snd_new.mp3'});
        editManager.change_button(9308, {sound: sound, sound_id: 'snd_new', _media_landing: token});
        finish_pending_media(token, 'landed');
        expect(current(9308).get('sound_id')).toEqual('snd_new');
        expect(editManager.get('future').length).toEqual(1);
        editManager.redo();
        expect(current(9308).get('label')).toEqual('dog');
        expect(current(9308).get('sound_id')).toEqual('snd_new');
        expect(current(9308).get('local_sound_url')).toEqual(null);
      });

      it("still clears the redo list for an ordinary edit", function() {
        editManager.setup(board);
        var b = Button.create({id: 9304, label: 'cat'});
        board.set('ordered_buttons', [[b]]);
        editManager.change_button(9304, {label: 'dog'});
        editManager.undo();
        editManager.change_button(9304, {label: 'bird'});
        expect(editManager.get('future').length).toEqual(0);
      });
    });
  });

  describe("fake_button", function() {
    it("should create a valid fake button", function() {
      editManager.setup(board);
      var button = editManager.fake_button();
      expect(button.id).toBeLessThan(0);
      expect(button.get('label')).toEqual('');
      expect(button.get('image')).toEqual(undefined);
      expect(button.get('empty')).toEqual(true);
      expect(button.get('display_class')).toEqual('button b_ empty');
    });
  });

  describe("rows and columns", function() {
    it("should properly add a new row of fake buttons whose size matches the grid", function() {
      editManager.setup(board);
      var b = Button.create({id: 9});
      board.set('ordered_buttons', [[b]]);
      expect(editManager.get('history').length).toEqual(0);

      editManager.modify_size('row', 'add');
      var state = board.get('ordered_buttons');
      expect(state.length).toEqual(2);
      expect(state[1][0]).not.toEqual(null);
      expect(state[1][0].get('id') < 0).toEqual(true);
      expect(editManager.get('history').length).toEqual(1);

      editManager.modify_size('row', 'add', 0);
      state = board.get('ordered_buttons');
      expect(state.length).toEqual(3);
      expect(state[0][0]).not.toEqual(null);
      expect(state[0][0].get('id') < 0).toEqual(true);
      expect(editManager.get('history').length).toEqual(2);
    });

    it("should properly add a new column of fake buttons whose size matches the grid", function() {
      editManager.setup(board);
      var b = Button.create({id: 9});
      board.set('ordered_buttons', [[b]]);
      expect(editManager.get('history').length).toEqual(0);

      editManager.modify_size('column', 'add');
      var state = board.get('ordered_buttons');
      expect(state.length).toEqual(1);
      expect(state[0].length).toEqual(2);
      expect(state[0][1]).not.toEqual(null);
      expect(state[0][1].get('id') < 0).toEqual(true);
      expect(editManager.get('history').length).toEqual(1);

      editManager.modify_size('column', 'add', 0);
      state = board.get('ordered_buttons');
      expect(state.length).toEqual(1);
      expect(state[0].length).toEqual(3);
      expect(state[0][0]).not.toEqual(null);
      expect(state[0][0].get('id') < 0).toEqual(true);
      expect(editManager.get('history').length).toEqual(2);
    });

    it("should force at least one row", function() {
      editManager.setup(board);
      var b = Button.create({id: 9});
      board.set('ordered_buttons', [[b]]);
      expect(editManager.get('history').length).toEqual(0);

      editManager.modify_size('row', 'remove');
      var state = board.get('ordered_buttons');
      expect(state.length).toEqual(1);
      expect(state[0].length).toEqual(1);
      expect(editManager.get('history').length).toEqual(1);

      editManager.modify_size('row', 'remove');
      state = board.get('ordered_buttons');
      expect(state.length).toEqual(1);
      expect(state[0].length).toEqual(1);
      expect(editManager.get('history').length).toEqual(2);
    });

    it("should properly remove a row", function() {
      editManager.setup(board);
      var b = Button.create({id: 9});
      board.set('ordered_buttons', [[b]]);
      expect(editManager.get('history').length).toEqual(0);

      editManager.modify_size('row', 'remove');
      var state = board.get('ordered_buttons');
      expect(state.length).toEqual(1);
      expect(state[0].length).toEqual(1);
      expect(editManager.get('history').length).toEqual(1);

      editManager.modify_size('row', 'remove');
      state = board.get('ordered_buttons');
      expect(state.length).toEqual(1);
      expect(state[0].length).toEqual(1);
      expect(editManager.get('history').length).toEqual(2);

      editManager.modify_size('row', 'add');
      editManager.modify_size('column', 'add');
      editManager.modify_size('row', 'add');
      editManager.modify_size('row', 'remove');
      state = board.get('ordered_buttons');
      expect(state.length).toEqual(2);
      expect(state[0].length).toEqual(2);
    });

    it("should force at least one column", function() {
      editManager.setup(board);
      var b = Button.create({id: 9});
      board.set('ordered_buttons', [[b]]);
      expect(editManager.get('history').length).toEqual(0);

      editManager.modify_size('column', 'remove');
      var state = board.get('ordered_buttons');
      expect(state.length).toEqual(1);
      expect(state[0].length).toEqual(1);
      expect(editManager.get('history').length).toEqual(1);

      editManager.modify_size('column', 'remove');
      state = board.get('ordered_buttons');
      expect(state.length).toEqual(1);
      expect(state[0].length).toEqual(1);
      expect(editManager.get('history').length).toEqual(2);
    });

    it("should properly remove a column", function() {
      editManager.setup(board);
      var b = Button.create({id: 9});
      board.set('ordered_buttons', [[b]]);
      expect(editManager.get('history').length).toEqual(0);

      editManager.modify_size('column', 'remove');
      var state = board.get('ordered_buttons');
      expect(state.length).toEqual(1);
      expect(state[0].length).toEqual(1);
      expect(editManager.get('history').length).toEqual(1);

      editManager.modify_size('column', 'remove');
      state = board.get('ordered_buttons');
      expect(state.length).toEqual(1);
      expect(state[0].length).toEqual(1);
      expect(editManager.get('history').length).toEqual(2);

      editManager.modify_size('column', 'add');
      editManager.modify_size('row', 'add');
      editManager.modify_size('column', 'add');
      editManager.modify_size('column', 'remove');
      state = board.get('ordered_buttons');
      expect(state.length).toEqual(2);
      expect(state[0].length).toEqual(2);
    });
  });

  describe("painting", function() {
    it("should properly clear paint mode", function() {
      editManager.setup(board);
      editManager.paint_mode = {};
      board.set('paint_mode', true);
      editManager.clear_paint_mode();
      expect(board.get('paint_mode')).toEqual(false);
      expect(editManager.paint_mode).toEqual(null);
    });
    it("should allow setting a stroke", function() {
      editManager.setup(board);
      editManager.set_paint_mode('hide');
      expect(editManager.paint_mode.hidden).toEqual(true);
      expect(editManager.paint_mode.paint_id).not.toEqual(null);
      var last_id = editManager.paint_mode.paint_id;

      editManager.set_paint_mode('show');
      expect(editManager.paint_mode.hidden).toEqual(false);
      expect(editManager.paint_mode.paint_id).not.toEqual(null);
      expect(editManager.paint_mode.paint_id).not.toEqual(last_id);
      last_id = editManager.paint_mode.paint_id;

      editManager.set_paint_mode('#abf');
      expect(editManager.paint_mode.border).toEqual('rgb(17, 65, 255)');
      expect(editManager.paint_mode.fill).toEqual('rgb(170, 187, 255)');
      expect(editManager.paint_mode.paint_id).not.toEqual(last_id);
      last_id = editManager.paint_mode.paint_id;

      editManager.set_paint_mode('white');
      expect(editManager.paint_mode.border).toEqual('rgb(238, 238, 238)');
      expect(editManager.paint_mode.fill).toEqual('rgb(255, 255, 255)');
      expect(editManager.paint_mode.paint_id).not.toEqual(last_id);
      last_id = editManager.paint_mode.paint_id;

      editManager.set_paint_mode('#77aabbff');
      expect(editManager.paint_mode.border).toEqual('rgb(51, 89, 102)');
      expect(editManager.paint_mode.fill).toEqual('rgb(119, 170, 187)');
      expect(editManager.paint_mode.paint_id).not.toEqual(last_id);
      last_id = editManager.paint_mode.paint_id;

      editManager.set_paint_mode('#77002266');
      expect(editManager.paint_mode.border).toEqual('rgba(255, 17, 85, 0.4)');
      expect(editManager.paint_mode.fill).toEqual('rgba(119, 0, 34, 0.4)');
      expect(editManager.paint_mode.paint_id).not.toEqual(last_id);
      last_id = editManager.paint_mode.paint_id;
    });

    it("should allow setting part_of_speech on a paint stroke", function() {
      var b1 = Button.create({id: 123});
      var b2 = Button.create({id: 234, part_of_speech: 'noun', suggeseted_part_of_speech: 'noun'});
      var b3 = Button.create({id: 234, part_of_speech: 'noun', suggeseted_part_of_speech: 'verb'});
      board.set('ordered_buttons', [[b1, b2, b3]]);
      editManager.setup(board);
      editManager.set_paint_mode('#ff0000', null, 'noun');
      expect(editManager.paint_mode.fill).toEqual('rgb(255, 0, 0)');
      expect(editManager.paint_mode.part_of_speech).toEqual('noun');
      expect(editManager.get('history').length).toEqual(0);

      editManager.paint_button(123);
      expect(editManager.get('history').length).toEqual(1);
      expect(b1.get('border_color')).toEqual('rgb(102, 0, 0)');
      expect(b1.get('part_of_speech')).toEqual('noun');
      expect(b1.get('painted_part_of_speech')).toEqual('noun');
      expect(b2.get('border_color')).toEqual(undefined);
      expect(b2.get('background_color')).toEqual(undefined);
    });

    it("should appropriately update buttons using the current stroke", function() {
      var b1 = Button.create({id: 123});
      var b2 = Button.create({id: 234});
      board.set('ordered_buttons', [[b1, b2]]);
      editManager.setup(board);
      editManager.set_paint_mode('rgba(255, 0, 0, 0.5)');
      expect(editManager.get('history').length).toEqual(0);

      editManager.paint_button(123);
      expect(editManager.get('history').length).toEqual(1);
      expect(b1.get('border_color')).toEqual('rgba(102, 0, 0, 0.5)');
      expect(b1.get('background_color')).toEqual('rgba(255, 0, 0, 0.5)');
      expect(b2.get('border_color')).toEqual(undefined);
      expect(b2.get('background_color')).toEqual(undefined);

      editManager.paint_button(234);
      expect(editManager.get('history').length).toEqual(1);
      expect(b1.get('border_color')).toEqual('rgba(102, 0, 0, 0.5)');
      expect(b1.get('background_color')).toEqual('rgba(255, 0, 0, 0.5)');
      expect(b2.get('border_color')).toEqual('rgba(102, 0, 0, 0.5)');
      expect(b2.get('background_color')).toEqual('rgba(255, 0, 0, 0.5)');

      editManager.undo();
      expect(editManager.get('history').length).toEqual(0);
      var newb1 = board.get('ordered_buttons')[0][0];
      var newb2 = board.get('ordered_buttons')[0][1];
      expect(newb1.get('border_color')).toEqual(undefined);
      expect(newb1.get('background_color')).toEqual(undefined);
      expect(newb2.get('border_color')).toEqual(undefined);
      expect(newb2.get('background_color')).toEqual(undefined);
    });

    it("should create a new undo event when the stroke is reset", function() {
      var b1 = Button.create({id: 123});
      var b2 = Button.create({id: 234});
      board.set('ordered_buttons', [[b1, b2]]);
      editManager.setup(board);
      editManager.set_paint_mode('rgba(255, 0, 0, 0.5)');
      expect(editManager.get('history').length).toEqual(0);

      editManager.paint_button(123);
      expect(editManager.get('history').length).toEqual(1);
      expect(b1.get('border_color')).toEqual('rgba(102, 0, 0, 0.5)');
      expect(b1.get('background_color')).toEqual('rgba(255, 0, 0, 0.5)');
      expect(b2.get('border_color')).toEqual(undefined);
      expect(b2.get('background_color')).toEqual(undefined);

      editManager.set_paint_mode('rgba(124, 0, 0, 0.5)');
      editManager.paint_button(234);
      expect(editManager.get('history').length).toEqual(2);
      expect(b1.get('border_color')).toEqual('rgba(102, 0, 0, 0.5)');
      expect(b1.get('background_color')).toEqual('rgba(255, 0, 0, 0.5)');
      expect(b2.get('border_color')).toEqual('rgba(255, 22, 22, 0.5)');
      expect(b2.get('background_color')).toEqual('rgba(124, 0, 0, 0.5)');

      editManager.release_stroke();
      editManager.paint_button(123);
      expect(editManager.get('history').length).toEqual(3);
      expect(b1.get('border_color')).toEqual('rgba(255, 22, 22, 0.5)');
      expect(b1.get('background_color')).toEqual('rgba(124, 0, 0, 0.5)');
      expect(b2.get('border_color')).toEqual('rgba(255, 22, 22, 0.5)');
      expect(b2.get('background_color')).toEqual('rgba(124, 0, 0, 0.5)');
    });
  });

  describe("find_button", function() {
    beforeEach(function() {
      board.get('model').contextualized_buttons = function() {
        return [];
      };
    });

    it("should find matching button in the ordered_buttons list", function() {
      editManager.setup(board);
      board.set('ordered_buttons', [
        [{}, {}, {}],
        [
          {},
          {id: 1234, label: "chicken"},
          {id: 2345, label: "ham"}
        ]
      ]);
      var b = editManager.find_button(1234);
      expect(b).not.toEqual(null);
      expect(b.get('label')).toEqual("chicken");
      b = editManager.find_button(2345);
      expect(b).not.toEqual(null);
      expect(b.get('label')).toEqual("ham");
    });

    it("should find first empty button if specified", function() {
      editManager.setup(board);
      board.set('ordered_buttons', [
        [{}, {}, {empty: true, id: 999}],
        [
          {},
          {id: 1234, label: "chicken"},
          {id: 2345, label: "ham"}
        ]
      ]);
      var b = editManager.find_button('empty');
      expect(b).not.toEqual(null);
      expect(b.get('id')).toEqual(999);
    });
  });

  describe("lucky_symbol", function() {
    beforeEach(function() {
      stubBatchPartsOfSpeechAjax();
    });

    it("should search for and set a searched image based on the label", function() {
      editManager.setup(board);
      setEditMode(true);
      var button = Button.create({id: 1, label: "ham"});
      board.set('ordered_buttons', [[
        button
      ]]);
      var defer = RSVP.defer();
      var ajaxed = false;
      stubPictureSearch(function(library, label, user_name, locale) {
        ajaxed = true;
        expect(label).toEqual('ham');
        expect(locale).toEqual('en');
        return defer.promise;
      });
      stubPictureGrabber('save_image_preview', function(preview) {
        return RSVP.resolve(EmberObject.create({
          id: '134',
          get: function(key) {
            if (key === 'id') { return '134'; }
            if (key === 'best_url' || key === 'url') { return preview && preview.url; }
            return null;
          }
        }));
      });
      queryLog.defineFixture({
        method: 'GET',
        type: 'image',
        id: '134',
        response: RSVP.resolve({image: {id: '134', url: 'http://www.example.com/pic2.png'}})
      });
      queryLog.defineFixture({
        method: 'POST',
        type: 'image',
        response: RSVP.resolve({image: {id: '134', url: "http://www.example.com/pic2.png"}}),
        compare: function(object) {
          return object.get('license.type') === 'LGPL' &&
                  object.get('license.copyright_notice_url') === 'https://www.gnu.org/licenses/lgpl.html' &&
                  object.get('license.source_url') === 'http://www.example.com/' &&
                  object.get('license.author_name') === 'Bob Jones' &&
                  object.get('license.author_url') === '@bobjones' &&
                  object.get('url') === 'http://www.example.com/pic.png' &&
                  object.get('suggestion') === 'ham' &&
                  object.get('external_id') === 'bobs_pic';
        }
      });
      editManager.lucky_symbol(1);
      expect(button.get('pending_image')).toEqual(true);
      expect(ajaxed).toEqual(true);
      defer.resolve([{
        license: "LGPL",
        license_url: "https://www.gnu.org/licenses/lgpl.html",
        source_url: "http://www.example.com/",
        author: "Bob Jones",
        author_url: "@bobjones",
        image_url: "http://www.example.com/pic.png",
        id: "bobs_pic"
      }]);
      waitsFor(function() { return button.get('image_id') === '134'; });
      runs(function() {
        expect(button.get('image_id')).toEqual('134');
        expect(button.get('pending_image')).toEqual(false);
      });
    });

    it("should clear button's pending state when search returns no results", function() {
      editManager.setup(board);
      setEditMode(true);
      var button = Button.create({id: 1, label: "ham"});
      board.set('ordered_buttons', [[
        button
      ]]);
      var defer = RSVP.defer();
      var ajaxed = false;
      stubPictureSearch(function(library, label) {
        ajaxed = true;
        expect(label).toEqual('ham');
        return defer.promise;
      });
      editManager.lucky_symbol(1);
      expect(button.get('pending_image')).toEqual(true);
      expect(ajaxed).toEqual(true);


      queryLog.defineFixture({
        method: 'POST',
        type: 'image',
        response: RSVP.resolve({image: {id: '134', url: "http://www.example.com/pic2.png"}}),
        compare: function(object) {
          return object.get('license.type') === 'LGPL' &&
                  object.get('license.copyright_notice_url') === 'https://www.gnu.org/licenses/lgpl.html' &&
                  object.get('license.source_url') === 'http://www.example.com/' &&
                  object.get('license.author_name') === 'Bob Jones' &&
                  object.get('license.author_url') === '@bobjones' &&
                  object.get('url') === 'http://www.example.com/pic.png' &&
                  object.get('suggestion') === 'ham' &&
                  object.get('external_id') === 'bobs_pic';
        }
      });
      defer.resolve([]);
      expect(button.get('pending_image')).toEqual(true);
      waitsFor(function() { return button.get('pending_image') === false; });
      runs(function() {
        expect(button.get('image_id')).toEqual(undefined);
        expect(button.get('pending_image')).toEqual(false);
      });
    });
    it("should search for parts of speech data", function() {
      editManager.setup(board);
      setEditMode(true);
      var button = Button.create({id: 1, label: "ham"});
      board.set('ordered_buttons', [[
        button
      ]]);
      var defer = RSVP.defer();
      var ajaxed = false;
      stubOnPersistence('ajax', function(url, opts) {
        if(url == '/api/v1/search/batch_parts_of_speech' && opts.data.words == 'ham') {
          ajaxed = true;
          expect(opts.type).toEqual('GET');
          return defer.promise;
        } else {
          return RSVP.reject();
        }
      });
      editManager.lucky_symbol(1);
      expect(button.get('pending_image')).toEqual(true);
      expect(ajaxed).toEqual(true);

      queryLog.defineFixture({
        method: 'POST',
        type: 'image',
        response: RSVP.resolve({image: {id: '134', url: "http://www.example.com/pic2.png"}}),
        compare: function(object) {
          return object.get('license.type') == 'LGPL' &&
                  object.get('license.copyright_notice_url') == 'https://www.gnu.org/licenses/lgpl.html' &&
                  object.get('license.source_url') == 'http://www.example.com/' &&
                  object.get('license.author_name') == 'Bob Jones' &&
                  object.get('license.author_url') == '@bobjones' &&
                  object.get('url') == 'http://www.example.com/pic.png' &&
                  object.get('suggestion') == 'ham' &&
                  object.get('external_id') == 'bobs_pic';
        }
      });
      defer.resolve({
        results: {
          ham: { word: 'ham', types: ['noun'] }
        }
      });
      waitsFor(function() { return button.get('parts_of_speech_matching_word'); });
      runs(function() {
        expect(button.get('pending_image')).toEqual(false);
        expect(button.get('parts_of_speech_matching_word')).toEqual('ham');
        expect(button.get('background_color')).toEqual('#fca');
      });
    });
    it("should fail gracefully if the button doesn't have a label", function() {
      editManager.setup(board);
      setEditMode(true);
      var button = Button.create({id: 1});
      board.set('ordered_buttons', [[
        button
      ]]);
      var defer = RSVP.defer();
      var ajaxed = false;
      stubOnPersistence('ajax', function(url, opts) {
        ajaxed = true;
        return defer.promise;
      });
      editManager.lucky_symbol(1);
      expect(ajaxed).toEqual(false);
      expect(button.get('pending_image')).not.toEqual(true);
    });
    it("should fail gracefully on ajax error", function() {
      editManager.setup(board);
      setEditMode(true);
      var button = Button.create({id: 1, label: "onward"});
      board.set('ordered_buttons', [[
        button
      ]]);
      var defer = RSVP.defer();
      var ajaxed = false;
      stubPictureSearch(function(library, label) {
        if(label == 'onward') {
          ajaxed = true;
          return defer.promise;
        }
        return RSVP.reject();
      });
      editManager.lucky_symbol(1);
      expect(ajaxed).toEqual(true);
      expect(button.get('pending_image')).toEqual(true);
      defer.reject();
      waitsFor(function() { return button.get('pending_image') === false; });
      runs(function() {
        expect(button.get('pending_image')).toEqual(false);
      });
    });

    describe("when a manual image supersedes the automatic symbol", function() {
      var autoResult = [{license: 'private', image_url: 'https://example.com/test-auto.png', id: 'test_auto_pic'}];
      var autoImage = function() {
        return EmberObject.create({id: 'test-auto', url: 'https://example.com/test-auto.png'});
      };
      var manualImage = function() {
        return EmberObject.create({id: 'test-manual', url: 'https://example.com/test-manual.png', check_for_editable_license: function() { }});
      };
      var startLucky = function(button, saves) {
        editManager.setup(board);
        setEditMode(true);
        board.set('ordered_buttons', [[button]]);
        var search = RSVP.defer();
        stubPictureSearch(function() { return search.promise; });
        stubPictureGrabber('save_image_preview', function(preview) {
          var save = RSVP.defer();
          saves[preview.url.match(/test-manual/) ? 'manual' : 'auto'] = save;
          return save.promise;
        });
        editManager.lucky_symbol(1);
        expect(button.get('pending_image')).toEqual(true);
        search.resolve(autoResult);
      };

      it("should clear pending_image when the automatic save finishes after the manual image", function() {
        var button = Button.create({id: 1, label: "ham"});
        var saves = {};
        var autoSettled = false;
        startLucky(button, saves);
        waitsFor(function() { return saves.auto; });
        runs(function() {
          editManager.change_button(1, {image: manualImage(), image_id: 'test-manual', _picked_display_url: 'https://example.com/test-manual.png'});
          saves.auto.promise.then(function() { autoSettled = true; });
          saves.auto.resolve(autoImage());
        });
        waitsFor(function() { return autoSettled; });
        runs(function() {
          expect(button.get('image_id')).toEqual('test-manual');
          expect(button.get('pending_image')).toEqual(false);
        });
      });

      it("should keep the manual image when the automatic save was replacing a placeholder", function() {
        var button = Button.create({id: 1, label: "ham", local_image_url: 'https://example.com/test-empty_22_g.png'});
        button.set('image', EmberObject.create({id: 'test-placeholder', url: 'https://example.com/test-empty_22_g.png'}));
        button.set('image_id', 'test-placeholder');
        var saves = {};
        var autoSettled = false;
        startLucky(button, saves);
        waitsFor(function() { return saves.auto; });
        runs(function() {
          editManager.change_button(1, {image: manualImage(), image_id: 'test-manual', _picked_display_url: 'https://example.com/test-manual.png'});
          saves.auto.promise.then(function() { autoSettled = true; });
          saves.auto.resolve(autoImage());
        });
        waitsFor(function() { return autoSettled; });
        runs(function() {
          expect(button.get('image_id')).toEqual('test-manual');
          expect(button.get('image.id')).toEqual('test-manual');
          expect(button.get('pending_image')).toEqual(false);
        });
      });

      it("should keep pending_image set until both the manual and the automatic saves finish", function() {
        var button = Button.create({id: 1, label: "ham"});
        var saves = {};
        var manualSettled = false;
        var autoSettled = false;
        var settingsController = EmberObject.create({model: button});
        startLucky(button, saves);
        waitsFor(function() { return saves.auto; });
        runs(function() {
          contentGrabbers.pictureGrabber.setup(button, settingsController);
          settingsController.set('image_preview', {url: 'https://example.com/test-manual.png', license: {type: 'private'}});
          contentGrabbers.pictureGrabber.select_image_preview().then(function() { manualSettled = true; }, function() { manualSettled = true; });
          saves.manual.resolve(manualImage());
        });
        waitsFor(function() { return manualSettled; });
        runs(function() {
          expect(button.get('image_id')).toEqual('test-manual');
          expect(button.get('pending_image')).toEqual(true);
          saves.auto.promise.then(function() { autoSettled = true; });
          saves.auto.resolve(autoImage());
        });
        waitsFor(function() { return autoSettled; });
        runs(function() {
          contentGrabbers.unlink();
          expect(button.get('image_id')).toEqual('test-manual');
          expect(button.get('pending_image')).toEqual(false);
        });
      });

      it("should keep a manual image that lands after the automatic save but before it is applied", function() {
        var button = Button.create({id: 1, label: "ham"});
        var saves = {};
        var autoSettled = false;
        startLucky(button, saves);
        waitsFor(function() { return saves.auto; });
        runs(function() {
          // Registered after lucky_symbols' own handler, so this runs once the
          // automatic result was accepted but before its afterRender applies it.
          saves.auto.promise.then(function() {
            editManager.change_button(1, {image: manualImage(), image_id: 'test-manual', _picked_display_url: 'https://example.com/test-manual.png'});
            autoSettled = true;
          });
          saves.auto.resolve(autoImage());
        });
        waitsFor(function() { return autoSettled; });
        runs(function() {
          expect(button.get('image_id')).toEqual('test-manual');
          expect(button.get('image.id')).toEqual('test-manual');
          expect(button.get('pending_image')).toEqual(false);
        });
      });
    });

    it("should clear pending_image when starting the automatic save throws", function() {
      editManager.setup(board);
      setEditMode(true);
      var button = Button.create({id: 1, label: "ham"});
      board.set('ordered_buttons', [[button]]);
      var search = RSVP.defer();
      var threw = false;
      stubPictureSearch(function() { return search.promise; });
      stubPictureGrabber('save_image_preview', function() {
        threw = true;
        throw new Error('test synchronous failure');
      });
      editManager.lucky_symbol(1);
      expect(button.get('pending_image')).toEqual(true);
      search.resolve([{license: 'private', image_url: 'https://example.com/test-auto.png', id: 'test_auto_pic'}]);
      waitsFor(function() { return threw && button.get('pending_image') === false; });
      runs(function() {
        expect(button.get('pending_image')).toEqual(false);
        expect(button.get('image_id')).toEqual(undefined);
      });
    });

    it("should not apply an automatic symbol whose lookup was cancelled", function() {
      editManager.setup(board);
      setEditMode(true);
      var button = Button.create({id: 1, label: "ham"});
      board.set('ordered_buttons', [[button]]);
      var search = RSVP.defer();
      var save = RSVP.defer();
      var autoSettled = false;
      stubPictureSearch(function() { return search.promise; });
      var saveStarted = false;
      stubPictureGrabber('save_image_preview', function() { saveStarted = true; return save.promise; });
      editManager.lucky_symbol(1);
      search.resolve([{license: 'private', image_url: 'https://example.com/test-auto.png', id: 'test_auto_pic'}]);
      waitsFor(function() { return saveStarted; });
      runs(function() {
        cancel_pending_media();
        save.promise.then(function() { autoSettled = true; });
        save.resolve(EmberObject.create({id: 'test-auto', url: 'https://example.com/test-auto.png'}));
      });
      waitsFor(function() { return autoSettled; });
      runs(function() {
        expect(button.get('image_id')).toEqual(undefined);
        expect(button.get('pending_image')).toEqual(false);
        reset_pending_media();
      });
    });

    it("should not count a failed automatic lookup as a failed upload", function() {
      editManager.setup(board);
      setEditMode(true);
      var button = Button.create({id: 1, label: "ham"});
      board.set('ordered_buttons', [[button]]);
      var search = RSVP.defer();
      var result = null;
      stubPictureSearch(function() { return search.promise; });
      editManager.lucky_symbol(1);
      when_media_settled().then(function(res) { result = res; });
      search.reject({error: 'test lookup failure'});
      waitsFor(function() { return result; });
      runs(function() {
        expect(result.failed).toEqual(0);
        expect(button.get('pending_image')).toEqual(false);
        reset_pending_media();
      });
    });

    it("should clear pending_image once both lookups from Enter and blur finish", function() {
      editManager.setup(board);
      setEditMode(true);
      var button = Button.create({id: 1, label: "ham"});
      board.set('ordered_buttons', [[button]]);
      var search = RSVP.defer();
      var saves = [];
      stubPictureSearch(function() { return search.promise; });
      stubPictureGrabber('save_image_preview', function() {
        var save = RSVP.defer();
        saves.push(save);
        return save.promise;
      });
      editManager.lucky_symbol(1);
      editManager.lucky_symbol(1);
      search.resolve([{license: 'private', image_url: 'https://example.com/test-auto.png', id: 'test_auto_pic'}]);
      var settled = 0;
      waitsFor(function() { return saves.length === 2; });
      runs(function() {
        saves[0].promise.then(function() { settled++; });
        saves[0].resolve(EmberObject.create({id: 'test-auto', url: 'https://example.com/test-auto.png'}));
      });
      waitsFor(function() { return settled === 1; });
      runs(function() {
        expect(button.get('image_id')).toEqual('test-auto');
        expect(button.get('pending_image')).toEqual(true);
        saves[1].promise.then(function() { settled++; });
        saves[1].resolve(EmberObject.create({id: 'test-auto-2', url: 'https://example.com/test-auto.png'}));
      });
      waitsFor(function() { return settled === 2; });
      runs(function() {
        expect(button.get('image_id')).toEqual('test-auto');
        expect(button.get('pending_image')).toEqual(false);
      });
    });

    // #1399 section 2A. Scot's trace: kite looked up (503, 503, then 200 and the picture landed),
    // the tile renamed to drum, and no request for drum was ever sent, because the lookup only ran
    // for a button with no picture. Reproduced on the Modern page with scripted responses
    // (docs/task-management/2026-11-29_1399-board-editing-followups.md). Saved images are named
    // after the word SEARCHED (external_id), never the button's label when the answer lands, so a
    // late answer for the old word cannot pass as the new word's picture.
    var symbolResult = function(word) {
      return [{license: 'private', image_url: 'https://example.com/test-' + word + '.png', id: 'test_' + word}];
    };
    var stubSavesByWord = function(saved) {
      stubPictureGrabber('save_image_preview', function(preview) {
        var word = String(preview.external_id).replace(/^test_/, '');
        if(saved) { saved.push(word); }
        return RSVP.resolve(EmberObject.create({id: 'img-' + word, url: 'https://example.com/test-' + word + '.png'}));
      });
    };
    var manualImage = function() {
      return EmberObject.create({id: 'img-picked', url: 'https://example.com/test-picked.png', check_for_editable_license: function() { }});
    };
    // Every runs() block starts polling its own condition (the last waitsFor registered before it)
    // as soon as it is registered (tests/helpers/jasmine.js runs), so steps are chained explicitly:
    // each step waits until the previous step has RUN and ms have passed since.
    var steps = function() {
      var s = {n: 0, at: 0};
      return {
        done: function() { s.n++; s.at = Date.now(); },
        after: function(n, ms) { waitsFor(function() { return s.n >= n && Date.now() - s.at >= ms; }); }
      };
    };
    var landKite = function(button, searched, answer) {
      editManager.setup(board);
      setEditMode(true);
      board.set('ordered_buttons', [[button]]);
      stubPictureSearch(function(library, label) {
        searched.push(label);
        return answer(label);
      });
      editManager.lucky_symbol(1);
      waitsFor(function() { return button.get('image_id') === 'img-kite' && button.get('pending_image') === false; });
    };
    var afterKiteLanded = function(button, answer, act, check) {
      var searched = [];
      var step = steps();
      stubSavesByWord();
      landKite(button, searched, answer);
      runs(function() { act(); step.done(); });
      step.after(1, 100);
      runs(function() { check(searched); });
    };
    var symbolsFor = function(label) { return RSVP.resolve(symbolResult(label)); };

    it("should look up the new word when a tile with an automatic picture is renamed", function() {
      var button = Button.create({id: 1, label: "kite"});
      afterKiteLanded(button, symbolsFor, function() {
        editManager.change_button(1, {label: 'drum'});
        editManager.lucky_symbol(1);
      }, function(searched) {
        expect(searched).toEqual(['kite', 'drum']);
        expect(button.get('image_id')).toEqual('img-drum');
      });
    });

    it("should remove the old word's automatic picture when the new word has no symbol", function() {
      var button = Button.create({id: 1, label: "kite"});
      afterKiteLanded(button, function(label) { return RSVP.resolve(label === 'kite' ? symbolResult('kite') : []); }, function() {
        editManager.change_button(1, {label: 'zzqx'});
        editManager.lucky_symbol(1);
      }, function(searched) {
        expect(searched).toEqual(['kite', 'zzqx']);
        expect(button.get('image_id')).toEqual(null);
        expect(button.get('image')).toEqual(null);
        expect(button.get('pending_image')).toEqual(false);
      });
    });

    it("should leave no picture when the new word's lookup fails after a rename", function() {
      var button = Button.create({id: 1, label: "kite"});
      afterKiteLanded(button, function(label) { return label === 'kite' ? RSVP.resolve(symbolResult('kite')) : RSVP.reject('test lookup failure'); }, function() {
        editManager.change_button(1, {label: 'drum'});
        editManager.lucky_symbol(1);
      }, function(searched) {
        expect(searched).toEqual(['kite', 'drum']);
        expect(button.get('image_id')).toEqual(null);
        expect(button.get('pending_image')).toEqual(false);
      });
    });

    it("should keep a picture picked by hand when the tile is renamed", function() {
      var button = Button.create({id: 1, label: "kite"});
      afterKiteLanded(button, symbolsFor, function() {
        editManager.change_button(1, {image: manualImage(), image_id: 'img-picked', _picked_display_url: 'https://example.com/test-picked.png'});
        editManager.change_button(1, {label: 'drum'});
        editManager.lucky_symbol(1);
      }, function(searched) {
        expect(searched).toEqual(['kite']);
        expect(button.get('image_id')).toEqual('img-picked');
      });
    });

    it("should not search again when the label of a tile with its automatic picture is unchanged", function() {
      var button = Button.create({id: 1, label: "kite"});
      afterKiteLanded(button, symbolsFor, function() {
        // The label was typed (change_button marks it user_modified); leaving the field again
        // without changing it calls lucky_symbol again (label-field handleFocusOut).
        button.set('user_modified', true);
        editManager.lucky_symbol(1);
      }, function(searched) {
        expect(searched).toEqual(['kite']);
        expect(button.get('image_id')).toEqual('img-kite');
      });
    });

    var renameWhileLookingUp = function(order) {
      editManager.setup(board);
      setEditMode(true);
      var button = Button.create({id: 1, label: "kite"});
      board.set('ordered_buttons', [[button]]);
      var searches = {};
      stubPictureSearch(function(library, label) {
        searches[label] = RSVP.defer();
        return searches[label].promise;
      });
      var saved = [];
      var step = steps();
      stubSavesByWord(saved);
      editManager.lucky_symbol(1);
      editManager.change_button(1, {label: 'drum'});
      editManager.lucky_symbol(1);
      expect(Object.keys(searches).sort()).toEqual(['drum', 'kite']);
      waitsFor(function() { return true; });
      runs(function() { searches[order[0]].resolve(symbolResult(order[0])); step.done(); });
      step.after(1, 50);
      runs(function() { searches[order[1]].resolve(symbolResult(order[1])); step.done(); });
      step.after(2, 100);
      runs(function() {
        expect(saved).toEqual(['drum']);
        expect(button.get('image_id')).toEqual('img-drum');
        expect(button.get('pending_image')).toEqual(false);
      });
    };

    it("should drop the old word's answer when it arrives after a rename, before the new word's", function() {
      renameWhileLookingUp(['kite', 'drum']);
    });

    it("should drop the old word's answer when it arrives after a rename, after the new word's", function() {
      renameWhileLookingUp(['drum', 'kite']);
    });

    // #1399 section 2B. A failed automatic lookup was silent: no picture and no message. The tile
    // now carries auto_symbol_status ('failed' or 'none'; not a saved attribute) for the tile message
    // (components/auto-symbol-status), cleared when a lookup starts or a picture lands.
    it("should mark a tile whose automatic lookup failed, and clear it when a retry finds a picture", function() {
      var button = Button.create({id: 1, label: "lamp"});
      var answers = [RSVP.reject('test lookup failure'), RSVP.resolve(symbolResult('lamp'))];
      var searched = [];
      var step = steps();
      stubSavesByWord();
      editManager.setup(board);
      setEditMode(true);
      board.set('ordered_buttons', [[button]]);
      stubPictureSearch(function(library, label) { searched.push(label); return answers.shift(); });
      editManager.lucky_symbol(1);
      waitsFor(function() { return button.get('pending_image') === false; });
      runs(function() {
        expect(button.get('auto_symbol_status')).toEqual('failed');
        editManager.lucky_symbol(1);
        expect(button.get('auto_symbol_status')).toEqual(null);
        step.done();
      });
      step.after(1, 100);
      runs(function() {
        expect(searched).toEqual(['lamp', 'lamp']);
        expect(button.get('image_id')).toEqual('img-lamp');
        expect(button.get('auto_symbol_status')).toEqual(null);
      });
    });

    it("should mark a word that has no symbol differently from a failed lookup", function() {
      var button = Button.create({id: 1, label: "zzqx"});
      editManager.setup(board);
      setEditMode(true);
      board.set('ordered_buttons', [[button]]);
      stubPictureSearch(function() { return RSVP.resolve([]); });
      editManager.lucky_symbol(1);
      waitsFor(function() { return button.get('pending_image') === false; });
      runs(function() {
        expect(button.get('auto_symbol_status')).toEqual('none');
        expect(button.get('image_id')).toEqual(undefined);
      });
    });

    it("should not mark a renamed tile with the old word's failed lookup", function() {
      editManager.setup(board);
      setEditMode(true);
      var button = Button.create({id: 1, label: "kite"});
      board.set('ordered_buttons', [[button]]);
      var searches = {};
      stubPictureSearch(function(library, label) {
        searches[label] = RSVP.defer();
        return searches[label].promise;
      });
      var step = steps();
      stubSavesByWord();
      editManager.lucky_symbol(1);
      editManager.change_button(1, {label: 'drum'});
      editManager.lucky_symbol(1);
      waitsFor(function() { return true; });
      runs(function() { searches.drum.resolve(symbolResult('drum')); step.done(); });
      step.after(1, 50);
      runs(function() { searches.kite.reject('test lookup failure'); step.done(); });
      step.after(2, 100);
      runs(function() {
        expect(button.get('image_id')).toEqual('img-drum');
        expect(button.get('auto_symbol_status')).toEqual(null);
      });
    });

    it("should search the last library selected by the user", function() {
      stashesForTests().set('last_image_library', 'lessonpix');
      stashesForTests().set('last_image_library_at', String((new Date()).getTime()));
      editManager.setup(board);
      setEditMode(true);
      var button = Button.create({id: 1, label: "onward"});
      board.set('ordered_buttons', [[
        button
      ]]);
      var searched = false;
      stubPictureSearch(function(library, text, user_name, locale) {
        expect(library).toEqual('lessonpix');
        expect(text).toEqual('onward');
        expect(locale).toEqual('en');
        searched = true;
        return RSVP.reject();
      });
      editManager.lucky_symbol(1);
      expect(button.get('pending_image')).toEqual(true);
      waitsFor(function() { return searched; });
      runs(function() {
        expect(searched).toEqual(true);
      });
      waitsFor(function() { return button.get('pending_image') === false; });
      runs(function() {
        expect(button.get('pending_image')).toEqual(false);
      });
    });

    it("should fall back to the default library if searching in a protected library fails", function() {
      stashesForTests().set('last_image_library', 'lessonpix');
      stashesForTests().set('last_image_library_at', String((new Date()).getTime()));
      editManager.setup(board);
      stubOnPersistence('ajax', function(url) {
        if (url === '/api/v1/search/batch_parts_of_speech') {
          return RSVP.resolve({ results: {} });
        }
        return RSVP.reject();
      });
      setEditMode(true);
      var button = Button.create({id: 1, label: "onward"});
      board.set('ordered_buttons', [[
        button
      ]]);
      var searched = false;
      stubPictureGrabber('open_symbols_search', function(text) {
        expect(text).toEqual('onward');
        searched = true;
        return RSVP.reject();
      });
      editManager.lucky_symbol(1);
      expect(button.get('pending_image')).toEqual(true);
      waitsFor(function() { return searched; });
      runs(function() {
        expect(searched).toEqual(true);
      });
      waitsFor(function() { return button.get('pending_image') === false; });
      runs(function() {
        expect(button.get('pending_image')).toEqual(false);
      });
    });
  });

  describe("process_for_saving", function() {
    it("should update attributes for buttons", function() {
      prepareSaveGrid(board, [
        [
          { id: 1, label: 'hat', image_id: 1, sound_id: 2, vocalization: 'hat', background_color: 'mahogany', border_color: '#88aabbff' },
          { id: 2, label: 'happen', image_id: 1, sound_id: 3, vocalization: 'it happened', background_color: 'rgb(255, 0, 0)', border_color: 'rbg(300, 100, 0)' }
        ],
        [
          { id: 3, label: 'cheese', background_color: '#abf', border_color: 'hsv(320, 100%, 59%)' },
          null
        ]
      ]);
      var state = editManager.process_for_saving();

      expect(state.buttons.length).toEqual(3);
      expect(state.grid).toEqual({
        rows: 2,
        columns: 2,
        order: [[1, 2],[3, null]]
      });
      expect(state.buttons[0]).toEqual({
        id: 1,
        label: 'hat',
        image_id: 1,
        sound_id: 2,
        border_color: 'rgb(136, 170, 187)',
        link_disabled: false,
        blocking_speech: false,
        hidden: false,
        add_vocalization: true,
        hide_label: false,
        home_lock: false,
        meta_home: false
      });
      expect(state.buttons[1]).toEqual({
        id: 2,
        label: 'happen',
        image_id: 1,
        sound_id: 3,
        vocalization: 'it happened',
        background_color: 'rgb(255, 0, 0)',
        link_disabled: false,
        blocking_speech: false,
        hidden: false,
        add_vocalization: true,
        hide_label: false,
        home_lock: false,
        meta_home: false
      });
      expect(state.buttons[2]).toEqual({
        id: 3,
        label: 'cheese',
        background_color: 'rgb(170, 187, 255)',
        border_color: 'rgb(150, 0, 100)',
        link_disabled: false,
        blocking_speech: false,
        hidden: false,
        add_vocalization: true,
        hide_label: false,
        home_lock: false,
        meta_home: false
      });
    });

    it("should set part_of_speech attributes for buttons", function() {
      prepareSaveGrid(board, [
        [
          { id: 1, label: 'hat', image_id: 1, sound_id: 2, vocalization: 'hat', background_color: 'mahogany', border_color: '#88aabbff', part_of_speech: 'noun', suggested_part_of_speech: 'verb' },
          { id: 2, label: 'happen', image_id: 1, sound_id: 3, vocalization: 'it happened', background_color: 'rgb(255, 0, 0)', border_color: 'rbg(300, 100, 0)', part_of_speech: 'noun', painted_part_of_speech: 'noun' }
        ],
        [
          { id: 3, label: 'cheese', background_color: '#abf', border_color: 'hsv(320, 100%, 59%)' },
          null
        ]
      ]);
      var state = editManager.process_for_saving();

      expect(state.buttons.length).toEqual(3);
      expect(state.grid).toEqual({
        rows: 2,
        columns: 2,
        order: [[1, 2],[3, null]]
      });
      expect(state.buttons[0]).toEqual({
        id: 1,
        label: 'hat',
        image_id: 1,
        sound_id: 2,
        border_color: 'rgb(136, 170, 187)',
        link_disabled: false,
        blocking_speech: false,
        hidden: false,
        hide_label: false,
        part_of_speech: 'noun',
        suggested_part_of_speech: 'verb',
        add_vocalization: true,
        home_lock: false,
        meta_home: false
      });
      expect(state.buttons[1]).toEqual({
        id: 2,
        label: 'happen',
        image_id: 1,
        sound_id: 3,
        vocalization: 'it happened',
        background_color: 'rgb(255, 0, 0)',
        link_disabled: false,
        blocking_speech: false,
        hidden: false,
        hide_label: false,
        part_of_speech: 'noun',
        painted_part_of_speech: 'noun',
        add_vocalization: true,
        home_lock: false,
        meta_home: false
      });
      expect(state.buttons[2]).toEqual({
        id: 3,
        label: 'cheese',
        background_color: 'rgb(170, 187, 255)',
        border_color: 'rgb(150, 0, 100)',
        link_disabled: false,
        blocking_speech: false,
        hidden: false,
        add_vocalization: true,
        home_lock: false,
        meta_home: false,
        hide_label: false
      });
    });

    it("should clear removed buttons", function() {
      prepareSaveGrid(board, [
        [
          { id: 1, sound_id: 2, vocalization: 'hat', background_color: 'mahogany', border_color: '#88aabbff' },
          { id: 2, label: 'happen', image_id: 1, sound_id: 3, vocalization: 'it happened', background_color: 'rgb(255, 0, 0)', border_color: 'rbg(300, 100, 0)' }
        ],
        [
          { id: 3, label: 'cheese', background_color: '#abf', border_color: 'hsv(320, 100%, 59%)' },
          null
        ]
      ]);
      var state = editManager.process_for_saving();

      expect(state.buttons.length).toEqual(2);
      expect(state.grid).toEqual({
        rows: 2,
        columns: 2,
        order: [[null, 1],[2, null]]
      });
      expect(state.buttons[0]).toEqual({
        id: 1,
        label: 'happen',
        image_id: 1,
        sound_id: 3,
        vocalization: 'it happened',
        link_disabled: false,
        blocking_speech: false,
        background_color: 'rgb(255, 0, 0)',
        hidden: false,
        add_vocalization: true,
        hide_label: false,
        home_lock: false,
        meta_home: false
      });
      expect(state.buttons[1]).toEqual({
        id: 2,
        label: 'cheese',
        background_color: 'rgb(170, 187, 255)',
        border_color: 'rgb(150, 0, 100)',
        link_disabled: false,
        blocking_speech: false,
        hidden: false,
        add_vocalization: true,
        hide_label: false,
        home_lock: false,
        meta_home: false
      });
    });

    it("should handle integration buttons", function() {
      prepareSaveGrid(board, [
        [{ id: 1, label: 'okay hat', vocalization: 'hat', integration: { okay: true }, background_color: 'mahogany', border_color: '#88aabbff' }, null],
        [null, null]
      ]);
      var state = editManager.process_for_saving();

      expect(state.buttons.length).toEqual(1);
      expect(state.grid).toEqual({
        rows: 2,
        columns: 2,
        order: [[1, null],[null, null]]
      });
      expect(state.buttons[0]).toEqual({
        id: 1,
        label: 'okay hat',
        integration: {okay: true},
        vocalization: 'hat',
        link_disabled: false,
        blocking_speech: false,
        border_color: 'rgb(136, 170, 187)',
        hidden: false,
        add_vocalization: false,
        hide_label: false,
        home_lock: false,
        meta_home: false
      });
    });

    it('should set translations if defined for a button', function() {
      var buttons = prepareSaveGrid(board, [
        [{ id: 1, label: 'okay hat', vocalization: 'hat', integration: { okay: true }, background_color: 'mahogany', border_color: '#88aabbff' }, null],
        [null, null]
      ]);
      buttons[0].set('translations', [{ 245: {} }]);
      var state = editManager.process_for_saving();

      expect(state.buttons.length).toEqual(1);
      expect(state.grid).toEqual({
        rows: 2,
        columns: 2,
        order: [[1, null],[null, null]]
      });
      expect(state.buttons[0]).toEqual({
        id: 1,
        label: 'okay hat',
        integration: {okay: true},
        vocalization: 'hat',
        link_disabled: false,
        blocking_speech: false,
        border_color: 'rgb(136, 170, 187)',
        hidden: false,
        add_vocalization: false,
        hide_label: false,
        home_lock: false,
        meta_home: false,
        translations: [{245: {}}]
      });
    });

    it('should handle level modifications', null);

    it('should clear level modifications for none level_style', null);

    it('should parse JSON for advanced level_style', null);
    
    it('should clear and apply level modifications attributes that are only set on pre', null);

    it('should clear and apply level modifications attributes that are only set on override', null);

    it('should clear and apply level modifications that match for every level they are set on', null);
  });

  describe("process_for_displaying", function() {
    afterEach(function() {
      app_state.set('speak_mode', false);
      if (LingoLinq.appState && typeof LingoLinq.appState.set === 'function') {
        LingoLinq.appState.set('speak_mode', false);
      }
      persistenceTarget().set('online', true);
    });

    it("should only reload the model (in the route setup, prolly should be moved) if it is missing content data");
    it("should build ordered_buttons correctly", function() {
      board.set('model.buttons', [{id: 1, label: 'hat'}, {id: 2, label: 'crow'}]);
      board.set('model.grid', {
        rows: 2,
        columns: 2,
        order: [[2, 1], [null, null]]
      });
      expect(board.get('ordered_buttons')).toEqual(undefined);
      editManager.setup(board);
      editManager.process_for_displaying();
      // highlight_button is sent by a later step than the one that sets ordered_buttons, so wait for both
      // before checking the messages (waiting for ordered_buttons alone made this assertion timing-dependent).
      waitsFor(function() { return board.get('ordered_buttons') && (board.sent_messages || []).indexOf('highlight_button') >= 0; });
      runs(function() {
        expect(board.get('ordered_buttons')).not.toEqual(undefined);
        expect(board.get('ordered_buttons')[0][0].get('label')).toEqual('crow');
        expect(board.get('ordered_buttons')[0][1].get('label')).toEqual('hat');
        expect(board.get('ordered_buttons')[1][0].get('id')).toEqual(-1);
        expect(board.get('ordered_buttons')[1][1].get('id')).toEqual(-2);
        expect(board.sent_messages).toEqual(['check_scanning', 'highlight_button']);
      });
    });
    it("should not set ordered_buttons if in offline mode and images or sounds not found locally", function() {
      board.set('model.buttons', [{id: 1, label: 'pic', image_id: '123', sound_id: '123'}]);
      board.set('model.grid', {
        rows: 1,
        columns: 1,
        order: [[1]]
      });
      editManager.setup(board);
      persistenceTarget().set('online', false);
      board.get('model').set('no_lookups', true);
      editManager.process_for_displaying();

      var button = null;
      waitsFor(function() { return board.get('model.pending_buttons'); });
      runs(function() {
        expect(board.get('ordered_buttons')).toEqual(null);
        expect(board.get('model.pending_buttons')).not.toEqual(null);
        button = board.get('model.pending_buttons')[0];
      });
      waitsFor(function() {
        return button && button.get('content_status') == 'missing';
      });
      runs();
    });
    it("should retrieve local image and sound records", function() {
      LingoLinq.store.push({data: {type: 'image', id: '123', attributes: {
        id: '123', url: 'http://www.example.com/pic.png'
      }}});
      LingoLinq.store.push({data: {type: 'sound', id: '123', attributes: {
        id: '123', url: 'http://www.example.com/pic.png'
      }}});
      board.set('model.buttons', [{id: 1, label: 'pic', image_id: '123', sound_id: '123'}]);
      board.set('model.grid', {
        rows: 1,
        columns: 1,
        order: [[1]]
      });
      board.set('model.image_urls', {
        '123': 'http://www.example.com/pic.png'
      });
      board.set('model.sound_urls', {
        '123': 'http://www.example.com/pic.png'
      });
      editManager.setup(board);
      persistence.primed = true;
      editManager.process_for_displaying();
      var button = null;
      waitsFor(function() { return board.get('ordered_buttons'); });
      runs(function() {
        expect(board.get('ordered_buttons')).not.toEqual(null);
        button = board.get('ordered_buttons')[0][0];
      });
      waitsFor(function() { return button && button.get('content_status') == 'ready'; });
      runs();
    });
    it("should fail when remove image and sound records aren't found", function() {
      persistenceTarget().set('online', false);
      board.set('model.buttons', [{id: 1, label: 'pic', image_id: '125', sound_id: '125'}]);
      board.set('model.grid', {
        rows: 1,
        columns: 1,
        order: [[1]]
      });
      persistence.primed = true;
      editManager.setup(board);
      editManager.process_for_displaying();
      waitsFor(function() { return board.get('model.pending_buttons'); });
      var button = null;
      runs(function() {
        expect(board.get('ordered_buttons')).toEqual(null);
        expect(board.get('model.pending_buttons')).not.toEqual(null);
        button = board.get('model.pending_buttons')[0];
      });
      waitsFor(function() { return button && button.get('content_status') == 'errored'; });
      runs(function() {
        expect(board.get('ordered_buttons')).toEqual(null);
      });
    });
    it("should retrieve remote image and sound records", function() {
      LingoLinq.store.push({data: {type: 'image', id: '126', attributes: {
        id: '126', url: 'http://www.example.com/pic.png'
      }}});
      LingoLinq.store.push({data: {type: 'sound', id: '126', attributes: {
        id: '126', url: 'http://www.example.com/sound.mp3'
      }}});
      board.set('model.buttons', [{id: 1, label: 'pic', image_id: '126', sound_id: '126'}]);
      board.set('model.grid', {
        rows: 1,
        columns: 1,
        order: [[1]]
      });
      board.set('model.image_urls', {
        '126': 'http://www.example.com/pic.png'
      });
      board.set('model.sound_urls', {
        '126': 'http://www.example.com/sound.mp3'
      });
      editManager.setup(board);
      persistence.primed = true;
      persistenceTarget().set('online', true);
      editManager.process_for_displaying();
      var button = null;
      waitsFor(function() { return board.get('ordered_buttons'); });
      runs(function() {
        expect(board.get('ordered_buttons')).not.toEqual(null);
        button = board.get('ordered_buttons')[0][0];
      });
      waitsFor(function() { return button && button.get('content_status') == 'ready'; });
      runs(function() {
        expect(button.get('image')).not.toEqual(null);
      });
    });
    it("should call lucky_symbol for any new buttons that have a suggestion set", function() {
      editManager.setup(board);
      board.set('model.buttons', [{id: 1, label: 'cow', suggest_symbol: 'cow'}]);
      board.set('model.grid', {
        rows: 3,
        columns: 2,
        order: [[null, null],[1, null],[null, null]]
      });
      var called = false;
      stub(editManager, 'lucky_symbol', function(id) {
        called = true;
        expect(id).toEqual(1);
      });
      editManager.process_for_displaying();
      waitsFor(function() { return called; });
      runs(function() {
        expect(board.get('model.found_content_locally')).toEqual(true);
      });
    });
    it("should do nothing if grid is not defined", function() {
      editManager.setup(board);
      editManager.process_for_displaying();
      expect(board.get('ordered_buttons')).toEqual(undefined);
    });

    it("should use the board's image_urls hash if defined", function() {
      LingoLinq.store.push({data: {type: 'image', id: '123', attributes: {
        id: '123', url: 'http://www.example.com/pic.png'
      }}});
      LingoLinq.store.push({data: {type: 'sound', id: '123', attributes: {
        id: '123', url: 'http://www.example.com/sound.mp3'
      }}});
      board.set('model.buttons', [{id: 1, label: 'pic', image_id: '123', sound_id: '123'}]);
      var p = persistenceTarget();
      p.url_cache = {
        'http://www.example.com/pic.png': 'file://pic.png',
        'http://www.example.com/sound.mp3': 'file://sound.mp3'
      };
      p.url_uncache = p.url_uncache || {};
      board.set('model.image_urls', {
        '123': 'http://www.example.com/pic.png'
      });
      board.set('model.sound_urls', {
        '123': 'http://www.example.com/sound.mp3'
      });
      board.set('model.grid', {
        rows: 1,
        columns: 1,
        order: [[1]]
      });
      editManager.setup(board);
      editManager.process_for_displaying();
      var button = null;
      waitsFor(function() { return board.get('ordered_buttons'); });
      runs(function() {
        expect(board.get('ordered_buttons')).not.toEqual(null);
        button = board.get('ordered_buttons')[0][0];
        expect(button.get('local_image_url')).toEqual('file://pic.png');
        expect(button.get('local_sound_url')).toEqual('file://sound.mp3');
      });
      waitsFor(function() { return button && button.get('content_status') == 'ready'; });
      runs();
    });

    it('should pull the correct translations', function() {
      app_state.set('label_locale', 'es');
      app_state.set('vocalization_locale', 'fr');
      var model = LingoLinq.store.createRecord('board');
      model.set('buttons', [
        {id: 1, label: 'fast'},
        {id: 2, label: 'jump', vocalization: 'jumping'}
      ]);
      model.set('translations', {
        1: {
          en: {
            label: 'fast'
          },
          es: {
            label: 'zoom',
            vocalization: 'zoom-zoom'
          },
          fr: {
            label: 'wee',
            vocalization: 'wee-wee'
          }
        },
        2: {
          en: {
            label: 'jump',
            vocalization: 'jumping'
          },
          es: {
            label: 'leap'
          },
          fr: {
            label: 'above'
          }
        }
      });
      board.set('model', model);
      board.set('model.grid', {
        rows: 1,
        columns: 2,
        order: [[1, 2]]
      });
      editManager.setup(board);
      editManager.process_for_displaying();
      waitsFor(function() { return board.get('ordered_buttons'); });
      runs(function() {
        expect(board.get('ordered_buttons')).not.toEqual(null);
        expect(board.get('ordered_buttons')[0][0].get('label')).toEqual('zoom');
        expect(board.get('ordered_buttons')[0][0].get('vocalization')).toEqual('wee-wee');
        expect(board.get('ordered_buttons')[0][1].get('label')).toEqual('leap');
        expect(board.get('ordered_buttons')[0][1].get('vocalization')).toEqual('above');
      });
    });
  });

  describe("image editing in iframe", function() {
    it("should allow setting a stashed image", function() {
      editManager.stash_image({url: 'abc'});
      expect(editManager.stashedImage).toEqual({url: "abc"});
    });

    it("should post a request for image data properly", function() {
      editManager.stash_image({url: "http://www.example.com/pic.png"});
      window.postMessage('imageDataRequest', '*');
      waitsFor(function() { return editManager.imageEditorSource; });
      runs(function() {
        expect(editManager.imageEditorSource).toEqual(window);

        var called = false;
        $(window).bind('message', function(event) {
          event = event.originalEvent || event;
          if(event && event.data == 'imageDataRequest') {
            called = true;
          }
        });
        var called_again = false;
        editManager.get_edited_image().then(function() {
          called_again = true;
        }, function() {
          called_again = true;
        });
        waitsFor(function() { return called; });
        runs(function() {
          expect(!!editManager.imageEditingCallback).toEqual(true);
        });
        waitsFor(function() { return called_again; });
        runs();
      });
    });
    it("should trigger the editor callback if set", function() {
      var called = false;
      editManager.imageEditingCallback = function() {
        called = true;
      };
      window.postMessage('data:image/png;base64,0000', '*');
      waitsFor(function() { return called; });
      runs();
    });
  });

  describe("copy_board", function() {
    it("should create a new board using the old board's settings", function() {
      stub(modal, 'flash', function() { });
      var b = LingoLinq.store.createRecord('board', {
        key: 'example/fred',
        buttons: [],
        grid: {}
      });
      var found = false;
      var promise = RSVP.reject({stub: true});
      promise.then(null, function() { });
      queryLog.defineFixture({
        method: 'POST',
        type: 'board',
        response: promise,
        compare: function(object) {
          found = true;
          return true;
        }
      });
      var rejected = false;
      editManager.copy_board(b, null, copyBoardUser()).then(null, function() { rejected = true; });
      waitsFor(function() { return found && rejected; });
      runs();
    });

    it("should create a copy using the source board global id as parent", function() {
      stub(modal, 'flash', function() { });
      var b = LingoLinq.store.createRecord('board', {
        key: 'example/fred',
        _actual_id: '1_1',
        buttons: [],
        grid: {}
      });
      var found = false;
      queryLog.defineFixture({
        method: 'POST',
        type: 'board',
        response: RSVP.resolve({board: {id: '1_2', key: 'example/copy'}}),
        compare: function(object) {
          if (object.get('parent_board_id') === '1_1') {
            found = true;
            return true;
          }
          return false;
        }
      });
      stubBoardReload('1_2', {board: {id: '1_2', key: 'example/copy'}});
      stubCopyBoardSideEffects(b);
      // copy_board settles after reloading the copy, which is fetched in the same flush as the copy's
      // button set (app/utils/edit_manager.js:2749-2768): waiting for it covers both fetches.
      var settled = false;
      editManager.copy_board(b, null, copyBoardUser()).then(function() { settled = true; }, function() { settled = true; });
      waitsFor(function() { return found && settled; });
      runs();
    });

    it("should preserve existing links if specified", function() {
      stub(modal, 'flash', function() { });
      var model = {
        id: '1_1',
        key: 'example/fred',
        buttons: [{id: 1, load_board: {key: 'asdf', id: '1_2'}}],
        grid: {}
      };
      var model2 = {
        id: '1_2',
        key: 'example/fred2',
        buttons: [{id: 1, load_board: {key: 'asdf', id: '1_2'}}],
        grid: {}
      };
      var b = LingoLinq.store.createRecord('board', model);
      var found = false;
      var promise = RSVP.resolve({board: model2});
      queryLog.defineFixture({
        method: 'POST',
        type: 'board',
        response: promise,
        compare: function(object) {
          found = true;
          return true;
        }
      });
      stubBoardReload('1_2', {board: model2});
      stubCopyBoardSideEffects(b);
      var copy = null;
      editManager.copy_board(b, 'keep_links', copyBoardUser()).then(function(res) { copy = res; });
      waitsFor(function() { return found && copy; });
      runs(function() {
        expect(copy.get('linked_boards').length).toEqual(1);
        expect(copy.get('buttons')[0].id).toEqual(1);
      });
    });

    it("should remove board links if specified", function() {
      stub(modal, 'flash', function() { });
      var model = {
        id: '1_1',
        key: 'example/fred',
        buttons: [{id: 1, load_board: {key: 'asdf', id: '1_2'}}],
        grid: {}
      };
      var model2 = {
        id: '1_2',
        key: 'example/fred',
        buttons: [{id: 1, load_board: {key: 'asdf', id: '1_2'}}],
        grid: {}
      };
      var b = LingoLinq.store.createRecord('board', model2);
      var found = false;
      var modelNoLinks = {
        id: '1_1',
        key: 'example/fred',
        buttons: [{id: 1}],
        grid: {}
      };
      var postPromise = RSVP.resolve({board: model});
      var putPromise = RSVP.resolve({board: modelNoLinks});
      queryLog.defineFixture({
        method: 'POST',
        type: 'board',
        response: postPromise,
        compare: function(object) {
          found = true;
          return true;
        }
      });
      queryLog.defineFixture({
        method: 'PUT',
        type: 'board',
        response: putPromise,
        compare: function(object) {
          found = true;
          return true;
        }
      });
      stubBoardReload('1_1', {board: modelNoLinks});
      stubCopyBoardSideEffects(b);
      var copy = null;
      editManager.copy_board(b, 'remove_links', copyBoardUser()).then(function(res) { copy = res; });
      waitsFor(function() { return found && copy; });
      runs(function() {
        expect(copy.get('linked_boards').length).toEqual(0);
        expect(copy.get('buttons')[0].id).toEqual(1);
      });
    });

    it("should trigger a call to reload_including_all_downstream", function() {
      app_state.set('currentBoardState', {id: '1_1'});
      stub(modal, 'flash', function() { });
      var user = EmberObject.create({
        stats: {
          board_set_ids: ['1_2', '1_3', '1_1']
        }
      });
      app_state.set('sessionUser', user);
      expect(app_state.get('board_in_current_user_set')).toEqual(true);
      var b = LingoLinq.store.createRecord('board', {
        key: 'example/fred',
        buttons: [],
        grid: {}
      });
      b.set('id', '1_1');
      var reload_called = false;
      stub(b, 'reload_including_all_downstream', function() {
        reload_called = true;
      });
      var found = false;
      queryLog.defineFixture({
        method: 'POST',
        type: 'board',
        response: RSVP.resolve({board: {
          id: '1_2'
        }}),
        compare: function(object) {
          found = true;
          return true;
        }
      });
      stubBoardReload('1_2', {board: {id: '1_2'}});
      stub(b, 'load_button_set', function() { return RSVP.resolve(); });
      var new_board = null;
      editManager.copy_board(b, null, copyBoardUser()).then(function(res) { new_board = res; });
      waitsFor(function() { return new_board; });
      runs(function() {
        expect(new_board.get('id')).toEqual('1_2');
        expect(reload_called).toEqual(true);
      });
    });

    it("should update the user if decision included as_home options", function() {
      app_state.set('currentBoardState', {id: '1_1'});
      stub(modal, 'flash', function() { });
      var user = EmberObject.create({
        stats: {
          board_set_ids: ['1_2', '1_3', '1_1']
        },
        preferences: {
        }
      });
      var saved = false;
      stub(user, 'save', function() {
        saved = true;
        return RSVP.resolve();
      });
      app_state.set('sessionUser', user);
      expect(app_state.get('board_in_current_user_set')).toEqual(true);
      var b = LingoLinq.store.createRecord('board', {
        key: 'example/fred',
        buttons: [],
        grid: {}
      });
      b.set('id', '1_1');
      var reload_called = false;
      stub(b, 'reload_including_all_downstream', function() {
        reload_called = true;
      });
      var found = false;
      queryLog.defineFixture({
        method: 'POST',
        type: 'board',
        response: RSVP.resolve({board: {
          id: '1_2'
        }}),
        compare: function(object) {
          found = true;
          return true;
        }
      });
      var new_board = null;
      editManager.copy_board(b, 'keep_links_as_home', user).then(function(res) { new_board = res; });
      waitsFor(function() { return new_board; });
      runs(function() {
        expect(new_board.get('id')).toEqual('1_2');
        expect(reload_called).toEqual(true);
      });
      waitsFor(function() { return saved; });
      runs(function() {
        expect(user.get('preferences.home_board.id')).toEqual('1_2');
      });
    });

    it("should error if updating the user's home board failed", function() {
      app_state.set('currentBoardState', {id: '1_1'});
      stub(modal, 'flash', function() { });
      var user = EmberObject.create({
        stats: {
          board_set_ids: ['1_2', '1_3', '1_1']
        },
        preferences: {
        }
      });
      var saved = false;
      stub(user, 'save', function() {
        saved = true;
        return RSVP.reject();
      });
      app_state.set('sessionUser', user);
      expect(app_state.get('board_in_current_user_set')).toEqual(true);
      var b = LingoLinq.store.createRecord('board', {
        key: 'example/fred',
        buttons: [],
        grid: {}
      });
      b.set('id', '1_1');
      var reload_called = false;
      stub(b, 'reload_including_all_downstream', function() {
        reload_called = true;
      });
      var found = false;
      queryLog.defineFixture({
        method: 'POST',
        type: 'board',
        response: RSVP.resolve({board: {
          id: '1_2'
        }}),
        compare: function(object) {
          found = true;
          return true;
        }
      });
      var error = null;
      editManager.copy_board(b, 'keep_links_as_home', user).then(null, function(err) { error = err; });
      waitsFor(function() { return error; });
      runs(function() {
        expect(error).toEqual("Failed to update user's home board");
        expect(reload_called).toEqual(true);
      });
    });
    it("should replace in the user's communication set if specified as the decision and in the user's set", function() {
      app_state.set('currentBoardState', {id: '1_1'});
      stub(modal, 'flash', function() { });
      var user = EmberObject.create({
        id: 'self',
        stats: {
          board_set_ids: ['1_2', '1_3', '1_1']
        }
      });
      app_state.set('sessionUser', user);
      expect(app_state.get('board_in_current_user_set')).toEqual(true);
      var b = LingoLinq.store.createRecord('board', {
        key: 'example/fred',
        buttons: [],
        grid: {}
      });
      b.set('id', '1_1');
      var found = false;
      queryLog.defineFixture({
        method: 'POST',
        type: 'board',
        response: RSVP.resolve({board: {
          id: '1_2'
        }}),
        compare: function(object) {
          found = true;
          return true;
        }
      });
      var url = null;
      var options = options;
      stubOnPersistence('ajax', function(u, o) {
        url = u;
        options = o;
        return RSVP.reject({});
      });
      var rejected = false;
      editManager.copy_board(b, 'modify_links_copy', user).then(null, function() { rejected = true; });
      waitsFor(function() { return url && rejected; });
      runs(function() {
        expect(url).toEqual("/api/v1/users/self/replace_board");
        expect(options).toEqual({
          type: 'POST',
          data: {
            new_board_id: '1_2',
            old_board_id: '1_1',
            update_inline: false,
            old_default_locale: undefined,
            new_default_locale: undefined,
            swap_library: undefined,
            make_public: undefined,
            ids_to_copy: "",
            expand_selected_board_ids: undefined,
            new_owner: undefined,
            disconnect: undefined,
            copy_prefix: undefined
          }
        });
      });
    });

    xit('should include the swap_library if specified', function() {
      expect('test').toEqual('todo');
    });

    it("should return the newly-created board in the copy_board promise resolution", function() {
      syncAppStateSession(EmberObject.create({
        stats: {
          board_set_ids: ['1_2', '1_3', '1_1']
        }
      }), {id: '1_1'});
      stub(modal, 'flash', function() { });
      expect(LingoLinq.appState.get('board_in_current_user_set')).toEqual(true);
      var b = LingoLinq.store.createRecord('board', {
        key: 'example/fred',
        buttons: [],
        grid: {}
      });
      b.set('id', '1_1');
      var found = false;
      queryLog.defineFixture({
        method: 'POST',
        type: 'board',
        response: RSVP.resolve({board: {
          id: '1_2'
        }}),
        compare: function(object) {
          found = true;
          return true;
        }
      });
      stubBoardReload('1_2', {board: {id: '1_2'}});
      stubCopyBoardSideEffects(b);
      var new_board = null;
      editManager.copy_board(b, null, copyBoardUser()).then(function(res) { new_board = res; });
      waitsFor(function() { return new_board; });
      runs(function() {
        expect(new_board.get('id')).toEqual('1_2');
      });
    });

    it("should not replace in the user's communication set even if specified unless in the user's set", function() {
      expect(LingoLinq.appState.get('board_in_current_user_set')).toEqual(false);

      var b = LingoLinq.store.createRecord('board', {
        key: 'example/fred',
        buttons: [],
        grid: {}
      });
      b.set('id', '1_1');
      var user = EmberObject.create({id: 'self'});
      var found = false;
      queryLog.defineFixture({
        method: 'POST',
        type: 'board',
        response: RSVP.resolve({board: {
          id: '1_2'
        }}),
        compare: function(object) {
          found = true;
          return true;
        }
      });
      stubBoardReload('1_2', {board: {id: '1_2'}});
      stubCopyBoardSideEffects(b);
      var ajaxed = false;
      stubOnPersistence('ajax', function(u, o) {
        ajaxed = true;
        return RSVP.reject({});
      });
      var new_board = null;
      editManager.copy_board(b, 'modify_links_copy', user).then(function(b) { new_board = b; });

      waitsFor(function() { return new_board; });
      runs(function() {
        expect(ajaxed).toEqual(false);
        expect(new_board.get('id')).toEqual('1_2');
      });
    });

    it("should not replace in the user's communication set if not specified but in the user's set", function() {
      syncAppStateSession(EmberObject.create({
        stats: {
          board_set_ids: ['1_2', '1_3', '1_1']
        }
      }), {id: '1_1'});
      expect(LingoLinq.appState.get('board_in_current_user_set')).toEqual(true);

      var b = LingoLinq.store.createRecord('board', {
        key: 'example/fred',
        buttons: [],
        grid: {}
      });
      b.set('id', '1_1');
      var found = false;
      queryLog.defineFixture({
        method: 'POST',
        type: 'board',
        response: RSVP.resolve({board: {
          id: '1_2'
        }}),
        compare: function(object) {
          found = true;
          return true;
        }
      });
      stubBoardReload('1_2', {board: {id: '1_2'}});
      stubCopyBoardSideEffects(b);
      var ajaxed = false;
      stubOnPersistence('ajax', function(u, o) {
        ajaxed = true;
        return RSVP.reject({});
      });
      var new_board = null;
      editManager.copy_board(b, null, copyBoardUser()).then(function(b) { new_board = b; });

      waitsFor(function() { return new_board; });
      runs(function() {
        expect(new_board.get('id')).toEqual('1_2');
      });
    });

    it("should error if the board replacement initial call fails", function() {
      app_state.set('currentBoardState', {id: '1_1'});
      stub(modal, 'flash', function() { });
      var user = EmberObject.create({
        stats: {
          board_set_ids: ['1_2', '1_3', '1_1']
        },
        id: 'self'
      });
      app_state.set('sessionUser', user);
      expect(app_state.get('board_in_current_user_set')).toEqual(true);

      var b = LingoLinq.store.createRecord('board', {
        key: 'example/fred',
        buttons: [],
        grid: {}
      });
      b.set('id', '1_1');
      var found = false;
      queryLog.defineFixture({
        method: 'POST',
        type: 'board',
        response: RSVP.resolve({board: {
          id: '1_2'
        }}),
        compare: function(object) {
          found = true;
          return true;
        }
      });
      stubOnPersistence('ajax', function(u, o) {
        return RSVP.reject({});
      });
      var error = null;
      editManager.copy_board(b, 'modify_links_copy', user).then(null, function(err) { error = err; });
      waitsFor(function() { return error; });
      runs(function() {
        expect(error).toEqual("Board re-linking failed unexpectedly");
      });
    });

    it("should error if the board replacement progress check fails", function() {
      app_state.set('currentBoardState', {id: '1_1'});
      stub(modal, 'flash', function() { });
      var user = EmberObject.create({
        stats: {
          board_set_ids: ['1_2', '1_3', '1_1']
        },
        id: 'self',
      });
      app_state.set('sessionUser', user);
      expect(app_state.get('board_in_current_user_set')).toEqual(true);

      var b = LingoLinq.store.createRecord('board', {
        key: 'example/fred',
        buttons: [],
        grid: {}
      });
      b.set('id', '1_1');
      var found = false;
      queryLog.defineFixture({
        method: 'POST',
        type: 'board',
        response: RSVP.resolve({board: {
          id: '1_2'
        }}),
        compare: function(object) {
          found = true;
          return true;
        }
      });
      stubOnPersistence('ajax', function(u, o) {
        return RSVP.reject({});
      });
      var error = null;
      editManager.copy_board(b, 'modify_links_copy', user).then(null, function(err) { error = err; });
      waitsFor(function() { return error; });
      runs(function() {
        expect(error).toEqual("Board re-linking failed unexpectedly");
      });
    });

    it("should alert when the copy process is completed", function() {
      app_state.set('currentBoardState', {id: '1_1'});
      stub(modal, 'flash', function() { });
      var user = EmberObject.create({
        stats: {
          board_set_ids: ['1_2', '1_3', '1_1']
        },
        id: 'self',
      });
      app_state.set('sessionUser', user);
      expect(app_state.get('board_in_current_user_set')).toEqual(true);

      var b = LingoLinq.store.createRecord('board', {
        key: 'example/fred',
        buttons: [],
        grid: {}
      });
      b.set('id', '1_1');
      var found = false;
      queryLog.defineFixture({
        method: 'POST',
        type: 'board',
        response: RSVP.resolve({board: {
          id: '1_2'
        }}),
        compare: function(object) {
          found = true;
          return true;
        }
      });
      stubOnPersistence('ajax', function(u, o) {
        return RSVP.resolve({});
      });
      stub(progress_tracker, 'track', function(p, callback) {
        callback({status: 'errored'});
      });
      var error = null;
      editManager.copy_board(b, 'modify_links_copy', user).then(null, function(err) { error = err; });
      waitsFor(function() { return error; });
      runs(function() {
        expect(error).toEqual("Board re-linking failed while processing");
      });
    });

    it("should make boards public if specified", function() {
      app_state.set('currentBoardState', {id: '1_1'});
      stub(modal, 'flash', function() { });
      var user = EmberObject.create({
        stats: {
          board_set_ids: ['1_2', '1_3', '1_1']
        },
        id: 'self',
      });
      app_state.set('sessionUser', user);
      expect(app_state.get('board_in_current_user_set')).toEqual(true);

      var b = LingoLinq.store.createRecord('board', {
        key: 'example/fred',
        buttons: [],
        grid: {}
      });
      b.set('id', '1_1');
      var found = false;
      queryLog.defineFixture({
        method: 'POST',
        type: 'board',
        response: RSVP.resolve({board: {
          id: '1_2'
        }}),
        compare: function(object) {
          expect(object.get('public')).toEqual(true);
          found = true;
          return true;
        }
      });
      stubOnPersistence('ajax', function(u, o) {
        expect(o.data.make_public).toEqual(true);
        return RSVP.resolve({});
      });
      stub(progress_tracker, 'track', function(p, callback) {
        callback({status: 'errored'});
      });
      var error = null;
      editManager.copy_board(b, 'modify_links_copy', user, true).then(null, function(err) { error = err; });
      waitsFor(function() { return error; });
      runs(function() {
        expect(error).toEqual("Board re-linking failed while processing");
      });
    });

    it("should call copy_board_links when copying linked boards for someone else", function() {
      app_state.set('currentBoardState', {id: '1_1'});
      stub(modal, 'flash', function() { });
      var user = EmberObject.create({
        id: '1234',
        stats: {
          board_set_ids: ['1_2', '1_3', '1_1']
        }
      });
      app_state.set('sessionUser', user);
      expect(app_state.get('board_in_current_user_set')).toEqual(true);
      var b = LingoLinq.store.createRecord('board', {
        key: 'example/fred',
        buttons: [],
        grid: {}
      });
      b.set('id', '1_1');
      var found = false;
      queryLog.defineFixture({
        method: 'POST',
        type: 'board',
        response: RSVP.resolve({board: {
          id: '1_2'
        }}),
        compare: function(object) {
          found = true;
          return true;
        }
      });
      var url = null;
      var options = options;
      stubOnPersistence('ajax', function(u, o) {
        url = u;
        options = o;
        return RSVP.reject({});
      });
      var rejected = false;
      editManager.copy_board(b, 'links_copy', user).then(null, function() { rejected = true; });
      waitsFor(function() { return url && rejected; });
      runs(function() {
        expect(url).toEqual("/api/v1/users/1234/copy_board_links");
        expect(options).toEqual({
          type: 'POST',
          data: {
            new_board_id: '1_2',
            old_board_id: '1_1',
            update_inline: false,
            old_default_locale: undefined,
            new_default_locale: undefined,
            swap_library: undefined,
            make_public: undefined,
            ids_to_copy: "",
            expand_selected_board_ids: undefined,
            new_owner: undefined,
            disconnect: undefined,
            copy_prefix: undefined
          }
        });
      });
    });
  });

  describe('retrieve_badge', function() {
    afterEach(function() {
      editManager.badgeEditorSource = null;
    });

    it('should error on timeout', function() {
      var errored = false;
      editManager.retrieve_badge().then(function(res) {
      }, function(err) {
        errored = true;
      });
      waitsFor(function() { return errored; });
      runs();
    });
    it('should return the data uri for the currently-edited badge', function() {
      var badge = null;
      editManager.badgeEditorSource = {
        postMessage: function(message, recipient) {
          if(recipient == '*' && message == 'imageDataRequest') {
            editManager.badgeEditingCallback('data:asdf');
          }
        }
      };
      editManager.retrieve_badge().then(function(res) {
        badge = res;
      });
      waitsFor(function() { return badge; });
      runs(function() {
        expect(badge).toEqual("data:asdf");
      });
    });

    it('should return settings data as well to be persisted on the badge record', function() {
      var badge = null;
      editManager.badgeEditorSource = {
        postMessage: function(message, recipient) {
          if(recipient == '*' && message == 'imageDataRequest') {
            editManager.badgeEditingCallback('data:asdf');
          } else if(recipient == '*' && message == 'imageStateRequest') {
            editManager.badgeEditingCallback({zoom: 1});
          }
        }
      };
      editManager.retrieve_badge().then(function(res) {
        badge = res;
      });
      waitsFor(function() { return badge; });
      runs(function() {
        expect(badge).toEqual("data:asdf");
        expect(editManager.badgeEditingCallback.state).toEqual({zoom: 1});
      });
    });
  });
  describe('inflection_for_types', function() {
    var savedPreferred = null;

    beforeEach(function() {
      savedPreferred = i18n.langs.preferred;
      i18n.langs.preferred = 'en';
      i18n.langs.fallback = 'en';
      app_state.set('speak_mode', false);
      if (LingoLinq.appState && typeof LingoLinq.appState.set === 'function') {
        LingoLinq.appState.set('speak_mode', false);
        LingoLinq.appState.set('vocalization_locale', null);
        editManager.appState = LingoLinq.appState;
      }
      if (LingoLinq.appState) {
        editManager.register_services(LingoLinq.appState, persistenceTarget(), stashesForTests());
      }
    });

    afterEach(function() {
      i18n.langs.preferred = savedPreferred;
    });

    var lookups = {
      she: {label: 'she', part_of_speech: 'pronoun'},
      he: {label: 'he', part_of_speech: 'pronoun'},
      you: {label: 'you', part_of_speech: 'pronoun'},
      sometimes: {label: 'sometimes', part_of_speech: 'adverb'},
      did: {label: 'did', part_of_speech: 'verb'},
      they: {label: 'they', part_of_speech: 'pronoun'}, 
      might: {label: 'might', part_of_speech: 'verb'},
      would: {label: 'would', part_of_speech: 'verb'},
      could: {label: 'could', part_of_speech: 'verb'},
      can: {label: 'can', part_of_speech: 'verb'},
      will: {label: 'will', part_of_speech: 'verb'},
      usually: {label: 'usually', part_of_speech: 'adverb'},
      is: {label: 'is', part_of_speech: 'verb'}, 
      be: {label: 'be', part_of_speech: 'verb'}, 
      been: {label: 'been', part_of_speech: 'verb'}, 
      was: {label: 'was', part_of_speech: 'verb'}, 
      like: {label: 'like', part_of_speech: 'verb'},
      likes: {label: 'likes', part_of_speech: 'verb'},
      liked: {label: 'liked', part_of_speech: 'verb'},
      see: {label: 'see', part_of_speech: 'verb'}, 
      ask: {label: 'ask', part_of_speech: 'verb'}, 
      hate: {label: 'hate', part_of_speech: 'verb'},
      hates: {label: 'hates', part_of_speech: 'verb'},
      thinks: {label: 'thinks', part_of_speech: 'verb'},
      want: {label: 'want', part_of_speech: 'verb'},
      wants: {label: 'wants', part_of_speech: 'verb'},
      wanted: {label: 'wanted', part_of_speech: 'verb'},
      wanting: {label: 'wanting', part_of_speech: 'verb'},
      feel: {label: 'feel', part_of_speech: 'verb'},
      feels: {label: 'feels', part_of_speech: 'verb'},
      looking: {label: 'looking', part_of_speech: 'verb'},
      helped: {label: 'helped', part_of_speech: 'verb'},
      are: {label: 'are', part_of_speech: 'verb'},
      were: {label: 'were', part_of_speech: 'verb'},
      not: {label: 'not', part_of_speech: 'negation'},
      tell: {label: 'tell', part_of_speech: 'verb'},
      me: {label: 'me', part_of_speech: 'pronoun'},
      why: {label: 'why', part_of_speech: 'question'},
      dog: {label: 'dog', part_of_speech: 'noun'},
      cat: {label: 'cat', part_of_speech: 'noun'},
      frog: {label: 'frog', part_of_speech: 'noun'},
      to: {label: 'to', part_of_speech: 'preposition'},
      have: {label: 'have', part_of_speech: 'verb'},
      has: {label: 'has', part_of_speech: 'verb'},
      the: {label: 'the', part_of_speech: 'determiner'},
      that: {label: 'that', part_of_speech: 'determiner'},
      this: {label: 'this', part_of_speech: 'pronoun'},
      these: {label: 'these', part_of_speech: 'determiner'},
      about: {label: 'about', part_of_speech: 'preposition'},
      with: {label: 'with', part_of_speech: 'conunction'},
      get: {label: 'get', part_of_speech: 'verb'},
      for: {label: 'for', part_of_speech: 'preposition'},
      had: {label: 'had', part_of_speech: 'verb'},
      always: {label: 'always', part_of_speech: 'adverb'},
      I: {label: 'I', part_of_speech: 'pronoun'},
      do: {label: 'do', part_of_speech: 'verb'},
      "don't": {label: "don't", part_of_speech: 'verb'},
      "won't": {label: "won't", part_of_speech: 'verb'},
      "doesn't": {label: "doesn't", part_of_speech: 'verb'},
      "didn't": {label: "didn't", part_of_speech: 'verb'},
      love: {label: 'love', part_of_speech: 'verb'},
      think: {label: 'think', part_of_speech: 'verb'},
      wish: {label: 'wish', part_of_speech: 'verb'},
      give: {label: 'give', part_of_speech: 'verb'},
      it: {label: 'it', part_of_speech: 'pronoun'},
      put: {label: 'put', part_of_speech: 'verb'},
      over: {label: 'over', part_of_speech: 'preposition'},
      jump: {label: 'jump', part_of_speech: 'verb'},
      eat: {label: 'eat', part_of_speech: 'verb'},
      down: {label: 'down', part_of_speech: 'adverb'},
      those: {label: 'those', part_of_speech: 'determiner'},
      on: {label: 'on', part_of_speech: 'preposition'},
      all: {label: 'all', part_of_speech: 'determiner'},
      by: {label: 'by', part_of_speech: 'preposition'},
      somebody: {label: 'somebody', part_of_speech: 'pronoun'},
      what: {label: 'what', part_of_speech: 'question'},
      happen: {label: 'happen', part_of_speech: 'verb'},
      happened: {label: 'happened', part_of_speech: 'verb'},
      done: {label: 'done', part_of_speech: 'adjective'},
      better: {label: 'better'},
      than: {label: 'than'},
      when: {label: 'when', part_of_speech: 'question'},
      going: {label: 'going', part_of_speech: 'verb'},
      before: {label: 'before', part_of_speech: 'preposition'},
      mine: {label: 'mine', part_of_speech: 'pronoun'},
      am: {label: 'am', part_of_speech: 'verb'},
      my: {label: 'my', part_of_speech: 'pronoun'},
      we: {label: 'we', part_of_speech: 'pronoun'},
      who: {label: 'who', part_of_speech: 'question'},
      of: {label: 'of', part_of_speech: 'preposition'},
      view: {label: 'view', part_of_speech: 'verb'},
      still: {label: 'still', part_of_speech: 'adjective'},
    };

    var sentence = function(list) {
      var res = [];
      if(list.split) {
        list = list.split(/\s+/);
      }
      list.forEach(function(word) {
        if(word.label) {
          res.push(word);
        } else if(lookups[word]) {
          res.push(lookups[word]);
        } else {
          console.error("unrecognized word", word);
          res.push({label: word});
        }
      });
      return res;
    };
    var check = function(res, type, val, id) {
      var str = res;
      if(typeof(res) == 'string') {
        res = editManager.inflection_for_types(sentence(str), 'en');
      }
      if((res[type] || {}).id != id || (res[type] || {}).inflection != val) {
        expect(str).toEqual("err");
        expect((res[type] || {}).id).toEqual(id);
        expect((res[type] || {}).inflection).toEqual(val);
      } else {
        expect((res[type] || {}).inflection).toEqual(val);
      }
    };
  
    it('should handle defaults', function() {
      var res = editManager.inflection_for_types([], 'en');
      expect(res).toEqual({});
      var priorPreferred = i18n.langs.preferred;
      i18n.langs.preferred = 'es';
      var res = editManager.inflection_for_types(sentence('you'), 'es');
      expect(res).toEqual({});
      i18n.langs.preferred = priorPreferred;

      var res = editManager.inflection_for_types(sentence('you'), 'en');
      expect(res.am.label).toEqual('are');
      expect(res.does.label).toEqual('do');
      expect(res.has.label).toEqual('have');
      expect(res.is.label).toEqual('are');
      expect(res.was.label).toEqual('were');
      check(res, 'verb', 'present', 'you_look');

      var res = editManager.inflection_for_types(sentence('you sometimes'), 'en');
      expect(res.am.label).toEqual('are');
      expect(res.does.label).toEqual('do');
      expect(res.has.label).toEqual('have');
      expect(res.is.label).toEqual('are');
      expect(res.was.label).toEqual('were');
      check(res, 'verb', 'present', 'you_look');
    });

    it("should handle tenses", function() {
      // 
      //   {id: 'does_she_look', type: 'verb', lookback: [{words: ['do', 'does', 'did', 'can', 'could', 'will', 'would', 'may', 'might', 'must', 'shall', 'should']}, {words: ["he", "she", "it", "that", "this", "they"]}, {optional: true, type: 'adverb'}], inflection: 'present', location: 'c'},
      check('did she', 'verb', 'present', 'does_she_look');

      //   {id: 'they_can_look', type: 'verb', lookback: [{words: ["he", "she", "it", "that", "this", "they"]}, {words: ['do', 'does', 'did', 'can', 'could', 'will', 'would', 'may', 'might', 'must', 'shall', 'should']}, {optional: true, type: 'adverb'}], inflection: 'present', location: 'c'},
      check('they might', 'verb', 'present', 'they_can_look');

      //   {id: 'she_looks', type: 'verb', lookback: [{words: ["he", "she", "it", "that", "this"]}, {optional: true, type: 'adverb'}], inflection: 'simple_present', location: 'n'},
      check('she', 'verb', 'simple_present', 'she_looks');
      check('she usually', 'verb', 'simple_present', 'she_looks');

      //   {id: 'he_is_looking_to_go', type: 'verb', lookback: [{type: 'pronoun'}, {words: ["be", "is", "am", "are", "was", "were"], optional: true}, {type: 'adverb', optional: true}, {words: ["not"], optional: true}, {type: 'verb', match: /ing$/}], inflection: 'infinitive', location: 'e'},
      check('she was wanting', 'verb', 'infinitive', 'he_is_looking_to_go');
      var res = editManager.inflection_for_types(sentence('she is want'), 'en');
      expect(res.verb).toEqual(null);
      //     Y: they are not wanting [to look]
      check('they are not wanting', 'verb', 'infinitive', 'he_is_looking_to_go');
      //     Y: tell me why she is wanting [to look]
      check('tell me why she is wanting', 'verb', 'infinitive', 'he_is_looking_to_go');

      //   //   pronoun [verb (will, would, could, etc.)] verb (is, am, was) [not|adverb (never, already, etc.)]: present_participle (s)
      //   //     Y: he would be always [looking]
      //   //     Y: they can like [eating]
      //   //     Y: she hates [jumping]
      //   //     N: she hates [to jump]
      //   //     N: is there a reason she would want [to jump]
      //   {id: 'she_is_looking', type: 'verb', lookback: [{type: 'pronoun'}, {words: ["can", "could", "will", "would", "may", "might", "must", "shall", "should"], optional: true}, {type: 'verb'}, {optional: true, type: 'adverb'}], inflection: 'present_participle', location: 's'},
      check('she is', 'verb', 'present_participle', 'is_she_looking');
      check('he will always be', 'verb', 'present_participle', 'is_she_looking');
      check('he likes usually', 'verb', 'present_participle', 'she_is_looking');
      check('he usually wants', 'verb', 'infinitive', 'she_wants_to_look');
      check('they can like', 'verb', 'infinitive', 'they_can_like_to_look');
      check('she hates', 'verb', 'present_participle', 'she_is_looking');
      check('why would she want', 'verb', 'infinitive', 'would_she_want_to_look');
      check('why would she hate', 'verb', 'present_participle', 'she_is_looking');
      check('what do you want for', 'verb', 'present_participle', 'hope_for_eating');

      //   {id: 'she_likes_not_looking', type: 'verb', lookback: [{type: 'pronoun'}, {words: ["can", "could", "will", "would", "may", "might", "must", "shall", "should"], optional: true}, {type: 'verb'}, {optional: true, words: ["not"]}], inflection: 'present_participle', location: 's'},

      //   //   verb (being, have, has, had) [adverb] [not]: past (w)
      //   //     Y: I have always looked
      //   //     Y: have looked
      //   //     Y: he had eaten
      //   //     Y: she has taken some more
      //   //     N: I have to look at this
      //   //     N: she had looked happier before
      //   {id: 'have_looked', type: 'verb', lookback: [{optional: true, type: 'pronoun'}, {words: ["being", "doing", "has", "have", "had"]}, {type: 'adverb', optional: true}, {words: ["not"], optional: true}], inflection: 'past', location: 'w'},
      check('have', 'verb', 'past_participle', 'have_looked');
      check('I have always not', 'verb', 'past_participle', 'have_looked');
      check('have you', 'verb', 'past_participle', 'has_she_looked');
      check('tell me why has she', 'verb', 'past_participle', 'has_she_looked');
      check('I have always not', 'verb', 'past_participle', 'have_looked');
      check('I have to', 'verb', null);
      check('she had', 'verb', 'past_participle', 'have_looked');

      //   //   verb (have, has, had) pronoun (I, you, she) [adverb] [not]: past (w)
      //   //     Y: have you looked at this
      //   //     Y: tell me why has she 
      //   //     N: have you taken your medicine (past participle)
      //   {id: 'have_you_looked', type: 'verb', lookback: [{words: ["have", "has", "had"]}, {type: 'pronoun'}, {type: 'adverb', optional: true}, {words: ["not"], optional: true}], inflection: 'past', location: 'w'},
      check('have you', 'verb', 'past_participle', 'has_she_looked');
      check('tell me why has she', 'verb', 'past_participle', 'has_she_looked');
      //   //   verb (have, has, had) [not] been: present_participle (s)
      //   //     Y: I have not been looking
      //   //     N: She has been taken
      //   {id: 'have_been_looking', type: 'verb', lookback: [{words: ["have", "has", "had"]}, {words: ["not"], optional: true}, {words: ["been"]}], inflection: 'present_participle', location: 's'},
      check('I have been', 'verb', 'present_participle', 'have_been_looking');
      check('I have not been', 'verb', 'present_participle', 'have_been_looking');
      check('she has been', 'verb', 'present_participle', 'have_been_looking');
      //   //   verb (can, could, will, etc.) [not] be: present participle
      //   //     Y: he could be thinking about tomorrow
      //   //     N: it should be finished by now (past participle)
      //   {id: 'can_be_looking', type: 'verb', lookback: [{words: ["can", "could", "will", "would", "may", "might", "must", "shall", "should"]}, {words: ["not"], optional: true}, {words: ["be"]}], inflection: 'present_participle', location: 's'},
      check('can be', 'verb', 'present_participle', 'is_she_looking');
      check('he could be', 'verb', 'present_participle', 'is_she_looking');
      //   //   verb (is, am, was, be, are, were, etc.) [pronoun (he, she, it, etc.)] [not]: present_participle (s)
      //   //     Y: the cat is licking her paws
      //   //     N: the frog was forgotten
      //   {id: 'is_she_looking', type: 'verb', lookback: [{words: ["is", "am", "was", "were", "be", "are"]}, {type: 'pronoun', optional: true}, {type: 'adverb', optional: true}, {words: ["not"], optional: true}], inflection: 'present_participle', location: 's'},
      check('is she', 'verb', 'present_participle', 'is_she_looking');
      check('were they', 'verb', 'present_participle', 'is_she_looking');
      check('the cat is not', 'verb', 'present_participle', 'is_she_looking');
      check('the frog was usually', 'verb', 'present_participle', 'is_she_looking');
      //   //   verb (do, does, did, etc.) pronoun (he, she, it, etc.) [not]: present (c)
      //   //   verb (do, does, did, etc.) [determiner] noun: present (c)
      //   //   noun (singular): simple_present (n)
      //   {id: 'dog_looks', type: 'verb', lookback: [{type: "noun", non_match: /[^s]s$/}], inflection: 'simple_present', location: 'n'},
      check('the dog', 'verb', 'simple_present', 'dog_looks');
      check('the dog will', 'verb', 'default', 'should_not_look');
      //   //   will: present (c)
      //   // Nouns: 
      //   //   plural determiners (those, these, some, many): plural (n)
      //   {id: 'these_dogs', type: 'noun', lookback: [{words: ["those", "these", "some", "many"]}], inflection: 'plural', location: 'n'},
      var res = editManager.inflection_for_types(sentence('these'), 'en');
      expect((res.noun || {}).inflection).toEqual('plural', 'with_her');
      //   //   else: base (c)
      //   // Pronouns:
      //   //   (at, for, with): objective (n)
      //   {id: 'with_her', type: 'pronoun', lookback: [{words: ["at", "for", "with"]}], inflection: 'objective', location: 'n'},
      check('with', 'pronoun', 'objective', 'with_her');
      check('with with', 'pronoun', 'objective', 'with_her');
      check('did you get that for', 'pronoun', 'objective', 'with_her');
      check('tell me about', 'pronoun', 'objective', 'about_him');
      check('I like', 'pronoun', 'objective', 'i_like_him');
      check('do you love', 'pronoun', 'objective', 'i_like_him');
      check('I think', 'pronoun', 'default', 'i_think_he');
      //   //   pronoun (that, it, this) verb (is, was): objective (n)
      //   {id: 'it_is_his', type: 'pronoun', lookback: [{words: ["this", "that", "it"]}, {words: ["is", "was"]}], inflection: 'objective', location: 'n'},
      check('that is', 'pronoun', 'possessive_adjective', 'it_is_his');
      //   {id: 'these_are_his', type: 'pronoun', lookback: [{words: ["these", "those"]}, {words: ["are", "were"]}], inflection: 'possessive_adjective', location: 'w'},
      //   //   (is, was): objective(n) or possessive_adjective (w)
      check('these are', 'pronoun', 'possessive_adjective', 'these_are_his');
      //   // TODO: hope that [he] *looks*
      //   //       wish for *eating*
      // ];

      /* 
        he likes [eating] vs. he wants [to tell] vs. she likes not [looking]
        I want to be [asking] vs. did you like to be [asked]
        he is [looking]
        is she [looking]
        I have [looked]
        have you [looked]
      */
      check('I am', 'verb', 'present_participle', 'is_she_looking');
      check('he is', 'verb', 'present_participle', 'is_she_looking');
      check('he is not', 'verb', 'present_participle', 'is_she_looking');
      check('is she', 'verb', 'present_participle', 'is_she_looking');
      check('I have', 'verb', 'past_participle', 'have_looked');
      check('have you', 'verb', 'past_participle', 'has_she_looked');  

      check('I want', 'verb', 'infinitive', 'she_wants_to_look');  
      check('I wanted', 'verb', 'infinitive', 'she_wants_to_look');  
      check('he wants', 'verb', 'infinitive', 'she_wants_to_look');  
      check('he doesn\'t want', 'verb', 'infinitive', 'she_can_want_to_look');  
      check('I want to', 'verb', null);  
      check('I want want', 'verb', null);  

      check('I like', 'verb', 'present_participle', 'she_likes_looking');
      check('he likes', 'verb', 'present_participle', 'she_likes_looking');
      check('we liked', 'verb', 'present_participle', 'she_likes_looking');
      check('I don\'t like', 'verb', 'infinitive', 'they_can_like_to_look');
      check('we didn\'t like', 'verb', 'infinitive', 'they_can_like_to_look');
      check('he doesn\'t like', 'verb', 'infinitive', 'they_can_like_to_look');
      // TODO: WordPower does "I like -ing instead of to-"
      // I have -en/ed
      // plural noun => is to are
      // Emojis on repeat buttons (discourage stimming)
      // TODO: can not => can't https://en.wikipedia.org/wiki/Wikipedia:List_of_English_contractions
      check('he wants', 'verb', 'infinitive', 'she_wants_to_look');  
      check('she thinks', 'verb', 'present_participle', 'she_is_looking');  
      check('he hates', 'verb', 'present_participle', 'she_is_looking');  

      // [I/you/he/she/they/we] was, were, think, wish
      // [him/her/me/you/them/us] want, like, to, in, help, tell, near, over, under, for, preposition, give, get, make, not, stop, hello, goodbye, from, feed, bite, suck, hug, kiss, it's, count, around, beneath, among, beyond, visit, bug
      // [his/her/my/your/their/our] eat, on, up, play, drink, off, down, out, is, are, read, use, wear, all, at, of, eat, drink, taste, lick, left, across, into, where's, lost, lower, raise, hide, lose, start, exit, run, turn, return, check, finish, continue, begin, improve, honor, change, reduce, grow, expand, shrink, it's, refill, drink, swallow, feel, communicate, resolve, describe, explain, represent, spray, scrub, wipe, wash, clean, learn, study, cheat, type, become, exercise, play, ponder, 
      // [himself/herself/myself/ourself] by, view, prepare, settle, repeat, defend
      check('I think', 'pronoun', 'default', 'i_think_he');  
      check('you wish', 'pronoun', 'default', 'i_think_he');  
      check('I like', 'pronoun', 'objective', 'i_like_him');  
      check('give it to', 'pronoun', 'objective', 'about_him');  
      check('tell', 'pronoun', 'objective', 'about_him');  
      check('put it over', 'pronoun', 'objective', 'near_me');  
      check('jump', 'pronoun', 'objective', 'i_like_him');  
      check('I want to eat', 'pronoun', 'possessive_adjective', 'eat_my');  
      check('put it on', 'pronoun', 'possessive_adjective', 'eat_my');  
      check('put down', 'pronoun', 'possessive_adjective', 'eat_my');  
      check('those are', 'pronoun', 'possessive_adjective', 'these_are_his');  
      check('all of', 'pronoun', 'possessive_adjective', 'eat_my');  
      check('by', 'pronoun', 'objective', 'near_me');  
      check('all by', 'pronoun', 'reflexive', 'all_by_myself');  
      check('he will view', 'pronoun', 'reflexive', 'view_yourself');

      check('I am going', 'verb', 'infinitive', 'he_is_looking_to_go');  
      check('I am', 'verb', 'present_participle', 'is_she_looking');  
      check('we are on', 'verb', 'present_participle', 'over_laughing');  
      check('before', 'verb', 'present_participle', 'still_laughing');  
      check('mine', 'verb', 'present_participle', 'his_laughing');  
      // check('who', 'verb', 'past', 'xxx');  
      // check('what', 'verb', 'past', 'xxx');  
      // check('he is usually', 'verb', 'present_participle', 'still_laughing');  
      // check('he usually', 'verb', 'simple_present', 'still_laughing');  
      // check('why does he usually', 'verb', 'present', 'still_laughing');  
      // check('it is still', 'verb', 'present_participle', 'still_laughing');  
      check('I am going to', 'verb', null);  
      // check('somebody', 'verb', 'simple_present', 'xxx');  
      // check('is somebody', 'verb', 'present_participle', 'xxx');  
      check('the dog', 'verb', 'simple_present', 'dog_looks');  
      check('my cat', 'verb', 'simple_present', 'dog_looks');  
      check('did the dog', 'verb', 'present', 'did_the_dog_look');  
      check('when will my cat', 'verb', 'present', 'did_my_dog_look');  
      // [to jump] me, going
      // [jumping] am, on?, in?, are, is, go, off, on, prepositions?, there?, was, were, are, am, stop, the, because, done, no, not, together, lot, wether, than, favorite, perfect, silly, serious, own, me, him, her, them, us, -self, usual, despite, because, maybe, however, although
      // [jumped] mine, what, who, have, has, had, remain, stay, still, become, adverb (-ly)
      // [jump] to, did, does, do
      // [jumps] he, she, somebody, someone, everybody, (article/pronoun) noun

      var res = editManager.inflection_for_types(sentence('what'), 'en');
      expect((res.happen || {}).label).toEqual('happened');  
      // what happened

      var res = editManager.inflection_for_types(sentence('feel'), 'en');
      expect(res.like).toEqual(null);  
      var res = editManager.inflection_for_types(sentence('I feel'), 'en');
      expect((res.like || {}).label).toEqual('like');
      var res = editManager.inflection_for_types(sentence('she feels'), 'en');
      expect((res.like || {}).label).toEqual('like');
      var res = editManager.inflection_for_types(sentence('are you'), 'en');
      expect((res.done || {}).label).toEqual('done');
      var res = editManager.inflection_for_types(sentence('is she'), 'en');
      expect((res.done || {}).label).toEqual('done');
      var res = editManager.inflection_for_types(sentence('she'), 'en');
      expect((res.done || {}).label).toEqual('does');
      var res = editManager.inflection_for_types(sentence('she'), 'en');
      expect((res.is || {}).label).toEqual('is');
      var res = editManager.inflection_for_types(sentence('will she'), 'en');
      expect((res.is || {}).label).toEqual('be');

      check('he might', 'verb', 'present', 'they_can_look');
      check('I think this could', 'verb', 'present', 'they_can_look');
      var res = editManager.inflection_for_types(sentence('I think this'), 'en');
      expect((res.can || {}).label).toEqual('can');  
      check('I think he', 'verb', 'simple_present', 'she_looks');
      check('I think that', 'verb', 'simple_present', 'she_looks');
      
      check('that is', 'pronoun', 'possessive_adjective', 'it_is_his');
      check('he is', 'pronoun', 'possessive_adjective', 'eat_my');
      check('I do not', 'verb', 'default', 'should_not_look');
      check("I don't", 'verb', 'default', 'should_not_look');
      check('I can not', 'verb', 'default', 'should_not_look');
      check('I will', 'verb', 'default', 'should_not_look');
      check('I will not', 'verb', 'default', 'should_not_look');
      check("I won't", 'verb', 'default', 'should_not_look');

      var res = editManager.inflection_for_types(sentence('she'), 'en');
      expect((res.will || {}).label).toEqual('will');  

      var res = editManager.inflection_for_types(sentence('I will'), 'en');
      expect((res.is || {}).label).toEqual('be');  

      var res = editManager.inflection_for_types(sentence('I am'), 'en');
      expect((res.done || {}).label).toEqual('done');

      var res = editManager.inflection_for_types(sentence('they'), 'en');
      expect((res.is || {}).label).toEqual('are');  

      // going to [is => be]
      var res = editManager.inflection_for_types(sentence('to'), 'en');
      expect((res.is || {}).label).toEqual(undefined);  
      // TODO:
      // var res = editManager.inflection_for_types(sentence('going to'), 'en');
      // expect((res.is || {}).label).toEqual('be');  
      // are/be going to [is => is]
      var res = editManager.inflection_for_types(sentence('are going to'), 'en');
      expect((res.is || {}).label).toEqual(undefined);  

      // I/you [not => am not]
      // I/you [no => don't]
      var res = editManager.inflection_for_types(sentence('I'), 'en');
      expect((res.not || {}).label).toEqual('am not');  
      expect((res.no || {}).label).toEqual('don\'t');  
      var res = editManager.inflection_for_types(sentence('he'), 'en');
      expect((res.not || {}).label).toEqual('isn\'t');  
      expect((res.no || {}).label).toEqual('doesn\'t');  
      var res = editManager.inflection_for_types(sentence('we'), 'en');
      expect((res.not || {}).label).toEqual('aren\'t');  
      expect((res.no || {}).label).toEqual('don\'t');  

      // those/these/some [is => are]
      var res = editManager.inflection_for_types(sentence('those'), 'en');
      expect((res.is || {}).label).toEqual('are');  


      // Auto-fill suggestions
      // is (link to verbs?)
      // eat, drink, play, read, watch, feel, color, listen [as links? maybe on the actual button]
      // go, eat at (links to places?)
      // really (don't auto-home?)
      // Page for adding personal stories, either save from sentence box or record audio, to a button


      // we want [him/her/me/you/them] Y
      check('I want', 'pronoun', 'objective', 'i_like_him');  
      // I don't like [her/him/me] Y
      check('I don\'t want', 'pronoun', 'objective', 'i_like_him');  
      // Do you think [he]
      check('do you think', 'pronoun', 'default', 'i_think_he');  
      // am [her/him/me/them]
      check('I am', 'pronoun', 'objective', 'i_am_him');  
      // are [her/his/my/their]
      check('they are', 'pronoun', 'possessive_adjective', 'these_are_his');
      // That is/was/are [his/hers/mine/theirs] N
      check('that was', 'pronoun', 'possessive_adjective', 'it_is_his');
      // That is not [theirs] N
      check('that is not', 'pronoun', 'possessive_adjective', 'it_is_his');
      // I want to get/have/hold/keep [his/her/my/their]
      // They saw [him/her/me]
      check('I see', 'pronoun', 'objective', 'i_like_him');
      // Give [him/her/me] the book
      check('give', 'pronoun', 'objective', 'about_him');
      check('tell', 'pronoun', 'objective', 'about_him');
      check('ask', 'pronoun', 'objective', 'i_like_him');
      // Are you talking to [him/her/me]
      check('are you talking to', 'pronoun', 'objective', 'about_him');
      // I am thinking about [him/her/me]
      check('I am thinking', 'pronoun', undefined, undefined);
      check('I am thinking about', 'pronoun', 'objective', 'about_him');
      check('I am not thinking about', 'pronoun', 'objective', 'about_him');
      // What is with/as/than/before [him/her/me]
      check('better than', 'pronoun', 'objective', 'with_him');
      // Judy helped [him/her/me]
      check('she helped', 'pronoun', 'objective', 'i_like_him');

    });
  })
});