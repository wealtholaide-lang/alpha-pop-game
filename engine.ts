/* Alpha Pop! game engine — canvas 2D, fixed-clamp dt, zero per-frame allocation
   outside transient effects. All game logic + rendering lives here so the
   React layer only handles menus / HUD. */

import { SoundKit, WORDS } from './audio';

export interface HudState {
  score: number;
  lives: number;
  combo: number;
  mult: number;
}

interface Bubble {
  id: number;
  letter: string;
  x: number;
  y: number;
  r: number;
  speed: number;
  hue: number;
  phase: number;
  driftAmp: number;
  driftFreq: number;
  state: 'fall' | 'pop';
  t: number; // pop timer
  blinkAt: number;
  blinkT: number;
  seedX: number;
}

interface Particle {
  x: number; y: number; vx: number; vy: number;
  life: number; maxLife: number; size: number;
  hue: number; light: number; shape: number; rot: number; vr: number;
}

interface FloatText {
  x: number; y: number; vy: number; life: number; maxLife: number;
  text: string; size: number; color: string; outline: boolean;
}

interface Ring { x: number; y: number; r: number; vr: number; life: number; maxLife: number; hue: number; width: number }
interface GroundHit { x: number; life: number }
interface Cloud { x: number; y: number; s: number; v: number }
interface Pollen { x: number; y: number; s: number; t: number }

const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const POP_DUR = 0.16;
// Cheerful pastel hues (warm + cool variety)
const HUES = [336, 16, 44, 158, 198, 262, 292, 120];

export interface EngineCallbacks {
  onHud: (h: HudState) => void;
  onCollected: (letters: string[], cycle: number) => void;
  onGameOver: (score: number) => void;
  onComboLost: () => void;
}

export class Engine {
  readonly sound = new SoundKit();

  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private cb: EngineCallbacks;
  private raf = 0;
  private running = false;
  private paused = false;
  private destroyed = false;
  private lastTs = 0;

  private W = 0;
  private H = 0;
  private dpr = 1;
  private bg: HTMLCanvasElement | null = null;
  private grassH = 64;

  private bubbles: Bubble[] = [];
  private parts: Particle[] = [];
  private texts: FloatText[] = [];
  private rings: Ring[] = [];
  private groundHits: GroundHit[] = [];
  private clouds: Cloud[] = [];
  private pollen: Pollen[] = [];

  private idSeq = 1;
  private elapsed = 0;
  private spawnT = 0;
  private score = 0;
  private lives = 3;
  private combo = 0;
  private lastComboMult = 0;
  private collected = new Set<string>();
  private cycle = 0;
  private lastPopped = '';
  private gameOverAt = -1;
  private overSent = false;

  private shake = 0; // seconds remaining
  private shakeDur = 1;
  private shakeMag = 0;
  private flash = 0; // red flash when life lost
  private escapeGrace = 0; // mercy window so a double-hit costs one heart

  private ro: ResizeObserver | null = null;

  constructor(canvas: HTMLCanvasElement, cb: EngineCallbacks) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) throw new Error('no 2d context');
    this.ctx = ctx;
    this.cb = cb;

    this.resize();
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(canvas.parentElement ?? canvas);

    // ambient scene bits
    for (let i = 0; i < 4; i++) {
      this.clouds.push({ x: Math.random(), y: 0.05 + Math.random() * 0.28, s: 0.6 + Math.random() * 0.8, v: 0.006 + Math.random() * 0.01 });
    }
    for (let i = 0; i < 14; i++) {
      this.pollen.push({ x: Math.random(), y: Math.random(), s: 1 + Math.random() * 2.2, t: Math.random() * 10 });
    }
  }

  /* ---------------- public API ---------------- */

  start() {
    this.sound.unlock();
    this.bubbles.length = 0;
    this.parts.length = 0;
    this.texts.length = 0;
    this.rings.length = 0;
    this.groundHits.length = 0;
    this.elapsed = 0;
    this.spawnT = 0.25; // first letter arrives fast — fun within seconds
    this.score = 0;
    this.lives = 3;
    this.combo = 0;
    this.lastComboMult = 0;
    this.collected.clear();
    this.cycle = 0;
    this.gameOverAt = -1;
    this.overSent = false;
    this.flash = 0;
    this.shake = 0;
    this.paused = false;
    this.cb.onCollected([], 0);
    this.pushHud();
    this.sound.start();
    if (!this.running) {
      this.running = true;
      this.lastTs = performance.now();
      this.raf = requestAnimationFrame(this.loop);
    } else {
      this.lastTs = performance.now();
    }
  }

  pauseGame() {
    if (this.paused || this.gameOverAt >= 0) return;
    this.paused = true;
    this.sound.pause();
  }

  resumeGame() {
    if (!this.paused) return;
    this.paused = false;
    this.lastTs = performance.now(); // avoid dt spike
    this.sound.unlock();
  }

  get isPaused() { return this.paused; }
  get isOver() { return this.gameOverAt >= 0; }

  setSoundEnabled(v: boolean) { this.sound.setEnabled(v); }

  /** Keyboard input. Returns true if a bubble was popped. */
  pressKey(ch: string): boolean {
    if (this.paused || this.gameOverAt >= 0) return false;
    const i = this.bubbles.findIndex((b) => b.state === 'fall' && b.letter === ch);
    if (i === -1) {
      // wrong key: lose the combo, gentle feedback
      if (this.combo >= 2) {
        this.combo = 0;
        this.cb.onComboLost();
        this.pushHud();
      }
      this.sound.wrong();
      return false;
    }
    this.popBubble(i);
    return true;
  }

  /** Pointer input (CSS px relative to canvas). */
  pressAt(px: number, py: number): boolean {
    if (this.paused || this.gameOverAt >= 0) return false;
    // hit the LOWEST matching bubble first (most urgent), with a cozy touch pad
    let best = -1;
    let bestY = -1;
    for (let i = 0; i < this.bubbles.length; i++) {
      const b = this.bubbles[i];
      if (b.state !== 'fall') continue;
      const dx = px - b.x;
      const dy = py - b.y;
      const hitR = b.r * 1.3 + 6;
      if (dx * dx + dy * dy <= hitR * hitR && b.y > bestY) { best = i; bestY = b.y; }
    }
    if (best >= 0) { this.popBubble(best); return true; }
    return false;
  }

  destroy() {
    this.destroyed = true;
    cancelAnimationFrame(this.raf);
    this.ro?.disconnect();
  }

  /* ---------------- core loop ---------------- */

  private loop = (ts: number) => {
    if (this.destroyed) return;
    this.raf = requestAnimationFrame(this.loop);
    let dt = (ts - this.lastTs) / 1000;
    this.lastTs = ts;
    if (dt > 0.05) dt = 0.05; // clamp tab-switch spikes
    if (dt < 0) dt = 0;

    if (!this.paused) this.update(dt);
    this.render();
  };

  private mult(): number {
    return Math.min(5, 1 + Math.floor(this.combo / 5));
  }

  private spawnInterval(): number {
    return Math.max(0.42, 1.4 - this.elapsed * 0.011);
  }

  private baseSpeed(): number {
    return Math.min(235, 58 + this.elapsed * 1.15);
  }

  private update(dt: number) {
    this.elapsed += dt;
    const gy = this.H - this.grassH;

    // spawn
    if (this.gameOverAt < 0) {
      this.spawnT -= dt;
      const maxOnScreen = Math.min(8, 3 + Math.floor(this.elapsed / 22));
      if (this.spawnT <= 0 && this.bubbles.length < maxOnScreen) {
        this.spawn();
        this.spawnT = this.spawnInterval() * (0.75 + Math.random() * 0.5);
      }
    }

    // bubbles
    for (let i = this.bubbles.length - 1; i >= 0; i--) {
      const b = this.bubbles[i];
      if (b.state === 'pop') {
        b.t += dt;
        if (b.t >= POP_DUR) this.bubbles.splice(i, 1);
        continue;
      }
      b.y += b.speed * dt;
      b.x = b.seedX + Math.sin(this.elapsed * b.driftFreq + b.phase) * b.driftAmp;
      // blink bookkeeping
      this.blink(b, dt);
      if (b.y + b.r * 0.45 >= gy) {
        this.escape(b);
        this.bubbles.splice(i, 1);
      }
    }

    // particles
    for (let i = this.parts.length - 1; i >= 0; i--) {
      const p = this.parts[i];
      p.life -= dt;
      if (p.life <= 0) { this.parts.splice(i, 1); continue; }
      p.vy += 620 * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.rot += p.vr * dt;
      if (p.y > this.H - this.grassH + 6) { p.y = this.H - this.grassH + 6; p.vy *= -0.38; p.vx *= 0.7; }
    }

    // texts
    for (let i = this.texts.length - 1; i >= 0; i--) {
      const t = this.texts[i];
      t.life -= dt;
      t.y += t.vy * dt;
      t.vy *= 0.97;
      if (t.life <= 0) this.texts.splice(i, 1);
    }

    // rings
    for (let i = this.rings.length - 1; i >= 0; i--) {
      const r = this.rings[i];
      r.life -= dt;
      r.r += r.vr * dt;
      if (r.life <= 0) this.rings.splice(i, 1);
    }

    // ground hits
    for (let i = this.groundHits.length - 1; i >= 0; i--) {
      this.groundHits[i].life -= dt * 2.2;
      if (this.groundHits[i].life <= 0) this.groundHits.splice(i, 1);
    }

    // clouds drift
    for (const c of this.clouds) {
      c.x += c.v * dt;
      if (c.x > 1.25) c.x = -0.3;
    }
    for (const p of this.pollen) {
      p.t += dt;
      p.y -= dt * 0.012;
      if (p.y < -0.02) { p.y = 1.02; p.x = Math.random(); }
    }

    if (this.shake > 0) this.shake -= dt;
    if (this.flash > 0) this.flash -= dt * 2.4;
    if (this.escapeGrace > 0) this.escapeGrace -= dt;

    // game-over sequencing: let the last crash play out, then notify React
    if (this.gameOverAt >= 0 && !this.overSent && this.elapsed - this.gameOverAt > 0.9) {
      this.overSent = true;
      this.cb.onGameOver(this.score);
    }
  }

  private blink(b: Bubble, dt: number) {
    b.blinkAt -= dt;
    if (b.blinkT > 0) b.blinkT -= dt;
    if (b.blinkAt <= 0) {
      b.blinkAt = 1.6 + Math.random() * 2.6;
      b.blinkT = 0.13;
    }
  }

  private spawn() {
    const m = 14;
    const maxR = Math.max(26, Math.min(44, Math.min(this.W, this.H) * 0.058));
    const r = maxR * (0.85 + Math.random() * 0.3);
    // pick a letter not currently on screen (unambiguous keyboard target)
    const used = new Set(this.bubbles.map((b) => b.letter));
    let pool = '';
    for (const ch of LETTERS) if (!used.has(ch) && used.size < 20) pool += ch;
    if (!pool) pool = LETTERS;
    let letter = pool[(Math.random() * pool.length) | 0];
    if (pool.length > 2 && letter === this.lastPopped) letter = pool[(Math.random() * pool.length) | 0];
    const x = m + r + Math.random() * Math.max(10, this.W - 2 * (m + r));
    this.bubbles.push({
      id: this.idSeq++,
      letter,
      x,
      y: -r - 8,
      r,
      speed: this.baseSpeed() * (0.85 + Math.random() * 0.5),
      hue: HUES[(Math.random() * HUES.length) | 0],
      phase: Math.random() * Math.PI * 2,
      driftAmp: 8 + Math.random() * 18,
      driftFreq: 0.7 + Math.random() * 0.9,
      state: 'fall',
      t: 0,
      blinkAt: Math.random() * 2,
      blinkT: 0,
      seedX: Math.min(Math.max(x, r + 8), this.W - r - 8),
    });
  }

  private popBubble(i: number) {
    const b = this.bubbles[i];
    if (!b || b.state === 'pop') return;
    b.state = 'pop';
    b.t = 0;

    this.combo += 1;
    const m = this.mult();
    const gained = 10 * m;
    this.score += gained;
    this.lastPopped = b.letter;

    this.sound.pop(this.combo);
    this.sound.speak(b.letter);

    // score text (big) + phonics word (small)
    this.texts.push({
      x: b.x, y: b.y - b.r * 0.4, vy: -78, life: 0.85, maxLife: 0.85,
      text: `+${gained}`, size: Math.round(b.r * 0.72), color: '#ffffff', outline: true,
    });
    this.texts.push({
      x: b.x, y: b.y + b.r * 0.55, vy: -52, life: 1.1, maxLife: 1.1,
      text: `${b.letter} is for ${WORDS[b.letter]}`, size: Math.round(b.r * 0.4), color: '#fff3c4', outline: true,
    });

    // explosion ring + confetti
    this.rings.push({ x: b.x, y: b.y, r: b.r * 0.6, vr: b.r * 7, life: 0.32, maxLife: 0.32, hue: b.hue, width: 5 });
    const n = this.combo >= 10 ? 22 : 14;
    for (let k = 0; k < n; k++) {
      const a = Math.random() * Math.PI * 2;
      const sp = 90 + Math.random() * 260;
      this.parts.push({
        x: b.x + Math.cos(a) * b.r * 0.3,
        y: b.y + Math.sin(a) * b.r * 0.3,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp - 90,
        life: 0.55 + Math.random() * 0.45,
        maxLife: 1,
        size: 3 + Math.random() * 5,
        hue: b.hue + (Math.random() * 40 - 20),
        light: 55 + Math.random() * 25,
        shape: (Math.random() * 3) | 0,
        rot: Math.random() * Math.PI,
        vr: (Math.random() - 0.5) * 14,
      });
    }

    // little shake, bigger on big combos
    this.kickShake(1.5 + Math.min(6, this.combo * 0.5), 0.16);

    // combo milestones
    const prevM = this.lastComboMult;
    if (m > prevM) {
      this.lastComboMult = m;
      this.sound.milestone();
      this.texts.push({
        x: this.W / 2, y: this.H * 0.32, vy: -30, life: 1.1, maxLife: 1.1,
        text: `COMBO x${m}!`, size: 30, color: '#ffd54a', outline: true,
      });
      this.kickShake(5, 0.22);
    }

    // alphabet collection
    if (!this.collected.has(b.letter)) {
      this.collected.add(b.letter);
      this.cb.onCollected([...this.collected], this.cycle);
      if (this.collected.size === 26) {
        this.score += 500;
        this.cycle += 1;
        this.sound.fanfare();
        this.texts.push({
          x: this.W / 2, y: this.H * 0.42, vy: -26, life: 1.6, maxLife: 1.6,
          text: 'A to Z COMPLETE! +500', size: 34, color: '#7dff9b', outline: true,
        });
        this.kickShake(8, 0.35);
        // celebratory burst across the sky
        for (let k = 0; k < 60; k++) {
          const x = Math.random() * this.W;
          this.parts.push({
            x, y: -10, vx: (Math.random() - 0.5) * 80, vy: 80 + Math.random() * 160,
            life: 1.2 + Math.random(), maxLife: 1,
            size: 3 + Math.random() * 6, hue: HUES[(Math.random() * HUES.length) | 0],
            light: 60 + Math.random() * 20, shape: (Math.random() * 3) | 0,
            rot: Math.random() * Math.PI, vr: (Math.random() - 0.5) * 12,
          });
        }
        this.collected.clear();
        this.cb.onCollected([], this.cycle);
      }
    }

    this.pushHud();
  }

  private escape(b: Bubble) {
    const gy = this.H - this.grassH;
    this.groundHits.push({ x: b.x, life: 1 });
    this.rings.push({ x: b.x, y: gy, r: b.r * 0.5, vr: 220, life: 0.3, maxLife: 0.3, hue: 4, width: 4 });
    for (let k = 0; k < 8; k++) {
      this.parts.push({
        x: b.x + (Math.random() - 0.5) * b.r, y: gy - 4,
        vx: (Math.random() - 0.5) * 160, vy: -60 - Math.random() * 140,
        life: 0.5, maxLife: 1, size: 2.5 + Math.random() * 3.5,
        hue: 95, light: 45 + Math.random() * 15, shape: 0,
        rot: 0, vr: 0,
      });
    }
    // dust + ring always show, but the heart cost respects the mercy window
    if (this.escapeGrace > 0) return;
    this.escapeGrace = 0.8;
    if (this.combo >= 2) this.cb.onComboLost();
    this.lives -= 1;
    this.combo = 0;
    this.lastComboMult = 0;
    this.flash = 1;
    this.kickShake(11, 0.32);
    this.sound.crash();
    if (this.lives <= 0 && this.gameOverAt < 0) {
      this.lives = 0;
      this.gameOverAt = this.elapsed;
      this.sound.gameover();
    }
    this.pushHud();
  }

  private kickShake(mag: number, dur: number) {
    if (mag > this.shakeMag || this.shake <= 0) {
      this.shakeMag = mag;
      this.shakeDur = dur;
      this.shake = dur;
    }
  }

  private pushHud() {
    this.cb.onHud({ score: this.score, lives: this.lives, combo: this.combo, mult: this.mult() });
  }

  /* ---------------- rendering ---------------- */

  resize() {
    const parent = this.canvas.parentElement;
    const rect = parent ? parent.getBoundingClientRect() : { width: window.innerWidth, height: window.innerHeight };
    this.W = Math.max(280, rect.width);
    this.H = Math.max(320, rect.height);
    this.dpr = Math.min(2, window.devicePixelRatio || 1);
    this.canvas.width = Math.round(this.W * this.dpr);
    this.canvas.height = Math.round(this.H * this.dpr);
    this.canvas.style.width = `${this.W}px`;
    this.canvas.style.height = `${this.H}px`;
    this.grassH = Math.max(54, this.H * 0.11);
    this.buildBg();
    // keep on-screen bubbles inside the new bounds (device rotation etc.)
    for (const b of this.bubbles) {
      b.seedX = Math.min(Math.max(b.seedX, b.r + 8), Math.max(b.r + 8, this.W - b.r - 8));
      if (this.gameOverAt < 0) b.y = Math.min(b.y, this.H);
    }
  }

  /** Pre-render the static scenery once — keeps frames cheap on mobile. */
  private buildBg() {
    const bg = document.createElement('canvas');
    bg.width = Math.round(this.W * this.dpr);
    bg.height = Math.round(this.H * this.dpr);
    const c = bg.getContext('2d');
    if (!c) { this.bg = null; return; }
    c.scale(this.dpr, this.dpr);
    const { W, H } = this;
    const gy = H - this.grassH;

    // sky
    const sky = c.createLinearGradient(0, 0, 0, H);
    sky.addColorStop(0, '#6ec4f5');
    sky.addColorStop(0.55, '#a8e0fb');
    sky.addColorStop(1, '#fdf3d3');
    c.fillStyle = sky;
    c.fillRect(0, 0, W, H);

    // sun + glow
    const sx = W * 0.82, sy = H * 0.14, sr = Math.min(W, H) * 0.09;
    const glow = c.createRadialGradient(sx, sy, sr * 0.4, sx, sy, sr * 3.2);
    glow.addColorStop(0, 'rgba(255, 224, 102, 0.55)');
    glow.addColorStop(1, 'rgba(255, 224, 102, 0)');
    c.fillStyle = glow;
    c.fillRect(sx - sr * 3.2, sy - sr * 3.2, sr * 6.4, sr * 6.4);
    c.fillStyle = '#ffe066';
    c.beginPath(); c.arc(sx, sy, sr, 0, Math.PI * 2); c.fill();
    // smiling sun face
    c.fillStyle = '#e8a23d';
    c.beginPath(); c.arc(sx - sr * 0.32, sy - sr * 0.12, sr * 0.08, 0, Math.PI * 2); c.fill();
    c.beginPath(); c.arc(sx + sr * 0.32, sy - sr * 0.12, sr * 0.08, 0, Math.PI * 2); c.fill();
    c.strokeStyle = '#e8a23d';
    c.lineWidth = sr * 0.05;
    c.lineCap = 'round';
    c.beginPath(); c.arc(sx, sy + sr * 0.12, sr * 0.34, 0.25, Math.PI - 0.25); c.stroke();

    // rolling hills (two layers)
    this.hill(c, gy + 6, H * 0.16, '#a4e3a1', 0.5);
    this.hill(c, gy + 6, H * 0.1, '#84d184', 1.7);

    // grass band with scalloped top
    c.fillStyle = '#67bd60';
    c.fillRect(0, gy, W, this.grassH);
    c.fillStyle = '#67bd60';
    const sc = 26;
    for (let x = -sc / 2; x < W + sc; x += sc) {
      c.beginPath(); c.arc(x, gy, sc / 2, Math.PI, 0); c.fill();
    }
    c.fillStyle = 'rgba(255,255,255,0.18)';
    c.fillRect(0, gy, W, 4);

    // grass shading + daisies
    c.fillStyle = 'rgba(0,60,0,0.08)';
    c.fillRect(0, gy + this.grassH * 0.55, W, this.grassH * 0.45);
    let seed = 12345;
    const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    for (let i = 0; i < Math.floor(W / 90); i++) {
      const fx = rnd() * W;
      const fy = gy + this.grassH * (0.3 + rnd() * 0.55);
      const fr = 4 + rnd() * 3;
      c.fillStyle = '#fff7f0';
      for (let p = 0; p < 5; p++) {
        const a = (p / 5) * Math.PI * 2;
        c.beginPath(); c.arc(fx + Math.cos(a) * fr, fy + Math.sin(a) * fr, fr * 0.55, 0, Math.PI * 2); c.fill();
      }
      c.fillStyle = '#ffd54a';
      c.beginPath(); c.arc(fx, fy, fr * 0.5, 0, Math.PI * 2); c.fill();
    }

    this.bg = bg;
  }

  private hill(c: CanvasRenderingContext2D, base: number, amp: number, color: string, off: number) {
    const { W } = this;
    c.fillStyle = color;
    c.beginPath();
    c.moveTo(0, base);
    for (let x = 0; x <= W; x += 8) {
      const y = base - amp * (0.6 + 0.4 * Math.sin(x * 0.004 + off * 2.4) * Math.cos(x * 0.0023 + off));
      c.lineTo(x, y);
    }
    c.lineTo(W, base + 200);
    c.lineTo(0, base + 200);
    c.closePath();
    c.fill();
  }

  private render() {
    const c = this.ctx;
    const { W, H } = this;
    c.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);

    // screen shake
    if (this.shake > 0) {
      const k = this.shake / this.shakeDur;
      const m = this.shakeMag * k * k;
      c.translate((Math.random() - 0.5) * 2 * m, (Math.random() - 0.5) * 2 * m);
    }

    if (this.bg) c.drawImage(this.bg, 0, 0, W, H);

    // drifting clouds
    c.fillStyle = 'rgba(255,255,255,0.9)';
    for (const cl of this.clouds) {
      const x = cl.x * W, y = cl.y * H, s = cl.s * Math.min(W, H) * 0.05;
      c.beginPath();
      c.arc(x, y, s, 0, Math.PI * 2);
      c.arc(x + s * 0.9, y + s * 0.18, s * 0.75, 0, Math.PI * 2);
      c.arc(x - s * 0.9, y + s * 0.22, s * 0.7, 0, Math.PI * 2);
      c.arc(x + s * 0.3, y - s * 0.4, s * 0.7, 0, Math.PI * 2);
      c.fill();
    }

    // floating pollen sparkle
    for (const p of this.pollen) {
      const tw = 0.35 + 0.3 * Math.sin(p.t * 2.2);
      c.fillStyle = `rgba(255,255,220,${tw})`;
      c.beginPath();
      c.arc(p.x * W + Math.sin(p.t) * 12, p.y * H, p.s, 0, Math.PI * 2);
      c.fill();
    }

    // ground hit scorch flash
    for (const g of this.groundHits) {
      c.fillStyle = `rgba(255,90,70,${0.4 * g.life})`;
      c.beginPath();
      c.ellipse(g.x, H - this.grassH + 8, 46 * (2 - g.life), 10, 0, 0, Math.PI * 2);
      c.fill();
    }

    // bubbles
    for (const b of this.bubbles) this.drawBubble(c, b);

    // rings
    for (const r of this.rings) {
      const a = Math.max(0, r.life / r.maxLife);
      c.strokeStyle = `hsla(${r.hue}, 90%, 65%, ${a})`;
      c.lineWidth = r.width * a;
      c.beginPath(); c.arc(r.x, r.y, r.r, 0, Math.PI * 2); c.stroke();
    }

    // particles
    for (const p of this.parts) {
      const a = Math.max(0, Math.min(1, (p.life / p.maxLife) * 1.4));
      c.save();
      c.translate(p.x, p.y);
      c.rotate(p.rot);
      c.fillStyle = `hsla(${p.hue}, 88%, ${p.light}%, ${a})`;
      if (p.shape === 0) {
        c.beginPath(); c.arc(0, 0, p.size * 0.6, 0, Math.PI * 2); c.fill();
      } else if (p.shape === 1) {
        c.fillRect(-p.size * 0.6, -p.size * 0.35, p.size * 1.2, p.size * 0.7);
      } else {
        c.fillRect(-p.size * 0.18, -p.size * 0.7, p.size * 0.36, p.size * 1.4);
        c.fillRect(-p.size * 0.7, -p.size * 0.18, p.size * 1.4, p.size * 0.36);
      }
      c.restore();
    }

    // floating texts
    for (const t of this.texts) {
      const a = Math.max(0, Math.min(1, (t.life / t.maxLife) * 2));
      c.globalAlpha = a;
      c.font = `600 ${t.size}px Fredoka, sans-serif`;
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      if (t.outline) {
        c.lineWidth = Math.max(3, t.size * 0.16);
        c.strokeStyle = 'rgba(60, 50, 90, 0.85)';
        c.lineJoin = 'round';
        c.strokeText(t.text, t.x, t.y);
      }
      c.fillStyle = t.color;
      c.fillText(t.text, t.x, t.y);
      c.globalAlpha = 1;
    }

    // red vignette when a life is lost
    if (this.flash > 0) {
      const g = c.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.35, W / 2, H / 2, Math.max(W, H) * 0.75);
      g.addColorStop(0, 'rgba(255,60,40,0)');
      g.addColorStop(1, `rgba(255,60,40,${0.4 * this.flash})`);
      c.fillStyle = g;
      c.fillRect(-20, -20, W + 40, H + 40);
    }
  }

  private drawBubble(c: CanvasRenderingContext2D, b: Bubble) {
    const t = this.elapsed;
    let sx = 1 + Math.sin(t * 3.1 + b.phase) * 0.045;
    let sy = 1 - Math.sin(t * 3.1 + b.phase) * 0.045;
    let alpha = 1;
    if (b.state === 'pop') {
      const p = b.t / POP_DUR;
      const s = 1 + p * 0.5;
      sx = s; sy = s;
      alpha = 1 - p;
      if (alpha <= 0) return;
    }

    // soft shadow on grass
    if (b.state === 'fall') {
      const gy = this.H - this.grassH;
      const d = Math.max(0, Math.min(1, (gy - b.y) / (this.H * 0.7)));
      c.fillStyle = `rgba(30,70,30,${0.14 * (1 - d)})`;
      c.beginPath();
      c.ellipse(b.x, gy + 6, b.r * 0.8 * (1 - d * 0.4), b.r * 0.16, 0, 0, Math.PI * 2);
      c.fill();
    }

    c.save();
    c.translate(b.x, b.y);
    c.scale(sx, sy);
    c.globalAlpha = alpha;

    const r = b.r;
    const body = c.createRadialGradient(-r * 0.35, -r * 0.4, r * 0.15, 0, 0, r * 1.15);
    body.addColorStop(0, `hsl(${b.hue}, 92%, 88%)`);
    body.addColorStop(0.55, `hsl(${b.hue}, 88%, 72%)`);
    body.addColorStop(1, `hsl(${b.hue}, 82%, 60%)`);
    c.fillStyle = body;
    c.beginPath(); c.arc(0, 0, r, 0, Math.PI * 2); c.fill();
    c.strokeStyle = `hsla(${b.hue}, 75%, 48%, 0.9)`;
    c.lineWidth = Math.max(2, r * 0.07);
    c.stroke();

    // glossy highlight
    c.fillStyle = 'rgba(255,255,255,0.75)';
    c.beginPath();
    c.ellipse(-r * 0.38, -r * 0.46, r * 0.22, r * 0.12, -0.7, 0, Math.PI * 2);
    c.fill();

    // eyes (blink-aware, pupils drift)
    const look = Math.sin(t * 0.9 + b.phase) * r * 0.03;
    const ey = -r * 0.34;
    const ex = r * 0.3;
    const er = r * 0.155;
    if (b.blinkT > 0) {
      c.strokeStyle = '#4a4260';
      c.lineWidth = Math.max(1.5, r * 0.045);
      c.lineCap = 'round';
      c.beginPath();
      c.moveTo(-ex - er * 0.7, ey); c.lineTo(-ex + er * 0.7, ey);
      c.moveTo(ex - er * 0.7, ey); c.lineTo(ex + er * 0.7, ey);
      c.stroke();
    } else {
      c.fillStyle = '#ffffff';
      c.beginPath(); c.arc(-ex, ey, er, 0, Math.PI * 2); c.fill();
      c.beginPath(); c.arc(ex, ey, er, 0, Math.PI * 2); c.fill();
      c.fillStyle = '#3a3350';
      c.beginPath(); c.arc(-ex + look, ey + r * 0.02, er * 0.5, 0, Math.PI * 2); c.fill();
      c.beginPath(); c.arc(ex + look, ey + r * 0.02, er * 0.5, 0, Math.PI * 2); c.fill();
      c.fillStyle = 'rgba(255,255,255,0.9)';
      c.beginPath(); c.arc(-ex + look - er * 0.15, ey - er * 0.15, er * 0.14, 0, Math.PI * 2); c.fill();
      c.beginPath(); c.arc(ex + look - er * 0.15, ey - er * 0.15, er * 0.14, 0, Math.PI * 2); c.fill();
    }

    // the letter
    c.font = `700 ${Math.round(r * 0.82)}px Fredoka, sans-serif`;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillStyle = 'rgba(255,255,255,0.55)';
    c.fillText(b.letter, 0, r * 0.3 + Math.max(1.5, r * 0.05));
    c.fillStyle = '#443d5e';
    c.fillText(b.letter, 0, r * 0.28);

    c.restore();
  }
}
