import Component from '@ember/component';
import { computed } from '@ember/object';
import { inject as service } from '@ember/service';
import { board_view_route } from '../utils/board_view';

export default Component.extend({
  tagName: '',
  imports: service('board-import-status'),
  appState: service('app-state'),
  modal: service('modal'),
  copy: service('copy-progress'),
  sync: service('sync-notice'),
  router: service('router'),

  job: computed('imports.current', 'appState.{speak_mode,edit_mode}', 'modal.{currentTemplate,boardPreview}', 'copy.status', 'sync.status', function() {
    if (this.get('appState.speak_mode') || this.get('appState.edit_mode') ||
        this.get('modal.currentTemplate') || this.get('modal.boardPreview') ||
        this.get('copy.status') || this.get('sync.status')) { return null; }
    return this.get('imports.current');
  }),

  init() {
    this._super(...arguments);
    this.dismiss = () => this.imports.dismiss(this.get('job'));
    this.hide = () => this.get('job').set('hidden', true); // pending only: the result still gets its own card
    this.open = () => {
      const job = this.get('job');
      if (!job?.key) { return; }
      const parts = job.key.split('/');
      const transition = parts.length >= 2 ?
        this.router.transitionTo(board_view_route(this.get('appState.effective_view_user')), parts[0], parts.slice(1).join('/')) :
        this.router.transitionTo('board', job.key);
      const imports = this.imports;
      transition.then(() => {
        if (!imports.isDestroying && !imports.isDestroyed) { imports.dismiss(job); }
      }, () => {
        // The router handles load errors. Leave this shortcut available for another try.
      });
    };
  }
});
