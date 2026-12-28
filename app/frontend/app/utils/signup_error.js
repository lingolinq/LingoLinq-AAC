import { apiErrorBody } from './api_error_message';

// What a failed sign-up save (routes/register.js saveProfile) shows: {start_code: true}
// for a refused start code, {email_blocked: true} for a blocked email address, and
// true (the generic message) for anything else. The server answers
// {error, start_code_error: true} and {error, errors: ['blocked email address']}
// (api/users_controller.rb#create).
export default function signupError(err) {
  var body = apiErrorBody(err) || {};
  if (body.start_code_error) { return { start_code: true }; }
  var errors = Array.isArray(body.errors) ? body.errors : [];
  if (errors.indexOf('blocked email address') !== -1) { return { email_blocked: true }; }
  return true;
}
