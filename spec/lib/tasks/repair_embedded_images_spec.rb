require 'spec_helper'
require 'rake'

# Pictures imported where S3 was not reachable were kept embedded (url nil, the data: URI in data)
# and, being older than upload_failed_at, are never picked up by retry_failed_uploads
# (lingolinq_mobile#3, step S6). repair:embedded_images hands them to that sweep.
describe 'repair:embedded_images' do
  include ActiveSupport::Testing::TimeHelpers

  let(:u) { User.create }
  let(:svg) { 'data:image/svg+xml,' + CGI.escape('<svg xmlns="http://www.w3.org/2000/svg"><circle cx="5" cy="5" r="4"/></svg>') }
  let(:png) { "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==" }
  let(:out) { StringIO.new }

  before(:all) do
    Rails.application.load_tasks unless Rake::Task.task_defined?('repair:embedded_images')
  end

  before(:each) do
    allow(Uploader).to receive(:client_uploads_configured?).and_return(true)
  end

  # The shape the September library import left behind: url nil, the picture in data and
  # settings['data_uri'], no upload_failed_at, last changed long ago.
  def stuck_image(data = nil, settings = {})
    data ||= svg
    bi = ButtonImage.create(user: u, data: data, settings: {'content_type' => 'image/svg+xml', 'data_uri' => data}.merge(settings))
    Worker.flush_queues
    bi.update_column(:updated_at, 2.months.ago)
    bi.reload
  end

  def upload_jobs(record)
    ['slow', 'default', 'priority'].flat_map { |q| Resque.peek(q, 0, 1000).to_a }.select do |job|
      args = job['args'] || []
      args[0] == record.class.to_s && args[2].is_a?(Hash) && args[2]['id'] == record.id && args[2]['method'] == 'upload_to_remote'
    end
  end

  def all_jobs
    ['slow', 'default', 'priority', 'whenever'].flat_map { |q| Resque.peek(q, 0, 1000).to_a }
  end

  def run_repair(**opts)
    EmbeddedImageRepair.new(out: out, **opts).run
  end

  # (1)
  it "saves and queues nothing on a dry run" do
    bi = stuck_image
    before = bi.updated_at
    Rake::Task['repair:embedded_images'].reenable
    expect { Rake::Task['repair:embedded_images'].invoke }.to output(/DRY RUN/).to_stdout
    bi.reload
    expect(bi.updated_at).to eq(before)
    expect(bi.settings['upload_failed_at']).to eq(nil)
    expect(all_jobs).to eq([])
  end

  it "reports the stuck pictures by shape on a dry run" do
    stuck_image
    stuck_image(png, {'content_type' => 'image/png'})
    report = run_repair
    expect(report[:stuck]).to eq(2)
    expect(report[:eligible]).to eq(2)
    expect(report[:content_types]).to eq({'image/svg+xml' => 1, 'image/png' => 1})
    expect(report[:marked]).to eq(0)
    expect(out.string).to match(/DRY RUN/)
  end

  # (2)
  it "marks a stuck SVG as failed with no tries yet and queues no upload when it is saved" do
    bi = stuck_image
    now = Time.now.utc.change(usec: 0)
    report = travel_to(now) { run_repair(apply: true) }
    expect(report[:marked]).to eq(1)
    bi.reload
    expect(bi.settings['upload_failed_at']).to eq((now - 2.hours).to_i)
    expect(bi.settings['upload_failures']).to eq(nil)
    expect(bi.settings['upload_retry_at']).to eq(nil)
    expect(bi.url).to eq(nil)
    expect(bi.data).to eq(svg)
    expect(upload_jobs(bi)).to eq([])
    bi.save
    expect(upload_jobs(bi)).to eq([])
  end

  # (3)
  it "hands a marked picture to retry_failed_uploads" do
    bi = stuck_image
    ButtonImage.retry_failed_uploads
    expect(upload_jobs(bi)).to eq([])
    run_repair(apply: true)
    ButtonImage.retry_failed_uploads
    expect(upload_jobs(bi).length).to eq(1)
    expect(upload_jobs(bi)[0]['args'][2]['arguments']).to eq([Uploadable::UPLOAD_FROM_STORED_DATA_URI])
    expect(bi.reload.settings['upload_failures']).to eq(1)
  end

  # (4)
  it "leaves a picture marked by an earlier run alone, and never resets its tries" do
    bi = stuck_image
    run_repair(apply: true)
    bi.reload
    marked_at = bi.settings['upload_failed_at']
    bi.settings['upload_failures'] = 2
    bi.settings['upload_retry_at'] = 1.hour.ago.to_i
    bi.save
    Worker.flush_queues
    report = run_repair(apply: true)
    expect(report[:marked]).to eq(0)
    expect(report[:already_marked]).to eq(1)
    bi.reload
    expect(bi.settings['upload_failures']).to eq(2)
    expect(bi.settings['upload_failed_at']).to eq(marked_at)
    expect(upload_jobs(bi)).to eq([])
  end

  # (5)
  it "leaves stored, url-blank, empty and rejected pictures untouched" do
    stored = ButtonImage.create(user: u, url: 'https://images.example.com/pic.png', settings: {'content_type' => 'image/png'})
    blank_url = stuck_image
    blank_url.update_column(:url, '')
    empty = ButtonImage.create(user: u, settings: {'content_type' => 'image/png'})
    rejected = stuck_image(svg, {'errored_pending_url' => svg})
    huge = 'data:image/svg+xml;base64,' + Base64.strict_encode64('<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0' + (' L1 1' * 1_100_000) + '"/></svg>')
    too_big = stuck_image(huge)
    not_data = stuck_image('https://images.example.com/not-a-data-uri.png')
    Worker.flush_queues
    records = [stored, blank_url, empty, rejected, too_big, not_data].map(&:reload)
    stamps = records.map(&:updated_at)
    report = run_repair(apply: true, queue: true)
    expect(report[:marked]).to eq(0)
    expect(report[:url_blank]).to eq(1)
    expect(report[:errored_pending_url]).to eq(1)
    expect(report[:over_5mb]).to eq(1)
    expect(report[:not_data_uri]).to eq(1)
    records.each_with_index do |record, idx|
      record.reload
      expect(record.updated_at).to eq(stamps[idx])
      expect(record.settings['upload_failed_at']).to eq(nil)
      expect(upload_jobs(record)).to eq([])
    end
  end

  # (6)
  it "queues each marked picture through the sweep's own counting, a batch at a time" do
    images = 3.times.map { stuck_image }
    repair = EmbeddedImageRepair.new(out: out, apply: true, queue: true, batch_size: 2, pause_seconds: 7)
    sizes = [0, 6000, 0]
    allow(repair).to receive(:slow_queue_size) { sizes.shift || 0 }
    queued_at_pause = []
    repair.sleeper = lambda do |seconds|
      expect(seconds).to eq(7)
      queued_at_pause << images.map { |i| upload_jobs(i).length }.sum
    end
    report = repair.run
    expect(report[:queued]).to eq(3)
    expect(queued_at_pause).to eq([2])
    images.each do |bi|
      expect(upload_jobs(bi).length).to eq(1)
      expect(bi.reload.settings['upload_failures']).to eq(1)
      expect(bi.settings['upload_retry_at']).to be_present
    end
    # A second run inside the back-off queues nothing more.
    Worker.flush_queues
    expect(EmbeddedImageRepair.new(out: out, apply: true, queue: true).run[:queued]).to eq(0)
  end

  it "does not mark or queue without APPLY" do
    bi = stuck_image
    report = run_repair(queue: true)
    expect(report[:queued]).to eq(0)
    expect(bi.reload.settings['upload_failed_at']).to eq(nil)
    other = stuck_image
    run_repair(apply: true)
    Worker.flush_queues
    report = run_repair(queue: true)
    expect(report[:queued]).to eq(0)
    expect(upload_jobs(bi)).to eq([])
    expect(upload_jobs(other)).to eq([])
  end

  def board_with(image)
    b = Board.create(user: u, public: true)
    b.process({'buttons' => [{'id' => 1, 'label' => 'cat', 'image_id' => image.global_id}]})
    b.reload
  end

  def set_images(board)
    board.reload.board_downstream_button_set.reload.buttons(false).map { |btn| btn['image'] }
  end

  def board_urls(board)
    json = JsonApi::Board.as_json(Board.find(board.id), wrapper: true, permissions: u)
    (json['images'].map { |i| i['url'] } + json['board']['image_urls'].values).compact
  end

  def upload_successfully(bi)
    allow(Typhoeus).to receive(:post).and_return(OpenStruct.new(success?: true))
    bi.reload.upload_to_remote(Uploadable::UPLOAD_FROM_STORED_DATA_URI)
    Worker.flush_queues
    bi.reload
  end

  # (7)
  env_wrap('UPLOADS_S3_BUCKET' => 'uploads-bucket', 'UPLOADS_S3_CDN' => 'https://cdn.example.test', 'OPENSYMBOLS_S3_BUCKET' => nil, 'OPENSYMBOLS_S3_CDN' => nil) do
    it "refreshes the button sets of boards whose pictures now have a url" do
      bi = stuck_image
      board = board_with(bi)
      BoardDownstreamButtonSet.update_for(board.global_id)
      Worker.flush_queues
      expect(set_images(board)).to eq([nil])
      expect(board_urls(board)).to all(start_with('data:'))

      run_repair(apply: true, queue: true)
      bi = upload_successfully(bi)
      expect(bi.url).to match(/\Ahttps:\/\//)
      expect(bi.data).to eq(nil)

      report = run_repair(apply: true, refresh: true)
      expect(report[:refreshed]).to eq(1)
      expect(Resque.peek('slow', 0, 100).to_a.map { |j| j['args'][2]['method'] }).to eq(['update_for'])
      Worker.process_queues
      expect(set_images(board)).to eq([Uploader.fronted_url(bi.url)])
      expect(board_urls(board)).not_to be_empty
      expect(board_urls(board).grep(/\Adata:/)).to eq([])
    end

    it "also refreshes the boards above an affected board, whose sets hold its buttons" do
      bi = stuck_image
      sub = board_with(bi)
      root = Board.create(user: u, public: true)
      root.process({'buttons' => [{'id' => 1, 'label' => 'more', 'load_board' => {'id' => sub.global_id, 'key' => sub.key}}]})
      Worker.process_queues
      expect(sub.reload.settings['immediately_upstream_board_ids']).to eq([root.global_id])
      BoardDownstreamButtonSet.update_for(root.global_id)
      BoardDownstreamButtonSet.update_for(sub.global_id)
      Worker.flush_queues
      expect(root.reload.board_downstream_button_set.buttons(false).map { |b| b['image'] }).to eq([nil, nil])

      run_repair(apply: true, queue: true)
      bi = upload_successfully(bi)
      report = run_repair(apply: true, refresh: true)
      expect(report[:refreshed]).to eq(2)
      Worker.process_queues
      expect(root.reload.board_downstream_button_set.reload.buttons(false).map { |b| b['image'] }).to eq([nil, Uploader.fronted_url(bi.url)])
    end
  end
end
