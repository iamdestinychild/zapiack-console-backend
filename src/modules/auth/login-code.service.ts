import { Injectable, Logger, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash, randomInt, timingSafeEqual } from 'node:crypto';
import { RedisService } from '../../common/redis/redis.service';
import type { AdminConfig } from '../../common/config/configuration';

/** How a code is stored: the address is mixed in, so the same digits for two people are different values. */
export const hashLoginCode = (email: string, code: string) =>
  createHash('sha256').update(`${email}:${code}`).digest('hex');

/**
 * The six-digit code emailed to a staff member to sign in.
 *
 * Only a hash is kept, with the address mixed in, so a Redis dump yields nothing to type. A code works once, for a few minutes,
 * and is burned after a handful of wrong guesses: six digits is only safe because a guess is so expensive.
 */
@Injectable()
export class LoginCodeService {
  private readonly logger = new Logger(LoginCodeService.name);
  private readonly cfg: AdminConfig['auth']['code'];

  constructor(
    private readonly redis: RedisService,
    config: ConfigService<{ admin: AdminConfig }, true>,
  ) {
    this.cfg = config.get('admin', { infer: true }).auth.code;
  }

  private key(email: string) {
    return this.redis.key('login-code', email);
  }

  private hash(email: string, code: string) {
    return hashLoginCode(email, code);
  }

  /** One address cannot be used to flood the staff with codes: a few dozen an hour from one place is plenty. */
  async allowIp(ip: string | undefined): Promise<boolean> {
    if (!ip) return true;
    const key = this.redis.key('login-code-ip', ip);
    const asked = await this.redis.client.incr(key);
    if (asked === 1) await this.redis.client.expire(key, 3600);
    return asked <= 30;
  }

  /**
   * Makes a code for an address. Null when one was sent too recently or too many have been asked for this hour, so the caller
   * can answer the same way as for an unknown address and say nothing about why.
   */
  async issue(email: string): Promise<string | null> {
    const hourKey = this.redis.key('login-code-hour', email);
    const asked = await this.redis.client.incr(hourKey);
    if (asked === 1) await this.redis.client.expire(hourKey, 3600);
    if (asked > this.cfg.maxRequestsPerHour) return null;

    const recent = await this.redis.client.get(
      this.redis.key('login-code-recent', email),
    );
    if (recent) return null;
    await this.redis.client.set(
      this.redis.key('login-code-recent', email),
      '1',
      'EX',
      this.cfg.resendSeconds,
    );

    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    await this.redis.client.set(
      this.key(email),
      JSON.stringify({ hash: this.hash(email, code), attempts: 0 }),
      'EX',
      this.cfg.ttlMinutes * 60,
    );
    return code;
  }

  /** Spends the code if it is right. Throws the same error for wrong, expired and used, so none can be told from another. */
  async redeem(email: string, code: string): Promise<void> {
    const denied = new UnauthorizedException(
      'That code is wrong or has expired. Ask for a new one.',
    );
    const raw = await this.redis.client.get(this.key(email));
    if (!raw) throw denied;

    const entry = JSON.parse(raw) as { hash: string; attempts: number };
    if (entry.attempts >= this.cfg.maxAttempts) {
      await this.redis.client.del(this.key(email));
      throw denied;
    }

    const presented = Buffer.from(this.hash(email, code.trim()));
    const expected = Buffer.from(entry.hash);
    const right =
      presented.length === expected.length &&
      timingSafeEqual(presented, expected);

    if (!right) {
      const ttl = await this.redis.client.ttl(this.key(email));
      entry.attempts += 1;
      if (entry.attempts >= this.cfg.maxAttempts) {
        await this.redis.client.del(this.key(email));
        this.logger.warn(
          `A sign-in code for a staff address was burned after ${entry.attempts} wrong guesses`,
        );
      } else if (ttl > 0) {
        await this.redis.client.set(
          this.key(email),
          JSON.stringify(entry),
          'EX',
          ttl,
        );
      }
      throw denied;
    }

    // One use. The delete is what decides it, so two requests with the right code cannot both get in.
    if ((await this.redis.client.del(this.key(email))) !== 1) throw denied;
  }
}
