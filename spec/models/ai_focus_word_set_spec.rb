require 'spec_helper'

describe AiFocusWordSet, type: :model do
  it "normalizes prompts and hashes locale/core settings" do
    set = AiFocusWordSet.create!(
      scrubbed_prompt: "  Grinch   Lesson  ",
      locale: 'en',
      include_core_words: true,
      words: ['go', 'more']
    )

    expect(set.normalized_prompt).to eq('grinch lesson')
    expect(set.prompt_hash).to eq(AiFocusWordSet.hash_for(
      scrubbed_prompt: 'Grinch Lesson',
      locale: 'en',
      include_core_words: true
    ))
  end

  it "dedupes and caps generated words" do
    words = ['go', 'Go'] + (1..250).map { |i| "word#{i}" }
    set = AiFocusWordSet.create!(
      scrubbed_prompt: 'large lesson',
      locale: 'en',
      include_core_words: true,
      words: words
    )

    expect(set.words.first).to eq('go')
    expect(set.words.length).to eq(AiFocusWordSet::MAX_STORED_WORDS)
    expect(set.word_count).to eq(AiFocusWordSet::MAX_STORED_WORDS)
  end

  it "records applied words separately from generated words" do
    set = AiFocusWordSet.create!(
      scrubbed_prompt: 'garden lesson',
      locale: 'en',
      include_core_words: true,
      words: ['plant', 'water']
    )

    set.record_usage!(final_words: 'plant, grow, grow', action: 'set_focus_words')

    expect(set.reload.words).to eq(['plant', 'water'])
    expect(set.applied_words).to eq(['plant', 'grow'])
    expect(set.applied_count).to eq(1)
    expect(set.status).to eq('reviewed')
  end

  it "tracks analysis usage separately" do
    set = AiFocusWordSet.create!(
      scrubbed_prompt: 'math lesson',
      locale: 'en',
      include_core_words: true,
      words: ['add', 'more']
    )

    set.record_usage!(final_words: ['add'], action: 'analyze_focus_words')

    expect(set.reload.analysis_count).to eq(1)
    expect(set.applied_count).to eq(0)
    expect(set.applied_words).to eq(['add'])
  end

  it "looks up records globally by scrubbed prompt, locale, and core flag" do
    set = AiFocusWordSet.create!(
      scrubbed_prompt: 'shared topic',
      locale: 'en',
      include_core_words: false,
      words: ['topic']
    )

    expect(AiFocusWordSet.find_for(
      scrubbed_prompt: ' shared   topic ',
      locale: 'en',
      include_core_words: false
    )).to eq(set)
  end

  describe "EU AI Act Article 50(2) marker" do
    let(:marker) { Art50Marker.build(provider: 'claude', model: 'claude-haiku-4-5-20251001') }

    def new_set(prompt)
      AiFocusWordSet.create!(scrubbed_prompt: prompt, locale: 'en', include_core_words: true, words: ['go'])
    end

    it "persists an AI-generation marker through record_generation! and re-verifies it on read" do
      set = new_set('marked lesson')
      set.record_generation!(new_words: ['more'], marker: marker)

      reloaded = AiFocusWordSet.find(set.id)
      expect(Art50Marker.verify(reloaded.ai_generated_marker)).to eq(true)
      expect(reloaded.ai_generated_marker['provider']).to eq('claude')
    end

    it "exposes a non-secret public view that withholds signature and content_id" do
      set = new_set('public view lesson')
      set.ai_generated_marker = marker
      set.save!

      view = set.reload.ai_generated_public_view
      expect(view['marked']).to eq(true)
      expect(view['provider']).to eq('claude')
      expect(view).not_to have_key('signature')
      expect(view).not_to have_key('content_id')
    end

    it "reads a forged marker as unmarked (nil), never as verified" do
      set = new_set('forged lesson')
      set[:ai_generated] = marker.merge('signature' => 'deadbeef').to_json
      set.save!

      expect(set.reload.ai_generated_marker).to be_nil
      expect(set.ai_generated_public_view).to be_nil
    end

    it "does not wipe an existing marker on a marker-less re-record (cache-hit accretion)" do
      set = new_set('sticky lesson')
      set.record_generation!(new_words: ['more'], marker: marker)
      set.record_generation!(new_words: ['stop'], marker: nil)

      expect(Art50Marker.verify(set.reload.ai_generated_marker)).to eq(true)
    end

    it "leaves a set with no marker unmarked" do
      set = new_set('plain lesson')
      expect(set.ai_generated_marker).to be_nil
      expect(set.ai_generated_public_view).to be_nil
    end
  end

  # Same 12-month rule as AiApiLog (Scot, PR #1282, 2026-11-10): an AI-generated set holds a
  # scrubbed prompt and the id of the person who first asked, so it is deleted 12 months after
  # it was created, however often it is reused. Sets staff curated are not AI request records.
  describe "purge_old_sets!" do
    include ActiveSupport::Testing::TimeHelpers
    let(:base) { Time.utc(2026, 6, 17, 12, 0, 0) }

    def set_at(time, prompt, attrs = {})
      set = AiFocusWordSet.create!({ scrubbed_prompt: prompt, locale: 'en', include_core_words: true, words: ['go'] }.merge(attrs))
      set.update_columns(created_at: time, updated_at: time)
      set
    end

    it "deletes an AI-generated set created just over 12 months ago and keeps one just under" do
      travel_to(base) do
        old = set_at(base - 12.months - 1.day, 'zoo animals')
        recent = set_at(base - 12.months + 1.day, 'farm animals')
        expect(AiFocusWordSet.purge_old_sets!).to eq(1)
        expect(AiFocusWordSet.exists?(old.id)).to eq(false)
        expect(AiFocusWordSet.exists?(recent.id)).to eq(true)
      end
    end

    it "deletes an old set even if it was reused recently" do
      travel_to(base) do
        old = set_at(base - 13.months, 'weather words')
        old.update_columns(updated_at: base - 1.day, last_applied_at: base - 1.day, cache_hit_count: 40)
        expect(AiFocusWordSet.purge_old_sets!).to eq(1)
        expect(AiFocusWordSet.exists?(old.id)).to eq(false)
      end
    end

    it "keeps old sets staff curated, which are not AI request records" do
      travel_to(base) do
        curated = set_at(base - 13.months, 'feelings', source: 'curated')
        workshop = set_at(base - 13.months, 'colors', source: 'workshop')
        expect(AiFocusWordSet.purge_old_sets!).to eq(0)
        expect(AiFocusWordSet.exists?(curated.id)).to eq(true)
        expect(AiFocusWordSet.exists?(workshop.id)).to eq(true)
      end
    end

    it "deletes in several batches" do
      travel_to(base) do
        5.times { |n| set_at(base - 13.months, "topic #{n}") }
        expect(AiFocusWordSet.purge_old_sets!(batch_size: 2)).to eq(5)
        expect(AiFocusWordSet.count).to eq(0)
      end
    end

    it "refuses a window under one month or a batch size under one" do
      [0, -1, 1.5, '12', nil, 1.second, 12.months].each do |months|
        expect { AiFocusWordSet.purge_old_sets!(months: months) }.to raise_error(ArgumentError)
      end
      expect { AiFocusWordSet.purge_old_sets!(batch_size: 0) }.to raise_error(ArgumentError)
    end
  end

  # One-time backfill (Scot, 2026-12-07): AI-generated sets cached before marking shipped
  # (production, 2026-07-13) carry no marker. They are shared across users, so each existing source 'ai'
  # set gets a marker with provider and model "unknown" and generated_at = created_at. The
  # words are not regenerated, and staff-curated sets are not AI output.
  describe "mark_legacy_ai_sets!" do
    def legacy_set(prompt, attrs = {})
      set = AiFocusWordSet.create!({ scrubbed_prompt: prompt, locale: 'en', include_core_words: true, words: ['go'] }.merge(attrs))
      set.update_columns(created_at: Time.utc(2026, 5, 4, 10, 0, 0), updated_at: Time.utc(2026, 5, 5, 10, 0, 0))
      set.reload
    end

    it "marks an unmarked AI set as unknown provider and model, dated when the set was created" do
      set = legacy_set('legacy lesson')
      expect(AiFocusWordSet.mark_legacy_ai_sets!).to eq(1)

      set.reload
      marker = set.ai_generated_marker
      expect(Art50Marker.verify(marker)).to eq(true)
      expect(marker['provider']).to eq('unknown')
      expect(marker['model']).to eq('unknown')
      expect(marker['generated_at']).to eq(set.created_at.utc.iso8601)
      expect(set.words).to eq(['go'])
      expect(set.updated_at).to eq(Time.utc(2026, 5, 5, 10, 0, 0))
    end

    it "marks hidden AI sets too" do
      set = legacy_set('hidden lesson', status: 'hidden')
      expect(AiFocusWordSet.mark_legacy_ai_sets!).to eq(1)
      expect(set.reload.ai_generated_marker).not_to be_nil
    end

    it "leaves staff-curated sets unmarked" do
      curated = legacy_set('curated lesson', source: 'curated')
      workshop = legacy_set('workshop lesson', source: 'workshop')
      expect(AiFocusWordSet.mark_legacy_ai_sets!).to eq(0)
      expect(curated.reload.ai_generated_marker).to be_nil
      expect(workshop.reload.ai_generated_marker).to be_nil
    end

    it "keeps a marker that still verifies" do
      set = legacy_set('marked lesson')
      real = Art50Marker.build(provider: 'claude', model: 'claude-haiku-4-5-20251001')
      set.ai_generated_marker = real
      set.save!
      expect(AiFocusWordSet.mark_legacy_ai_sets!).to eq(0)
      expect(set.reload.ai_generated_marker).to eq(real)
    end

    it "replaces a marker that no longer verifies" do
      set = legacy_set('forged lesson')
      forged = Art50Marker.build(provider: 'claude', model: 'x').merge('model' => 'tampered')
      set.update_column(:ai_generated, forged.to_json)
      expect(AiFocusWordSet.mark_legacy_ai_sets!).to eq(1)
      expect(set.reload.ai_generated_marker['model']).to eq('unknown')
    end

    it "does nothing on a second run" do
      3.times { |n| legacy_set("legacy topic #{n}") }
      expect(AiFocusWordSet.mark_legacy_ai_sets!(batch_size: 2)).to eq(3)
      expect(AiFocusWordSet.mark_legacy_ai_sets!).to eq(0)
    end

    it "refuses a batch size under one" do
      [0, -1, 1.5, '10', nil].each do |size|
        expect { AiFocusWordSet.mark_legacy_ai_sets!(batch_size: size) }.to raise_error(ArgumentError)
      end
    end
  end
end
