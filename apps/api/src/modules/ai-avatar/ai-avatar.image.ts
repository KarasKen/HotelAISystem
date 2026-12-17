import sharp from "sharp";

/**
 * 形象图后处理（纯图像，不碰数据库和网络）：
 * 1. 去白底：总规矩要求纯白背景 + 清晰外轮廓线，所以从画面「上 / 左 / 右」边缘向内泛洪，
 *    把与边缘相连的近白像素变透明。下边缘不当起点——胸像在下边缘被截断，那里可能是白衬衫。
 * 2. 边缘柔化：紧贴背景的一圈像素半透明，避免锯齿和白边。
 * 3. 头像：按总规矩的构图（头顶约 5%、头高约 50%、居中）从胸像里裁出正方形头像。
 */

/** 三个通道都不低于它才算「白」 */
const WHITE_MIN = 232;
const ICON_SIZE = 256;

export type ProcessedAvatar = {
  portrait: Buffer;
  icon: Buffer;
  width: number;
  height: number;
};

function isWhite(px: Buffer, i: number): boolean {
  return (px[i] as number) >= WHITE_MIN && (px[i + 1] as number) >= WHITE_MIN && (px[i + 2] as number) >= WHITE_MIN;
}

/** 把与上 / 左 / 右边缘相连的近白区域的 alpha 置 0，并柔化边缘；返回透明区域的掩码 */
export function removeWhiteBackground(px: Buffer, width: number, height: number): Uint8Array {
  const total = width * height;
  const bg = new Uint8Array(total);
  const stack = new Int32Array(total);
  let top = 0;
  const seed = (x: number, y: number) => {
    const p = y * width + x;
    if (bg[p] || !isWhite(px, p * 4)) return;
    bg[p] = 1;
    stack[top++] = p;
  };
  for (let x = 0; x < width; x += 1) seed(x, 0);
  // 左 / 右边缘不取最后一行，下边缘完全不当起点
  for (let y = 0; y < height - 1; y += 1) {
    seed(0, y);
    seed(width - 1, y);
  }
  while (top > 0) {
    const p = stack[--top] as number;
    const x = p % width;
    const y = (p - x) / width;
    if (x > 0) seed(x - 1, y);
    if (x < width - 1) seed(x + 1, y);
    if (y > 0) seed(x, y - 1);
    if (y < height - 1) seed(x, y + 1);
  }
  // 先柔化（要看完整的 bg 掩码），再统一写入 alpha
  const alpha = new Uint8Array(total).fill(255);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const p = y * width + x;
      if (bg[p]) {
        alpha[p] = 0;
        continue;
      }
      const touchesBg =
        (x > 0 && bg[p - 1]) ||
        (x < width - 1 && bg[p + 1]) ||
        (y > 0 && bg[p - width]) ||
        (y < height - 1 && bg[p + width]);
      if (touchesBg) {
        // 越白的边缘像素越透明
        const i = p * 4;
        const minChannel = Math.min(px[i] as number, px[i + 1] as number, px[i + 2] as number);
        alpha[p] = minChannel >= 200 ? 90 : minChannel >= 150 ? 170 : 230;
      }
    }
  }
  for (let p = 0; p < total; p += 1) px[p * 4 + 3] = alpha[p] as number;
  return bg;
}

/** 透明包围盒与上半身的水平重心 */
function measure(px: Buffer, width: number, height: number) {
  let minX = width;
  let maxX = -1;
  let minY = height;
  let maxY = -1;
  let sumX = 0;
  let count = 0;
  const headLimit = Math.floor(height * 0.5);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if ((px[(y * width + x) * 4 + 3] as number) < 128) continue;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      if (y < headLimit) {
        sumX += x;
        count += 1;
      }
    }
  }
  if (maxX < 0) return null;
  return { minX, maxX, minY, maxY, centerX: count > 0 ? sumX / count : (minX + maxX) / 2 };
}

/** 全身像（旧版规矩生成的）里，头部大约是身高的 1/6.5 */
const FULL_BODY_HEADS = 6.5;

/**
 * 旧版全身像 → 胸像：按人物包围盒估出头高，截取「头顶到胸口」那一段，补成 3:4。
 * 新规矩生成的胸像下边缘贴着画布底部，不会走到这里。
 */
async function cropFullBodyToBust(
  px: Buffer,
  width: number,
  height: number,
  box: NonNullable<ReturnType<typeof measure>>,
) {
  const headH = (box.maxY - box.minY + 1) / FULL_BODY_HEADS;
  const cropH = Math.min(height, Math.round(headH * 2.3));
  const cropW = Math.min(width, Math.round(cropH * 0.75));
  const top = Math.max(0, Math.min(height - cropH, Math.round(box.minY - headH * 0.12)));
  const left = Math.max(0, Math.min(width - cropW, Math.round(box.centerX - cropW / 2)));
  const { data, info } = await sharp(px, { raw: { width, height, channels: 4 } })
    .extract({ left, top, width: cropW, height: cropH })
    .resize(768, 1024, { fit: "fill", kernel: "lanczos3" })
    .raw()
    .toBuffer({ resolveWithObject: true });
  return { px: Buffer.from(data), width: info.width, height: info.height };
}

export async function processAvatarImage(source: Buffer): Promise<ProcessedAvatar> {
  const { data, info } = await sharp(source)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  let width = info.width;
  let height = info.height;
  let px = Buffer.from(data);
  removeWhiteBackground(px, width, height);
  let box = measure(px, width, height);

  // 全身像：人物没有被底边截断，而且整体瘦高（胸像的包围盒宽高比在 0.6 左右，全身像在 0.4 上下）
  if (box && box.maxY < height * 0.995 && (box.maxX - box.minX + 1) / (box.maxY - box.minY + 1) < 0.55) {
    const bust = await cropFullBodyToBust(px, width, height, box);
    px = bust.px;
    width = bust.width;
    height = bust.height;
    box = measure(px, width, height);
  }

  const portrait = await sharp(px, { raw: { width, height, channels: 4 } })
    .png({ compressionLevel: 9 })
    .toBuffer();

  // 头像：以头部为中心的正方形。头部约占画布高度 50%，边长取 56% 画布高，留一点肩部
  const side = Math.min(width, Math.round(height * 0.56));
  const top = Math.max(0, Math.min(height - side, (box?.minY ?? Math.round(height * 0.05)) - Math.round(height * 0.02)));
  const centerX = box?.centerX ?? width / 2;
  const left = Math.max(0, Math.min(width - side, Math.round(centerX - side / 2)));
  const icon = await sharp(portrait)
    .extract({ left, top, width: side, height: Math.min(side, height - top) })
    .resize(ICON_SIZE, ICON_SIZE, { fit: "cover", position: "top" })
    .png({ compressionLevel: 9 })
    .toBuffer();

  return { portrait, icon, width, height };
}
/** 真人上传的头像：自动旋正（EXIF）、居中裁成正方形、缩到 256×256 的 PNG。非图片会抛错 */
export async function makeUploadedIcon(source: Buffer): Promise<Buffer> {
  return sharp(source, { failOn: "error", limitInputPixels: 40_000_000 })
    .rotate()
    .resize(256, 256, { fit: "cover", position: "centre" })
    .png()
    .toBuffer();
}
