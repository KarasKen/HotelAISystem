import { mergeUtterance } from "./duplexGate";

/**
 * 还没发给大模型的用户话。整个前端只有这一份文字。
 * 关麦、开麦都 clear()。不要再另开 hold / pending / stash 来存同一句话。
 *
 * 音频不在这里：还没送给 ASR 的 PCM 在麦克风 ring 和识别 ring，
 * 由关麦时的 endForward + setAcceptingMic(false) 清掉。
 */
export class UnsentVoice {
  text = "";
  private timer: ReturnType<typeof setTimeout> | null = null;

  clear(): void {
    this.text = "";
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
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
