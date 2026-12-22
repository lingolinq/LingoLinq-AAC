import Controller from '@ember/controller';
import { inject as service } from '@ember/service';
import { computed } from '@ember/object';
import { observer } from '@ember/object';
import { getOwner } from '@ember/application';
import Utils from '../utils/misc';
import i18n from '../utils/i18n';
import { is_classic } from '../utils/view_style';

export default Controller.extend({
  app_state: service('app-state'),
  router: service('router'),
  queryParams: ['org_id'],
  org_id: 'default',
  orgsLoading: false,
  orgRecords: null,

  /* Basic view gets the `ch-` rail beside every System Settings page (the parent template
     mounts it once). Same reader as controllers/organizations.js: utils/view_style#is_classic
     against `effective_view_user`. */
  isBasicView: computed('app_state.effective_view_user.preferences.board_view_style', function() {
    return is_classic(this.get('app_state.effective_view_user'));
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
    this.ctrlActionNoBubble = function(actionName) {
      var bound = Array.prototype.slice.call(arguments, 1);
      return function(event) {
        if (event && event.stopPropagation) { event.stopPropagation(); }
        if (event && event.preventDefault) { event.preventDefault(); }
        self.send.apply(self, [actionName].concat(bound));
      };
    };
    this.ctrlActionEventValue = function(actionName, targetProp) {
      return function(event) {
        var value = event && event.target ? event.target[targetProp] : undefined;
        self.send(actionName, value);
      };
    };
    this.ctrlActionEventValueBound = function(actionName, boundArg, targetProp) {
      return function(event) {
        var value = event && event.target ? event.target[targetProp] : undefined;
        self.send(actionName, boundArg, value);
      };
    };
    /* The Organization <ModernSelect>'s `@action` (2026-11-09): a real function, as the component
       calls `@action(id)` when one is chosen. `{{mut}}` there was never called (a classic component
       receives it as a value), so choosing only reached `org_id` through the two-way `selection`;
       this routes it through `setOrgId`, the one place that sets the scope. */
    this.chooseOrg = function(id) {
      self.send('setOrgId', id);
    };
    // The org list loads from routes/system-settings.js `setupController`, on every visit, for the
    // user the route has just loaded (2026-11-09; here, at creation, the user was not loaded yet on
    // a direct visit or a refresh, and the list stayed empty).
  },

  /** Site-wide settings (default org, feature groups, app defaults) require settings.admin on the
      server. The user JSON never carries `settings`, so this reads `site_admin`, which the server
      sends on the user's own record (true only for a site admin; lib/json_api/user.rb). It prefers
      `loadedUser`, the record routes/system-settings.js beforeModel loaded, because on a direct load
      app_state.sessionUser may still be unset when the child routes ask. */
  loadedUser: null,
  canEditSiteWide: computed('loadedUser.site_admin', 'app_state.sessionUser.site_admin', 'app_state.currentUser.site_admin', function() {
    var u = this.get('loadedUser') || this.get('app_state.sessionUser') || this.get('app_state.currentUser');
    return !!(u && u.get('site_admin') === true);
  }),

  loadOrganizations: function(loadedUser) {
    var _this = this;
    var user = loadedUser || this.get('app_state.currentUser');
    var managed = (user && user.get('organizations') || []).filter(function(o) {
      return o.type === 'manager' && o.restricted !== true;
    });
    var hasAdmin = managed.find(function(o) { return o.admin && o.full_manager; });
    if (hasAdmin) {
      this.set('orgsLoading', true);
      Utils.all_pages('organization', {q: 'all'}).then(function(res) {
        _this.set('orgsLoading', false);
        _this.set('orgRecords', res || []);
      }, function() {
        _this.set('orgsLoading', false);
        _this.set('orgRecords', []);
      });
    } else {
      this.set('orgRecords', managed);
    }
  },

  showFeatureGroups: computed('router.currentRouteName', function() {
    var route = this.get('router.currentRouteName') || '';
    return route.indexOf('system-settings.features') === 0;
  }),

  scopeOptionGroups: computed('orgRecords.[]', 'showFeatureGroups', 'canEditSiteWide', function() {
    var groups = [];
    if (this.get('showFeatureGroups') && this.get('canEditSiteWide')) {
      groups.push({
        label: i18n.t('system_settings_scope_site_groups', "Site & feature groups"),
        options: [
          {id: 'default', name: i18n.t('system_settings_default_org', "Default (LingoLinq)")},
          {id: 'group:canary', name: i18n.t('system_settings_group_canary', "Canary")},
          {id: 'group:beta', name: i18n.t('system_settings_group_beta', "Beta opt-in")}
        ]
      });
    } else if (this.get('canEditSiteWide')) {
      groups.push({
        label: i18n.t('system_settings_org_label', "Organization"),
        options: [
          {id: 'default', name: i18n.t('system_settings_default_org', "Default (LingoLinq)")}
        ]
      });
    }

    var orgOptions = [];
    (this.get('orgRecords') || []).forEach(function(org) {
      var id = org.get ? org.get('id') : org.id;
      var name = org.get ? org.get('name') : org.name;
      if (id) {
        orgOptions.push({id: id, name: name || id});
      }
    });
    if (orgOptions.length) {
      groups.push({
        label: i18n.t('system_settings_scope_organizations', "Organizations"),
        options: orgOptions
      });
    }
    return groups;
  }),

  flatScopeOptions: computed('scopeOptionGroups.[]', function() {
    var flat = [];
    (this.get('scopeOptionGroups') || []).forEach(function(group) {
      (group.options || []).forEach(function(opt) {
        flat.push(opt);
      });
    });
    return flat;
  }),

  /* The groups as <ModernSelect>'s flat content (2026-11-09, requested: the select lists in "our
     modern select styles"): each group's label as a heading row, then its options. A native
     <select> draws its open list itself, so its <optgroup>s could not take the app's styles. */
  scopeSelectContent: computed('scopeOptionGroups.[]', function() {
    var content = [];
    (this.get('scopeOptionGroups') || []).forEach(function(group) {
      content.push({heading: true, name: group.label});
      (group.options || []).forEach(function(opt) { content.push(opt); });
    });
    return content;
  }),

  selectedOrgName: computed('org_id', 'flatScopeOptions.[]', function() {
    var id = this.get('org_id') || 'default';
    var match = (this.get('flatScopeOptions') || []).find(function(o) { return o.id === id; });
    return match ? match.name : id;
  }),

  onOrgIdChanged: observer('org_id', function() {
    this.reloadActiveChild();
  }),

  ensureWritableOrgScope: observer('orgRecords.[]', 'canEditSiteWide', 'org_id', function() {
    if (this.get('canEditSiteWide')) {
      return;
    }
    var orgId = this.get('org_id') || 'default';
    if (orgId === 'default' || orgId.indexOf('group:') === 0) {
      var records = this.get('orgRecords') || [];
      var first = records[0];
      var id = first && (first.get ? first.get('id') : first.id);
      if (id) {
        this.set('org_id', id);
      }
    }
  }),

  onRouteChanged: observer('router.currentRouteName', function() {
    var route = this.get('router.currentRouteName') || '';
    var orgId = this.get('org_id') || 'default';
    if (orgId.indexOf('group:') === 0 && route.indexOf('system-settings.features') !== 0) {
      this.set('org_id', 'default');
    }
  }),

  reloadActiveChild: function() {
    var owner = getOwner(this);
    var route = this.get('router.currentRouteName') || '';
    if (route.indexOf('system-settings.email-edit') === 0) {
      var edit = owner.lookup('controller:system-settings.email-edit');
      if (edit && typeof edit.loadTemplate === 'function') {
        edit.loadTemplate();
      }
    } else if (route.indexOf('system-settings.features') === 0) {
      var features = owner.lookup('controller:system-settings.features');
      if (features && typeof features.loadFeatures === 'function') {
        features.loadFeatures();
      }
    } else if (route.indexOf('system-settings.emails') === 0) {
      var emails = owner.lookup('controller:system-settings.emails');
      if (emails && typeof emails.loadTemplates === 'function') {
        emails.loadTemplates();
      }
    } else if (route.indexOf('system-settings.app-defaults') === 0) {
      var appDefaults = owner.lookup('controller:system-settings.app-defaults');
      if (appDefaults && typeof appDefaults.loadDefaults === 'function') {
        appDefaults.loadDefaults();
      }
    }
  },

  actions: {
    setOrgId: function(orgId) {
      this.set('org_id', orgId || 'default');
    }
  }
});
