import { board_edit_route } from './board_view';

/* Take the person to a finished background copy, and clear the drawer. Shared by the drawer's result card and the
   drawer's details window (KAN-31), so both open it the same way. A copy started in order to EDIT a board lands in edit
   mode; every other copy opens in speak mode, matching what the copying window does when the person waits for it.

   View-aware edit destination: board-detail has an /edit subroute; the classic board has none (router.js declares only
   `index` under board-alt), since classic editing is a MODE entered via app_state.toggle_edit_mode. So a classic user
   lands on their own board here rather than being ejected into modern. KNOWN GAP: edit mode is not auto-entered for
   them; closing that needs the classic edit route (Cluster C in the restoration plan). */
export function open_finished_copy(copy_progress, router, appState) {
  var copy = copy_progress.get('copy');
  copy_progress.dismiss();
  if (!copy) { return; }
  var parts = copy.key ? String(copy.key).split('/') : [];
  if (copy.for_editing && parts.length >= 2) {
    router.transitionTo(board_edit_route(appState.get('effective_view_user')), parts[0], parts.slice(1).join('/'));
    return;
  }
  appState.jump_to_board({ id: copy.id, key: copy.key });
}
