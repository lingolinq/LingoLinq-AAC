import Controller from '@ember/controller';
import { inject as service } from '@ember/service';
import { computed } from '@ember/object';
import modal from '../utils/modal';
import i18n from '../utils/i18n';
import { display_name_for } from '../utils/display_name';
import capabilities from '../utils/capabilities';

export default Controller.extend({
  appState: service('app-state'),
  persistence: service('persistence'),
  router: service('router'),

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
    this.ctrlActionNoBubble = function(actionName) {
      var bound = Array.prototype.slice.call(arguments, 1);
      return function(event) {
        if (event && event.stopPropagation) { event.stopPropagation(); }
        if (event && event.preventDefault) { event.preventDefault(); }
        self.send.apply(self, [actionName].concat(bound));
      };
    };

    const appState = this.get('appState');
    if (appState.get('sessionUser')) {
      this.set('cookies', !!appState.get('sessionUser.preferences.cookies'));
    } else {
      this.set('cookies', localStorage['enable_cookies'] === 'true');
    }
  },

  // An iPad reports a Mac user agent, so the user agent alone missed it (#1201); same rule as components/support.js.
  ios: computed(function() {
    return !!capabilities.ios_device;
  }),

  author_ids: computed('appState.sessionUser.supervisors', 'appState.sessionUser.id', function() {
    const appState = this.get('appState');
    const list = [];
    const sessionUser = appState.get('sessionUser');
    if (sessionUser) {
      list.push({
        id: sessionUser.id,
        name: display_name_for(sessionUser) + ' <' + sessionUser.get('email') + '>'
      });
      (sessionUser.get('supervisors') || []).forEach(function(sup) {
        list.push({ id: sup.id, name: display_name_for(sup) + ' (' + sup.user_name + ')' });
      });
    }
    list.push({ id: 'custom', name: i18n.t('other_account', "Other Account") });
    return list;
  }),

  prompt_user: computed('appState.sessionUser', 'author_id', function() {
    return !this.get('appState.sessionUser') || this.get('author_id') === 'custom';
  }),

  actions: {
    toggle_cookies() {
      const appState = this.get('appState');
      if (appState.get('sessionUser')) {
        appState.set('sessionUser.watch_cookies');
        appState.set('sessionUser.preferences.cookies', !appState.get('sessionUser.preferences.cookies'));
        appState.get('sessionUser').save().then(() => {
          this.set('cookies', !!appState.get('sessionUser.preferences.cookies'));
        }, function() {});
      } else {
        appState.toggle_cookies(localStorage['enable_cookies'] !== 'true');
        this.set('cookies', localStorage['enable_cookies'] === 'true');
      }
    },
    updateAuthorId(id) {
      this.set('author_id', id);
    },
    show_speak_mode_intro_again() {
      const appState = this.get('appState');
      const user = appState.get('currentUser');
      if (!user) { return; }
      const progress = user.get('preferences.progress') || {};
      delete progress.speak_mode_intro_done;
      user.set('preferences.progress', progress);
      appState.set('speak-mode-intro', false);
      const router = this.get('router');
      user.save().then(() => {
        router.transitionTo('index').then(() => {
          modal.open('speak-mode-intro');
        });
      }, function() {});
    },
    submit_message() {
      if (!this.get('email') && !this.get('appState.currentUser')) { return; }
      const message = {
        name: this.get('name'),
        email: this.get('email'),
        author_id: this.get('author_id'),
        recipient: 'support',
        subject: this.get('subject'),
        locale: i18n.langs.preferred,
        message: this.get('message')
      };
      const _this = this;
      this.set('disabled', true);
      this.set('error', false);
      this.get('persistence').ajax('/api/v1/messages', {
        type: 'POST',
        data: { message: message }
      }).then(function() {
        _this.set('disabled', false);
        modal.success(i18n.t('message_delivered', "Message sent! Thank you for reaching out!"));
        _this.get('router').transitionTo('index');
      }, function() {
        _this.set('error', true);
        _this.set('disabled', false);
      });
    }
  }
});
