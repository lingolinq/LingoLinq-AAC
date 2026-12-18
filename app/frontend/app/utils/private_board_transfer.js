import { collectPrivateSet, protectedBoard, prepareMedia } from './coughdrop_set';
import i18n from './i18n';

const SOURCE = 'https://app.mycoughdrop.com';

// This function is the bookmark. Keep it independent of Ember, imports and build helpers.
// No external script is loaded into the signed-in tab. Never read or copy login state.
export function sendFromBoard(win, destination, labels, restricted = protectedBoard, clean = prepareMedia) {
  if (win.location.origin !== 'https://app.mycoughdrop.com' || win !== win.top ||
      win.document.getElementById('ll-transfer')) { return; }
  const panel = win.document.createElement('div');
  panel.id = 'll-transfer';
  panel.setAttribute('role', 'status');
  panel.style.cssText = 'position:fixed;bottom:1rem;right:1rem;max-width:24rem;padding:1rem;z-index:2147483647;background:Canvas;color:CanvasText;border:2px solid;border-radius:8px;font:16px/1.5 system-ui';
  win.document.body.appendChild(panel);
  const match = win.location.pathname.match(/^\/(?:boards?\/)?([a-z0-9_-][a-z0-9_.-]*\/[a-z0-9_-][a-z0-9_.-]*)\/?$/i);
  let port, timer, finished = false, busy = false, count = 0;
  const allowed = new Set();

  function stop(message) {
    if (finished) { return; }
    finished = true;
    clearTimeout(timer);
    win.removeEventListener('message', connect);
    if (port) { port.close(); }
    panel.textContent = message;
    setTimeout(() => panel.remove(), 12000);
  }

  function fail() {
    if (finished) { return; }
    if (port) { port.postMessage({ error: true }); }
    stop(!port && labels.unpaired ? labels.unpaired : labels.failed);
  }

  // A compact board response lists URLs without the protection flags. Only
  // resolve ids on this permitted page, using the source tab's view access.
  // Cache across pages by kind. Never pass an entire media response to the port.
  const mediaCache = new Map();
  let paused = false;

  function getRecord(path) {
    const client = win.persistence || (win.CoughDrop && win.CoughDrop.persistence);
    return Promise.resolve().then(() => {
      if (client && typeof client.ajax === 'function') { return client.ajax(path, { type: 'GET' }); }
      return win.fetch(path, { credentials: 'same-origin', redirect: 'error' }).then(response => {
        if (!response.ok) { throw new Error('unavailable'); }
        return response.json();
      });
    });
  }

  function checkMedia(data) {
    const board = data.board;
    if (!board.protected_settings?.media) { return Promise.resolve(data); }
    const tasks = [];
    for (const kind of ['image', 'sound']) {
      const list = kind + 's';
      const urls = board[kind + '_urls'] || {};
      const items = Array.isArray(data[list]) ? data[list].slice() : [];
      data[list] = items;
      const seen = new Set(items.map(item => String(item.id)));
      for (const button of board.buttons) {
        const id = button[kind + '_id'];
        if (typeof id !== 'string' || !/^\d+_\d+(?:_[a-z0-9]+)?$/i.test(id) ||
            seen.has(id) || typeof urls[id] !== 'string' || !urls[id]) { continue; }
        seen.add(id);
        tasks.push({ kind, id, items, url: urls[id], path: '/api/v1/' + list + '/' + id });
      }
    }

    let index = 0;
    function next() {
      if (finished || index >= tasks.length) { return; }
      const task = tasks[index++];
      const { kind, id, path } = task;
      if (!mediaCache.has(path)) {
        if (paused || mediaCache.size >= 1200) { return; }
        // A hung optional media read must not consume the whole board timeout.
        let deadline;
        const timeout = new Promise((resolve, reject) => {
          deadline = setTimeout(() => reject(new Error('media-timeout')), 12000);
        });
        const result = Promise.race([getRecord(path), timeout]).then(response => {
          const item = response && (response[kind] || response);
          if (!item || item.id !== id) { return null; }
          return {
            id, protected: item.protected, protected_source: item.protected_source,
            fallback: item.fallback === true, url: item.protected === false && !item.protected_source ? item.url : null
          };
        }).catch(() => {
          // Do not retry a denial or keep making calls after a service error.
          paused = true;
          return null;
        }).finally(() => clearTimeout(deadline));
        mediaCache.set(path, result);
      }
      return mediaCache.get(path).then(item => {
        if (finished) { return; }
        if (item && (item.protected || item.protected_source || item.fallback ||
            (item.protected === false && item.url === task.url))) {
          // A different URL may be a substitute, never proof the original is free.
          const record = { id, protected: item.protected, protected_source: item.protected_source,
            fallback: item.fallback };
          if (item.url !== task.url && item.protected === false) { delete record.protected; }
          task.items.push(record);
        }
        if (index % 5 === 0 || index === tasks.length) {
          clearTimeout(timer);
          timer = setTimeout(fail, 75000);
          port.postMessage({ mediaProgress: true });
          panel.textContent = labels.media + ' ' + index + ' / ' + tasks.length;
        }
        return next();
      });
    }
    return Promise.all([next(), next()]).then(() => data);
  }

  function read(event) {
    if (finished) { return; }
    const request = event.data || {};
    if (request.done) { stop(labels.done); return; }
    if (request.cancel) { stop(labels.cancelled); return; }
    const path = request.path;
    if (busy || !allowed.delete(path) || count >= 500 || typeof path !== 'string' ||
        !/^(?:[a-z0-9_-][a-z0-9_.-]*\/[a-z0-9_-][a-z0-9_.-]*|\d+_\d+(?:_[a-z0-9]+)?)$/i.test(path)) {
      fail();
      return;
    }
    busy = true;
    clearTimeout(timer);
    timer = setTimeout(fail, 75000);
    panel.textContent = labels.reading + ' ' + (++count);
    getRecord('/api/v1/boards/' + path).then(data => {
      if (finished) { return; }
      const board = data.board || data;
      if (!board || (path !== board.key && path !== board.id)) {
        fail();
        return;
      }
      if (restricted(board)) {
        busy = false;
        port.postMessage({ boardData: { board: { id: board.id, key: board.key, protected: true } } });
        return;
      }
      if (!Array.isArray(board.buttons)) { fail(); return; }
      // Only links found on this user's board can extend the traversal.
      board.buttons.forEach(button => {
        const link = button && button.load_board;
        if (link) { allowed.add(link.key || link.id); }
      });
      const copy = {};
      if (board.protected_settings?.media === true) { copy.protected_settings = board.protected_settings; }
      'id key name locale description grid buttons image_url image_urls sound_urls license home_board categories word_suggestions text_only hide_empty background'.split(' ').forEach(key => {
        if (board[key] !== undefined) { copy[key] = board[key]; }
      });
      return checkMedia({ board: copy, images: data.images, sounds: data.sounds }).then(result => {
        if (finished) { return; }
        busy = false;
        port.postMessage({ boardData: clean(result) });
      });
    }).catch(fail);
  }

  function connect(event) {
    if (finished || event.origin !== destination || event.data !== 'lingolinq:board-import' ||
        !event.ports || event.ports.length !== 1) { return; }
    win.removeEventListener('message', connect);
    port = event.ports[0];
    port.onmessage = read;
    port.postMessage({ root: match[1] });
  }
  if (!match) { stop(labels.openBoard); return; }
  allowed.add(match[1]);
  panel.textContent = labels.connecting;
  win.addEventListener('message', connect);
  timer = setTimeout(fail, 75000);
}

export function transferHref() {
  const labels = {
    openBoard: i18n.t('transfer_open_home', "Open your home board, then click Send to LingoLinq again."),
    connecting: i18n.t('transfer_connecting', "Connecting to LingoLinq. Keep both tabs open."),
    reading: i18n.t('transfer_reading', "Reading board"),
    media: i18n.t('transfer_checking_media', "Checking pictures and sounds"),
    done: i18n.t('transfer_sent', "Boards sent. Return to LingoLinq to see import progress."),
    cancelled: i18n.t('transfer_cancelled', "Transfer stopped. Return to LingoLinq to try again."),
    unpaired: i18n.t('transfer_unpaired', "This tab did not connect. Start again from Import boards in LingoLinq and use the CoughDrop tab it opens."),
    failed: i18n.t('transfer_failed', "Could not send the set. Return to LingoLinq and open CoughDrop from Import boards.")
  };
  const source = '(' + sendFromBoard.toString() + ')(window,' + JSON.stringify(window.location.origin) + ',' + JSON.stringify(labels) + ',(' + protectedBoard.toString() + '),(' + prepareMedia.toString() + '))';
  return 'javascript:' + encodeURIComponent(source);
}

// Offer a fresh port only to the exact source origin in the tab we opened.
// A tab opened independently, even at that same origin, never receives an offer.
export function receiveTransfer({ signal, current, progress, onSkip, onStage }) {
  const tab = window.open('about:blank', '_blank');
  if (!tab) { return Promise.reject(new Error('blocked')); }
  tab.opener = null;
  tab.location.replace(SOURCE + '/');
  return new Promise((resolve, reject) => {
    const offers = new Set();
    let active, waiting, closed = false, timeout;
    const valid = () => !closed && !signal.aborted && !tab.closed && current();

    function finish(file, error) {
      if (closed) { return; }
      closed = true;
      clearInterval(poll);
      clearTimeout(hint);
      window.removeEventListener('focus', offer);
      clearTimeout(timeout);
      signal.removeEventListener('abort', cancel);
      for (const port of offers) { port.close(); }
      if (active) {
        active.postMessage(file ? { done: true } : { cancel: true });
        active.close();
      }
      if (waiting) { waiting.reject(new Error('cancelled')); }
      if (file) { resolve(file); } else { reject(error || new Error('unavailable')); }
    }
    function cancel() { finish(null); }

    function read(path) {
      if (!valid()) { throw new Error('cancelled'); }
      clearTimeout(timeout);
      timeout = setTimeout(cancel, 60000);
      return new Promise((resolve, reject) => {
        waiting = { resolve, reject };
        active.postMessage({ path });
      });
    }

    function offer() {
      if (!valid()) { cancel(); return; }
      if (active) { return; }
      // Keep a few offers alive for messages already in flight.
      if (offers.size >= 5) {
        const oldest = offers.values().next().value;
        oldest.close();
        offers.delete(oldest);
      }
      const { port1, port2 } = new MessageChannel();
      offers.add(port1);
      port1.onmessage = event => {
        if (!valid()) { cancel(); return; }
        if (active && active !== port1) { return; }
        const data = event.data || {};
        if (data.error) { cancel(); return; }
        if (!active) {
          active = port1;
          clearTimeout(hint);
          onStage?.('connected');
          offers.delete(active);
          for (const port of offers) { port.close(); }
          offers.clear();
          collectPrivateSet(data.root, read, { signal, progress, onSkip }).then(file => {
            finish(valid() ? file : null);
          }, error => finish(null, error));
        } else if (waiting && data.mediaProgress === true) {
          onStage?.('media');
          clearTimeout(timeout);
          timeout = setTimeout(cancel, 60000);
        } else if (waiting && data.boardData) {
          const pending = waiting;
          waiting = null;
          pending.resolve(data.boardData);
        } else {
          cancel();
        }
      };
      try {
        tab.postMessage('lingolinq:board-import', SOURCE, [port2]);
      } catch {
        cancel();
      }
    }

    // Background polling may pause. Re-offer immediately when the user
    // returns, still only to the tab we opened and the expected origin.
    const poll = setInterval(offer, 1000);
    const hint = setTimeout(() => {
      if (valid() && !active) { onStage?.('waiting'); }
    }, 25000);
    window.addEventListener('focus', offer);
    timeout = setTimeout(cancel, 10 * 60 * 1000);
    signal.addEventListener('abort', cancel);
    offer();
  });
}
