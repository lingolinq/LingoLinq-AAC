require 'spec_helper'

describe JsonApi::Image do
  it "should have defined pagination defaults" do
    expect(JsonApi::Image::TYPE_KEY).to eq('image')
    expect(JsonApi::Image::DEFAULT_PAGE).to eq(25)
    expect(JsonApi::Image::MAX_PAGE).to eq(50)
  end

  describe "build_json" do
    it "should not included unlisted settings" do
      i = ButtonImage.new(settings: {'hat' => 'black'})
      expect(JsonApi::Image.build_json(i).keys).not_to be_include('hat')
    end
    
    it "should include appropriate values" do
      i = ButtonImage.new(settings: {})
      ['id', 'url', 'license'].each do |key|
        expect(JsonApi::Image.build_json(i).keys).to be_include(key)
      end
    end

    # F6: Uploadable#record_upload_rejection keeps the reason; the app says the picture is too large.
    it "tells only the picture's editors that it was too large to store" do
      owner = User.create
      other = User.create
      i = ButtonImage.create(user: owner, settings: {'content_type' => 'image/png', 'upload_rejection_reason' => 'too_large'})
      expect(JsonApi::Image.build_json(i, :permissions => owner)['upload_error']).to eq('too_large')
      expect(JsonApi::Image.build_json(i, :permissions => other)['upload_error']).to eq(nil)
      expect(JsonApi::Image.build_json(i)['upload_error']).to eq(nil)
      i.settings['upload_rejection_reason'] = 'too_large_no_size'
      i.save
      expect(JsonApi::Image.build_json(i, :permissions => owner)['upload_error']).to eq('too_large_no_size')
      i.settings['upload_rejection_reason'] = 'fetch_failed'
      i.save
      expect(JsonApi::Image.build_json(i, :permissions => owner)['upload_error']).to eq(nil)
      i.settings.delete('upload_rejection_reason')
      i.save
      expect(JsonApi::Image.build_json(i, :permissions => owner)['upload_error']).to eq(nil)
    end

    it "includes preserve_source_image only when the image is stamped" do
      plain = ButtonImage.new(settings: {})
      expect(JsonApi::Image.build_json(plain).keys).not_to be_include('preserve_source_image')

      kept = ButtonImage.new(settings: {'preserve_source_image' => true})
      expect(JsonApi::Image.build_json(kept)['preserve_source_image']).to eq(true)
    end
    
    it "should include permissions" do
      u = User.new
      i = ButtonImage.new(settings: {})
      json = JsonApi::Image.build_json(i, :permissions => u)
      expect(json['permissions']['view']).to eq(true)
    end

    it "should return metadata for pending uploads" do
      u = User.create
      i = ButtonImage.new(user: u, settings: {'hat' => 'black', 'content_type' => 'image/png', 'pending' => true, 'pending_url' => 'http://www.pic.com'})
      i.instance_variable_set('@remote_upload_possible', true)
      i.save
      expect(i.pending_upload?).to eq(true)
      # The upload form goes only to someone who can edit the record (approved spec change, 2026-10-30).
      json = JsonApi::Image.as_json(i, :wrapper => true, :permissions => u)
      expect(json['meta']).not_to eq(nil)
      expect(json['meta']['remote_upload']).not_to eq(nil)
    end

    it 'should revert to a fallback image if the protected_source is not in the provided list' do
      i = ButtonImage.new(url: 'http://www.example.com/pic.png', settings: {'protected' => true, 'protected_source' => 'asdf'})
      hash = JsonApi::Image.build_json(i, :allowed_sources => ['qwert'])
      expect(hash['url']).to eq(nil)
      expect(hash['protected']).to eq(false)
      expect(hash['protected_source']).to eq(nil)
      expect(hash['fallback']).to eq(true)
    end

    # Regression guard. A protected image with NO recorded protected_source must
    # still fall back — the rest of the codebase treats a blank source as lessonpix
    # (Board#track_protected_sources), so exempting it here would serve a gated
    # library symbol to a viewer with no subscription. Every other example in this
    # file uses a non-blank source, which is exactly why a change that special-cased
    # the blank one landed green.
    it 'should revert to a fallback image when protected but the protected_source is BLANK' do
      i = ButtonImage.new(url: 'http://www.example.com/pic.png', settings: {'protected' => true, 'fallback' => {'url' => 'http://www.example.com/fallback.png'}})
      hash = JsonApi::Image.build_json(i, :allowed_sources => [])
      expect(hash['url']).to eq('http://www.example.com/fallback.png')
      expect(hash['protected']).to eq(false)
      expect(hash['fallback']).to eq(true)
    end

    it 'should revert to a fallback image when protected with a blank protected_source and no allowed sources are known' do
      u = User.create
      i = ButtonImage.new(url: 'http://www.example.com/pic.png', settings: {'protected' => true, 'fallback' => {'url' => 'http://www.example.com/fallback.png'}})
      hash = JsonApi::Image.build_json(i, :permissions => u)
      expect(hash['url']).to eq('http://www.example.com/fallback.png')
      expect(hash['fallback']).to eq(true)
    end

    # The other half of the same story: a user's own upload is NOT protected, so it
    # never reaches the fallback branch and always serves its real url. `generate_defaults`
    # gives it a 'private' LICENSE but leaves settings['protected'] unset.
    it 'should serve the real url for a user upload (private license, not protected)' do
      u = User.create
      i = ButtonImage.process_new({'url' => 'http://www.example.com/my-photo.png', 'content_type' => 'image/png'}, {:user => u})
      expect(i.protected?).to eq(false)
      expect(i.settings['license']['type']).to eq('private')
      hash = JsonApi::Image.build_json(i, :allowed_sources => [])
      expect(hash['url']).to eq('http://www.example.com/my-photo.png')
      expect(hash['fallback']).to eq(nil)
    end

    # Regression: form-encoded / legacy clients store protected as the string "false".
    # `!!"false"` is true in Ruby, which blanked the speak-mode URL for a real symbol
    # (lingolinq_admin/animals shark, 2026-07-30). protected? and process must cast.
    it 'should serve the real url when settings protected is the string false' do
      i = ButtonImage.new(url: 'http://www.example.com/shark.svg', settings: {
        'protected' => 'false',
        'protected_source' => '',
        'content_type' => 'image/svg+xml'
      })
      expect(i.protected?).to eq(false)
      hash = JsonApi::Image.build_json(i, :allowed_sources => [])
      expect(hash['url']).to eq('http://www.example.com/shark.svg')
      expect(hash['fallback']).to eq(nil)
      expect(hash['protected']).to eq(false)
    end

    it 'should cast string false to boolean false on process_new' do
      u = User.create
      i = ButtonImage.process_new({
        'url' => 'http://www.example.com/shark2.svg',
        'content_type' => 'image/svg+xml',
        'protected' => 'false',
        'protected_source' => ''
      }, {:user => u})
      expect(i.settings['protected']).to eq(false)
      expect(i.protected?).to eq(false)
    end

    it 'should still treat string true as protected' do
      i = ButtonImage.new(url: 'http://www.example.com/pic.png', settings: {
        'protected' => 'true',
        'protected_source' => 'lessonpix'
      })
      expect(i.protected?).to eq(true)
      hash = JsonApi::Image.build_json(i, :allowed_sources => [])
      expect(hash['url']).to eq(nil)
      expect(hash['fallback']).to eq(true)
    end

    it 'should revert to a fallback image if no list provided and the user does not have access to the protected_source' do
      u = User.create
      User.purchase_extras({'premium_symbols' => true, 'user_id' => u.global_id})
      u.reload
      i = ButtonImage.new(url: 'http://www.example.com/pic.png', settings: {'protected' => true, 'protected_source' => 'asdf'})
      hash = JsonApi::Image.build_json(i, :permissions => u)
      expect(hash['url']).to eq(nil)
      expect(hash['protected']).to eq(false)
      expect(hash['protected_source']).to eq(nil)
      expect(hash['fallback']).to eq(true)
    end

    it 'should use the protected source if allowed for one of the supervisees' do
      u = User.create
      u2 = User.create
      User.link_supervisor_to_user(u, u2)
      User.purchase_extras({'premium_symbols' => true, 'user_id' => u2.global_id})
      u2.reload
      u.reload
      i = ButtonImage.new(url: 'http://www.example.com/pic.png', settings: {'protected' => true, 'protected_source' => 'pcs'})
      hash = JsonApi::Image.build_json(i, :permissions => u)
      expect(hash['url']).to eq('http://www.example.com/pic.png')
      expect(hash['protected']).to eq(true)
      expect(hash['protected_source']).to eq('pcs')
      expect(hash['fallback']).to eq(nil)
    end

    it 'should return the actual image if allowed for the user' do
      u = User.create
      User.purchase_extras({'premium_symbols' => true, 'user_id' => u.global_id})
      u.reload
      i = ButtonImage.new(url: 'http://www.example.com/pic.png', settings: {'protected' => true, 'protected_source' => 'pcs'})
      hash = JsonApi::Image.build_json(i, :permissions => u)
      expect(hash['url']).to eq('http://www.example.com/pic.png')
      expect(hash['protected']).to eq(true)
      expect(hash['protected_source']).to eq('pcs')
      expect(hash['fallback']).to eq(nil)
    end

    it 'should return the actual image if in the provided list' do
      i = ButtonImage.new(url: 'http://www.example.com/pic.png', settings: {'protected' => true, 'protected_source' => 'asdf'})
      hash = JsonApi::Image.build_json(i, :allowed_sources => ['asdf'])
      expect(hash['url']).to eq('http://www.example.com/pic.png')
      expect(hash['protected']).to eq(true)
      expect(hash['protected_source']).to eq('asdf')
      expect(hash['fallback']).to eq(nil)
    end

    it 'should include correct alternates' do
      i = ButtonImage.new(url: 'http://www.example.com/pic.png', settings: {
        'protected' => true, 'protected_source' => 'asdf',
        'library_alternates' => {
          'symbolstix' => {
            'url' => 'http://www.example.com/symbolstix/pic.png'
          }
        }
      })
      hash = JsonApi::Image.build_json(i, :include_other_sources => true, :allowed_sources => ['asdf', 'symbolstix'], :preferred_source => 'xx')
      expect(hash['url']).to eq('http://www.example.com/pic.png')
      expect(hash['protected']).to eq(true)
      expect(hash['protected_source']).to eq('asdf')
      # Alternates without license inherit main image license
      expect(hash['alternates']).to eq([
        {'content_type' => nil, 'library' => 'symbolstix', 'license' => {'type' => 'private'}, 'url' => 'http://www.example.com/symbolstix/pic.png'},
        {'content_type' => nil, 'library' => 'original', 'license' => {'type'=> 'private'}, 'url' => 'http://www.example.com/pic.png'},
        {'content_type' => nil, 'library' => 'asdf', 'license' => {'type' => 'private'}, 'url' => 'http://www.example.com/pic.png'},
      ])
    end

    it 'should return the preferred library as default if specified' do
      i = ButtonImage.new(url: 'http://www.example.com/pic.png', settings: {
        'protected' => true, 'protected_source' => 'asdf',
        'library_alternates' => {
          'symbolstix' => {
            'url' => 'http://www.example.com/symbolstix/pic.png'
          }
        }
      })
      hash = JsonApi::Image.build_json(i, :include_other_sources => true, :allowed_sources => ['asdf', 'symbolstix'], :preferred_source => 'symbolstix')
      expect(hash['url']).to eq('http://www.example.com/symbolstix/pic.png')
      expect(hash['protected']).to eq(true)
      expect(hash['protected_source']).to eq('symbolstix')
      # Alternates without license inherit main image license
      expect(hash['alternates']).to eq([
        {'content_type' => nil, 'library' => 'symbolstix', 'license' => {'type' => 'private'}, 'url' => 'http://www.example.com/symbolstix/pic.png'},
        {'content_type' => nil, 'library' => 'original', 'license' => {'type'=> 'private'}, 'url' => 'http://www.example.com/pic.png'},
        {'content_type' => nil, 'library' => 'asdf', 'license' => {'type' => 'private'}, 'url' => 'http://www.example.com/pic.png'},
      ])
    end

    it 'should include an original alternate when default is changed' do
      i = ButtonImage.new(url: 'http://www.example.com/pic.png', settings: {
        'protected' => true, 'protected_source' => 'asdf',
        'library_alternates' => {
          'symbolstix' => {
            'url' => 'http://www.example.com/symbolstix/pic.png'
          }
        }
      })
      hash = JsonApi::Image.build_json(i, :include_other_sources => true, :allowed_sources => ['asdf', 'symbolstix'], :preferred_source => 'symbolstix')
      expect(hash['url']).to eq('http://www.example.com/symbolstix/pic.png')
      expect(hash['protected']).to eq(true)
      expect(hash['protected_source']).to eq('symbolstix')
      # Alternates without license inherit main image license
      expect(hash['alternates']).to eq([
        {'content_type' => nil, 'library' => 'symbolstix', 'license' => {'type' => 'private'}, 'url' => 'http://www.example.com/symbolstix/pic.png'},
        {'content_type' => nil, 'library' => 'original', 'license' => {'type'=> 'private'}, 'url' => 'http://www.example.com/pic.png'},
        {'content_type' => nil, 'library' => 'asdf', 'license' => {'type' => 'private'}, 'url' => 'http://www.example.com/pic.png'},
      ])
    end
  end
end
