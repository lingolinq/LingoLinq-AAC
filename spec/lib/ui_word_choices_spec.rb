require 'spec_helper'
require 'tempfile'

describe UiWordChoices do
  def table_from(csv_text)
    file = Tempfile.new(['ui-word-choices', '.csv'])
    file.write(csv_text)
    file.close
    UiWordChoices.table(file.path)
  ensure
    file&.unlink
  end

  let(:table) do
    table_from(<<~CSV)
      key,english,meaning,action,es,fr,note
      back,Back,back (go back),choose,Atrás,Retour,
      back_lower,back,back (go back),choose,atrás,,
      goal_dash,Goal - ,goal (a therapy goal),choose,Objetivo - ,Objectif - ,
      background_split_back,Back-,back (go back),skip,,,"Half of Back-ground"
    CSV
  end

  describe 'table' do
    it 'raises when the table file is missing, so risky words never fall back to Google quietly' do
      expect { UiWordChoices.table('/nonexistent/ui-word-choices.csv') }.to raise_error(/Missing/)
    end

    it 'keeps spaces at the end of a chosen word' do
      expect(table['goal_dash']['es']).to eq('Objetivo - ')
    end

    it 'reads quoted fields with commas, doubled quotes and line breaks, without the csv gem' do
      rows = UiWordChoices.parse_csv(%Q{a,b\r\n"x, ""y""","two\nlines"\n1,\n})
      expect(rows).to eq([['a', 'b'], ['x, "y"', "two\nlines"], ['1', '']])
    end

    it 'lists the locale columns' do
      expect(UiWordChoices.locales(table)).to eq(%w[es fr])
    end
  end

  describe 'decide' do
    it 'uses the chosen word for a risky key' do
      expect(UiWordChoices.decide(table, 'es', 'back', 'Back')).to eq([:word, 'Atrás'])
    end

    it 'translates a key that is not in the table, or is marked skip, as usual' do
      expect(UiWordChoices.decide(table, 'es', 'speak', 'Speak')).to eq([:translate])
      expect(UiWordChoices.decide(table, 'es', 'background_split_back', 'Back-')).to eq([:translate])
    end

    it 'keeps English when the language has no chosen word (empty cell or no column)' do
      expect(UiWordChoices.decide(table, 'fr', 'back_lower', 'back')).to eq([:english, :no_word])
      expect(UiWordChoices.decide(table, 'sv', 'back', 'Back')).to eq([:english, :no_word])
    end

    it 'keeps English when the English changed since the word was chosen' do
      expect(UiWordChoices.decide(table, 'es', 'back', 'Go back')).to eq([:english, :stale])
    end
  end

  describe 'apply' do
    let(:english) { { 'back' => 'Back', 'back_lower' => 'back', 'goal_dash' => 'Goal - ', 'background_split_back' => 'Back-' } }

    it 'replaces a wrong machine translation and an untranslated string, marked as machine translated' do
      json = { 'back' => 'Dos [[ Back', 'goal_dash' => '*** Goal - ' }
      result = UiWordChoices.apply(json, english, table, 'fr')
      expect(json['back']).to eq('Retour [[ Back')
      expect(json['goal_dash']).to eq('Objectif -  [[ Goal - ')
      expect(UiWordChoices.shown(json['goal_dash'])).to eq('Objectif - ')
      expect(result[:changed]).to eq(%w[back goal_dash])
    end

    it 'never overwrites a plain (approved) translation, and reports it instead' do
      json = { 'back' => 'Volver' }
      result = UiWordChoices.apply(json, english, table, 'es')
      expect(json['back']).to eq('Volver')
      expect(result[:human]).to eq(['back'])
      expect(result[:changed]).to eq([])
    end

    it 'leaves a value alone when it already shows the chosen word' do
      json = { 'back' => 'Atrás', 'back_lower' => 'atrás [[ back' }
      result = UiWordChoices.apply(json, english, table, 'es')
      expect(json).to eq({ 'back' => 'Atrás', 'back_lower' => 'atrás [[ back' })
      expect(result.values.flatten).to eq([])
    end

    it 'does not touch skipped keys, keys with no chosen word, or keys whose English changed' do
      json = { 'background_split_back' => 'Dos- [[ Back-', 'back_lower' => 'dos [[ back', 'back' => 'Dos [[ Back' }
      result = UiWordChoices.apply(json, english.merge('back' => 'Go back'), table, 'fr')
      expect(json).to eq({ 'background_split_back' => 'Dos- [[ Back-', 'back_lower' => 'dos [[ back', 'back' => 'Dos [[ Back' })
      expect(result[:missing]).to eq(['back_lower'])
      expect(result[:stale]).to eq(['back'])
    end
  end

  describe 'report' do
    let(:english) { { 'back' => 'Back', 'back_lower' => 'back', 'clear' => 'Clear', 'speak' => 'Speak' } }

    it 'lists risky keys left in English, shown words that differ, and risky English missing from the table' do
      json = { 'back' => 'Dos [[ Back', 'back_lower' => '*** back', 'clear' => '*** Clear', 'speak' => 'Parler' }
      lines = UiWordChoices.report(json, english, table, 'fr')
      expect(lines.join("\n")).to include('back_lower (no chosen word for this language yet)')
      expect(lines.join("\n")).to include('back: shows "Dos", chosen "Retour"')
      expect(lines.join("\n")).to include('Risky English not in the table yet, add a row (1): clear')
    end

    it 'says when the language has no column yet' do
      lines = UiWordChoices.report({}, {}, table, 'sv')
      expect(lines.first).to include('No column for sv')
    end
  end

  describe 'the real table' do
    let(:real) { UiWordChoices.table }

    it 'only uses the actions choose and skip, with a meaning on every row' do
      expect(real.values.map { |r| r['action'] }.uniq.sort).to eq(%w[choose skip])
      expect(real.values.select { |r| r['meaning'].to_s.strip.empty? }).to eq([])
    end

    it 'has a column for every non-English locale file' do
      files = Dir[Rails.root.join('public', 'locales', '*.json')].map { |f| File.basename(f, '.json') } - ['en']
      expect(UiWordChoices.locales(real).sort).to eq(files.sort)
    end
  end
end
