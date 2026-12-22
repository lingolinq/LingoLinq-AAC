import Component from '@ember/component';
import { inject as service } from '@ember/service';
import { computed } from '@ember/object';
import modal from '../utils/modal';

/* Shown when Save Board is pressed on a board that has SOME words but not enough to fill the
 * grid it has.
 *
 * Saving is fine either way -- leftover spaces become blank buttons the board editor can fill in
 * later -- but typing never changes the grid size (#1399 section 4), so this is where the person
 * decides it. When a smaller near-square grid holds their words, the dialog offers two choices,
 * each with a small picture of the board it would make: keep the grid with its empty spaces, or
 * shrink it to fit. Otherwise it offers a plain save.
 *
 * Resolves with 'save_fit' or 'save_as_is'. Cancel closes with no value, which the caller
 * reads as "do not save".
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
    var template = 'confirm-partial-board';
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

  /** The near-square size that holds the words (`fit_grid`, utils/board_grid.js). */
  fit_label: computed('model.fit_rows', 'model.fit_columns', function() {
    return (this.get('model.fit_rows') || 0) + ' × ' + (this.get('model.fit_columns') || 0);
  }),

  actions: {
    close() {
      this.get('modal').close();
    },
    opening() {},
    closing() {},
    save_fit() {
      modal.close('save_fit');
    },
    save_as_is() {
      modal.close('save_as_is');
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
