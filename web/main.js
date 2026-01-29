class MoogSynth {
  constructor() {
    this.audioContext = null;
    this.synthNode = null;
    this.isReady = false;
    this.noteFrequencies = {};
    for (let i = 0; i < 128; i++) this.noteFrequencies[i] = 440 * Math.pow(2, (i - 69) / 12);
    this.keyMap = { 'a': 60, 'w': 61, 's': 62, 'e': 63, 'd': 64, 'f': 65, 't': 66, 'g': 67, 'y': 68, 'h': 69, 'u': 70, 'j': 71, 'k': 72 };
    this.activeKeys = new Set();
  }
  async init() {
    try {
      this.audioContext = new AudioContext({ latencyHint: 'interactive', sampleRate: 44100 });
      await this.audioContext.audioWorklet.addModule('worklet.js');
      
      // Wasmをfetchしてbytesを取得
      const wasmResponse = await fetch('../target/wasm/release/build/cmd/main/main.wasm');
      const wasmBytes = await wasmResponse.arrayBuffer();
      
      this.synthNode = new AudioWorkletNode(this.audioContext, 'moog-synth-processor', { numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [2] });
      this.synthNode.port.onmessage = (e) => { 
        if (e.data.type === 'ready') { this.isReady = true; this.updateStatus('Ready - Press A-K'); }
        else if (e.data.type === 'error') { this.updateStatus('Error: ' + e.data.message); }
      };
      this.synthNode.connect(this.audioContext.destination);
      
      // ArrayBufferを渡す
      this.synthNode.port.postMessage({ type: 'init', data: { wasmBytes } });
      this.updateStatus('Initializing...');
    } catch (e) { this.updateStatus('Error: ' + e.message); }
  }
  noteOn(n) { if (this.isReady) this.synthNode.port.postMessage({ type: 'noteOn', data: { freq: this.noteFrequencies[n] } }); }
  noteOff() { if (this.isReady) this.synthNode.port.postMessage({ type: 'noteOff' }); }
  setParam(name, value) { if (this.isReady) this.synthNode.port.postMessage({ type: 'setParam', data: { name, value } }); }
  updateStatus(t) { document.getElementById('status').textContent = t; }
  handleKeyDown(e) {
    if (e.repeat) return;
    const k = e.key.toLowerCase();
    if (this.keyMap[k] && !this.activeKeys.has(k)) { this.activeKeys.add(k); this.noteOn(this.keyMap[k]); document.querySelector(`[data-key="${k}"]`)?.classList.add('active'); }
  }
  handleKeyUp(e) {
    const k = e.key.toLowerCase();
    if (this.keyMap[k]) { this.activeKeys.delete(k); if (this.activeKeys.size === 0) this.noteOff(); document.querySelector(`[data-key="${k}"]`)?.classList.remove('active'); }
  }
}
let synth = null;
document.addEventListener('DOMContentLoaded', () => {
  synth = new MoogSynth();
  document.getElementById('startBtn').addEventListener('click', async (e) => { e.target.disabled = true; await synth.init(); });
  document.addEventListener('keydown', (e) => synth?.handleKeyDown(e));
  document.addEventListener('keyup', (e) => synth?.handleKeyUp(e));
  ['cutoff', 'resonance', 'attack', 'decay', 'sustain', 'release'].forEach(name => {
    const slider = document.getElementById(name), display = document.getElementById(name + 'Value');
    slider?.addEventListener('input', () => { display.textContent = parseFloat(slider.value).toFixed(2); synth?.setParam(name, parseFloat(slider.value)); });
  });
});