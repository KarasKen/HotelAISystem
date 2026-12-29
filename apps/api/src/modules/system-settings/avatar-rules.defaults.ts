/**
 * AI 账号「形象生成」总规矩（系统管理员可在后台改，这里是出厂默认）。
 *
 * 形象是「素材」不是「插画」：所有 AI 的形象要能直接放进同一套界面 / 数字人 / 动画里，
 * 所以画风、画布尺寸、人物在画布里的位置与占比必须完全统一，差异只来自人设本身（脸、发型、服装、体型）。
 *
 * 生成时的拼接顺序（见 composeAvatarPrompt）：总规矩 + 角色设定。规矩与角色设定冲突时，规矩优先。
 */

export const DEFAULT_AVATAR_STYLE_RULE = `【画风】日系二次元动漫角色设定风格。赛璐璐上色：干净清晰的线稿 + 2~3 级色块明暗，色彩明快通透。不要写实、不要厚涂、不要 3D 渲染、不要照片质感、不要水彩或油画笔触。所有角色必须是同一画风、同一线条粗细、同一上色精细度，看起来出自同一个美术团队。

【用途】这是 RPG / 视觉小说里「对话立绘」风格的角色胸像素材，会叠在聊天界面的右下角，下边缘贴着界面底部。所以只画胸像，不是全身像，也不是半身像。

【画布与构图（素材统一规格，不可偏离）】
1. 竖版画布，宽高比 3:4，所有角色使用同一尺寸的画布。
2. 画面里只有一个角色：正面，脸和双肩都正对镜头，不侧身、不扭头、不歪头，视线平视镜头。
3. 胸像构图：只画头部、颈部、双肩和胸口。画面下边缘把身体截断在胸口下方（约锁骨到胸口之间再往下一点），不要出现腰、手臂以下和手。
4. 水平居中；头顶（含发型最高点）距画布上边缘约 5%；头部（头顶到下巴）约占画布高度的 50%；双肩总宽约占画布宽度的 75%，肩膀和头发都不能碰到画布左右边缘，左右各留出至少 8% 的空白。无论角色是谁，头部大小和位置都按这个比例铺，差异只通过脸型、发型、五官、服装来体现。
5. 平视镜头，无透视夸张，不要俯拍、仰拍、鱼眼或广角变形。

【姿态与表情】自然放松的肩膀，表情温和，嘴角带轻微笑意，符合酒店服务形象，不要夸张表情、不要张大嘴，不要出现手。

【背景与光照】纯白色背景（#FFFFFF），没有渐变、没有地面线、没有投影、没有环境、没有任何装饰元素。人物最外圈必须有清晰连续的深色轮廓线（白色的衣服、浅色的头发也要有轮廓线），使人物与白色背景能清楚分开，方便程序抠图。光线为均匀柔和的正面平光，不要强烈的逆光、侧光、轮廓光或戏剧化光影。

【服装与配饰】服装整洁得体，符合酒店服务人员的身份，只需画出胸口以上能看到的部分（领口、领带、肩线、胸牌等），具体款式、颜色按角色设定来定。

【严禁出现】任何文字、字幕、水印、签名、logo、边框、对话框；多个角色；多视角拼图或分镜；全身像、半身像、手、腰部；多余的肢体；畸形的五官；模糊、噪点、低分辨率。

【优先级】角色设定只决定"这个人长什么样、穿什么"。如果角色设定里的描述与以上画风、构图、姿态、背景要求冲突（例如要求全身、坐着、侧身、复杂背景），一律以以上规矩为准，冲突的部分直接忽略。`;

export const DEFAULT_AVATAR_TURNAROUND_RULE = `【三视图中间稿（仅用于锁定角色设计，不是最终素材）】
在同一张横版画布内，从左到右并排三个视角：正面、侧面（面朝画面右侧）、背面，均为胸像。三个视角必须是同一个角色、同一比例：头顶在同一条水平线上，发型、发色、五官、服装款式、配色和配饰细节完全一致。纯白背景，不要地面线和投影，三个视角之间留出均匀间隔，不重叠、不裁切。画风沿用上面的总规矩（日系二次元、赛璐璐上色、均匀平光）。
最终交付的素材只取"正面"这一张：必须再按总规矩的画布与构图要求，重新输出单人、正面、居中的竖版胸像。`;

/** 竖版 3:4，和总规矩里的画布要求一致 */
export const DEFAULT_AVATAR_CANVAS = { width: 1152, height: 1536 } as const;

export const AVATAR_RULE_LIMITS = {
  textMin: 20,
  textMax: 4000,
  sizeMin: 512,
  sizeMax: 4096,
} as const;

export type AvatarRules = {
  /** 总规矩：二次元画风 + 统一画布与构图（每次生成都会放在提示词最前面） */
  style_rule: string;
  /** 三视图中间稿的补充规矩 */
  turnaround_rule: string;
  /** 最终正面素材的画布像素（宽 × 高） */
  canvas_width: number;
  canvas_height: number;
};

export const DEFAULT_AVATAR_RULES: AvatarRules = {
  style_rule: DEFAULT_AVATAR_STYLE_RULE,
  turnaround_rule: DEFAULT_AVATAR_TURNAROUND_RULE,
  canvas_width: DEFAULT_AVATAR_CANVAS.width,
  canvas_height: DEFAULT_AVATAR_CANVAS.height,
};

/**
 * 拼出最终发给生图模型的提示词：总规矩在前，角色设定在后。
 * kind=turnaround 时额外追加三视图补充规矩。
 */
export function composeAvatarPrompt(
  rules: AvatarRules,
  characterDescription: string,
  kind: "front" | "turnaround" = "front",
): string {
  const parts = [rules.style_rule.trim()];
  if (kind === "turnaround") parts.push(rules.turnaround_rule.trim());
  parts.push(`【角色设定】\n${characterDescription.trim()}`);
  return parts.join("\n\n");
}
