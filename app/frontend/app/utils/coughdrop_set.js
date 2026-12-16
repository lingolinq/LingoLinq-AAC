import { MAX_BYTES, readBoardData } from './open_board_file';

const MAX_BOARDS = 500;
const API = 'https://app.mycoughdrop.com/api/v1/boards/';
const KEY = /^[a-z0-9_-][a-z0-9_.-]*\/[a-z0-9_-][a-z0-9_.-]*$/i;
const ID = /^\d+_\d+(?:_[a-z0-9]+)?$/i;

function rootKey(input) {
  const match = String(input).trim().match(/^https:\/\/(?:(?:app|www)\.)?mycoughdrop\.com\/(?:boards?\/)?([^/?#]+\/[^/?#]+)\/?(?:[?#].*)?$/i);
  if (!match || !KEY.test(match[1])) { throw new Error('invalid'); }
  return match[1];
}

// Also embedded in the bookmark, so this predicate must be self-contained.
export function protectedBoard(board) {
  const flags = board.protected_settings || {};
  return !!(board.protected || flags.media || flags.vocabulary ||
    (Array.isArray(board.categories) && board.categories.includes('protected_vocabulary')));
}

function validate(board, publicOnly) {
  if (!board || (publicOnly && (board.public !== true || board.visibility === 'private')) ||
      typeof board.key !== 'string' || typeof board.id !== 'string' ||
      !KEY.test(board.key) || !ID.test(board.id)) {
    throw new Error('unavailable');
  }
  if (!protectedBoard(board) && (!Array.isArray(board.buttons) || !Array.isArray(board.grid?.order))) {
    throw new Error('unavailable');
  }
}

// Resolve every edge to a member of the bundle. A stale id must never fall back
// to a similarly named local board in the importer.
export async function collectSet(input, { signal, progress, onSkip, request = (...args) => fetch(...args) } = {}) {
  const budget = { remaining: MAX_BYTES };
  return buildSet(rootKey(input), async path => {
    const chunks = await readBoardData(API + path, request, signal, budget);
    return JSON.parse(await new Blob(chunks).text());
  }, { signal, progress, onSkip, publicOnly: true });
}

// Only the paired tab can supply private pages. Never send these paths to the public fetcher.
export async function collectPrivateSet(root, read, { signal, progress, onSkip }) {
  if (typeof root !== 'string' || !KEY.test(root)) { throw new Error('invalid'); }
  let remaining = MAX_BYTES;
  return buildSet(root, async path => {
    const data = await read(path);
    remaining -= new Blob([JSON.stringify(data)]).size;
    if (remaining < 0) { throw new Error('limit'); }
    return data;
  }, { signal, progress, onSkip, publicOnly: false });
}

async function buildSet(root, read, { signal, progress, onSkip, publicOnly }) {
  let skipped = 0;
  const pending = new Set([root]);
  const byKey = new Map();
  const byId = new Map();
  const boards = [];
  for (const path of pending) {
    pending.delete(path);
    if (byKey.has(path) || byId.has(path)) { continue; }
    const data = await read(path);
    if (signal?.aborted) { throw new Error('cancelled'); }
    const board = data.board;
    validate(board, publicOnly);
    if ((path !== board.key && path !== board.id) || byKey.has(board.key) || byId.has(board.id)) {
      throw new Error('unavailable');
    }
    // Index only the identity of skipped pages. Never follow their buttons.
    const target = { id: board.id, key: board.key, skipped: protectedBoard(board) };
    byKey.set(board.key, target);
    byId.set(board.id, target);
    if (target.skipped) {
      // A caller that cannot report partial results must still fail closed.
      if (path === root || !onSkip) { throw new Error('protected'); }
      skipped++;
      continue;
    }
    board.public = false;
    board.visibility = 'private';
    boards.push({ key: board.key, data });
    for (const button of board.buttons) {
      const link = button.load_board;
      if (!link) { continue; }
      if (link.key ? typeof link.key !== 'string' || !KEY.test(link.key) : typeof link.id !== 'string' || !ID.test(link.id)) { throw new Error('unavailable'); }
      if (!byKey.has(link.key) && !byId.has(link.id)) {
        pending.add(link.key || link.id);
        if (byId.size + pending.size > MAX_BOARDS) { throw new Error('limit'); }
      }
    }
    progress?.(boards.length);
  }
  for (const { data } of boards) {
    for (const button of data.board.buttons) {
      const link = button.load_board;
      if (!link) { continue; }
      const target = link.key ? byKey.get(link.key) : byId.get(link.id);
      if (!target || (link.id && target.id !== link.id)) { throw new Error('unavailable'); }
      if (target.skipped) {
        delete button.load_board;
      } else {
        button.load_board = { id: target.id, key: target.key };
      }
    }
  }
  const file = new File([JSON.stringify({ root, boards })], 'board-set.json', { type: 'application/json' });
  if (file.size > MAX_BYTES) { throw new Error('limit'); }
  if (skipped) { onSkip(skipped); }
  return file;
}
