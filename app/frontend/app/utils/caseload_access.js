/**
 * WHO HAS A CASELOAD -- stated once (2026-10-02). The Modern Caseload page (routes/caseload.js)
 * admits exactly these people, and the Basic home page draws its Communicators tab for them
 * (components/dashboard/classic-view.js showCommunicatorsTab), because Basic's landing for the
 * Caseload is that tab (utils/basic_landing.js). Two separate readings let a parent with
 * communicators land on a section whose tab was never drawn.
 */
import { get as emberGet } from '@ember/object';

function read(user, key) {
  if(!user) { return null; }
  // A user's own get() first: dashboard_sections is also handed plain objects that carry one.
  try { return (typeof user.get === 'function') ? user.get(key) : emberGet(user, key); } catch(e) { return null; }
}

// The people this user supervises: the full list the model refetches (`known_supervisees`, which
// reads `all_supervisees` first, models/user.js), else the record's own `supervisees`, which the
// user JSON caps at 10 (lib/json_api/user.rb) and a save of the user puts back.
export function caseload_supervisees(user) {
  return read(user, 'known_supervisees') || read(user, 'supervisees') || [];
}

export function has_caseload_access(user) {
  if(!user) { return false; }
  var supervisees = caseload_supervisees(user);
  return !!(read(user, 'supporter_role') || read(user, 'supporter_view') || supervisees.length > 0);
}
