require 'spec_helper'

describe ApiCall, :type => :model do
  it "should not error on insufficient data" do
    expect { ApiCall.log(nil, nil, nil, nil, nil) }.not_to raise_error
    req = OpenStruct.new
    expect { ApiCall.log(nil, nil, req, nil, nil) }.not_to raise_error
    c = ApiCall.last
    expect(c).to eq(nil)
  end
  
  it "should generate a log entry for the api call" do
    req = OpenStruct.new({
      :path => "/api/v1/bacon",
      :method => "post", 
      :url => "http://www.example.com/api/v1/bacon",
      :route_uri_pattern => "/api/v1/bacon(.:format)"
    })
    expect(req).to receive(:method).and_return('post')
    u = User.create
    res = OpenStruct.new({
      :code => '1234'
    })
    expect(ApiCall.log('asdf', u, req, res, 1.351)).to eq(true)
    c = ApiCall.last
    expect(c).not_to eq(nil)
    expect(c.user_id).to eq(u.id)
    expect(c.data).to eq({
      'route' => '/api/v1/bacon(.:format)',
      'method' => 'post',
      'access_token_prefix' => 'asdf'[0..7],
      'access_token_hash' => Digest::SHA256.hexdigest('asdf'),
      'status' => '1234',
      'time' => 1.351
    })
  end
  
  it "should not generate a log entry for non-api calls" do
    req = OpenStruct.new({
      :path => "/bacon",
      :method => "post", 
      :url => "http://www.example.com/api/v1/bacon"
    })
    u = User.create
    res = OpenStruct.new({
      :code => '1234'
    })
    expect(ApiCall.log('asdf', u, req, res, 1.351)).to eq(false)
    c = ApiCall.last
    expect(c).to eq(nil)
  end
  
  it "should not generate a log entry for non-authenticated calls" do
    req = OpenStruct.new({
      :path => "/api/v1/bacon",
      :method => "post", 
      :url => "http://www.example.com/api/v1/bacon"
    })
    u = User.create
    res = OpenStruct.new({
      :code => '1234'
    })
    expect(ApiCall.log(nil, u, req, res, 1.351)).to eq(false)
    c = ApiCall.last
    expect(c).to eq(nil)

    expect(ApiCall.log('asdf', nil, req, res, 1.351)).to eq(false)
    c = ApiCall.last
    expect(c).to eq(nil)
  end

  # Query strings have carried sign-in tokens (access_token before #1323, tmp_token still) and
  # some paths carry secrets, so only the matched route pattern is kept. The real router is
  # exercised in spec/requests/api_call_logging_spec.rb.
  it "records the route pattern and never the path or the query string" do
    req = OpenStruct.new({
      :path => "/api/v1/gifts/giftsecret",
      :url => "http://www.example.com/api/v1/gifts/giftsecret?access_token=secret-token-value&tmp_token=other-secret",
      :route_uri_pattern => "/api/v1/gifts/:id(.:format)"
    })
    allow(req).to receive(:method).and_return('get')
    u = User.create
    res = OpenStruct.new({:code => '200'})
    expect(ApiCall.log('asdf', u, req, res, 0.5)).to eq(true)
    c = ApiCall.last
    expect(c.data['route']).to eq('/api/v1/gifts/:id(.:format)')
    expect(c.data).not_to have_key('url')
    expect(c.data).not_to have_key('path')
    ['giftsecret', 'secret-token-value', 'other-secret'].each do |secret|
      expect(c.data.to_json).not_to include(secret)
    end
  end

  describe ".purge_old_calls!" do
    let(:user) { User.create }

    def call_at(time)
      c = ApiCall.create!(user_id: user.id, data: {'path' => '/api/v1/bacon'})
      c.update_columns(created_at: time, updated_at: time)
      c
    end

    it "deletes calls older than 2 months and keeps newer ones" do
      old = call_at(2.months.ago - 1.day)
      recent = call_at(2.months.ago + 1.day)
      expect(ApiCall.purge_old_calls!).to eq(1)
      expect(ApiCall.exists?(old.id)).to eq(false)
      expect(ApiCall.exists?(recent.id)).to eq(true)
    end

    it "deletes every old call across several batches" do
      old_ids = 3.times.map { call_at(3.months.ago).id }
      recent = call_at(1.day.ago)
      deletes = []
      counter = ->(*, payload) { deletes << payload[:sql] if payload[:sql] =~ /\ADELETE FROM "api_calls"/ }
      result = ActiveSupport::Notifications.subscribed(counter, 'sql.active_record') do
        ApiCall.purge_old_calls!(batch_size: 1)
      end
      expect(result).to eq(3)
      # One DELETE per batch, each still bounded by the cutoff.
      expect(deletes.length).to eq(3)
      deletes.each { |sql| expect(sql).to include('created_at') }
      expect(ApiCall.where(id: old_ids).count).to eq(0)
      expect(ApiCall.exists?(recent.id)).to eq(true)
    end

    it "deletes nothing and returns 0 while paused" do
      old = call_at(3.months.ago)
      RetentionPurgePause.pause!('api_calls')
      expect(Rails.logger).to receive(:warn).with(/ApiCall\.purge_old_calls! paused/)
      expect(ApiCall.purge_old_calls!).to eq(0)
      expect(ApiCall.exists?(old.id)).to eq(true)
    end

    it "is not paused by the other purge switches" do
      old = call_at(3.months.ago)
      RetentionPurgePause.pause!('ai_api_logs')
      RetentionPurgePause.pause!('cluster_locations')
      RetentionPurgePause.pause!('ai_focus_word_sets')
      expect(ApiCall.purge_old_calls!).to eq(1)
      expect(ApiCall.exists?(old.id)).to eq(false)
    end

    # A zero or negative window from the console would match every row.
    it "refuses a window under one month and a bad batch size" do
      [0, -1, 1.5, '2', nil, 1.second, 2.months].each do |months|
        expect { ApiCall.purge_old_calls!(months: months) }.to raise_error(ArgumentError)
      end
      [0, -1, nil, '10'].each do |size|
        expect { ApiCall.purge_old_calls!(batch_size: size) }.to raise_error(ArgumentError)
      end
    end
  end
end
