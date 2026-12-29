/**
Copyright 2021, OpenAAC
Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:
The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.
THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
**/

import EmberObject from '@ember/object';
import {
  later as runLater,
  cancel as runCancel
} from '@ember/runloop';
import { set as emberSet, get as emberGet } from '@ember/object';
// import $ from 'jquery';
import editManager from './edit_manager';
import modal from './modal';
import capabilities from './capabilities';
import i18n from './i18n';
import speecher from './speecher';
import buttonTracker from './raw_events';
import frame_listener from './frame_listener';

class JShim {
  constructor(arg) {
    this.elements = [];
    this._filterVisible = false;
    if (arg) {
      if (typeof arg === 'string') {
        var sel = arg;
        var filterVis = false;
        if (sel.indexOf(':visible') !== -1) {
          sel = sel.replace(/:visible/g, function() { filterVis = true; return ''; });
          sel = sel.split(',').map(function(s) { return s.trim(); }).filter(function(s) { return s; }).join(',');
          if (!sel) { sel = '*'; }
        }
        this.elements = Array.from(document.querySelectorAll(sel));
        if (filterVis) {
          this.elements = this.elements.filter(function(el) { return scanner.is_visible(el); });
        }
      } else if (arg instanceof Element || arg === window || arg === document) {
        this.elements = [arg];
      } else if (Array.isArray(arg)) {
        this.elements = arg;
      } else if (arg instanceof JShim) {
        this.elements = arg.elements;
      } else if (arg instanceof NodeList) {
        this.elements = Array.from(arg);
      }
    }
    this.length = this.elements.length;
    for(let i=0; i<this.elements.length; i++) {
      this[i] = this.elements[i];
    }
  }
  each(cb) {
    this.elements.forEach((el, idx) => cb.call(el, idx, el));
    return this;
  }
  find(sel) {
    // Handle jQuery :visible pseudo-selector by stripping it and filtering in JS
    var filterVisible = false;
    var cleanSel = sel.replace(/:visible/g, function() { filterVisible = true; return ''; });
    // Clean up empty selectors from stripping (e.g. "button:visible" becomes "button")
    cleanSel = cleanSel.split(',').map(function(s) { return s.trim(); }).filter(function(s) { return s; }).join(',');
    if(!cleanSel) { cleanSel = '*'; }
    let res = [];
    this.elements.forEach(el => {
      if(el.querySelectorAll) {
        res = res.concat(Array.from(el.querySelectorAll(cleanSel)));
      }
    });
    if(filterVisible) {
      res = res.filter(function(el) { return scanner.is_visible(el); });
    }
    return new JShim(res);
  }
  attr(name, val) {
    if (val === undefined) {
      return this.elements[0] && this.elements[0].getAttribute && this.elements[0].getAttribute(name);
    }
    this.elements.forEach(el => el.setAttribute && el.setAttribute(name, val));
    return this;
  }
  text(val) {
    if (val === undefined) {
      return this.elements[0] ? this.elements[0].innerText || this.elements[0].textContent : "";
    }
    this.elements.forEach(el => el.innerText = val);
    return this;
  }
  hasClass(cls) {
    return this.elements.some(el => el.classList && el.classList.contains(cls));
  }
  closest(sel) {
    let res = [];
    this.elements.forEach(el => {
      if (el.closest) {
        let f = el.closest(sel);
        if(f) res.push(f);
      }
    });
    return new JShim(res);
  }
  add(other) {
    let combined = this.elements.concat(other instanceof JShim ? other.elements : (Array.isArray(other) ? other : [other]));
    return new JShim(combined);
  }
  css(props) {
    this.elements.forEach(el => {
      if(el.style) {
        for(let k in props) el.style[k] = props[k];
      }
    });
    return this;
  }
  val(v) {
    if(v === undefined) return this.elements[0] ? this.elements[0].value : undefined;
    this.elements.forEach(el => el.value = v);
    return this;
  }
  select() {
    this.elements.forEach(el => el.select && el.select());
    return this;
  }
  focus() {
    this.elements.forEach(el => el.focus && el.focus());
    return this;
  }
  offset() {
    if(!this.elements[0]) return {top:0, left:0};
    let rect = this.elements[0].getBoundingClientRect();
    return {
      top: rect.top + window.scrollY,
      left: rect.left + window.scrollX
    };
  }
  outerWidth() {
    return this.elements[0] ? this.elements[0].offsetWidth : 0;
  }
  outerHeight() {
    return this.elements[0] ? this.elements[0].offsetHeight : 0;
  }
  remove() {
    this.elements.forEach(el => el.parentNode && el.parentNode.removeChild(el));
  }
  on(evt, handler) {
    this.elements.forEach(el => el.addEventListener(evt, handler));
    return this;
  }
  off(evt, handler) {
    this.elements.forEach(el => el.removeEventListener(evt, handler));
    return this;
  }
}

var scanner = EmberObject.extend({
  setup: function(controller) {
    this.controller = controller;
    this.appState = controller.get('appState');
    frame_listener.setup(controller);
  },
  find_elem: function(search) {
    return new JShim(search);
  },
  make_elem: function(tag, opts) {
    var el = document.createElement(tag.replace(/[<>\/]/g, ''));
    if(opts) {
      for(var key in opts) {
        if(key === 'id') el.id = opts[key];
        else if(key === 'type') el.type = opts[key];
        else el.setAttribute(key, opts[key]);
      }
    }
    return new JShim(el);
  },
  start: function(options) {
    if(scanner.actively_scanning()) {
      return;
    }
    scanner.current_element = null;
    scanner.ref = Math.random();
    // #speak is in the <header> on board-alt and is the sentence row on board-detail, which renders
    // it in every mode, so speak mode is checked as well: check_scanning starts scanning only there,
    // and every resume (a modal closing, a board re-arm) would otherwise rescan in default or edit mode.
    if(scanner.find_elem("#speak").length === 0) {
      scanner.stop();
      return;
    }
    if(!this.get('appState.speak_mode') || !this.get('appState.currentUser.preferences.device.scanning')) {
      scanner.stop();
      return;
    }
    var rows = [];
    options = scene_scan_options(options || this.last_options, modal.is_open('activity-viewer'));
    if(!options) { return; }

    scanner.started = (new Date()).getTime();
    this.last_options = options;
    options.scan_mode = options.scan_mode || "row";
    options.interval = options.interval || 1000;
    options.auto_start = options.auto_start || false;
    options.all_elements = [];

    var highlight_type = emberGet(modal.highlight_settings || {}, 'highlight_type');
    var highlight2_type = emberGet(modal.highlight2_settings || {}, 'highlight_type');
    var scannable_targets = modal.scannable_targets();
    if(scannable_targets.length > 0) {
      rows = [];
      rows.reload = function() {
        var elem = (scanner.current_element || {}).dom || [];
        while(rows.length > 0) { rows.pop();}
        modal.scannable_targets().forEach(function(item) {
          var $item = scanner.find_elem(item);
          rows.push({
            dom: $item,
            label: ($item.attr('rel') || $item.text()).replace(/^\s*/, '').replace(/\s*$/, '')
          });
        })
        scanner.find_elem(".modal-content .close").each(function() {
          var $item = scanner.find_elem(this);
          rows.push({
            dom: $item,
            label: i18n.t('close', "Close")
          });
        });
        var item = rows.find(function(i) { return scanner.same_elements(i.dom, elem);});
        var idx = rows.indexOf(item);
        if(item && idx != -1) {
          scanner.element_index = idx;
        }
      };
      rows.reload();
    } else if((modal.is_open() && !modal.is_open('highlight') && !modal.is_open('highlight-secondary')) || highlight_type == 'button_search' || highlight2_type == 'button_search') {
      return;
    } else if(options && options.scan_mode == 'axes') {
    } else {
      var row = {};
      if(!options.skip_header) {
        // On board-detail, #speak is the sentence-row div itself (not inside
        // the application <header>). When that's the case, scan the sentence
        // row as the header row and intentionally skip the global app header
        // (#identity menu, etc.) so the off-screen app header is not included.
        var $speakElem = scanner.find_elem("#speak");
        var isBoardDetailSpeak = $speakElem.length > 0 && $speakElem.hasClass('md-board-detail-sentence-row');

        row = {
          children: [],
          dom: isBoardDetailSpeak ? $speakElem : scanner.find_elem("header"),
          header: true,
          label: i18n.t('header', "Header")
        };
        scanner.find_elem("#speak").find("button:visible,#button_list,a.btn").each(function() {
          var id_labels = {
            'home_button': i18n.t('home', "Home"),
            'back_button': i18n.t('back', "Back"),
            'button_list': i18n.t('speak', "Speak"),
            'speak_options': i18n.t('speak_options_upper', "Speak Options"),
            'backspace_button': i18n.t('backspace', "Backspace"),
            'clear_button': i18n.t('clear', "Clear")
          };
          var $elem = scanner.find_elem(this);
          /* Fall back to the ACCESSIBLE NAME, then to visible text. `id_labels` only knows
             the six legacy ids, and on board-detail most of this row carries no id at all —
             Home, Back, Back-to-picker, the modeling toggles and every word-prediction tile
             are identified by aria-label alone (templates/user/board-detail.hbs:619+). They
             were therefore scanned with label "", and next_element speaks
             `vocalization || label`, so an auditory-scanning user heard SILENCE on each of
             them and had to count steps. The id_labels lookup stays first so the six named
             buttons keep their existing wording verbatim. */
          var label = id_labels[$elem.attr('id')] || $elem.attr('aria-label') || $elem.text() || "";
          row.children.push({
            dom: $elem,
            label: label
          });
        });

        // Only include the application-header #identity menu on non-board-detail
        // pages. On board-detail, the global app header is intentionally skipped.
        if(!isBoardDetailSpeak) {
          var menu = {
            dom: scanner.find_elem("#identity a.btn"),
            label: i18n.t('menu', "Menu"),
            children: [],
            reload_children: function() {
              var res = [];
              scanner.find_elem("#identity .dropdown-menu a:visible").each(function() {
                var $option = scanner.find_elem(this);
                res.push({
                  dom: $option,
                  label: $option.text()
                });
              });
              return res;
            }
          };


          menu.children = menu.reload_children();
          row.children.push(menu);
        }

        rows.push(row);
      }

      /* Sidebar entries sit beside the board and outside the header controls.
       * Collect the visible sidebar with its own children so the switch user
       * can select any entry using the same groups as the sentence bar.
       * Build the group from the rendered sidebar, since panes can be hidden.
       * Empty sidebars offer no scan stop. */
      var sidebarRow = scan_sidebar_row();
      if(sidebarRow) { rows.push(sidebarRow); }
      if(scanner.find_elem("#word_suggestions").length) {
        var row = {
          children: [],
          dom: scanner.find_elem("#word_suggestions"),
          header: true,
          label: i18n.t('suggestions', "Suggestions"),
          reload_children: function() {
            var res = [];
            scanner.find_elem("#word_suggestions").find(".suggestion").each(function() {
              var $elem = scanner.find_elem(this);
              res.push({
                dom: $elem,
                label: $elem.text()
              });
            });
            return res;
          }
        };
        row.children = row.reload_children();

        rows.push(row);
      }

      /* Board-detail's word-prediction RAIL is a SIBLING of #speak — it sits beside the
         board grid, not inside the sentence row — so neither the header row's
         "#speak button:visible" sweep nor the #word_suggestions block above (that id
         exists only in the classic board UI) reaches it. With the default `side_rail`
         placement that left a scanning user unable to select a prediction at all.
         Scanned as its own row here, between the header and the board, mirroring how
         the classic suggestions row is built.

         `:visible` is load-bearing, not defensive: the rail is `display:none` at
         >1024px in the `auto` placement (the in-bar group is used there instead, and
         that one IS inside #speak), and a display:none control is still in the DOM —
         without the filter the scanner would stop on an invisible row. The rail is also
         mounted whenever word prediction is on, including while it holds no words, so
         the row is only pushed when it actually has children to scan. */
      /* Guarded rather than `.length` straight off the call: find_elem is a seam the
         scanner specs stub, and some of those stubs answer only the selectors they know
         about and return undefined for everything else. A new selector must not take
         the whole of start() down with it. */
      /* BOTH out-of-#speak placements, built the same way. `side_rail` puts the panel beside
         the board; `below_bar` puts it under the speak bar, inside the board's own block. The
         third placement, `speak_bar`, needs nothing here — it lives inside #speak and the
         header sweep above already reaches it. Only one of the three is ever visible, so at
         most one row is pushed; `:visible` is what decides which. */
      var prediction_panel_selectors = [".md-board-detail-prediction-rail:visible",
                                        ".md-board-detail-prediction-below:visible"];
      prediction_panel_selectors.forEach(function(panel_selector) {
        var $panel = scanner.find_elem(panel_selector);
        if(!$panel || !$panel.length) { return; }
        var prediction_row = {
          children: [],
          dom: $panel,
          header: true,
          label: i18n.t('suggestions', "Suggestions"),
          reload_children: function() {
            var res = [];
            var $current = scanner.find_elem(panel_selector);
            if($current && $current.find) {
              $current.find(".md-board-detail-sentence-bar__prediction").each(function() {
                var $elem = scanner.find_elem(this);
                res.push({
                  dom: $elem,
                  label: $elem.text()
                });
              });
            }
            return res;
          }
        };
        prediction_row.children = prediction_row.reload_children();
        if(prediction_row.children.length > 0) {
          rows.push(prediction_row);
        }
      });
      var content = scanner.scan_content();

      if(options.scan_mode == 'row' || options.scan_mode == 'button') {
        for(var idx = 0; idx < content.rows; idx++) {
          row = {
            children: [],
            dom: scanner.find_elem(),
            label: i18n.t('row_n', "Row %{n}", {n: (idx + 1)})
          };
          for(var jdx = 0; jdx < content.columns; jdx++) {
            var $button = content.order[idx][jdx];
            if($button.length) {
              row.dom = row.dom.add($button);
              row.children.push({
                dom: $button,
                label: $button.label,
                sound: $button.sound
              });
            }
          }
          if(row.children.length > 0) {
            if(row.children.length == 1) {
              row = row.children[0];
            }
            rows.push(row);
          }
        }
        if(rows.length == 1) {
          rows = rows[0].children;
        }
      } else if(options.scan_mode == 'column') {
        for(var idx = 0; idx < content.columns; idx++) {
          var column = {
            children: [],
            dom: scanner.find_elem(),
            label: i18n.t('column_n', "Column %{n}", {n: (idx + 1)})
          };
          for(var jdx = 0; jdx < content.rows; jdx++) {
            var $button = content.order[jdx][idx];
            if($button.length) {
              column.dom = column.dom.add($button);
              column.children.push({
                dom: $button,
                label: $button.label,
                sound: $button.sound
              });
            }
          }
          if(column.children.length > 0) {
            if(column.children.length == 1) {
              column = column.children[0];
            }
            rows.push(column);
          }
        }
        if(rows.length == 1) {
          rows = rows[0].children;
        }
      } else if(options.scan_mode == 'region') {
        var rows_per_chunk = options.rows_per_chunk;
        var columns_per_chunk = options.columns_per_chunk;
        var sub_scan = options.sub_scan_mode || 'horizontal';
        var vertical_chunks = Math.min(content.rows, options.vertical_chunks || Math.ceil(content.rows / (rows_per_chunk || 3)));
        var horizontal_chunks = Math.min(content.columns, options.horizontal_chunks || Math.ceil(content.columns / (columns_per_chunk || 3)));
        if(!rows_per_chunk || (rows_per_chunk < content.rows / vertical_chunks)) {
          rows_per_chunk = Math.max(Math.floor(content.rows / vertical_chunks), 1);
        }
        var leftover_rows = Math.max(content.rows - (rows_per_chunk * vertical_chunks), 0);
        if(!columns_per_chunk || (columns_per_chunk < content.columns / horizontal_chunks)) {
          columns_per_chunk = Math.max(Math.floor(content.columns / horizontal_chunks), 1);
        }
        var leftover_columns = Math.max(content.columns - (columns_per_chunk * horizontal_chunks), 0);
        var always_slice = true;
        if(sub_scan == 'vertical' || always_slice) {
          for(var idx = 0; idx < horizontal_chunks; idx++) {
            for(var jdx = 0; jdx < vertical_chunks; jdx++) {
              var chunk = {
                children: [],
                dom: scanner.find_elem(),
                label: i18n.t('region_n', "Region %{n}", {n: ((idx * vertical_chunks) + jdx + 1)})
              };
              var n_columns = columns_per_chunk;
              if(idx == horizontal_chunks - 1) { n_columns = n_columns + leftover_columns; }
              var n_rows = rows_per_chunk;
              if(jdx == vertical_chunks - 1) { n_rows = n_rows + leftover_rows; }
              for(var kdx = 0; kdx < n_columns; kdx++) {
                for(var ldx = 0; ldx < n_rows; ldx++) {
                  var r = content.order[(jdx * rows_per_chunk) + ldx];
                  if(r) {
                    var elem = r[(idx * columns_per_chunk) + kdx];
                    if(elem) {
                      var $button = elem;
                      if($button.length) {
                        chunk.dom = chunk.dom.add($button);
                        chunk.children.push({
                          dom: $button,
                          label: $button.label,
                          sound: $button.sound
                        });
                      }
                    }
                  }
                }
              }
              if(chunk.children.length > 0) {
                if(chunk.children.length == 1) {
                  chunk = chunk.children[0];
                }
                rows.push(chunk);
              }
            }
          }
        } else {
          for(var idx = 0; idx < vertical_chunks; idx++) {
            for(var jdx = 0; jdx < horizontal_chunks; jdx++) {
              var chunk = {
                children: [],
                dom: scanner.find_elem(),
                label: i18n.t('region_n', "Region %{n}", {n: ((idx * horizontal_chunks) + jdx + 1)})
              };
              for(var kdx = 0; kdx < rows_per_chunk; kdx++) {
                for(var ldx = 0; ldx < columns_per_chunk; ldx++) {
                  var r = content.order[(idx * rows_per_chunk) + kdx];
                  if(r) {
                    var elem = r[(jdx * columns_per_chunk) + ldx];
                    if(elem) {
                      var $button = elem;
                      if($button.length) {
                        var label = $button.label || "";
                        chunk.dom = chunk.dom.add($button);
                        chunk.children.push({
                          dom: $button,
                          label: $button.label,
                          sound: $button.sound
                        });
                      }
                    }
                  }
                }
              }
              if(chunk.children.length > 0) {
                if(chunk.children.length == 1) {
                  chunk = chunk.children[0];
                }
                rows.push(chunk);
              }
            }
          }
        }
        if(rows.length == 1) {
          rows = rows[0].children;
        }
      }
      if(options.scan_mode == 'button') {
        var new_rows = [];
        rows.forEach(function(row) {
          if(row.children && !row.header) {
            row.children.forEach(function(elem) {
              new_rows.push(elem);
            });
          } else {
            new_rows.push(row);
          }
        });
        rows = new_rows;
      }
    }
    this.scan_elements(rows, options);
  },
  scan_content: function() {
    if(frame_listener.visible()) {
      var res = {};
      res.rows = 1;
      var items = frame_listener.active_targets() || [];
      res.columns = items.length;
      res.order = [];
      res.order[0] = [];
      items.forEach(function(item, idx) {
        var $elem = scanner.find_elem(item.dom);
        $elem.label = item.target.prompt || i18n.t('target_n', "target %{n}", {n: idx + 1});
        res.order[0].push($elem);
      });
      return res;
    } else {
      var grid = editManager.controller && editManager.controller.get('model.grid');
      if(!grid) { return { rows: 0, columns: 0, order: [] }; }
      var res = {};
      res.rows = grid.rows;
      res.columns = grid.columns;
      res.order = [];
      // Buttons may be Ember objects (board-alt: editManager.Button) or plain
      // JS objects (board-detail speak mode: _make_btn). Read properties via
      // a helper that supports both forms so scan_content doesn't throw.
      var _read = function(obj, key) {
        if(!obj) { return null; }
        if(obj.get && typeof obj.get === 'function') { return obj.get(key); }
        return obj[key];
      };
      for(var idx = 0; idx < grid.order.length; idx++) {
        res.order[idx] = [];
        for(var jdx = 0; jdx < grid.order[idx].length; jdx++) {
          var $button = scanner.find_elem(".button[data-id='" + grid.order[idx][jdx] + "']:not(.hidden_button):not(.clone)");
          var button = editManager.find_button(grid.order[idx][jdx]);
          $button.label = (button && (_read(button, 'label') || _read(button, 'vocalization'))) || "";
          $button.sound = (button && _read(button, 'sound')) || null;
          res.order[idx][jdx] = $button;
        }
      }
      return res;
    }
  },
  reset: function(partial) {
    runCancel(scanner.interval);
    scanner.interval = null;
    scanner.reset_until = null;
    modal.close_highlight();
    scanner.scan_axes('clear');
    scanner.scanning_distances = {x: 0, y: 0};
    if(partial !== true) {
      scanner.start();
      scanner.listen_for_input();
    }
  },
  stop: function()  {
    runCancel(scanner.interval);
    scanner.interval = null;
    scanner.scanning = false;
    scanner.current_element = null;
    this.keyboard_tried_to_show = false;
    this.last_options = null;
    modal.close_highlight();
    // Also remove any leftover highlight/scanning CSS from the DOM
    document.querySelectorAll('.highlight').forEach(function(el) { el.remove(); });
    document.querySelectorAll('.scanning_highlight').forEach(function(el) { el.classList.remove('scanning_highlight'); });
    scanner.scan_axes('clear');
    scanner.scanning_distances = {x: 0, y: 0};
  },
  /* Is the element actually RENDERED? The single definition of that question for the whole
     scanning/prediction feature — the JShim `:visible` filter above and
     board-detail.js#_prediction_panel_targeted all route through here. It previously existed as
     three separate copies, and the controller's copy silently disagreed with these two: it had no
     visibility test at all, so a `display:none` placement still counted as "targeted". */
  is_visible: function(el) {
    if(!el || el.nodeType !== 1) { return false; }
    return el.offsetParent !== null || el.offsetWidth > 0 || el.offsetHeight > 0;
  },
  actively_scanning: function() {
    return scanner.interval && scanner.current_element && document.body.contains(scanner.current_element.dom[0])
  },
  same_elements: function(a, b) {
    if(!a || !b || a.length != b.length) {
      return false;
    }
    for(var idx = 0; idx < a.length; idx++) {
      if(!a[idx] || !b[idx] || !a[idx].dom || !b[idx].dom || a[idx].dom[0] != b[idx].dom[0]) {
        return false;
      }
      if(a.children || b.children) {
        if(!a.children || !b.children || a.children.length != b.children.length) {
          return false;
        }
        if(!scanner.compare_elements(a.children, b.children)) {
          return false;
        }
      }
    }
    return true;
  },
  scan_elements: function(elements, options) {
    scanner.scanning = true;
    scanner.element_index = null;
    scanner.element_index_advanced = !!options.auto_start;
    if(!scanner.scanning_distances) {
      scanner.scanning_distances = {x: 0, y: 0};
    }
    var retry = false;
    if(scanner.interval && scanner.same_elements(elements, this.elements)) {
      retry = true;
    }
    if(!retry) {
      this.elements = elements;
    }
    this.options = options;
    if(options && options.auto_start) {
      if(options && options.auto_scan) {
        this.element_index = 0;
      }
      this.next_element(retry);
    }
  },
  pick: function(ref) {
    /* A STOPPED scanner is inert. stop() (:598) leaves scanner.elements, element_index and
       options intact, and the switch surface gates on the `scanning_enabled` PREFERENCE
       rather than on this flag (raw_events.js:675) — so a press behind an open modal reaches
       here with scanning false and would re-highlight and re-arm auto-select over a board the
       user cannot see. escape() guards only its level-up BRANCH, because a cancel press must
       still fall through to stop()'s cleanup; these two have no such duty, so they return.
       `scanning` has exactly two writers (false at :598, true at :641), and step scanning
       (auto_start false) keeps it TRUE — scan_elements sets it before the auto_start branch —
       so no legitimate switch action is blocked. */
    if(!scanner.scanning) { return; }
    var elem = scanner.current_element;
    if(scanner.options && scanner.options.scan_mode != 'axes') {
      if(!elem && scanner.options && !scanner.options.auto_start) {
        scanner.next();
        return;
      }
      if(!elem) { return; }
      var now = (new Date()).getTime();
      if(scanner.ignore_until && now < scanner.ignore_until) { return; }
    }

    var track = buttonTracker.track_selection({
      event_type: 'click',
      selection_type: 'scanner',
      distance: scanner.scanning_distances,
      elem: elem
    });
    if(ref != 'auto' && modal.is_open()) {
      modal.cancel_auto_close();
    }
    scanner.scanning_distances = {x: 0, y: 0};
    if(!track || !track.proceed) { return; }

    if(scanner.options && scanner.options.scan_mode == 'axes') {
      // progress to next scanning mode, or trigger select event at the coords
      scanner.scan_axes('next');
    } else {
      if(!elem.higher_level && elem.children && elem.children.length == 1) {
        elem = elem.children[0];
      }

      if(elem.dom && elem.dom.hasClass('integration_target')) {
        frame_listener.trigger_target_event(elem.dom[0], 'scanselect', 'select');
      }

      if(elem.higher_level) {
        scanner.level_up(elem);
      } else if(elem.children) {
        if(elem.dom && elem.dom.hasClass('btn') && elem.dom.closest("#identity").length > 0) {
          var e = new CustomEvent( "click", { bubbles: true, cancelable: true } );
          e.pass_through = true;
          e.switch_activated = true;
          scanner.find_elem(elem.dom)[0].dispatchEvent(e);
          setTimeout(function() {
            scanner.find_elem("#home_button").focus().select();
          }, 100);
        }    
        scanner.load_children(elem, scanner.elements, scanner.element_index);
      } else if(elem.dom) {
        scanner.pick_elem(elem.dom);
      }
    }
  },
  level_up: function(elem, advance) {
    scanner.elements = elem.higher_level;
    scanner.element_index = elem.higher_level_index;
    /* `advance`: the level we are returning FROM had nothing left to scan, so putting the
       highlight back on the row that just failed to open is a closed loop. With
       scanning_auto_select the row is re-picked every interval, re-levels-up to itself, and the
       user NEVER REACHES THE BOARD — the only exit is the cancel switch, which stops scanning
       outright. This is not specific to the prediction rail: origin/staging pushes the classic
       #word_suggestions row with no children guard and board-alt renders it with visible
       "Loading word suggestions..." text, so the same trap ships there today, at two ticks per
       cycle instead of one.

       Deliberately NOT scanner.next(): that re-enters next_element synchronously (its recovery
       can call back into load_children), and its ignore_until/reset_until debounce guards can
       return early with scanner.interval already null — leaving no highlight and no armed
       timer, i.e. scanning silently stopped. That is a worse outcome than the loop. */
    if(advance) {
      scanner.element_index = scanner.element_index + 1;
      if(scanner.element_index >= scanner.elements.length) { scanner.element_index = 0; }
      scanner.element_index_advanced = true;
    }
    runCancel(scanner.interval);
    scanner.interval = runLater(function() {
      scanner.next_element();
    });
  },
  // Escape handler. On board-detail, when the user has drilled into the
  // sentence-row's children, escape should level back up to row scanning
  // instead of stopping entirely. On board-alt (and at the top level),
  // escape stops scanning as before.
  escape: function() {
    var els = scanner.elements;
    if(els && els.length) {
      // Find the trailing parent stub appended by load_children — its
      // `higher_level` array points back to the previous level.
      var parent = els[els.length - 1];
      /* REVERTED to an explicit allow-list. Generalising this to "any level with a
         higher_level" was tried and backed out, because it cost switch users more than the
         inconsistency it fixed:

         1. stop() does NOT clear scanner.elements, and modal.open calls scanner.stop() for
            every non-scannable modal. With the general rule, a cancel press behind an open
            modal ran level_up -> next_element and RESUMED scanning on the board underneath —
            scanner.scanning still false — so with scanning_auto_select a button the user
            could not see could be picked. The allow-list has the same hole, but for two
            levels rather than all eight.
         2. level_up puts the highlight back on the row just escaped, and next_element
            re-arms auto-select. So for an auto-select user, escape -> re-drill -> escape ->
            re-drill: stopping needed two presses inside ONE scan interval, which is exactly
            what a long interval exists to avoid. Previously one press from a board row hit
            stop(), terminal and guaranteed.

         The inconsistency is real and still here — of roughly eight drill-in levels, these
         two level up and the rest stop — but it is a coherence problem, while the above are
         "the switch user cannot reliably quit" problems. Fixing it properly needs a
         scanning-state guard and auto-select suppression, both of which want their own tests;
         it is not a drive-by. See LEARNINGS. */
      /* `scanner.scanning` FIRST. stop() (:598) nulls interval/scanning/current_element but
         leaves scanner.elements and element_index, and every non-scannable modal calls it
         (services/modal.js:115, utils/modal.js:126/188). The switch surface gates on the
         `scanning_enabled` PREFERENCE, not on this flag (raw_events.js:675), so a cancel
         press still arrives here with scanning false — and levelling up from a stale level
         re-highlights and re-arms auto-select underneath the open modal, activating a button
         the user cannot see. Guarding the BRANCH rather than the function is deliberate: a
         cancel press while stopped must still fall through to stop() below, which re-runs
         modal.close_highlight() and sweeps stray .highlight nodes (:602-605). That
         cancel-always-cleans-up guarantee is what a top-of-function return would delete.
         `scanning` has exactly two writers — false at :598, true at :641 — so it is false
         only before the first start() or after a stop(), and no legitimate switch action
         occurs in either window. */
      if(scanner.scanning && parent && parent.higher_level && parent.higher_level.length && parent.dom && parent.dom.hasClass &&
         (parent.dom.hasClass('md-board-detail-sentence-row') ||
          parent.dom.hasClass('md-board-detail-prediction-rail') ||
          parent.dom.hasClass('md-board-detail-prediction-below'))) {
        scanner.level_up(parent);
        return;
      }
    }
    scanner.stop();
  },
  pick_elem: function(dom) {
    var $closest = scanner.find_elem(dom).closest('.button,.integration_target,.button_list,.btn,a,.speak_menu_button,.md-speak-menu__btn,.md-speak-menu__bottom-btn');
    if($closest.length > 0) { dom = $closest; }
    scanner.element_index = 0;
    scanner.element_index_advanced = false;
    scanner.last_spoken_elem = null;
    var reset_now = true;

    /* `id` is REQUIRED to take this branch, because the id IS the routing: `speakmenuselect`
       is only handled by <ButtonListener> (components/button-listener.js:64), and
       `button_event` dispatches on `e.button_id`. An element with no id dispatches an event
       that nothing can route -- and in speak-menu.hbs the <ButtonListener> regions are lines
       22-52 and 56-299 while the bottom bar opens at :430, so FOURTEEN scannable controls
       sat outside every listener with no id and had their press silently swallowed. Among
       them `set_speak_mode_user` and `pick_speak_mode_user` -- switching which communicator
       you speak as -- which a switch user could not reach at all.
       Without an id they now fall to the generic pass-through click at the end of this
       chain, which is the same path `.md-speak-menu__phrase-page-btn` already takes and the
       same precedent raw_events.js:1712 uses on the pointer path. Verified before changing:
       ZERO id-less elements matching these classes sit INSIDE a listener, so nothing that
       routes correctly today is affected.
       ORDER MATTERS: the class tests come FIRST so `attr` is only called on an element that
       already matched. Putting the id test first evaluates `attr` on EVERY scanned element,
       which throws for any dom shape that lacks it -- it broke the frame_listener case, whose
       stub defines `hasClass` and not `attr`, and which the old condition never reached
       because the class tests short-circuited. */
    if(dom && (dom.hasClass('speak_menu_button') || dom.hasClass('md-speak-menu__btn') || dom.hasClass('md-speak-menu__bottom-btn')) && dom.attr('id')) {
      var e = new CustomEvent( 'speakmenuselect', { bubbles: true, cancelable: true } );
      e.button_id = dom.attr('id');
      dom[0].dispatchEvent(e);
    } else if(dom.hasClass('button') && dom.attr('data-id')) {
      var id = dom.attr('data-id');
      var button = editManager.find_button(id);
      var appState = scanner.appState || (window.LingoLinq && window.LingoLinq.appState);
      var appController = appState && appState.controller;
      var board = editManager.controller && editManager.controller.get('model');
      // If the button links to another board, don't resume scanning
      // until the board jump has completed; otherwise reset immediately.
      reset_now = !(button && (button.load_board || button.url || (button.get && (button.get('load_board') || button.get('url')))));
      // board-alt path: button is an Ember Button with .get() — use the
      // application controller's activateButton (this is the working flow).
      if(appController && appController.activateButton && button && button.get && board) {
        appController.activateButton(button, {board: board, trigger_source: 'switch'});
      } else if(editManager.controller && typeof editManager.controller.send === 'function') {
        // board-detail path: ordered_buttons in speak mode are plain JS
        // objects (no .get()), so activateButton would fail. Delegate to the
        // route controller's buttonSelect action which handles speak-mode
        // activation correctly for board-detail.
        editManager.controller.send('buttonSelect', id, {trigger_source: 'switch'});
      }
    } else if(dom.hasClass('integration_target')) {
      frame_listener.trigger_target(dom[0]);
    } else if(dom.hasClass('button_list')) {
      fire_select(dom[0]); // native, so {{on "select"}} hears it; JShim.select() did nothing on an <a> (utils/select_event.js)
    } else {
      // debugger
      var e = new CustomEvent( "click", { bubbles: true, cancelable: true } );
      e.pass_through = true;
      scanner.find_elem(dom)[0].dispatchEvent(e);
    }
    // Clear scanner internal state but DO NOT destroy the highlight DOM/outlet —
    // modal.highlight in the next next_element call will reposition the existing
    // highlight controller's model. If we destroy the outlet here, the controller
    // object reference is preserved but its view is gone, so model updates render
    // nothing and scanning visually fails to resume.
    runCancel(scanner.interval);
    scanner.interval = null;
    scanner.current_element = null;
    scanner.element_index = null;
    scanner.scanning_distances = {x: 0, y: 0};

    var cutoff = reset_now ? 0 : Math.max(scanner.options.interval, 500); var restart_for = scanner.get('appState');
    runLater(scanner_restart_for(restart_for), cutoff);
    // scanner_restart_for (end of this file): skips the restart once the app that scanned is gone.

  },
  hide_input: function(force) {
    if(window.Keyboard && window.Keyboard.hide && this.get('appState.speak_mode') && scanner.scanning) {
      if(this.find_elem("#hidden_input:focus").length > 0 || (window.Keyboard && window.Keyboard.isVisible) || force) {
        // window.Keyboard.hide();
        window.Keyboard.hideFormAccessoryBar(true, function() { });
        capabilities.toggle_keyboard_accessory(false);
      }
    }
  },
  generate_input: function(reset) {
    var type = capabilities.system == 'iOS' ? 'text' : 'checkbox';
    type = 'checkbox'; // WKWebView handles checkbox input now (without showing the keyboard!)

    // when in whole-screen-as-switch mode, don't bother listening for key events
    if(buttonTracker.left_screen_action || buttonTracker.right_screen_action) {
      type = 'checkbox';
    }

    var $elem = this.make_elem("<input/>", {type: type, id: 'hidden_input', autocomplete: 'off', autocorrect: 'off', autocapitalize: 'off', spellcheck: 'off'});
    $elem.css({position: 'absolute', left: '-1000px', top: '0px'});
    if(reset) {
      $elem.val("");
      runLater(function() {
        $elem.val("");
      }, 500);
    }
    $elem[0].addEventListener('beforeinput', function(event) {
      event.target.prior_val = $elem.val();
    });
    $elem[0].addEventListener('input', function(event) {
      // check the text box (are single key strokes getting added?)
      // and send :complete if it's replacing keystrokes,
      // or :predict if it's auto-suggest not autocomplete
      // TODO: add support for compositionStart and compositionEnd
      // (you may need to start showing the input box explicitly when the native keyboard is up)
      // https://developer.mozilla.org/en-US/docs/Web/API/Element/compositionend_event
      var action = null;
      if(false && event.data && event.data != ' ') { //&& buttonTracker.last_key != event.data) {
        // TODO: replace this nonsense with a text
        // field and "add"/"cancel" buttons, maybe in a modal
        if(event.inputType == 'insertCompositionText') {
          // replace last word (Android uses this to start new word or append to string)
        } else if(event.inputType == 'insertReplacementText') {
          // replace via autocomplete
        } else if(event.inputType == 'insertText' || event.inputType == 'insertFromPaste') {
          // add to string (Android uses this for text prediction)
        } else {
          console.error("Unrecognized input type", event.inputType, event);
        }
        
        var prior = event.target.prior_val || "";
        var last_word = prior.split(/\s+/).pop();
        var prior_minus_last = prior.replace(last_word + "$", "");
        var current = $elem.val();
        action = null;
        if(prior_minus_last + event.data == current) {
          // TODO: Android sends a bunch of autocomplete
          // events for what are really just normal key
          // events... can we catch and repair?
          // YES, adding one key will more often
          // be a keyboard event than a completion
          // so go ahead and assume that
          action = ":complete";
        } else if(prior.length > current.length) {
          // TODO: backspace, can be accomplished
          // by :complete maybe? but what if it
          // goes farther than the last word?
          action = ":backspace";
        } else if(prior + (prior.length > 0 ? " " : "") + event.data == current) {
          if(event.data.length > 1) { // unicode, I know
            action = ":predict";
          } else {
            action = "+" + event.data;
          }
        } else {
          // NOT PLUS
          action = "+" + event.data;
        }
        if(action && action.match(/^\+/) && event.data && event.data.length > 1) {
          action = ':predict';
        }
        // var existing = $elem.val();
        // var action = (existing == '' || existing.match(/\s$/)) ? ':predict' : ':complete';
        if(buttonTracker.check('keyboard_listen') && action) {
          console.log("autocomplete", event.inputType, event.data);
          // add autocomplete to the sentence box
          scanner.get('appState').activate_button({}, {
            label: event.data,
            vocalization: action,
            completion: (action == ':complete' || action == ':predict') ? event.data : null,
            prevent_return: true,
            button_id: null,
            source: 'keyboard',
            board: {id: 'external_keyboard', key: 'core/external_keyboard'},
            type: 'speak'
          });
        }
      } else if(event.data && event.data != ' ' && buttonTracker.last_key != event.data) {
        var existing = $elem.val();
        var action = (existing == '' || existing.match(/\s$/)) ? ':predict' : ':complete';
        if(buttonTracker.check('keyboard_listen')) {
          console.log("autocomplete", event.data);
          // add autocomplete to the sentence box
          scanner.get('appState').activate_button({}, {
            label: event.data,
            vocalization: action,
            completion: event.data,
            prevent_return: true,
            button_id: null,
            source: 'keyboard',
            board: {id: 'external_keyboard', key: 'core/external_keyboard'},
            type: 'speak'
          });
        }
      } else if(event.data && event.data.length > 1) {
        console.log('NO COMPLETE', event.data, $elem.val(), buttonTracker.last_key);
      }
    });
    document.body.appendChild($elem[0]);
    return $elem;
  },
  listen_for_input: function(reset) {
    // Listens for bluetooth/external keyboard events. On iOS we only get those when
    // focused on a form element like a text box, which is actually lame and makes
    // things extra complicated.

    var $elem = this.find_elem("#hidden_input");

    // Initialize the hidden element, including 
    if($elem.length === 0) {
      $elem = scanner.generate_input(reset);
    }
    if($elem[0])  {
      // Native keyboard preference still requires
      // a text box for autocomplete
      $elem[0].type = (buttonTracker.native_keyboard && capabilities.system == 'iOS') ? 'text' : 'checkbox';
    }
    // Draw focus to the correct element (iOS is really stingy w/ key events)
    // unless we already tried and it popped up the virtual keyboard
    if(this.find_elem("#hidden_input:focus").length === 0 && !this.keyboard_tried_to_show && !(window.Keyboard && window.Keyboard.isVisible)) {
      if(buttonTracker.native_keyboard) {
        if(window.Keyboard && window.Keyboard.hide) {
          window.Keyboard.hideFormAccessoryBar(false, function() { });
          capabilities.toggle_keyboard_accessory(true);
        }
        $elem.attr({
          autocomplete: 'on',
          autocorrect: 'on',
        });
      } else {
        if(window.Keyboard && window.Keyboard.hide) {
          window.Keyboard.hideFormAccessoryBar(true, function() { });
          capabilities.toggle_keyboard_accessory(false);
        }
        $elem.attr({
          autocomplete: 'off',
          autocorrect: 'off',
        });
      }
      $elem.select().focus();
      window.scrollTo(0, 0);
    }
    // DO NOT hide_input in this method, as it is used by 
    // :native-keyboard action now
//    scanner.hide_input();
  },
  native_keyboard: function() {
    if(!window.Keyboard) { return; }
    var prior_keyboard_listen = buttonTracker.keyboard_listen;
    buttonTracker.keyboard_listen = true;
    buttonTracker.native_keyboard = true;
    var listener = function() {
      window.removeEventListener('keyboardDidHide', listener);
      buttonTracker.keyboard_listen = prior_keyboard_listen;
      buttonTracker.native_keyboard = false;
    };
    window.addEventListener('keyboardDidHide', listener)
    scanner.listen_for_input(true);
    runLater(function() {
      if(window.Keyboard && window.Keyboard.hide) {
        window.Keyboard.hideFormAccessoryBar(false, function() { });
        capabilities.toggle_keyboard_accessory(true);
        window.Keyboard.show();
      }
    });
  },
  axes_advance: function() {
    var do_continue = false;
    var rate = 100 / 3 / 60;
    if(scanner.options.sweep == 'quick') {
      rate = 100 / 2 / 60;
    } else if(scanner.options.sweep == 'speedy') {
      rate = 100 / 1 / 60;
    } else if(scanner.options.sweep == 'slow') {
      rate = 100 / 5 / 60;
    } else if(scanner.options.sweep == 'really_slow') {
      rate = 100 / 8 / 60;
    }

    if(scanner.axes.x == 'scanning-forward' || scanner.axes.x == 'scanning-backward') {
      var x = parseFloat(scanner.axes.vertical.style.left) || 0;
      if(scanner.axes.vertical.style.left == '-1000px') { x = 0; }
      if(scanner.axes.x.match(/forward/)) {
        x = x + rate;
      } else {
        x = x - rate;
      }
      if(x >= 100) {
        x = 100;
        scanner.axes.x = 'scanning-backward';
      } else if(x <= 0) {
        x = 0;
        scanner.axes.x = 'scanning-forward';
      }
      scanner.scanning_distances.x = scanner.scanning_distances.x + rate;
      scanner.axes.vertical.style.left = x + 'vw';
      do_continue = true;
    }
    if(scanner.axes.y == 'scanning-forward' || scanner.axes.y == 'scanning-backward') {
      var min = 0;
      if(scanner.options.skip_header) {
        /* Scoped to the GLOBAL header, and guarded. A bare `getElementsByTagName('HEADER')[0]`
           takes the first <header> in the document, which on user.board-detail.edit is the
           beta-feedback panel's own header (components/beta-feedback-panel.hbs:2) -- that panel
           mounts at templates/application.hbs:1499, ahead of #content. Measured at 295px against
           a 900px viewport, reading it here walls off the top 32.8% of the screen from the sweep
           instead of 7.8%. Board-detail also renders no <header> at all in its model.error and
           model.integration branches, where the unguarded index read throws and stops scanning.
           Matches the scoping already applied to controllers/highlight.js:137 and
           utils/edit_manager.js:974. */
        var header = document.querySelector('#within_ember > header');
        if(header) {
          min = (header.getBoundingClientRect().height / window.innerHeight) * 100;
        }
      }
      var y = parseFloat(scanner.axes.horizontal.style.top) || min;
      if(scanner.axes.horizontal.style.top == '-1000px') { y = min; }
      if(scanner.axes.y.match(/forward/)) {
        y = y + rate;
      } else {
        y = y - rate;
      }
      if(y >= 100) {
        y = 100;
        scanner.axes.y = 'scanning-backward';
      } else if(y <= min) {
        y = min;
        scanner.axes.y = 'scanning-forward';
      }
      scanner.scanning_distances.y = scanner.scanning_distances.y + rate;
      scanner.axes.horizontal.style.top = y + 'vh';
      do_continue = true;
    }
    if(do_continue) {
      scanner.axes.handling = true;
      window.requestAnimationFrame(scanner.axes_advance);
    } else {
      scanner.axes.handling = false;
    }
  },
  scan_axes: function(action) {
    if(!scanner.axes) {
      var vert = document.createElement('div');
      vert.id = 'scanner_axis_vertical';
      document.body.appendChild(vert);
      var horiz = document.createElement('div');
      horiz.id = 'scanner_axis_horizontal';
      document.body.appendChild(horiz);
      scanner.axes = {
        vertical: vert,
        horizontal: horiz
      };
    }
    if(action == 'start' && (scanner.axes.x || scanner.axes.y) && (!scanner.axes.x || !scanner.axes.y)) {
      // if already on the first type of scanning, ignore any restarts
    } else if(action == 'clear' || action == 'start') {
      // clear both axes
      scanner.axes.vertical.style.left = '-1000px';
      scanner.axes.horizontal.style.top = '-1000px';
      scanner.axes.x = null;
      scanner.axes.y = null;
    }
    if(!scanner.axes.x && !scanner.axes.y && (action == 'start' || action == 'next')) {
      // if neither is visible, go ahead and start one
      if(scanner.options && scanner.options.start_axis == 'y') {
        scanner.axes.y = 'scanning-forward';
        scanner.axes.x = null;
      } else {
        scanner.axes.x = 'scanning-forward';
        scanner.axes.y = null;
      }
      if(!scanner.axes.handling) { scanner.axes_advance(); }
    } else if((scanner.axes.x || scanner.axes.y) && (!scanner.axes.x || !scanner.axes.y) && action == 'next') {
      // if the other axis is visible, lock it in place and start the specified axis
      if(scanner.axes.x) {
        scanner.axes.x = 'fixed';
        scanner.axes.y = 'scanning-forward';
      } else {
        scanner.axes.y = 'fixed';
        scanner.axes.x = 'scanning-forward';
      }
      if(!scanner.axes.handling) { scanner.axes_advance(); }
    } else if(scanner.axes.x && scanner.axes.y && action == 'next') {
      // select what's under the axes
      var rect = scanner.axes.vertical.getBoundingClientRect();
      var x = rect.left + (rect.width / 2);
      rect = scanner.axes.horizontal.getBoundingClientRect();
      var y = rect.top + (rect.height / 2);
      scanner.options.auto_start = true;
      (scanner.last_options || {}).auto_start = true;
      scanner.scan_axes('clear');
      // simulate selection event at the current location
      var target = document.elementFromPoint(x, y);
      scanner.pick_elem(new JShim(target));
      runLater(scanner_reset_for(scanner.get('appState')));
    }
  },
  load_children: function(elem, elements, index) {
    /* Defaults LAST so the level we were handed always wins. I could not construct a path
       where `elem` already carries higher_level (pick short-circuits such elements to
       level_up before reaching here, and the recovery passes the drilled element, not the
       stub) — this is correct-by-construction hygiene, not a fix for an observed bug. */
    var parent = Object.assign({}, elem, {higher_level: elements, higher_level_index: index});
    if(elem.reload_children) {
      elem.children = elem.reload_children();
    }
    /* Normalise before the checks below: a group with no `children` at all reached
       `elem.children.concat(...)` and threw. */
    if(!elem.children) { elem.children = []; }
    /* A group whose children have ALL gone (a word-prediction lookup that came back
       empty, a menu that closed) has nothing left to scan, and building a level that
       holds only the level-up stub strands the user on an empty box.

       This used to self-heal by accident: such a container had usually left the DOM as
       well, so next_element's recovery (`!document.body.contains(elem.dom[0]) ||
       zero-box`) levelled up for us. A container that stays in the LAYOUT while empty —
       which the word-prediction rail now deliberately does, to hold the board's width —
       is attached and has a non-zero box, so that recovery never fires. Go back up here
       instead.

       Scope, stated precisely rather than as "strictly better": the RECOVERY path already
       handled the empty case (it reaches the `elements.length == 1 && higher_level` check
       below and levels up), so the behaviour that actually changes is the `pick` path, where
       the old code left the user on a level holding only its own level-up stub.

       `.length` on higher_level: an empty array is truthy, and level_up would then set
       scanner.elements = [] and next_element would dereference elements[0].dom and die. Both
       real call sites pass a non-empty level, so this is defensive, not a rescue of an
       observed crash.

       Returns true so next_element's recovery can tell we already levelled up and skip its
       own `elements.length == 1` level-up. That check is not currently reachable after this
       branch (this function no longer produces single-stub levels), so the signal is
       belt-and-braces against a future path that does. */
    if(elem.children.length === 0 && parent.higher_level && parent.higher_level.length) {
      scanner.level_up(parent, true);
      return true;
    }
    scanner.elements = elem.children.concat([parent]);
    scanner.elements.reload = elem.children.reload
    scanner.element_index = 0;
    scanner.element_index_advanced = !!parent.higher_level;
    runCancel(scanner.interval);
    scanner.interval = runLater(function() {
      scanner.next_element();
    });
  },
  next: function(reverse) {
    if(!scanner.scanning) { return; }   // see pick() above
    var auto = false;
    if(reverse == 'auto') {
      auto = true;
      reverse = null;
    }
    var now = (new Date()).getTime();
    if(scanner.ignore_until && now < scanner.ignore_until) { console.log("ignoring because too soon"); return; }
    if(scanner.reset_until && now < scanner.reset_until) { 
      var cutoff = Math.min(scanner.options.interval / 2, 500);
      if(scanner.actively_scanning() && scanner.started && now - scanner.started > cutoff) {
        // If scanning already started, and more than a moment ago,
        // then assume this advance call was intentional
      } else {
        // Otherwise treat it as a brand new initiation
        scanner.reset();
        if(scanner.options && !scanner.options.auto_start) {
          runLater(function() { scanner.next(reverse); });
        }
        return; 
      }
    }
    if(!auto && modal.is_open()) {
      modal.cancel_auto_close();
    }
    if(!scanner.element_index_advanced) { scanner.element_index = -1; }
    runCancel(scanner.interval);
    scanner.interval = null;
    scanner.element_index_advanced = true;
    scanner.last_spoken_elem = null;
    if(scanner.options && scanner.options.scan_mode == 'axes') {
      // ignore
    } else {
      scanner.element_index = scanner.element_index + (reverse ? -1 : 1);
      if(scanner.element_index >= scanner.elements.length) {
        scanner.element_index = 0;
      } else if(scanner.element_index < 0) {
        scanner.element_index = scanner.elements.length - 1;
      }
      scanner.next_element();
      if(scanner.options && scanner.options.debounce) {
        scanner.ignore_until = now + scanner.options.debounce;
      }
    }
  },
  prev: function() {
    scanner.next(true);
  },
  /*
   * Bring the scan target into view when it sits in a modal that is actually scrolling.
   *
   * Nothing in this file called scrollIntoView before. Target collection filters on
   * `offsetParent !== null || offsetWidth > 0 || offsetHeight > 0` (see find_elem) and
   * next_element rejects only zero-sized elements — all DISPLAY checks. An element
   * scrolled out of view inside an `overflow: auto` container passes every one of them,
   * so the scanner would highlight a control the user cannot see. For a switch user the
   * highlight is off-screen; for an eye-gaze user driving by dwell the control is simply
   * unreachable, because no modal has any scroll affordance.
   *
   * Scoped deliberately, because this function runs on EVERY scan step on every surface
   * in the app:
   *   - only inside a dialog or a sidebar item list;
   *   - only when an ancestor genuinely scrolls (scrollHeight > clientHeight), i.e. when
   *     "vertical scrolling is in play";
   *   - and it adjusts that container's scrollTop DIRECTLY rather than calling
   *     `el.scrollIntoView()`, which walks every scrollable ancestor including the
   *     document and could move the page out from under a board.
   * A no-op when the target is already fully visible.
   */
  scroll_into_view: function($elems) {
    var el = $elems && $elems[0];
    if(!el || !el.getBoundingClientRect || !el.closest) { return; }
    if(!el.closest('.modal-dialog, .md-board-detail-inline-sidebar__scroll, #sidebar')) { return; }
    var box = null;
    var node = el.parentElement;
    while(node && node !== document.body && node !== document.documentElement) {
      var style = window.getComputedStyle(node);
      var flow = style.overflowY;
      if((flow === 'auto' || flow === 'scroll') && node.scrollHeight > node.clientHeight + 1) {
        box = node;
        break;
      }
      node = node.parentElement;
    }
    if(!box) { return; }
    // A little slack so the scanning ring is not flush against the edge it scrolled to.
    var margin = 8;
    var elem_rect = el.getBoundingClientRect();
    var box_rect = box.getBoundingClientRect();
    if(elem_rect.top < box_rect.top + margin) {
      box.scrollTop -= (box_rect.top + margin) - elem_rect.top;
    } else if(elem_rect.bottom > box_rect.bottom - margin) {
      box.scrollTop += elem_rect.bottom - (box_rect.bottom - margin);
    }
  },
  measure: function($elems) {
    var minX = null, minY = null, maxX = null, maxY = null;
    if(!$elems.each) { $elems = new JShim($elems); }
    $elems.each(function() {
      var $e = new JShim(this);
      var offset = $e.offset();
      var thisMinX = offset.left;
      var thisMinY = offset.top;
      var thisMaxX = offset.left + $e.outerWidth();
      var thisMaxY = offset.top + $e.outerHeight();
      minX = Math.min(minX || thisMinX, thisMinX);
      minY = Math.min(minY || thisMinY, thisMinY);
      maxX = Math.max(maxX || thisMaxX, thisMaxX);
      maxY = Math.max(maxY || thisMaxY, thisMaxY);
    });
    return {top: minY, left: minX, width: maxX - minX, height: maxY - minY};
  },
  next_element: function(retry) {
    if(this.elements.reload) {
      this.elements.reload();
    }
    var elem = this.elements[this.element_index];
    if(scanner.options && scanner.options.scan_mode == 'axes') {
      scanner.scan_axes('start');
      return;
    }
    var prior = {x: 0, y: 0};
    if(scanner.current_element) {
      var bounds = scanner.measure(scanner.current_element.dom);
      prior.x = bounds.left;
      prior.y = bounds.top;
    }
    if(!elem) {
      elem = elem || this.elements[0];
      this.element_index = 0;
      prior = {x: 0, y: 0};
    }
    var elem_bounds = scanner.measure(elem.dom);
    if(!document.body.contains(elem.dom[0]) || (elem_bounds.width == 0 && elem_bounds.height == 0)) {
      var last = this.elements[this.elements.length - 1];
      if(last && last.higher_level) {
        if(last.reload_children) {
          /* If load_children levelled up on its own (children came back empty) we are already
             at the right level — running the single-stub check below would level up again. */
          if(scanner.load_children(last.higher_level[last.higher_level_index], last.higher_level, last.higher_level_index) === true) {
            return;
          }
        } else {
          // if load_children won't work, at least clear empties
          var items = [];
          while(scanner.elements.length > 0) { items.push(scanner.elements.pop()); }
          while(items.length > 0) {
            var item = items.pop();
            var item_bounds = scanner.measure(item.dom);
            if(item.higher_level || item_bounds.width > 0 && item_bounds.height > 0) {
              scanner.elements.push(item);
            } else {
              scanner.element_index--;
            }
          }
        }
        if(scanner.elements.length == 1 && scanner.elements[0].higher_level) {
          scanner.level_up(scanner.elements[0]);
        }
        return;
      }
    }
    scanner.current_element = elem;
    /* Before the highlight is drawn, not after: the highlight is positioned from the
       element's rect, so scrolling afterwards would leave the ring behind. */
    scanner.scroll_into_view(elem.dom);
    var options = scanner.options || {};
    options.prevent_close = true;
    options.overlay = false;
    options.select_anywhere = true;
    options.highlight_type = 'scanning';
    // Only prevent auto-start at the first iteration, after that
    // go ahead and resume whenever it stops
    // options.auto_start = true;
    if(scanner.options && scanner.options.focus_overlay) {
      options.overlay = true;
      options.clear_overlay = false;
    }

    // Don't repeat
    if(!retry) {
      var current_bounds = scanner.measure(elem.dom);
      // We add .25 to the travel score based on the assumption that
      // each scan progression costs some fixed amount of expense,
      // either in waiting or hitting a button to progress
      scanner.scanning_distances.x = scanner.scanning_distances.x + Math.abs(current_bounds.left - prior.x) + 0.25;
      scanner.scanning_distances.y = scanner.scanning_distances.y + Math.abs(current_bounds.top - prior.y) + 0.25;
      if(this.options && this.options.audio && this.last_spoken_elem != elem.dom[0]) {
        this.last_spoken_elem = elem.dom[0];
        var alt_voice = !!(speecher.alternate_voice && speecher.alternate_voice.enabled && speecher.alternate_voice.for_scanning !== false);
        if(elem && elem.sound) {
          speecher.speak_audio(elem.sound, 'text', false, {alternate_voice: alt_voice, interrupt: false});
        } else if(elem && (elem.vocalization || elem.label)) {
          var speak_text = elem.vocalization || elem.label;
          var clean_label = (speak_text || "").replace(/^[\+\:]/, '');
          speecher.speak_text(clean_label, false, {alternate_voice: alt_voice, interrupt: false});
        }
      }
    }
    scanner.listen_for_input();
    if(capabilities.mobile && capabilities.installed_app && scanner.get('appState.speak_mode') && scanner.find_elem("#hidden_input:focus").length === 0 && !scanner.keyboard_tried_to_show && !scanner.get('appState.warned_about_switch')) {
      scanner.get('appState').set('warned_about_switch', true);
      modal.warning(i18n.t('tap_first', "Your switch may not be completely enabled. Tap somewhere on the screen to finish enabling it."), true);
    }
    if(elem.dom.hasClass('integration_target')) {
      frame_listener.trigger_target_event(elem.dom[0], 'scanover', 'over');
    }
    modal.highlight(elem.dom, options).then(function() {
      // we ignore here for any_select because it's triggered instead
      // in raw_events
      if(!buttonTracker.any_select) {
        scanner.pick();
      }
    }, function() { });
    // Don't repeat
    if(!retry || !scanner.interval) {
      if(options.auto_scan !== false) {
        scanner.interval = runLater(function() {
          if(scanner.current_element == elem) {
            if(scanner.options && scanner.options.scanning_auto_select) {
              scanner.pick('auto');
            } else {
              scanner.next('auto');
            }
          }
        }, Math.max(options.interval || 1000, 500));
      }
    }
  }
}).create();
window.addEventListener('keyboardWillShow', function() {
  if(!buttonTracker.native_keyboard || scanner.scanning) {
    if(scanner.scanning) {
      scanner.keyboard_tried_to_show = true;
    }
    // TODO: pretty sure this is unnecessary now, since
    // focusing on a checkbox element won't try to bring
    // up the keyboard in WKWebView (huzzah!)
    // scanner.hide_input(true);
  }
});
window.addEventListener('keyboardDidShow', function() {
  var $elem = scanner.find_elem("#hidden_input");
  $elem.val("");
});
window.addEventListener('keyboardDidHide', function() {
  if(window.Keyboard && window.Keyboard.hide) {
    window.Keyboard.hideFormAccessoryBar(false, function() { });
    capabilities.toggle_keyboard_accessory(true);
  }
});
window.scanner = scanner;

export default scanner;

// A deferred reset or restart belongs to the app that was scanning when it was scheduled: reset()
// closes the modal highlight and both (re)start scanning on whichever app is current, so skip them
// once that app is gone (in tests a new app boots for every test; production never destroys its app-state).
export function scanner_reset_for(owner) {
  return function() {
    if(owner_gone(owner)) { return; }
    scanner.reset();
  };
}
export function scanner_restart_for(owner) {
  return function() {
    if(owner_gone(owner)) { return; }
    scanner.start();
  };
}
// Placed last so the baselined lint rows above keep their line numbers (.eslint-todo).
import { owner_gone } from './live_service';
import { fire_select } from './select_event';

function scan_sidebar_row() {
  var $sidebar = scanner.find_elem('.md-board-detail-inline-sidebar__scroll:visible, #sidebar:visible');
  if($sidebar && $sidebar.length) {
    var sidebarRow = {
      dom: $sidebar,
      label: i18n.t('sidebar', "Sidebar"),
      reload_children: function() {
        var items = [];
        $sidebar.find('.md-board-detail-inline-sidebar__item:visible, .sidebar_item:visible').each(function() {
          var $item = scanner.find_elem(this);
          items.push({ dom: $item, label: $item.text().trim() });
        });
        return items;
      }
    };
    sidebarRow.children = sidebarRow.reload_children();
    if(sidebarRow.children.length) { return sidebarRow; }
  }
}

export function scene_scan_options(options, sceneOpen) {
  if(sceneOpen && options?.scan_mode === 'axes') {
    return { ...options, scan_mode: 'button', scene_axes_suspended: true };
  }
  if(!sceneOpen && options?.scene_axes_suspended) {
    return { ...options, scan_mode: 'axes', scene_axes_suspended: false };
  }
  return options;
}
