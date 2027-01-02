import { module, test } from 'qunit';
import { setupTest } from '../../helpers';
import evaluation from 'frontend/utils/eval';
import i18n from 'frontend/utils/i18n';

module('Unit | Utility | eval access method', function(hooks) {
  setupTest(hooks);

  test('an arrow_dwell assessment shows Cursor-Guided Dwell and a dwell-speed row', function(assert) {
    var analysis = evaluation.analyze({
      access_method: 'arrow_dwell',
      events: {},
      dwell_type: 'arrow_dwell',
      dwell_arrow_speed: 4,
      dwell_selection: 'timeout',
      dwell_time: 1500,
      dwell_delay: 500,
      dwell_release: 50,
      dwell_style: 'click'
    });

    assert.strictEqual(
      analysis.access_method,
      i18n.t('arrow_dwell', "Cursor-Guided Dwell"),
      'joystick/key dwell is labeled Cursor-Guided Dwell'
    );

    var dwell_speed_key = i18n.t('dwell-speed', "dwell-speed");
    var dwell_speed = (analysis.access_settings || []).find(function(row) {
      return row.key === dwell_speed_key;
    });
    assert.ok(dwell_speed, 'dwell-speed row is listed');
    var dwell_speed_val = dwell_speed ? dwell_speed.val : undefined;
    assert.strictEqual(dwell_speed_val, 4, 'dwell-speed row carries the saved speed');
  });
});
