class AddUploadRetryAtToButtonMedia < ActiveRecord::Migration[7.2]
  # Lets the hourly retry of failed uploads (Uploadable.retry_failed_uploads) find a picture or sound whose
  # upload failed without keeping a stored copy: its failure marker lives in settings, which are encrypted.
  # Set while a record has a retriable failure, cleared when it uploads or stops retrying. Added nullable with
  # no default, and the indexes built concurrently, so neither takes a write-blocking lock.
  disable_ddl_transaction!

  def up
    add_column :button_images, :upload_retry_at, :datetime unless column_exists?(:button_images, :upload_retry_at)
    add_column :button_sounds, :upload_retry_at, :datetime unless column_exists?(:button_sounds, :upload_retry_at)
    add_index :button_images, :upload_retry_at, algorithm: :concurrently, if_not_exists: true
    add_index :button_sounds, :upload_retry_at, algorithm: :concurrently, if_not_exists: true
  end

  def down
    remove_index :button_sounds, column: :upload_retry_at, algorithm: :concurrently, if_exists: true
    remove_index :button_images, column: :upload_retry_at, algorithm: :concurrently, if_exists: true
    remove_column :button_sounds, :upload_retry_at, if_exists: true
    remove_column :button_images, :upload_retry_at, if_exists: true
  end
end
