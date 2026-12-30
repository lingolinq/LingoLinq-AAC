import { module, test } from 'qunit';
import { bundledScene, sceneCommand, validScene } from 'frontend/utils/visual-scenes';

module('Unit | Visual Scenes contract', function() {
  test('validates and resolves the agreed Zoo example', function(assert) {
    const scene = bundledScene('demo-zoo');
    assert.true(validScene(scene));
    assert.strictEqual(scene.image_id, 'demo-zoo-photo');
    assert.deepEqual(scene.hotspots.map(({ id, x, y, width, height, vocalization }) => [id, x, y, width, height, vocalization]), [
      ['giraffe', 41, 34, 24, 42, 'Look at the giraffe!'],
      ['butterfly', 65, 40, 16, 27, 'A butterfly!']
    ]);
    assert.strictEqual(bundledScene('__proto__'), null);
  });

  test('rejects malformed geometry, duplicate ids, and unsupported actions', function(assert) {
    assert.expect(9);
    const scene = bundledScene('demo-zoo');
    const [first, second] = scene.hotspots;
    [
      { x: 2 }, { height: 0 }, { width: 110 }, { y: Infinity }, { x: '41' },
      { id: second.id }, { action: 'open' }, { vocalization: ' ' }
    ].forEach(changes => {
      assert.false(validScene({ ...scene, hotspots: [{ ...first, ...changes }, second] }), JSON.stringify(changes));
    });
    assert.false(validScene({ ...scene, version: 2 }));
  });

  test('recognizes only a standalone scene command and never a URL or additional command', function(assert) {
    assert.expect(7);
    assert.strictEqual(sceneCommand(':visual-scene(demo-zoo)'), 'demo-zoo');
    [
      ':visual-scene(demo-zoo)&&:clear', ':visual-scene(https://example.com)',
      'say :visual-scene(demo-zoo)', ':visual-scene(demo-zoo)\n', ':visual-scene(-zoo)', ':visual-scene(demo-zoo)\n:clear'
    ].forEach(value => assert.strictEqual(sceneCommand(value), null, value));
  });
});
