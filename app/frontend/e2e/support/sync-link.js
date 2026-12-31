// The network between the device and the local server, for the sync specs (e2e/sync.spec.js).
//
// A TCP pass-through on 127.0.0.1 that every platform reaches the same way: desktop browsers and the
// Playwright device profiles directly, the Android emulator through `adb reverse` (support/sync.js).
// The spec controls it while a sync runs:
// - setRate(kbps): one bandwidth limit shared by every connection, as on one phone link (null = unlimited). The
//   connections take turns, SHARE bytes each, so a small answer is not held behind a large one that came first;
// - setDelay(ms): latency added each way;
// - down() / up(): down drops every open connection and refuses new ones, as when a phone loses signal;
// - stats(): bytes sent to the device, requests seen, connections open now and at most at once;
// - transfer(bytes): spends a self-answered picture's or sound's bytes on the same shared link (measurement runs).
// Picture requests never reach it as TCP (the specs answer the picture host themselves); they honour isDown()
// and the delay (support/sync.js routePictures), and in a measurement run their bytes also go through transfer().
//
// Local only: it listens on 127.0.0.1 and forwards to the local server (support/local-session.js
// assertLocalStack guards the target).

const net = require('net');

const REQUEST_LINE = /^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS) \S+ HTTP\/1\.[01]\r\n/;

const SHARE = 1460; // bytes a connection sends in its turn: one TCP segment
const MAX_QUEUED = 512 * 1024; // per connection, before its server side is paused

function startSyncLink(options) {
  const target = new URL(options.target);
  const port = options.port || 5078;
  const state = { rate: null, delay: options.delayMs || 0, down: false };
  const stats = { bytes: 0, requests: 0, open: 0, peak: 0, refused: 0 };
  const pairs = new Set();
  const queues = new Map(); // connection -> its device-bound chunks; the connections take turns on one shared link
  let tokens = 0;
  let last = Date.now();

  const transfers = new Set(); // answers the specs give themselves (pictures, sounds) that still use the link
  const queued = (sock) => (queues.get(sock) || []).reduce((n, c) => n + c.length, 0);
  const enqueue = (sock, chunk) => { if (!queues.has(sock)) { queues.set(sock, []); } queues.get(sock).push(chunk); };
  const send = (sock, chunk) => { if (!sock.destroyed) { sock.write(chunk); stats.bytes += chunk.length; } };

  const pump = setInterval(() => {
    const now = Date.now();
    if (state.rate === null) {
      queues.forEach((chunks, sock) => { queues.delete(sock); chunks.forEach((c) => send(sock, c)); });
    } else {
      const rate = state.rate * 1000 / 8;
      tokens = Math.min(rate / 5, tokens + ((now - last) / 1000) * rate);
      while (queues.size && tokens >= 1) {
        const [sock, chunks] = queues.entries().next().value;
        queues.delete(sock); // its turn; back to the end of the line below if it has more
        if (sock.destroyed) { continue; }
        const n = Math.min(chunks[0].length, Math.floor(tokens), SHARE);
        send(sock, chunks[0].subarray(0, n));
        tokens -= n;
        if (n === chunks[0].length) { chunks.shift(); } else { chunks[0] = chunks[0].subarray(n); }
        if (chunks.length) { queues.set(sock, chunks); }
      }
    }
    last = now;
    pairs.forEach((p) => { if (p.upstream.isPaused() && queued(p.client) < MAX_QUEUED) { p.upstream.resume(); } });
  }, 10);

  const later = (fn) => (state.delay ? setTimeout(fn, state.delay) : setImmediate(fn));

  // What is open on the link: proxied connections and the specs' own transfers together (a picture can be sent while
  // a connection is open, and each must count toward the peak).
  const openNow = () => pairs.size + transfers.size;
  const opened = () => { stats.open = openNow(); stats.peak = Math.max(stats.peak, stats.open); };

  const server = net.createServer((client) => {
    if (state.down) { stats.refused += 1; client.destroy(); return; }
    const upstream = net.connect(+target.port || 80, target.hostname === 'localhost' ? '127.0.0.1' : target.hostname);
    const pair = { client, upstream };
    pairs.add(pair);
    opened();
    const close = () => {
      if (!pairs.delete(pair)) { return; }
      stats.open = openNow();
      client.destroy();
      upstream.destroy();
    };
    client.on('data', (d) => {
      if (REQUEST_LINE.test(d.toString('latin1', 0, 300))) { stats.requests += 1; }
      later(() => { if (!upstream.destroyed) { upstream.write(d); } });
    });
    upstream.on('data', (d) => {
      later(() => { if (!client.destroyed) { enqueue(client, d); } });
      if (queued(client) > MAX_QUEUED) { upstream.pause(); }
    });
    // Finish sending what is queued for this connection, then close it.
    upstream.on('end', () => later(() => {
      const wait = () => { if (queues.has(client)) { setTimeout(wait, 20); } else { client.end(); close(); } };
      wait();
    }));
    client.on('error', close);
    upstream.on('error', close);
    client.on('close', close);
  });

  const link = {
    url: `http://localhost:${port}`,
    port,
    setRate(kbps) { state.rate = kbps || null; tokens = 0; last = Date.now(); },
    setDelay(ms) { state.delay = ms || 0; },
    down() {
      state.down = true; queues.clear();
      pairs.forEach((p) => { p.client.destroy(); p.upstream.destroy(); }); pairs.clear();
      transfers.forEach((t) => t.cut()); transfers.clear();
      stats.open = 0;
    },
    // Sends `bytes` the specs answer themselves (a picture or sound, support/sync.js routePictures) over the link's
    // shared bandwidth, counted like a request on it. Resolves true when every byte has gone, false when the link
    // went down first.
    transfer(bytes) {
      if (state.down) { stats.refused += 1; return Promise.resolve(false); }
      stats.requests += 1;
      return new Promise((resolve) => {
        let left = bytes;
        const t = {
          destroyed: false,
          write(chunk) { left -= chunk.length; if (left <= 0) { finish(true); } },
          cut() { t.destroyed = true; resolve(false); },
        };
        const finish = (ok) => { if (transfers.delete(t)) { stats.open = openNow(); } t.destroyed = true; resolve(ok); };
        transfers.add(t);
        opened();
        if (bytes <= 0) { finish(true); return; }
        enqueue(t, Buffer.alloc(bytes));
      });
    },
    up() { state.down = false; },
    isDown() { return state.down; },
    delay() { return state.delay; },
    stats() { return { ...stats }; },
    resetStats() { Object.assign(stats, { bytes: 0, requests: 0, peak: stats.open, refused: 0 }); },
    close() {
      clearInterval(pump);
      link.down();
      return new Promise((resolve) => server.close(() => resolve()));
    },
  };
  return new Promise((resolve, reject) => {
    server.on('error', reject);
    server.listen(port, '127.0.0.1', () => resolve(link));
  });
}

module.exports = { startSyncLink };
