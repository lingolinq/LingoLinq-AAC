import Component from '@glimmer/component';
import { action } from '@ember/object';
import $ from 'jquery';
import editManager from '../utils/edit_manager';
import labelFit from '../utils/label_fit';

// Board button label input. @value flows in; label edits are written back through
// editManager (keyed off the closest [data-id] ancestor), NOT to a caller property,
// so no @onChange is needed. Pass class/placeholder/aria-label as plain attributes.
export default class LabelFieldComponent extends Component {
  _original_value = undefined;

  // Find the button ID from the closest parent with data-id
  _getButtonId(el) {
    var $el = $(el);
    var $parent = $el.closest('.button[data-id]');
    if (!$parent.length) {
      $parent = $el.closest('.md-board-detail-symbol-card[data-id]');
    }
    if (!$parent.length) {
      $parent = $el.closest('[data-id]');
    }
    return $parent.attr('data-id');
  }

  _commit(el) {
    var id = this._getButtonId(el);
    var button = editManager.find_button(id);
    if (button && el.value != button.label) {
      editManager.change_button(id, { label: el.value });
    }
    return id;
  }

  @action
  handleChange(event) {
    this._commit(event.target);
  }

  @action
  handleFocusIn(event) {
    editManager.clear_text_edit();
    // Store the original value so Escape can revert changes
    this._original_value = event.target.value;
  }

  // #1399 section 3. The tile label fields of the board this field is on, in grid order: the
  // Basic page's `.button[data-id]` tiles (templates/board/index.hbs) or the Modern page's symbol
  // cards (components/board-detail-grid.hbs). Same kind of field only (its first class), so a folder
  // tab's label field never joins the tile order. Visible fields only, so focus never goes to a
  // hidden or zero-size element. Basic's board wrapper has the `board` class
  // (controllers/board/index.js board class), Modern's grid both classes.
  _tileLabels(el) {
    var cls = el.classList && el.classList[0];
    // Outside a board (the Button Stash dialog's field, components/button-stash.hbs) there is no tile
    // order: never reach a tile behind the dialog (Codex review of #1404).
    var scope = el.closest && el.closest('.board, .md-board-detail-grid');
    if (!cls || !scope) { return []; }
    return Array.from(scope.querySelectorAll('[data-id] input.' + cls)).filter(function(input) {
      return !input.disabled && input.getClientRects().length > 0;
    });
  }

  _tileId(input) {
    var tile = input.closest('[data-id]');
    return tile && tile.getAttribute('data-id');
  }

  // Focus the label field of tile `id`. Focus moves now; one frame later it is checked again, by
  // data-id rather than the held element, because saving a label can re-render the grid
  // (change_button) and replace the field.
  _focusTileLabel(id, cls, scope) {
    var find = function() {
      return scope.querySelector('[data-id="' + id + '"] input.' + cls);
    };
    var target = find();
    if (target) { target.focus(); }
    window.requestAnimationFrame(function() {
      var again = find();
      if (again && document.activeElement !== again && (!document.activeElement || document.activeElement === document.body || !document.activeElement.closest('[data-id]'))) {
        again.focus();
      }
    });
  }

  // The next tile, after this one in grid order and then from the start, with no label and no picture.
  _nextEmptyTileId(labels, current) {
    var at = labels.indexOf(current);
    var ordered = labels.slice(at + 1).concat(labels.slice(0, Math.max(at, 0)));
    for (var i = 0; i < ordered.length; i++) {
      var id = this._tileId(ordered[i]);
      var button = id && editManager.find_button(id);
      if (button && !button.label && !button.image_id) { return id; }
    }
    return null;
  }

  @action
  handleKeyDown(event) {
    var el = event.target;
    if (event.keyCode == 13 || event.code == 'Enter') {
      this._commit(el);
      // No lookup here: moving focus or letting go fires handleFocusOut, which starts it (one request per word).
      // Enter carries on to the next empty tile, so `cup` Enter `hat` Enter fills two tiles.
      // With no empty tile left, the field lets go, as before.
      var labels = this._tileLabels(el);
      var next = this._nextEmptyTileId(labels, el);
      if (next) {
        event.preventDefault();
        this._focusTileLabel(next, el.classList[0], el.closest('.board, .md-board-detail-grid') || document);
        // If focus could not move, let go of the field: its focusout starts the one lookup, and
        // _focusTileLabel's one-frame re-check then moves focus to the next tile.
        if (document.activeElement === el) { el.blur(); }
      } else {
        el.blur();
      }
    } else if (event.keyCode == 9 || event.code == 'Tab' || event.key == 'Tab') {
      // Tab and Shift+Tab go to the next and previous tile's label, not to the tile's own link.
      // On the last (or first) tile the browser's own Tab order takes over, so focus can leave the grid.
      var tiles = this._tileLabels(el);
      var at = tiles.indexOf(el);
      var to = at < 0 ? null : tiles[event.shiftKey ? at - 1 : at + 1];
      if (to) {
        event.preventDefault();
        this._focusTileLabel(this._tileId(to), el.classList[0], el.closest('.board, .md-board-detail-grid') || document);
      }
    } else if (event.keyCode == 27 || event.code == 'Escape') {
      // Revert to the original value and blur (no commit, so the button keeps its label)
      event.preventDefault();
      event.stopPropagation();
      if (this._original_value !== undefined) {
        event.target.value = this._original_value;
      }
      event.target.blur();
    }
  }

  @action
  handleFocusOut(event) {
    var el = event.target;
    var id = this._getButtonId(el);
    editManager.lucky_symbol(id);
    // Re-fit this one label when it's a board-detail symbol-card label input.
    // Guards against refitting label-fields used elsewhere (button stash,
    // classic board, folder-tab inputs).
    if (el && el.classList && el.classList.contains('md-board-detail-symbol-card__label-input')) {
      var gridEl = el.closest && el.closest('.md-board-detail-grid');
      if (gridEl) {
        labelFit.fit_one(el, gridEl);
      }
    }
  }
}
