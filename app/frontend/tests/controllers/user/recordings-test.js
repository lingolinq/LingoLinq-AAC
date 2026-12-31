import { describe, it, expect, stub } from 'frontend/tests/helpers/jasmine';
import EmberObject from '@ember/object';
import RSVP from 'rsvp';
import { settled } from '@ember/test-helpers';
import RecordingsController from 'frontend/controllers/user/recordings';
import Utils from 'frontend/utils/misc';

// The route keeps one controller and swaps its model (routes/user/recordings.js), so a list still loading for one
// person can finish on the next person's page.
describe('user/recordings load_recordings', function() {
  var start = function() {
    var loads = [];
    stub(Utils, 'all_pages', function(type, opts, partial) {
      var load = RSVP.defer();
      load.user_id = opts.user_id;
      load.partial = partial;
      loads.push(load);
      return load.promise;
    });
    var controller = RecordingsController.create({appState: EmberObject.create(), session: EmberObject.create(), model: EmberObject.create({id: '1_10'})});
    controller.load_recordings();
    controller.set('model', EmberObject.create({id: '1_20'}));
    controller.load_recordings();
    expect(loads.map(function(l) { return l.user_id; })).toEqual(['1_10', '1_20']);
    return {controller: controller, first: loads[0], second: loads[1]};
  };

  it('should show each page of the current person\'s list as it arrives', function() {
    var test = start();
    test.second.partial(['ben 1']);
    expect(test.controller.get('recordings')).toEqual(['ben 1']);
    test.second.resolve(['ben 1', 'ben 2']);
    return settled().then(function() {
      expect(test.controller.get('recordings')).toEqual(['ben 1', 'ben 2']);
    });
  });

  it('should ignore pages that arrive for the person who was open before', function() {
    var test = start();
    test.first.partial(['ann 1']);
    expect(test.controller.get('recordings')).toEqual({loading: true});
    test.second.partial(['ben 1']);
    test.first.partial(['ann 1', 'ann 2']);
    expect(test.controller.get('recordings')).toEqual(['ben 1']);
  });

  it('should ignore the previous person\'s list when it finishes last', function() {
    var test = start();
    test.second.resolve(['ben 1']);
    return settled().then(function() {
      test.first.resolve(['ann 1']);
      return settled();
    }).then(function() {
      expect(test.controller.get('recordings')).toEqual(['ben 1']);
    });
  });

  it('should not replace the list with an error from the previous person\'s load', function() {
    var test = start();
    test.second.resolve(['ben 1']);
    return settled().then(function() {
      test.first.reject({error: 'test failure'});
      return settled();
    }).then(function() {
      expect(test.controller.get('recordings')).toEqual(['ben 1']);
    });
  });
});
