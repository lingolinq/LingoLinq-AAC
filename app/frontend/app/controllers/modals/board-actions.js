/*
 * ⚠️ ORPHANED MODAL CONTROLLER — NOT CURRENTLY WIRED INTO THE APP (kept for team review).
 *
 * During the component-modal migration this modal was reimplemented as the co-located
 * component `app/components/<same-name>.{js,hbs}`, which is what actually renders now
 * (via `components/modal-container.js` -> its `convertedModals` list). There is no
 * `app/templates/modals/<name>.hbs` backing this controller, and nothing imports it or
 * resolves it through `controllerFor`, so Ember never instantiates it. As of the Ember
 * 5.12 work this is dead code.
 *
 * REVIEW NEEDED: DELETE this file, OR RE-WIRE it if the team still wants the modal. If you
 * revive it, reconcile with the component version first — the two have diverged since the
 * split (fixes landed in the component, not here).
 * Context: docs/ember-5.12-migration-findings.md ("Dead files not touched" names three of these; all share the split)
 */

import modal from '../../utils/modal';
import { inject as service } from '@ember/service';
import utterance from '../../utils/utterance';
import RSVP from 'rsvp';
import { action } from '@ember/object';
import LingoLinq from '../../app';
import editManager from '../../utils/edit_manager';

export default class BoardActionsController extends modal.ModalController {
  @service('app-state') appState;
  
  opening() {
  }

  get cannot_edit() {
    return !this || !this.model || !this.model.board || !this.model.board.permissions || !this.model.board.permissions.edit;
  }

  get cannot_categorize() {
    return !this || !this.appState || !this.appState.currentUser;
  }

  @action
  privacy() {
    if(!this || !this.model || !this.model.board) { return; }
    modal.open('modals/board-privacy', {board: this.model.board, button_set: this.model.board.button_set});
  }

  @action
  categorize() {
    if(!this || !this.model || !this.model.board || !this.appState) { return; }
    modal.open('modals/tag-board', {board: this.model.board, user: this.appState.currentUser});
  }

  @action
  langs() {
    if(!this || !this.model || !this.model.board) { return; }
    modal.open('modals/slice-locales', {board: this.model.board, button_set: this.model.board.button_set});
  }

  @action
  translate() {
    if(!this || !this.model || !this.model.board) { return; }
    modal.open('translation-select', {board: this.model.board, button_set: this.model.board.button_set});
  }

  @action
  swap_images() {
    if(!this || !this.model || !this.model.board) { return; }
    modal.open('swap-images', {board: this.model.board, button_set: this.model.board.button_set});
  }

  @action
  download() {
    var _this = this;
    if(!_this || !_this.model || !_this.model.board || !_this.appState) { return; }
    _this.appState.assert_source().then(function() {
      if(!_this.model || !_this.model.board) { return; }
      var brd = _this.model.board;
      var linked = brd.get && brd.get('linked_boards');
      var has_links = !!(linked && linked.length > 0);
      var board_id = (brd.get && (brd.get('key') || brd.get('id'))) || brd.id;
      modal.open('download-board', {type: 'obf', has_links: has_links, id: board_id});
    }, function() { });
  }

  @action
  batch_recording() {
    var _this = this;
    if(!_this || !_this.model || !_this.model.board || !_this.appState) { return; }
    // Batch Recording can change the board's sounds (in board mode once #1427 lands), so the board
    // refreshes however the dialog closes: saved, closed or Escape (which rejects since #1384).
    var reloadBoard = function() {
      if(!_this.model) { return; }
      _this.model.reload().then(function() {
        if(_this.model) {
          _this.model.load_button_set(true);
          editManager.process_for_displaying();
        }
      });
    };
    modal.open('batch-recording', {user: _this.appState.currentUser, board: _this.model.board}).then(reloadBoard, reloadBoard);
  }

  @action
  delete() {
    if(!this || !this.model || !this.model.board) { return; }
    modal.open('confirm-delete-board', {board: this.model.board, redirect: true});
  }
}
