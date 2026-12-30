import { mergeUtterance } from "./duplexGate";

/**
 * 还没发给大模型的用户话。整个前端只有这一份文字。
 * 开麦 clear()。关麦 take() 拿走后立刻发送，不要堆到下一轮。
 *
 * 音频不在这里：还没送给 ASR 的 PCM 在麦克风 ring 和识别 ring。
 */
export class UnsentVoice {
  text = "";
  private timer: ReturnType<typeof setTimeout> | null = null;

  clear(): void {
    this.text = "";
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  /** 关麦时把已挂起的字拿走并清空，交给统一发送。 */
  take(): string {
    const ready = this.text.trim();
    this.clear();
    return ready;
  }

  /** 本轮开麦里识别到的新字。到点把 text 交给 onFlush，然后清空。 */
  append(piece: string, waitMs: number, onFlush: (text: string) => void): void {
    const next = mergeUtterance(this.text, piece);
    const grew = next !== this.text;
    this.text = next;
    if (!grew && this.timer) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = null;
      const ready = this.text.trim();
      this.text = "";
      if (ready) onFlush(ready);
    }, waitMs);
  }
}
