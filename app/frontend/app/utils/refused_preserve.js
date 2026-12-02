// A replayed offline image change (services/persistence.js sync_changed) from someone who cannot
// edit the image is refused: the server answers with the image unchanged and without
// preserve_source_image (images_controller#update; json_api/image.rb omits it when false). The
// record would keep the value it sent, and a later pick would reuse it as if the server had stored
// it, so clear it, as the online pick does (services/content-grabbers.js save_image_preview).
// Returns the record, so it can sit in the replay's promise chain.
export function forget_refused_preserve(store_name, sent, record, store) {
  if(store_name !== 'image' || !sent || !sent.preserve_source_image || !record || !record.get) { return record; }
  var permissions = record.get('permissions');
  if(permissions && permissions.edit !== true) {
    store.push({data: {id: record.get('id'), type: 'image', attributes: {preserve_source_image: false}}});
  }
  return record;
}
