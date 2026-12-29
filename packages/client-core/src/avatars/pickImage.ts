import { t } from "../i18n";

/** 网页端选图：弹出文件选择，缩到最长边 maxSide 以内，返回 JPEG dataURL；取消返回 null。非网页环境直接抛错 */
export function pickImageAsDataUrl(maxSide = 512): Promise<string | null> {
  return new Promise((resolve, reject) => {
    if (typeof document === "undefined") {
      reject(new Error(t("手机原生端暂不支持选择图片，请用网页版或 App 网页版上传头像")));
      return;
    }
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "image/png,image/jpeg,image/webp";
    input.style.display = "none";
    let settled = false;
    const done = (value: string | null, error?: Error) => {
      if (settled) return;
      settled = true;
      input.remove();
      if (error) reject(error);
      else resolve(value);
    };
    input.addEventListener("cancel", () => done(null));
    input.addEventListener("change", () => {
      const file = input.files?.[0];
      if (!file) return done(null);
      const reader = new FileReader();
      reader.onerror = () => done(null, new Error(t("读取图片失败")));
      reader.onload = () => {
        const img = new Image();
        img.onerror = () => done(null, new Error(t("这张图片无法识别，请换一张")));
        img.onload = () => {
          const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
          const canvas = document.createElement("canvas");
          canvas.width = Math.max(1, Math.round(img.width * scale));
          canvas.height = Math.max(1, Math.round(img.height * scale));
          const ctx = canvas.getContext("2d");
          if (!ctx) return done(null, new Error(t("当前浏览器不支持处理图片")));
          ctx.fillStyle = "#ffffff";
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          done(canvas.toDataURL("image/jpeg", 0.9));
        };
        img.src = String(reader.result);
      };
      reader.readAsDataURL(file);
    });
    document.body.appendChild(input);
    input.click();
  });
}
