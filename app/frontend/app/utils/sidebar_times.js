// Times for a sidebar board's "Highlight at Certain Times of Day" setting.
// The server stores them as [[start, end], ...] in 24-hour "HH:MM" (app/models/user.rb,
// User.sidebar_time) and the sidebar compares them with the clock (app/services/app-state.js).
// This reads the same forms the server reads: 24-hour time, or 1-12 with am/pm written as
// "pm", "PM", "p.m", "p. m." and the like. A translated am/pm (es "p.m", fr "PM") used to be
// stored 12 hours early, so the dialog now shows and keeps 24-hour time only. Any other trailing
// word (older versions added the locale's am/pm, e.g. es "soy") is ignored, as the server does.
const TIME = /^(\d{1,2})(?:[:.](\d{2}))?(?::[\d.]+)?\s*(?:([ap])\.?\s*m\.?|[^\d\s:.].*)?$/i;

// "15:00", "3pm", "3:00 p. m." -> "15:00"; anything else -> null.
export function parse_time(text) {
  if (text === null || text === undefined) { return null; }
  const match = String(text).trim().match(TIME);
  if (!match) { return null; }
  let hour = parseInt(match[1], 10);
  const minute = match[2] ? parseInt(match[2], 10) : 0;
  const half = match[3] && match[3].toLowerCase();
  if (minute > 59) { return null; }
  if (half) {
    if (hour < 1 || hour > 12) { return null; }
    if (half === 'a' && hour === 12) { hour = 0; }
    if (half === 'p' && hour < 12) { hour = hour + 12; }
  } else if (hour > 23) {
    return null;
  }
  return (hour < 10 ? '0' : '') + hour + ':' + (minute < 10 ? '0' : '') + minute;
}

// The stored pairs, or the text of the times box ("09:00-10:30;13:15-14:00"), -> 24-hour pairs.
// A block that cannot be read is left out.
export function parse_times(value) {
  let blocks = value || [];
  if (typeof blocks === 'string') {
    blocks = blocks.split(/;/).map(function(block) { return block.split(/-/); });
  }
  if (!Array.isArray(blocks)) { return []; }
  const res = [];
  blocks.forEach(function(parts) {
    if (!Array.isArray(parts) || parts.length !== 2) { return; }
    const start = parse_time(parts[0]);
    const end = parse_time(parts[1]);
    if (start && end) { res.push([start, end]); }
  });
  return res;
}

// 24-hour pairs -> the text of the times box.
export function display_times(pairs) {
  return pairs.map(function(pair) { return pair.join('-'); }).join(';');
}
