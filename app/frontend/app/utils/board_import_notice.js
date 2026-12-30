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
  const dropped = first?.dropped_links;
  if (dropped) {
    messages.push(dropped === 1 ?
      i18n.t('import_links_dropped_one', "1 button does not open a board. We could not find its board.") :
      i18n.t('import_links_dropped_many', "%{total} buttons do not open a board. We could not find their boards.", { total: dropped }));
  }
  return messages.join(' ');
}

// The server may still finish an import after we stop hearing from it, so do not call it failed. Null for a real failure.
export function lostContactMessage(progressor) {
  return progressor.get('progress.sub_status') === 'server_unresponsive' ?
    i18n.t('board_import_lost_contact', "We lost the connection before the import finished. Check My Boards to see if your boards arrived.") : null;
}
