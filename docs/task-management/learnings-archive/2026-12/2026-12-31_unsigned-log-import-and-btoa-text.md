**An error naming the wrong cause can hide a failed download: Manual Log Session failed as "unrecognized type unspecified" because its unsigned fetch got the bucket's 403 page.**

- The signed-reads lesson was applied reader by reader, and `Exporter.process_log` was still unsigned. When grepping for unsigned bucket reads, include `SafeHttp.get(...).body`, not only `Typhoeus.get` and `OBF::Utils.get_url`.
- A downstream parse error ("unrecognized type", "invalid JSON", a zip error) after a fetch usually means the body was an error page. Check the status first.
- `btoa` is not a text encoder: it throws above U+00FF and sends U+0080 to U+00FF as Latin-1 bytes. For a text upload, use `new Blob([string], {type})`, which is UTF-8. Test with an accented letter and a curly apostrophe, because a fix that only stops the throw still fails the first.
- Cite `lib/exporter.rb` `process_log` and `app/frontend/tests/unit/models/log-generate-obf-test.js`.
