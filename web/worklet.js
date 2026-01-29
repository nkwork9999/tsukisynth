class MoogSynthProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.wasmReady = false;
    this.wasm = null;
    this.port.onmessage = async (event) => {
      const { type, data } = event.data;
      if (type === 'init') {
        try {
          // ArrayBufferからinstantiate
          const { instance } = await WebAssembly.instantiate(data.wasmBytes, {spectest:{print_char:()=>{}}});
          this.wasm = instance.exports;
          this.wasm.init_synth();
          this.wasmReady = true;
          this.port.postMessage({ type: 'ready' });
        } catch(e) {
          this.port.postMessage({ type: 'error', message: e.toString() });
        }
      }
      else if (type === 'noteOn' && this.wasmReady) this.wasm.note_on(data.freq);
      else if (type === 'noteOff' && this.wasmReady) this.wasm.note_off();
      else if (type === 'setParam' && this.wasmReady) {
        const fn = { cutoff: 'set_filter_cutoff', resonance: 'set_filter_resonance', attack: 'set_attack', decay: 'set_decay', sustain: 'set_sustain', release: 'set_release' }[data.name];
        if (fn) this.wasm[fn](data.value);
      }
    };
  }
  process(inputs, outputs) {
    if (!this.wasmReady) return true;
    const channel = outputs[0][0];
    this.wasm.render(channel.length);
    for (let i = 0; i < channel.length; i++) channel[i] = this.wasm.get_sample(i);
    if (outputs[0][1]) for (let i = 0; i < channel.length; i++) outputs[0][1][i] = channel[i];
    return true;
  }
}
registerProcessor('moog-synth-processor', MoogSynthProcessor);