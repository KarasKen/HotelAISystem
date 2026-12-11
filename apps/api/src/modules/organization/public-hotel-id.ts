import { randomBytes } from "node:crypto";
import type { PrismaClient } from "@prisma/client";

const ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789";

export function generatePublicHotelId(): string {
  const bytes = randomBytes(8);
  let id = "h";
  for (let index = 0; index < 7; index += 1) {
    id += ALPHABET[bytes[index]! % ALPHABET.length];
  }
  return id;
}

export function isPublicHotelIdConflict(err: unknown): boolean {
  if (typeof err !== "object" || !err || !("code" in err) || (err as { code?: string }).code !== "P2002") {
    return false;
  }
  const target = (err as { meta?: { target?: unknown } }).meta?.target;
  const text = Array.isArray(target) ? target.join(",") : String(target ?? "");
  return text.includes("public_hotel_id") || text.includes("publicHotelId");
}

type HotelIdStore = {
  hotel: {
    findUnique: PrismaClient["hotel"]["findUnique"];
    findFirst: PrismaClient["hotel"]["findFirst"];
    updateMany: PrismaClient["hotel"]["updateMany"];
  };
};

export async function ensurePublicHotelId(prisma: HotelIdStore, hotelId: string): Promise<string> {
  const current = await prisma.hotel.findUnique({ where: { id: hotelId } });
  if (current?.publicHotelId) return current.publicHotelId;

  for (let attempt = 0; attempt < 12; attempt += 1) {
    const candidate = generatePublicHotelId();
    const taken = await prisma.hotel.findFirst({ where: { publicHotelId: candidate } });
    if (taken) continue;
    try {
      await prisma.hotel.updateMany({
        where: { id: hotelId, publicHotelId: null },
        data: { publicHotelId: candidate },
      });
    } catch (err) {
      if (isPublicHotelIdConflict(err)) continue;
      throw err;
    }
    const fresh = await prisma.hotel.findUnique({ where: { id: hotelId } });
    if (fresh?.publicHotelId) return fresh.publicHotelId;
  }
  throw new Error("无法分配酒店 ID");
}
