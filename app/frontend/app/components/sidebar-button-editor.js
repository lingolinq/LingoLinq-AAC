import Component from '@glimmer/component';
import { action } from '@ember/object';
import { tracked } from '@glimmer/tracking';
import { inject as service } from '@ember/service';
import i18n from '../utils/i18n';
import { bundledScene } from '../utils/visual-scenes';

export default class SidebarButtonEditor extends Component {
  @service modal;
  @tracked draft;
  @tracked error;

  constructor(owner, args) {
    super(owner, args);
    const entry = args.options.entry;
    this.draft = {
      name: entry?.name || '',
      image: entry?.image || '',
      kind: entry ? (entry.sidebar_button_type || 'legacy') : 'speak',
      speech: entry?.speech || '',
      sceneId: entry?.scene_id || 'demo-zoo',
      action: entry?.sidebar_button_type === 'action' ? entry.action : ':speak'
    };
  }

  get scene() {
    return bundledScene(this.draft.sceneId);
  }

  @action
  field(key, event) {
    this.draft = { ...this.draft, [key]: event.target.value };
  }

  @action
  image(value) {
    this.draft = { ...this.draft, image: value };
  }

  @action
  imageInput(event) {
    if (event.target.id === 'image_url') { this.image(event.target.value); }
  }

  @action
  close() {
    this.modal.close();
  }

  @action
  save(event) {
    event.preventDefault();
    const { kind, name, image, speech, sceneId, action } = this.draft;
    if (!name.trim() || (kind === 'speak' && !speech.trim()) ||
        (kind === 'scene' && (!this.args.options.visualScenes || !this.scene))) {
      this.error = i18n.t('sidebar_button_missing_fields', "Enter a label and choose what the button does.");
      return;
    }

    const entry = this.args.options.entry;
    const display = { name: name.trim(), image: image.trim() || '/images/lingolinq-board-icon.png' };
    if (kind === 'legacy') {
      this.modal.close({ entry: { ...entry, ...display } });
      return;
    }

    const id = entry?.sidebar_button_id ||
      Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('');
    const result = { ...display, special: true, sidebar_button_id: id, sidebar_button_type: kind };
    if (kind === 'speak') { result.speech = speech; }
    if (kind === 'scene') { result.scene_id = sceneId; }
    if (kind === 'action') { result.action = action; }
    this.modal.close({ entry: result });
  }
}
