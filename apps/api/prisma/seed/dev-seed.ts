/**
 * Local development seed — fictional data only (C040).
 * Run: pnpm --filter @hotel/api prisma:seed
 */
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { config as loadDotenv } from "dotenv";
import { hash } from "bcryptjs";
import { PrismaClient, type Prisma } from "@prisma/client";

loadDotenv({ path: resolve(process.cwd(), "../../.env") });
loadDotenv({ path: resolve(process.cwd(), ".env") });

const prisma = new PrismaClient();

async function passwordHash(pw: string) {
  return hash(pw, 12);
}

function codeHash(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

async function ensureDemoBilling(hotelOwnerId: string, hotelId: string, loginName: string, createdById: string) {
  await prisma.hotelBilling.upsert({
    where: { hotelOwnerId },
    create: {
      hotelOwnerId,
      hotelId,
      plan: "subscription",
      status: "inactive",
      includedTokens: 1_000_000,
      subscriptionFeeCents: 9900,
    },
    update: {},
  });
  await prisma.billingTestWhitelist.upsert({
    where: { hotelOwnerId },
    create: {
      hotelOwnerId,
      loginName,
      note: "本地演示酒店，免绑卡与扣款校验",
      createdById,
    },
    update: { loginName },
  });
}

const BUILTIN_SERVICES = [
  {
    code: "delivery",
    displayName: "客房送物",
    rules: {
      required_params: [
        { key: "item", label: "物品", type: "string" },
        { key: "quantity", label: "数量", type: "number", unit: "份" },
      ],
      confirm_strategy: "guest_confirm",
      sla: { accept_minutes: 5, complete_minutes: 20 },
    },
  },
  {
    code: "cleaning",
    displayName: "客房清扫",
    rules: {
      required_params: [{ key: "preferred_time", label: "希望时间", type: "string" }],
      confirm_strategy: "guest_confirm",
    },
  },
  {
    code: "dining",
    displayName: "餐饮送餐",
    rules: {
      required_params: [{ key: "dish", label: "菜品", type: "string" }],
      confirm_strategy: "guest_confirm",
    },
  },
  {
    code: "repair",
    displayName: "维修报修",
    rules: {
      required_params: [{ key: "symptom", label: "故障现象", type: "string" }],
      confirm_strategy: "guest_confirm",
    },
  },
  {
    code: "question",
    displayName: "酒店咨询",
    rules: { required_params: [], confirm_strategy: "none" },
  },
  {
    code: "guest_service",
    displayName: "客人服务需求",
    rules: {
      required_params: [{ key: "guest_text", label: "客人原话", type: "string" }],
      confirm_strategy: "none",
      sla: { accept_minutes: 5, complete_minutes: 30 },
    },
  },
] as const;

async function ensureBuiltinServices(hotelId: string) {
  const hotel = await prisma.hotel.findUnique({ where: { id: hotelId } });
  if (!hotel) return;
  const branch = await prisma.hotelBranch.findFirst({
    where: { hotelId },
    orderBy: { createdAt: "asc" },
  });
  if (!branch) return;
  let dept = await prisma.department.findFirst({
    where: { hotelId, branchId: branch.id, status: "active" },
  });
  if (!dept) {
    dept = await prisma.department.create({
      data: {
        hotelOwnerId: hotel.hotelOwnerId,
        hotelId,
        branchId: branch.id,
        displayName: "客房服务",
        code: "room_service",
        status: "active",
      },
    });
  }
  for (const def of BUILTIN_SERVICES) {
    const published = await prisma.serviceItem.findFirst({
      where: { hotelId, code: def.code, status: "published" },
    });
    if (published) continue;
    await prisma.serviceItem.create({
      data: {
        hotelOwnerId: hotel.hotelOwnerId,
        hotelId,
        branchId: null,
        code: def.code,
        displayName: def.displayName,
        departmentId: dept.id,
        rules: def.rules as unknown as Prisma.InputJsonValue,
        status: "published",
      },
    });
  }
}

async function main() {
  const existing = await prisma.account.findFirst({ where: { loginName: "owner.ada" } });
  if (existing?.hotelId) {
    await prisma.hotel.update({
      where: { id: existing.hotelId },
      data: { publicHotelId: "demohotel" },
    });
  }
  if (existing) {
    const demo = [
      ["owner.ada", "demo-owner"],
      ["admin.alice", "demo-admin"],
      ["admin.bob", "demo-admin"],
      ["staff.a", "demo-staff"],
      ["staff.b", "demo-staff"],
      ["sys.admin", "demo-sys"],
      ["ops.admin", "demo-ops"],
      ["ops.sub", "demo-ops"],
      ["ai.a", "demo-ai"],
      ["ai.b", "demo-ai"],
    ] as const;
    for (const [loginName, password] of demo) {
      await prisma.account.updateMany({
        where: { loginName },
        data: { passwordHash: await passwordHash(password) },
      });
    }
    const demoCode = await prisma.stayBindingCode.findFirst({
      where: { codeHash: codeHash("DEMO01") },
    });
    if (demoCode) {
      await prisma.stayBindingCode.update({
        where: { id: demoCode.id },
        data: {
          consumedAt: null,
          revokedAt: null,
          expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
        },
      });
    }
    if (existing.hotelId) {
      await ensureBuiltinServices(existing.hotelId);
      await ensureDemoBilling(existing.hotelOwnerId, existing.hotelId, existing.loginName ?? "owner.ada", existing.id);
    }
    console.log("seed accounts already exist; demo password hashes, guest code, services refreshed");
    return;
  }

  const owner = await prisma.hotelOwner.create({
    data: { displayName: "Demo Hotel Group", status: "active" },
  });
  const hotel = await prisma.hotel.create({
    data: {
      hotelOwnerId: owner.id,
      displayName: "Demo City Hotel",
      publicHotelId: "demohotel",
      status: "active",
    },
  });
  const branchA = await prisma.hotelBranch.create({
    data: {
      hotelOwnerId: owner.id,
      hotelId: hotel.id,
      displayName: "Downtown Branch",
      status: "active",
    },
  });
  const branchB = await prisma.hotelBranch.create({
    data: {
      hotelOwnerId: owner.id,
      hotelId: hotel.id,
      displayName: "Airport Branch",
      status: "active",
    },
  });

  await prisma.account.create({
    data: {
      hotelOwnerId: owner.id,
      role: "system_admin",
      displayName: "System Admin",
      loginName: "sys.admin",
      passwordHash: await passwordHash("demo-sys"),
      status: "active",
      capabilities: ["view_audit"],
    },
  });
  await prisma.account.create({
    data: {
      hotelOwnerId: owner.id,
      role: "ops_admin",
      displayName: "Ops Admin",
      loginName: "ops.admin",
      passwordHash: await passwordHash("demo-ops"),
      status: "active",
    },
  });
  await prisma.account.create({
    data: {
      hotelOwnerId: owner.id,
      role: "sub_ops_admin",
      displayName: "Sub Ops",
      loginName: "ops.sub",
      passwordHash: await passwordHash("demo-ops"),
      status: "active",
    },
  });

  await prisma.account.create({
    data: {
      hotelOwnerId: owner.id,
      hotelId: hotel.id,
      role: "hotel_owner",
      displayName: "Owner Ada",
      loginName: "owner.ada",
      passwordHash: await passwordHash("demo-owner"),
      status: "active",
      capabilities: ["view_points", "view_balance"],
    },
  });

  const adminA = await prisma.account.create({
    data: {
      hotelOwnerId: owner.id,
      hotelId: hotel.id,
      branchId: branchA.id,
      role: "branch_admin",
      displayName: "Admin Alice",
      loginName: "admin.alice",
      passwordHash: await passwordHash("demo-admin"),
      status: "active",
    },
  });
  const adminB = await prisma.account.create({
    data: {
      hotelOwnerId: owner.id,
      hotelId: hotel.id,
      branchId: branchB.id,
      role: "branch_admin",
      displayName: "Admin Bob",
      loginName: "admin.bob",
      passwordHash: await passwordHash("demo-admin"),
      status: "active",
    },
  });

  let demoRoomId = "";
  let demoBranchId = branchA.id;

  for (const [admin, branch, suffix] of [
    [adminA, branchA, "A"],
    [adminB, branchB, "B"],
  ] as const) {
    const dept = await prisma.department.create({
      data: {
        hotelOwnerId: owner.id,
        hotelId: hotel.id,
        branchId: branch.id,
        displayName: `Housekeeping ${suffix}`,
        code: `hk_${suffix.toLowerCase()}`,
      },
    });
    const staff = await prisma.account.create({
      data: {
        hotelOwnerId: owner.id,
        hotelId: hotel.id,
        branchId: branch.id,
        role: "staff",
        displayName: `Staff ${suffix}`,
        loginName: `staff.${suffix.toLowerCase()}`,
        passwordHash: await passwordHash("demo-staff"),
        createdByAdminId: admin.id,
        departmentId: dept.id,
        status: "active",
      },
    });
    const aiAccount = await prisma.account.create({
      data: {
        hotelOwnerId: owner.id,
        hotelId: hotel.id,
        branchId: branch.id,
        role: "ai",
        displayName: `Room AI ${suffix}`,
        loginName: `ai.${suffix.toLowerCase()}`,
        passwordHash: await passwordHash("demo-ai"),
        createdByAdminId: admin.id,
        status: "active",
      },
    });
    const ai = await prisma.aIInstance.create({
      data: {
        hotelOwnerId: owner.id,
        hotelId: hotel.id,
        branchId: branch.id,
        displayName: `Room AI ${suffix}`,
        createdByAdminId: admin.id,
        status: "active",
      },
    });
    await prisma.contact.create({
      data: {
        hotelOwnerId: owner.id,
        hotelId: hotel.id,
        branchId: branch.id,
        displayName: ai.displayName,
        aiInstanceId: ai.id,
        role: "ai",
        createdByAdminId: admin.id,
      },
    });
    await prisma.contact.create({
      data: {
        hotelOwnerId: owner.id,
        hotelId: hotel.id,
        branchId: branch.id,
        displayName: staff.displayName,
        accountId: staff.id,
        role: "staff",
        createdByAdminId: admin.id,
      },
    });
    await prisma.contact.create({
      data: {
        hotelOwnerId: owner.id,
        hotelId: hotel.id,
        branchId: branch.id,
        displayName: aiAccount.displayName,
        accountId: aiAccount.id,
        role: "ai",
        createdByAdminId: admin.id,
      },
    });
    const room = await prisma.room.create({
      data: {
        hotelOwnerId: owner.id,
        hotelId: hotel.id,
        branchId: branch.id,
        displayName: `Room ${suffix}-101`,
        roomNumber: `${suffix}101`,
      },
    });
    if (suffix === "A") {
      demoRoomId = room.id;
      demoBranchId = branch.id;
    }
    await prisma.padDevice.create({
      data: {
        hotelOwnerId: owner.id,
        hotelId: hotel.id,
        branchId: branch.id,
        displayName: `Pad ${suffix}-101`,
        deviceCode: `PAD-${suffix}-101`,
        roomId: room.id,
        onlineStatus: "unknown",
      },
    });
  }

  if (demoRoomId) {
    const stay = await prisma.stay.create({
      data: {
        hotelOwnerId: owner.id,
        hotelId: hotel.id,
        branchId: demoBranchId,
        roomId: demoRoomId,
        checkInAt: new Date(),
        status: "active",
      },
    });
    await prisma.stayBindingCode.create({
      data: {
        hotelOwnerId: owner.id,
        hotelId: hotel.id,
        branchId: demoBranchId,
        stayId: stay.id,
        roomId: demoRoomId,
        codeHash: codeHash("DEMO01"),
        expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
      },
    });
  }

  await prisma.hotelFinance.create({
    data: {
      hotelOwnerId: owner.id,
      hotelId: hotel.id,
      pointsBalance: 1200,
      moneyBalanceCents: 500000n,
    },
  });

  await ensureBuiltinServices(hotel.id);
  const ownerAccount = await prisma.account.findFirst({
    where: { hotelOwnerId: owner.id, role: "hotel_owner" },
  });
  if (ownerAccount) {
    await ensureDemoBilling(owner.id, hotel.id, ownerAccount.loginName ?? "owner.ada", ownerAccount.id);
  }

  console.log(
    JSON.stringify(
      {
        system_admin: "sys.admin / demo-sys",
        ops_admin: "ops.admin / demo-ops",
        owner_login: "owner.ada / demo-owner",
        admin_a: "admin.alice / demo-admin",
        staff_a: "staff.a / demo-staff",
        ai_a: "ai.a / demo-ai",
        guest_code: "DEMO01",
        note: "fictional seed only; no real PII",
      },
      null,
      2,
    ),
  );
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
