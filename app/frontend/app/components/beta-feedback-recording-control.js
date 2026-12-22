import Component from '@ember/component';
import { inject as service } from '@ember/service';

/**
 * The stop button on the board pages while a beta feedback screen recording runs (#1479).
 *
 * The form that starts a recording is not rendered on a board (`hide_beta_feedback_on_boards`
 * in controllers/application.js), and the recording keeps going there, so without this nothing
 * in the app says it is running or stops it. Mounted from application.hbs.
 */
export default Component.extend({
  recording: service('beta-feedback-recording'),
  tagName: '',

  init() {
    this._super(...arguments);
    // Bound here because {{on}} calls what it is given with no receiver (see app-toast.js).
    this.onStop = () => { this.get('recording').stop(); };
  }
});
