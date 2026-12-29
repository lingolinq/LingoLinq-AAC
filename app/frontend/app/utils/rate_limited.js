// True when a request was refused by the server's rate limit (Rack::Attack answers 429,
// config/initializers/throttling.rb). The app's $.ajax wrapper rejects with
// {fakeXHR: {status, responseText}, message, result} (utils/extras.js ajax_reject); an offline
// short-circuit or a local-store failure rejects without fakeXHR (services/persistence.js), which is
// not a rate limit. The status is the only reliable sign: over HTTP/2 the browser gives no status
// text, so `result` is empty.
export default function isRateLimited(err) {
  return !!(err && err.fakeXHR && err.fakeXHR.status === 429);
}
