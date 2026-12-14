/* A lookup that found nothing, as the server answers it ({error: "Record not found"}, a 404) or the local
   store does ("record not found: board <key>", utils/persistence.js). Any other failure (offline, a timeout,
   a server error) is not "there is none". Shared by utils/assign-vocal-flair-home.js and
   utils/board-copy.js#findExistingUserCopy (its `strict` lookup). */
export function is_not_found(err) {
  var text = (err && (err.error || err.message)) || (typeof err === 'string' ? err : '');
  var status = err && (err.status || (err.errors && err.errors[0] && err.errors[0].status));
  return /not found/i.test(String(text)) || String(status) === '404';
}
