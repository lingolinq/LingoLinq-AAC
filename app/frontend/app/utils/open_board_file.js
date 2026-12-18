export const MAX_BYTES = 50 * 1024 * 1024;

// Only a user-supplied direct file link goes here. Never follow URLs embedded in a board.
export function directBoardUrl(input) {
  let url;
  try {
    url = new URL(input);
  } catch {
    return null;
  }
  if (!/\.(obf|obz)$/i.test(url.pathname)) { return null; }
  if (url.protocol !== 'https:' || url.username || url.password || url.port) {
    throw new Error('invalid');
  }
  url.hash = '';
  return url;
}

export async function downloadBoard(url, signal) {
  const archive = /\.obz$/i.test(url.pathname);
  const type = archive ? 'obz' : 'obf';
  const bytes = await readBoardData(url.href, (...args) => fetch(...args), signal, { remaining: MAX_BYTES });
  const file = new File(bytes, 'import.' + type, { type: 'application/' + type });
  // Catch login and error pages locally. The normal importer validates the actual format.
  if (archive) {
    if (await file.slice(0, 4).text() !== 'PK\x03\x04') { throw new Error('unavailable'); }
  } else {
    const board = JSON.parse(await file.text());
    if (!board?.grid || !Array.isArray(board.buttons)) { throw new Error('unavailable'); }
  }
  return file;
}

export async function readBoardData(url, request, signal, budget, timeout = 30000) {
  const controller = new AbortController();
  const cancel = () => controller.abort();
  if (signal?.aborted) { throw new Error('cancelled'); }
  signal?.addEventListener('abort', cancel);
  const timer = setTimeout(cancel, timeout);
  try {
    const response = await request(url, {
      credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer',
      cache: 'no-store', signal: controller.signal
    });
    if (response.status === 429) { throw new Error('busy'); }
    if (!response.ok || !response.body) { throw new Error('unavailable'); }
    const reader = response.body.getReader();
    const chunks = [];
    while (true) {
      const { done, value } = await reader.read();
      if (controller.signal.aborted) { throw new Error('cancelled'); }
      if (done) { break; }
      budget.remaining -= value.byteLength;
      if (budget.remaining < 0) { throw new Error('limit'); }
      chunks.push(value);
    }
    return chunks;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', cancel);
    controller.abort();
  }
}
