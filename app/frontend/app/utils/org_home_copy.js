import RSVP from 'rsvp';
import progress_tracker from './progress_tracker';
import i18n from './i18n';
import { owner_gone } from './live_service';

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
    return stored_id ? RSVP.resolve(stored_id) : RSVP.reject(failed());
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
