import Component from '@glimmer/component';

/* The small picture on each Create choice in the new-board wizard (#1399 section 4): one cell per
 * space, shaded where a word lands. `@cells` is the rows-of-labels array `analyze_grid` returns
 * (utils/board_grid.js), so the picture uses the same layout as the live preview grid. */
export default class GridSizePreview extends Component {
  get rows() {
    return (this.args.cells || []).map((row) => (row || []).map((label) => !!label));
  }
}
