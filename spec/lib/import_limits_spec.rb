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

  describe "board import" do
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
