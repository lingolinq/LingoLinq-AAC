import Component from '@ember/component';
import { inject as service } from '@ember/service';
import { computed } from '@ember/object';
import modal from '../utils/modal';

/* Shown when Save Board is pressed with more words than the grid has spaces (#1399 section 4).
 * Typing never grows the grid, and the save places a button only inside the grid
 * (`create-board-new.js` `_completeSaveBoard`), so without this the extra words were left off
 * the board without a word. The dialog offers the near-square grid that holds them, with a small
 * picture of it, or going back to edit.
 *
 * Resolves with 'save_grown'. Cancel closes with no value, which the caller reads as "do not save".
 */
export default Component.extend({
  modal: service('modal'),
  tagName: '',

  init() {
    this._super(...arguments);
    var self = this;
    this.ctrlAction = function(actionName) {
      var bound = Array.prototype.slice.call(arguments, 1);
      return function() {
        var args = bound.concat(Array.prototype.slice.call(arguments));
        var evt = args[args.length - 1];
        if (evt && typeof evt.preventDefault === 'function' && (evt.type || evt.target)) {
          if (evt.preventDefault) { evt.preventDefault(); }
          args.pop();
        }
        self.send.apply(self, [actionName].concat(args));
      };
    };

    var modalService = this.get('modal');
    var template = 'confirm-grow-board';
    var options = (modalService && modalService.getSettingsFor && modalService.getSettingsFor(template)) ||
                  (modalService && modalService.settingsFor && modalService.settingsFor[template]) ||
                  this.get('model') || {};
    this.set('model', options);
  },

  /** "6 × 8". Assembled here so the two numbers and the separator can never be split across
   *  translated fragments. */
  grid_label: computed('model.rows', 'model.columns', function() {
    return (this.get('model.rows') || 0) + ' × ' + (this.get('model.columns') || 0);
  }),

  /** The near-square size that holds every word (`fit_grid`, utils/board_grid.js). */
  grow_label: computed('model.grow_rows', 'model.grow_columns', function() {
    return (this.get('model.grow_rows') || 0) + ' × ' + (this.get('model.grow_columns') || 0);
  }),

  actions: {
    close() {
      this.get('modal').close();
    },
    opening() {},
    closing() {},
    save_grown() {
      modal.close('save_grown');
    }
  },

  didInsertElement() {
    this._super(...arguments);
    var self = this;
    this.onClose = function() { self.send('close'); };
    this.onOpening = function() { self.send('opening'); };
    this.onClosing = function() { self.send('closing'); };
  }
});
