require 'spec_helper'

describe JsonApi::ButtonSet do
  it "should have defined pagination defaults" do
    expect(JsonApi::ButtonSet::TYPE_KEY).to eq('buttonset')
    expect(JsonApi::ButtonSet::DEFAULT_PAGE).to eq(1)
    expect(JsonApi::ButtonSet::MAX_PAGE).to eq(1)
  end

  describe "build_json" do
    it 'should send encryption settings' do
      bs = BoardDownstreamButtonSet.create
      bs.data['extra_data_encryption'] = ExternalNonce.init_client_encryption
      bs.save
      json = JsonApi::ButtonSet.build_json(bs)
      expect(json.keys).not_to be_include('hat')
      expect(json['encryption_settings']).to eq(bs.data['extra_data_encryption'])
      expect(json['board_ids']).to eq([])
    end

    env_wrap('UPLOADS_S3_BUCKET' => 'uploads-bucket', 'UPLOADS_S3_CDN' => 'https://cdn.example.test', 'OPENSYMBOLS_S3_BUCKET' => 'symbols-bucket', 'OPENSYMBOLS_S3_CDN' => 'https://symbols.example.test') do
      it 'should send the bucket to CDN address map for stored button files' do
        bs = BoardDownstreamButtonSet.create
        json = JsonApi::ButtonSet.build_json(bs)
        expect(json['image_url_map']).to eq([
          ['https://uploads-bucket.s3.amazonaws.com/', 'https://cdn.example.test/'],
          ['https://s3.amazonaws.com/uploads-bucket/', 'https://cdn.example.test/'],
          ['https://symbols-bucket.s3.amazonaws.com/', 'https://symbols.example.test/'],
          ['https://s3.amazonaws.com/symbols-bucket/', 'https://symbols.example.test/']
        ])
      end
    end

    env_wrap('UPLOADS_S3_BUCKET' => 'uploads-bucket', 'UPLOADS_S3_CDN' => nil, 'OPENSYMBOLS_S3_BUCKET' => nil, 'OPENSYMBOLS_S3_CDN' => nil) do
      it 'should send an empty address map when no CDN is configured' do
        bs = BoardDownstreamButtonSet.create
        json = JsonApi::ButtonSet.build_json(bs)
        expect(json['image_url_map']).to eq([])
      end
    end
  end
end
