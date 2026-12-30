import Component from '@ember/component';
import { computed, observer } from '@ember/object';
import { next, run, scheduleOnce } from '@ember/runloop';

/**
 * Drop-in replacement that preserves the existing bound-select API
 * (content / selection / action / select_class / select_id / prompt /
 * divider items) but renders a modern <button> trigger + <ul> listbox
 * instead of a native <select>. This eliminates Bootstrap-styled
 * <select>s across the project in one place — every existing
 * {{bound-select ...}} usage automatically picks up the new look,
 * and the open dropdown is a real DOM list (not a browser-rendered
 * native popup), so it can be fully styled.
 *
 * Supports dividers: items with `divider: true` start a new section
 * with an optional `label` rendered above the following items.
 */
export default Component.extend({
  tagName: 'span',
  content: null,
  selection: null,
  prompt: null,
  action: function() {},

  // Aliases for the bound-select-style attribute names used across
  // the codebase. We forward these to the rendered button.
  select_class: '',
  select_id: '',

  // Used by some callers to display a slimmer trigger in tight UI.
  short: false,
  searchable: false,
  search_placeholder: null,
  // Opt-in grid listbox (register month/year). Do NOT name this `layout` —
  // Ember classic uses `layout` for the compiled template.
  grid: false,
  gridColumns: 3,
  /* Opt-in PAGING (registration year picker). Opt-in rather than automatic because every
     other BoundSelect in the app shares this component and most of their lists are short
     enough that paging would be pure clutter.

     This replaced scroll-by-pixels, which was broken two ways at once. Sticky controls
     INSIDE a scrollport have content slide underneath them, so whole rows of years were
     unreadable at rest; and the pixel step was larger than the un-occluded band, so a row
     was skipped on every click -- 2014-2011 could not be reached at all. Neither is
     fixable by tuning the step, because content always slides under a sticky element. A
     page renders only what fits, so there is no scrollport and nothing can hide. */
  paged: false,
  /* 12 = three rows of the 4-column year grid, which is exactly the band that was legible
     before, so the first page still reads 2026..2015. */
  pageSize: 12,
  _page: 0,
  /* Opt-in MEASURED placement (registration month/year). Those sit near the bottom of
     their step, so a downward panel runs past the fold and the page has to be scrolled to
     see the whole thing. Opt-in for the same reason as above: ~200 other dropdowns open
     downward correctly and must not start moving.

     Measured rather than always-up: flipping unconditionally just trades a clipped bottom
     for a clipped top on a short viewport. */
  auto_flip: false,
  /* The measured answer, recomputed each time the list opens. Never set by a caller. */
  _flipped: false,

  isOpen: false,
  searchQuery: '',

  /** Explicit label set when user chooses an option; ensures trigger updates even if parent re-render overwrites selection. */
  _chosenLabel: null,

  selectableContent: computed('content', function() {
    const content = this.get('content') || [];
    return content.filter(function(c) { return !c.divider; });
  }),

  selectedItem: computed('content', 'selection', 'selectableContent', function() {
    const list = this.get('selectableContent') || [];
    const sel = this.get('selection');
    if (sel == null || sel === '') { return null; }
    return list.find(function(c) { return c.id === sel || String(c.id) === String(sel); }) || null;
  }),

  triggerLabel: computed('_chosenLabel', 'selectedItem', 'prompt', function() {
    const chosen = this.get('_chosenLabel');
    if (chosen != null && chosen !== '') { return chosen; }
    const item = this.get('selectedItem');
    if (item && item.name != null) { return item.name; }
    return this.get('prompt') || '- Select -';
  }),

  showPlaceholder: computed('selectedItem', '_chosenLabel', function() {
    return !this.get('selectedItem') && (this.get('_chosenLabel') == null || this.get('_chosenLabel') === '');
  }),

  isGrid: computed('grid', function() {
    return !!this.get('grid');
  }),

  gridColsClass: computed('grid', 'gridColumns', function() {
    if(!this.get('grid')) { return ''; }
    return 'bound-select--cols-' + this._gridColumnCount();
  }),

  /** Build a render-friendly content list that includes divider rows
   *  (rendered as <li class="bound-select__divider">). Each divider
   *  item gets an internal _isDivider flag so the template can branch
   *  cleanly. Grid mode drops empty-id placeholders so month/year
   *  cells are the real values only. */
  renderContent: computed('content', 'searchable', 'searchQuery', 'grid', function() {
    const content = this.get('content') || [];
    const searchable = this.get('searchable');
    const query = searchable ? (this.get('searchQuery') || '').toLowerCase().trim() : '';
    const grid = !!this.get('grid');
    return content.map(function(c) {
      if (c && c.divider) {
        return { _isDivider: true, label: c.label || '' };
      }
      return c;
    }).filter(function(c) {
      if (grid && c && !c._isDivider && (c.id === '' || c.id == null)) { return false; }
      if (!query) { return true; }
      if (!c || c._isDivider) { return false; }
      return (c.name || '').toLowerCase().indexOf(query) !== -1 ||
        String(c.id || '').toLowerCase().indexOf(query) !== -1;
    });
  }),

  _pageSize() {
    var n = parseInt(this.get('pageSize'), 10);
    return (!n || n < 1) ? 12 : n;
  },

  /* What the template renders. The whole filtered list when not paged, so the ~200
     existing callers are untouched. */
  pagedContent: computed('renderContent', 'paged', 'pageSize', '_page', function() {
    var all = this.get('renderContent') || [];
    if(!this.get('paged')) { return all; }
    var size = this._pageSize();
    var start = this.get('_page') * size;
    return all.slice(start, start + size);
  }),

  pageCount: computed('renderContent', 'paged', 'pageSize', function() {
    if(!this.get('paged')) { return 1; }
    var total = (this.get('renderContent') || []).length;
    return Math.max(1, Math.ceil(total / this._pageSize()));
  }),

  hasPrevPage: computed('_page', 'paged', function() {
    return !!this.get('paged') && this.get('_page') > 0;
  }),

  hasNextPage: computed('_page', 'pageCount', 'paged', function() {
    return !!this.get('paged') && this.get('_page') < this.get('pageCount') - 1;
  }),

  /* A filtered list is a different list, so a page number carried over from the old one is
     meaningless -- it would show a search's third page as its first result. */
  _resetPageOnSearch: observer('searchQuery', function() {
    if(this.get('paged') && this.get('_page') !== 0) { this.set('_page', 0); }
  }),

  /* Open on the page holding the current selection, so a stored year is on screen rather
     than several pages away with nothing indicating which way to go. */
  _pageForSelection() {
    if(!this.get('paged')) { return 0; }
    var all = this.get('renderContent') || [];
    var sel = this.get('selection');
    if(sel == null || sel === '') { return 0; }
    var i = all.findIndex(function(c) { return c && String(c.id) === String(sel); });
    if(i < 0) { return 0; }
    return Math.floor(i / this._pageSize());
  },

  close() {
    this.set('isOpen', false);
    this.set('searchQuery', '');
    /* Cleared on close so the next open measures where the trigger is THEN. The page may
       have scrolled, or the viewport resized, since the last time it was open. */
    this.set('_flipped', false);
    this.set('_page', 0);
  },

  _clickOutside: null,

  didInsertElement() {
    this._super(...arguments);
    const self = this;
    const handler = function(ev) {
      const root = self.element && self.element.querySelector('.bound-select');
      if (root && ev.target && root.contains(ev.target)) { return; }
      if (self.get('isOpen')) {
        run(() => self.close());
      }
    };
    this.set('_clickOutside', handler);
    next(() => {
      document.addEventListener('click', handler, true);
    });
  },

  willDestroyElement() {
    const handler = this.get('_clickOutside');
    if (handler) {
      document.removeEventListener('click', handler, true);
    }
    this._super(...arguments);
  },

  /** Focus the active option when the dropdown opens. See
   *  docs/styling-recurring-problems.md #11 for context. */
  _focusInitialControl() {
    if (!this.element) { return; }
    const list = this.element.querySelector('.bound-select__list');
    if (!list) { return; }
    const search = list.querySelector('.bound-select__search-input');
    if (search && typeof search.focus === 'function') {
      this._focusWithoutScrolling(search);
      return;
    }
    const selected = list.querySelector('.bound-select__option--selected');
    const target = selected || list.querySelector('.bound-select__option');
    if (target && typeof target.focus === 'function') { this._focusWithoutScrolling(target); }
  },

  /** Return focus to the trigger so Tab nav resumes from the dropdown. */
  _focusTrigger() {
    if (!this.element) { return; }
    const trigger = this.element.querySelector('.bound-select__trigger');
    if (trigger && typeof trigger.focus === 'function') { this._focusWithoutScrolling(trigger); }
  },

  _focusWithoutScrolling(element) {
    try {
      element.focus({ preventScroll: true });
    } catch (e) {
      element.focus();
    }
  },

  /* Should the panel open upward?
     Pure arithmetic, so the rule can be pinned without a stylesheet or a real layout --
     `#ember-testing` applies a transform, which would make any assertion built on real
     rects measure the harness as much as the component.

     Prefers DOWN, and flips only when down cannot show the WHOLE panel and up has more
     room. The second condition is what stops a short viewport trading a clipped bottom for
     a clipped top. */
  _shouldFlip(triggerTop, triggerBottom, need, viewportHeight, gap) {
    const g = (gap == null) ? 6 : gap;
    const below = viewportHeight - triggerBottom - g;
    const above = triggerTop - g;
    if (need <= below) { return false; }
    return above > below;
  },

  /* How much room the panel COULD want, not how much it currently occupies.
     The max-height cap wins when there is one, for two reasons: it answers the question
     actually being asked ("would the page have to scroll to see all of it"), and it makes
     the month and year pickers agree — both grid listboxes share one 360px cap, so a row
     of them flips together instead of splitting apart at some viewport heights. */
  _panelSpaceNeeded(maxHeightCss, contentHeight) {
    const cap = parseFloat(maxHeightCss);
    if (!isNaN(cap) && cap > 0) { return cap; }
    return contentHeight;
  },

  /* Read the live geometry and record the decision. Runs in afterRender, so the list
     exists to be measured; setting `_flipped` there re-renders within the same runloop
     flush, before the browser paints, so the panel does not visibly jump. */
  _measurePlacement() {
    if (!this.get('auto_flip')) { return; }
    if (!this.element) { return; }
    const list = this.element.querySelector('.bound-select__list');
    const trigger = this.element.querySelector('.bound-select__trigger');
    if (!list || !trigger) { return; }
    const rect = trigger.getBoundingClientRect();
    const need = this._panelSpaceNeeded(window.getComputedStyle(list).maxHeight, list.scrollHeight);
    this.set('_flipped', this._shouldFlip(rect.top, rect.bottom, need, window.innerHeight));
  },

  _gridColumnCount() {
    var cols = parseInt(this.get('gridColumns'), 10);
    if(!cols || cols < 2) { return 3; }
    return cols;
  },

  /** Next option index for a grid listbox. Horizontal keys move one
   *  cell; vertical keys move by column count and wrap in-column. */
  _gridNextIndex(current, key, columns, length) {
    if(length <= 0) { return 0; }
    var i = current;
    if(i < 0 || i >= length) { i = 0; }
    var cols = columns > 0 ? columns : 3;
    if(key === 'ArrowRight') { return i < length - 1 ? i + 1 : 0; }
    if(key === 'ArrowLeft') { return i > 0 ? i - 1 : length - 1; }
    if(key === 'ArrowDown') {
      var down = i + cols;
      if(down < length) { return down; }
      return i % cols;
    }
    if(key === 'ArrowUp') {
      var up = i - cols;
      if(up >= 0) { return up; }
      var col = i % cols;
      return col + Math.floor((length - 1 - col) / cols) * cols;
    }
    return i;
  },

  actions: {
    stopPropagation(ev) {
      if (ev && ev.stopPropagation) { ev.stopPropagation(); }
    },
    toggle(ev) {
      if (ev && ev.stopPropagation) { ev.stopPropagation(); }
      // In a modal, one physical click reaches this toggle TWICE (raw_events
      // synthesizes a pass-through click for Ember-5 co-located modal components,
      // and the browser's own native click fires too), which would open the
      // dropdown then instantly re-close it. Collapse a duplicate toggle from the
      // same gesture. Scoped to the toggle only, so it never affects choose/close.
      var now = (window.performance && performance.now) ? performance.now() : Date.now();
      if (this._lastToggleAt != null && (now - this._lastToggleAt) < 250) { return; }
      this._lastToggleAt = now;
      this.toggleProperty('isOpen');
      if (this.get('isOpen')) {
        const self = this;
        this.set('_page', this._pageForSelection());
        scheduleOnce('afterRender', this, function() {
          self._measurePlacement();
          self._focusInitialControl();
        });
      }
    },
    choose(item, ev) {
      if (ev && ev.stopPropagation) { ev.stopPropagation(); }
      if (!item || item._isDivider || item.disabled) { return; }
      const id = item.id;
      const name = (item && item.name) != null ? item.name : '';
      const callback = this.get('action');
      const self = this;
      run(() => {
        self.setProperties({ _chosenLabel: name, _chosenId: id }); // _chosenId: see didUpdateAttrs
        self.set('selection', id);
        self.set('searchQuery', '');
        if (typeof callback === 'function') {
          callback(id);
        }
      });
      scheduleOnce('afterRender', this, function() {
        self.close();
        self._focusTrigger();
      });
    },
    /** Move one page. A switch or eye-gaze user has no wheel and cannot drag a scrollbar,
     *  so a long list needs hit targets to move through it.
     *
     *  Whole pages, never pixels: the boundary here is the same value the template slices
     *  on, so the first item of the next page is BY CONSTRUCTION the one after the last
     *  item of this page. That is the property the pixel version could not hold. */
    page_move(direction) {
      const pages = this.get('pageCount');
      const at = this.get('_page');
      const next = (direction === 'prev') ? at - 1 : at + 1;
      if(next < 0 || next > pages - 1) { return; }
      this.set('_page', next);
    },
    /** Arrow/Enter/Escape navigation on a focused option. */
    option_keydown(item, ev) {
      if (!ev || !ev.key) { return; }
      const key = ev.key;
      const isGrid = !!this.get('grid');
      const navKeys = isGrid
        ? ['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight', 'Home', 'End']
        : ['ArrowDown', 'ArrowUp', 'Home', 'End'];
      if (navKeys.indexOf(key) !== -1) {
        ev.preventDefault();
        const target = ev.target;
        const list = target ? target.closest('.bound-select__list') : null;
        if (!list) { return; }
        const items = Array.from(list.querySelectorAll('.bound-select__option:not(.bound-select__option--disabled)'));
        const i = items.indexOf(target);
        let next = i;
        if (isGrid && (key === 'ArrowDown' || key === 'ArrowUp' || key === 'ArrowLeft' || key === 'ArrowRight')) {
          next = this._gridNextIndex(i, key, this._gridColumnCount(), items.length);
        } else if (key === 'ArrowDown') { next = i < items.length - 1 ? i + 1 : 0; }
        else if (key === 'ArrowUp') { next = i > 0 ? i - 1 : items.length - 1; }
        else if (key === 'Home')    { next = 0; }
        else if (key === 'End')     { next = items.length - 1; }
        const tgt = items[next];
        if (tgt && typeof tgt.focus === 'function') { tgt.focus(); }
      } else if (key === 'Enter' || key === ' ' || key === 'Spacebar') {
        ev.preventDefault();
        this.send('choose', item, ev);
      } else if (key === 'Escape') {
        ev.preventDefault();
        this.close();
        this._focusTrigger();
      }
    },
    list_keydown(ev) {
      if (!ev || !ev.key) { return; }
      if (ev.key === 'Escape') {
        ev.preventDefault();
        this.close();
        this._focusTrigger();
      }
    },
    /** Keyboard on the search input. Letter keys must NOT preventDefault
     *  (that is what made "Search languages..." untypeable: the <ul>
     *  keydown used to go through ctrlAction, which always preventDefaults).
     *  ArrowDown / Enter / Escape match modern-select. */
    search_keydown(ev) {
      if (ev && ev.stopPropagation) { ev.stopPropagation(); }
      if (!ev || !ev.key) { return; }
      const key = ev.key;
      if (key === 'ArrowDown') {
        ev.preventDefault();
        if (!this.element) { return; }
        const first = this.element.querySelector('.bound-select__option:not(.bound-select__option--disabled)');
        if (first && typeof first.focus === 'function') { this._focusWithoutScrolling(first); }
      } else if (key === 'Enter') {
        ev.preventDefault();
        if (!this.element) { return; }
        const first = this.element.querySelector('.bound-select__option:not(.bound-select__option--disabled)');
        if (first) { first.click(); }
      } else if (key === 'Escape') {
        ev.preventDefault();
        this.close();
        this._focusTrigger();
      }
    }
  },

  init() {
    this._super(...arguments);
    var self = this;
    // List/search keydown must NOT go through ctrlAction: that helper always
    // calls preventDefault(), which blocks typing in the search input.
    // Assigned in init (not didInsertElement) so {{on}} binds a real function.
    this.onListKeydown = function(ev) {
      self.send('list_keydown', ev);
    };
    this.onSearchKeydown = function(ev) {
      self.send('search_keydown', ev);
    };
    // Stable handlers (same pattern as modern-select). The old ctrlAction
    // helper called preventDefault then *dropped* the event before send(),
    // so toggle/choose never got stopPropagation — clicks bubbled into
    // modal-dialog / form parents and could immediately undo the open.
    this.ctrlAction = function(actionName) {
      var bound = Array.prototype.slice.call(arguments, 1);
      return function() {
        var args = bound.concat(Array.prototype.slice.call(arguments));
        var evt = args[args.length - 1];
        if (evt && typeof evt.preventDefault === 'function' && (evt.type || evt.target)) {
          if (evt.preventDefault) { evt.preventDefault(); }
          if (evt.stopPropagation) { evt.stopPropagation(); }
          // Keep the event on the args list so actions like toggle/choose
          // can also stopPropagation defensively.
        }
        self.send.apply(self, [actionName].concat(args));
      };
    };
    this.ctrlActionNoBubble = function(actionName) {
      var bound = Array.prototype.slice.call(arguments, 1);
      return function(event) {
        if (event && event.stopPropagation) { event.stopPropagation(); }
        if (event && event.preventDefault) { event.preventDefault(); }
        self.send.apply(self, [actionName].concat(bound));
      };
    };
    this.ctrlActionEventValue = function(actionName, targetProp) {
      return function(event) {
        var value = event && event.target ? event.target[targetProp] : undefined;
        self.send(actionName, value);
      };
    };
  },

  /* The value `_chosenLabel` was picked for (set with it in `choose`). Kept here, after the lint-baselined lines. */
  _chosenId: null,

  /* The remembered label is for a page whose selection does not follow the pick. When the page passes a selection
     other than the pick (Contact's Clear, a filter cleared by another), it is the page's choice now: forget the label
     so the trigger shows the selection, or the prompt when there is none (2026-12-16). When the page keeps the pick the
     label stays: it is the only way an option whose id is '' or null ("All devices", "[ Select User ]") is shown, since
     selectedItem treats those as no selection. */
  didUpdateAttrs() {
    this._super(...arguments);
    if (this.get('_chosenLabel') == null) { return; }
    const asText = function(v) { return v == null ? '' : String(v); }; // null and '' both mean "no value" ('[ Select User ]' is id null)
    if (asText(this.get('selection')) !== asText(this.get('_chosenId'))) {
      this.setProperties({ _chosenLabel: null, _chosenId: null });
    }
  },

  /* THE LISTBOX HAS A NAME (#1684, 2026-12-29). axe `aria-input-field-name` fails an unnamed listbox. The name is the
     picker's `@aria_label`, or else the text of the page's `<label for={{select_id}}>` (which already names the trigger
     button). Read when the list opens, so a label rendered after the picker still counts. Added at the end so the
     .eslint-todo rows above stay put. */
  listboxLabel: computed('aria_label', 'select_id', 'isOpen', function() {
    var own = this.get('aria_label');
    if (own) { return own; }
    var id = this.get('select_id');
    if (!id || !this.get('isOpen') || typeof document === 'undefined') { return null; }
    var label = document.querySelector('label[for="' + String(id).replace(/["\\]/g, '\\$&') + '"]');
    var text = label ? label.textContent.replace(/\s+/g, ' ').trim() : '';
    return text || null;
  }),

  /* With `@aria_label` and no `<label for>`, the trigger's name is "<label>, <current choice or prompt>", as ModernSelect
     does (`aria-label` on a button replaces its text, so the value has to be in it). With no `@aria_label` the
     attribute is left off and the label or the button's text names it, as before. */
  accessibleName: computed('aria_label', 'triggerLabel', function() {
    var label = this.get('aria_label');
    if (!label) { return null; }
    var value = this.get('triggerLabel');
    return value ? label + ', ' + value : label;
  }),

  /* The status region speaks only when a search emptied the list; an empty list with no search shows its message. */
  showNoMatchStatus: computed('searchQuery', 'renderContent.length', function() {
    return !!this.get('searchQuery') && !this.get('renderContent.length');
  }),
});
