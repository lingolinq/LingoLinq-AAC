import Controller from '@ember/controller';
import { inject as service } from '@ember/service';
import { alias } from '@ember/object/computed';
import LingoLinq from '../../app';
import modal from '../../utils/modal';
import Utils from '../../utils/misc';
import i18n from '../../utils/i18n';
import $ from 'jquery';
import app_state from '../../utils/app_state';
import persistence from '../../utils/persistence';
import { observer } from '@ember/object';
import { computed } from '@ember/object';
import backend_user_id, { same_person } from '../../utils/backend_user_id';
import { get as emberGet } from '@ember/object';
import { refresh_after_symbol_access_change } from '../../utils/symbol-access';

export default Controller.extend({
  appState: service('app-state'),
  session: service('session'),
  // Alias for template compatibility (template uses this.app_state)
  app_state: alias('appState'),
  router: service('router'),

  init() {
    this._super(...arguments);
    var self = this;
    this.ctrlAction = function(actionName) {
      var bound = Array.prototype.slice.call(arguments, 1);
      return function(event) {
        if (event && event.preventDefault) { event.preventDefault(); }
        self.send.apply(self, [actionName].concat(bound));
      };
    };
    this.onSaveProfile = function(event) {
      if (event && event.preventDefault) { event.preventDefault(); }
      self.send('saveProfile');
    };
    this.onRegistrationTypeChange = function(value) {
      self.set('model.preferences.registration_type', value);
    };
    this.onExternalAccessMethodChange = function(value) {
      self.set('external_access_method', value);
    };
  },

  registration_types: LingoLinq.registrationTypes,
  allow_shares_options: [
    {name: i18n.t('email_shares', "Email"), id: 'email'},
    {name: i18n.t('text_shares', "Text Message"), id: 'text'},
    {name: i18n.t('app_shares', "In-App Notification"), id: 'app'}
  ],
  notification_frequency_options: [
    {name: i18n.t('no_notifications', "Don't Email Me Communicator Reports"), id: ''},
    {name: i18n.t('weekly_notifications', "Email Me Weekly Communicator Reports"), id: '1_week'},
    {name: i18n.t('bi_weekly_reports', "Email Me Communicator Reports Every Two Weeks"), id: '2_weeks'},
    {name: i18n.t('monthly_reports', "Email Me Monthly Communicator Reports"), id: '1_month'}
  ],
  goal_notification_options: [
    {name: i18n.t('email_goal_completion', "Email Me When Goals are Completed or Badges are Earned"), id: 'enabled'},
    {name: i18n.t('dont_email_goal_completion', "Don't Email Me When Goals are Completed or Badges are Earned"), id: 'disabled'}
  ],
  title: computed('model.user_name', function() {
    return "Edit " + this.get('model.user_name');
  }),
  // The server parses model@<global id> (User.find_for_login); a 'self' record gives model@self, which never signs in.
  valet_user_name: computed('model.id', 'model.global_id', function() {
    if(this.get('model.id')) {
      return "model@" + backend_user_id(this.get('model')).replace(/_/, '.')
    } else {
      return "";
    }
  }),
  set_external_device: observer('model.external_device', function() {
    this.set('allow_external_device', !!this.get('model.external_device'));
    this.set('external_device', this.get('model.external_device.device_name'));
    this.set('external_vocab', this.get('model.external_device.vocab_name'));
    this.set('external_vocab_size', this.get('model.external_device.size'));
    this.set('external_access_method', this.get('model.external_device.access_method'));
  }),
  access_methods: computed(function() {
    return [
      {name: i18n.t('touch', "Touch"), id: 'touch'},
      {name: i18n.t('partner_assisted_scanning', "Partner-Assisted Scanning"), id: 'partner_scanning'},
      {name: i18n.t('auditory_or_visual_scanning', "Auditory/Visual Scanning"), id: 'scanning'},
      {name: i18n.t('head_tracking', "Head Tracking"), id: 'head'},
      {name: i18n.t('eye_gaze_tracking', "Eye Gaze Tracking"), id: 'gaze'},
      {name: i18n.t('other', "Other"), id: 'other'},
    ];
  }),
  device_options: computed(function() {
    return [].concat(LingoLinq.User.devices).concat({id: 'other', name: i18n.t('other', "Other")});
  }),
  vocab_options: computed('external_device', function() {
    var str = this.get('external_device');
    var device = LingoLinq.User.devices.find(function(d) { return d.name == str; });
    var res = [];
    if(device && device.vocabs && device.vocabs.length > 0) {
      res = res.concat(device.vocabs);
    }
    return res.concat([{id: 'custom', name: i18n.t('custom_vocab', "Custom Vocabulary")}]);
  }),
  load_webhooks: function() {
    var _this = this;
    _this.set('webhooks', {loading: true});
    Utils.all_pages('webhook', {user_id: this.get('model.id')}, function(partial) {
    }).then(function(res) {
      _this.set('webhooks', res);
    }, function(err) {
      _this.set('webhooks', {error: true});
    });
  },
  tools: computed('model.integrations', function() {
    if(this.get('model.integrations') && this.get('model.integrations').length > 0) {
      return this.get('model.integrations').filter(function(i) { return i.get('icon_url'); });
    } else {
      return null;
    }
  }),
  // True when the page shows the person's own account and they are not acting as another user. While acting as
  // another user, sessionUser is that user, so the session's as_user_id (sent as X-As-User-Id, utils/extras.js)
  // decides it. Unknown session user reads as someone else.
  own_account_2fa: computed('model.id', 'model.global_id', 'appState.sessionUser.id', 'appState.sessionUser.global_id', 'session.as_user_id', function() {
    if(this.get('session.as_user_id')) { return false; }
    var me = this.get('appState.sessionUser');
    return same_person(this.get('model'), me, me);
  }),
  load_integrations: observer('model.id', function(reload) {
    var _this = this;
    this.get('model').check_integrations(reload);
    this.set('status_2fa', null);
  }),
  actions: {
    update_2fa: function(action) {
      var _this = this;
      var uri = _this.get('status_2fa.uri');
      _this.set('status_2fa', {loading: true, uri: uri});
      var opts = {action_2fa: action};
      if(action == 'confirm') {
        opts.code_2fa = _this.get('code_2fa');
      }
      // The account the request is for; the page may show another one by the time the answer arrives.
      var user = _this.get('model');
      persistence.ajax('/api/v1/users/' + user.get('id') + '/2fa', {
        type: 'POST',
        data: opts
      }).then(function(res) {
        // The answer carries the account's 2FA state after the change (users_controller.rb update_2fa).
        if(res && res.state) {
          user.set('state_2fa', res.state);
        }
        if(_this.get('model') !== user) { return; }
        if(res.uri) {
          _this.set('code_2fa', '');
          _this.set('status_2fa', {uri: res.uri});
        } else {
          _this.set('status_2fa', {success: true});
        }
      }, function(err) {
        if(_this.get('model') !== user) { return; }
        _this.set('status_2fa', {error: true, uri: uri});
      });
    },
    pick_avatar: function() {
      var _this = this;
      modal.open('pick-avatar', {user: this.get('model')}).then(function(res) {
        if(res && res.image_url) {
          _this.get('model').set('avatar_url', res.image_url);
        }
      });
    },
    generate_qr: function() {
      this.send('saveProfile', 'qr');
    },
    enable_change_password: function() {
      this.set('change_password', true);
    },
    set_device: function(device) {
      this.set('external_device', device.name);
    },
    set_vocab: function(vocab) {
      this.set('external_vocab', vocab.name);
      if(vocab.buttons) {
        this.set('external_vocab_size', vocab.buttons);
      }
    },
    saveProfile: function(action) {
      // TODO: add a "save pending..." status somewhere
      var user = this.get('model');
      user.set('preferences.progress.profile_edited', true);
      var _this = this;
      if(user.get('password') && user.get('password').length < 8) {
        modal.error(i18n.t('short_password_warning_8', "Password must be at least 8 characters long"));
        return;
      } else if(user.get('valet_login') && (user.get('valet_password') || '').length > 0 && (user.get('valet_password') || '').length < 8) {
        modal.error(i18n.t('short_valet_password_8', "Valet Password must be at least 8 characters long"));
        return;
      } else if(user.get('valet_login') && !user.get('valet_password_set') && (user.get('valet_password') || '').length == 0) {
        modal.error(i18n.t('valet_password_required', "Valet Password must be set to enable valet login"));
        return;
      }
      if(user.get('supporter_role') && user.get('valet_login')) {
        user.set('valet_long_term', true);
        user.set('valet_prevent_disable', true);
      }
      if(this.get('allow_external_device')) {
        var str = this.get('external_device');
        var device = {device_name: this.get('external_device')};
        var found_device = LingoLinq.User.devices.find(function(d) { return d.name == str; });
        if(found_device) {
          device.device_id = found_device.id;
        }
        if(this.get('external_vocab')) {
          var str = this.get('external_vocab');
          device.vocab_name = str;
          var vocabs = (found_device || {vocabs: []}).vocabs || [];
          var vocab = vocabs.find(function(v) { return v.name == str; });
          if(vocab) {
            device.vocab_id = vocab.id;
          }
        }
        if(this.get('external_vocab_size')) {
          device.size = parseInt(this.get('external_vocab_size'), 10);
          if(!device.size) { delete device['size']; }
        }
        if(this.get('external_access_method')) {
          device.access_method = this.get('external_access_method');
        }
        user.set('external_device', device);
      } else {
        user.set('external_device', false);
      }
      var password_changed = !!user.get('password');
      user.save().then(function(user) {
        user.set('password', null);
        user.set('valet_password', null);
        var done = function() {
          if(action == 'qr') {
            modal.open('modals/valet-mode', {user: user});
          } else {
            _this.get('router').transitionTo('user', user.get('user_name'));
          }
        };
        // Offered, never required. Offline the new password has not reached the server yet.
        if(password_changed && _this.get('own_account_2fa') && persistence.get('online')) {
          modal.open('sign-out-devices', {user: user}).then(done, done);
        } else {
          done();
        }
      }, function(err) {
        if(err.responseJSON && err.responseJSON.errors && err.responseJSON.errors[0] == "incorrect current password") {
          modal.error(i18n.t('incorrect_password', "Incorrect current password"));
        } else {
          modal.error(i18n.t('save_failed', "Save failed."));
        }
      });
    },
    cancelSave: function() {
      var user = this.get('model');
      user.rollbackAttributes();
      this.get('router').transitionTo('user', user.get('user_name'));
    },
    manage_connections: function() {
      this.set('managing_connections', !this.get('managing_connections'));
      if(this.get('managing_connections')) {
        this.load_webhooks();
      }
    },
    add_webhook: function() {
      var _this = this;
      modal.open('add-webhook', {user: this.get('model')}).then(function(res) {
        if(res && res.created) {
          _this.load_webhooks();
        }
      });
    },
    delete_webhook: function(webhook) {
      var _this = this;
      modal.open('confirm-delete-webhook', {user: this.get('model'), webhook: webhook}).then(function(res) {
        if(res && res.deleted) {
          _this.load_integrations(true);
          _this.load_webhooks();
        }
      });
    },
    test_webhook: function(webhook) {
      modal.open('test-webhook', {user: this.get('model'), webhook: webhook});
    },
    add_integration: function() {
      var _this = this;
      modal.open('add-integration', {user: this.get('model')}).then(function(res) {
        if(res && res.created) {
          _this.load_integrations(true);
          _this.load_webhooks();
        }
      });
    },
    browse_tools: function(tool) {
      var _this = this;
      modal.open('add-tool', {user: this.get('model'), tool: tool}).then(function(res) {
        if(res && res.added) {
          _this.load_integrations(true);
          _this.load_webhooks();
          // A LessonPix account changes which symbol libraries the user may use (enabled_protected_sources).
          if(res.integration_key == 'lessonpix' || (!res.integration_key && tool == 'lessonpix')) {
            refresh_after_symbol_access_change(_this.get('model'), _this.get('appState'));
          }
        }
      });
    },
    integration_details: function(integration) {
      modal.open('integration-details', {integration: integration, user: this.get('model')});
    },
    delete_integration: function(integration) {
      var _this = this;
      modal.open('confirm-delete-integration', {user: this.get('model'), integration: integration}).then(function(res) {
        if(res && res.deleted) {
          _this.load_integrations(true);
          _this.load_webhooks();
          // Removing a LessonPix account ends the user's LessonPix access (enabled_protected_sources).
          var key = integration && (emberGet(integration, 'template_key') || emberGet(integration, 'integration_key'));
          if(key == 'lessonpix') {
            refresh_after_symbol_access_change(_this.get('model'), _this.get('appState'));
          }
        }
      });
    },
    delete_user: function() {
      modal.open('modals/confirm-delete-user', {user: this.get('model')});
    },
    set_picture: function() {
      var _this = this;
      modal.open('pick-avatar', {user: {}}).then(function(res) {
        if(res && res.image_url) {
          _this.set('contact_image_url', res.image_url);
          _this.send('add_contact');
        }
      });
    },
    message_link: function(contact) {
      var u = LingoLinq.store.createRecord('utterance', {
        button_list: [{'label': "You can use this link to message me!"}], 
        sentence: "You can use this link to message me!",
        timestamp: (new Date()).getTime() / 1000,
        private_only: true,
        user_id: backend_user_id(this.get('model')) // utterance[user_id] is nested, so the server never rewrites 'self'
      });
      var user = {
        user_name: contact.name,
        avatar_url: contact.image_url,
        id: backend_user_id(this.get('model')) + 'x' + contact.hash // Utterance#share_with splits this on 'x' and finds the user by global id
      }
      var _this = this;
      u.save().then(function(u) {
        modal.open('confirm-notify-user', {user: user, private_only: true, sharer: _this.get('model'), raw: u.get('button_list'), sentence: u.get('sentence'), utterance: u});
      }, function() {
        modal.error(i18n.t('error_creating_utterance', "There was an unexpected error generating the message"));
      });
  
    },
    add_contact: function() {
      var fallback_url = "https://d18vdu4p71yql0.cloudfront.net/libraries/noun-project/Person-1361bc9acf.svg";
      if(this.get('contact_name') && this.get('contact_contact')) {
        var contact = {};
        contact.contact = this.get('contact_contact');
        contact.name = this.get('contact_name');
        contact.image_url = this.get('contact_image_url') || fallback_url;
        contact.contact_type = contact.contact.match(/@/) ? 'email' : 'sms';
        contact.temporary = true;
        if(contact.contact_type == 'email') { 
          contact.email = contact.contact; 
        } else {
          contact.cell_phone = contact.contact;
        }
        var actions = this.get('model.offline_actions') || [];
        actions.push({action: 'add_contact', value: contact});
        this.set('model.offline_actions', actions);
        var contacts = [].concat(this.get('model.contacts') || []);
        var hash = Math.random().toString + (new Date()).getTime();
        contact.hash = hash;
        contacts.push(contact);
        this.set('model.contacts', contacts);
        this.set('contact_name', null);
        this.set('contact_contact', null);
        this.set('contact_image_url', null);
      }
    },
    remove_contact: function(contact) {
      var contacts = [].concat(this.get('model.contacts') || []);
      contacts = contacts.filter(function(c) { return c.hash != contact.hash; });
      this.set('model.contacts', contacts);
      var actions = this.get('model.offline_actions') || [];
      actions.push({action: 'remove_contact', value: contact.hash});
      this.set('model.offline_actions', actions);
    }
  }
});
