require 'spec_helper'
require 'open3'
require 'tmpdir'
require 'json'

# The COPPA offboarding sweep mode (OffboardingCoppaExpirationWorker.mode) reaches the scheduler Job
# from the GitHub variable APP_COPPA_OFFBOARDING_SWEEP_ENABLED. A repository- or organization-level
# variable is the fallback for every environment, so the value has to name the environment it is
# for, and the deploy refuses any other value before it deploys anything. Runs the real step bash
# with a stub gcloud.
describe 'deploy-cloudrun.yml COPPA offboarding sweep setting' do
  let(:path) { Rails.root.join('.github', 'workflows', 'deploy-cloudrun.yml') }
  let(:workflow) { YAML.safe_load(File.read(path), permitted_classes: [Date, Time], aliases: true) }
  let(:all_steps) { workflow['jobs'].values.flat_map { |j| j['steps'] || [] } }

  def step(name)
    found = all_steps.select { |s| s['name'] == name }
    expect(found.length).to eq(1)
    found.first
  end

  let(:assemble_step) { step('Assert referenced secrets exist + assemble runtime env') }
  let(:scheduler_step) { step('Deploy scheduler Job (create or update)') }

  # Returns [success, output, the GITHUB_ENV lines as a hash].
  def assemble(value, env_name: 'staging')
    Dir.mktmpdir do |dir|
      File.write(File.join(dir, 'gcloud'), "#!/bin/bash\necho projects/p/secrets/x/versions/1\n")
      File.chmod(0o755, File.join(dir, 'gcloud'))
      github_env = File.join(dir, 'github_env')
      File.write(github_env, '')
      env = {
        'PATH' => "#{dir}:#{ENV['PATH']}",
        'GITHUB_ENV' => github_env, 'ENV_NAME' => env_name, 'GCP_PROJECT_ID' => 'p',
        'BOOT_SECRETS' => 'A=a:latest', 'NON_BOOT_SECRETS' => 'B=b:latest',
        'APP_ENV_VARS_STATIC' => 'X=1',
        'V_WEB_CONCURRENCY' => nil, 'V_MAX_THREADS' => nil, 'V_SES_EVENTS_QUEUE_URL' => nil,
        'V_OFFLINE_APP_SHELL' => nil,
        'V_UPLOADS_S3_BUCKET' => 'u', 'V_STATIC_S3_BUCKET' => 's', 'V_SENTRY_ENVIRONMENT' => 'e',
        'V_COPPA_OFFBOARDING_SWEEP' => value
      }
      if env_name == 'production'
        env.merge!('V_UPLOADS_S3_CDN' => 'cdn.example.com', 'V_REMOTE_EXTRA_DATA' => 'true',
                   'V_MEDIACONVERT_QUEUE_ARN' => 'arn:aws:mediaconvert:us-west-2:000000000000:queues/example')
      end
      out, status = Open3.capture2e(env, 'bash', '-c', assemble_step['run'])
      written = File.read(github_env).lines.map(&:chomp).map { |l| l.split('=', 2) }.to_h
      return [status.success?, out, written]
    end
  end

  # Returns [success, output, the --set-env-vars list the deploy was given].
  def deploy_scheduler(mode, landed: nil, bedrock: true, secrets: %w[A B])
    Dir.mktmpdir do |dir|
      described = secrets.map { |n| { 'name' => n, 'valueFrom' => { 'secretKeyRef' => { 'name' => n.downcase } } } }
      described << { 'name' => 'BEDROCK_EXPECTED_AWS_ACCOUNT', 'value' => '239044785114' } if bedrock
      described << { 'name' => 'COPPA_OFFBOARDING_SWEEP_ENABLED', 'value' => landed } if landed
      json = { 'spec' => { 'template' => { 'spec' => { 'template' => { 'spec' => {
        'containers' => [{ 'env' => described }] } } } } } }
      File.write(File.join(dir, 'describe.json'), JSON.generate(json))
      File.write(File.join(dir, 'gcloud'), <<~SH)
        #!/bin/bash
        if [ "$3" = "describe" ]; then cat "#{dir}/describe.json"; else printf '%s\\n' "$@" > "#{dir}/deploy_args"; fi
      SH
      File.chmod(0o755, File.join(dir, 'gcloud'))
      env = {
        'PATH' => "#{dir}:#{ENV['PATH']}",
        'SCHEDULER_JOB' => 'job', 'IMAGE' => 'img', 'GCP_REGION' => 'r', 'RUNTIME_SA' => 'sa',
        'GCP_CLOUDSQL_INSTANCE' => 'c', 'GCP_VPC_NETWORK' => 'n', 'GCP_VPC_SUBNET' => 's',
        'APP_ENV_VARS' => 'X=1', 'BOOT_SECRETS' => 'A=a:latest', 'NON_BOOT_SECRETS' => 'B=b:latest',
        'SCHEDULER_COPPA_SWEEP_MODE' => mode
      }
      out, status = Open3.capture2e(env, 'bash', '-c', scheduler_step['run'])
      args_file = File.join(dir, 'deploy_args')
      args = File.exist?(args_file) ? File.read(args_file).lines.map(&:chomp) : []
      i = args.index('--set-env-vars')
      return [status.success?, out, i ? args[i + 1].split(',') : nil]
    end
  end

  describe 'the assemble step (before any deploy)' do
    it 'reads the value from the GitHub variable' do
      expect(assemble_step['env']['V_COPPA_OFFBOARDING_SWEEP']).to eq('${{ vars.APP_COPPA_OFFBOARDING_SWEEP_ENABLED }}')
    end

    it 'leaves the sweep off when the variable is unset or blank' do
      [nil, ''].each do |value|
        ok, out, written = assemble(value)
        expect(ok).to eq(true), out
        expect(written['SCHEDULER_COPPA_SWEEP_MODE']).to eq('')
        expect(out).not_to include('::notice::')
      end
    end

    it 'accepts a mode that names this environment and reports it' do
      ok, out, written = assemble('staging:report')
      expect(ok).to eq(true), out
      expect(written['SCHEDULER_COPPA_SWEEP_MODE']).to eq('report')
      # The confirmation comes from the scheduler step after the read-back, not from here: this
      # step cannot know whether the Job will be redeployed (DEPLOY_WORKER).
      expect(out).not_to include('::notice::')

      ok, out, written = assemble('production:true', env_name: 'production')
      expect(ok).to eq(true), out
      expect(written['SCHEDULER_COPPA_SWEEP_MODE']).to eq('true')
    end

    it 'refuses a value that names another environment, the repository-scope fallback case' do
      [['staging:report', 'production'], ['production:true', 'staging'], ['staging:true', 'dev']].each do |value, env_name|
        ok, out, written = assemble(value, env_name: env_name)
        expect(ok).to eq(false), "#{value} in #{env_name}"
        expect(out).to include('APP_COPPA_OFFBOARDING_SWEEP_ENABLED')
        expect(written['SCHEDULER_COPPA_SWEEP_MODE']).to be_nil
      end
    end

    it 'refuses a value without an environment, and any other shape' do
      ['true', 'report', 'TRUE', 'staging:TRUE', 'staging:false', ' staging:report', 'staging:report ',
       'staging:report,EVIL=1', "staging:report\nEVIL=1", 'staging:report:true'].each do |value|
        ok, out, = assemble(value)
        expect(ok).to eq(false), value.inspect
        expect(out).to include('APP_COPPA_OFFBOARDING_SWEEP_ENABLED')
      end
    end

    it 'never puts the setting in the env shared by web, worker and migrations' do
      ok, out, written = assemble('staging:true')
      expect(ok).to eq(true), out
      expect(written['APP_ENV_VARS'].to_s.split(',').grep(/COPPA/i)).to eq([])
      expect(written['MIGRATE_ENV_VARS'].to_s.split(',').grep(/COPPA/i)).to eq([])
    end
  end

  # The step's read-back uses jq, as the rest of this workflow does; the ubuntu-latest runner has it.
  describe 'the scheduler step' do
    it 'deploys without the setting when the sweep is off' do
      ok, out, vars = deploy_scheduler('')
      expect(ok).to eq(true), out
      expect(vars).to include('X=1')
      expect(vars.grep(/COPPA/)).to eq([])
      expect(out).to match(/::notice::.*\(read back\): off$/)
    end

    it 'passes the resolved mode to the Job' do
      ok, out, vars = deploy_scheduler('report', landed: 'report')
      expect(ok).to eq(true), out
      expect(vars).to include('COPPA_OFFBOARDING_SWEEP_ENABLED=report')
      expect(out).to match(/::notice::.*\(read back\): report$/)
    end

    # The Job is updated before the step's other checks; if one of them fails after the deploy, the
    # mode the Job now runs must already have been reported.
    it 'reports the mode that landed even when a later check in the step fails' do
      ok, out, = deploy_scheduler('true', landed: 'true', bedrock: false)
      expect(ok).to eq(false)
      expect(out).to include('BEDROCK_EXPECTED_AWS_ACCOUNT')
      expect(out).to match(/::notice::.*\(read back\): true$/)

      ok, out, = deploy_scheduler('true', landed: 'true', secrets: %w[A])
      expect(ok).to eq(false)
      expect(out).to include('missing secret-backed env: B')
      expect(out).to match(/::notice::.*\(read back\): true$/)
    end

    it 'fails when the value on the Job is not the resolved mode' do
      ok, out, = deploy_scheduler('report', landed: nil)
      expect(ok).to eq(false)
      expect(out).to include('COPPA_OFFBOARDING_SWEEP_ENABLED')
      expect(out).not_to include('::notice::')

      ok, out, = deploy_scheduler('', landed: 'true')
      expect(ok).to eq(false)
      expect(out).to include('COPPA_OFFBOARDING_SWEEP_ENABLED')
    end

    it 'does not read the GitHub variable itself (only the assemble step does)' do
      expect(scheduler_step['run']).not_to include('${{ vars.')
      expect((scheduler_step['env'] || {}).values.join).not_to include('APP_COPPA_OFFBOARDING_SWEEP_ENABLED')
    end
  end

  it 'keeps the setting out of the static env every service shares' do
    expect(workflow['jobs']['deploy']['env']['APP_ENV_VARS_STATIC'].to_s).not_to match(/COPPA/i)
  end

  it 'leaves the web, worker pool and migration steps without the setting' do
    others = all_steps.reject { |s| [assemble_step['name'], scheduler_step['name']].include?(s['name']) }
    offenders = others.select { |s| "#{s['run']} #{s['env']}".include?('COPPA') }.map { |s| s['name'] }
    expect(offenders).to eq([])
  end

  # The scheduler step reads SCHEDULER_COPPA_SWEEP_MODE from GITHUB_ENV, which only carries within one
  # job, and the check must fail the run before migrations or any deploy.
  it 'validates in the deploy job, before the migration, and before the scheduler step' do
    names = workflow['jobs']['deploy']['steps'].map { |s| s['name'] }
    assemble_at = names.index(assemble_step['name'])
    migrate_at = names.index('Run database migration (Cloud Run Job)')
    scheduler_at = names.index(scheduler_step['name'])
    expect([assemble_at, migrate_at, scheduler_at]).to all(be_a(Integer))
    expect(assemble_at).to be < migrate_at
    expect(migrate_at).to be < scheduler_at
  end

  it 'lists the variable in the workflow header' do
    expect(File.read(path)).to match(/^#\s+APP_COPPA_OFFBOARDING_SWEEP_ENABLED\s+--/)
  end
end
