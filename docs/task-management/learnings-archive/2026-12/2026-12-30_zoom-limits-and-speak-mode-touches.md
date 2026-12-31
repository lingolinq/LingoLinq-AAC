# Page zoom can't be allowed until Speak Mode lets two-finger touches through

In Speak Mode `utils/raw_events.js` (`eat_events`) cancels `touchstart` on every board page except the Modern one. The
viewport tag's zoom limit hides the side effect: without it, someone who zooms in on Android and then opens a Basic board
can neither pan nor zoom out. Adding the limit back when that page opens does not help. In Chromium 159 emulating a Pixel 7,
a limit that is there at load works, and one added later is ignored. Fix the touch handling first, on a real device, then
remove the limit.

A live region must be on the page before its message arrives. A box drawn together with its message is not announced.
