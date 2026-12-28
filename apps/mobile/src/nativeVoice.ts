import type { MicPermission, NativeVoiceBridge, NativeVoiceClip } from "@hotel/client-core";
import { NativeModule, requireOptionalNativeModule } from "expo";
import { PermissionsAndroid, Platform } from "react-native";

type HotelVoiceEvents = {
  onPcm: (event: { data: string }) => void;
  onAudible: (event: { id: number }) => void;
};

/** 对应 modules/hotel-voice 里的 Kotlin 实现 */
declare class HotelVoiceModule extends NativeModule<HotelVoiceEvents> {
  startPcm(): Promise<void>;
  stopPcm(): Promise<void>;
  startClip(): Promise<void>;
  stopClip(): Promise<NativeVoiceClip | null>;
  cancelClip(): Promise<void>;
  streamOpen(id: number, sampleRate: number): void;
  streamPush(id: number, data: string): void;
  streamEnd(id: number): Promise<void>;
  streamAbort(id: number): void;
  playClip(id: number, mime: string, data: string): Promise<void>;
  stopPlayingClip(id: number): void;
  decodeToPcm16k(mime: string, data: string): Promise<string>;
}

/** 只做转接。安装包里没有原生语音模块（网页、iOS）时返回 null */
export function createNativeVoice(): NativeVoiceBridge | null {
  if (Platform.OS !== "android") return null;
  const native = requireOptionalNativeModule<HotelVoiceModule>("HotelVoice");
  if (!native) return null;

  const micPermission = PermissionsAndroid.PERMISSIONS.RECORD_AUDIO;
  let lastId = 0;
  let blocked = false;
  let pcmSubscription: { remove(): void } | null = null;

  function dropPcmSubscription() {
    pcmSubscription?.remove();
    pcmSubscription = null;
  }

  return {
    micPermission: async (): Promise<MicPermission> => {
      if (await PermissionsAndroid.check(micPermission)) return "granted";
      return blocked ? "denied" : "prompt";
    },
    requestMicPermission: async () => {
      const result = await PermissionsAndroid.request(micPermission);
      blocked = result === PermissionsAndroid.RESULTS.NEVER_ASK_AGAIN;
      return result === PermissionsAndroid.RESULTS.GRANTED;
    },

    startPcm: async (onChunk) => {
      dropPcmSubscription();
      const subscription = native.addListener("onPcm", (event) => onChunk(event.data));
      pcmSubscription = subscription;
      try {
        await native.startPcm();
      } catch (error) {
        subscription.remove();
        throw error;
      }
    },
    stopPcm: async () => {
      dropPcmSubscription();
      await native.stopPcm();
    },

    openPcmPlayer: ({ sampleRate, onAudible }) => {
      const id = ++lastId;
      const subscription = native.addListener("onAudible", (event) => {
        if (event.id === id) onAudible?.();
      });
      try {
        native.streamOpen(id, sampleRate);
      } catch (error) {
        subscription.remove();
        throw error;
      }
      return {
        push: (data) => native.streamPush(id, data),
        end: () => native.streamEnd(id).finally(() => subscription.remove()),
        abort: () => {
          subscription.remove();
          native.streamAbort(id);
        },
      };
    },

    startClip: () => native.startClip(),
    stopClip: () => native.stopClip(),
    cancelClip: () => {
      void native.cancelClip().catch(() => undefined);
    },

    playClip: ({ mime, dataBase64 }) => {
      const id = ++lastId;
      return { done: native.playClip(id, mime, dataBase64), stop: () => native.stopPlayingClip(id) };
    },
    decodeToPcm16k: ({ mime, dataBase64 }) => native.decodeToPcm16k(mime, dataBase64),
  };
}
