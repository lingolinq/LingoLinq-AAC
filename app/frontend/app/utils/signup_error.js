import { apiErrorBody } from './api_error_message';
import isRateLimited from './rate_limited';

// What a failed sign-up save (routes/register.js saveProfile) shows: {rate_limited: true}
// when the server's rate limit refused it (utils/rate_limited.js, #1640), {start_code: true}
// for a refused start code, {email_blocked: true} for a blocked email address, and
// true (the generic message) for anything else. The server answers
// {error, start_code_error: true} and {error, errors: ['blocked email address']}
// (api/users_controller.rb#create).
export default function signupError(err) {
  if (isRateLimited(err)) { return { rate_limited: true }; }
  var body = apiErrorBody(err) || {};
  if (body.start_code_error) { return { start_code: true }; }
  var errors = Array.isArray(body.errors) ? body.errors : [];
  if (errors.indexOf('blocked email address') !== -1) { return { email_blocked: true }; }
  return true;
}
