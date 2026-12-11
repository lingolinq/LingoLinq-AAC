import Service from '@ember/service';
import RSVP from 'rsvp';
import modal from '../utils/modal';
import i18n from '../utils/i18n';

const MAX_RECORDING_BYTES = 100 * 1024 * 1024;

/**
 * Beta Feedback Recording Service
 *
 * The screen recording a person makes for beta feedback, and the clip it produces. It lives
 * here, not on `<BetaFeedbackForm>`, because the form does not survive a route change onto a
 * board: the drawer holding it is not rendered on any board page (`hide_beta_feedback_on_boards`
 * in controllers/application.js). A recording started from the form must keep running while
 * the person uses the board (that is what it is for: Speak Mode is what they want to show), and
 * the clip must be waiting in the next form they open (#1479).
 *
 * The form reads and writes these properties through aliases of the same names, so the
 * attachment, consent and upload code there works on this one copy.
 *
 * Per person: `reset()` runs from app-state `clear_user_state`, which the no-reload sign-out
 * calls (services/session.js, `auth_spa_transition`); every other sign-out reloads the page. So
 * a clip, a running recording and the consent given for it never reach the next account.
 */
export default Service.extend({
  recordingConsent: false,
  recordingConsentAcceptedAt: null,
  isRecording: false,
  recordingUploading: false,
  recordingUploadId: null,
  recordingUploadToken: null,
  recordingBlob: null,
  recordingUrl: null,
  recordingSize: 0,
  recordingMimeType: '',
  recordingError: '',
  recordingBrowserSoundHint: '',

  mediaRecorder: null,
  recordingStream: null,
  recordingDisplayStream: null,
  recordingAudioStream: null,
  recordingAudioContext: null,
  recordingAudioSources: null,

  /** Records `displayStream` (from getDisplayMedia), mixed with the microphone when allowed. */
  start(displayStream, mimeType) {
    const _this = this;
    return this._streamWithAudio(displayStream).then(function(stream) {
      const opts = {
        videoBitsPerSecond: 1400000,
        audioBitsPerSecond: 64000
      };
      if (mimeType) {
        opts.mimeType = mimeType;
      }
      const recorder = new window.MediaRecorder(stream, opts);
      const chunks = [];
      let total = 0;
      recorder.ondataavailable = function(event) {
        if (event.data && event.data.size) {
          chunks.push(event.data);
          total += event.data.size;
          _this._update(function() {
            _this.set('recordingSize', total);
          });
        }
      };
      recorder.onstop = function() {
        _this._update(function() {
          _this._stopStreams();
          _this._revokeUrl();
          const blob = new Blob(chunks, { type: mimeType || 'video/webm' });
          _this.setProperties({
            isRecording: false,
            mediaRecorder: null,
            recordingBlob: blob,
            recordingUrl: window.URL.createObjectURL(blob),
            recordingSize: blob.size,
            recordingMimeType: blob.type || mimeType || 'video/webm',
            recordingUploadId: null,
            recordingUploadToken: null,
            recordingError: ''
          });
          if (blob.size > MAX_RECORDING_BYTES) {
            const tooLarge = i18n.t('beta_feedback_recording_too_large_upload', "This recording is still over 100 MB after compression. Please make a shorter recording before sending feedback.");
            _this.set('recordingError', tooLarge);
            modal.error(tooLarge); // the form that shows recordingError is not on screen on a board
          } else if (!_this._finishing) {
            modal.success(i18n.t('beta_feedback_recording_attached', "Recording attached. It will upload when you send feedback."));
          }
          _this._settleFinish();
        });
      };
      stream.getVideoTracks().forEach(function(track) {
        track.onended = function() {
          if (recorder.state === 'recording') {
            recorder.stop();
          }
        };
      });
      _this.set('recordingStream', stream);
      // Started before any state says "recording": if it throws, nothing claims a recording is running.
      recorder.start(1000);
      _this.setProperties({
        mediaRecorder: recorder,
        isRecording: true,
        recordingBlob: null,
        recordingSize: 0,
        recordingError: ''
      });
      _this._setCapturableSpeech(true);
    }).catch(function(err) {
      // Release the screen and microphone a failed start already holds. A clip attached
      // earlier is left alone.
      _this._update(function() {
        if (!_this.get('mediaRecorder')) {
          _this._stopStreams();
          _this.set('isRecording', false);
        }
      });
      return RSVP.reject(err);
    });
  },

  stop() {
    const recorder = this.get('mediaRecorder');
    if (recorder && recorder.state === 'recording') {
      recorder.stop();
    }
  },

  /** Stops a recording in progress and resolves once its clip is attached, so Send can include it. */
  finish() {
    if (!this.get('isRecording')) { return RSVP.resolve(); }
    if (!this._finishing) {
      this._finishing = RSVP.defer();
      this.stop();
    }
    return this._finishing.promise;
  },

  _finishing: null,
  _settleFinish() {
    const finishing = this._finishing;
    this._finishing = null;
    if (finishing) { finishing.resolve(); }
  },

  /** Attaches a video file chosen or dropped on the form in place of a recording. */
  attachFile(file) {
    this._revokeUrl();
    this.setProperties({
      recordingBlob: file,
      recordingUrl: window.URL.createObjectURL(file),
      recordingSize: file.size,
      recordingMimeType: file.type || 'video/webm',
      recordingUploadId: null,
      recordingUploadToken: null,
      recordingError: '',
      recordingBrowserSoundHint: ''
    });
    if (file.size > MAX_RECORDING_BYTES) {
      this.set('recordingError', i18n.t('beta_feedback_recording_too_large_upload', "This recording is still over 100 MB after compression. Please make a shorter recording before sending feedback."));
    }
  },

  /** Drops the clip, and discards a recording in progress. Consent is the form's to reset. */
  clear() {
    this._discardRecorder();
    this._stopStreams();
    this._revokeUrl();
    this.setProperties({
      isRecording: false,
      mediaRecorder: null,
      recordingUploading: false,
      recordingUploadId: null,
      recordingUploadToken: null,
      recordingBlob: null,
      recordingUrl: null,
      recordingSize: 0,
      recordingMimeType: '',
      recordingError: '',
      recordingBrowserSoundHint: ''
    });
  },

  /** Everything, consent included: the person is signing out (app-state `clear_user_state`). */
  reset() {
    this.clear();
    this.setProperties({
      recordingConsent: false,
      recordingConsentAcceptedAt: null
    });
  },

  willDestroy() {
    this._super(...arguments);
    this._discardRecorder();
    this._stopStreams();
    this._revokeUrl();
  },

  // A recorder stops by itself once its tracks end, and its onstop would bring the clip back.
  // Unhook it first, so a discarded recording stays discarded.
  _discardRecorder() {
    const recorder = this.get('mediaRecorder');
    if (!recorder) { return; }
    recorder.ondataavailable = null;
    recorder.onstop = null;
    if (recorder.state === 'recording') {
      try { recorder.stop(); } catch (e) { /* already stopping */ }
    }
    this._settleFinish();
  },

  // Recorder events can land after the app is torn down (tests, page unload).
  _update(fn) {
    if (this.isDestroyed || this.isDestroying) { return; }
    fn.call(this);
  },

  _stopStreams() {
    this._setCapturableSpeech(false);
    const stream = this.get('recordingStream');
    if (stream && stream.getTracks) {
      stream.getTracks().forEach(function(track) {
        track.stop();
      });
    }
    const displayStream = this.get('recordingDisplayStream');
    if (displayStream && displayStream !== stream && displayStream.getTracks) {
      displayStream.getTracks().forEach(function(track) {
        track.stop();
      });
    }
    const audioStream = this.get('recordingAudioStream');
    if (audioStream && audioStream.getTracks) {
      audioStream.getTracks().forEach(function(track) {
        track.stop();
      });
    }
    const audioContext = this.get('recordingAudioContext');
    if (audioContext && audioContext.close) {
      audioContext.close();
    }
    this.setProperties({
      recordingStream: null,
      recordingDisplayStream: null,
      recordingAudioStream: null,
      recordingAudioContext: null,
      recordingAudioSources: null
    });
  },

  _revokeUrl() {
    const url = this.get('recordingUrl');
    if (url && typeof window !== 'undefined' && window.URL && window.URL.revokeObjectURL) {
      window.URL.revokeObjectURL(url);
    }
  },

  // Read by utils/speecher.js `use_capturable_speech`: while recording, speech is played on a
  // path the screen capture can hear.
  _setCapturableSpeech(active) {
    if (typeof window !== 'undefined') {
      window.LingoLinqBetaFeedbackRecordingActive = !!active;
    }
  },

  _getMicrophoneAudioStream() {
    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
      return RSVP.resolve(null);
    }
    return RSVP.resolve(navigator.mediaDevices.getUserMedia({
      video: false,
      audio: {
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false
      }
    })).catch(function() {
      return null;
    });
  },

  _streamWithAudio(displayStream) {
    const _this = this;
    return this._getMicrophoneAudioStream().then(function(audioStream) {
      var videoTracks = displayStream && displayStream.getVideoTracks ? displayStream.getVideoTracks() : [];
      var displayAudioTracks = displayStream && displayStream.getAudioTracks ? displayStream.getAudioTracks() : [];
      var micAudioTracks = audioStream && audioStream.getAudioTracks ? audioStream.getAudioTracks() : [];
      var audioTracks = displayAudioTracks.concat(micAudioTracks);
      _this.setProperties({
        recordingDisplayStream: displayStream,
        recordingAudioStream: audioStream,
        recordingAudioContext: null,
        recordingAudioSources: null
      });
      if (displayAudioTracks.length === 0) {
        _this.set('recordingBrowserSoundHint', i18n.t('beta_feedback_recording_no_tab_audio_with_mic', "Browser sound was not shared. To include Speak Mode audio, choose a browser tab and enable Share tab audio. Microphone audio will be included if you allow it."));
      } else {
        _this.set('recordingBrowserSoundHint', '');
      }
      if (audioTracks.length === 0) {
        return displayStream;
      }
      const AudioContext = window.AudioContext || window.webkitAudioContext;
      if (!AudioContext || !window.MediaStream) {
        return new MediaStream(videoTracks.concat(audioTracks));
      }
      const audioContext = new AudioContext();
      const destination = audioContext.createMediaStreamDestination();
      const sources = [];
      audioTracks.forEach(function(track) {
        try {
          var source = audioContext.createMediaStreamSource(new MediaStream([track]));
          source.connect(destination);
          sources.push(source);
        } catch(e) { }
      });
      if (sources.length === 0) {
        audioContext.close();
        return new MediaStream(videoTracks.concat(audioTracks));
      }
      if (audioContext.state === 'suspended' && audioContext.resume) {
        audioContext.resume();
      }
      _this.setProperties({
        recordingAudioContext: audioContext,
        recordingAudioSources: sources
      });
      return new MediaStream(videoTracks.concat(destination.stream.getAudioTracks()));
    });
  }
});
