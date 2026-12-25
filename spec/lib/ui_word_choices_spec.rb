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

    it 'ignores a byte-order mark at the start of the file (Excel "CSV UTF-8")' do
      rows = table_from("\uFEFFkey,english,meaning,action,es\nback,Back,back (go back),choose,Atrás\n")
      expect(rows.keys).to eq(['back'])
      expect(rows['back']['es']).to eq('Atrás')
    end

    it 'raises on a quote that is never closed, instead of swallowing the rest of the file' do
      expect do
        table_from(%Q{key,english,meaning,action,es\nback,Back,back (go back),choose,"Atrás\nhome,Home,home,choose,Inicio\n})
      end.to raise_error(/never closed/)
    end

    it 'raises on a stray quote inside a word' do
      expect do
        table_from(%Q{key,english,meaning,action,es\nback,Back,back (go back),choose,At"rás\n})
      end.to raise_error(/stray quote/)
    end

    it 'raises when a row has more fields than the header (an unquoted comma in a word)' do
      expect do
        table_from("key,english,meaning,action,es,fr\nback,Back,back (go back),choose,Atrás, volver,Retour\n")
      end.to raise_error(/row 2 has 7 fields, the header has 6/)
    end

    it 'raises when a key appears twice' do
      expect do
        table_from("key,english,meaning,action,es\nback,Back,back,choose,Atrás\nback,Back,back,choose,Volver\n")
      end.to raise_error(/key back appears twice/)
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

    it 'replaces an untranslated string, marked as machine translated' do
      json = { 'goal_dash' => '*** Goal - ' }
      result = UiWordChoices.apply(json, english, table, 'fr')
      expect(json['goal_dash']).to eq('Objectif -  [[ Goal - ')
      expect(UiWordChoices.shown(json['goal_dash'])).to eq('Objectif - ')
      expect(result[:changed]).to eq(%w[goal_dash])
    end

    it 'keeps a [[ value that differs, since it may be a native-speaker fix, and reports it' do
      json = { 'back' => 'Volver [[ Back' }
      result = UiWordChoices.apply(json, english, table, 'es')
      expect(json['back']).to eq('Volver [[ Back')
      expect(result[:edited]).to eq(['back'])
      expect(result[:changed]).to eq([])
    end

    it 'replaces a [[ value that differs only when forced' do
      json = { 'back' => 'Dos [[ Back', 'goal_dash' => '*** Goal - ' }
      result = UiWordChoices.apply(json, english, table, 'fr', force: true)
      expect(json['back']).to eq('Retour [[ Back')
      expect(json['goal_dash']).to eq('Objectif -  [[ Goal - ')
      expect(result[:changed]).to eq(%w[back goal_dash])
    end

    it 'never overwrites a plain (approved) translation, even when forced' do
      json = { 'back' => 'Volver' }
      result = UiWordChoices.apply(json, english, table, 'es', force: true)
      expect(json['back']).to eq('Volver')
      expect(result[:human]).to eq(['back'])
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

    it 'rewrites an old English tail when the value already shows the chosen word, so the report clears' do
      json = { 'back' => 'Atrás [[ Go back', 'goal_dash' => 'Objetivo -  [[ Goal -' }
      expect(UiWordChoices.report(json, english, table, 'es').join("\n")).to include('has changed since')
      result = UiWordChoices.apply(json, english, table, 'es')
      expect(json['back']).to eq('Atrás [[ Back')
      expect(json['goal_dash']).to eq('Objetivo -  [[ Goal - ')
      expect(UiWordChoices.shown(json['back'])).to eq('Atrás')
      expect(result[:changed]).to eq(%w[back goal_dash])
      expect(UiWordChoices.report(json, english, table, 'es').join("\n")).not_to include('has changed since')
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

    it 'flags a translated word whose English has changed since' do
      json = { 'back' => 'Retour [[ Back', 'back_lower' => 'retour [[ back' }
      lines = UiWordChoices.report(json, english.merge('back' => 'Go back'), table, 'fr')
      expect(lines.join("\n")).to include('Translated from English that has changed since, update the table row and the string (1): back')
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

    it 'keeps the English placeholders in every chosen word (a count form adds %{n})' do
      count_form = /\A[^|%]+ \|\| [^|%]+ \|\| %\{n\} [^|%]+\z/
      bad = []
      real.each do |key, row|
        next unless row['action'] == 'choose'
        UiWordChoices.locales(real).each do |locale|
          word = row[locale].to_s
          next if word.strip.empty?
          next if WordData.same_placeholders?(row['english'], word)
          next if !row['english'].match?(/%|\|\|/) && word.match?(count_form)
          bad << "#{key} #{locale}: #{word}"
        end
      end
      expect(bad).to eq([])
    end

    it 'has a column for every non-English locale file' do
      files = Dir[Rails.root.join('public', 'locales', '*.json')].map { |f| File.basename(f, '.json') } - ['en']
      expect(UiWordChoices.locales(real).sort).to eq(files.sort)
    end
  end
end
