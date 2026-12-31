# A translated placeholder fills only if the template's own English has it

`i18n.t` collects the `%{...}` names from the English text written at the call, then swaps in the translation. If one key has two
English texts and only one holds `%{un}`, the other call shows a raw `%{un}` in every translated language and looks right in
English, because English never loads a locale file. Before reusing a key, compare its English at every call.
Cite `app/frontend/app/utils/i18n.js:437`.
