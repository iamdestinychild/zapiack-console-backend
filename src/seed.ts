/**
 * Seeds the system roles and the first super admin.
 *
 * Staff are invite-only and there is no self-registration, so a brand new Admin DB
 * needs exactly one account created out of band. Everyone else is invited from the
 * console afterwards.
 *
 *   npm run build
 *   ADMIN_SEED_EMAIL=you@zapiack.com npm run prisma:seed
 *
 * It lives under src/ rather than prisma/ so it compiles with the rest of the app and
 * shares the same generated client, instead of needing a second TypeScript runner.
 */
import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from './generated/admin/client';
import { SYSTEM_ROLES } from './common/auth/permissions';

async function main() {
  const prisma = new PrismaClient({
    adapter: new PrismaPg({ connectionString: process.env.ADMIN_DATABASE_URL }),
  });

  for (const [key, role] of Object.entries(SYSTEM_ROLES)) {
    await prisma.role.upsert({
      where: { key },
      create: {
        key,
        name: role.name,
        description: role.description,
        permissions: [...role.permissions],
        isSystem: true,
      },
      // Permissions are refreshed so a deploy that adds a permission reaches the
      // roles that should have it; ipAllowlist is left alone as it is operational.
      update: {
        name: role.name,
        description: role.description,
        permissions: [...role.permissions],
      },
    });
    console.log(`role ${key}: ${role.permissions.length} permissions`);
  }

  const email = process.env.ADMIN_SEED_EMAIL;

  if (!email) {
    console.log('\nSet ADMIN_SEED_EMAIL to create the first super admin.');
    await prisma.$disconnect();
    return;
  }

  const superAdmin = await prisma.role.findUniqueOrThrow({
    where: { key: 'super_admin' },
  });
  const existing = await prisma.staff.findUnique({
    where: { email: email.toLowerCase() },
  });

  if (existing) {
    console.log(`\nStaff ${email} already exists; leaving it untouched.`);
  } else {
    await prisma.staff.create({
      data: {
        email: email.toLowerCase(),
        name: process.env.ADMIN_SEED_NAME ?? 'Super Admin',
        roleId: superAdmin.id,
        status: 'ACTIVE',
      },
    });
    console.log(
      `\nCreated super admin ${email}. Sign in with a code emailed to that address, then add a passkey in Settings.`,
    );
  }

  await prisma.$disconnect();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
