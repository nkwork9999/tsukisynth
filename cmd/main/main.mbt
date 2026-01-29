// Moog風シンセ - グローバル状態をstructで管理

let sample_rate : Double = 44100.0

// グローバル状態を1つのstructにまとめる
struct SynthState {
  mut osc_phase : Double
  mut osc_freq : Double
  mut stage0 : Double
  mut stage1 : Double
  mut stage2 : Double
  mut stage3 : Double
  mut delay0 : Double
  mut delay1 : Double
  mut delay2 : Double
  mut delay3 : Double
  mut filter_cutoff : Double
  mut filter_resonance : Double
  mut env_value : Double
  mut env_stage : Int
  mut env_attack : Double
  mut env_decay : Double
  mut env_sustain : Double
  mut env_release : Double
  mut output_buffer : FixedArray[Double]
}

// グローバル状態のインスタンス
let state : SynthState = {
  osc_phase: 0.0,
  osc_freq: 440.0,
  stage0: 0.0, stage1: 0.0, stage2: 0.0, stage3: 0.0,
  delay0: 0.0, delay1: 0.0, delay2: 0.0, delay3: 0.0,
  filter_cutoff: 0.5,
  filter_resonance: 2.0,
  env_value: 0.0,
  env_stage: 0,
  env_attack: 0.01,
  env_decay: 0.1,
  env_sustain: 0.7,
  env_release: 0.3,
  output_buffer: FixedArray::make(256, 0.0)
}

fn fast_tanh(x : Double) -> Double {
  if x < -3.0 { -1.0 }
  else if x > 3.0 { 1.0 }
  else {
    let x2 = x * x
    x * (27.0 + x2) / (27.0 + 9.0 * x2)
  }
}

fn min(a : Double, b : Double) -> Double { if a < b { a } else { b } }
fn max(a : Double, b : Double) -> Double { if a > b { a } else { b } }
fn clamp(x : Double, lo : Double, hi : Double) -> Double { max(lo, min(hi, x)) }

fn poly_blep(t : Double, dt : Double) -> Double {
  if t < dt {
    let t_norm = t / dt
    2.0 * t_norm - t_norm * t_norm - 1.0
  } else if t > 1.0 - dt {
    let t_norm = (t - 1.0) / dt
    t_norm * t_norm + 2.0 * t_norm + 1.0
  } else { 0.0 }
}

fn saw_oscillator() -> Double {
  let dt = state.osc_freq / sample_rate
  state.osc_phase = state.osc_phase + dt
  if state.osc_phase >= 1.0 { state.osc_phase = state.osc_phase - 1.0 }
  let naive = state.osc_phase * 2.0 - 1.0
  naive - poly_blep(state.osc_phase, dt)
}

fn moog_filter(input : Double) -> Double {
  let f = clamp(state.filter_cutoff, 0.001, 0.999) * 1.16
  let f2 = f * f
  let fb = state.filter_resonance * (1.0 - 0.15 * f2)
  let input_fb = input - state.delay3 * fb
  let input_sat = fast_tanh(input_fb)
  state.stage0 = input_sat * f2 + state.delay0 * (1.0 - f)
  state.delay0 = state.stage0
  state.stage1 = state.stage0 * f + state.delay1 * (1.0 - f)
  state.delay1 = state.stage1
  state.stage2 = state.stage1 * f + state.delay2 * (1.0 - f)
  state.delay2 = state.stage2
  state.stage3 = state.stage2 * f + state.delay3 * (1.0 - f)
  state.delay3 = state.stage3
  state.stage3
}

fn reset_filter() -> Unit {
  state.stage0 = 0.0; state.stage1 = 0.0; state.stage2 = 0.0; state.stage3 = 0.0
  state.delay0 = 0.0; state.delay1 = 0.0; state.delay2 = 0.0; state.delay3 = 0.0
}

fn process_envelope() -> Double {
  match state.env_stage {
    1 => {
      let rate = 1.0 / (state.env_attack * sample_rate + 1.0)
      state.env_value = state.env_value + rate
      if state.env_value >= 1.0 { state.env_value = 1.0; state.env_stage = 2 }
    }
    2 => {
      let rate = (1.0 - state.env_sustain) / (state.env_decay * sample_rate + 1.0)
      state.env_value = state.env_value - rate
      if state.env_value <= state.env_sustain { state.env_value = state.env_sustain; state.env_stage = 3 }
    }
    3 => ()
    4 => {
      let rate = state.env_sustain / (state.env_release * sample_rate + 1.0)
      state.env_value = state.env_value - rate
      if state.env_value <= 0.0 { state.env_value = 0.0; state.env_stage = 0 }
    }
    _ => ()
  }
  state.env_value
}

pub fn init_synth() -> Unit {
  state.osc_phase = 0.0
  state.osc_freq = 440.0
  reset_filter()
  state.env_value = 0.0
  state.env_stage = 0
  state.output_buffer = FixedArray::make(256, 0.0)
}

pub fn render(length : Int) -> Int {
  let len = if length > 256 { 256 } else { length }
  for i = 0; i < len; i = i + 1 {
    let osc_out = saw_oscillator()
    let env = process_envelope()
    let cutoff_mod = state.filter_cutoff * (0.3 + env * 0.7)
    let saved_cutoff = state.filter_cutoff
    state.filter_cutoff = cutoff_mod
    let filtered = moog_filter(osc_out)
    state.filter_cutoff = saved_cutoff
    state.output_buffer[i] = filtered * env * 0.5
  }
  len
}

pub fn get_sample(index : Int) -> Double {
  if index >= 0 && index < 256 { state.output_buffer[index] } else { 0.0 }
}

pub fn note_on(freq : Double) -> Unit {
  state.osc_freq = freq
  state.osc_phase = 0.0
  state.env_stage = 1
  if state.env_value < 0.001 { state.env_value = 0.001 }
}

pub fn note_off() -> Unit { state.env_stage = 4 }

pub fn set_filter_cutoff(value : Double) -> Unit { state.filter_cutoff = clamp(value, 0.0, 1.0) }
pub fn set_filter_resonance(value : Double) -> Unit { state.filter_resonance = clamp(value, 0.0, 4.0) }
pub fn set_attack(value : Double) -> Unit { state.env_attack = max(0.001, value) }
pub fn set_decay(value : Double) -> Unit { state.env_decay = max(0.001, value) }
pub fn set_sustain(value : Double) -> Unit { state.env_sustain = clamp(value, 0.0, 1.0) }
pub fn set_release(value : Double) -> Unit { state.env_release = max(0.001, value) }

fn main { init_synth() }