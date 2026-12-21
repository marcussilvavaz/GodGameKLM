import type { LifeStage, SoundCueType } from '../types/world';

export type AudioWeatherKind = 'none' | 'rain' | 'storm' | 'drought';

export interface ZoomAudioInput {
  zoom: number;
  minZoom?: number;
  maxZoom?: number;
  hasCampfire: boolean;
  campfireDistancePx: number;
  isPlaying: boolean;
  muted: boolean;
  backgroundPaused?: boolean;
  weather: AudioWeatherKind;
}

export interface ZoomAudioTargets {
  masterLowpassHz: number;
  fireGain: number;
  weatherGain: number;
  weatherFilterHz: number;
  sfxScale: number;
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/**
 * Função pura de mapeamento acústico por zoom, distância da fogueira mais próxima e clima.
 * Testável em Node sem depender de AudioContext e sem alocações pesadas no rAF.
 */
export function computeZoomAudioTargets(input: ZoomAudioInput): ZoomAudioTargets {
  const minZoom = input.minZoom ?? 0.44;
  const maxZoom = input.maxZoom ?? 3.4;
  const zoomNorm = clamp01((input.zoom - minZoom) / Math.max(0.1, maxZoom - minZoom));
  const masterLowpassHz = Math.round(1650 + zoomNorm * zoomNorm * 11850);
  const sfxScale = Number((0.48 + zoomNorm * 0.52).toFixed(3));

  if (!input.isPlaying || input.muted || input.backgroundPaused) {
    return {
      masterLowpassHz,
      fireGain: 0,
      weatherGain: 0,
      weatherFilterHz: 480,
      sfxScale,
    };
  }

  const distFactor = input.hasCampfire
    ? clamp01(1 - Math.max(0, input.campfireDistancePx) / 640)
    : 0;
  const zoomPresence = 0.18 + zoomNorm * 0.82;
  const fireGain = Number((distFactor * zoomPresence * 0.16).toFixed(4));

  let weatherGain = 0;
  let weatherFilterHz = 480;
  switch (input.weather) {
    case 'storm':
      weatherGain = Number((0.08 + zoomNorm * 0.03).toFixed(4));
      weatherFilterHz = Math.round(520 + zoomNorm * 580);
      break;
    case 'rain':
      weatherGain = Number((0.055 + zoomNorm * 0.025).toFixed(4));
      weatherFilterHz = Math.round(920 + zoomNorm * 680);
      break;
    case 'drought':
      weatherGain = Number((0.016 + (1 - zoomNorm) * 0.014).toFixed(4));
      weatherFilterHz = 360;
      break;
    case 'none':
    default:
      // Brisa muito suave mais perceptível no zoom aberto e discreta no close-up
      weatherGain = Number((0.012 + (1 - zoomNorm) * 0.022).toFixed(4));
      weatherFilterHz = Math.round(420 + (1 - zoomNorm) * 260);
      break;
  }

  return {
    masterLowpassHz,
    fireGain,
    weatherGain,
    weatherFilterHz,
    sfxScale,
  };
}

/**
 * Motor de áudio procedural via Web Audio API (sem arquivos MP3 externos).
 * v0.30.2: 3 nós fixos criados 1× no unlock() (zoomLowpass + fogueira + brisa/chuva),
 * throttle interno ~100ms para setTargetAtTime e pausa limpa em background (visibilitychange).
 */
export class SoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private zoomLowpass: BiquadFilterNode | null = null;
  private fireGain: GainNode | null = null;
  private fireSource: AudioBufferSourceNode | null = null;
  private weatherGain: GainNode | null = null;
  private weatherFilter: BiquadFilterNode | null = null;
  private weatherSource: AudioBufferSourceNode | null = null;
  private muted = false;
  private unlocked = false;
  private backgroundPaused = false;
  private suspendTimer: number | null = null;
  private ambienceAccumSec = 1;
  private lastLowpassHz = -1;
  private lastFireGain = -1;
  private lastWeatherGain = -1;
  private lastWeatherHz = -1;
  private currentSfxScale = 1;
  private lastCueTime: Record<SoundCueType, number> = {
    chop: 0,
    forage: 0,
    hunt: 0,
    build: 0,
    discovery: 0,
    step: 0,
    heal: 0,
    splash: 0,
    storm: 0,
  };
  private lastVoiceTime = 0;
  private crackleTimer = 0;

  public isMuted(): boolean {
    return this.muted;
  }

  public isUnlocked(): boolean {
    return this.unlocked;
  }

  public unlock(): void {
    if (typeof window === 'undefined') return;
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext })
          .webkitAudioContext;
      if (!AudioCtx) return;
      try {
        this.ctx = new AudioCtx();
        this.masterGain = this.ctx.createGain();
        this.masterGain.gain.value = this.muted || this.backgroundPaused ? 0 : 0.42;
        this.masterGain.connect(this.ctx.destination);

        // Nó fixo 1: filtro lowpass sensível ao zoom (abafado aberto -> nítido no close-up)
        this.zoomLowpass = this.ctx.createBiquadFilter();
        this.zoomLowpass.type = 'lowpass';
        this.zoomLowpass.frequency.value = 6500;
        this.zoomLowpass.Q.value = 0.55;
        this.zoomLowpass.connect(this.masterGain);

        // Nós fixos 2 e 3: leito da fogueira + leito leve de brisa/chuva (reutilizam o mesmo buffer)
        this.setupAmbientBeds();
      } catch {
        return;
      }
    }

    if (this.ctx && this.ctx.state === 'closed') {
      this.ctx = null;
      this.unlocked = false;
    }
    if (this.ctx && this.ctx.state !== 'running' && !this.backgroundPaused) {
      this.ctx
        .resume()
        .then(() => {
          if (this.ctx && this.ctx.state === 'running') {
            this.unlocked = true;
          }
        })
        .catch(() => {});
    }
    if (this.ctx) {
      this.unlocked = true;
    }
  }

  public setBackgroundPaused(paused: boolean): void {
    if (this.backgroundPaused === paused) return;
    this.backgroundPaused = paused;
    if (this.suspendTimer !== null) {
      window.clearTimeout(this.suspendTimer);
      this.suspendTimer = null;
    }
    if (!this.ctx || !this.masterGain) return;

    const now = this.ctx.currentTime;
    if (paused) {
      this.masterGain.gain.setTargetAtTime(0, now, 0.03);
      this.ambienceAccumSec = 1;
      const targetCtx = this.ctx;
      this.suspendTimer = window.setTimeout(() => {
        this.suspendTimer = null;
        if (this.backgroundPaused && targetCtx.state === 'running') {
          targetCtx.suspend().catch(() => {});
        }
      }, 90);
    } else {
      if (this.unlocked && !this.muted && this.ctx.state !== 'running') {
        this.ctx.resume().catch(() => {});
      }
      this.masterGain.gain.setTargetAtTime(this.muted ? 0 : 0.42, now, 0.06);
      this.ambienceAccumSec = 1;
    }
  }

  public setMuted(mute: boolean): void {
    this.muted = mute;
    if (!mute && !this.unlocked) {
      this.unlock();
    } else if (!mute && this.ctx && this.ctx.state !== 'running' && !this.backgroundPaused) {
      this.ctx.resume().catch(() => {});
    }
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(
        mute || this.backgroundPaused ? 0 : 0.42,
        this.ctx.currentTime,
        0.05
      );
    }
    this.ambienceAccumSec = 1;
  }

  public toggleMute(): boolean {
    this.setMuted(!this.muted);
    return this.muted;
  }

  private setupAmbientBeds(): void {
    if (!this.ctx || !this.zoomLowpass) return;
    const sampleRate = this.ctx.sampleRate;
    const length = sampleRate * 2;
    const sharedBuffer = this.ctx.createBuffer(1, length, sampleRate);
    const data = sharedBuffer.getChannelData(0);

    // Ruído rosa/marrom suave compartilhado entre fogueira e brisa/chuva (0 alocação extra)
    let b0 = 0;
    let b1 = 0;
    let b2 = 0;
    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.992 * b0 + white * 0.055;
      b1 = 0.965 * b1 + white * 0.095;
      b2 = 0.85 * b2 + white * 0.16;
      data[i] = Math.max(-1, Math.min(1, (b0 + b1 + b2) * 1.15));
    }

    // Leito 1: Fogueira
    const fireSrc = this.ctx.createBufferSource();
    fireSrc.buffer = sharedBuffer;
    fireSrc.loop = true;

    const fireFilter = this.ctx.createBiquadFilter();
    fireFilter.type = 'bandpass';
    fireFilter.frequency.value = 340;
    fireFilter.Q.value = 0.85;

    const fireGain = this.ctx.createGain();
    fireGain.gain.value = 0;

    fireSrc.connect(fireFilter);
    fireFilter.connect(fireGain);
    fireGain.connect(this.zoomLowpass);
    fireSrc.start();

    this.fireSource = fireSrc;
    this.fireGain = fireGain;

    // Leito 2: Brisa / Chuva / Tempestade (playbackRate levemente deslocado evita correlação de fase)
    const weatherSrc = this.ctx.createBufferSource();
    weatherSrc.buffer = sharedBuffer;
    weatherSrc.loop = true;
    weatherSrc.playbackRate.value = 1.17;

    const weatherFilter = this.ctx.createBiquadFilter();
    weatherFilter.type = 'bandpass';
    weatherFilter.frequency.value = 520;
    weatherFilter.Q.value = 0.65;

    const weatherGain = this.ctx.createGain();
    weatherGain.gain.value = 0;

    weatherSrc.connect(weatherFilter);
    weatherFilter.connect(weatherGain);
    weatherGain.connect(this.zoomLowpass);
    weatherSrc.start();

    this.weatherSource = weatherSrc;
    this.weatherFilter = weatherFilter;
    this.weatherGain = weatherGain;
  }

  /**
   * Atualiza ambiência procedural responsiva ao zoom, distância da fogueira mais próxima e clima.
   * Throttle interno ~100ms evita sobrecarga de automação Web Audio em celulares.
   */
  public updateZoomAmbience(
    zoom: number,
    hasCampfire: boolean,
    campfireDistancePx: number,
    isPlaying: boolean,
    weather: AudioWeatherKind,
    rawDt: number
  ): void {
    if (!this.ctx || !this.fireGain || !this.weatherGain || !this.zoomLowpass || !this.weatherFilter || !this.unlocked) {
      return;
    }
    if (this.backgroundPaused || this.ctx.state !== 'running') {
      return;
    }

    this.ambienceAccumSec += rawDt;
    if (this.ambienceAccumSec >= 0.1) {
      this.ambienceAccumSec = 0;
      const targets = computeZoomAudioTargets({
        zoom,
        hasCampfire,
        campfireDistancePx,
        isPlaying,
        muted: this.muted,
        backgroundPaused: this.backgroundPaused,
        weather,
      });
      this.currentSfxScale = targets.sfxScale;

      const now = this.ctx.currentTime;
      if (Math.abs(targets.masterLowpassHz - this.lastLowpassHz) > 40) {
        this.zoomLowpass.frequency.setTargetAtTime(targets.masterLowpassHz, now, 0.14);
        this.lastLowpassHz = targets.masterLowpassHz;
      }
      if (Math.abs(targets.fireGain - this.lastFireGain) > 0.003) {
        this.fireGain.gain.setTargetAtTime(targets.fireGain, now, 0.18);
        this.lastFireGain = targets.fireGain;
      }
      if (Math.abs(targets.weatherGain - this.lastWeatherGain) > 0.0025) {
        this.weatherGain.gain.setTargetAtTime(targets.weatherGain, now, 0.24);
        this.lastWeatherGain = targets.weatherGain;
      }
      if (Math.abs(targets.weatherFilterHz - this.lastWeatherHz) > 30) {
        this.weatherFilter.frequency.setTargetAtTime(targets.weatherFilterHz, now, 0.22);
        this.lastWeatherHz = targets.weatherFilterHz;
      }
    }

    if (this.lastFireGain > 0.022 && isPlaying && !this.muted) {
      this.crackleTimer -= rawDt;
      if (this.crackleTimer <= 0) {
        this.crackleTimer = 0.35 + Math.random() * 0.95;
        this.playCracklePop(this.lastFireGain * 0.85);
      }
    }
  }

  /** Compatibilidade retrógrada */
  public updateAmbience(
    hasCampfire: boolean,
    isPlaying: boolean,
    proximityFactor: number,
    rawDt: number
  ): void {
    const approxDist = Math.max(0, (1 - clamp01(proximityFactor)) * 640);
    this.updateZoomAmbience(1.8, hasCampfire, approxDist, isPlaying, 'none', rawDt);
  }

  private getSfxBus(): AudioNode | null {
    return this.zoomLowpass ?? this.masterGain;
  }

  private playCracklePop(volume: number): void {
    const bus = this.getSfxBus();
    if (!this.ctx || !bus) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();

    osc.type = 'triangle';
    osc.frequency.setValueAtTime(1100 + Math.random() * 1400, now);
    osc.frequency.exponentialRampToValueAtTime(180, now + 0.028);

    gain.gain.setValueAtTime(Math.max(0.001, volume * 0.35), now);
    gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.032);

    osc.connect(gain);
    gain.connect(bus);
    osc.onended = () => {
      osc.disconnect();
      gain.disconnect();
    };
    osc.start(now);
    osc.stop(now + 0.036);
  }

  /**
   * Sintetiza uma vozinha murmurada suave de 2 a 3 sílabas diferenciada por idade
   * (criança aguda, adulto médio, idoso grave e calmo) sem depender de arquivos externos.
   */
  public playVoiceMurmur(lifeStage: LifeStage, volumeFactor = 0.7): void {
    const bus = this.getSfxBus();
    if (!this.unlocked || this.muted || this.backgroundPaused || !this.ctx || !bus) return;
    if (this.ctx.state !== 'running') return;
    const nowMs = performance.now();
    if (nowMs - this.lastVoiceTime < 950) return;
    this.lastVoiceTime = nowMs;

    const vol = Math.max(0.08, Math.min(1, volumeFactor)) * 0.085 * this.currentSfxScale;
    const syllables = 2 + (Math.random() > 0.45 ? 1 : 0);
    const basePitch =
      lifeStage === 'child'
        ? 500 + Math.random() * 110
        : lifeStage === 'youth'
          ? 365 + Math.random() * 85
          : lifeStage === 'elder'
            ? 172 + Math.random() * 44
            : 268 + Math.random() * 78;

    const now = this.ctx.currentTime;

    for (let i = 0; i < syllables; i++) {
      const start = now + i * 0.105;
      const dur = 0.075 + Math.random() * 0.025;
      const osc = this.ctx.createOscillator();
      const formant = this.ctx.createBiquadFilter();
      const gain = this.ctx.createGain();

      osc.type = lifeStage === 'child' ? 'sine' : 'triangle';
      const pitchMul = i === syllables - 1 ? 0.92 + Math.random() * 0.22 : 0.96 + Math.random() * 0.14;
      osc.frequency.setValueAtTime(basePitch * pitchMul, start);
      osc.frequency.exponentialRampToValueAtTime(basePitch * pitchMul * (0.88 + Math.random() * 0.22), start + dur);

      formant.type = 'bandpass';
      formant.frequency.setValueAtTime(
        lifeStage === 'child'
          ? 1350
          : lifeStage === 'youth'
            ? 1140
            : lifeStage === 'elder'
              ? 680
              : 980,
        start
      );
      formant.Q.value = 1.6;

      gain.gain.setValueAtTime(0.0008, start);
      gain.gain.linearRampToValueAtTime(vol, start + 0.018);
      gain.gain.exponentialRampToValueAtTime(0.0008, start + dur);

      osc.connect(formant);
      formant.connect(gain);
      gain.connect(bus);

      osc.onended = () => {
        osc.disconnect();
        formant.disconnect();
        gain.disconnect();
      };

      osc.start(start);
      osc.stop(start + dur + 0.01);
    }
  }

  public playCue(cue: SoundCueType): void {
    const bus = this.getSfxBus();
    if (!this.unlocked || this.muted || this.backgroundPaused || !this.ctx || !this.masterGain || !bus) return;
    if (this.ctx.state !== 'running') return;
    const nowMs = performance.now();
    const minCooldown = cue === 'discovery' ? 400 : cue === 'step' ? 280 : 220;
    if (nowMs - this.lastCueTime[cue] < minCooldown) return;
    this.lastCueTime[cue] = nowMs;

    const now = this.ctx.currentTime;
    const scale = this.currentSfxScale;

    switch (cue) {
      case 'discovery': {
        const notes = [523.25, 659.25, 783.99, 1046.5];
        notes.forEach((freq, idx) => {
          if (!this.ctx) return;
          const start = now + idx * 0.085;
          const osc = this.ctx.createOscillator();
          const overtone = this.ctx.createOscillator();
          const gain = this.ctx.createGain();

          osc.type = 'sine';
          osc.frequency.setValueAtTime(freq, start);
          overtone.type = 'triangle';
          overtone.frequency.setValueAtTime(freq * 2, start);

          gain.gain.setValueAtTime(0.001, start);
          gain.gain.linearRampToValueAtTime((0.16 - idx * 0.015) * scale, start + 0.025);
          gain.gain.exponentialRampToValueAtTime(0.0008, start + 1.15);

          const overGain = this.ctx.createGain();
          overGain.gain.value = 0.22;

          osc.connect(gain);
          overtone.connect(overGain);
          overGain.connect(gain);
          gain.connect(bus);

          osc.onended = () => {
            osc.disconnect();
            overtone.disconnect();
            overGain.disconnect();
            gain.disconnect();
          };

          osc.start(start);
          overtone.start(start);
          osc.stop(start + 1.2);
          overtone.stop(start + 1.2);
        });
        break;
      }

      case 'heal': {
        const notes = [440, 554.37, 659.25];
        notes.forEach((freq, idx) => {
          if (!this.ctx) return;
          const start = now + idx * 0.06;
          const osc = this.ctx.createOscillator();
          const gain = this.ctx.createGain();
          osc.type = 'sine';
          osc.frequency.setValueAtTime(freq, start);
          gain.gain.setValueAtTime(0.001, start);
          gain.gain.linearRampToValueAtTime(0.065 * scale, start + 0.02);
          gain.gain.exponentialRampToValueAtTime(0.0008, start + 0.42);
          osc.connect(gain);
          gain.connect(bus);
          osc.onended = () => {
            osc.disconnect();
            gain.disconnect();
          };
          osc.start(start);
          osc.stop(start + 0.45);
        });
        break;
      }

      case 'splash': {
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(320 + Math.random() * 80, now);
        osc.frequency.exponentialRampToValueAtTime(640, now + 0.075);
        gain.gain.setValueAtTime(Math.max(0.001, 0.055 * scale), now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
        osc.connect(gain);
        gain.connect(bus);
        osc.onended = () => {
          osc.disconnect();
          gain.disconnect();
        };
        osc.start(now);
        osc.stop(now + 0.095);
        break;
      }

      case 'chop':
      case 'build': {
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();
        const pitch = (cue === 'build' ? 255 : 175) * (0.92 + Math.random() * 0.16);
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(pitch, now);
        osc.frequency.exponentialRampToValueAtTime(68, now + 0.075);

        gain.gain.setValueAtTime(Math.max(0.001, 0.11 * scale), now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.085);

        osc.connect(gain);
        gain.connect(bus);
        osc.onended = () => {
          osc.disconnect();
          gain.disconnect();
        };
        osc.start(now);
        osc.stop(now + 0.09);
        break;
      }

      case 'forage': {
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(420 + Math.random() * 90, now);
        osc.frequency.exponentialRampToValueAtTime(580, now + 0.055);
        gain.gain.setValueAtTime(Math.max(0.001, 0.06 * scale), now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.065);

        osc.connect(gain);
        gain.connect(bus);
        osc.onended = () => {
          osc.disconnect();
          gain.disconnect();
        };
        osc.start(now);
        osc.stop(now + 0.07);
        break;
      }

      case 'hunt': {
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(340, now);
        osc.frequency.exponentialRampToValueAtTime(120, now + 0.12);

        const filter = this.ctx.createBiquadFilter();
        filter.type = 'lowpass';
        filter.frequency.value = 900;

        gain.gain.setValueAtTime(Math.max(0.001, 0.09 * scale), now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.14);

        osc.connect(filter);
        filter.connect(gain);
        gain.connect(bus);
        osc.onended = () => {
          osc.disconnect();
          filter.disconnect();
          gain.disconnect();
        };
        osc.start(now);
        osc.stop(now + 0.15);
        break;
      }

      case 'step': {
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(110 + Math.random() * 25, now);
        osc.frequency.exponentialRampToValueAtTime(55, now + 0.035);
        gain.gain.setValueAtTime(Math.max(0.001, 0.03 * scale), now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.04);
        osc.connect(gain);
        gain.connect(bus);
        osc.onended = () => {
          osc.disconnect();
          gain.disconnect();
        };
        osc.start(now);
        osc.stop(now + 0.045);
        break;
      }

      case 'storm': {
        const rumble = this.ctx.createOscillator();
        const rumbleGain = this.ctx.createGain();
        rumble.type = 'triangle';
        rumble.frequency.setValueAtTime(135, now);
        rumble.frequency.exponentialRampToValueAtTime(42, now + 0.42);
        rumbleGain.gain.setValueAtTime(0.001, now);
        rumbleGain.gain.linearRampToValueAtTime(0.14 * scale, now + 0.03);
        rumbleGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.48);
        rumble.connect(rumbleGain);
        rumbleGain.connect(bus);
        rumble.onended = () => {
          rumble.disconnect();
          rumbleGain.disconnect();
        };
        rumble.start(now);
        rumble.stop(now + 0.5);
        break;
      }
    }
  }

  public dispose(): void {
    if (this.suspendTimer !== null) {
      window.clearTimeout(this.suspendTimer);
      this.suspendTimer = null;
    }
    try {
      this.fireSource?.stop();
      this.weatherSource?.stop();
      this.ctx?.close();
    } catch {
      // ignore
    }
    this.fireSource = null;
    this.fireGain = null;
    this.weatherSource = null;
    this.weatherFilter = null;
    this.weatherGain = null;
    this.zoomLowpass = null;
    this.masterGain = null;
    this.ctx = null;
    this.unlocked = false;
    this.backgroundPaused = false;
    this.ambienceAccumSec = 1;
    this.lastLowpassHz = -1;
    this.lastFireGain = -1;
    this.lastWeatherGain = -1;
    this.lastWeatherHz = -1;
    this.currentSfxScale = 1;
    this.lastVoiceTime = 0;
    this.crackleTimer = 0;
    this.lastCueTime = {
      chop: 0,
      forage: 0,
      hunt: 0,
      build: 0,
      discovery: 0,
      step: 0,
      heal: 0,
      splash: 0,
      storm: 0,
    };
  }
}
