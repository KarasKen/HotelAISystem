/**
 * Local development seed — fictional data only (C040).
 * Run: npx tsx prisma/seed/dev-seed.ts (requires DATABASE_URL)
 */
import { PrismaClient } from "@prisma/client";
import { createHash } from "node:crypto";

const prisma = new PrismaClient();

function hash(pw: string) {
  // bcrypt preferred in app; seed uses placeholder marker for docs
  return `seed$${createHash("sha256").update(pw).digest("hex")}`;
}

async function main() {
  const owner = await prisma.hotelOwner.create({
    data: { displayName: "Demo Hotel Group", status: "active" },
  });
  const hotel = await prisma.hotel.create({
    data: {
      hotelOwnerId: owner.id,
      displayName: "Demo City Hotel",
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

  const ownerAccount = await prisma.account.create({
    data: {
      hotelOwnerId: owner.id,
      hotelId: hotel.id,
      role: "hotel_owner",
      displayName: "Owner Ada",
      loginName: "owner.ada",
      passwordHash: hash("demo-owner"),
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
      passwordHash: hash("demo-admin"),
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
      passwordHash: hash("demo-admin"),
      status: "active",
    },
  });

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
        passwordHash: hash("demo-staff"),
        createdByAdminId: admin.id,
        departmentId: dept.id,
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
    const room = await prisma.room.create({
      data: {
        hotelOwnerId: owner.id,
        hotelId: hotel.id,
        branchId: branch.id,
        displayName: `Room ${suffix}-101`,
        roomNumber: `${suffix}101`,
      },
    });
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

  await prisma.hotelFinance.create({
    data: {
      hotelOwnerId: owner.id,
      hotelId: hotel.id,
      pointsBalance: 1200,
      moneyBalanceCents: 500000n,
    },
  });

  console.log(
    JSON.stringify(
      {
        owner_login: "owner.ada",
        admin_a: "admin.alice",
        admin_b: "admin.bob",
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
