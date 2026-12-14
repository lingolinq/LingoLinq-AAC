import i18n from './i18n';

/* THE BASIC PAGES WHOSE LEFT PANEL THE APP SHELL MOUNTS (2026-12-11, KAN-47, Traci).
 * templates/application.hbs wraps these in `.md-shell--basic-rail` with <Dashboard::ClassicRail />.
 * Every other Basic page with the panel mounts it in its own template. Full-page tasks (Create
 * Board, Setup, Quick Screen Eval, Redeem) and the boards themselves are left out on purpose.
 *
 * Each route's value names the page on the dropdown the panel becomes at 900px and below. */
const PAGES = {
  'search': function() { return i18n.t('find_boards_nav', "Find Boards"); },
  'goals.index': function() { return i18n.t('public_communication_goals', "Public Communication Goals"); },
  'goals.goal': function() { return i18n.t('public_communication_goals', "Public Communication Goals"); },
  'trends': function() { return i18n.t('trends_page_name', "Trends"); },
  'profile': function() { return i18n.t('profile_upper', "Profile"); },
  'support': function() { return i18n.t('support', "Support"); },
  'beta-feedback': function() { return i18n.t('beta_feedback_nav', "Beta feedback"); }
};

export function has_basic_rail(route) {
  return Object.prototype.hasOwnProperty.call(PAGES, route || '');
}

export function basic_rail_label(route) {
  return has_basic_rail(route) ? PAGES[route]() : null;
}
