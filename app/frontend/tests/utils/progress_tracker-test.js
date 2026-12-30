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
import { fakeRecorder, queryLog } from 'frontend/tests/helpers/ember_helper';
import { persistenceTarget } from 'frontend/tests/helpers/persistence-stub';
import RSVP from 'rsvp';
import progress_tracker from '../../utils/progress_tracker';
import persistence from '../../utils/persistence';

describe('progress_tracker', function() {
  var old_success_wait = progress_tracker.success_wait;
  var old_error_wait = progress_tracker.error_wait;
  beforeEach(function() {
    progress_tracker.success_wait = 1;
    progress_tracker.error_wait = 1;
    progress_tracker.setup(persistenceTarget());
  });

  afterEach(function() {
    progress_tracker.success_wait = old_success_wait;
    progress_tracker.error_wait = old_error_wait;
  });

  describe("track", function() {
    it("should make an initial call to check", function() {
      var called = false;
      stub(progress_tracker, 'check', function(url, callback, count) {
        called = (url === "bob" && callback != null && count === 0);
      });
      progress_tracker.track({status_url: "bob"}, null);
      expect(called).toEqual(true);
    });
  });

  describe("check", function() {
    it("should make a progress check call", function() {
      var called = false;
      stub(persistence, 'ajax', function(url, opts) {
        called = (url === "/status" && opts.type === 'GET');
        return RSVP.defer().promise;
      });
      progress_tracker.check("/status");
      waitsFor(function() { return called; });
      runs();
    });
    // [option, status, whether it keeps trying]; the rejection is the shape the app's $.ajax gives (utils/extras.js)
    [[undefined, 0, false], [150, 0, true], [150, 503, true], [150, 404, false]].forEach(function(row) {
      it("status " + row[1] + " with give_up_after " + row[0] + (row[2] ? " keeps trying for that long" : " stops after 7 misses"), function() {
        var calls = 0, last = null, started = Date.now(), took = null;
        stub(persistence, 'ajax', function() { calls++; return RSVP.reject({fakeXHR: {status: row[1]}, message: 'error', result: ''}); });
        progress_tracker.track({status_url: "/status"}, function(data) { last = data; took = Date.now() - started; }, {give_up_after: row[0]});
        waitsFor(function() { return last; });
        runs(function() {
          expect(last.sub_status).toEqual('server_unresponsive');
          expect(row[2] ? (calls > 7 && took >= 145) : calls === 7).toEqual(true);
        });
      });
    });
    it("should try more than once on a failed attempt", function() {
      var calls = [], statuses = [];
      stub(persistence, 'ajax', function(url, opts) {
        calls.push([url, opts]);
        if(calls.length === 1) {
          return RSVP.reject();
        } else {
          return RSVP.defer().promise;
        }
      });
      progress_tracker.track_ids = {'abc': true};
      progress_tracker.check("/status", function(status) {
        console.log(status);
        statuses.push(status);
      }, null, 'abc');
      waitsFor(function() { return calls.length > 1; });
      runs();
    });
    it("should callback an errored status after 5 failed attempts", function() {
      var calls = [], statuses = [];
      stub(persistence, 'ajax', function(url, opts) {
        calls.push([url, opts]);
        return RSVP.reject();
      });
      var error = false;
      progress_tracker.track_ids = {'abc': true};
      progress_tracker.check("/status", function(status) {
        console.log("status");
        statuses.push(status);
        if(status.status === 'errored') { error = true; }
      }, null, 'abc');
      waitsFor(function() { return error; });
      runs(function() {
        expect(calls.length).toEqual(7);
        expect(statuses.length).toEqual(1);
      });
    });
    it("should trigger a callback on every successful progress check", function() {
      var calls = [], statuses = [];
      stub(persistence, 'ajax', function(url, opts) {
        calls.push([url, opts]);
        if(calls.length < 3) {
          return RSVP.resolve({
            progress: {calls: calls.length}
          });
        } else {
          return RSVP.defer().promise;
        }
      });
      progress_tracker.track_ids = {'abc': true};
      progress_tracker.check("/status", function(status) {
        statuses.push(status);
      }, null, 'abc');
      waitsFor(function() { return calls.length === 3; });
      runs(function() {
        expect(calls.length).toEqual(3);
        expect(statuses.length).toEqual(2);
        expect(statuses[0].calls).toEqual(1);
        expect(statuses[1].calls).toEqual(2);
      });
    });
    it("should stop repeating progress checks once the progress is returned as finished", function() {
      var calls = [], statuses = [];
      stub(persistence, 'ajax', function(url, opts) {
        calls.push([url, opts]);
        if(calls.length < 3) {
          return RSVP.resolve({
            progress: {calls: calls.length}
          });
        } else {
          return RSVP.resolve({
            progress: {finished_at: "123", status: "finished"}
          });
        }
      });
      var finished = false;
      progress_tracker.track_ids = {'abc': true};
      progress_tracker.check("/status", function(status) {
        statuses.push(status);
        if(status.status === 'finished') {
          finished = true;
        }
      }, null, 'abc');
      waitsFor(function() { return finished; });
      runs(function() {
        expect(calls.length).toEqual(3);
        expect(statuses.length).toEqual(3);
        expect(statuses[0].calls).toEqual(1);
        expect(statuses[1].calls).toEqual(2);
        expect(statuses[0].finished_at).toEqual(undefined);
        expect(statuses[1].finished_at).toEqual(undefined);
        expect(statuses[2].finished_at).toEqual("123");
        expect(statuses[2].still_working).toEqual(false);
      });
    });
    it("should stop repeating progress checks if the track_id is cancelled", function() {
      var calls = [], statuses = [];
      stub(persistence, 'ajax', function(url, opts) {
        calls.push([url, opts]);
        if(calls.length === 3) {
          console.log("...");
          progress_tracker.untrack('abc');
        }
        return RSVP.resolve({
          progress: {calls: calls.length}
        });
      });
      progress_tracker.track_ids = {'abc': true};
      progress_tracker.check("/status", function(status) {
        statuses.push(status);
      }, null, 'abc');
      waitsFor(function() { return calls.length >= 3; });
      runs(function() {
        expect(calls.length).toEqual(3);
        expect(statuses.length).toEqual(3);
        expect(statuses[0].calls).toEqual(1);
        expect(statuses[1].calls).toEqual(2);
        expect(statuses[2].calls).toEqual(3);
      });
    });
  });

  describe("status_text", function() {
    it("should return correct text for each status", function() {
      expect(progress_tracker.status_text("pending")).toEqual("Initializing...");
      expect(progress_tracker.status_text("started")).toEqual("Processing...");
      expect(progress_tracker.status_text("finished")).toEqual("Ready!");
      expect(progress_tracker.status_text("errored")).toEqual("Error");
    });
    it("should return correct text for each sub_status", function() {
      expect(progress_tracker.status_text("started", "generating_files")).toEqual("Generating file(s)...");
      expect(progress_tracker.status_text("started", "converting_files")).toEqual("Converting file(s)");
      expect(progress_tracker.status_text("started", "uploading_files")).toEqual("Finalizing file(s)");
    });
  });

  it("should allow overriding timing with options", function() {
    var attempt = 0;
    stub(persistence, 'ajax', function(url, opts) {
      if(url == 'abc') {
        attempt++;
        if(attempt == 1) {
          return RSVP.reject('asdf');
        } else if(attempt == 2) {
          return RSVP.resolve({
            progress: {
            }
          });
        } else {
          return RSVP.resolve({
            progress: {
              finished_at: 123,
              status: 'finished'
            }
          });
        }
      }
    });
    var laters = 0;
    stub(progress_tracker, 'run_later', function(_this, cb, delay) {
      laters++;
      if(attempt == 1) {
        expect(delay).toEqual(234);
      } else if(attempt == 2) {
        expect(delay).toEqual(123);
      } else {
        expect(delay).toEqual(500);
      }
      cb.call(_this);
    });
    progress_tracker.track_ids = {'456': true};
    progress_tracker.check('abc', function(event) {
    }, 0, '456', {success_wait: 123, error_wait: 234});
    waitsFor(function() { return attempt > 2; });
    runs(function() {
      expect(laters).toEqual(2);
    });
  });
});
