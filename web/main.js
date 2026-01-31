/**
 * Synth Battle: WASM vs JS - Full Edition
 * Main controller with polyphony and new parameters
 */

class SynthController {
  constructor() {
    this.audioContext = null;
    this.wasmWorklet = null;
    this.jsWorklet = null;
    this.currentEngine = 'js';
    this.isReady = { wasm: false, js: false };
    
    // Note frequency table
    this.noteFrequencies = {};
    for (let i = 0; i < 128; i++) {
      this.noteFrequencies[i] = 440 * Math.pow(2, (i - 69) / 12);
    }
    
    // Key to MIDI note mapping
    this.keyMap = {
      'a': 60, 'w': 61, 's': 62, 'e': 63, 'd': 64,
      'f': 65, 't': 66, 'g': 67, 'y': 68, 'h': 69,
      'u': 70, 'j': 71, 'k': 72
    };
    
    this.activeKeys = new Map(); // key -> note
    
    // Performance tracking
    this.perfHistory = { wasm: [], js: [] };
    this.maxPerfHistory = 200;
    
    this.perfCanvas = null;
    this.perfCtx = null;
  }
  
  async init() {
    try {
      this.updateStatus('Initializing audio...');
      
      this.audioContext = new AudioContext({
        latencyHint: 'interactive',
        sampleRate: 44100
      });
      
      await this.audioContext.audioWorklet.addModule('worklet.js');
      
      this.wasmWorklet = new AudioWorkletNode(this.audioContext, 'synth-processor', {
        numberOfInputs: 0,
        numberOfOutputs: 1,
        outputChannelCount: [2],
        processorOptions: { engine: 'wasm' }
      });
      
      this.jsWorklet = new AudioWorkletNode(this.audioContext, 'synth-processor', {
        numberOfInputs: 0,
        numberOfOutputs: 1,
        outputChannelCount: [2],
        processorOptions: { engine: 'js' }
      });
      
      this.wasmWorklet.port.onmessage = (e) => this.handleWorkletMessage('wasm', e);
      this.jsWorklet.port.onmessage = (e) => this.handleWorkletMessage('js', e);
      
      // Initialize JS engine first
      this.jsWorklet.port.postMessage({ type: 'init', data: {} });
      
      // Try to load WASM
      try {
        const wasmPaths = [
          '../target/wasm/release/build/main/main.wasm',
          './main.wasm',
          '../target/wasm/release/build/cmd/main/main.wasm'
        ];
        
        let wasmBytes = null;
        for (const path of wasmPaths) {
          try {
            const wasmResponse = await fetch(path);
            if (wasmResponse.ok) {
              wasmBytes = await wasmResponse.arrayBuffer();
              console.log('WASM loaded from:', path);
              break;
            }
          } catch (e) {
            console.log('WASM not found at:', path);
          }
        }
        
        if (wasmBytes) {
          this.wasmWorklet.port.postMessage({ type: 'init', data: { wasmBytes } });
        } else {
          console.log('WASM not found, JS only mode');
        }
      } catch (e) {
        console.log('WASM load error:', e);
      }
      
      this.connectCurrentEngine();
      this.setupPerfCanvas();
      
    } catch (e) {
      this.updateStatus('Error: ' + e.message);
      console.error(e);
    }
  }
  
  handleWorkletMessage(engine, event) {
    const { type, data } = event.data;
    
    switch (type) {
      case 'ready':
        this.isReady[engine] = true;
        console.log(`${engine} engine ready`);
        if (engine === this.currentEngine) {
          this.updateStatus(`${engine.toUpperCase()} Ready - Press keys to play chords!`);
        }
        if (engine === 'wasm') {
          this.switchEngine('wasm');
        }
        break;
        
      case 'error':
        console.error(`${engine} error:`, data.message);
        if (engine === 'wasm') {
          this.isReady.wasm = false;
          if (this.currentEngine === 'wasm') {
            this.switchEngine('js');
          }
        }
        break;
        
      case 'perf':
        this.recordPerformance(engine, data.renderTime);
        break;
    }
  }
  
  connectCurrentEngine() {
    try {
      this.wasmWorklet?.disconnect();
      this.jsWorklet?.disconnect();
    } catch (e) {}
    
    const worklet = this.currentEngine === 'wasm' ? this.wasmWorklet : this.jsWorklet;
    worklet?.connect(this.audioContext.destination);
  }
  
  switchEngine(engine) {
    if (engine === 'wasm' && !this.isReady.wasm) {
      this.updateStatus('WASM not available - using JS');
      return;
    }
    
    this.currentEngine = engine;
    this.connectCurrentEngine();
    
    document.querySelectorAll('.engine-tab').forEach(tab => {
      tab.classList.toggle('active', tab.dataset.engine === engine);
    });
    
    document.querySelectorAll('.key').forEach(key => {
      key.dataset.engine = engine;
    });
    
    const renderTime = document.getElementById('renderTime');
    const avgTime = document.getElementById('avgTime');
    renderTime.className = `stat-value ${engine}`;
    avgTime.className = `stat-value ${engine}`;
    
    if (this.isReady[engine]) {
      this.updateStatus(`${engine.toUpperCase()} Ready - Press keys to play chords!`);
    }
  }
  
  recordPerformance(engine, time) {
    this.perfHistory[engine].push(time);
    if (this.perfHistory[engine].length > this.maxPerfHistory) {
      this.perfHistory[engine].shift();
    }
    
    if (engine === this.currentEngine) {
      const times = this.perfHistory[engine];
      const last = times[times.length - 1];
      const avg = times.reduce((a, b) => a + b, 0) / times.length;
      
      document.getElementById('renderTime').textContent = last.toFixed(1) + ' μs';
      document.getElementById('avgTime').textContent = (avg / 128).toFixed(3);
    }
    
    this.drawPerfGraph();
  }
  
  setupPerfCanvas() {
    this.perfCanvas = document.getElementById('perfCanvas');
    this.perfCtx = this.perfCanvas.getContext('2d');
    
    const rect = this.perfCanvas.parentElement.getBoundingClientRect();
    this.perfCanvas.width = rect.width * window.devicePixelRatio;
    this.perfCanvas.height = rect.height * window.devicePixelRatio;
    this.perfCtx.scale(window.devicePixelRatio, window.devicePixelRatio);
    
    this.drawPerfGraph();
  }
  
  drawPerfGraph() {
    if (!this.perfCtx) return;
    
    const ctx = this.perfCtx;
    const w = this.perfCanvas.width / window.devicePixelRatio;
    const h = this.perfCanvas.height / window.devicePixelRatio;
    
    ctx.fillStyle = '#1a1a25';
    ctx.fillRect(0, 0, w, h);
    
    const allValues = [...this.perfHistory.wasm, ...this.perfHistory.js];
    const maxVal = Math.max(500, ...allValues) * 1.2;
    
    ctx.strokeStyle = '#2a2a3a';
    ctx.lineWidth = 1;
    for (let i = 0; i <= 4; i++) {
      const y = (h / 4) * i;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
    }
    
    this.drawLine(ctx, this.perfHistory.wasm, w, h, maxVal, '#ff3366', 2);
    this.drawLine(ctx, this.perfHistory.js, w, h, maxVal, '#00ff88', 2);
  }
  
  drawLine(ctx, data, w, h, maxVal, color, lineWidth) {
    if (data.length < 2) return;
    
    ctx.strokeStyle = color;
    ctx.lineWidth = lineWidth;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    
    ctx.beginPath();
    for (let i = 0; i < data.length; i++) {
      const x = (i / this.maxPerfHistory) * w;
      const y = h - (data[i] / maxVal) * h;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
    
    ctx.strokeStyle = color + '40';
    ctx.lineWidth = lineWidth + 4;
    ctx.stroke();
  }
  
  // Polyphonic note on - send note number and frequency
  noteOn(note) {
    if (!this.isReady[this.currentEngine]) return;
    
    const worklet = this.currentEngine === 'wasm' ? this.wasmWorklet : this.jsWorklet;
    worklet.port.postMessage({
      type: 'noteOn',
      data: { note, freq: this.noteFrequencies[note] }
    });
  }
  
  // Polyphonic note off - release specific note
  noteOff(note) {
    if (!this.isReady[this.currentEngine]) return;
    
    const worklet = this.currentEngine === 'wasm' ? this.wasmWorklet : this.jsWorklet;
    worklet.port.postMessage({
      type: 'noteOff',
      data: { note }
    });
  }
  
  setParam(name, value) {
    [this.wasmWorklet, this.jsWorklet].forEach(worklet => {
      worklet?.port.postMessage({
        type: 'setParam',
        data: { name, value }
      });
    });
  }
  
  handleKeyDown(event) {
    if (event.repeat) return;
    
    const key = event.key.toLowerCase();
    if (this.keyMap[key] && !this.activeKeys.has(key)) {
      const note = this.keyMap[key];
      this.activeKeys.set(key, note);
      this.noteOn(note);
      
      const keyEl = document.querySelector(`[data-key="${key}"]`);
      if (keyEl) {
        keyEl.classList.add('active');
        keyEl.dataset.engine = this.currentEngine;
      }
    }
  }
  
  handleKeyUp(event) {
    const key = event.key.toLowerCase();
    
    if (this.keyMap[key] && this.activeKeys.has(key)) {
      const note = this.activeKeys.get(key);
      this.activeKeys.delete(key);
      this.noteOff(note);
      
      const keyEl = document.querySelector(`[data-key="${key}"]`);
      if (keyEl) {
        keyEl.classList.remove('active');
      }
    }
  }
  
  updateStatus(text) {
    document.getElementById('status').textContent = text;
  }
}

// Initialize
let synth = null;

document.addEventListener('DOMContentLoaded', () => {
  synth = new SynthController();
  
  document.getElementById('startBtn').addEventListener('click', async (e) => {
    e.target.disabled = true;
    await synth.init();
  });
  
  document.querySelectorAll('.engine-tab').forEach(tab => {
    tab.addEventListener('click', () => {
      synth?.switchEngine(tab.dataset.engine);
    });
  });
  
  document.addEventListener('keydown', (e) => synth?.handleKeyDown(e));
  document.addEventListener('keyup', (e) => synth?.handleKeyUp(e));
  
  // Virtual keyboard with polyphony
  const keyboard = document.getElementById('keyboard');
  
  const handlePointerDown = (e) => {
    const key = e.target.dataset.key;
    const note = parseInt(e.target.dataset.note);
    if (key && !isNaN(note)) {
      synth?.activeKeys.set(key, note);
      synth?.noteOn(note);
      e.target.classList.add('active');
      e.target.dataset.engine = synth?.currentEngine;
    }
  };
  
  const handlePointerUp = (e) => {
    const key = e.target.dataset.key;
    const note = parseInt(e.target.dataset.note);
    if (key && !isNaN(note)) {
      synth?.activeKeys.delete(key);
      synth?.noteOff(note);
      e.target.classList.remove('active');
    }
  };
  
  keyboard.addEventListener('pointerdown', handlePointerDown);
  keyboard.addEventListener('pointerup', handlePointerUp);
  keyboard.addEventListener('pointerleave', (e) => {
    if (e.target.classList.contains('key')) {
      handlePointerUp(e);
    }
  });
  
  // Prevent default touch behavior
  keyboard.addEventListener('touchstart', (e) => e.preventDefault());
  
  // Sliders - including new controls
  const params = [
    'cutoff', 'resonance', 
    'attack', 'decay', 'sustain', 'release',
    'detune', 'reverbWet', 'reverbSize', 'reverbDamping'
  ];
  
  params.forEach(name => {
    const slider = document.getElementById(name);
    const display = document.getElementById(name + 'Value');
    
    slider?.addEventListener('input', () => {
      const value = parseFloat(slider.value);
      display.textContent = value.toFixed(2);
      synth?.setParam(name, value);
    });
  });
  
  window.addEventListener('resize', () => {
    synth?.setupPerfCanvas();
  });
});