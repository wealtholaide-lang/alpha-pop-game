/* Synthesized sound kit — no audio assets needed. 60fps-safe (fire & forget). */

export const WORDS: Record<string, string> = {
  A: 'apple', B: 'ball', C: 'cat', D: 'dog', E: 'elephant', F: 'fish',
  G: 'grapes', H: 'hat', I: 'ice cream', J: 'jelly', K: 'kite', L: 'lion',
  M: 'moon', N: 'nest', O: 'orange', P: 'penguin', Q: 'queen', R: 'rainbow',
  S: 'sun', T: 'tiger', U: 'umbrella', V: 'violin', W: 'whale', X: 'xylophone',
  Y: 'yo-yo', Z: 'zebra',
};

// Pentatonic ladder so combo pops always sound musical
const LADDER = [0, 2, 4, 7, 9, 12, 14, 16, 19, 21, 24, 26, 28];

export class SoundKit {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private noiseBuf: AudioBuffer | null = null;
  enabled = true;
  voiceEnabled = true;
  private lastSpeak = 0;

  /** Must be called from a user gesture at least once. */
  unlock() {
    if (!this.ctx) {
      try {
        const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        this.ctx = new AC();
        this.master = this.ctx.createGain();
        this.master.gain.value = this.enabled ? 0.5 : 0;
        this.master.connect(this.ctx.destination);
        const len = Math.floor(this.ctx.sampleRate * 0.3);
        this.noiseBuf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
        const d = this.noiseBuf.getChannelData(0);
        for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
      } catch {
        /* audio unsupported */
      }
    }
    if (this.ctx && this.ctx.state === 'suspended') void this.ctx.resume();
  }

  setEnabled(on: boolean) {
    this.enabled = on;
    if (this.master && this.ctx) {
      this.master.gain.setTargetAtTime(on ? 0.5 : 0, this.ctx.currentTime, 0.01);
    }
    if (!on && 'speechSynthesis' in window) window.speechSynthesis.cancel();
  }

  private tone(freq: number, dur: number, type: OscillatorType, gain: number, opts?: { glide?: number; delay?: number; curve?: number }) {
    if (!this.ctx || !this.master || !this.enabled) return;
    const t0 = this.ctx.currentTime + (opts?.delay ?? 0);
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t0);
    if (opts?.glide) osc.frequency.exponentialRampToValueAtTime(Math.max(30, opts.glide), t0 + dur);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(gain, t0 + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(g).connect(this.master);
    osc.start(t0);
    osc.stop(t0 + dur + 0.05);
  }

  private noise(dur: number, gain: number, lowpass?: number, delay = 0) {
    if (!this.ctx || !this.master || !this.noiseBuf || !this.enabled) return;
    const t0 = this.ctx.currentTime + delay;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    src.loop = true;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(gain, t0);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    let node: AudioNode = src;
    if (lowpass) {
      const f = this.ctx.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.value = lowpass;
      src.connect(f);
      node = f;
    }
    node.connect(g).connect(this.master);
    src.start(t0, Math.random() * 0.2);
    src.stop(t0 + dur + 0.05);
  }

  /** Juicy bubble pop — pitch climbs a pentatonic ladder with combo. */
  pop(combo: number) {
    if (!this.enabled) return;
    this.unlock();
    const semi = LADDER[Math.min(combo, LADDER.length - 1)];
    const f = 392 * Math.pow(2, semi / 12);
    this.tone(f, 0.16, 'sine', 0.5, { glide: f * 1.9 });
    this.tone(f * 2, 0.1, 'triangle', 0.22, { glide: f * 2.6 });
    this.noise(0.05, 0.16, 4000);
  }

  /** Soft low boop for a wrong key — kid-kind, not punishing. */
  wrong() {
    if (!this.enabled) return;
    this.tone(160, 0.14, 'sine', 0.28, { glide: 120 });
  }

  /** A letter hit the grass. */
  crash() {
    if (!this.enabled) return;
    this.tone(220, 0.5, 'sawtooth', 0.22, { glide: 48 });
    this.noise(0.3, 0.3, 900);
    this.tone(90, 0.4, 'sine', 0.4, { glide: 45, delay: 0.02 });
  }

  /** Combo milestone reached. */
  milestone() {
    if (!this.enabled) return;
    [523, 659, 784].forEach((f, i) => this.tone(f, 0.14, 'triangle', 0.3, { delay: i * 0.055 }));
  }

  /** Full alphabet collected! */
  fanfare() {
    if (!this.enabled) return;
    [523, 587, 659, 784, 880, 1047].forEach((f, i) => {
      this.tone(f, 0.22, 'triangle', 0.32, { delay: i * 0.075 });
      this.tone(f / 2, 0.22, 'sine', 0.18, { delay: i * 0.075 });
    });
  }

  start() {
    if (!this.enabled) return;
    this.unlock();
    [392, 523, 659].forEach((f, i) => this.tone(f, 0.16, 'triangle', 0.3, { delay: i * 0.07 }));
  }

  pause() {
    if (!this.enabled) return;
    this.tone(520, 0.1, 'sine', 0.22, { glide: 390 });
  }

  gameover() {
    if (!this.enabled) return;
    [523, 440, 349, 262].forEach((f, i) => this.tone(f, 0.3, 'triangle', 0.28, { delay: i * 0.16 }));
    this.noise(0.5, 0.12, 700, 0.6);
  }

  /** Speak the letter + word ("B — ball"). Throttled so it never overlaps. */
  speak(letter: string) {
    if (!this.enabled || !this.voiceEnabled || !('speechSynthesis' in window)) return;
    const now = performance.now();
    if (now - this.lastSpeak < 900) return;
    this.lastSpeak = now;
    try {
      window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(`${letter}. ${letter} is for ${WORDS[letter] ?? ''}.`);
      u.rate = 1.05;
      u.pitch = 1.35;
      u.volume = 0.9;
      window.speechSynthesis.speak(u);
    } catch {
      /* ignore */
    }
  }
}
