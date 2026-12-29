import Component from '@glimmer/component';
import { action } from '@ember/object';
import { tracked } from '@glimmer/tracking';
import { inject as service } from '@ember/service';
import speecher from '../utils/speecher';

export default class ActivityViewer extends Component {
  @service modal;
  @tracked imageUnavailable = false;

  @action
  close() {
    this.modal.close();
  }

  @action
  communicate() {
    this.modal.close({ resumeActivity: true });
  }

  @action
  imageError() {
    this.imageUnavailable = true;
  }

  @action
  speak(hotspot) {
    speecher.speak_text(hotspot.vocalization);
  }
}
