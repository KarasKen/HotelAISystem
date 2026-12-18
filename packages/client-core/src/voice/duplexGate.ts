/**
 * 播放期打断门控。移植自已上线全双工的本地声学裁决：
 * 首包护窗、残余能量地板、5/6 确认窗、播后冷却、句末挂起。
 *
 * 浏览器 getUserMedia 已经做了回声消除，这里看不到扬声器参考，
 * 因此不再套一层 Speex。人声概率（Silero）未接入：回声经常也能打出高概率，
 * 原方案真正挡住误打断的是能量地板和确认窗。麦信号就是消回声之后的残余。
 */

export const DUPLEX_FRAME_SAMPLES = 512;
export const DUPLEX_GUARD_MS = 800;
export const DUPLEX_COOLDOWN_MS = 800;
export const DUPLEX_HANDOVER_MS = 1800;

const BARGE_ENERGY_DEFAULT = 3200;
const BARGE_ENERGY_MIN = 2200;
const BARGE_ENERGY_MAX = 5000;
const EMA_ALPHA = 0.18;
const CONFIRM_WINDOW = 8;
const CONFIRM_NEED = 6;
const CONFIRM_HITS = 5;
const CALIB_MIN_SAMPLES = 40;
const CALIB_CAP = 2000;

export type GateDecision = "none" | "barge";
export type UtteranceVerdict = "stash" | "forward";

export type FrameEnergy = {
  /** int16 域 RMS */
  rms: number;
  /** RMS / 32768，约 0..1 */
  vol: number;
};

type RecentFrame = FrameEnergy & { hit: boolean };

export function frameEnergy(pcm: Int16Array): FrameEnergy {
  let sum = 0;
  const n = pcm.length || 1;
  for (let i = 0; i < pcm.length; i++) {
    const s = pcm[i] ?? 0;
    sum += s * s;
  }
  const rms = Math.sqrt(sum / n);
  return { rms, vol: rms / 32768 };
}

export function mergeUtterance(prev: string, next: string): string {
  const a = prev.trim();
  const b = next.trim();
  if (!a) return b;
  if (!b) return a;
  if (a === b || a.endsWith(b)) return a;
  if (b.startsWith(a)) return b;
  return `${a}${b}`;
}

export class DuplexGate {
  private playing = false;
  private audibleAt: number | null = null;
  private cooldownUntil = 0;
  private deferCooldown = false;
  private latched = false;
  private hot = false;
  private stash = "";
  private bargeEnergy = BARGE_ENERGY_DEFAULT;
  private ema = 0;
  private residualPeak = 0;
  private hardFloor = BARGE_ENERGY_DEFAULT;
  private streak = 0;
  private recent: RecentFrame[] = [];
  private calib: number[] = [];

  /** 开始一轮播报（还没真正出声）。护窗在出声前整段有效。 */
  armPlayback(): void {
    if (this.playing) return;
    this.playing = true;
    this.audibleAt = null;
    this.latched = false;
    this.hot = false;
    this.deferCooldown = false;
    this.stash = "";
    this.recent = [];
    this.streak = 0;
    this.calib = [];
    this.residualPeak = this.bargeEnergy / 1.05;
    if (this.ema > 0) {
      this.ema = Math.min(this.ema * 0.5, this.bargeEnergy / 1.5);
    }
    this.hardFloor = Math.max(this.bargeEnergy, this.ema * 1.5);
  }

  /** 扬声器写出第一块样本的时刻。 */
  markAudible(now: number): void {
    if (!this.playing || this.audibleAt != null) return;
    this.audibleAt = now;
  }

  /**
   * 播放结束或被打断。正在说话则把播后冷却推迟到本句提交，
   * 避免把打断后的头几个字吃掉。
   */
  endPlayback(now: number): void {
    if (!this.playing) return;
    const defer = this.latched || this.hot;
    this.playing = false;
    this.audibleAt = null;
    this.recent = [];
    this.streak = 0;
    this.calibrate();
    if (defer) {
      this.deferCooldown = true;
      return;
    }
    this.stash = "";
    this.hot = false;
    this.cooldownUntil = now + DUPLEX_COOLDOWN_MS;
  }

  /** 本句已经提交（或确认打断后没有后续）。此时才开始播后冷却。 */
  noteSubmitted(now: number): void {
    this.latched = false;
    this.hot = false;
    if (!this.deferCooldown) return;
    this.deferCooldown = false;
    if (!this.playing) this.cooldownUntil = now + DUPLEX_COOLDOWN_MS;
  }

  pushFrame(pcm: Int16Array, now: number): GateDecision {
    return this.pushEnergy(frameEnergy(pcm), now);
  }

  pushEnergy(sample: FrameEnergy, now: number): GateDecision {
    if (!this.playing || this.latched) return "none";
    // 模型还在想、扬声器还没出声：整段都算护窗，而且不能把这段安静学成回声地板。
    // 真正的护窗从第一块样本写出开始，只覆盖 AEC 还没稳住的那 800ms。
    if (this.audibleAt == null) return "none";
    const guard = this.guardMs(now);
    this.updateFloor(sample.rms, guard > 0);
    const prevStreak = this.streak;
    let eff = this.hardFloor;
    if (sample.vol >= 0.35) eff *= 0.72;
    if (prevStreak >= 2) eff *= 0.92;
    const echoGated = sample.rms < eff;
    // 浏览器只给出消回声之后的麦，原麦和 AEC 音量是同一路
    const hit = guard === 0 && !echoGated && sample.vol >= 0.08;
    this.streak = hit ? this.streak + 1 : 0;
    if (this.streak >= 3) this.hot = true;

    this.recent.push({ rms: sample.rms, vol: sample.vol, hit });
    if (this.recent.length > CONFIRM_WINDOW) this.recent.shift();
    if (!this.confirmed()) return "none";
    this.latched = true;
    this.recent = [];
    this.streak = 0;
    return "barge";
  }

  /**
   * 播报已经出声、或刚播完的冷却里：识别结果先藏起来，不当成用户的新一句。
   * 打断确认之后放行，交给句末挂起。
   */
  observeUtterance(text: string, now: number): UtteranceVerdict {
    if (!this.playing && this.cooldownUntil > 0 && now >= this.cooldownUntil) {
      this.stash = "";
      this.cooldownUntil = 0;
    }
    if (this.blocks(now)) {
      this.stash = mergeUtterance(this.stash, text);
      return "stash";
    }
    return "forward";
  }

  /** 打断确认前收到的转写多半是回声，丢掉，不要并进用户这句话。 */
  discardStash(): void {
    this.stash = "";
  }

  /** 播报已出声或处于播后冷却：转写先不要显示成用户正在说的话。 */
  suppressTranscript(now: number): boolean {
    return this.blocks(now);
  }

  private blocks(now: number): boolean {
    if (this.latched) return false;
    if (this.playing && this.audibleAt != null) return true;
    if (!this.playing && now < this.cooldownUntil) return true;
    return false;
  }

  private guardMs(now: number): number {
    if (!this.playing) return 0;
    if (this.audibleAt == null) return DUPLEX_GUARD_MS;
    return Math.max(0, DUPLEX_GUARD_MS - (now - this.audibleAt));
  }

  private updateFloor(rms: number, inGuard: boolean): void {
    this.residualPeak *= 0.995;
    const allowRise = inGuard || rms < this.hardFloor;
    if (this.ema <= 0) {
      this.ema = rms;
    } else if (rms >= this.ema) {
      if (allowRise) {
        const alpha = Math.max(0.04, EMA_ALPHA * 0.55);
        this.ema = (1 - alpha) * this.ema + alpha * rms;
      }
    } else {
      const alpha = Math.min(0.08, EMA_ALPHA * 0.35);
      this.ema = (1 - alpha) * this.ema + alpha * rms;
    }
    this.hardFloor = Math.max(this.bargeEnergy, this.ema * 1.5);
    if (inGuard) {
      this.hardFloor = Math.max(this.hardFloor, this.residualPeak * 1.05);
    }
    if (inGuard || rms < this.hardFloor) {
      this.residualPeak = Math.max(this.residualPeak, rms);
      this.calib.push(rms);
      if (this.calib.length > CALIB_CAP) this.calib.shift();
    }
  }

  private confirmed(): boolean {
    if (this.recent.length < CONFIRM_NEED) return false;
    const slice = this.recent.slice(-CONFIRM_NEED);
    const hits = slice.reduce((n, frame) => n + (frame.hit ? 1 : 0), 0);
    if (hits < CONFIRM_HITS) return false;
    let peakVol = 0;
    let peakRms = 0;
    for (const frame of slice) {
      if (frame.vol > peakVol) peakVol = frame.vol;
      if (frame.rms > peakRms) peakRms = frame.rms;
    }
    if (peakVol < 0.1) return false;
    if (peakVol < 0.14 && peakRms < this.hardFloor * 1.45) return false;
    return true;
  }

  private calibrate(): void {
    const samples = this.calib;
    this.calib = [];
    if (samples.length < CALIB_MIN_SAMPLES) return;
    let max = 0;
    for (const value of samples) if (value > max) max = value;
    if (max < 1) return;
    const sorted = [...samples].sort((a, b) => a - b);
    const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * 0.9) - 1));
    const candidate = clamp((sorted[index] ?? 0) * 1.2, BARGE_ENERGY_MIN, BARGE_ENERGY_MAX);
    if (candidate >= this.bargeEnergy) {
      this.bargeEnergy = candidate;
    } else {
      this.bargeEnergy = Math.max(BARGE_ENERGY_MIN, this.bargeEnergy * 0.75, candidate);
    }
  }
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}
