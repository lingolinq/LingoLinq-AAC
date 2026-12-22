import Helper from '@ember/component/helper';
import { inject as service } from '@ember/service';
import { basic_try_target } from '../utils/board_picker_landing';

// {{basic-offers-set-home}}: does Basic offer "Set as Home" for the board on screen. Not on the home board or while
// supervising, and not during a Basic trial, where the trial bar (components/trial-bar.js) is the home button. The
// board header's button and the phone menu's item (templates/application.hbs) both read this, so they cannot drift
// apart again (#1032). Reads app state through `get`, so it recomputes when the board, the trial or the user changes.
export default Helper.extend({
  appState: service('app-state'),
  compute() {
    var appState = this.get('appState');
    return !!appState.get('current_board_not_home_or_supervising') && !basic_try_target(appState);
  }
});
