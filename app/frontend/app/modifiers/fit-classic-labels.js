import { modifier } from 'ember-modifier';
import labelFit from '../utils/label_fit';

/**
 * Shrinks a Basic board label that does not fit its button, so the whole word shows
 * (utils/label_fit.js#applyClassic). Labels that fit keep the board's text size.
 *
 * WHY A MODIFIER ON THE CONTAINER. The buttons inside the Basic board are drawn by several
 * renderers: the template, the cached `fast_html` string, and the speak-mode builder
 * (edit_manager / models/board.js), which replace the buttons without going through one
 * place. So this watches the container: it fits on insert, whenever buttons are added or a
 * label's text changes, when the board's own class changes (the text-size classes such as
 * `text_small` live there), on resize, and when a web font finishes loading (OpenDyslexic and
 * Architects Daughter are downloaded, so a first fit can measure the fallback font). It does not
 * watch `style`, so its own font-size writes do not retrigger it, and button-level class changes
 * (a press) are ignored. Fits are coalesced to one per animation frame.
 *
 * The highlighted-button clone (services/app-state.js highlight_selected_button) is appended to
 * this container and removed a few seconds later, so each opt-in highlight runs a fit. That is
 * deliberate on append: the clone carries its button's fitted size but shows the override label
 * (e.g. "went" for "go"), which the fit corrects.
 *
 * Usage: <div class={{this.display_class}} {{fit-classic-labels}}> … buttons … </div>
 */
export default modifier(function fitClassicLabels(element) {
  var frame = null;
  var schedule = function() {
    if(frame) { return; }
    frame = window.requestAnimationFrame(function() {
      frame = null;
      labelFit.applyClassic(element);
    });
  };
  var observer = new window.MutationObserver(function(mutations) {
    for(var i = 0; i < mutations.length; i++) {
      if(mutations[i].type !== 'attributes' || mutations[i].target === element) { schedule(); return; }
    }
  });
  observer.observe(element, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['class'] });
  window.addEventListener('resize', schedule);
  var fonts = document.fonts;
  if(fonts && fonts.addEventListener) { fonts.addEventListener('loadingdone', schedule); }
  schedule();

  return function() {
    observer.disconnect();
    window.removeEventListener('resize', schedule);
    if(fonts && fonts.removeEventListener) { fonts.removeEventListener('loadingdone', schedule); }
    if(frame) { window.cancelAnimationFrame(frame); frame = null; }
  };
});
