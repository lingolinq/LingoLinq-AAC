import Component from '@ember/component';
import Subscription from '../utils/subscription';
import modal from '../utils/modal';
import progress_tracker from '../utils/progress_tracker';
import session from '../utils/session';
import capabilities from '../utils/capabilities';
import i18n from '../utils/i18n';
import $ from 'jquery';
import { observer } from '@ember/object';
import { computed } from '@ember/object';
import { inject as service } from '@ember/service';
import apiErrorMessage from '../utils/api_error_message';
export default Component.extend({
  appState: service('app-state'),
  persistence: service('persistence'),
  update_classes: Subscription.update_classes_observer,
  app_state: computed(function() {
    return this.appState;
  }),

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
  },

  didInsertElement: function() {
    if($(this.element).width() < 850) {
      $(this.element).addClass('skinny_subscription');
    }
    this.set('session', session);
    this.set('see_pricing', true);
    this.set('purchase_state', null);
    session.check_token();

    if((this.get('session.invalid_token') || !capabilities.access_token) && !this.get('pricing_only')) {
      console.error('subscription_missing_access_token');
      this.set('not_authenticated', true);
    }
    this.update_classes();
  },
  supervisor_options: computed('subscription.subscription_amount', function() {
    var list = [
      {name: i18n.t('0', "0"), id: 0},
      {name: i18n.t('1', "1"), id: 1},
      {name: i18n.t('2', "2"), id: 2},
      {name: i18n.t('3', "3"), id: 3},
      {name: i18n.t('4', "4"), id: 4},
      {name: i18n.t('5', "5"), id: 5},
    ];
    if(this.get('subscription.subscription_amount').match(/^long_term/)) {
//      list.shift();
//      list.shift();
    }
    return list;

  }),
  trial_choice: computed(
    'trial_option',
    'see_pricing',
    'subscription.user.really_expired',
    function() {
      return this.get('trial_option') && !this.get('see_pricing') && !this.get('subscription.user.really_expired');
    }
  ),
  update_not_authenticated: observer('session.invalid_token', 'pricing_only', function() {
    if(!this.get('pricing_only') && this.get('session.invalid_token')) {
      this.set('not_authenticated', true);
    }
  }),
  actions: {
    toggle_explanation: function(type) {
      this.set('explanation_' + type, !this.get('explanation_' + type));
    },
    show_expiration_notes: function() {
      this.set('show_expiration_notes', true);
    },
    show_alternative_pricing: function() {
      this.set('show_alternative_pricing', !this.get('show_alternative_pricing'));
    },
    openCloudExtras: function() {
      modal.open('cloud-extras');
    },
    skip_subscription: function() {
      var role = this.get('subscription.user_type');
      var user = this.get('user');
      user.set('preferences.role', role);
      var progress = user.get('preferences.progress') || {};
      progress.skipped_subscribe_modal = true;
      user.set('preferences.progress', progress);
      user.save().then(null, function() { });
      // TODO: this really belongs in the modal controller
      if (this.subscription_skip) {
        this.subscription_skip();
      }
    },
    reload: function() {
      location.reload();
    },
    logout: function() {
      session.sign_out();
    },
    reset: function() {
      this.get('subscription').reset();
    },
    set_user_type: function(type) {
      this.set('subscription.user_type', type);
    },
    set_subscription_type: function(type) {
      window.subby = this.get('subscription');
      if(type && (type.match(/communicator/) || type.match(/gift_code/))) {
        this.set('subscription.user_type', 'communicator');
        type = type.replace(/_communicator/, '');
      }
      this.get('subscription').setProperties({
        eval: false,
        subscription_type: type,
        subscription_amount: 'reset'
      })
    },
    set_special_subscription: function() {
      this.set('subscription.special_type', !this.get('subscription.special_type'));
    },
    set_subscription: function(amount) {
      if(amount && amount.match(/slp/)) {
        this.get('subscription').setProperties({
          subscription_type: 'long_term',
          user_type: 'supporter',
          subscription_amount: amount
        })
      } else if(amount && amount.match(/eval/)) {
        this.get('subscription').setProperties({
          subscription_type: 'long_term',
          user_type: 'communicator',
          subscription_amount: amount
        })
      } else {
        this.set('subscription.subscription_amount', amount);
      }
    },
    bulk_purchase: function() {
      this.set('show_bulk_purchase', !this.get('show_bulk_purchase'));
    },
    show_options: function() {
      this.set('subscription.show_options', true);
      this.set('subscription.show_cancel', false);
    },
    check_pricing: function() {
      this.set('see_pricing', true);
    },
    check_gift: function() {
      this.get('subscription').check_gift();
    },
    purchase: function() {
      var subscription = this.get('subscription');
      var user = this.get('user');
      if(!Subscription.ready || !subscription || !user) {
        modal.error(i18n.t('purchasing_not_read', "There was a problem initializing the purchasing system. Please contact support."));
        return;
      } else if(!subscription.get('valid')) {
        return;
      }
      var _this = this;
      _this.set('purchase_state', {pending: true});
      var subscribe = function(token, type, code) {
        subscription.set('finalizing_purchase', true);
        if(subscription.get('extras') && type != 'gift_code') {
          type = type + "_plus_extras";
        }
        if(subscription.get('communicator_type') && subscription.get('included_supporters') > 0 && type != 'gift_code') {
          type = type + "_plus_" + subscription.get('included_supporters') + "_supporters";
        }
        _this.persistence.ajax('/api/v1/users/' + user.get('user_name') + '/subscription', {
          type: 'POST',
          data: {
            token: token,
            type: type,
            code: code,
            confirmation: subscription.get('confirmation')
          }
        }).then(function(data) {
          progress_tracker.track(data.progress, function(event) {
            if(event.status == 'errored') {
              if (_this.subscription_error) {
                _this.subscription_error(i18n.t('user_subscription_update_failed_try_again', "Purchase failed. Please try again or contact support for help."));
              }
              _this.set('purchase_state', null);
              _this.send('reset');
              console.log(event);
              if(event.sub_status == 'server_unresponsive') {
                console.error('purchase_server_timeout');
              } else {
                console.error('purchase_progress_failed');
              }
            } else if(event.status == 'finished' && event.result && event.result.success === false && event.result.error == 'card_declined') {
              _this.set('purchase_state', null);
              var str = i18n.t('card_declined', "Purchase failed, your card was declined. Please try a different card or contact support for help.");
              if(event.result.decline_code && event.result.decline_code == 'fraudulent') {
                str = i18n.t('card_declined_by_billing_high_risk', "Purchase failed, our billing system has flagged your card as high-risk. Please try a different card or contact support for help.");
              } else if(event.result.decline_code && event.result.decline_code == 'stolen_card') {
                str = i18n.t('card_declined_by_billing_stolen', "Purchase failed, our billing system has flagged your card as being stolen. Please try a different card or contact support for help.");
              }

              if (_this.subscription_error) {
                _this.subscription_error(str);
              }
              _this.send('reset');
              console.log(event);
            } else if (event.result && event.result.success === false) {
              _this.set('purchase_state', null);
              if (_this.subscription_error) {
                _this.subscription_error(i18n.t('user_subscription_update_failed_try_again', "Purchase failed. Please try again or contact support for help."));
              }
              _this.send('reset');
              console.log(event);
              console.error('purchase_other_error');
            } else if(event.status == 'finished') {
              _this.set('purchase_state', null);
              user.set('needs_billing_update', false);
              if(user.get('preferences')) {
                user.reload().then(function() {
                  user.set('preferences.progress.subscription_set', true);
                  user.save();
                  if (_this.subscription_success) {
                    _this.subscription_success(i18n.t('user_subscribed', "Your purchase succeeded! Thank you for supporting %app_name%!"));
                  }
                  try { _this.send('reset'); } catch(e) {  }
                }, function() {
                  if (_this.subscription_error) {
                    _this.subscription_error(i18n.t('user_subscription_reload_failed', "Purchase succeeded, but there was a problem reloading your user account. Please try loading this page again."));
                  }
                });
              } else {
                location.reload();
              }
            }
          });
        }, function(err) {
          // finalizing_purchase hides this component. Clear it on the subscription
          // first: set() on a destroyed component asserts in dev and would skip
          // the rest of this handler (ember-source property_set).
          subscription.set('finalizing_purchase', false);
          if (!_this.isDestroyed && !_this.isDestroying) {
            _this.set('purchase_state', null);
          }
          console.log(err);
          console.error('purchase_subscription_start_failed');
          // Server sentence: fakeXHR.responseJSON.error, else result.error
          // (utils/api_error_message.js). Offline is {offline, error:'not online'}
          // (services/persistence.js) and keeps the translated fallback.
          var fallback = i18n.t('user_subscription_update_failed_logout', "Purchase failed unexpectedly. Please try logging out and back in. If that doesn't work, please contact support for help.");
          var serverText = (err && err.offline) ? '' : apiErrorMessage(err, '');
          if(serverText && serverText.match(/Access token required/)) {
            console.error('purchase_subscription_missing_token');
            var authMessage = i18n.t('user_subscription_unauthenticated', "Purchase failed, it looks like your login may have timed out. Please try logging out and back in. If that doesn't help, please contact support and we'll help figure things out.");
            if (typeof _this.subscription_authentication_error === 'function') {
              _this.subscription_authentication_error(authMessage);
            }
            if (typeof _this.subscription_error === 'function') {
              _this.subscription_error(authMessage);
            }
          } else if (typeof _this.subscription_error === 'function') {
            _this.subscription_error(serverText || fallback);
          }
        });
      };

      if(subscription.get('gift_code') && subscription.get('communicator_type') && subscription.get('long_term_subscription') && subscription.get('amount_in_dollars') == 0) {
        subscribe({code: subscription.get('gift_code')}, 'gift_code');
      } else {
        Subscription.purchase(subscription).then(function(result) {
          console.error('purchase_promise_resolved');
          subscribe(result, subscription.get('subscription_amount_plus_trial'), subscription.get('gift_code'));
        }, function(err) {
          _this.set('purchase_state', null);
          if(err && err.wrong_user) {
            modal.error(i18n.t('purchasing_wrong_user', "This device has already been used to purchase the app, but for a different user"));
          } else {
            modal.error(i18n.t('purchasing_not_completed', "There was an unexpected problem completing your purchase"));
          }
          console.error('purchase_promise_rejected');
        });
      }
    }
  }
});
