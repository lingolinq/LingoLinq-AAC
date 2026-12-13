// Opens `url` in a new window with a form POST that carries `fields` in the body.
//
// A download is a navigation, which cannot send an Authorization header, and a token in a request URL
// reaches Cloud Run request logs before Rails filters parameters (#1033, audit LL-fc1fe3578e). So a
// download that needs the session token posts it as a field instead (controllers/user/log.js
// eval_pdf_export); the server reads params['access_token'] from the body as it did from the query
// (app/controllers/application_controller.rb:154).
//
// Rails refuses a form POST whose Origin is "null" (a file:// page, or Referrer-Policy no-referrer) before
// its null_session strategy runs, so this suits pages served from the app's own origin. It does not make
// the Cordova apps work: there a relative url resolves to file:// (that was already so with the old GET).
export default function post_in_new_window(url, fields) {
  var form = document.createElement('form');
  form.method = 'POST';
  form.action = url;
  form.target = '_blank';
  form.style.display = 'none';
  Object.keys(fields || {}).forEach(function(name) {
    var input = document.createElement('input');
    input.type = 'hidden';
    input.name = name;
    input.value = fields[name];
    form.appendChild(input);
  });
  // A form must be in the document to submit; it is removed once the browser has taken the request.
  document.body.appendChild(form);
  try {
    form.submit();
  } finally {
    document.body.removeChild(form);
  }
}
