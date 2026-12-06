// The status bar's height in pixels: app.scss's `--safe-top` (env(safe-area-inset-top)), which is non-zero
// only in the installed app and 0 in a browser. A custom property that holds env() reads back as text, so it
// is measured on a throwaway element instead.
export function safe_top_px() {
  if(typeof document === 'undefined' || !document.body) { return 0; }
  var probe = document.createElement('div');
  probe.style.cssText = 'position: fixed; top: 0; left: 0; width: 0; visibility: hidden; pointer-events: none; height: var(--safe-top, 0px);';
  document.body.appendChild(probe);
  var px = Math.round(probe.getBoundingClientRect().height) || 0;
  document.body.removeChild(probe);
  return px;
}
