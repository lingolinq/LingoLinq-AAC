require 'spec_helper'

describe UserBoardProvisioner do
  describe ".provision_for" do
    # The starter (Vocal Flair 60; Traci, 2026-11-11, PR #1268) is first, and its copy job carries the like flag
    # (a worker on older code copies and ignores the flag); it was Vocal Flair 84 without a like.
    it "schedules the starter first through the liking job, then sidebar utilities, then remaining library boards when enabled" do
      source = User.create(user_name: 'lingolinq')
      user = User.create
      yesno = Board.process_new({name: 'Yes/No', public: true}, {user: source, key: 'yesno'})
      inflections = Board.process_new({name: 'Inflections', public: true}, {user: source, key: 'inflections'})
      b1 = Board.process_new({name: 'Quick Core 60', public: true}, {user: source, key: 'quick-core-60'})
      b2 = Board.process_new({name: 'Vocal Flair 60', public: true}, {user: source, key: 'vocal-flair-60'})
      b3 = Board.process_new({name: 'Vocal Flair 84', public: true}, {user: source, key: 'vocal-flair-84'})
      b4 = Board.process_new({name: 'Crisis Vocabulary', public: true}, {user: source, key: 'crisis-vocabulary'})

      allow(FeatureFlags).to receive(:signup_default_library_boards_enabled?).and_return(true)
      # The starter must not be copied inline (Rack::Timeout on staging); all copies are Progress jobs.
      expect(user).to_not receive(:copy_board_to_library)
      expect(Progress).to receive(:schedule).with(
        user,
        :copy_board_to_library,
        {'id' => b2.global_id, 'like_copy' => true},
        source.global_id,
        nil,
        for_user: user
      ).ordered
      expect(Progress).to receive(:schedule).with(
        user,
        :copy_board_to_library,
        {'id' => yesno.global_id},
        source.global_id,
        nil,
        for_user: user
      ).ordered
      expect(Progress).to receive(:schedule).with(
        user,
        :copy_board_to_library,
        {'id' => inflections.global_id},
        source.global_id,
        nil,
        for_user: user
      ).ordered
      expect(Progress).to receive(:schedule).with(
        user,
        :copy_board_to_library,
        {'id' => b1.global_id},
        source.global_id,
        nil,
        for_user: user
      ).ordered
      expect(Progress).to receive(:schedule).with(
        user,
        :copy_board_to_library,
        {'id' => b3.global_id},
        source.global_id,
        nil,
        for_user: user
      ).ordered
      expect(Progress).to receive(:schedule).with(
        user,
        :copy_board_to_library,
        {'id' => b4.global_id},
        source.global_id,
        nil,
        for_user: user
      ).ordered

      described_class.provision_for(user)
      user.reload
      sidebar_keys = (user.settings['preferences']['sidebar_boards'] || []).map { |b| b['key'] }
      expect(sidebar_keys).to include(SystemBoardSources.board_key('vocal-flair-60'))
      expect(sidebar_keys).to include(SystemBoardSources.board_key('senner-baud'))
      expect(sidebar_keys).not_to include(SystemBoardSources.board_key('vocal-flair-84'))
    end

    it "writes the signup sidebar even when library copies are disabled" do
      user = User.create
      allow(FeatureFlags).to receive(:signup_default_library_boards_enabled?).and_return(false)
      expect(Progress).to_not receive(:schedule)
      expect(user).to_not receive(:copy_board_to_library)
      expect(described_class.provision_for(user)).to eq([])
      user.reload
      sidebar_keys = (user.settings['preferences']['sidebar_boards'] || []).map { |b| b['key'] }
      expect(sidebar_keys).to include(SystemBoardSources.board_key('vocal-flair-60'))
      expect(sidebar_keys).to include(SystemBoardSources.board_key('senner-baud'))
    end

    it "does not copy boards when the feature is disabled" do
      user = User.create
      user.settings['preferences']['sidebar_boards'] = [{'key' => 'already/set'}]
      user.save
      allow(FeatureFlags).to receive(:signup_default_library_boards_enabled?).and_return(false)
      expect(Progress).to_not receive(:schedule)
      expect(user).to_not receive(:copy_board_to_library)
      expect(described_class.provision_for(user)).to eq([])
      user.reload
      expect(user.settings['preferences']['sidebar_boards']).to eq([{'key' => 'already/set'}])
    end

    it "skips missing boards without raising" do
      User.create(user_name: 'lingolinq')
      user = User.create
      allow(FeatureFlags).to receive(:signup_default_library_boards_enabled?).and_return(true)
      expect(Progress).to_not receive(:schedule)
      expect(user).to_not receive(:copy_board_to_library)
      expect(described_class.provision_for(user)).to eq([])
    end

    it "schedules Spanish library boards plus inflections-es when the Spanish signup path is enabled" do
      source = User.create(user_name: 'lingolinq')
      user = User.create
      qc = Board.process_new({name: 'Quick Core 60 ES', public: true}, {user: source, key: 'quick-core-60-es'})
      vf = Board.process_new({name: 'Vocal Flair 60 ES', public: true}, {user: source, key: 'vocal-flair-60-es'})
      infl = Board.process_new({name: 'Flexiones', public: true, locale: 'es'}, {user: source, key: 'inflections-es'})

      allow(FeatureFlags).to receive(:signup_default_library_boards_enabled?).and_return(true)
      allow(FeatureFlags).to receive(:signup_spanish_library_boards_enabled?).and_return(true)

      expect(Progress).to receive(:schedule).with(
        user,
        :copy_board_to_library,
        {'id' => qc.global_id},
        source.global_id,
        nil,
        for_user: user
      ).ordered
      expect(Progress).to receive(:schedule).with(
        user,
        :copy_board_to_library,
        {'id' => vf.global_id, 'like_copy' => true},
        source.global_id,
        nil,
        for_user: user
      ).ordered
      expect(Progress).to receive(:schedule).with(
        user,
        :copy_board_to_library,
        {'id' => infl.global_id},
        source.global_id,
        nil,
        for_user: user
      ).ordered

      described_class.provision_for(user)
    end

    # #1143: the app waits for a board's signup copy instead of copying the same board alongside it.
    it "records each scheduled copy by its source board's key" do
      source = User.create(user_name: 'lingolinq')
      user = User.create
      vf = Board.process_new({name: 'Vocal Flair 60', public: true}, {user: source, key: 'vocal-flair-60'})
      qc = Board.process_new({name: 'Quick Core 60', public: true}, {user: source, key: 'quick-core-60'})
      allow(FeatureFlags).to receive(:signup_default_library_boards_enabled?).and_return(true)
      p_vf = Progress.create
      p_qc = Progress.create
      allow(Progress).to receive(:schedule) do |_u, _m, board_ref, *_rest|
        board_ref['id'] == vf.global_id ? p_vf : p_qc
      end
      expect(SignupCopies).to receive(:record).with(user, {vf.key => p_vf, qc.key => p_qc})
      described_class.provision_for(user)
    end

    it "records nothing when the signup library is off" do
      user = User.create
      allow(FeatureFlags).to receive(:signup_default_library_boards_enabled?).and_return(false)
      expect(SignupCopies).to_not receive(:record)
      described_class.provision_for(user)
    end
  end
end
