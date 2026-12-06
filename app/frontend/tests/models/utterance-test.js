import RSVP from 'rsvp';
import {
  describe,
  it,
  expect,
  beforeEach,
  afterEach,
  waitsFor,
  runs,
  stub
} from 'frontend/tests/helpers/jasmine';
import { queryLog } from 'frontend/tests/helpers/ember_helper';
import LingoLinq from '../../app';
import persistence from '../../utils/persistence';
import modal from '../../utils/modal';
import Button from '../../utils/button';

describe('Utterance', function() {
  it('should return best_image_url', function() {
    var u = LingoLinq.store.createRecord('utterance');

    expect(u.get('best_image_url')).toEqual(undefined);

    u.set('image_url', 'http://www.example.com/pic.png');
    expect(u.get('best_image_url')).toEqual('http://www.example.com/pic.png');

    u.set('large_image_url', 'https://www.example.com/pic.jpg');
    expect(u.get('best_image_url')).toEqual('https://www.example.com/pic.jpg');

    u.set('image_url', 'https://www.example.com/pics.jpg');
    expect(u.get('best_image_url')).toEqual('https://www.example.com/pic.jpg');

    u.set('image_url', null);
    expect(u.get('best_image_url')).toEqual('https://www.example.com/pic.jpg');
  });

  it('should correctly check_for_large_image_url', function() {
    var u = LingoLinq.store.createRecord('utterance');
    var called = false;
    stub(u, 'reload', function() {
      if(u.get('large_image_attempt') > 2) {
        u.set('large_image_url', 'http://www.example.com/pic.jpg');
      }
      called = true;
      return RSVP.resolve();
    });
    expect(u.check_for_large_image_url()).toEqual(false);

    u.set('permissions', {edit: true});
    u.set('large_image_url', 'http://www.example.com/pic.png');
    expect(u.check_for_large_image_url()).toEqual(false);

    u.set('large_image_url', null);
    expect(u.check_for_large_image_url()).toEqual(true);

    waitsFor(function() { return called; }, 15000);
    runs(function() {
      expect(u.get('large_image_attempt')).toEqual(2);
      expect(u.get('large_image_url')).toEqual(null);
    });
    waitsFor(function() { return u.get('large_image_attempt') > 2; }, 15000);
    runs(function() {
      expect(u.get('large_image_url')).toEqual('http://www.example.com/pic.jpg');
      if (!u.isDestroyed) {
        u.unloadRecord();
      }
    });
  });

  // A shared sentence is stored and shown to other people (app/models/utterance.rb takes the first button's picture
  // as the share's picture), so it must carry no device address: not a picture's, not a sound's, and never a whole
  // picture or recording as a data: URI.
  it('should assert_remote_urls for pictures and sounds, dropping what maps to nothing', function() {
    stub(persistence, 'url_cache', {
      'https://example.com/cat.png': 'capacitor://localhost/_capacitor_file_/pics/cat.png',
      'https://example.com/cat.mp3': 'capacitor://localhost/_capacitor_file_/sounds/cat.mp3'
    });
    var u = LingoLinq.store.createRecord('utterance', {
      image_url: 'capacitor://localhost/_capacitor_file_/pics/cat.png',
      button_list: [
        {label: 'cat', image: 'capacitor://localhost/_capacitor_file_/pics/cat.png', sound: 'capacitor://localhost/_capacitor_file_/sounds/cat.mp3'},
        {label: 'dog', image: 'data:image/png;base64,AAAA', sound: 'data:audio/mpeg;base64,AAAA'},
        {label: 'run', image: 'https://example.com/run.png'}
      ]
    });
    u.assert_remote_urls();
    expect(u.get('image_url')).toEqual('https://example.com/cat.png');
    expect(u.get('button_list')).toEqual([
      {label: 'cat', image: 'https://example.com/cat.png', sound: 'https://example.com/cat.mp3'},
      {label: 'dog'},
      {label: 'run', image: 'https://example.com/run.png'}
    ]);
    u.set('image_url', 'data:image/png;base64,AAAA');
    u.assert_remote_urls();
    expect(u.get('image_url')).toEqual(null);
    u.unloadRecord();
  });

  // A spelled or inflected word nests the entries it was built from, and a data: copy can only be shared through the
  // online address its entry kept. The live sentence must keep its own device copies.
  it('should assert_remote_urls in nested entries, share a kept online address, and leave the sentence as it was', function() {
    stub(persistence, 'url_cache', {});
    var spelled = {label: 'cats', image: 'data:image/png;base64,AAAA', remote_image: 'https://example.com/cat.png',
      modifications: [{label: 's', image: 'capacitor://localhost/_capacitor_file_/pics/s.png', sound: 'data:audio/mpeg;base64,AAAA', remote_sound: 'https://example.com/s.mp3'}],
      pre_substitution: [{label: 'cat', image: 'data:image/png;base64,BBBB'}],
      suggestion_image: 'data:image/png;base64,CCCC'};
    var list = [spelled];
    var u = LingoLinq.store.createRecord('utterance', {button_list: list});
    u.assert_remote_urls();
    expect(u.get('button_list')).toEqual([{label: 'cats', image: 'https://example.com/cat.png',
      modifications: [{label: 's', sound: 'https://example.com/s.mp3'}],
      pre_substitution: [{label: 'cat'}]}]);
    expect(list[0]).toBe(spelled);
    expect(spelled.image).toEqual('data:image/png;base64,AAAA');
    expect(spelled.modifications[0].image).toEqual('capacitor://localhost/_capacitor_file_/pics/s.png');
    expect(spelled.suggestion_image).toEqual('data:image/png;base64,CCCC');
    u.unloadRecord();
  });
});
