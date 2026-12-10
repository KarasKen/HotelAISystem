export interface SpeechProvider {
  speak(text: string): Promise<"spoken" | "text_only">;
}

/** Default provider — no external TTS configured; never pretends spoken. */
export class TextOnlySpeechProvider implements SpeechProvider {
  async speak(_text: string): Promise<"spoken" | "text_only"> {
    return "text_only";
  }
}
