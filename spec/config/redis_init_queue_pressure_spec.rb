require 'spec_helper'

# QUEUE_SLOW_BOG and QUEUE_DEFAULT_BOG arrive from the environment as strings;
# the thresholds they override are integers.
describe RedisInit do
  describe 'any_queue_pressure?' do
    before(:each) do
      RedisInit.reset_queue_pressure_cache!
      allow(RedisInit).to receive(:queue_pressure?).and_return(false)
    end

    after(:each) do
      RedisInit.reset_queue_pressure_cache!
    end

    it 'compares the slow queue with QUEUE_SLOW_BOG as a number' do
      allow(RedisInit).to receive(:queue_size).with('slow').and_return(150)
      allow(RedisInit).to receive(:queue_size).with('default').and_return(0)
      stub_const('ENV', ENV.to_h.merge('QUEUE_SLOW_BOG' => '100'))
      expect(RedisInit.any_queue_pressure?).to eq(true)
    end

    it 'compares the default queue with QUEUE_DEFAULT_BOG as a number' do
      allow(RedisInit).to receive(:queue_size).with('slow').and_return(0)
      allow(RedisInit).to receive(:queue_size).with('default').and_return(50)
      stub_const('ENV', ENV.to_h.merge('QUEUE_DEFAULT_BOG' => '100'))
      expect(RedisInit.any_queue_pressure?).to eq(false)
    end

    it 'uses the built-in thresholds when neither variable is set' do
      allow(RedisInit).to receive(:queue_size).with('slow').and_return(20001)
      allow(RedisInit).to receive(:queue_size).with('default').and_return(0)
      stub_const('ENV', ENV.to_h.except('QUEUE_SLOW_BOG', 'QUEUE_DEFAULT_BOG'))
      expect(RedisInit.any_queue_pressure?).to eq(true)
    end
  end
end
