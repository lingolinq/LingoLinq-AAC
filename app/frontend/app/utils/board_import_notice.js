import i18n from './i18n';

export default function boardImportNotice(first, skipped = 0) {
  const messages = [];
  const omitted = skipped + (first?.skipped_protected || 0);
  if (omitted) {
    messages.push(i18n.t('import_skipped_protected', "Partial import. We left out protected boards (%{total}) and removed links to them.", { total: omitted }));
  }
  const total = first?.media_fallback_buttons;
  if (total) {
    messages.push(total === 1 ?
      i18n.t('import_media_changed_one', "Check 1 button. We kept its words but could not copy its original picture or sound.") :
      i18n.t('import_media_changed_many', "Check %{total} buttons. We kept their words but could not copy their original pictures or sounds.", { total }));
  }
  return messages.join(' ');
}
