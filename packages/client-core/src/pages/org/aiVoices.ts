/** 对客音色目录的类型。目录本身由后端提供（GET /v1/ai/voice/catalog），前端不内置音色列表。 */

export type OrgAiVoiceGender = "female" | "male" | "other";

export type OrgAiVoice = {
  id: string;
  label: string;
  /** 场景：通用场景 / 角色扮演 / 客服场景 / 视频配音 / 有声阅读 / 教育场景 / 外语音色 */
  scene: string;
  gender: OrgAiVoiceGender;
  lang: string;
};

/** 试听语言（服务端固定示范句，前端只传 code） */
export type OrgAiVoiceLanguage = { code: string; label: string };

export type OrgAiVoiceCatalog = {
  voices: ReadonlyArray<OrgAiVoice>;
  languages: ReadonlyArray<OrgAiVoiceLanguage>;
  version: string;
};

/** 试听接口返回：ok=true 带音频；removed=true 表示音色已被自动下线 */
export type OrgAiVoicePreviewResponse =
  | { ok: true; audio_base64: string; format: "mp3"; language: string }
  | { ok: false; removed: boolean; message: string };
