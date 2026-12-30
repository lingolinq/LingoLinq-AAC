# Pictures with no text for a screen reader

Date: 2026-12-30. Branch: `claude/project-thread-6haqyu-images`. Author-Model: Claude Opus 5.6.

## Goal

Every picture in the audited list either says what it shows or is marked as decoration (WCAG 2.1 AA
1.1.1). With no `alt` at all, a screen reader may read the picture's file address aloud.

## What each picture says now

| Picture | `alt` |
|---|---|
| Spinner, icon, person, goal, word or skin tone with its own words beside it | empty, so it is skipped |
| Person in Masquerade, Remote Modeling, Download Log and a lesson, where the name is missing or appears only in some states | their user name |
| Badge on a user's goals | "Badge Awarded!" or "Badge In Progress": the sparkle was the only sign that it is earned |
| Badge link on the dashboard and in the header | the badge's name. Its "Great Job!" text is `display: none` at that size, so the picture is the link's whole name |
| Button Stash symbol | empty, or the button's label when the button hides its label |
| Button Stash spinner | "Loading..." |
| Current profile picture | "Current Picture" |
| New picture for a button | the search word it came from, or "Preview" |
| GIPHY credit, premium symbols logo | "Powered by GIPHY", "PCS Symbols by Tobii Dynavox" |

Three more pictures with the same gap in the same files are fixed too: contacts and connected tools on
the profile page, and the hidden sidebar buttons in Preferences.

## Checked

- `tests/integration/picture-descriptions-test.js` draws the real templates: 13 of 13 fail on develop
  3b38c92, 13 of 13 pass with the change.

## Not covered

- The tool list in Add Tool and the badges on a goal page: fixed in the pull request on mouse-only controls, which edits
  the lines around them.
- Other pictures in the app with no `alt` that the audit did not list.
