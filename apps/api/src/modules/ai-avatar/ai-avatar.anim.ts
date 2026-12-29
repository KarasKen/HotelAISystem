import sharp from "sharp";
import { removeWhiteBackground } from "./ai-avatar.image";

/**
 * 形象动画后处理（纯图像）：
 * 生图模型给出白底关键帧 → 去白底 → 压成带透明通道的循环动画 WebP。
 * GIF 只有 1-bit 透明，柔边会露白，所以不用 GIF。
 */

export const ANIM_MIME = "image/webp";
/** 对客立绘显示尺寸大约这一档，再大也浪费 */
export const ANIM_HEIGHT = 576;
export const ANIM_WIDTH = 432;

export type AnimKind = "idle" | "speaking";

export type KeyframeSpec = {
  prompt: string;
};

/** 待机：半闭眼、闭眼。首尾用原立绘，循环时眨眼一次。 */
export const IDLE_KEYFRAMES: KeyframeSpec[] = [
  {
    prompt:
      "保持与参考图完全相同的角色、构图、服装、发型、五官比例、光线和纯白色背景。只把双眼改成半闭，像眨眼的中间帧。头部位置、身体和嘴巴都不要动，不要转头，不要张嘴。正面胸像立绘。",
  },
  {
    prompt:
      "保持与参考图完全相同的角色、构图、服装、发型、五官比例、光线和纯白色背景。只把双眼完全闭上，像眨眼闭眼的那一帧。头部位置、身体和嘴巴都不要动，不要转头，不要张嘴。正面胸像立绘。",
  },
];

/** 说话：微张、张开。首尾用原立绘，循环时嘴巴开合。 */
export const SPEAKING_KEYFRAMES: KeyframeSpec[] = [
  {
    prompt:
      "保持与参考图完全相同的角色、构图、服装、发型、五官比例、光线和纯白色背景。只把嘴巴改成微微张开，像正在说话。眼睛保持睁开，头部位置和身体都不要动，不要转头。正面胸像立绘。",
  },
  {
    prompt:
      "保持与参考图完全相同的角色、构图、服装、发型、五官比例、光线和纯白色背景。只把嘴巴再张开一些，像说话时的口型。不要夸张大笑，眼睛保持睁开，头部位置和身体都不要动，不要转头。正面胸像立绘。",
  },
];

export function animCanvas(srcWidth: number | null, srcHeight: number | null): { width: number; height: number } {
  const srcH = srcHeight && srcHeight > 0 ? srcHeight : ANIM_HEIGHT;
  const height = Math.min(ANIM_HEIGHT, srcH);
  const width = Math.max(1, Math.round(height * ((srcWidth && srcHeight ? srcWidth / srcHeight : 0.75) || 0.75)));
  return { width, height };
}

/** 透明立绘铺白底，给不认透明通道的生图模型当参考图 */
export async function flattenOnWhite(png: Buffer): Promise<Buffer> {
  return sharp(png).flatten({ background: "#ffffff" }).png().toBuffer();
}

/** 把生成帧缩到动画画布、去白底，输出透明 PNG */
export async function matteAnimFrame(source: Buffer, width: number, height: number): Promise<Buffer> {
  const { data, info } = await sharp(source)
    .ensureAlpha()
    .resize(width, height, { fit: "fill", kernel: "lanczos3" })
    .raw()
    .toBuffer({ resolveWithObject: true });
  const px = Buffer.from(data);
  removeWhiteBackground(px, info.width, info.height);
  return sharp(px, { raw: { width: info.width, height: info.height, channels: 4 } })
    .png()
    .toBuffer();
}

/** 原立绘缩到动画画布（已经是透明底，不再抠一次） */
export async function resizePortraitFrame(portrait: Buffer, width: number, height: number): Promise<Buffer> {
  return sharp(portrait)
    .ensureAlpha()
    .resize(width, height, { fit: "fill", kernel: "lanczos3" })
    .png()
    .toBuffer();
}

/**
 * 多帧透明 PNG → 循环动画 WebP（保留 8-bit alpha）。
 * loop=0 表示一直循环。
 */
export async function encodeAnimWebp(
  frames: Buffer[],
  delays: number[],
  width: number,
  height: number,
): Promise<Buffer> {
  if (frames.length < 2) {
    throw new Error("animation needs at least 2 frames");
  }
  const raws: Buffer[] = [];
  for (const frame of frames) {
    raws.push(
      await sharp(frame)
        .ensureAlpha()
        .resize(width, height, { fit: "fill" })
        .raw()
        .toBuffer(),
    );
  }
  return sharp(Buffer.concat(raws), {
    raw: { width, height: height * raws.length, channels: 4, pageHeight: height },
  })
    .webp({ loop: 0, delay: delays, quality: 68, alphaQuality: 78, effort: 4 })
    .toBuffer();
}

export function idleTimeline(rest: Buffer, half: Buffer, closed: Buffer): { frames: Buffer[]; delays: number[] } {
  return {
    frames: [rest, rest, half, closed, half, rest],
    delays: [1000, 780, 70, 90, 70, 1180],
  };
}

export function speakingTimeline(
  rest: Buffer,
  half: Buffer,
  open: Buffer,
): { frames: Buffer[]; delays: number[] } {
  return {
    frames: [rest, half, open, half, rest],
    delays: [90, 90, 90, 90, 90],
  };
}
