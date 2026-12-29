import { Directory, File, Paths } from "expo-file-system";
import { NativeModule, requireOptionalNativeModule } from "expo";
import { Platform } from "react-native";

declare class HotelUpdateModule extends NativeModule {
  installApk(path: string, sha256: string | null): Promise<void>;
}

/** 下载新安装包并打开系统安装界面。网页和没有该模块的环境返回空。 */
export function createUpdateInstaller(): ((pkg: { url: string; sha256: string | null }) => Promise<void>) | null {
  if (Platform.OS !== "android") return null;
  const native = requireOptionalNativeModule<HotelUpdateModule>("HotelUpdate");
  if (!native) return null;
  return async ({ url, sha256 }) => {
    const dir = new Directory(Paths.cache, "updates");
    dir.create({ intermediates: true, idempotent: true });
    const target = new File(dir, "HotelAISystem-mobile.apk");
    if (target.exists) target.delete();
    const file = await File.downloadFileAsync(url, target, { idempotent: true });
    await native.installApk(file.uri, sha256);
  };
}
