require 'spec_helper'

# When a picture, sound or video row is destroyed, the file its address names is deleted only when (1) the key is in a
# media folder, with no dot segments, escapes or control characters, and is not a derived `.raster.png`; (2) for an
# upload-shaped key, the row that uploaded it no longer exists; and (3) no picture, sound or video row still names it,
# in any stored address form or by the exact address (Uploader.removable_by_destroyed_row?). Decided once, inside the
# destroy's transaction, which then queues the existing delete job; if that cannot be queued, the destroy rolls back.
describe Uploadable, "removal of a destroyed row's file" do
  def row(klass, address = nil, user = User.create)
    r = klass.create(user: user)
    cols = {}
    cols[:url] = address if address
    cols[:removable] = true if klass.column_names.include?('removable') # user_videos has no removable column
    r.update_columns(cols) unless cols.empty?
    r.reload
  end

  def key_for(r, folder, ext = 'png')
    "#{folder}/#{r.id.to_s.split(//).join('/')}/#{r.global_id}-#{'a' * 128}.#{ext}"
  end

  # The delete job for exactly this address (MediaObject queues other remote_remove jobs of its own).
  def removal_of(url)
    [Uploader, :remote_remove, url]
  end

  before(:each) { Uploader.instance_variable_set('@remote_upload_config', nil) }
  # Every other schedule call goes through: a negative expectation for one argument list would otherwise make each other
  # call raise, inside a callback where that can hide the call under test.
  before(:each) { allow(Worker).to receive(:schedule).and_call_original }
  after(:each) { Uploader.instance_variable_set('@remote_upload_config', nil) }

  env_wrap('UPLOADS_S3_BUCKET' => 'lingolinq-dev-uploads') do
    let(:bucket) { "https://lingolinq-dev-uploads.s3.amazonaws.com/" }

    it "deletes a row's own file when nothing else uses it" do
      picture = row(ButtonImage)
      url = bucket + key_for(picture, 'images')
      picture.update_columns(url: url)
      expect(Uploader).to receive(:remote_remove).with(url)
      picture.reload.destroy
      Worker.process_queues
    end

    it "deletes a video's own file" do
      video = row(UserVideo)
      url = bucket + key_for(video, 'videos', 'mp4')
      video.update_columns(url: url)
      expect(Uploader).to receive(:remote_remove).with(url)
      UserVideo.find(video.id).destroy
      Worker.process_queues
    end

    it "keeps a file a picture still uses when a sound with that address is destroyed" do
      picture = row(ButtonImage)
      url = bucket + key_for(picture, 'images')
      picture.update_columns(url: url)
      sound = row(ButtonSound, url)
      expect(Worker).not_to receive(:schedule).with(*removal_of(url))
      expect(Uploader).not_to receive(:remote_remove).with(url)
      expect(Uploader).not_to receive(:remote_remove)
      sound.destroy
      Worker.process_queues
    end

    it "keeps a sound's own file while a picture still names it" do
      sound = row(ButtonSound)
      url = bucket + key_for(sound, 'sounds', 'mp3')
      sound.update_columns(url: url)
      row(ButtonImage, url, User.create)
      expect(Worker).not_to receive(:schedule).with(*removal_of(url))
      expect(Uploader).not_to receive(:remote_remove).with(url)
      sound.reload.destroy
      Worker.process_queues
    end

    it "keeps a picture's own file while a sound still names it" do
      picture = row(ButtonImage)
      url = bucket + key_for(picture, 'images')
      picture.update_columns(url: url)
      row(ButtonSound, url)
      expect(Worker).not_to receive(:schedule).with(*removal_of(url))
      expect(Uploader).not_to receive(:remote_remove).with(url)
      picture.reload.destroy
      Worker.process_queues
    end

    it "keeps a file another row names by its CDN address" do
      prior_cdn = ENV['UPLOADS_S3_CDN']
      ENV['UPLOADS_S3_CDN'] = 'https://cdn.example.com'
      begin
        picture = row(ButtonImage)
        key = key_for(picture, 'images')
        picture.update_columns(url: bucket + key)
        row(UserVideo, "https://cdn.example.com/#{key}")
        expect(Worker).not_to receive(:schedule).with(*removal_of(bucket + key))
        expect(Uploader).not_to receive(:remote_remove).with(bucket + key)
        picture.reload.destroy
        Worker.process_queues
      ensure
        ENV['UPLOADS_S3_CDN'] = prior_cdn
      end
    end

    it "keeps a file another row names by the path-style S3 address" do
      picture = row(ButtonImage)
      key = key_for(picture, 'images')
      picture.update_columns(url: bucket + key)
      row(ButtonSound, "https://s3.amazonaws.com/lingolinq-dev-uploads/#{key}")
      expect(Worker).not_to receive(:schedule).with(*removal_of(bucket + key))
      expect(Uploader).not_to receive(:remote_remove).with(bucket + key)
      picture.reload.destroy
      Worker.process_queues
    end

    it "keeps a file another row names by exactly the same address, even in an unusual form" do
      picture = row(ButtonImage)
      odd = "https://lingolinq-dev-uploads.s3.amazonaws.com//" + key_for(picture, 'images')
      picture.update_columns(url: odd)
      row(ButtonSound, odd)
      expect(Worker).not_to receive(:schedule).with(*removal_of(odd))
      expect(Uploader).not_to receive(:remote_remove).with(odd)
      picture.reload.destroy
      Worker.process_queues
    end

    it "keeps a file a picture names by exactly the same unusual address" do
      sound = row(ButtonSound)
      odd = "https://lingolinq-dev-uploads.s3.amazonaws.com//" + key_for(sound, 'sounds', 'mp3')
      sound.update_columns(url: odd)
      row(ButtonImage, odd, User.create)
      expect(Worker).not_to receive(:schedule).with(*removal_of(odd))
      expect(Uploader).not_to receive(:remote_remove).with(odd)
      sound.reload.destroy
      Worker.process_queues
    end

    it "keeps a file a video names by exactly the same unusual address" do
      picture = row(ButtonImage)
      odd = "https://lingolinq-dev-uploads.s3.amazonaws.com//" + key_for(picture, 'images')
      picture.update_columns(url: odd)
      row(UserVideo, odd, User.create)
      expect(Worker).not_to receive(:schedule).with(*removal_of(odd))
      expect(Uploader).not_to receive(:remote_remove).with(odd)
      picture.reload.destroy
      Worker.process_queues
    end

    it "never deletes a file outside the media folders, such as a button set" do
      url = bucket + "extras/1/1_5-#{'b' * 64}/button_set.json"
      sound = row(ButtonSound, url)
      expect(Worker).not_to receive(:schedule).with(*removal_of(url))
      expect(Uploader).not_to receive(:remote_remove).with(url)
      sound.destroy
      Worker.process_queues
    end

    it "never deletes another existing row's upload, even when nothing names it" do
      picture = row(ButtonImage) # exists, under a different address
      url = bucket + key_for(picture, 'images') + '.0000001.jpg'
      other = row(ButtonImage, url, User.create)
      expect(Worker).not_to receive(:schedule).with(*removal_of(url))
      expect(Uploader).not_to receive(:remote_remove).with(url)
      other.destroy
      Worker.process_queues
    end

    it "never deletes a derived raster file, even when its uploading row is gone" do
      gone = row(ButtonImage)
      url = bucket + key_for(gone, 'images', 'svg') + '.raster.png'
      gone.destroy
      sound = row(ButtonSound, url)
      expect(Worker).not_to receive(:schedule).with(*removal_of(url))
      expect(Uploader).not_to receive(:remote_remove).with(url)
      sound.destroy
      Worker.process_queues
    end

    it "deletes a file whose uploading row is gone once the last row naming it is destroyed" do
      picture = row(ButtonImage)
      url = bucket + key_for(picture, 'images')
      picture.update_columns(url: url)
      sound = row(ButtonSound, url)
      picture.reload.destroy # the sound still names it: kept
      expect(Uploader).to receive(:remote_remove).with(url).once
      sound.destroy
      Worker.process_queues
    end

    it "rolls the destroy back when the delete job cannot be queued" do
      picture = row(ButtonImage)
      url = bucket + key_for(picture, 'images')
      picture.update_columns(url: url)
      allow(Worker).to receive(:schedule).with(*removal_of(url)).and_raise(Redis::CannotConnectError)
      expect { picture.reload.destroy }.to raise_error(Redis::CannotConnectError)
      expect(ButtonImage.where(id: picture.id).count).to eq(1)
    end

    it "logs a file it keeps by the row only, never the file's address" do
      picture = row(ButtonImage)
      url = bucket + key_for(picture, 'images')
      picture.update_columns(url: url)
      row(ButtonSound, url)
      lines = []
      # info and above: what production logs (config/environments/production.rb); debug carries the SQL in tests
      [:info, :warn, :error].each { |level| allow(Rails.logger).to receive(level) { |m = nil, &b| lines << (m || (b && b.call)).to_s } }
      picture.reload.destroy
      kept = lines.select { |l| l.include?(picture.global_id) }
      expect(kept).not_to be_empty
      expect(lines.join("\n")).not_to include('a' * 128)
    end

    it "never deletes a media-folder address with dot segments, escapes or control characters" do
      ["images/../extras/1/1_5-#{'b' * 64}/button_set.json", "images/./1/x.png", "images/1/%2e%2e/x.png", "images/1/x\n.png"].each do |key|
        expect(Uploader.removable_by_destroyed_row?(bucket + key)).to eq(false), key
      end
    end

    it "reads the key from every stored address form" do
      prior_cdn = ENV['UPLOADS_S3_CDN']
      ENV['UPLOADS_S3_CDN'] = 'https://cdn.example.com'
      begin
        expect(Uploader.remote_key_for("https://lingolinq-dev-uploads.s3.amazonaws.com/images/1/a.png")).to eq('images/1/a.png')
        expect(Uploader.remote_key_for("https://s3.amazonaws.com/lingolinq-dev-uploads/images/1/a.png")).to eq('images/1/a.png')
        expect(Uploader.remote_key_for("https://cdn.example.com/images/1/a.png")).to eq('images/1/a.png')
      ensure
        ENV['UPLOADS_S3_CDN'] = prior_cdn
      end
    end

    it "knows which row a media key was uploaded for" do
      expect(Uploader.media_key_owner("images/1/2/1_12-#{'a' * 128}.png")).to eq(['ButtonImage', 12])
      expect(Uploader.media_key_owner("sounds/4/5/1_45_abc123-#{'a' * 128}v1699999999.mp3")).to eq(['ButtonSound', 45])
      expect(Uploader.media_key_owner("images/1/3/1_12-#{'a' * 128}.png")).to eq(nil) # folder digits disagree
      expect(Uploader.media_key_owner("extras/1/1_12-#{'a' * 128}.json")).to eq(nil)
      expect(Uploader.media_key_owner("images/1/2/1_12-short.png")).to eq(nil)
    end
  end
end
