import { LoginCodeService } from './login-code.service';

/** Just enough of Redis for the code service: values, counters and expiry, with a clock the test can move. */
function fakeRedis() {
  let now = 0;
  const store = new Map<string, { value: string; expiresAt: number | null }>();
  const live = (key: string) => {
    const entry = store.get(key);
    if (!entry) return undefined;
    if (entry.expiresAt !== null && entry.expiresAt <= now) {
      store.delete(key);
      return undefined;
    }
    return entry;
  };
  const client = {
    get: (key: string) => Promise.resolve(live(key)?.value ?? null),
    set: (key: string, value: string, _ex?: string, seconds?: number) => {
      store.set(key, {
        value,
        expiresAt: seconds ? now + seconds * 1000 : null,
      });
      return Promise.resolve('OK');
    },
    del: (key: string) => Promise.resolve(store.delete(key) ? 1 : 0),
    incr: (key: string) => {
      const next = Number(live(key)?.value ?? 0) + 1;
      store.set(key, {
        value: String(next),
        expiresAt: live(key)?.expiresAt ?? null,
      });
      return Promise.resolve(next);
    },
    expire: (key: string, seconds: number) => {
      const entry = live(key);
      if (entry) entry.expiresAt = now + seconds * 1000;
      return Promise.resolve(1);
    },
    ttl: (key: string) => {
      const entry = live(key);
      return Promise.resolve(
        entry?.expiresAt ? Math.ceil((entry.expiresAt - now) / 1000) : -1,
      );
    },
  };
  return {
    redis: {
      client,
      key: (...parts: (string | number)[]) => parts.join(':'),
    } as never,
    advance: (ms: number) => (now += ms),
  };
}

function service(over: Partial<Record<string, number>> = {}) {
  const { redis, advance } = fakeRedis();
  const config = {
    get: () => ({
      auth: {
        code: {
          ttlMinutes: 10,
          maxAttempts: 5,
          resendSeconds: 30,
          maxRequestsPerHour: 6,
          ...over,
        },
      },
    }),
  } as never;
  return { codes: new LoginCodeService(redis, config), advance };
}

const EMAIL = 'owner@example.com';

describe('the emailed sign-in code', () => {
  it('is six digits and works once', async () => {
    const { codes } = service();
    const code = (await codes.issue(EMAIL))!;
    expect(code).toMatch(/^\d{6}$/);
    await expect(codes.redeem(EMAIL, code)).resolves.toBeUndefined();
    await expect(codes.redeem(EMAIL, code)).rejects.toThrow(
      'wrong or has expired',
    );
  });

  it('is for the address it was sent to', async () => {
    const { codes } = service();
    const code = (await codes.issue(EMAIL))!;
    await expect(codes.redeem('someone@example.com', code)).rejects.toThrow(
      'wrong or has expired',
    );
    await expect(codes.redeem(EMAIL, code)).resolves.toBeUndefined();
  });

  it('expires', async () => {
    const { codes, advance } = service();
    const code = (await codes.issue(EMAIL))!;
    advance(10 * 60_000 + 1);
    await expect(codes.redeem(EMAIL, code)).rejects.toThrow(
      'wrong or has expired',
    );
  });

  it('is burned after too many wrong guesses, even if the next one is right', async () => {
    const { codes } = service();
    const code = (await codes.issue(EMAIL))!;
    const wrong = code === '000000' ? '111111' : '000000';
    for (let i = 0; i < 5; i += 1)
      await expect(codes.redeem(EMAIL, wrong)).rejects.toThrow();
    await expect(codes.redeem(EMAIL, code)).rejects.toThrow(
      'wrong or has expired',
    );
  });

  it('is not made again within the resend window, and asking again later replaces it', async () => {
    const { codes, advance } = service();
    const first = (await codes.issue(EMAIL))!;
    expect(await codes.issue(EMAIL)).toBeNull();
    advance(31_000);
    const second = (await codes.issue(EMAIL))!;
    // Only the newest code works.
    if (second !== first)
      await expect(codes.redeem(EMAIL, first)).rejects.toThrow();
    await expect(codes.redeem(EMAIL, second)).resolves.toBeUndefined();
  });

  it('stops issuing after the hourly limit', async () => {
    const { codes, advance } = service({ maxRequestsPerHour: 3 });
    for (let i = 0; i < 3; i += 1) {
      expect(await codes.issue(EMAIL)).not.toBeNull();
      advance(31_000);
    }
    expect(await codes.issue(EMAIL)).toBeNull();
  });

  it('limits one address from flooding sign-in codes', async () => {
    const { codes } = service();
    for (let i = 0; i < 30; i += 1)
      expect(await codes.allowIp('203.0.113.9')).toBe(true);
    expect(await codes.allowIp('203.0.113.9')).toBe(false);
    expect(await codes.allowIp('203.0.113.10')).toBe(true);
  });
});
