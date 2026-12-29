import { createHash, randomInt } from "node:crypto";
import { Injectable, Logger } from "@nestjs/common";
import { verificationSendSchema, parseContract } from "@hotel/contracts";
import { ErrorReasonCode } from "@hotel/domain";
import { PersistenceError } from "../../common/persistence/errors";
import { PrismaService } from "../../prisma/prisma.service";
import { normalizeEmail, normalizePhone } from "./contact";

const CODE_TTL_MS = 10 * 60 * 1000;
const RESEND_MS = 60 * 1000;
const MAX_ATTEMPTS = 5;

@Injectable()
export class VerificationService {
  private readonly logger = new Logger(VerificationService.name);

  constructor(private readonly prisma: PrismaService) {}

  async send(raw: unknown) {
    const input = parseContract(verificationSendSchema, raw, "验证码请求不完整");
    const target = input.channel === "email" ? normalizeEmail(input.target) : normalizePhone(input.target);
    const latest = await this.prisma.verificationChallenge.findFirst({
      where: { channel: input.channel, target, purpose: input.purpose, consumedAt: null },
      orderBy: { createdAt: "desc" },
    });
    if (latest && Date.now() - latest.createdAt.getTime() < RESEND_MS) {
      throw new PersistenceError(ErrorReasonCode.RATE_LIMITED, "验证码发送太频繁，请稍后再试");
    }

    const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
    await this.prisma.verificationChallenge.create({
      data: {
        channel: input.channel,
        target,
        purpose: input.purpose,
        codeHash: hashCode(code),
        expiresAt: new Date(Date.now() + CODE_TTL_MS),
      },
    });
    await this.deliver(input.channel, target, code, input.purpose);
    return { ok: true, expires_in: CODE_TTL_MS / 1000 };
  }

  async consume(channel: "email" | "sms", targetRaw: string, purpose: string, code: string) {
    const target = await this.assertCode(channel, targetRaw, purpose, code);
    const row = await this.prisma.verificationChallenge.findFirst({
      where: { channel, target, purpose, consumedAt: null },
      orderBy: { createdAt: "desc" },
    });
    if (row) {
      await this.prisma.verificationChallenge.update({
        where: { id: row.id },
        data: { consumedAt: new Date() },
      });
    }
    return target;
  }

  /** 只校验、不作废。注册要两项都对了再一起作废。 */
  async assertCode(channel: "email" | "sms", targetRaw: string, purpose: string, code: string) {
    const target = channel === "email" ? normalizeEmail(targetRaw) : normalizePhone(targetRaw);
    const row = await this.prisma.verificationChallenge.findFirst({
      where: { channel, target, purpose, consumedAt: null },
      orderBy: { createdAt: "desc" },
    });
    if (!row || row.expiresAt.getTime() < Date.now()) {
      throw new PersistenceError(ErrorReasonCode.VALIDATION_FAILED, "验证码无效或已过期");
    }
    if (row.attempts >= MAX_ATTEMPTS) {
      throw new PersistenceError(ErrorReasonCode.RATE_LIMITED, "验证码错误次数过多，请重新获取");
    }
    if (row.codeHash !== hashCode(code.trim())) {
      await this.prisma.verificationChallenge.update({
        where: { id: row.id },
        data: { attempts: { increment: 1 } },
      });
      throw new PersistenceError(ErrorReasonCode.VALIDATION_FAILED, "验证码不正确");
    }
    return target;
  }

  private async deliver(channel: "email" | "sms", target: string, code: string, purpose: string) {
    const emailReady = Boolean(process.env.SMTP_URL || process.env.EMAIL_PROVIDER);
    const smsReady = Boolean(process.env.SMS_PROVIDER);
    const mock = process.env.NODE_ENV !== "production" || process.env.VERIFY_MOCK === "1";
    if (channel === "email" && !emailReady && !mock) {
      throw new PersistenceError(ErrorReasonCode.DEPENDENCY_UNAVAILABLE, "邮箱验证通道尚未接通");
    }
    if (channel === "sms" && !smsReady && !mock) {
      throw new PersistenceError(ErrorReasonCode.DEPENDENCY_UNAVAILABLE, "短信验证通道尚未接通");
    }
    // 真实邮件/短信通道接通前，开发环境把验证码写进服务日志，方便联调。不回传给客户端。
    this.logger.log(`[verify] channel=${channel} purpose=${purpose} target=${maskTarget(channel, target)} code=${code}`);
  }
}

function hashCode(code: string) {
  return createHash("sha256").update(code).digest("hex");
}

function maskTarget(channel: "email" | "sms", target: string) {
  if (channel === "email") {
    const [name, domain] = target.split("@");
    return `${(name ?? "").slice(0, 2)}***@${domain ?? ""}`;
  }
  return `${target.slice(0, 4)}****${target.slice(-2)}`;
}
