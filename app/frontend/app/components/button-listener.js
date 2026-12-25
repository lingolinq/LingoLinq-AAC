import Component from '@ember/component';
import { buildWaiter } from '@ember/test-waiters';
import $ from 'jquery';
import buttonTracker from '../utils/raw_events';
import editManager from '../utils/edit_manager';
import capabilities from '../utils/capabilities';
import { inject as service } from '@ember/service';

var board_ids = {};
export default Component.extend({
  appState: service('app-state'),
  triggerButtonEvent: function() {
    var args = Array.prototype.slice.call(arguments);
    var buttonEvent = this.get('buttonEvent') || this.get('button_event');
    if (buttonEvent && typeof buttonEvent === 'function') {
      buttonEvent.apply(null, args);
    } else {
      var actionName = typeof buttonEvent === 'string' ? buttonEvent : 'button_event';
      var target = this.get('targetObject');
      if (target && typeof target.send === 'function') {
        target.send.apply(target, [actionName].concat(args));
      }
    }
  },
  didInsertElement: function() {
    var _this = this;
    _this.set('active_tracking', true);
    var resizeHandler = function() { // one redraw per burst: a bar sliding away (Chrome's tab-sharing bar) resizes in many small steps
      _this._cancelResizeRedraw(); _this._resizeWaiting = resizeWaiter.beginAsync(); _this._resizeTimer = setTimeout(function() {
        _this._cancelResizeRedraw(); // on mobile devices, keyboard popup shouldn't trigger a redraw
        if(_this.appState.get('window_inner_width') && capabilities.mobile && window.innerWidth == _this.appState.get('window_inner_width')) {
          // TODO: do we need to force scrolltop to 0?
          return;
        }
        if(_this.get('active_tracking')) {
          var computeHeight = _this.get('computeHeight') || _this.get('compute_height');
          if (computeHeight && typeof computeHeight === 'function') {
            computeHeight(true);
          }
        }
      }, 100);
    };
    $(window).on('resize orientationchange', resizeHandler);
    // Store handler reference for cleanup
    _this.set('resizeHandler', resizeHandler);
    var computeHeight = _this.get('computeHeight') || _this.get('compute_height');
    if (computeHeight && typeof computeHeight === 'function') {
      computeHeight();
    }
  },
  willDestroyElement: function() {
    this.set('active_tracking', false);
    // Remove event listener to prevent memory leak
    var resizeHandler = this.get('resizeHandler');
    if (resizeHandler) {
      $(window).off('resize orientationchange', resizeHandler);
      this.set('resizeHandler', null);
    }
    this._cancelResizeRedraw();
  },
  // Each resize restarts one 100 ms timer, so a burst redraws once, after its last step. The waiter lets
  // settled() in tests wait for the redraw, so it never runs in a later test.
  _cancelResizeRedraw: function() {
    if (this._resizeTimer) {
      clearTimeout(this._resizeTimer);
      this._resizeTimer = null;
    }
    if (this._resizeWaiting) {
      resizeWaiter.endAsync(this._resizeWaiting);
      this._resizeWaiting = null;
    }
  },
  buttonId: function(event) {
    var $button = $(event.target).closest('.button');
    return $button.attr('data-id') || $(event.target).attr('id');
  },
  speakMenuSelect: function(event) {
    this.triggerButtonEvent('speakMenuSelect', event.button_id, event);
  },
  buttonSelect: function(event) {
    // if(app_state.get('feature_flags.super_fast_html')) {
    //   var board_id = app_state.get('currentBoardState.id');
    //   var content = document.getElementsByClassName('board')[0];
    //   if(Object.keys(board_ids).length > 1 && content) {
    //     var keys = Object.keys(board_ids);
    //     if(board_ids.current_id == keys[0]) {
    //       content.innerHTML = board_ids[keys[1]];
    //       board_ids.current_id = keys[1];
    //     } else {
    //       content.innerHTML = board_ids[keys[0]];
    //       board_ids.current_id = keys[0];
    //     }
    //     return;
    //   }
    //   if(!board_ids[board_id]) {
    //     if(content) {
    //       board_ids[board_id] = content.innerHTML;
    //     }
    //   }
    // }
    var button_id = this.buttonId(event);
    if(this.appState.get('edit_mode') && editManager.paint_mode) {
      this.buttonPaint(event);
    } else {
      this.triggerButtonEvent('buttonSelect', button_id, event);
    }
  },
  buttonPaint: function(event) {
    if(editManager.paint_mode) {
      var button_id = this.buttonId(event);
      this.triggerButtonEvent('buttonPaint', button_id);
    }
  },
  symbolSelect: function(event) {
    if(this.appState.get('edit_mode')) {
      if(editManager.finding_target()) {
        return this.buttonSelect(event);
      }
      var button_id = this.buttonId(event);
      this.triggerButtonEvent('symbolSelect', button_id);
    }
  },
  actionSelect: function(event) {
    if(this.appState.get('edit_mode')) {
      if(editManager.finding_target()) {
        return this.buttonSelect(event);
      }
      var button_id = this.buttonId(event);
      this.triggerButtonEvent('actionSelect', button_id);
    }
  },
  rearrange: function(event) {
    if(this.appState.get('edit_mode')) {
      var dragId = $(event.target).data('drag_id') || (event.target.dataset && event.target.dataset.drag_id);
      var dropId = $(event.target).data('drop_id') || (event.target.dataset && event.target.dataset.drop_id);
      this.triggerButtonEvent('rearrangeButtons', dragId, dropId);
    }
  },
  clear: function(event) {
    if(this.appState.get('edit_mode')) {
      var button_id = this.buttonId(event);
      this.triggerButtonEvent('clear_button', button_id);
    }
  },
  stash: function(event) {
    if(this.appState.get('edit_mode')) {
      var button_id = this.buttonId(event);
      this.triggerButtonEvent('stash_button', button_id);
    }
  }
});
const resizeWaiter = buildWaiter('button-listener:resize-redraw'); // here, not by the imports, so no baselined lint row shifts (.eslint-todo)
