import { module, test } from 'qunit';
import { setupTest } from '../../helpers';

/* A SIZE SET WITH THE +/- BUTTONS IS THE PERSON'S CHOICE (2026-10-02, adversarial review, requested:
 * "fix steppers"). The +/- buttons (`plus_minus`, wizard step 2 and the Board Layout panel) once
 * changed the size without recording it, so an `autoFitGrid` observer reshaped the board on the next
 * label typed. Since #1399 section 4 typing never reshapes the grid at all, stepped or not.
 */
module('Unit | Component | create-board-new steppers', function(hooks) {
  setupTest(hooks);

  // Typing labels schedules the label-colour and label-image lookups (create-board-new.js, 450 ms and 700 ms
  // debounces). The project setupTest does not wait for settled() at teardown (tests/helpers/index.js,
  // waitForSettled: false), so on a component still alive they fired later, during whatever test ran next,
  // and sent real /search/symbols requests whose callbacks read this test's destroyed app's services. Both
  // lookups return at once on a destroyed component; destroy it before teardown (QUnit
  // runs this module's afterEach hooks in reverse order, so this one runs first), as the image-drop test does.
  var created = [];
  hooks.afterEach(function() {
    created.forEach(function(c) { c.destroy(); });
    created = [];
  });

  function board(context) {
    var c = context.owner.factoryFor('component:create-board-new').create();
    created.push(c);
    c.set('model.grid', { rows: 2, columns: 2, labels: '' });
    return c;
  }

  test('rows and columns stepped with +/- survive typing labels', function(assert) {
    assert.expect(2);
    var c = board(this);
    c.send('plus_minus', 'plus', 'model.grid.rows');
    c.send('plus_minus', 'plus', 'model.grid.columns');
    c.set('model.grid.labels', 'a\nb\nc\nd\ne\nf\ng\nh\ni\nj\nk\nl\nm\nn\no\np\nq');
    assert.strictEqual(c.get('model.grid.rows'), 3, 'rows stay where the person stepped them');
    assert.strictEqual(c.get('model.grid.columns'), 3, 'columns too');
  });

  test('an untouched size is left alone when labels are typed (#1399 section 4)', function(assert) {
    assert.expect(1);
    var c = board(this);
    c.set('model.grid.labels', 'a\nb\nc\nd\ne\nf\ng\nh\ni\nj\nk\nl\nm\nn\no\np\nq');
    assert.strictEqual(c.get('model.grid.rows') + 'x' + c.get('model.grid.columns'), '2x2', 'typing reshaped a size nobody chose');
  });
});
