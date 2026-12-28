import Component from '@ember/component';
import { inject as service } from '@ember/service';
import { alias } from '@ember/object/computed';
import { stopHashLinkNavigation } from '../utils/hash-link';

export default Component.extend({
  appState: service('app-state'),
  app_state: alias('appState'),

  // Bound here: the template passes these to {{on "click"}}, which does not bind `this`.
  init() {
    this._super(...arguments);
    var self = this;
    var run = function(name) {
      return function(evt) {
        stopHashLinkNavigation(evt);
        var action = self.get(name);
        if (action && typeof action === 'function') {
          action();
        }
      };
    };
    this.supportAction = run('support');
    this.languageAction = run('language');
  }
});
