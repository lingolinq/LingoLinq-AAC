import RSVP from 'rsvp';

// How the picture and sound downloads behind persistence.store_url run at once
// (docs/task-management/2026-12-11_sync-picture-downloads.md).

// Today's numbers, from 2016: 3 at once, 2 on a phone or tablet, 1 on Android. Still the rule for the installed apps
// and iOS, where more at once has not been measured, and for downloads our own server answers (through_server).
export function server_slots(caps) {
  if(!caps.mobile) { return 3; }
  return caps.system == 'Android' ? 1 : 2;
}

// How many downloads store_url runs at once. Measured in browsers (2026-12-10): a 2,104-picture sync took 137 s with 1
// at once, 48 s with 3 and 27 s with 6.
export function picture_slots(caps) {
  if(caps.installed_app) { return server_slots(caps); }
  if(!caps.mobile) { return 6; }
  return caps.system == 'Android' ? 3 : 2;
}

// A short code for a whole address, for its file name on the device: two addresses could otherwise get one name
// (store_url_now). cyrb53, a public-domain 53-bit hash: synchronous, and only lowercase letters and digits.
export function url_fingerprint(url) {
  var a = 0xdeadbeef, b = 0x41c6ce57;
  for(var idx = 0; idx < url.length; idx++) {
    var code = url.charCodeAt(idx);
    a = Math.imul(a ^ code, 2654435761);
    b = Math.imul(b ^ code, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}

// Runs one queued download (`opts`, as store_url queues it), or joins the one already saving the same picture or
// sound: boards share pictures, and two saves at once remove and write one file, so one can fail. Button sets (json)
// are never joined: their encryption settings can differ.
var saving = new WeakMap(); // service -> { name: promise }
export function save_or_join(service, opts) {
  var start = function() { return service.store_url_now(opts.url, opts.type, opts.keep_big, opts.force_reload); };
  if(opts.type != 'image' && opts.type != 'sound') { return start(); }
  var running = saving.get(service);
  if(!running) { running = {}; saving.set(service, running); }
  var name = opts.type + ' ' + (service.normalize_url ? service.normalize_url(opts.url) : opts.url);
  if(!running[name]) {
    var save = running[name] = start();
    var forget = function() { if(running[name] === save) { delete running[name]; } };
    save.then(forget, forget);
  }
  return running[name];
}

// A picture our own server fetches and sends (users_controller.rb protected_image), though store_url_now asks for it
// directly.
export function is_server_picture(url) {
  return /api\/v\d+\/users\/.+\/protected_image/.test(url || '');
}

// Runs `start` now, or when one of `limit` places is free. For downloads our own server has to answer, so that more
// downloads at once does not mean more of its web threads held by each device.
var gates = new WeakMap(); // service -> { running, waiting }
export function through_server(service, limit, start) {
  var gate = gates.get(service);
  if(!gate) { gate = { running: 0, waiting: [] }; gates.set(service, gate); }
  return new RSVP.Promise(function(resolve) {
    var go = function() {
      gate.running++;
      var work = new RSVP.Promise(function(res) { res(start()); });
      var done = function() {
        gate.running--;
        var next = gate.waiting.shift();
        if(next) { next(); }
      };
      work.then(done, done);
      resolve(work);
    };
    if(gate.running < limit) { go(); } else { gate.waiting.push(go); }
  });
}
