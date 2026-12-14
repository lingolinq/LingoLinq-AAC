import { module, test } from 'qunit';
import EmberObject from '@ember/object';
import { translations_at_open, remember_word } from 'frontend/utils/button_translations';

/* Button Settings keeps a button's words per language in translations_hash (utils/button_translations.js). */
module('Unit | Utility | button translations', function() {
  test('opening: words from an earlier visit win over the saved ones, field by field', function(assert) {
    const stored = { en: { label: 'dog' }, es: { label: 'perro', vocalization: 'el perro' } };
    assert.deepEqual(translations_at_open(stored, { es: { label: 'lobo', inflections: [null, 'lobos'] } }),
      { en: { label: 'dog' }, es: { label: 'lobo', vocalization: 'el perro', inflections: [null, 'lobos'] } });
  });

  test('opening: a language only the button has comes from the button; nothing earlier gives the saved words', function(assert) {
    assert.deepEqual(translations_at_open({}, { fr: { label: 'loup' } }), { fr: { label: 'loup' } });
    assert.deepEqual(translations_at_open({ es: { label: 'perro' } }, undefined), { es: { label: 'perro' } });
    assert.deepEqual(translations_at_open(null, null), {});
  });

  test('opening: the saved words are never handed out to be written into', function(assert) {
    const stored = { es: { label: 'perro' } };
    translations_at_open(stored, null).es.label = 'lobo';
    assert.strictEqual(stored.es.label, 'perro');
  });

  test('remembering a word writes it into the button\'s hash, adding the language if needed', function(assert) {
    const button = EmberObject.create({ translations_hash: { es: { label: 'perro' } } });
    remember_word(button, 'es', 'vocalization', 'el lobo');
    remember_word(button, 'fr', 'label', 'loup');
    assert.deepEqual(button.get('translations_hash'), { es: { label: 'perro', vocalization: 'el lobo' }, fr: { label: 'loup' } });
  });

  test('remembering a word is skipped without a hash or a language', function(assert) {
    const button = EmberObject.create({});
    remember_word(button, 'es', 'label', 'lobo');
    remember_word(null, 'es', 'label', 'lobo');
    remember_word(EmberObject.create({ translations_hash: {} }), null, 'label', 'lobo');
    assert.strictEqual(button.get('translations_hash'), undefined);
  });
});
