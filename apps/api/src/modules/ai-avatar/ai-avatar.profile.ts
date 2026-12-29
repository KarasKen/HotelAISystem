/**
 * 生成形象时的「缺项自动补全」与「角色设定文字」拼装。纯函数，不碰数据库和网络。
 *
 * 规则：
 * - 用户已经填的项一律原样保留；
 * - 没填的项：先从「形象描述」里找线索（如「25 岁」「女生」「165cm」），找不到再随机挑一个合理值；
 * - 房间号永远不在这里生成（调用方根本不会把它传进来）。
 */

export type AiKindId = "room" | "front_desk" | "broadcast";
export type GenderId = "female" | "male" | "other";

export type AvatarProfileInput = {
  age?: number | string | null;
  gender?: string | null;
  height_cm?: number | string | null;
  personality?: string | null;
};

export type CompletedProfile = {
  age: number;
  gender: GenderId;
  height_cm: number;
  personality: string;
};

export type FilledField = "age" | "gender" | "height_cm" | "personality";

const PERSONALITY_POOL = [
  "温柔耐心、笑容亲切、做事细致",
  "开朗热情、反应机灵、乐于助人",
  "沉稳可靠、说话清晰、让人安心",
  "活泼俏皮、爱笑、善于缓和气氛",
  "知性大方、礼貌周到、有条理",
  "细心体贴、安静温和、善于倾听",
];

const KIND_ROLE: Record<AiKindId, { label: string; outfit: string }> = {
  room: {
    label: "客房 AI 管家",
    outfit: "整洁得体的酒店客房管家制服（衬衫 + 马甲或西装外套，配领结或领巾；只画胸口以上），气质亲和",
  },
  front_desk: {
    label: "前台接待 AI",
    outfit: "正式利落的酒店前台制服（西装外套 + 衬衫，佩戴领带或丝巾；只画胸口以上），气质专业",
  },
  broadcast: {
    label: "播报 AI 主持",
    outfit: "端庄大方的主持人风格正装，色彩明亮，气质清朗（只画胸口以上）",
  },
};

const GENDER_LABEL: Record<GenderId, string> = {
  female: "女性",
  male: "男性",
  other: "中性气质",
};

function pick<T>(items: readonly T[], rand: () => number): T {
  return items[Math.min(items.length - 1, Math.floor(rand() * items.length))] as T;
}

function randInt(min: number, max: number, rand: () => number): number {
  return min + Math.floor(rand() * (max - min + 1));
}

function isBlank(value: unknown): boolean {
  return value === null || value === undefined || String(value).trim() === "";
}

/** 从自由描述里找性别线索；找不到返回 null */
export function inferGender(text: string): GenderId | null {
  if (!text) return null;
  if (/中性|不分性别|无性别/.test(text)) return "other";
  const female = /女|姑娘|少女|小姐姐|姐姐|妹妹|妈妈|奶奶|大小姐/.test(text);
  const male = /男|少年|小哥哥|哥哥|弟弟|先生|大叔|爷爷|绅士/.test(text);
  if (female && !male) return "female";
  if (male && !female) return "male";
  return null;
}

export function inferAge(text: string): number | null {
  const match = /(\d{1,3})\s*(?:岁|周岁|years?\s*old)/i.exec(text);
  if (!match) return null;
  const age = Number(match[1]);
  return Number.isInteger(age) && age >= 1 && age <= 120 ? age : null;
}

export function inferHeight(text: string): number | null {
  const match = /(\d{2,3})\s*(?:cm|CM|厘米|公分)/.exec(text);
  if (!match) return null;
  const height = Number(match[1]);
  return Number.isInteger(height) && height >= 50 && height <= 250 ? height : null;
}

/** 补全人设；返回补全后的完整人设，以及这次到底替用户填了哪几项 */
export function completeProfile(
  input: AvatarProfileInput,
  description: string,
  rand: () => number = Math.random,
): { profile: CompletedProfile; filled: FilledField[] } {
  const filled: FilledField[] = [];
  const text = description.trim();

  let gender: GenderId;
  const givenGender = input.gender?.trim();
  if (givenGender === "female" || givenGender === "male" || givenGender === "other") {
    gender = givenGender;
  } else {
    gender = inferGender(text) ?? (rand() < 0.5 ? "female" : "male");
    filled.push("gender");
  }

  let age: number;
  const givenAge = Number(input.age);
  if (!isBlank(input.age) && Number.isInteger(givenAge) && givenAge >= 1 && givenAge <= 120) {
    age = givenAge;
  } else {
    age = inferAge(text) ?? randInt(22, 35, rand);
    filled.push("age");
  }

  let heightCm: number;
  const givenHeight = Number(input.height_cm);
  if (
    !isBlank(input.height_cm) &&
    Number.isInteger(givenHeight) &&
    givenHeight >= 50 &&
    givenHeight <= 250
  ) {
    heightCm = givenHeight;
  } else {
    heightCm =
      inferHeight(text) ??
      (gender === "male"
        ? randInt(170, 182, rand)
        : gender === "female"
          ? randInt(158, 170, rand)
          : randInt(163, 176, rand));
    filled.push("height_cm");
  }

  let personality = input.personality?.trim() ?? "";
  if (!personality) {
    personality = pick(PERSONALITY_POOL, rand);
    filled.push("personality");
  } else if (personality.length > 200) {
    personality = personality.slice(0, 200);
  }

  return { profile: { age, gender, height_cm: heightCm, personality }, filled };
}

/** 角色设定文字（不含总规矩）。不含名字：名字不应出现在图里，免得模型把它画成文字 */
export function buildCharacterDescription(
  kind: AiKindId,
  profile: CompletedProfile,
  description: string,
): string {
  const role = KIND_ROLE[kind] ?? KIND_ROLE.room;
  const lines = [
    `身份：酒店${role.label}`,
    `性别：${GENDER_LABEL[profile.gender]}`,
    `年龄：${profile.age} 岁（外貌年龄与此相符）`,
    // 只画胸像，身高在画面里看不出来，所以不写进提示词（人设里仍保留身高）
    `性格气质（通过神态与表情体现，不要写成文字）：${profile.personality}`,
    `服装：${role.outfit}`,
  ];
  const extra = description.trim();
  if (extra) lines.push(`外观补充（发型、发色、五官、配饰等，服从总规矩）：${extra}`);
  return lines.join("\n");
}
