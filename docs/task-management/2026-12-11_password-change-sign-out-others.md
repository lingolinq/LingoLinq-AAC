# Offer to sign out other devices after a password change

Traci, 2026-12-11: "offer the signout on other devices, don't require it".

Changing a password leaves the account's other devices signed in. After the change the app now asks
whether to sign them out.

- A question after the save, not a checkbox on the form. The form edits the shared user record, which
  many other pages save, so a ticked box could be sent by a later, unrelated save and sign out a
  speaking device nobody meant to sign out (proposal review).
- Its own request, so a sign-out that fails does not report the password change as failed, and can be
  tried again.
- `POST users/:id/sign_out_other_devices`: your own account only, from your own full sign-in, never
  while masquerading. It ends every other session, including others on the same device record, and
  leaves connected integrations alone.
- Not covered: the forgotten-password page, where nobody is signed in yet.

## Status

- [x] proposal review
- [x] red tests, fix, mutants; clicked through with two browsers
- [x] review: senior-dev and adversary passes on 743684f4c, no blocking findings; fixes after them tested
