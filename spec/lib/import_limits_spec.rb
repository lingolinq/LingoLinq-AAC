require 'spec_helper'
require 'zip'

# Board and sound import read uploaded zip files. ImportLimits bounds what one import may open and
# read; it applies only inside an import (Converters::Utils.remote_to_boards, Uploader.remote_zip),
# so the same zip reader used by PDF export of server-built OBZ files is not limited.
# Archives are generated here, never committed as fixtures.
describe ImportLimits do
  def write_zip(dir, name, entries)
    path = File.join(dir, name)
    Zip::OutputStream.open(path) do |zos|
      entries.each do |entry_name, data|
        zos.put_next_entry(entry_name)
        zos.write(data)
      end
    end
    path
  end

  # An OBZ whose one board lists `refs` images that all point at the same file.
  def obz_with_repeated_image(dir, image_bytes, refs)
    board = OBF::Utils.obf_shell
    board['id'] = '1'
    board['name'] = 'Test Board'
    board['images'] = (1..refs).map { |i| { 'id' => "img#{i}", 'path' => 'images/pic.png', 'content_type' => 'image/png', 'width' => 10, 'height' => 10 } }
    manifest = { 'format' => 'open-board-0.1', 'root' => 'boards/1.obf', 'paths' => { 'boards' => { '1' => 'boards/1.obf' } } }
    write_zip(dir, 'set.obz', [['manifest.json', manifest.to_json], ['boards/1.obf', board.to_json], ['images/pic.png', 'x' * image_bytes]])
  end

  def obz_response(path)
    OpenStruct.new(body: File.binread(path), headers: { 'Content-Type' => 'application/obz' }, success?: true, code: 200)
  end

  around(:each) do |example|
    Dir.mktmpdir { |dir| @dir = dir; example.run }
  end

  it "does not limit reads outside an import" do
    stub_const('ImportLimits::MAX_ENTRY_BYTES', 100)
    stub_const('ImportLimits::MAX_READ_BYTES', 100)
    path = write_zip(@dir, 'a.zip', [['big.txt', 'y' * 1000]])
    OBF::Utils.load_zip(path) do |zipper|
      expect(zipper.read('big.txt').bytesize).to eq(1000)
      expect(zipper.read('big.txt').bytesize).to eq(1000)
    end
  end

  it "refuses an entry larger than the per-entry cap" do
    stub_const('ImportLimits::MAX_ENTRY_BYTES', 500)
    path = write_zip(@dir, 'a.zip', [['big.txt', 'y' * 1000]])
    expect {
      ImportLimits.during_import do
        OBF::Utils.load_zip(path) { |zipper| zipper.read('big.txt') }
      end
    }.to raise_error(Progress::ProgressError)
  end

  it "counts every read, so reading the same entry again uses the budget again" do
    stub_const('ImportLimits::MAX_READ_BYTES', 1000)
    stub_const('ImportLimits::MIN_READ_CHARGE', 1)
    path = write_zip(@dir, 'a.zip', [['part.txt', 'y' * 600]])
    reads = 0
    expect {
      ImportLimits.during_import do
        OBF::Utils.load_zip(path) do |zipper|
          zipper.read('part.txt'); reads += 1
          zipper.read('part.txt'); reads += 1
        end
      end
    }.to raise_error(Progress::ProgressError)
    expect(reads).to eq(1)
  end

  it "charges read_as_data too" do
    stub_const('ImportLimits::MAX_READ_BYTES', 1000)
    stub_const('ImportLimits::MIN_READ_CHARGE', 1)
    path = write_zip(@dir, 'a.zip', [['part.png', 'y' * 600]])
    expect {
      ImportLimits.during_import do
        OBF::Utils.load_zip(path) do |zipper|
          zipper.read_as_data('part.png')
          zipper.read_as_data('part.png')
        end
      end
    }.to raise_error(Progress::ProgressError)
  end

  it "refuses an archive declaring more entries than the cap before opening it" do
    stub_const('ImportLimits::MAX_ENTRIES', 10)
    path = write_zip(@dir, 'a.zip', (1..11).map { |i| ["f#{i}.txt", 'z'] })
    expect(Zip::File).not_to receive(:open)
    expect {
      ImportLimits.during_import { OBF::Utils.load_zip(path) { |zipper| } }
    }.to raise_error(Progress::ProgressError)
  end

  it "ends the import scope when the block raises" do
    stub_const('ImportLimits::MAX_ENTRY_BYTES', 500)
    path = write_zip(@dir, 'a.zip', [['big.txt', 'y' * 1000]])
    expect { ImportLimits.during_import { OBF::Utils.load_zip(path) { |zipper| zipper.read('big.txt') } } }.to raise_error(Progress::ProgressError)
    expect(ImportLimits.active?).to eq(false)
    OBF::Utils.load_zip(path) { |zipper| expect(zipper.read('big.txt').bytesize).to eq(1000) }
  end

  it "reads a real board set under the real caps" do
    path = Rails.root.join('public', 'system-boards', 'periodic-table.obz').to_s
    result = nil
    ImportLimits.during_import do
      result = OBF::External.from_obz(path, {})
      expect(ImportLimits.read_bytes).to be > 0
      expect(ImportLimits.read_bytes).to be < ImportLimits::MAX_READ_BYTES / 10
    end
    expect(result['boards'].length).to be > 0
  end

  it "charges at least MIN_READ_CHARGE per read, so many empty reads use up the budget" do
    stub_const('ImportLimits::MAX_READ_BYTES', 100_000)
    stub_const('ImportLimits::MIN_READ_CHARGE', 10_000)
    path = write_zip(@dir, 'a.zip', [['empty.txt', '']])
    reads = 0
    expect {
      ImportLimits.during_import do
        OBF::Utils.load_zip(path) { |zipper| 20.times { zipper.read('empty.txt'); reads += 1 } }
      end
    }.to raise_error(Progress::ProgressError)
    expect(reads).to eq(10)
  end

  it "refuses a board JSON entry over its own cap" do
    stub_const('ImportLimits::MAX_JSON_ENTRY_BYTES', 500)
    path = write_zip(@dir, 'a.obz', [['boards/1.obf', 'y' * 1000], ['images/a.png', 'y' * 1000]])
    ImportLimits.during_import do
      OBF::Utils.load_zip(path) { |zipper| expect(zipper.read('images/a.png').bytesize).to eq(1000) }
    end
    expect {
      ImportLimits.during_import { OBF::Utils.load_zip(path) { |zipper| zipper.read('boards/1.obf') } }
    }.to raise_error(Progress::ProgressError)
  end

  it "refuses board JSON over its total across the import" do
    stub_const('ImportLimits::MAX_JSON_BYTES', 1500)
    path = write_zip(@dir, 'a.obz', [['boards/1.obf', 'y' * 1000], ['boards/2.json', 'y' * 1000]])
    expect {
      ImportLimits.during_import do
        OBF::Utils.load_zip(path) { |zipper| zipper.read('boards/1.obf'); zipper.read('boards/2.json') }
      end
    }.to raise_error(Progress::ProgressError)
  end

  it "refuses a board listing more buttons than the cap, and parses one at the cap" do
    stub_const('ImportLimits::MAX_BOARD_ITEMS', 3)
    board = OBF::Utils.obf_shell
    board['buttons'] = (1..3).map { |i| { 'id' => i.to_s, 'label' => "b#{i}" } }
    ImportLimits.during_import { expect(OBF::Utils.parse_obf(board.to_json)['buttons'].length).to eq(3) }
    board['buttons'] << { 'id' => '4', 'label' => 'b4' }
    expect { ImportLimits.during_import { OBF::Utils.parse_obf(board.to_json) } }.to raise_error(Progress::ProgressError)
    expect(OBF::Utils.parse_obf(board.to_json)['buttons'].length).to eq(4)
  end

  it "looks zip entries up by exact name inside an import, never as a pattern" do
    path = write_zip(@dir, 'a.obz', [['boards/1.obf', '{}'], ['boards/2.obf', '{}']])
    expect_any_instance_of(Zip::File).not_to receive(:glob)
    ImportLimits.during_import do
      OBF::Utils.load_zip(path) do |zipper|
        expect(zipper.read('boards/1.obf')).to eq('{}')
        expect(zipper.read('boards/*.obf')).to eq(nil)
        expect(zipper.read('boards/{1,2}.obf')).to eq(nil)
      end
    end
  end

  it "finds an entry whose name has non-ASCII characters by exact name" do
    path = write_zip(@dir, 'a.obz', [["images/ni\u00f1o.png", 'png-bytes'], ['images/plain.png', 'other']])
    ImportLimits.during_import do
      OBF::Utils.load_zip(path) do |zipper|
        expect(zipper.read("images/ni\u00f1o.png")).to eq('png-bytes')
        expect(zipper.read('images/plain.png')).to eq('other')
      end
    end
  end

  it "refuses board JSON that does not parse to a board object" do
    stub_const('ImportLimits::MAX_BOARD_ITEMS', 3)
    double_encoded = board_json(1, images: 4).to_json
    expect { ImportLimits.during_import { OBF::Utils.parse_obf(double_encoded) } }.to raise_error(Progress::ProgressError)
    expect { ImportLimits.during_import { OBF::Utils.parse_obf('[1,2]') } }.to raise_error(Progress::ProgressError)
  end

  def board_json(id, buttons: 0, images: 0, pad: 0)
    board = OBF::Utils.obf_shell
    board['id'] = id.to_s
    board['name'] = 'Test Board ' + ('x' * pad)
    board['buttons'] = (1..buttons).map { |i| { 'id' => "#{id}-#{i}", 'label' => "b#{i}" } }
    board['images'] = (1..images).map { |i| { 'id' => "#{id}-img#{i}", 'width' => 10, 'height' => 10 } }
    board.to_json
  end

  it "caps parsed board JSON whatever its entry is named" do
    stub_const('ImportLimits::MAX_JSON_ENTRY_BYTES', 500)
    path = write_zip(@dir, 'a.obz', [['boards/1', board_json(1, pad: 1000)]])
    expect {
      ImportLimits.during_import do
        OBF::Utils.load_zip(path) { |zipper| OBF::Utils.parse_obf(zipper.read('boards/1')) }
      end
    }.to raise_error(Progress::ProgressError)
  end

  it "caps parsed board JSON across the import whatever the entries are named" do
    stub_const('ImportLimits::MAX_JSON_BYTES', 1500)
    path = write_zip(@dir, 'a.obz', [['boards/1', board_json(1, pad: 900)], ['boards/2', board_json(2, pad: 900)]])
    expect {
      ImportLimits.during_import do
        OBF::Utils.load_zip(path) do |zipper|
          OBF::Utils.parse_obf(zipper.read('boards/1'))
          OBF::Utils.parse_obf(zipper.read('boards/2'))
        end
      end
    }.to raise_error(Progress::ProgressError)
  end

  it "checks item counts on each board's own JSON, not on the set-wide lists from_external is given" do
    stub_const('ImportLimits::MAX_BOARD_ITEMS', 3)
    set_wide = JSON.parse(board_json(1, images: 4))
    ImportLimits.during_import { expect(OBF::Utils.parse_obf(set_wide)['images'].length).to eq(4) }
    expect { ImportLimits.during_import { OBF::Utils.parse_obf(board_json(1, images: 4)) } }.to raise_error(Progress::ProgressError)
  end

  it "refuses an import with more boards than the cap" do
    stub_const('ImportLimits::MAX_BOARDS', 2)
    expect {
      ImportLimits.during_import { 3.times { |i| OBF::Utils.parse_obf(board_json(i)) } }
    }.to raise_error(Progress::ProgressError)
    ImportLimits.during_import { 2.times { |i| OBF::Utils.parse_obf(board_json(i)) } }
  end

  it "refuses an import with more buttons in total than the cap" do
    stub_const('ImportLimits::MAX_IMPORT_BUTTONS', 5)
    expect {
      ImportLimits.during_import { 2.times { |i| OBF::Utils.parse_obf(board_json(i, buttons: 3)) } }
    }.to raise_error(Progress::ProgressError)
    ImportLimits.during_import { OBF::Utils.parse_obf(board_json(1, buttons: 5)) }
  end

  it "refuses an import with more images in total than the cap" do
    stub_const('ImportLimits::MAX_IMPORT_ITEMS', 5)
    expect {
      ImportLimits.during_import { 2.times { |i| OBF::Utils.parse_obf(board_json(i, images: 3)) } }
    }.to raise_error(Progress::ProgressError)
  end

  describe "board import" do
    it "imports a set whose boards together list more images than the per-board cap" do
      stub_const('ImportLimits::MAX_BOARD_ITEMS', 3)
      user = User.create
      b1 = JSON.parse(board_json(1, images: 2))
      b2 = JSON.parse(board_json(2, images: 2))
      manifest = { 'format' => 'open-board-0.1', 'root' => 'boards/1.obf', 'paths' => { 'boards' => { '1' => 'boards/1.obf', '2' => 'boards/2.obf' } } }
      b1['buttons'] = [{ 'id' => 'go', 'label' => 'go', 'load_board' => { 'id' => '2', 'path' => 'boards/2.obf' } }]
      b1['grid'] = { 'rows' => 1, 'columns' => 1, 'order' => [['go']] }
      path = write_zip(@dir, 'set.obz', [['manifest.json', manifest.to_json], ['boards/1.obf', b1.to_json], ['boards/2.obf', b2.to_json]])
      expect(SafeHttp).to receive(:get).and_return(obz_response(path))
      boards = Converters::Utils.remote_to_boards(user, 'https://example.com/set.obz')
      expect(boards.length).to eq(2)
    end

    it "refuses a plain .obf download over the board cap before reading it" do
      stub_const('ImportLimits::MAX_JSON_ENTRY_BYTES', 100)
      board = OBF::Utils.obf_shell
      board['id'] = '1'
      board['name'] = 'Test Board ' + ('x' * 200)
      res = OpenStruct.new(body: board.to_json, headers: { 'Content-Type' => 'application/obf' }, success?: true, code: 200)
      expect(SafeHttp).to receive(:get).and_return(res)
      expect(OBF::External).not_to receive(:from_obf)
      expect {
        Converters::Utils.remote_to_boards(User.create, 'https://example.com/board.obf')
      }.to raise_error(Progress::ProgressError)
    end
    it "stops an OBZ whose repeated image references exceed the read budget, before any board is made" do
      stub_const('ImportLimits::MAX_READ_BYTES', 10_000)
      stub_const('ImportLimits::MIN_READ_CHARGE', 1)
      user = User.create
      path = obz_with_repeated_image(@dir, 2_000, 6)
      expect(SafeHttp).to receive(:get).and_return(obz_response(path))
      boards_before = Board.count
      expect {
        Converters::Utils.remote_to_boards(user, 'https://example.com/set.obz')
      }.to raise_error(Progress::ProgressError)
      expect(Board.count).to eq(boards_before)
      expect(ImportLimits.active?).to eq(false)
    end
  end

  # An OBZ whose root board links to `count` boards; every board has one button using the same
  # picture, so the import makes one picture record per board. The picture is a file in the zip,
  # or, with `inline_url`, given inline as the image's url.
  def obz_sharing_one_picture(dir, picture_bytes, count, inline_url: nil)
    image = { 'id' => 'pic', 'content_type' => 'image/png', 'width' => 10, 'height' => 10 }
    inline_url ? image['url'] = inline_url : image['path'] = 'images/pic.png'
    paths = {}
    entries = inline_url ? [] : [['images/pic.png', 'x' * picture_bytes]]
    (1..count).each do |i|
      board = OBF::Utils.obf_shell
      board['id'] = i.to_s
      board['name'] = "Test Board #{i}"
      board['images'] = [image]
      board['buttons'] = [{ 'id' => "b#{i}", 'label' => "b#{i}", 'image_id' => 'pic' }]
      board['buttons'] += (2..count).map { |j| { 'id' => "go#{j}", 'label' => "go#{j}", 'load_board' => { 'id' => j.to_s, 'path' => "boards/#{j}.obf" } } } if i == 1
      board['grid'] = { 'rows' => 1, 'columns' => board['buttons'].length, 'order' => [board['buttons'].map { |b| b['id'] }] }
      paths[i.to_s] = "boards/#{i}.obf"
      entries << ["boards/#{i}.obf", board.to_json]
    end
    manifest = { 'format' => 'open-board-0.1', 'root' => 'boards/1.obf', 'paths' => { 'boards' => paths } }
    write_zip(dir, 'set.obz', [['manifest.json', manifest.to_json]] + entries)
  end

  describe "stored pictures and sounds" do
    before(:each) { allow_any_instance_of(ButtonImage).to receive(:upload_to_remote).and_return(true) }

    it "refuses an import whose picture data, counted per record made, passes the stored budget" do
      stub_const('ImportLimits::MAX_STORED_MEDIA_BYTES', 10_000)
      user = User.create
      path = obz_sharing_one_picture(@dir, 3_000, 4)
      expect(SafeHttp).to receive(:get).and_return(obz_response(path))
      images_before = ButtonImage.count
      expect {
        Converters::Utils.remote_to_boards(user, 'https://example.com/set.obz')
      }.to raise_error(Progress::ProgressError, "the import's pictures and sounds are too large to store")
      # Each record would store 4,022 bytes (the data URI of a 3,000-byte picture), so the third is
      # refused before it is made.
      expect(ButtonImage.count - images_before).to eq(2)
    end

    it "counts a picture given inline as a url the same way" do
      stub_const('ImportLimits::MAX_STORED_MEDIA_BYTES', 10_000)
      user = User.create
      data_uri = "data:image/png;base64,#{Base64.strict_encode64('x' * 3_000)}"
      path = obz_sharing_one_picture(@dir, 3_000, 4, inline_url: data_uri)
      expect(SafeHttp).to receive(:get).and_return(obz_response(path))
      images_before = ButtonImage.count
      expect {
        Converters::Utils.remote_to_boards(user, 'https://example.com/set.obz')
      }.to raise_error(Progress::ProgressError, "the import's pictures and sounds are too large to store")
      expect(ButtonImage.count - images_before).to eq(2)
    end

    it "imports the same set under a budget it fits" do
      stub_const('ImportLimits::MAX_STORED_MEDIA_BYTES', 100_000)
      user = User.create
      path = obz_sharing_one_picture(@dir, 3_000, 4)
      expect(SafeHttp).to receive(:get).and_return(obz_response(path))
      images_before = ButtonImage.count
      boards = Converters::Utils.remote_to_boards(user, 'https://example.com/set.obz')
      expect(boards.length).to eq(4)
      expect(ButtonImage.count - images_before).to eq(4)
    end
  end

  describe "sound import" do
    it "stops a zip declaring more entries than the cap" do
      stub_const('ImportLimits::MAX_ENTRIES', 10)
      path = write_zip(@dir, 'bank.zip', (1..11).map { |i| ["s#{i}.mp3", 'z'] })
      expect(SafeHttp).to receive(:get).and_return(OpenStruct.new(body: File.binread(path), success?: true, code: 200))
      expect {
        Uploader.remote_zip('https://example.com/bank.zip') { |zipper| }
      }.to raise_error(Progress::ProgressError)
    end
  end
end
