/**
 * Synth AudioWorklet Processor - Full Edition
 * - 4x Oversampling
 * - 8 Voice Polyphony  
 * - 4 Unison with Detune
 * - Freeverb Reverb
 */

const OVERSAMPLE_FACTOR = 4;
const OVERSAMPLE_RATE = 176400;
const MAX_VOICES = 8;
const UNISON_COUNT = 4;

// Comb and Allpass lengths for Freeverb
const COMB_LENGTHS = [1116, 1188, 1277, 1356, 1422, 1491, 1557, 1617];
const ALLPASS_LENGTHS = [556, 441, 341, 225];

// ============================================
// Unison Oscillator
// ============================================
class UnisonOsc {
  constructor() {
    this.phases = new Float64Array(UNISON_COUNT);
    this.freq = 440;
    this.detuneAmount = 15; // cents
  }
  
  reset() {
    this.phases.fill(0);
  }
  
  process() {
    let output = 0;
    const detuneSpread = this.detuneAmount / (UNISON_COUNT - 1);
    
    for (let i = 0; i < UNISON_COUNT; i++) {
      const detuneCents = -this.detuneAmount + detuneSpread * 2 * i;
      const freq = this.freq * this.centsToRatio(detuneCents);
      const dt = freq / OVERSAMPLE_RATE;
      
      this.phases[i] += dt;
      if (this.phases[i] >= 1) this.phases[i] -= 1;
      
      // Saw with polyBLEP
      const naive = this.phases[i] * 2 - 1;
      output += naive - this.polyBlep(this.phases[i], dt);
    }
    
    return output / UNISON_COUNT;
  }
  
  centsToRatio(cents) {
    const x = cents / 1200 * 0.693147;
    return 1 + x + x * x * 0.5;
  }
  
  polyBlep(t, dt) {
    if (t < dt) {
      const tn = t / dt;
      return 2 * tn - tn * tn - 1;
    } else if (t > 1 - dt) {
      const tn = (t - 1) / dt;
      return tn * tn + 2 * tn + 1;
    }
    return 0;
  }
}

// ============================================
// Moog Ladder Filter
// ============================================
class MoogFilter {
  constructor() {
    this.stage = new Float64Array(4);
    this.delay = new Float64Array(4);
    this.cutoff = 0.5;
    this.resonance = 2;
  }
  
  reset() {
    this.stage.fill(0);
    this.delay.fill(0);
  }
  
  process(input) {
    const f = Math.max(0.001, Math.min(0.999, this.cutoff)) * 1.16;
    const f2 = f * f;
    const fb = this.resonance * (1 - 0.15 * f2);
    
    const inputFb = input - this.delay[3] * fb;
    const inputSat = this.fastTanh(inputFb);
    
    this.stage[0] = inputSat * f2 + this.delay[0] * (1 - f);
    this.delay[0] = this.stage[0];
    
    this.stage[1] = this.stage[0] * f + this.delay[1] * (1 - f);
    this.delay[1] = this.stage[1];
    
    this.stage[2] = this.stage[1] * f + this.delay[2] * (1 - f);
    this.delay[2] = this.stage[2];
    
    this.stage[3] = this.stage[2] * f + this.delay[3] * (1 - f);
    this.delay[3] = this.stage[3];
    
    return this.stage[3];
  }
  
  fastTanh(x) {
    if (x < -3) return -1;
    if (x > 3) return 1;
    const x2 = x * x;
    return x * (27 + x2) / (27 + 9 * x2);
  }
}

// ============================================
// ADSR Envelope
// ============================================
class Envelope {
  constructor() {
    this.value = 0;
    this.stage = 0; // 0=idle, 1=attack, 2=decay, 3=sustain, 4=release
    this.attack = 0.01;
    this.decay = 0.1;
    this.sustain = 0.7;
    this.release = 0.3;
  }
  
  trigger() {
    this.stage = 1;
    if (this.value < 0.001) this.value = 0.001;
  }
  
  releaseNote() {
    this.stage = 4;
  }
  
  process() {
    switch (this.stage) {
      case 1: {
        const rate = 1 / (this.attack * OVERSAMPLE_RATE + 1);
        this.value += rate;
        if (this.value >= 1) {
          this.value = 1;
          this.stage = 2;
        }
        break;
      }
      case 2: {
        const rate = (1 - this.sustain) / (this.decay * OVERSAMPLE_RATE + 1);
        this.value -= rate;
        if (this.value <= this.sustain) {
          this.value = this.sustain;
          this.stage = 3;
        }
        break;
      }
      case 3:
        break;
      case 4: {
        const rate = this.sustain / (this.release * OVERSAMPLE_RATE + 1);
        this.value -= rate;
        if (this.value <= 0) {
          this.value = 0;
          this.stage = 0;
        }
        break;
      }
    }
    return this.value;
  }
  
  isActive() {
    return this.stage !== 0;
  }
}

// ============================================
// Voice
// ============================================
class Voice {
  constructor() {
    this.active = false;
    this.note = 0;
    this.osc = new UnisonOsc();
    this.filter = new MoogFilter();
    this.env = new Envelope();
  }
  
  noteOn(note, freq) {
    this.active = true;
    this.note = note;
    this.osc.freq = freq;
    this.osc.reset();
    this.filter.reset();
    this.env.trigger();
  }
  
  noteOff() {
    this.env.releaseNote();
  }
  
  process(baseCutoff) {
    if (!this.active) return 0;
    
    const oscOut = this.osc.process();
    const env = this.env.process();
    
    this.filter.cutoff = baseCutoff * (0.3 + env * 0.7);
    const filtered = this.filter.process(oscOut);
    
    if (!this.env.isActive()) {
      this.active = false;
    }
    
    return filtered * env;
  }
}

// ============================================
// Comb Filter
// ============================================
class CombFilter {
  constructor(length) {
    this.buffer = new Float64Array(length);
    this.index = 0;
    this.length = length;
    this.feedback = 0.84;
    this.damp = 0.2;
    this.filterStore = 0;
  }
  
  process(input) {
    const output = this.buffer[this.index];
    this.filterStore = output * (1 - this.damp) + this.filterStore * this.damp;
    this.buffer[this.index] = input + this.filterStore * this.feedback;
    this.index = (this.index + 1) % this.length;
    return output;
  }
  
  clear() {
    this.buffer.fill(0);
    this.filterStore = 0;
  }
}

// ============================================
// Allpass Filter
// ============================================
class AllpassFilter {
  constructor(length) {
    this.buffer = new Float64Array(length);
    this.index = 0;
    this.length = length;
  }
  
  process(input) {
    const buffered = this.buffer[this.index];
    const output = -input + buffered;
    this.buffer[this.index] = input + buffered * 0.5;
    this.index = (this.index + 1) % this.length;
    return output;
  }
  
  clear() {
    this.buffer.fill(0);
  }
}

// ============================================
// Freeverb
// ============================================
class Reverb {
  constructor() {
    this.combs = COMB_LENGTHS.map(len => new CombFilter(len));
    this.allpasses = ALLPASS_LENGTHS.map(len => new AllpassFilter(len));
    this.wet = 0.3;
    this.dry = 0.7;
    this.roomSize = 0.84;
    this.damping = 0.2;
  }
  
  updateParams() {
    for (const comb of this.combs) {
      comb.feedback = this.roomSize;
      comb.damp = this.damping;
    }
  }
  
  process(input) {
    let combSum = 0;
    for (const comb of this.combs) {
      combSum += comb.process(input);
    }
    
    let output = combSum;
    for (const ap of this.allpasses) {
      output = ap.process(output);
    }
    
    return input * this.dry + output * this.wet * 0.15;
  }
  
  clear() {
    for (const comb of this.combs) comb.clear();
    for (const ap of this.allpasses) ap.clear();
  }
}

// ============================================
// Downsampler
// ============================================
class Downsampler {
  constructor() {
    this.buffer = new Float64Array(OVERSAMPLE_FACTOR);
    this.index = 0;
  }
  
  push(sample) {
    this.buffer[this.index] = sample;
    this.index = (this.index + 1) % OVERSAMPLE_FACTOR;
  }
  
  getOutput() {
    let sum = 0;
    for (let i = 0; i < OVERSAMPLE_FACTOR; i++) {
      sum += this.buffer[i];
    }
    return sum / OVERSAMPLE_FACTOR;
  }
}

// ============================================
// Full JS Synth Engine
// ============================================
class JSSynthEngine {
  constructor() {
    this.voices = [];
    for (let i = 0; i < MAX_VOICES; i++) {
      this.voices.push(new Voice());
    }
    this.reverb = new Reverb();
    this.downsampler = new Downsampler();
    
    this.filterCutoff = 0.5;
    this.filterResonance = 2;
    this.detune = 15;
    this.reverbWet = 0.3;
    
    this.outputBuffer = new Float64Array(256);
  }
  
  init_synth() {
    for (const voice of this.voices) {
      voice.active = false;
      voice.filter.resonance = this.filterResonance;
      voice.osc.detuneAmount = this.detune;
    }
    this.reverb.clear();
    this.reverb.wet = this.reverbWet;
    this.reverb.updateParams();
  }
  
  findFreeVoice() {
    for (let i = 0; i < MAX_VOICES; i++) {
      if (!this.voices[i].active) return i;
    }
    return 0; // Steal oldest
  }
  
  findVoiceByNote(note) {
    for (let i = 0; i < MAX_VOICES; i++) {
      if (this.voices[i].active && this.voices[i].note === note) return i;
    }
    return -1;
  }
  
  note_on(note, freq) {
    const idx = this.findFreeVoice();
    this.voices[idx].filter.resonance = this.filterResonance;
    this.voices[idx].osc.detuneAmount = this.detune;
    this.voices[idx].noteOn(note, freq);
  }
  
  note_off(note) {
    const idx = this.findVoiceByNote(note);
    if (idx >= 0) this.voices[idx].noteOff();
  }
  
  note_off_all() {
    for (const voice of this.voices) {
      if (voice.active) voice.noteOff();
    }
  }
  
  render(length) {
    const len = Math.min(length, 256);
    
    for (let i = 0; i < len; i++) {
      // 4x oversampling
      for (let os = 0; os < OVERSAMPLE_FACTOR; os++) {
        let mix = 0;
        
        // Sum all voices
        for (const voice of this.voices) {
          mix += voice.process(this.filterCutoff);
        }
        
        // Reverb
        const reverbed = this.reverb.process(mix * 0.3);
        this.downsampler.push(reverbed);
      }
      
      this.outputBuffer[i] = this.downsampler.getOutput() * 0.7;
    }
    
    return len;
  }
  
  get_sample(index) {
    return (index >= 0 && index < 256) ? this.outputBuffer[index] : 0;
  }
  
  set_filter_cutoff(value) {
    this.filterCutoff = Math.max(0, Math.min(1, value));
  }
  
  set_filter_resonance(value) {
    this.filterResonance = Math.max(0, Math.min(4, value));
    for (const voice of this.voices) {
      voice.filter.resonance = this.filterResonance;
    }
  }
  
  set_attack(value) {
    const v = Math.max(0.001, value);
    for (const voice of this.voices) voice.env.attack = v;
  }
  
  set_decay(value) {
    const v = Math.max(0.001, value);
    for (const voice of this.voices) voice.env.decay = v;
  }
  
  set_sustain(value) {
    const v = Math.max(0, Math.min(1, value));
    for (const voice of this.voices) voice.env.sustain = v;
  }
  
  set_release(value) {
    const v = Math.max(0.001, value);
    for (const voice of this.voices) voice.env.release = v;
  }
  
  set_detune(value) {
    this.detune = Math.max(0, Math.min(50, value));
    for (const voice of this.voices) {
      voice.osc.detuneAmount = this.detune;
    }
  }
  
  set_reverb_wet(value) {
    this.reverbWet = Math.max(0, Math.min(1, value));
    this.reverb.wet = this.reverbWet;
  }
  
  set_reverb_size(value) {
    this.reverb.roomSize = Math.max(0, Math.min(1, value));
    this.reverb.updateParams();
  }
  
  set_reverb_damping(value) {
    this.reverb.damping = Math.max(0, Math.min(1, value));
    this.reverb.updateParams();
  }
}

// ============================================
// AudioWorklet Processor
// ============================================
class SynthProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    
    this.engine = null;
    this.engineType = options.processorOptions?.engine || 'js';
    this.isReady = false;
    
    this.perfSampleCount = 0;
    this.perfReportInterval = 10;
    
    this.port.onmessage = async (event) => {
      const { type, data } = event.data;
      
      switch (type) {
        case 'init':
          await this.initEngine(data);
          break;
          
        case 'noteOn':
          if (this.isReady) {
            // note_on now takes note number and frequency
            this.engine.note_on(data.note, data.freq);
          }
          break;
          
        case 'noteOff':
          if (this.isReady) {
            if (data.note !== undefined) {
              this.engine.note_off(data.note);
            } else {
              this.engine.note_off_all();
            }
          }
          break;
          
        case 'setParam':
          if (this.isReady) {
            const fnMap = {
              cutoff: 'set_filter_cutoff',
              resonance: 'set_filter_resonance',
              attack: 'set_attack',
              decay: 'set_decay',
              sustain: 'set_sustain',
              release: 'set_release',
              detune: 'set_detune',
              reverbWet: 'set_reverb_wet',
              reverbSize: 'set_reverb_size',
              reverbDamping: 'set_reverb_damping'
            };
            const fn = fnMap[data.name];
            if (fn && this.engine[fn]) {
              this.engine[fn](data.value);
            }
          }
          break;
      }
    };
  }
  
  async initEngine(data) {
    try {
      if (data.wasmBytes) {
        const { instance } = await WebAssembly.instantiate(data.wasmBytes, {
          spectest: { print_char: () => {} }
        });
        this.engine = instance.exports;
        this.engineType = 'wasm';
      } else {
        this.engine = new JSSynthEngine();
        this.engineType = 'js';
      }
      
      this.engine.init_synth();
      this.isReady = true;
      
      this.port.postMessage({ type: 'ready' });
    } catch (e) {
      this.port.postMessage({ 
        type: 'error', 
        data: { message: e.toString() }
      });
    }
  }
  
  process(inputs, outputs, parameters) {
    if (!this.isReady) return true;
    
    const output = outputs[0];
    const channel = output[0];
    
    const startTime = currentTime;
    
    this.engine.render(channel.length);
    
    for (let i = 0; i < channel.length; i++) {
      channel[i] = this.engine.get_sample(i);
    }
    
    if (output[1]) {
      for (let i = 0; i < channel.length; i++) {
        output[1][i] = channel[i];
      }
    }
    
    const endTime = currentTime;
    const renderTime = (endTime - startTime) * 1000000;
    
    this.perfSampleCount++;
    if (this.perfSampleCount >= this.perfReportInterval) {
      this.port.postMessage({
        type: 'perf',
        data: { renderTime: renderTime > 0 ? renderTime : 1 }
      });
      this.perfSampleCount = 0;
    }
    
    return true;
  }
}

registerProcessor('synth-processor', SynthProcessor);