# Periodic Table board sets

Design, data sources, validation and known limits: `docs/periodic_table_design.md`.

| File | What it does |
|---|---|
| `generate_periodic_table.py` | Builds both board sets (regular and high contrast) as `.obz` packages in `public/system-boards/`, and writes the board map, speech list and validation report to `build/`. Python 3, standard library only. |
| `build_symbol_pack.py` | Draws every tile. Run on its own it writes the CC0 symbol pack to `output/periodic_table_symbols/` and a zip beside it. |
| `atkinson_glyphs.json` | Atkinson Hyperlegible letter outlines used for all lettering in the tiles. License: `ATKINSON_HYPERLEGIBLE_OFL.txt`. |
| `extract_glyphs.py` | Rebuilds `atkinson_glyphs.json` from the font files. Needs `fonttools` and the two TTF files. Only needed if the font changes. |
| `elements_pubchem.csv` | Element data from the PubChem Periodic Table. |
| `check_with_obf_gem.rb` | Reads a package with the same `obf` gem the app imports with, replays the importer's picture handling, and runs the OBF validator. |
| `make_preview.py` | Writes a self-contained HTML preview of a package. |
| `build/` | The generator's review files: `board_map.json`, `elements_speech.csv`, `validation_report.txt`. |

```
python3 scripts/periodic_table/generate_periodic_table.py
ruby scripts/periodic_table/check_with_obf_gem.rb public/system-boards/periodic-table.obz
ruby scripts/periodic_table/check_with_obf_gem.rb public/system-boards/periodic-table-high-contrast.obz
python3 scripts/periodic_table/build_symbol_pack.py
python3 scripts/periodic_table/make_preview.py public/system-boards/periodic-table.obz
```

Both sets ship in the app as curated board sets (`lib/curated_vocabulary_sources.rb`, ids
`periodic-table` and `periodic-table-hc`). After changing a package, import it on an environment with
`bundle exec rake lingolinq:import_curated_vocabularies ONLY=periodic-table` (and `ONLY=periodic-table-hc`).
The import skips a set whose root board already exists. The pictures are licensed CC0 1.0.
