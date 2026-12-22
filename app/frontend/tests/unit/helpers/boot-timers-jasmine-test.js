import * as QUnit from 'qunit';
import { describe, it, expect } from 'frontend/tests/helpers/jasmine';
import buttonTracker from 'frontend/utils/raw_events';

/*
 * Jasmine-style modules skip the early boot-timer step (tests/helpers/jasmine.js describe passes
 * bootTimersEarly: false to the project setupTest): they rarely wait for settled(), so running the timers
 * cost each about 90 ms and saved nothing (CI trial #1438 at 0b940b65d). So check_scanning's delayed half
 * (1 s after boot; it resets the buttonTracker flags) has not run when the body starts.
 * The flags are set before the test's hooks boot the app (testStart runs first) and put back when it ends.
 */
const NAME = 'boot timers: jasmine-style modules opt out';
let saved = null;
QUnit.testStart(function(details) {
  if (details.module !== NAME) { return; }
  saved = { scanning: buttonTracker.scanning_enabled, dwell: buttonTracker.dwell_enabled };
  buttonTracker.scanning_enabled = true;
  buttonTracker.dwell_enabled = true;
});
QUnit.testDone(function(details) {
  if (details.module !== NAME || !saved) { return; }
  buttonTracker.scanning_enabled = saved.scanning;
  buttonTracker.dwell_enabled = saved.dwell;
  saved = null;
});

describe(NAME, function() {
  it("starts its body before the boot check_scanning has reset buttonTracker's flags", function() {
    expect(buttonTracker.scanning_enabled).toEqual(true);
    expect(buttonTracker.dwell_enabled).toEqual(true);
  });
});
