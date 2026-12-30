import { modifier } from 'ember-modifier';

/**
 * Keeps the signed-out header's centred links (`.la-topbar-nav`) clear of the logo and the buttons,
 * and swaps them for the menu button when there is no room for them.
 *
 * WHY A MEASUREMENT AND NOT A BREAKPOINT (2026-12-29). The links are positioned over the centre of
 * the bar, so longer translations slid under "Try Free": at 1080px (an iPad held sideways) a tap on
 * Spanish "Acceso básico" opened the sign-up page. English fits at every desktop width, so a wider
 * breakpoint would take its links away for nothing.
 *
 * HOW. Links that clear the logo and the buttons by GAP px stay where app.scss puts them. If not, they
 * move to the middle of the space between the two. If they are wider than that space, the bar (their
 * parent) gets `is-nav-squeezed`, and app.scss hides them and shows the menu button. They are hidden
 * with `visibility`, not `display: none`, so they can still be measured. Both changes are undone before
 * measuring, because the menu button moves the other buttons. Below 1025px the links are
 * `display: none` (the breakpoint's own menu button shows), measure 0, and are left alone.
 *
 * Usage: <div class="la-topbar-nav" {{fit-or-menu}}>…</div>, beside `.app-navbar__nav-header` and
 * `.la-topbar-right`. The tab strips' version is modifiers/fit-or-select.js.
 */
const GAP = 8;

export default modifier(function fitOrMenu(nav) {
  var bar = nav.parentElement;
  var logo = bar.querySelector('.app-navbar__nav-header img');
  var buttons = bar.querySelector('.la-topbar-right');
  if (!logo || !buttons) { return; }
  var reset = function() {
    bar.classList.remove('is-nav-squeezed');
    nav.style.left = '';
  };
  var check = function() {
    reset();
    var links = nav.getBoundingClientRect();
    if (!links.width) { return; }
    var start = logo.getBoundingClientRect().right + GAP;
    var end = buttons.getBoundingClientRect().left - GAP;
    if (links.left >= start && links.right <= end) { return; }
    if (links.width > end - start) {
      bar.classList.add('is-nav-squeezed');
      return;
    }
    var move = (start + end) / 2 - (links.left + links.right) / 2;
    nav.style.left = (parseFloat(window.getComputedStyle(nav).left) + move) + 'px';
  };
  check();
  var observer = null;
  if (typeof ResizeObserver !== 'undefined') {
    observer = new ResizeObserver(check);
    [bar, nav, logo, buttons].forEach(function(el) { observer.observe(el); });
  }
  return function() {
    if (observer) { observer.disconnect(); }
    reset();
  };
});
