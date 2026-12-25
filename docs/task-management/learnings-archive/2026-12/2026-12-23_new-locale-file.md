**A new UI language starts as a one-line file, and the merge step then rewrites every other locale.**
Nothing creates a locale file. Write `public/locales/<lang>.json` holding only `"=== LOCALE: <lang> =======": ""`, run
`ruby i18n_generator.rb --merge`, and every string arrives as `*** English`. The same run also regenerates `en.json`
and adds missing strings to every existing language, so restore those files and add any key the committed `en.json`
still has. Then list the language in `locales_translated` and `locales_localized`: three complete files sat unpickable
because that list is written by hand. See `spec/lib/ui_language_picker_spec.rb`.
