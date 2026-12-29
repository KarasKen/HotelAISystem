import { createRequire } from "node:module";
import { PrismaClient } from "@prisma/client";

const require = createRequire(import.meta.url);
async function hashPassword(password) {
  try {
    const native = require("@node-rs/bcrypt");
    return await native.hash(password, { cost: 12 });
  } catch {
    const bcryptjs = require("bcryptjs");
    return await bcryptjs.hash(password, 12);
  }
}

const prisma = new PrismaClient();
const loginName = "cpqinan@qq.com";
const password = "cpqinan1113";
const displayName = "平台管理员";

async function main() {
  const passwordHash = await hashPassword(password);
  const anchor = await prisma.account.findFirst({
    where: { role: "system_admin" },
    orderBy: { createdAt: "asc" },
  });
  if (!anchor) {
    throw new Error("没有可用的 system_admin 锚点账号，无法写入平台管理员。");
  }

  const existing = await prisma.account.findFirst({
    where: {
      loginName,
      role: { in: ["system_admin", "ops_admin", "sub_ops_admin", "hotel_owner"] },
    },
  });

  if (existing) {
    await prisma.account.update({
      where: { id: existing.id },
      data: {
        role: "system_admin",
        displayName,
        passwordHash,
        status: "active",
        capabilities: ["view_audit", "manage_accounts"],
      },
    });
    console.log(`updated ${loginName}`);
    return;
  }

  await prisma.account.create({
    data: {
      hotelOwnerId: anchor.hotelOwnerId,
      role: "system_admin",
      displayName,
      loginName,
      passwordHash,
      status: "active",
      capabilities: ["view_audit", "manage_accounts"],
    },
  });
  console.log(`created ${loginName}`);
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
