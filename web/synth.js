/**
 * Pure JavaScript Moog-style Synthesizer
 * Equivalent implementation to the MoonBit WASM version
 */

class JSSynthEngine {
  constructor() {
    this.sampleRate = 44100;
    
    // Oscillator state
    this.oscPhase = 0;
    this.oscFreq = 440;
    
    // Moog filter state (4-pole ladder)
    this.stage = [0, 0, 0, 0];
    this.delay = [0, 0, 0, 0];
    this.filterCutoff = 0.5;
    this.filterResonance = 2.0;
    
    // ADSR envelope
    this.envValue = 0;
    this.envStage = 0; // 0=idle, 1=attack, 2=decay, 3=sustain, 4=release
    this.envAttack = 0.01;
    this.envDecay = 0.1;
    this.envSustain = 0.7;
    this.envRelease = 0.3;
    
    // Output buffer
    this.outputBuffer = new Float64Array(256);
  }
  
  // Fast tanh approximation (matches MoonBit implementation)
  fastTanh(x) {
    if (x < -3) return -1;
    if (x > 3) return 1;
    const x2 = x * x;
    return x * (27 + x2) / (27 + 9 * x2);
  }
  
  clamp(x, lo, hi) {
    return Math.max(lo, Math.min(hi, x));
  }
  
  // PolyBLEP anti-aliasing for saw oscillator
  polyBlep(t, dt) {
    if (t < dt) {
      const tNorm = t / dt;
      return 2 * tNorm - tNorm * tNorm - 1;
    } else if (t > 1 - dt) {
      const tNorm = (t - 1) / dt;
      return tNorm * tNorm + 2 * tNorm + 1;
    }
    return 0;
  }
  
  // Saw oscillator with anti-aliasing
  sawOscillator() {
    const dt = this.oscFreq / this.sampleRate;
    this.oscPhase += dt;
    if (this.oscPhase >= 1) {
      this.oscPhase -= 1;
    }
    const naive = this.oscPhase * 2 - 1;
    return naive - this.polyBlep(this.oscPhase, dt);
  }
  
  // Moog ladder filter (4-pole lowpass)
  moogFilter(input) {
    const f = this.clamp(this.filterCutoff, 0.001, 0.999) * 1.16;
    const f2 = f * f;
    const fb = this.filterResonance * (1 - 0.15 * f2);
    
    // Feedback with tanh saturation
    const inputFb = input - this.delay[3] * fb;
    const inputSat = this.fastTanh(inputFb);
    
    // 4 cascaded 1-pole filters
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
  
  resetFilter() {
    this.stage.fill(0);
    this.delay.fill(0);
  }
  
  // ADSR envelope processor
  processEnvelope() {
    switch (this.envStage) {
      case 1: { // Attack
        const rate = 1 / (this.envAttack * this.sampleRate + 1);
        this.envValue += rate;
        if (this.envValue >= 1) {
          this.envValue = 1;
          this.envStage = 2;
        }
        break;
      }
      case 2: { // Decay
        const rate = (1 - this.envSustain) / (this.envDecay * this.sampleRate + 1);
        this.envValue -= rate;
        if (this.envValue <= this.envSustain) {
          this.envValue = this.envSustain;
          this.envStage = 3;
        }
        break;
      }
      case 3: // Sustain (hold)
        break;
      case 4: { // Release
        const rate = this.envSustain / (this.envRelease * this.sampleRate + 1);
        this.envValue -= rate;
        if (this.envValue <= 0) {
          this.envValue = 0;
          this.envStage = 0;
        }
        break;
      }
    }
    return this.envValue;
  }
  
  // Initialize/reset synth
  init() {
    this.oscPhase = 0;
    this.oscFreq = 440;
    this.resetFilter();
    this.envValue = 0;
    this.envStage = 0;
    this.outputBuffer.fill(0);
  }
  
  // Render audio samples
  render(length) {
    const len = Math.min(length, 256);
    
    for (let i = 0; i < len; i++) {
      // Generate oscillator
      const oscOut = this.sawOscillator();
      
      // Process envelope
      const env = this.processEnvelope();
      
      // Modulate filter cutoff with envelope
      const cutoffMod = this.filterCutoff * (0.3 + env * 0.7);
      const savedCutoff = this.filterCutoff;
      this.filterCutoff = cutoffMod;
      
      // Apply filter
      const filtered = this.moogFilter(oscOut);
      
      this.filterCutoff = savedCutoff;
      
      // Output with envelope amplitude
      this.outputBuffer[i] = filtered * env * 0.5;
    }
    
    return len;
  }
  
  // Get sample at index
  getSample(index) {
    if (index >= 0 && index < 256) {
      return this.outputBuffer[index];
    }
    return 0;
  }
  
  // Note on
  noteOn(freq) {
    this.oscFreq = freq;
    this.oscPhase = 0;
    this.envStage = 1;
    if (this.envValue < 0.001) {
      this.envValue = 0.001;
    }
  }
  
  // Note off
  noteOff() {
    this.envStage = 4;
  }
  
  // Parameter setters
  setFilterCutoff(value) {
    this.filterCutoff = this.clamp(value, 0, 1);
  }
  
  setFilterResonance(value) {
    this.filterResonance = this.clamp(value, 0, 4);
  }
  
  setAttack(value) {
    this.envAttack = Math.max(0.001, value);
  }
  
  setDecay(value) {
    this.envDecay = Math.max(0.001, value);
  }
  
  setSustain(value) {
    this.envSustain = this.clamp(value, 0, 1);
  }
  
  setRelease(value) {
    this.envRelease = Math.max(0.001, value);
  }
}

// Export for use in worklet
if (typeof globalThis !== 'undefined') {
  globalThis.JSSynthEngine = JSSynthEngine;
}