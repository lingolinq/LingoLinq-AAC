// The status bar's height in pixels: app.scss's `--safe-top` (env(safe-area-inset-top)), which is non-zero
// only in the installed app and 0 in a browser. A custom property that holds env() reads back as text, so it
// is measured on a throwaway element instead.
export function safe_top_px() {
  return measure('width: 0; height: var(--safe-top, 0px);', 'height');
}

// The notch or cutout side plus the other side of a phone held sideways (`--safe-left` + `--safe-right`);
// on Android these include a side navigation bar. 0 in a browser and upright.
export function safe_sides_px() {
  return measure('height: 0; width: calc(var(--safe-left, 0px) + var(--safe-right, 0px));', 'width');
}

// app.scss's :root `--topbar-height` (68px plus the status bar) in pixels. It holds calc(), which reads back as
// text wherever CSS @property is missing (Safari and the iOS WebView before 16.4), so it is measured too. The
// probe sits in body, which inherits :root's value, not #within_ember's per-layout overrides.
export function topbar_px() {
  return measure('width: 0; height: var(--topbar-height, 0px);', 'height');
}

function measure(size_css, dimension) {
  if(typeof document === 'undefined' || !document.body) { return 0; }
  var probe = document.createElement('div');
  probe.style.cssText = 'position: fixed; top: 0; left: 0; visibility: hidden; pointer-events: none; ' + size_css;
  document.body.appendChild(probe);
  var raw = probe.getBoundingClientRect()[dimension];
  // Side insets are subtracted from the grid's width, so round them up: Android's are often fractional
  // (device pixels over the pixel ratio), and rounding down would leave the grid a sliver too wide.
  var px = (dimension === 'width' ? Math.ceil(raw) : Math.round(raw)) || 0;
  document.body.removeChild(probe);
  return px;
}
