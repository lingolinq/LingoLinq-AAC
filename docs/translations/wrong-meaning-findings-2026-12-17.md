# Wrong-meaning words in the UI locales (2026-12-17)

**Status: provisional. An AI draft (Claude Opus 5.5), not reviewed by a native speaker.** The verdicts below are a model's reading of each language. Arabic, Irish, Japanese and Chinese are the least certain. Treat every suggestion as a starting point for a reviewer, not a fix to apply as is.

Checked against `develop` at `9ef932c` (2026-12-16), files `public/locales/*.json`.

## Why this happens

The translation task (`WordData.translate_locale_batch`) and board translation (`WordData.translate_batch`) send each English string to Google Translate on its own, with no hint about what it means in an AAC app. Google picks the most common meaning, which is often the wrong one here. `multi-meaning-words.csv` lists the risky words with the meaning we want.

## What's still wrong today (sample, highest-impact first)

"All 12" means every non-English UI language.

| English (where) | What translators produced | Languages |
|---|---|---|
| **Back** (Back button) | "back" the body part | fr (5 keys), es / zh / zh_TW (screen-reader text) |
| | "behind" | ar (5 keys) |
| **Home** (home board button) | "a house" or "household" | ar, de, fr, ja, ru, zh, zh_TW, ga; es and pt on 2 keys |
| **Clear** (clear the message) | "obvious", "transparent", "bright" | es (sentence bar says **Claro**), de, fr, pt, ru, uk, pl, ar, ga |
| **Light** (light theme, light skin tone) | "illumination" (a light bulb) | all 12 |
| **Play** (play a recording) | "play a game" | ar, ja, zh, zh_TW, ru, uk, pl, ga, fr; es says "touch" |
| **Run** (run a profile) | "run with your legs" | 10 of 12 |
| **left** ("3 left") | "left side" or "departed" | all 12 |
| **May** (the month) | "may" as in "might" | ar, fr, pl, pt, ru, zh, zh_TW |
| **am** (morning time) | "I am" | ar, de, fr, pl, pt, ru, zh, zh_TW |
| **PIN** | a sewing pin | ar, de, fr, ga, pl, pt, ru, zh, zh_TW |
| **Room** (a class or group) | bedroom, hotel room, lodging | es, fr, ru, ja, pt |
| **Save** | "rescue" or "save money" | es (board editor says **Ahorrar**), pl, zh, zh_TW |
| **Share** | "quota" | es (**Cuota**) |
| **Premium** | insurance premium, prize, "expensive" | es, de, pt, pl, fr, ar, ga |
| **Menu** | restaurant menu | ar, de, pt |
| **Goal** (therapy goal) | a goal in football | de, pl, uk |
| **Logs** | firewood | fr |
| **Settings / Preferences** | "priority", "likes" | zh, zh_TW, uk |
| **Close** | "near" | ja, pt |

To see every language and key, run `python3 scripts/i18n_multi_meaning_scan.py` from the repository root.

**Watch out for `background_split_back` and `background_split_ground`.** They're the two halves of "Background" split over two lines in the board editor ("Back-" / "ground"), not "go back". Translate the whole word across the pair. The scan lists `background_split_back` under "back" only because its English matches.

### Spanish keys to fix (draft suggestions, native check needed)

- `back_lower`: espalda → Atrás
- `board_detail_clear`, `clear_override`: Claro → Borrar; `clear_lower`: claro → borrar
- `board_detail_home`, `home_nav`: Hogar → Inicio
- `light`, `skin_label_light`, `board_detail_light_short`, `board_detail_settings_skin_light`: Luz → Claro
- `play`: tocar → Reproducir
- `run`: correr → Ejecutar
- `left`: izquierda → restantes
- `save`: Salvar → Guardar; `board_detail_save`: Ahorrar → Guardar
- `share`: Cuota → Compartir
- `copy`: Dupdo → Copiar
- `room`, `room_colon`, `rooms`, `rooms_colon`, `home_tour_page_rooms_title`: Habitación / Alojamiento → Sala / Salas (the classic rail already uses Salas)
- `classic_short_recordings`: Registro → Grabaciones
- `core_label`: Centro → Núcleo (reviewer picks; "vocabulario núcleo" is the usual AAC term)
- `premium`, `premium_paren`: prima → premium
- `lock`: Cerrar → Bloquear

PR #1553 listed `home_nav` and `rooms` as known leftovers.

### Arabic keys to fix (low confidence, native check needed)

- `back`, `board_detail_back`, `home_tour_back`, `intake_back`, `back_lower`: خلف ("behind") → رجوع
- `board`, `sync_role_board`, `classic_short_board`, `board_picker_board_count`: سبورة (blackboard) → لوحة, matching #1531
- `home`, `board_detail_home`, `home_nav`: بيت (house) → الرئيسية
- `clear`, `clear_lower`, `board_detail_clear`, `clear_override`, `btn_clear`: واضح / شفاف → مسح
- `light` theme keys: ضوء → فاتح
- `play`: يلعب → تشغيل; `run`: يجري → تشغيل
- `left`: غادر → متبقٍ; `month_may`: يمكن → مايو; `am`: أكون → ص
- `pin_label`: دبوس → رمز PIN; `premium`: غالي → مميز; `menu`: قائمة طعام → القائمة
- `communicator`: متصل ("connected") → متواصل (other keys already use it); `label`: ملصق → تسمية
