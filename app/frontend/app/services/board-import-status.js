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
  if (!root.id || (root.copy_id && root.copy_id !== root.id)) { return 0; }
  const pages = new Map(boards.filter(b => b?.id && (b === root || b.copy_id === root.id)).map(b => [b.id, b]));
  const visited = new Set([root.id]);
  for (const id of visited) {
    const board = pages.get(id);
    const cells = new Set((board.grid?.order || []).flat().map(String));
    for (const button of board.buttons || []) {
      const link = button?.load_board;
      if (!link || button.id == null || !cells.has(String(button.id))) { continue; }
      const target = pages.get(link.id);
      if (target && (!link.key || link.key === target.key)) { visited.add(link.id); }
    }
  }
  return visited.size;
}

export default Service.extend({
  session: service('session'),
  appState: service('app-state'),

  init() {
    this._super(...arguments);
    this.set('jobs', []);
  },

  account: computed('session.{user_id,isAuthenticated,as_user_id}', 'appState.{sessionUser,currentUser,feature_flags.coughdrop_url_import}', function() {
    const id = this.get('session.user_id');
    return id && this.get('session.isAuthenticated') && !this.get('session.as_user_id') &&
      this.get('appState.feature_flags.coughdrop_url_import') &&
      id === backend_user_id(this.get('appState.sessionUser')) &&
      id === backend_user_id(this.get('appState.currentUser')) ? id : null;
  }),

  resetAccount: observer('account', function() {
    this.set('jobs', this.jobs.filter(job => job.owner === this.get('account')));
  }),

  current: computed('jobs.@each.import_dismissed_to_background', 'account', function() {
    return this.jobs.find(job => job.owner === this.get('account') && job.import_dismissed_to_background);
  }),

  begin(progressor) {
    const owner = this.get('account');
    if (!owner) { return; }
    progressor.setProperties({ owner, trackingImport: true, pending: true });
    this.set('jobs', [...this.jobs, progressor]);
  },

  dismiss(job) {
    this.set('jobs', this.jobs.filter(item => item !== job));
  },

  // Return true when the caller must not navigate or show the old temporary toast.
  finish(progressor, result, skipped = 0) {
    if (!progressor.trackingImport) { return false; }
    if (!this.jobs.includes(progressor) || progressor.owner !== this.get('account')) { return true; }
    const first = result?.[0];
    const root = first?.board || first;
    if (root?.key) {
      boardsPageListCache.clearSnapshots();
      this.incrementProperty('completed');
    }
    if (!progressor.import_dismissed_to_background) {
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
      const connected = connectedPages(result.map(item => item?.board || item));
      notice.setProperties({
        key: root.key, total, connected, single: total === 1, ready: connected === total,
        detail: boardImportNotice(first, skipped)
      });
    }
    this.set('jobs', this.jobs.map(item => item === progressor ? notice : item));
    return true;
  }
});
