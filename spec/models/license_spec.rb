require 'spec_helper'
require Rails.root.join('db/migrate/20260618120000_encrypt_license_metadata.rb')
require Rails.root.join('db/migrate/20260618130000_encrypt_license_external_reference.rb')

describe License, :type => :model do
  let(:org) { Organization.create(:settings => {'name' => 'Test District'}) }

  describe "secure_serialize :metadata (LL-740bcb10fa)" do
    it "encrypts metadata at rest and round-trips it" do
      l = License.create!(organization: org, seat_type: 'student', status: 'active',
                          metadata: {'plan' => 'district', 'note' => 'sensitive'})
      # raw column is NOT the plaintext
      raw = License.connection.select_value("SELECT metadata FROM licenses WHERE id = #{l.id}")
      expect(raw).to_not eq({'plan' => 'district', 'note' => 'sensitive'}.to_json)
      expect(raw).to_not include('sensitive')
      # but the model decrypts it back
      expect(License.find(l.id).metadata).to eq({'plan' => 'district', 'note' => 'sensitive'})
    end

    it "invokes SecureJson.dump on save" do
      l = License.new(organization: org, seat_type: 'student', status: 'active')
      l.metadata = {'a' => 1}
      expect(GoSecure::SecureJson).to receive(:dump).with({'a' => 1}).and_call_original
      l.save!
    end

    it "leaves nil metadata as nil (no read break, no JSON emitted)" do
      l = License.create!(organization: org, seat_type: 'student', status: 'active')
      expect(License.find(l.id).metadata).to eq(nil)
      json = JsonApi::License.build_json(l.reload)
      expect(json).to_not have_key('metadata')
    end

    it "still reads LEGACY plaintext JSON written before the backfill (reads do not break)" do
      l = License.create!(organization: org, seat_type: 'student', status: 'active')
      # simulate a pre-migration plaintext row by writing the raw column directly
      License.where(id: l.id).update_all(metadata: '{"po":"PO-1","tier":"gold"}')
      expect(License.find(l.id).metadata).to eq({'po' => 'PO-1', 'tier' => 'gold'})
    end
  end

  describe "external_reference manual encryption (LL-740bcb10fa follow-up)" do
    it "encrypts external_reference at rest and round-trips it" do
      l = License.create!(organization: org, seat_type: 'student', status: 'active',
                          external_reference: 'PO-12345')
      raw = License.connection.select_value("SELECT external_reference FROM licenses WHERE id = #{l.id}")
      expect(raw).to_not eq('PO-12345')
      expect(raw).to_not include('PO-12345')
      expect(License.find(l.id).external_reference).to eq('PO-12345')
    end

    it "leaves a blank external_reference untouched" do
      l = License.create!(organization: org, seat_type: 'student', status: 'active')
      expect(License.find(l.id).external_reference).to eq(nil)
      json = JsonApi::License.build_json(l.reload)
      expect(json).to_not have_key('external_reference')
    end

    it "still reads LEGACY plaintext external_reference (reads do not break)" do
      l = License.create!(organization: org, seat_type: 'student', status: 'active')
      License.where(id: l.id).update_all(external_reference: 'cus_legacyPlain')
      expect(License.find(l.id).external_reference).to eq('cus_legacyPlain')
    end

    it "is never included in JsonApi::License output (LL-55baae6d40)" do
      l = License.create!(organization: org, seat_type: 'student', status: 'active',
                          external_reference: 'PO-777')
      json = JsonApi::License.build_json(l.reload)
      expect(json).to_not have_key('external_reference')
    end
  end

  describe "EncryptLicenseExternalReference backfill" do
    it "re-encrypts a legacy plaintext external_reference and is idempotent" do
      l = License.create!(organization: org, seat_type: 'student', status: 'active')
      License.where(id: l.id).update_all(external_reference: 'PO-BACKFILL')

      migration = EncryptLicenseExternalReference.new
      migration.verbose = false
      migration.up
      raw1 = License.connection.select_value("SELECT external_reference FROM licenses WHERE id = #{l.id}")
      expect(raw1).to_not include('PO-BACKFILL')
      expect(License.find(l.id).external_reference).to eq('PO-BACKFILL')

      migration.up
      raw2 = License.connection.select_value("SELECT external_reference FROM licenses WHERE id = #{l.id}")
      expect(raw2).to eq(raw1)
      expect(License.find(l.id).external_reference).to eq('PO-BACKFILL')
    end
  end

  describe "EncryptLicenseMetadata backfill" do
    it "re-encrypts a legacy plaintext row and is idempotent" do
      l = License.create!(organization: org, seat_type: 'student', status: 'active')
      License.where(id: l.id).update_all(metadata: '{"po":"PO-9"}')

      migration = EncryptLicenseMetadata.new
      migration.verbose = false
      migration.up
      raw1 = License.connection.select_value("SELECT metadata FROM licenses WHERE id = #{l.id}")
      expect(raw1).to_not include('PO-9')              # now encrypted
      expect(License.find(l.id).metadata).to eq({'po' => 'PO-9'})

      # running again must not double-encrypt
      migration.up
      raw2 = License.connection.select_value("SELECT metadata FROM licenses WHERE id = #{l.id}")
      expect(raw2).to eq(raw1)
      expect(License.find(l.id).metadata).to eq({'po' => 'PO-9'})
    end
  end

  describe "release_user!" do
    # A communicator may be supported by more than one organization at the same time, so a
    # second active license is a normal steady state. License.expire_stale_licenses! releases
    # each expired license independently, so one organization's seat expiring must not disturb
    # another organization that still holds and pays for one.

    it "takes the user lock so concurrent releases cannot orphan the sponsor column" do
      # Organization#claim_user locks the user row then writes the license. This method must
      # acquire in the SAME order or the two can deadlock, and without the user lock two
      # concurrent releases each read the survivor set before the other commits, leaving
      # managing_organization_id naming an organization that holds no seat.
      u = User.create
      a = Organization.create(:settings => {'total_licenses' => 1})
      b = Organization.create(:settings => {'total_licenses' => 1})
      a_license = License.create!(organization: a, seat_type: 'student', status: 'active', expires_at: 10.days.from_now)
      License.create!(organization: b, seat_type: 'student', status: 'active', expires_at: 20.days.from_now)
      a.claim_user(u, 'student', family_approved: true)
      b.claim_user(u.reload, 'student', family_approved: true)

      locked = false
      allow_any_instance_of(User).to receive(:with_lock).and_wrap_original do |orig, &blk|
        locked = true
        orig.call(&blk)
      end

      a_license.reload.release_user!

      # The lock is taken, and it is taken on the USER, matching claim_user's order.
      expect(locked).to eq(true)
      expect(a_license.reload.user_id).to be_nil
    end

    # The released student's view access to the district's private home boards comes from the
    # org_user link this removes (organization.rb attached_orgs), and nothing else refreshes it.
    it "removes view access to the district's private home board once the seat is released" do
      u = User.create
      manager = User.create
      board = Board.create(:user => manager)
      district = Organization.create(:settings => {'total_licenses' => 1})
      district.settings['default_home_boards'] = [{'id' => board.global_id, 'key' => board.key}]
      district.save
      license = License.create!(organization: district, seat_type: 'student', status: 'active')
      district.claim_user(u, 'student', family_approved: true)
      Worker.process_queues
      expect(User.find(u.id).private_viewable_board_ids).to include(board.global_id)

      license.reload.release_user!
      expect(RemoteAction.where(path: u.global_id, action: 'update_available_boards').count).to eq(1)
      Worker.process_queues

      expect(User.find(u.id).private_viewable_board_ids).not_to include(board.global_id)
    end

    # A seat expiry REMOVES access, so its refresh must not wait behind the slow queue (owner
    # decision: revocations go to the default queue, even in the nightly bulk expiry).
    it "queues the view-access refresh on the default queue when expiry releases the seat" do
      u = User.create
      district = Organization.create(:settings => {'total_licenses' => 1})
      license = License.create!(organization: district, seat_type: 'student', status: 'active', expires_at: 30.days.from_now)
      district.claim_user(u, 'student', family_approved: true)
      Worker.process_queues
      Worker.flush_queues
      License.where(id: license.id).update_all(expires_at: 1.day.ago)

      License.expire_stale_licenses!

      refresh = lambda do |queue|
        Worker.scheduled_actions(queue).select{|j| j['args'][2]['method'] == 'update_available_boards' && j['args'][2]['id'] == u.id }
      end
      expect(refresh.call('slow')).to eq([])
      expect(refresh.call('default').length).to eq(1)
      expect(RemoteAction.where(path: u.global_id, action: 'update_available_boards').count).to eq(1)
    end

    it "hands the account back to the family when no other organization holds a seat" do
      u = User.create
      only_org = Organization.create(:settings => {'total_licenses' => 1})
      license = License.create!(organization: only_org, seat_type: 'student', status: 'active')
      only_org.claim_user(u, 'student', family_approved: true)

      license.reload.release_user!

      u.reload
      expect(license.reload.user_id).to be_nil
      expect(u.managing_organization_id).to be_nil
      # The two-month "own care" trial.
      expect(u.expires_at).to be_within(1.day).of(2.months.from_now)
    end

    it "hands the account back when the only other active seat is a supervisor seat" do
      # A supervisor seat does not sponsor the student as a communicator, so it is not a
      # survivor: the column must not move to it and the family gets the hand-back.
      u = User.create
      district = Organization.create(:settings => {'total_licenses' => 1})
      clinic = Organization.create(:settings => {'total_licenses' => 1})
      license = License.create!(organization: district, seat_type: 'student', status: 'active')
      district.claim_user(u, 'student', family_approved: true)
      License.create!(organization: clinic, seat_type: 'supervisor', status: 'active', user: u.reload, expires_at: 3.years.from_now)

      license.reload.release_user!

      u.reload
      expect(u.managing_organization_id).to be_nil
      expect(u.expires_at).to be_within(1.day).of(2.months.from_now)
    end

    it "gives the family back the paid time banked when the seat was claimed" do
      # The claim banks the family's remaining paid time in seconds_left. When the last seat
      # goes, that time is theirs again; a flat two-month trial in its place loses it.
      u = User.create
      u.expires_at = 3.years.from_now
      u.settings['subscription'] = (u.settings['subscription'] || {}).merge('expiration_source' => 'purchase')
      u.save!
      only_org = Organization.create(:settings => {'total_licenses' => 1})
      license = License.create!(organization: only_org, seat_type: 'student', status: 'active', expires_at: 1.year.from_now)
      only_org.claim_user(u, 'student', family_approved: true)
      expect(u.reload.settings['subscription']['seconds_left']).to be_within(2.days.to_i).of(3.years.to_i)

      license.reload.release_user!

      u.reload
      expect(u.expires_at).to be_within(2.days).of(3.years.from_now)
      expect(u.settings['subscription']['seconds_left']).to be_nil
      expect(u.settings['subscription']['expiration_source']).to eq('purchase')
    end

    it "keeps restored paid time safe from the next organization's claim" do
      # The next claim clears an expiry stamped 'org_license' without banking it. Restored paid
      # time must not carry that stamp, or the family loses it the moment another district
      # seats them.
      u = User.create
      u.expires_at = 3.years.from_now
      u.settings['subscription'] = (u.settings['subscription'] || {}).merge('expiration_source' => 'purchase')
      u.save!
      first = Organization.create(:settings => {'total_licenses' => 1})
      second = Organization.create(:settings => {'total_licenses' => 1})
      license = License.create!(organization: first, seat_type: 'student', status: 'active', expires_at: 1.year.from_now)
      License.create!(organization: second, seat_type: 'student', status: 'active', expires_at: 1.year.from_now)
      first.claim_user(u, 'student', family_approved: true)
      license.reload.release_user!

      second.claim_user(u.reload, 'student', family_approved: true)

      expect(u.reload.settings['subscription']['seconds_left']).to be_within(2.days.to_i).of(3.years.to_i)
    end

    it "does not restore banked time of unknown origin" do
      # A bank with no seconds_left_source may predate the source stamp, when a claim banked
      # whatever expires_at held, including another organization's seat time. It stays banked
      # rather than becoming the family's live expiry.
      u = User.create
      only_org = Organization.create(:settings => {'total_licenses' => 1})
      license = License.create!(organization: only_org, seat_type: 'student', status: 'active', expires_at: 1.year.from_now)
      only_org.claim_user(u, 'student', family_approved: true)
      u.reload
      sub = u.settings['subscription'].merge('seconds_left' => 400.days.to_i)
      sub.delete('seconds_left_source')
      u.settings = u.settings.merge('subscription' => sub)
      u.save!

      license.reload.release_user!

      u.reload
      expect(u.expires_at).to be_within(1.day).of(2.months.from_now)
      expect(u.settings['subscription']['seconds_left']).to eq(400.days.to_i)
    end

    it "does not restore time banked from a seat" do
      # Time banked while a seat set expires_at carries the source 'org_license'. That is the
      # district's time, not the family's.
      u = User.create
      only_org = Organization.create(:settings => {'total_licenses' => 1})
      license = License.create!(organization: only_org, seat_type: 'student', status: 'active', expires_at: 1.year.from_now)
      only_org.claim_user(u, 'student', family_approved: true)
      u.reload
      sub = u.settings['subscription'].merge('seconds_left' => 300.days.to_i, 'seconds_left_source' => 'org_license')
      u.settings = u.settings.merge('subscription' => sub)
      u.save!

      license.reload.release_user!

      u.reload
      expect(u.expires_at).to be_within(1.day).of(2.months.from_now)
      expect(u.settings['subscription']['seconds_left']).to eq(300.days.to_i)
      expect(u.settings['subscription']['seconds_left_source']).to eq('org_license')
    end

    it "keeps a short bank in place behind the two-month hand-back" do
      # When the banked time is shorter than the hand-back, restoring it would label the free
      # two months with the bank's source, and the next claim would bank all of it as paid.
      u = User.create
      u.expires_at = 10.days.from_now
      u.settings['subscription'] = (u.settings['subscription'] || {}).merge('expiration_source' => 'purchase')
      u.save!
      only_org = Organization.create(:settings => {'total_licenses' => 1})
      license = License.create!(organization: only_org, seat_type: 'student', status: 'active', expires_at: 1.year.from_now)
      only_org.claim_user(u, 'student', family_approved: true)
      banked = u.reload.settings['subscription']['seconds_left']
      expect(banked).to be_within(1.day.to_i).of(10.days.to_i)

      license.reload.release_user!

      u.reload
      expect(u.expires_at).to be_within(1.day).of(2.months.from_now)
      expect(u.settings['subscription']['seconds_left']).to eq(banked)
      expect(u.settings['subscription']['expiration_source']).to eq('org_license')
    end

    it "leaves banked time alone while another organization still holds a seat" do
      u = User.create
      u.expires_at = 3.years.from_now
      u.settings['subscription'] = (u.settings['subscription'] || {}).merge('expiration_source' => 'purchase')
      u.save!
      first = Organization.create(:settings => {'total_licenses' => 1})
      second = Organization.create(:settings => {'total_licenses' => 1})
      license = License.create!(organization: first, seat_type: 'student', status: 'active', expires_at: 1.year.from_now)
      License.create!(organization: second, seat_type: 'student', status: 'active', expires_at: 200.days.from_now)
      first.claim_user(u, 'student', family_approved: true)
      second.claim_user(u.reload, 'student', family_approved: true)
      banked = u.reload.settings['subscription']['seconds_left']

      license.reload.release_user!

      u.reload
      expect(u.settings['subscription']['seconds_left']).to eq(banked)
      expect(u.managing_organization_id).to eq(second.id)
    end

    it "does not disturb another organization that still holds a seat" do
      u = User.create
      morning = Organization.create(:settings => {'total_licenses' => 1})
      afternoon = Organization.create(:settings => {'total_licenses' => 1})
      morning_license = License.create!(organization: morning, seat_type: 'student',
                                        status: 'active', expires_at: 30.days.from_now)
      afternoon_license = License.create!(organization: afternoon, seat_type: 'student',
                                          status: 'active', expires_at: 300.days.from_now)
      morning.claim_user(u, 'student', family_approved: true)
      afternoon.claim_user(u.reload, 'student', family_approved: true)

      # Morning's seat expires and is released while afternoon still holds and pays for one.
      morning_license.reload.release_user!

      u.reload
      # Afternoon keeps its seat and stays the sponsor. Unconditional release used to nil the
      # column and overwrite expires_at with a flat two-month trial here, so the student read as
      # in_trial? while a district was still paying.
      expect(afternoon_license.reload.user_id).to eq(u.id)
      expect(u.managing_organization_id).to eq(afternoon.id)
      expect(u.in_trial?).to eq(false)
      expect(u.expires_at.to_i).to be_within(5).of(afternoon_license.reload.expires_at.to_i)
      # Morning's seat genuinely returns to its pool.
      expect(morning_license.reload.user_id).to be_nil
    end

    it "leaves an uninvolved organization's sponsorship alone when a third org releases" do
      # With three sponsors, releasing a seat the column does NOT name must not move the column.
      # An earlier revision repointed whenever any survivor existed, which took sponsorship away
      # from an organization that had nothing to do with the release.
      u = User.create
      a = Organization.create(:settings => {'total_licenses' => 1})
      b = Organization.create(:settings => {'total_licenses' => 1})
      c = Organization.create(:settings => {'total_licenses' => 1})
      # Expiries are deliberately inverted relative to claim order: the survivor with the LONGEST
      # expiry (a) is NOT the organization the column names (c). With them aligned, an
      # unconditional repoint would write the same value the predicate leaves in place, and this
      # example would pass either way. Verified: replacing the predicate with `if true` used to
      # leave all five release_user! examples green.
      a_license = License.create!(organization: a, seat_type: 'student', status: 'active', expires_at: 300.days.from_now)
      b_license = License.create!(organization: b, seat_type: 'student', status: 'active', expires_at: 20.days.from_now)
      c_license = License.create!(organization: c, seat_type: 'student', status: 'active', expires_at: 10.days.from_now)
      a.claim_user(u, 'student', family_approved: true)
      b.claim_user(u.reload, 'student', family_approved: true)
      c.claim_user(u.reload, 'student', family_approved: true)
      expect(u.reload.managing_organization_id).to eq(c.id)

      b_license.reload.release_user!

      u.reload
      # C is untouched: still the sponsor, still holding its seat, expiry still C's. An
      # unconditional repoint would have written A here, since A is the longest-lived survivor.
      expect(u.managing_organization_id).to eq(c.id)
      expect(u.managing_organization_id).to_not eq(a.id)
      expect(c_license.reload.user_id).to eq(u.id)
      expect(u.expires_at.to_i).to be_within(5).of(c_license.reload.expires_at.to_i)
      expect(b_license.reload.user_id).to be_nil
    end

    it "repoints the sponsor column when the released seat was the one it named" do
      # The column names whichever organization claimed last. If THAT seat is released, leaving
      # the column alone would point it at an organization holding no seat, which is the state
      # Organization#claim_user checks for before writing it.
      u = User.create
      morning = Organization.create(:settings => {'total_licenses' => 1})
      afternoon = Organization.create(:settings => {'total_licenses' => 1})
      morning_license = License.create!(organization: morning, seat_type: 'student',
                                        status: 'active', expires_at: 30.days.from_now)
      afternoon_license = License.create!(organization: afternoon, seat_type: 'student',
                                          status: 'active', expires_at: 300.days.from_now)
      morning.claim_user(u, 'student', family_approved: true)
      afternoon.claim_user(u.reload, 'student', family_approved: true)
      expect(u.reload.managing_organization_id).to eq(afternoon.id)

      # Release the seat the column currently names.
      afternoon_license.reload.release_user!

      u.reload
      # The column must name an organization that actually holds an active seat.
      expect(u.managing_organization_id).to eq(morning.id)
      expect(morning_license.reload.user_id).to eq(u.id)
      expect(u.expires_at.to_i).to be_within(5).of(morning_license.reload.expires_at.to_i)
    end
  end
end
