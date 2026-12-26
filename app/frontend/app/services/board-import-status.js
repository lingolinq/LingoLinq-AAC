import Service, { inject as service } from '@ember/service';
import EmberObject, { computed, observer } from '@ember/object';
import backend_user_id from '../utils/backend_user_id';
import boardImportNotice from '../utils/board_import_notice';
import boardsPageListCache from '../utils/boards_page_list_cache';
import i18n from '../utils/i18n';

// Board.import_results returns full board records after the final linking pass.
// Check those links, not the upload percentage or the delayed search index.
// Only count a page once, even if several buttons point to it or it links home.
function connectedPages(boards) {
  const root = boards[0];
  if (!root.id || (root.copy_id && root.copy_id !== root.id)) { return { connected: 0, valid: false }; }
  const pages = new Map(boards.filter(b => b?.id && (b === root || b.copy_id === root.id)).map(b => [b.id, b]));
  const keys = new Set(boards.map(b => b?.key).filter(Boolean));
  let valid = pages.size === boards.length && keys.size === boards.length;
  const visited = new Set([root.id]);
  for (const id of visited) {
    const board = pages.get(id);
    if (!Array.isArray(board.grid?.order) || !Array.isArray(board.buttons)) {
      valid = false;
      continue;
    }
    const cells = new Set(board.grid.order.flat().filter(cell => cell != null).map(String));
    for (const button of board.buttons) {
      const link = button?.load_board;
      if (!link || button.id == null || !cells.has(String(button.id))) { continue; }
      const target = pages.get(link.id);
      // A second valid button to the same page must not hide a conflicting link.
      if (!target || (link.key && link.key !== target.key)) {
        valid = false;
      } else {
        visited.add(link.id);
      }
    }
  }
  return { connected: visited.size, valid };
}

export default Service.extend({
  session: service('session'),
  modal: service('modal'),
  appState: service('app-state'),

  init() {
    this._super(...arguments);
    this.set('jobs', []);
  },

  // Modeling changes the displayed communicator, not the signed-in owner.
  sessionOwner: computed('session.{user_id,isAuthenticated,as_user_id}', function() {
    return this.get('session.isAuthenticated') && !this.get('session.as_user_id') ? this.get('session.user_id') : null;
  }),

  account: computed('sessionOwner', 'appState.{sessionUser,currentUser}', function() {
    const id = this.get('sessionOwner');
    return id &&
      id === backend_user_id(this.get('appState.sessionUser')) &&
      id === backend_user_id(this.get('appState.currentUser')) ? id : null;
  }),

  resetAccount: observer('sessionOwner', function() {
    this.set('jobs', this.jobs.filter(job => job.owner === this.get('sessionOwner')));
  }),

  current: computed('jobs.@each.import_dismissed_to_background', 'account', function() {
    return this.jobs.find(job => job.owner === this.get('account') && job.import_dismissed_to_background);
  }),

  begin(progressor) {
    const owner = this.get('account');
    // Decide at the start. A settings refresh must not divert a foreground
    // completion into a hidden drawer while its dialog waits for navigation.
    if (!owner || !this.get('appState.feature_flags.coughdrop_url_import')) { return; }
    progressor.setProperties({ owner, trackingImport: true, pending: true });
    this.set('jobs', [progressor, ...this.jobs]);
  },

  dismiss(job) {
    this.set('jobs', this.jobs.filter(item => item !== job));
  },

  // Return true when the caller must not navigate or show the old temporary toast.
  finish(progressor, result, skipped = 0) {
    if (!progressor.trackingImport) { return false; }
    const active = this.jobs.includes(progressor) && progressor.owner === this.get('sessionOwner');
    const foreground = active && !progressor.import_dismissed_to_background && progressor.owner === this.get('account');
    if (!foreground && this.get('modal.currentTemplate') === 'importing-boards' &&
        this.get('modal.currentOptions') === progressor) {
      this.modal.close();
    }
    if (!active) { return true; }
    const first = result?.[0];
    const root = first?.board || first;
    if (root?.key) {
      boardsPageListCache.clearSnapshots();
      this.incrementProperty('completed');
    }
    if (foreground) {
      this.dismiss(progressor);
      return false;
    }

    // Retain only the notice and destination, never a second copy of the vocabulary.
    const notice = EmberObject.create({ owner: progressor.owner, import_dismissed_to_background: true });
    if (!root?.key || !Array.isArray(result) || result.error) {
      notice.set('error', result?.error?.protected ?
        i18n.t('protected_import_failed', "Board Import Failed: Protected Materials cannot be imported") :
        i18n.t('board_import_failed', "Board Import failed"));
    } else {
      const total = result.length;
      const { connected, valid } = connectedPages(result.map(item => item?.board || item));
      notice.setProperties({
        key: root.key, total, connected, single: total === 1, ready: valid && connected === total,
        checkLinks: !valid && connected === total,
        detail: boardImportNotice(first, skipped)
      });
    }
    this.set('jobs', this.jobs.map(item => item === progressor ? notice : item));
    return true;
  }
});
