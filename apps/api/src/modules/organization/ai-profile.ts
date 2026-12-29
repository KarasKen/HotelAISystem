import { ErrorReasonCode } from "@hotel/domain";
import { PersistenceError } from "../../common/persistence/errors";

export const AI_GENDERS = ["female", "male", "other"] as const;

export type AiProfileInput = {
  age?: number | string | null;
  gender?: string | null;
  height_cm?: number | string | null;
  personality?: string | null;
  room_number?: string | null;
};

export type ParsedAiProfile = {
  age: number;
  gender: string;
  heightCm: number;
  personality: string;
};

function fail(message: string): never {
  throw new PersistenceError(ErrorReasonCode.VALIDATION_FAILED, message);
}

/** AI 人设（年龄 / 性别 / 身高 / 性格）必填校验；创建与编辑共用 */
export function parseAiProfile(input: AiProfileInput): ParsedAiProfile {
  const age = Number(input.age);
  if (input.age === null || input.age === undefined || input.age === "" || !Number.isInteger(age) || age < 1 || age > 120) {
    fail("请填写 AI 年龄（1–120 的整数）");
  }
  const gender = input.gender?.trim() ?? "";
  if (!(AI_GENDERS as readonly string[]).includes(gender)) {
    fail("请选择 AI 性别");
  }
  const heightCm = Number(input.height_cm);
  if (
    input.height_cm === null ||
    input.height_cm === undefined ||
    input.height_cm === "" ||
    !Number.isInteger(heightCm) ||
    heightCm < 50 ||
    heightCm > 250
  ) {
    fail("请填写 AI 身高（50–250 厘米的整数）");
  }
  const personality = input.personality?.trim() ?? "";
  if (personality.length < 1 || personality.length > 200) {
    fail("请填写 AI 性格（1–200 字）");
  }
  return { age, gender, heightCm, personality };
}

/** 客房 AI 房间号必填校验 */
export function parseRoomNumber(raw: string | null | undefined): string {
  const roomNumber = raw?.trim() ?? "";
  if (!roomNumber) fail("客房 AI 请填写房间号");
  if (roomNumber.length > 32) fail("房间号不能超过 32 个字符");
  return roomNumber;
}
