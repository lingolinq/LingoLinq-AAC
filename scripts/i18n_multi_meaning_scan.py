#!/usr/bin/env python3
"""List what each UI locale shows for English words that have more than one meaning.

Machine translation sees each string on its own, so words like "back", "clear",
"home" or "play" often come out with the wrong meaning (the body part, "obvious",
"a house", "play a game"). This prints, for every key whose English text is one of
those words, what every locale in public/locales shows today, so a reviewer can
spot the wrong meaning quickly.

Read-only: it changes no file.

Usage, from the repository root:
  python3 scripts/i18n_multi_meaning_scan.py              # every word in the list
  python3 scripts/i18n_multi_meaning_scan.py back,clear   # only these words
  python3 scripts/i18n_multi_meaning_scan.py --lang es    # only one locale

The word list is docs/translations/multi-meaning-words.csv.
"""
import argparse
import csv
import json
import os
import re

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
LOCALES = os.path.join(ROOT, 'public', 'locales')
WORD_LIST = os.path.join(ROOT, 'docs', 'translations', 'multi-meaning-words.csv')


def norm(text):
    return re.sub(r'[^a-z ]', '', text.lower()).strip()


def shown(value):
    # Machine-translated strings end with " [[ <English>"; only the part before it is shown.
    return value.split(' [[ ')[0] if isinstance(value, str) else value


def main():
    parser = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    parser.add_argument('words', nargs='?', help='comma-separated words (default: the whole list)')
    parser.add_argument('--lang', help='only this locale, for example es')
    args = parser.parse_args()

    if args.words:
        words = [w.strip().lower() for w in args.words.split(',') if w.strip()]
    else:
        with open(WORD_LIST, newline='', encoding='utf-8') as f:
            words = [row['word'].strip().lower() for row in csv.DictReader(f)]

    with open(os.path.join(LOCALES, 'en.json'), encoding='utf-8') as f:
        english = json.load(f)
    langs = sorted(n[:-5] for n in os.listdir(LOCALES) if n.endswith('.json') and n != 'en.json')
    if args.lang:
        langs = [l for l in langs if l == args.lang]
    locales = {}
    for lang in langs:
        with open(os.path.join(LOCALES, lang + '.json'), encoding='utf-8') as f:
            locales[lang] = json.load(f)

    for word in words:
        for key, value in english.items():
            if isinstance(value, str) and norm(value) == word:
                cells = ['%s=%s' % (lang, shown(locales[lang].get(key, '-'))) for lang in langs]
                print(' | '.join(['%-12s %-32s' % (word, key)] + cells))


if __name__ == '__main__':
    main()
