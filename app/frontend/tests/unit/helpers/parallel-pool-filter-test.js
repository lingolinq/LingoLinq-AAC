import QUnit, { module, test } from 'qunit';
import { poolFilter, poolSelection } from 'frontend/tests/helpers/parallel-pool-filter';
import parallelPool, { poolA, poolB } from 'frontend/tests/parallel-pool';

// QUnit 2.24's regexFilter: `/re/flags`, optionally negated with a leading `!`.
function selects(filterValue, fullName) {
  const parsed = /^(!?)\/([\w\W]*)\/(i?$)/.exec(filterValue);
  const matched = new RegExp(parsed[2], parsed[3]).test(fullName);
  return matched !== !!parsed[1];
}

module('Unit | Helper | parallel-pool-filter', function() {
  const names = ['Unit | Route | terms (index + bento)', 'Buttonset', 'a.b {x} [y] \\z/'];
  const tests = names.map((n) => n + ': does a thing').concat([
    'Buttonset extras: shares a prefix only',
    'buttonset: differs only in case',
    'Unit | Route | terms: shorter name',
    'aXb {x} [y] \\z/: regex-special lookalike',
  ]);

  test('include and exclude split every test exactly once', function(assert) {
    assert.expect(tests.length + 1);
    const include = poolFilter(names, false);
    const exclude = poolFilter(names, true);
    tests.forEach((name) => {
      assert.notStrictEqual(selects(include, name), selects(exclude, name), name);
    });
    assert.deepEqual(tests.filter((name) => selects(include, name)), names.map((n) => n + ': does a thing'),
      'include selects exactly the listed modules, case-sensitively');
  });

  test('the selection comes only from ?pool=', function(assert) {
    assert.strictEqual(poolSelection('', names), null, 'no parameter: the run is untouched');
    assert.strictEqual(poolSelection('?hidepassed', names), null);
    assert.strictEqual(poolSelection('?pool=include', names), poolFilter(names, false));
    assert.strictEqual(poolSelection('?filter=x&pool=exclude', names), poolFilter(names, true));
    assert.throws(() => poolSelection('?pool=all', names), /Unknown \?pool= value/);
  });

  // CI runs three shards: ?pool=a, ?pool=b and ?pool=exclude (.github/workflows/ci.yml, ember-shard).
  test('the two halves and exclude split every test exactly once', function(assert) {
    const halves = { a: names.slice(0, 1), b: names.slice(1) };
    const filters = ['?pool=a&timingStrict=1', '?pool=b&timingStrict=1', '?pool=exclude&timingStrict=1']
      .map((search) => poolSelection(search, names, halves));
    assert.expect(tests.length + 2);
    tests.forEach((name) => {
      assert.strictEqual(filters.filter((f) => selects(f, name)).length, 1, name);
    });
    assert.deepEqual(tests.filter((name) => selects(filters[0], name)), [names[0] + ': does a thing'], 'a selects its own list only');
    assert.deepEqual(tests.filter((name) => selects(filters[1], name)), names.slice(1).map((n) => n + ': does a thing'),
      'b selects its own list only');
  });

  test('a half that is not defined is refused, never run as an unfiltered or empty shard', function(assert) {
    assert.throws(() => poolSelection('?pool=a', names), /Unknown \?pool= value/);
    assert.throws(() => poolSelection('?pool=b', names, { a: names }), /Unknown \?pool= value/);
    assert.throws(() => poolSelection('?pool=toString', names, { a: names }), /Unknown \?pool= value/);
  });

  test('the committed halves are both used and together are the pool main leaves out', function(assert) {
    assert.expect(3);
    assert.ok(poolA.length > 0, 'a is not empty');
    assert.ok(poolB.length > 0, 'b is not empty');
    assert.deepEqual([...poolA, ...poolB], parallelPool);
  });

  test('the committed pool list is well formed', function(assert) {
    assert.expect(2);
    assert.ok(parallelPool.length > 0, 'lists at least one module');
    assert.strictEqual(new Set(parallelPool).size, parallelPool.length, 'no module is listed twice');
  });

  // The filter matches `<listed name>: ` at the start of a test's full name. A listed name that
  // is not a real module, or a real module named `<listed name>: <more>`, would pull unlisted
  // (unproven) tests into the pool; a stale name would silently drop a module to main.
  test('every listed name is exactly one registered module, and no other module extends it', function(assert) {
    const registered = QUnit.config.modules.map((m) => m.name);
    assert.expect(parallelPool.length * 2);
    parallelPool.forEach((name) => {
      assert.strictEqual(registered.filter((r) => r === name).length, 1, 'registered exactly once: ' + name);
      assert.deepEqual(registered.filter((r) => r.indexOf(name + ': ') === 0), [],
        'no unlisted module whose name starts with "' + name + ': "');
    });
  });
});
