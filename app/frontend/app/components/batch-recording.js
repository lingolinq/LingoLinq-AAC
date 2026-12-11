import { set as emberSet, get as emberGet } from '@ember/object';
import { later as runLater } from '@ember/runloop';
import $ from 'jquery';
import { A } from '@ember/array';
import Component from '@ember/component';
import { inject as service } from '@ember/service';
import { observer, computed } from '@ember/object';
import modal from '../utils/modal';
import app_state from '../utils/app_state';
import i18n from '../utils/i18n';
import Utils from '../utils/misc';
import persistence from '../utils/persistence';
import RSVP from 'rsvp';
import word_suggestions from '../utils/word_suggestions';
import LingoLinq from '../app'; import editManager from '../utils/edit_manager'; import { begin_pending_media, finish_pending_media, is_cancelled } from '../utils/pending_media';

/**
 * Batch Recording modal (Phase 2).
 */
export default Component.extend({
  modal: service('modal'),
  appState: service('app-state'),
  tagName: '',

  init() {
    this._super(...arguments);
    var self = this;
    this.ctrlAction = function(actionName) {
      var bound = Array.prototype.slice.call(arguments, 1);
      return function() {
        var args = bound.concat(Array.prototype.slice.call(arguments));
        var evt = args[args.length - 1];
        if (evt && typeof evt.preventDefault === 'function' && (evt.type || evt.target)) {
          if (evt.preventDefault) { evt.preventDefault(); }
          args.pop();
        }
        self.send.apply(self, [actionName].concat(args));
      };
    };
    this.ctrlActionNoBubble = function(actionName) {
      var bound = Array.prototype.slice.call(arguments, 1);
      return function(event) {
        if (event && event.stopPropagation) { event.stopPropagation(); }
        if (event && event.preventDefault) { event.preventDefault(); }
        self.send.apply(self, [actionName].concat(bound));
      };
    };

    const modalService = this.get('modal');
    const template = 'batch-recording';
    const options = (modalService && modalService.getSettingsFor && modalService.getSettingsFor(template)) ||
                    (modalService && modalService.settingsFor && modalService.settingsFor[template]) ||
                    this.get('model') || {};
    this.set('model', options); this.set('for_user_id', this.starting_person()); // before the dropdown renders
  },

  didInsertElement() {
    this._super(...arguments);
    var self = this;
    this.onClose = function() { self.send('close'); };
    this.onOpening = function() { self.send('opening'); };
    this.onClosing = function() { self.send('closing'); };
    const supervisees = [];
    this.set('phrase', null);
    this.set('category', null);
    this.set('supervisees', supervisees);
    this.set('custom_phrase', null);
    this.set('for_user_id', this.starting_person());
    if (supervisees.length === 0 && !this.get('model.user')) {
      this.set('model.user', app_state.get('currentUser'));
      this.set('for_user_id', 'self');
    }
    this.load_recordings();
    const _this = this;
    if (this.get('model.board')) {
      const repo = {
        id: 'board_buttons',
        name: i18n.t('board_buttons', "Board Buttons"),
        description: i18n.t('select_buttons_to_record', "Browse through this board and its linked boards to find phrases that haven't been recorded yet"),
        categories: A([]),
        loading: true
      };
      const user_name = this.get('model.board.user_name');
      this.get('model.board').load_button_set(true).then(function(bs) {
        const categories = [];
        const cats_hash = {};
        bs.redepth(_this.get('model.board.id')).forEach(function(button) {
          if (button.board_key.split(/\//)[0] === user_name) {
            if (button && button.label && !button.hidden) {
              if (categories.indexOf(button.board_key) === -1) {
                categories.push(button.board_key);
                cats_hash[button.board_key] = [];
              }
              const phrase = {
                id: button.id.toString(),
                board_id: button.board_id,
                button_id: button.id,
                text: button.label || button.vocalization
              };
              if (button.sound_id) {
                phrase.sound = { id: button.sound_id, unloaded: true };
                phrase.button_sound_id = button.sound_id; // what the button plays now (attach_sound, clear_button_sound)
              }
              cats_hash[button.board_key].push(phrase);
            }
          }
        });
        categories.forEach(function(name) {
          repo.categories.pushObject({
            id: name,
            name: name,
            phrases: cats_hash[name]
          });
        });
        _this.set('repository.loading', false);
      }, function() {
        emberSet(repo, 'error', true);
      });
      this.set('repository', repo);
    } else {
      this.set('repository', { loading: true });
      persistence.ajax('/api/v1/users/' + this.get('model.user.id') + '/message_bank_suggestions', { type: 'GET' }).then(function(res) {
        _this.set('repository', res[0]);
      }, function() {
        _this.set('repository', { error: true });
      });
    }
  },

  load_recordings(force) {
    if (this.get('model.user.id') && (!this.get('model.recordings') || force)) {
      const _this = this, user_id = this.get('model.user.id');
      Utils.all_pages('sound', { user_id: user_id }, function() {}).then(function(res) {
        if (_this.get('model.user.id') !== user_id) { return; } _this.set('model.recordings', res);
        _this.set('recordings', res);
      }, function() {
        modal.error(i18n.t('error_loading_user_recordings', "There was an unexpected error loading user recordings"));
      });
    } else {
      this.set('recordings', this.get('model.recordings'));
    }
  },

  align_repository: observer(
    'recordings',
    'repository.id',
    'repository.categories.length',
    function() {
      if (this.get('repository.id') && this.get('recordings')) {
        const recordings = this.get('recordings') || [], sounds = recordings.filter(has_file);
        const sounds_hash = {};
        sounds.forEach(function(s) {
          (s.get('tags') || []).forEach(function(tag) {
            sounds_hash[tag] = s;
          });
        });
        const rep = this.get('repository');
        (rep.categories || []).forEach(function(cat) {
          emberSet(cat, 'pending_sound', false);
          (cat.phrases || []).forEach(function(phrase) {
            if (emberGet(phrase, 'pending_sound')) {
              emberSet(phrase, 'sound', false);
              emberSet(phrase, 'pending_sound', !!phrase.typed); // keeps an added phrase's row (count_totals)
            }
            const tag = rep.id + ':' + cat.id + ':' + phrase.id;
            if (sounds_hash[tag]) {
              emberSet(phrase, 'sound', sounds_hash[tag]);
            } else if (!emberGet(phrase, 'sound')) {
              let match_distance = phrase.text.length + 10;
              sounds.forEach(function(s) {
                const trans = s.get('transcription') && s.get('transcription').toLowerCase();
                if (trans) {
                  if (trans === phrase.text.toLowerCase()) {
                    emberSet(phrase, 'sound', s);
                    emberSet(phrase, 'pending_sound', true);
                    emberSet(cat, 'pending_sound', true);
                    match_distance = 0;
                  } else if (match_distance !== 0) {
                    const dist = word_suggestions.edit_distance(trans, phrase.text.toLowerCase());
                    if (dist < match_distance && dist < (Math.max(phrase.text.length, trans.length) * 0.15)) {
                      if ((s.get('tags') || []).indexOf('not:' + tag) === -1) {
                        emberSet(phrase, 'sound', s);
                        emberSet(phrase, 'pending_sound', true);
                        emberSet(cat, 'pending_sound', true);
                      }
                    }
                  }
                }
              });
            }
          });
          recordings.forEach(function(s) {
            if (s.get('transcription') && (s.get('tags') || []).indexOf(rep.id + ':' + cat.id) !== -1 && !lists_recording(cat, s)) {
              cat.phrases.push({
                id: s.get('id'),
                text: s.get('transcription'),
                custom: true, pending_sound: !has_file(s), // keeps the row (count_totals)
                sound: has_file(s) ? s : null
              });
            }
          });
        });
      }
      this.count_totals();
    }
  ),

  count_totals() {
    if (this.get('repository.id')) {
      const rep = this.get('repository');
      let total = 0;
      let recorded = 0;
      (rep.categories || []).forEach(function(cat) {
        let cat_sounds = 0;
        const list = [];
        (cat.phrases || []).forEach(function(phrase) {
          if (!emberGet(phrase, 'custom') || emberGet(phrase, 'sound') || emberGet(phrase, 'pending_sound')) {
            list.push(phrase);
            if (emberGet(phrase, 'sound') && !emberGet(phrase, 'pending_sound')) {
              cat_sounds++;
            }
          }
        });
        emberSet(cat, 'phrases', A(list));
        emberSet(cat, 'recordings', cat_sounds);
        total = total + list.length;
        recorded = recorded + cat_sounds;
      });
      this.set('repository.total', total);
      this.set('repository.recorded', recorded);
    }
  },

  needs_user: computed('model.user', function() {
    return !this.get('model.user');
  }),

  update_user: observer('for_user_id', function() {
    const for_user_id = this.get('for_user_id');
    let current_user_id = this.get('model.user.id');
    if (this.get('model.user.id') === app_state.get('currentUser.id')) {
      current_user_id = 'self';
    }
    if (for_user_id && current_user_id && for_user_id !== current_user_id) {
      if (for_user_id === 'self' || for_user_id === app_state.get('currentUser.id')) {
        this.set('model.user', app_state.get('currentUser'));
      } else {
        let u = (app_state.get('currentUser.known_supervisees') || []).find(function(x) { return x.id === for_user_id; });
        u = u || LingoLinq.store.peekRecord('user', for_user_id);
        u = u || (app_state.get('quick_users') || {})[for_user_id];
        this.set('model.user', u);
      }
      this.switch_recordings();
    }
  }),

  // Clear Sound on a phrase whose recording is on its button takes it off the button too, the same way a
  // recording is attached: through the editor for the board open in edit mode, directly otherwise. Like every
  // write here it names its phrase, so it never lands on the phrase the person has since moved to.
  clear_button_sound(phrase, sound) {
    const on_button = emberGet(phrase, 'button_sound_id');
    if (!emberGet(phrase, 'button_id') || !on_button || !sound || sound.get('id') !== on_button) { return; }
    if (this.editing_phrase_board(phrase)) {
      editManager.change_button(emberGet(phrase, 'button_id'), {sound: null, sound_id: null});
      emberSet(phrase, 'button_sound_id', null);
      emberSet(phrase, 'saved_sound_id', null);
      return;
    }
    this.put_button_sound(phrase, null).then(function() {
      emberSet(phrase, 'button_sound_id', null);
      emberSet(phrase, 'saved_sound_id', null);
    }, function() {
      modal.error(i18n.t('error_updating_button', "There was an unexpected error adding the sound to the button"));
    });
  },

  _return_to_details: function() {
    var board = this.get('model.board');
    if(board) {
      runLater(function() { modal.open('board-details', { board: board }); }, 200);
    }
  },

  actions: {
    close() {
      this.get('modal').close();
      this._return_to_details();
    },
    opening() {},
    closing() {},
    updateForUserId(value) {
      this.set('for_user_id', value);
    },
    decide_on_recording(decision) {
      const sound = this.get('phrase.sound');
      const _this = this, phrase = this.get('phrase'), category = this.get('category'), clearing = this.is_clear_sound(decision, phrase);
      if (sound && phrase) {
        let tag = this.get('repository.id') + ':' + this.get('category.id') + ':' + emberGet(phrase, 'id');
        if (emberGet(phrase, 'custom')) {
          tag = this.get('repository.id') + ':' + this.get('category.id');
        }
        if (decision === 'reject') {
          tag = 'not:' + tag;
        }
        sound.set('tag', tag);
        sound.save().then(function() {
          emberSet(phrase, 'pending_sound', false);
          if (decision === 'reject') {
            _this.reject_recording(phrase, sound, clearing);
          } else {
            _this.attach_sound(sound, phrase); relist(category, phrase);
          }
          _this.count_totals();
        }, function() {
          modal.error(i18n.t('error_updating_recording', "There was an unexpected error while updating the recording settings"));
        });
      }
    },
    select_category(id) {
      let category = null;
      let next_category = null;
      (this.get('repository.categories') || []).forEach(function(cat) {
        if (cat.id === id) {
          category = cat;
        } else if (category && !next_category) {
          next_category = cat;
        }
      });
      this.set('category', category);
      this.set('next_category', next_category);
      this.set('phrase', null);
      this.set('custom_phrase', null);
      runLater(function() {
        $('.modal-content').scrollTop(0);
      });
    },
    select_phrase(id) {
      let phrase = null;
      let next_phrase = null;
      (this.get('category.phrases') || []).forEach(function(p) {
        if (id && p.id === id) {
          phrase = p;
        } else if (phrase && !next_phrase) {
          next_phrase = p;
        }
      });
      this.set('phrase', phrase);
      this.set('next_phrase', next_phrase);
      if (this.get('phrase.sound.unloaded')) {
        // The person may have moved on by the time it loads, so these write to the phrase it was loaded for.
        LingoLinq.store.findRecord('sound', emberGet(phrase, 'sound.id')).then(function(sound) {
          emberSet(phrase, 'sound', has_file(sound) ? sound : null);
        }, function() {
          emberSet(phrase, 'sound.errored', true);
        });
      }
      runLater(function() {
        $('.modal-content').scrollTop(0);
      });
    },
    audio_ready(sound) {
      if (this.get('model.single')) {
        modal.close('batch-recording');
      } else if (this.get('phrase')) {
        this.set('phrase.sound', sound);
        this.attach_sound(sound, this.get('phrase'));
        this.set('phrase.sound_unloaded', false);
        this.send('decide_on_recording', 'accept');
      }
    },
    audio_not_ready() {
      if (this.get('phrase') && this.get('phrase.sound')) {
        this.send('decide_on_recording', 'reject');
      }
    },
    add_phrase(confirm) {
      if (confirm) {
        if (this.get('custom_phrase.text')) {
          this.set('category.phrases', A(this.get('category.phrases').concat({ // a new list, so the template sees it
            id: (new Date()).getTime() + ':' + Math.random(),
            text: this.get('custom_phrase.text'),
            custom: true, typed: true, // added by the person, not made from a saved recording
            pending_sound: true
          })));
          this.set('category.pending_sound', true);
        }
        this.set('custom_phrase', null);
      } else {
        this.set('custom_phrase', {});
        runLater(function() {
          $('#custom_phrase_text').focus();
        }, 50);
      }
    },
    confirm_add_phrase() {
      this.send('add_phrase', 'confirm');
    },
    cancel_add_phrase() {
      this.set('custom_phrase', null);
    },
    // The recorder's upload for this phrase began (audio-recorder.js report_upload). A recording
    // for a button of the board open in edit mode holds board Save until it lands or fails.
    upload_started() {
      this.set('uploading', true); // Back is disabled until it lands (batch-recording.hbs)
      if (this._upload_token || !this.editing_phrase_board(this.get('phrase'))) { return; }
      const button = editManager.find_button(this.get('phrase.button_id'));
      this._upload_token = button ? begin_pending_media(button, 'pending_sound', 'user') : null;
    },
    // Lowered after a landing (attach_sound already ended the wait) or on a failed upload.
    upload_ended() {
      // The recorder's observer also fires once when it is created, during render: only a raised flag changes.
      if (this.get('uploading')) { this.set('uploading', false); }
      this.end_upload_wait('failed');
    }
  },

  willDestroyElement() {
    this._super(...arguments);
    // Closed mid-upload: the recorder is gone, so nothing lands; never leave board Save waiting.
    this.end_upload_wait('superseded');
  },

  // True while the phrase's board is the board open in the editor, in edit mode (Basic keeps edit
  // mode on app_state, Modern on its board controller; both set editManager.controller).
  // A board opened by its key keeps the key as its id; the server id the phrase carries is on
  // _actual_id, which the board model's global_id prefers (models/board.js).
  editing_phrase_board(phrase) {
    const controller = editManager.controller;
    const phrase_board_id = phrase && emberGet(phrase, 'board_id');
    if (!controller || !phrase_board_id) { return false; }
    const editing = !!(controller.get('edit_mode') || app_state.get('edit_mode'));
    const board_id = controller.get('model.global_id') || controller.get('model.id');
    return editing && String(board_id) === String(phrase_board_id);
  },

  // A recording for the board open in edit mode goes through the editor, so the board's next
  // Save includes it and nothing writes behind the editor's back; any other phrase (a linked
  // board, or no board being edited) is saved on its button directly (save_to_button). A recording
  // whose edit session ended while it uploaded (pending_media cancel_pending_media) lands nowhere,
  // including on the second call decide_on_recording makes after the token is gone.
  attach_sound(sound, phrase) {
    if (!phrase) { return; }
    if (is_cancelled(this._upload_token)) {
      this._dropped_sound_id = sound.get('id');
      return;
    }
    if (sound.get('id') && sound.get('id') === this._dropped_sound_id) { return; }
    if (!this.editing_phrase_board(phrase)) {
      this.save_to_button(sound, phrase);
      this.end_upload_wait('landed');
      return;
    }
    if (sound.get('id') && emberGet(phrase, 'saved_sound_id') === sound.get('id')) { return; }
    editManager.change_button(emberGet(phrase, 'button_id'), {sound: sound, sound_id: sound.get('id')});
    emberSet(phrase, 'saved_sound_id', sound.get('id'));
    emberSet(phrase, 'button_sound_id', sound.get('id'));
    this.end_upload_wait('landed');
  },

  end_upload_wait(outcome) {
    if (!this._upload_token) { return; }
    finish_pending_media(this._upload_token, outcome);
    this._upload_token = null;
  },

  // Who the dialog is for, as the dropdown names them (user-select.js): 'self' for the signed-in person. With nothing
  // selected when it renders, the dropdown picks "me" itself, whoever the dialog was opened for.
  // Someone the signed-in person may only view (permissions loaded, edit off) cannot have recordings tagged in their account
  // (sounds_controller.rb update), so the dialog is then the signed-in person's own, as it always was for them.
  starting_person() {
    // Compared by global_id: the signed-in user's record can have the id 'self' (models/user.js).
    const user = this.get('model.user'), id = user && emberGet(user, 'id');
    const me = app_state.get('currentUser'), backend_id = function(u) { return u && (emberGet(u, 'global_id') || emberGet(u, 'id')); };
    if (!id || backend_id(user) === backend_id(me)) { return id ? 'self' : id; }
    if (emberGet(user, 'permissions') && !emberGet(user, 'permissions.edit')) {
      this.set('model.user', app_state.get('currentUser'));
      this.set('model.recordings', null); // the page's list is the other person's
      return 'self';
    }
    return id;
  },

  // The person in "Recording For" changed: what shows as recorded is theirs, so the last person's recordings come
  // off every phrase before the new ones load (align_repository only adds). A sound on a button stays: it is the
  // board's, whoever it is for. So does a phrase that was added and not yet recorded.
  switch_recordings() {
    this.set('recordings', null);
    (this.get('repository.categories') || []).forEach(function(cat) {
      const kept = (cat.phrases || []).filter(function(p) {
        return !emberGet(p, 'custom') || (p.typed && (emberGet(p, 'pending_sound') || !emberGet(p, 'sound')));
      });
      kept.forEach(function(p) {
        const on_button = emberGet(p, 'button_sound_id');
        if (!on_button || emberGet(p, 'sound.id') !== on_button) {
          emberSet(p, 'sound', on_button ? { id: on_button, unloaded: true } : null);
        }
        emberSet(p, 'pending_sound', !!p.typed);
      });
      emberSet(cat, 'phrases', A(kept));
    });
    this.count_totals();
    // Back to the list: a recorder left up here would cover this person's own recording (audio-recorder.hbs). Not
    // during an upload, which closing the phrase would drop.
    if (!this.get('uploading')) { this.set('phrase', null); }
    this.load_recordings(true);
  },

  // Keeps each direct button save on the options the modal was opened with, so the opener
  // (components/board-actions.js batch_recording) can wait for them before it reloads the board.
  track_button_save(promise) {
    const options = this.get('model');
    if (options && typeof options === 'object') {
      options.button_saves = (options.button_saves || []).concat([promise]);
    }
    return promise;
  },

  // Clear Sound is a reject with no suggestion pending; Cancel on a suggestion leaves the button alone.
  // Read when the person decides (decide_on_recording), since a new suggestion can arrive before the save returns.
  is_clear_sound(decision, phrase) {
    return !!(decision === 'reject' && phrase && !emberGet(phrase, 'pending_sound'));
  },

  // A rejected recording leaves its phrase; Clear Sound also takes it off the phrase's button.
  reject_recording(phrase, sound, clearing) {
    emberSet(phrase, 'sound', null);
    if (clearing) { this.clear_button_sound(phrase, sound); }
  },

  // One button's sound, saved on the server board directly; a blank sound_id removes it (models/board.rb process_button).
  put_button_sound(phrase, sound_id) {
    if (!emberGet(phrase, 'button_id') || !emberGet(phrase, 'board_id')) { return RSVP.reject({ error: 'no button' }); }
    return this.track_button_save(persistence.ajax('/api/v1/boards/' + emberGet(phrase, 'board_id'), {
      type: 'POST',
      data: {
        '_method': 'PUT',
        'button': {
          id: emberGet(phrase, 'button_id'),
          sound_id: sound_id || ''
        }
      }
    }).then(function(data) {
      LingoLinq.store.findRecord('board', data.board.id).then(function(b) { b.reload(); }, function() {});
      return data;
    }));
  },

  // Names the phrase the recording was made for: the person can move to another phrase before the save
  // returns, and the recording must not follow them. A caller with no phrase means the current one.
  // A typed phrase or a Message Bank one has no button: its recording is already saved, so there is nothing to do.
  save_to_button(sound, phrase = this.get('phrase')) {
    if (!phrase || !emberGet(phrase, 'button_id') || !emberGet(phrase, 'board_id')) { return; }
    const sound_id = sound.get('id');
    // The recorder can report the same recording twice; one save is in flight or done per recording.
    if (sound_id && (emberGet(phrase, 'saved_sound_id') === sound_id || emberGet(phrase, 'saving_sound_id') === sound_id)) { return; }
    emberSet(phrase, 'saving_sound_id', sound_id);
    const done = function() {
      if (emberGet(phrase, 'saving_sound_id') === sound_id) { emberSet(phrase, 'saving_sound_id', null); }
    };
    this.put_button_sound(phrase, sound_id).then(function() {
      emberSet(phrase, 'saved_sound_id', sound_id);
      emberSet(phrase, 'button_sound_id', sound_id);
      done();
    }, function() {
      done();
      modal.error(i18n.t('error_updating_button', "There was an unexpected error adding the sound to the button"));
    });
  }
});

// Whether a saved recording has anything to play. One whose upload never finished has no url; offered to the
// recorder it can be neither played nor recorded over (audio-recorder.hbs), so here it counts as no recording.
// Until the page reloads, one that failed this session keeps a local data: url while the server has it pending.
function has_file(sound) {
  const url = sound.get('url');
  return !!url && !(sound.get('pending') && url.match(/^data:/));
}

// Whether a custom row already shows this recording: align_repository runs more than once, and a phrase the person
// added shows its recording before the saved ones load. A suggestion (pending_sound) can still change, so not that.
function lists_recording(category, sound) {
  return category.phrases.some(function(p) {
    return emberGet(p, 'custom') && !emberGet(p, 'pending_sound') && emberGet(p, 'sound.id') === sound.get('id');
  });
}

// Puts a phrase the person added back in its list once it is recorded again: Clear Sound took it out (count_totals).
function relist(category, phrase) {
  if (!category || !emberGet(phrase, 'custom') || category.phrases.includes(phrase)) { return; }
  emberSet(category, 'phrases', A(category.phrases.concat([phrase])));
}
