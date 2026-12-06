/**
 * Makes a sign-in code for a staff member without email, straight in Redis.
 *
 *   node dist/cli/issue-sign-in-code.js you@example.com
 *
 * For when the mail is not arriving and nobody holds a passkey. Whoever can run this already has the server, so it grants
 * nothing the server does not: the code works once, for ten minutes, exactly like the emailed one, and the sign-in it makes is
 * recorded like any other. The code is printed to this terminal only.
 *
 * Reads REDIS_URL, REDIS_KEY_PREFIX and ADMIN_DATABASE_URL, the same as the service.
 */
import 'dotenv/config';
import { randomInt } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import Redis from 'ioredis';
import { PrismaClient } from '../generated/admin/client';
import { hashLoginCode } from '../modules/auth/login-code.service';
import { redisOptionsFromUrl } from '../common/redis/redis-url';

/** Writes a fresh code for an address, the way LoginCodeService does, and returns it. */
export async function issueSignInCode(
  email: string,
  redisUrl = process.env.REDIS_URL,
  prefix = process.env.REDIS_KEY_PREFIX ?? 'admin-core:',
): Promise<string> {
  if (!redisUrl) throw new Error('REDIS_URL is not set.');
  const address = email.toLowerCase().trim();
  const redis = new Redis(redisUrl, {
    ...redisOptionsFromUrl(redisUrl),
    keyPrefix: prefix,
  });
  try {
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    await redis.set(
      `login-code:${address}`,
      JSON.stringify({ hash: hashLoginCode(address, code), attempts: 0 }),
      'EX',
      600,
    );
    return code;
  } finally {
    redis.disconnect();
  }
}

async function main() {
  const email = process.argv
    .slice(2)
    .find((a) => !a.startsWith('--'))
    ?.toLowerCase();
  const url = process.env.ADMIN_DATABASE_URL;
  if (!email || !url) {
    console.error(
      'Usage: ADMIN_DATABASE_URL=... REDIS_URL=... node dist/cli/issue-sign-in-code.js <email>',
    );
    process.exit(1);
  }
  console.error(`Database: ${new URL(url).hostname}`);

  const prisma = new PrismaClient({
    adapter: new PrismaPg({ connectionString: url }),
  });
  try {
    const staff = await prisma.staff.findUnique({ where: { email } });
    if (!staff || staff.status !== 'ACTIVE') {
      console.error(`No active staff member with the email ${email}.`);
      process.exit(1);
    }
    const code = await issueSignInCode(email);
    await prisma.auditLog.create({
      data: {
        action: 'staff.sign_in_code_cli',
        targetType: 'staff',
        targetId: staff.id,
        actorEmail: 'cli',
        metadata: { email, via: 'issue-sign-in-code.js' },
      },
    });
    console.error(`A code for ${email}, good for 10 minutes and one use:\n`);
    // stdout only for the code itself, so `... > file` captures nothing else.
    console.log(code);
  } finally {
    await prisma.$disconnect();
  }
}

if (require.main === module) {
  main().catch((err: Error) => {
    console.error(`Failed: ${err.message}`);
    process.exit(1);
  });
}
