import RSVP from 'rsvp';
import progress_tracker from './progress_tracker';
import i18n from './i18n';
import { owner_gone } from './live_service';
import modal from './modal';
import { is_protected_library, symbol_library_label } from './symbol-access';

/* THE END OF AN ORG HOME-BOARD PICK (edit_manager.js#copy_board, the org branch of
   `links_copy_as_home`; docs/task-management/2026-12-07_org-home-board-library.md).
   The user PUT asks the server to copy the org board (User#process_home_board). With a default
   library the server answers with the linked shallow clone already stored; with a library the member
   deliberately chose, it answers with a Progress job (`home_board_progress`, users#update) that makes
   a full copy and stores the home board when it is done.
   Resolves with the stored home-board id once the job finished with `true`, also when that id did not
   change (re-picking the board that is already the right home: User#copy_to_home_board's no-op
   branches return true). Rejects with the copy_board failure message when nothing was stored, the
   job errored, finished without `true` (false: a home board chosen meanwhile was kept; nil: the
   original is gone), or did not end within the timeout (a dead job must not hold the "Preparing your
   Board" overlay for ever). */
export var HOME_COPY_TIMEOUT_MS = 15 * 60 * 1000;

export function finish_org_home_copy(user, before_id, report_progress, opts) {
  opts = opts || {};
  var failed = function() { return i18n.t('user_home_failed', "Failed to update user's home board"); };
  var job = user.get('home_board_progress');
  if(!job || !job.status_url) {
    var stored_id = user.get('preferences.home_board.id');
    if(!stored_id) { return RSVP.reject(failed()); }
    // The server stored its copy inline: for a protected library that means the library was not kept.
    // `stored_id !== opts.board_id`: an answer still carrying the board we sent is this device's own copy of
    // the save (offline), not the server's, so nothing is known yet.
    // A notice that cannot be shown (modal.flash throws before the app has set modal up) must not stop the pick:
    // this runs inside copy_board's save callback, where a throw leaves the caller's promise unsettled.
    if(stored_id !== opts.board_id) {
      try { notice_library_not_kept(opts.library); } catch(e) { console.warn('home board library notice not shown', e); }
    }
    return RSVP.resolve(stored_id);
  }
  return new RSVP.Promise(function(resolve, reject) {
    var done = false;
    var track_id = null;
    var timer = null;
    var finish = function(ok, value) {
      if(done) { return; }
      done = true;
      if(timer) { window.clearTimeout(timer); }
      progress_tracker.untrack(track_id);
      if(ok) { resolve(value); } else { reject(failed()); }
    };
    timer = window.setTimeout(function() { finish(false); }, opts.home_copy_timeout || HOME_COPY_TIMEOUT_MS);
    track_id = progress_tracker.track(job, function(event) {
      if(done) { return; }
      if(typeof report_progress === 'function') { report_progress(event); }
      if(progress_tracker.is_errored(event)) {
        finish(false);
      } else if(progress_tracker.is_finished(event)) {
        if(event.result !== true && event.result !== 'true') { finish(false); return; }
        // The app that started the copy was torn down while the job ran (owner_gone, live_service.js):
        // do not reload a user record that belongs to a destroyed app.
        if(owner_gone(opts.owner)) { finish(false); return; }
        user.reload().then(function() {
          var stored = user.get('preferences.home_board.id');
          if(stored) { finish(true, stored); } else { finish(false); }
        }, function() { finish(false); });
      }
    });
    if(done) { progress_tracker.untrack(track_id); }
  });
}

/* THE CHOSEN LIBRARY WAS NOT KEPT (docs/task-management/2026-12-08_org-pick-trial-notice.md; Traci, 2026-12-07).
   The server answers an org home-board pick without a job when it made the linked shallow clone, which keeps the
   board's original pictures. For a default library that is what was asked for. For a protected library (PCS,
   SymbolStix, LessonPix) it means the person may not keep it on a copy: User#home_copy_library needs PURCHASED
   premium symbols (LessonPix: those or the person's own LessonPix account), and trial access does not count.
   Every other library gets a full copy as a job. Choosing the board again once that changes schedules the full
   copy (User#copy_to_home_board replaces a shallow-clone home when a library is to be kept). Shown once, where
   the pick resolves, and sticky: a caller's own success toast would otherwise replace it at once. */
export function notice_library_not_kept(library) {
  if(!is_protected_library(library)) { return false; }
  var name = symbol_library_label(library);
  var text = null;
  if(library === 'lessonpix') {
    text = i18n.t('org_home_lessonpix_not_kept', "This home board is using its original pictures for now. It can switch to LessonPix pictures once premium symbols are purchased or a LessonPix account is connected for this account. After that, choose your organization's board as the home board again.");
  } else {
    text = i18n.t('org_home_library_not_kept', "This home board is using its original pictures for now. It can switch to %{library} pictures once premium symbols are purchased for this account. After that, choose your organization's board as the home board again.", {library: name});
  }
  modal.notice(text, true, true);
  return true;
}
