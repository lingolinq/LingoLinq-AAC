import i18n from './i18n';

/* WHAT A BOARD COPY IS DOING, IN WORDS (KAN-31). The copy job reports a step and how much is left
   (app/services/board_set_copier.rb: `copying_boards` and `relinking_boards` from update_current_progress, and the
   free-text "copying <key>, N left" / "replacing links to <key>, N left" from update_minutes_estimate, with a minutes
   estimate). lib/json_api/progress.rb sends them as `sub_status` and `minutes_estimate`. Board keys are never shown.
   Nor is the minutes estimate: it is not a real time (board_set_copier.rb:56 sends (total * 3) + boards left, so it
   never drops below 3 minutes per board in the set). It is still passed on in `detail`, as the server reported it.

   copy_progress_report(event) turns one progress poll into {percent: 0-100 or null, detail: {sub_status,
   minutes_estimate}} for editManager.copy_board's on_progress callers; copy_status_text(detail) is the line the
   copying window and the drawer's details window show, or null when there is nothing to say. */
export function copy_progress_report(event) {
  var pct = event && event.percent;
  return {
    percent: pct == null ? null : Math.round(pct * 1000) / 10,
    detail: {
      sub_status: (event && event.sub_status) || null,
      minutes_estimate: (event && event.minutes_estimate != null) ? event.minutes_estimate : null
    }
  };
}

function step_text(sub_status) {
  if (!sub_status) { return null; }
  var text = String(sub_status);
  var left = text.match(/, (\d+) left$/);
  if (text === 'copying_boards') { return i18n.t('copy_status_copying', "Copying the boards..."); }
  if (text === 'relinking_boards') { return i18n.t('copy_status_relinking', "Connecting the copied boards..."); }
  if (left && text.indexOf('copying ') === 0) {
    return i18n.t('copy_status_copying_left', "Copying the boards: %{left} left", { left: left[1] });
  }
  if (left && text.indexOf('replacing links') === 0) {
    return i18n.t('copy_status_relinking_left', "Connecting the copied boards: %{left} left", { left: left[1] });
  }
  return null;
}

export function copy_status_text(detail) {
  return detail ? step_text(detail.sub_status) : null;
}
