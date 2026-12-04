namespace :repair do
  # Pictures kept embedded after an upload that failed before upload_failed_at existed
  # (lingolinq_mobile#3, step S6). See lib/embedded_image_repair.rb for each step.
  #   rake repair:embedded_images                    dry run: counts only
  #   APPLY=1 rake repair:embedded_images            mark them for retry_failed_uploads
  #   APPLY=1 QUEUE=1 [BATCH=500] rake ...           also queue each upload now (slow queue)
  #   APPLY=1 REFRESH=1 [SINCE_DAYS=30] rake ...     after the uploads land: rebuild button sets
  desc "Report embedded (url-less) pictures; APPLY=1 hands them to the upload retry sweep"
  task :embedded_images => :environment do
    EmbeddedImageRepair.from_env(ENV).run
  end
end
