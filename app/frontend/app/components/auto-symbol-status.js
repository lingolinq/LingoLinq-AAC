import Component from '@glimmer/component';
import { action, get } from '@ember/object';
import editManager from '../utils/edit_manager';

// #1399 section 2B. The message on an edit-mode tile when its automatic symbol lookup left it
// without a picture. Reads @button.auto_symbol_status, set by utils/edit_manager.js lucky_symbols:
// 'failed' (the search failed; Try again looks the word up again) or 'none' (the word has no
// symbol). Used by the Basic and older board pages, which both render templates/board/index.hbs
// (routes/user/board-alt/index.js templateName), and the Modern page (components/board-detail-grid.hbs).
export default class AutoSymbolStatusComponent extends Component {
  get status() {
    var button = this.args.button;
    return button ? get(button, 'auto_symbol_status') : null;
  }

  get failed() {
    return this.status === 'failed';
  }

  get none() {
    return this.status === 'none';
  }

  // Enter or Space on a tile opens Button Settings (utils/raw_events.js keyup on '.button'; the
  // Modern card's keydown, controllers/user/board-detail.js select_button_key). Keep them on this
  // button: stop them bubbling, but do not prevent the default, so the browser still turns them into
  // a click on the button.
  @action
  keepKey(event) {
    var key = event && (event.key || event.keyCode);
    if(key === 'Enter' || key === ' ' || key === 'Spacebar' || key === 13 || key === 32) {
      event.stopPropagation();
    }
  }

  // The tile's own handlers open Button Settings on a click in edit mode; the retry must not. A
  // press (mousedown/up, touch) on the message is an ignored region for utils/raw_events.js
  // (ignored_region lists .auto-symbol-status), so Basic does not select the tile either.
  @action
  retry(event) {
    if(event) {
      event.preventDefault();
      event.stopPropagation();
    }
    var button = this.args.button;
    if(button) {
      editManager.lucky_symbol(get(button, 'id'));
    }
  }
}
