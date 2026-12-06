/**
 * Every setting admin-core reads. Secrets come from the environment or a secrets
 * manager — never from the repo.
 */
/**
 * What this process does. `web` serves HTTP, `worker` runs the schedulers, queue
 * processors and the request-ingest loop, `all` does both — which is the sensible
 * default for local development and small deployments.
 */
export type ProcessRole = 'web' | 'worker' | 'all';

export interface AdminConfig {
  env: 'development' | 'test' | 'staging' | 'production';
  role: ProcessRole;
  port: number;
  /** The console origin; CORS allows this and nothing else. */
  corsOrigin: string[];
  timezone: string;

  database: {
    adminUrl: string;
    /** Read replica, SELECT-only role. */
    zapiackReadUrl: string;
    /**
     * Primary, through a role granted INSERT/UPDATE on the catalogue, account status
     * and sender ID tables only. Never on tab_transactions or accounts.creditBalance:
     * the ledger stays with api-core. Falls back to the read URL when unset, which
     * makes every write fail loudly rather than silently hitting a replica.
     */
    zapiackWriteUrl: string;
    poolMax: number;
  };

  redis: {
    url: string;
    /** Distinct from the customer app so no key or token can be shared. */
    keyPrefix: string;
    /**
     * The Redis database the customer app (api-core) keeps its caches in. admin-core's
     * own keys are in the database named by REDIS_URL; this one is only ever used to
     * clear specific cache entries after an action, never to store anything.
     */
    productDb: number;
  };

  session: {
    /** Distinct cookie names so a customer token can never satisfy an admin guard. */
    accessCookie: string;
    refreshCookie: string;
    csrfCookie: string;
    jwtSecret: string;
    accessTtlSeconds: number;
    refreshTtlSeconds: number;
    absoluteLifetimeSeconds: number;
    idleTimeoutSeconds: number;
    cookieDomain?: string;
    /** 'auto' picks Strict or None per request from where the console is. */
    sameSite: 'strict' | 'lax' | 'none' | 'auto';
    secureCookies: boolean;
  };

  auth: {
    maxFailedLogins: number;
    lockoutMinutes: number;
    inviteTtlHours: number;
    impersonationMinutes: number;
    /** The code emailed to sign in. */
    code: {
      ttlMinutes: number;
      maxAttempts: number;
      resendSeconds: number;
      maxRequestsPerHour: number;
    };
    /** Passkeys are bound to the console's domain: the id is its hostname, the origins are the addresses it is served from. */
    webauthn: { rpId: string; rpName: string; origins: string[] };
  };

  limits: {
    /** Credit adjustments above this need a second approver. */
    creditApprovalThresholdNgn: number;
    /** Broadcasts above this need super admin approval. */
    broadcastApprovalThreshold: number;
    documentUrlTtlSeconds: number;
    exportTtlHours: number;
    requestLogRetentionDays: number;
    liveMapEventsPerSecond: number;
    /** Seconds between live-map polls; polling pauses entirely with no viewers. */
    liveMapPollSeconds: number;
    reconciliationVariancePct: number;
    rollupLagAlertMinutes: number;
  };

  apiCore: {
    baseUrl: string;
    /** Service token plus request signing; api-core owns every product write. */
    serviceToken: string;
    signingSecret: string;
    timeoutMs: number;
    /** api-core's `/v1` root, for the admin routes (template review). */
    adminBaseUrl: string;
    /** The shared key api-core's AdminGuard checks, sent as `x-admin-key`. */
    adminKey: string;
  };

  s3: {
    region: string;
    senderIdBucket: string;
    /** IAM role is scoped to this prefix, read-only. */
    senderIdPrefix: string;
    exportBucket: string;
    exportPrefix: string;
    /** Where uploaded documents are served from. Their stored address starts with this. */
    cdnBaseUrl: string;
  };

  geoip: {
    /** Local MaxMind GeoLite2 City database, refreshed weekly. No per-request third-party call. */
    cityDbPath: string;
    asnDbPath?: string;
  };

  mail: {
    sesRegion: string;
    fromAddress: string;
    replyTo?: string;
  };

  smsCore: {
    baseUrl: string;
    apiKey: string;
    /** The console dogfoods the product; sends are accounted as internal usage. */
    senderId: string;
  };
}

const bool = (v: string | undefined, fallback: boolean) =>
  v === undefined ? fallback : ['1', 'true', 'yes'].includes(v.toLowerCase());
const int = (v: string | undefined, fallback: number) => {
  // A blank value (an env var created but left empty) is "not set", not zero.
  if (v === undefined || v.trim() === '') return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
};
/** A value below the floor is almost certainly a unit slip (minutes for seconds). */
const atLeast = (n: number, floor: number) => Math.max(n, floor);
/** The hostname of an address, which is what a passkey is bound to. */
const hostnameOf = (origin: string | undefined) => {
  try {
    return new URL(origin ?? '').hostname;
  } catch {
    return 'localhost';
  }
};

const list = (v: string | undefined) =>
  (v ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

export default (): AdminConfig => ({
  env: (process.env.NODE_ENV as AdminConfig['env']) ?? 'development',
  role: (process.env.ADMIN_ROLE as ProcessRole) ?? 'all',
  port: int(process.env.PORT, 3001),
  corsOrigin: list(process.env.ADMIN_CORS_ORIGIN ?? 'http://localhost:3000'),
  timezone: process.env.ADMIN_TIMEZONE ?? 'Africa/Lagos',

  database: {
    adminUrl: process.env.ADMIN_DATABASE_URL ?? '',
    zapiackReadUrl: process.env.ZAPIACK_READ_DATABASE_URL ?? '',
    zapiackWriteUrl:
      process.env.ZAPIACK_WRITE_DATABASE_URL ??
      process.env.ZAPIACK_READ_DATABASE_URL ??
      '',
    poolMax: int(process.env.DB_POOL_MAX, 10),
  },

  redis: {
    url: process.env.REDIS_URL ?? 'redis://localhost:6379',
    keyPrefix: process.env.REDIS_KEY_PREFIX ?? 'admin-core:',
    productDb: int(process.env.PRODUCT_REDIS_DB, 0),
  },

  session: {
    accessCookie: process.env.ADMIN_ACCESS_COOKIE ?? 'zpk_admin_at',
    refreshCookie: process.env.ADMIN_REFRESH_COOKIE ?? 'zpk_admin_rt',
    csrfCookie: process.env.ADMIN_CSRF_COOKIE ?? 'zpk_admin_csrf',
    jwtSecret: process.env.ADMIN_JWT_SECRET ?? '',
    accessTtlSeconds: int(process.env.ADMIN_ACCESS_TTL, 15 * 60),
    refreshTtlSeconds: int(process.env.ADMIN_REFRESH_TTL, 12 * 60 * 60),
    // Floors, because both are in SECONDS and a value like 30 (meant as minutes) would
    // expire a session in half a minute, before anyone finishes entering a 2FA code.
    absoluteLifetimeSeconds: atLeast(
      int(process.env.ADMIN_SESSION_ABSOLUTE_TTL, 12 * 60 * 60),
      15 * 60,
    ),
    idleTimeoutSeconds: atLeast(
      int(process.env.ADMIN_SESSION_IDLE_TTL, 30 * 60),
      5 * 60,
    ),
    cookieDomain: process.env.ADMIN_COOKIE_DOMAIN || undefined,
    // Unset means 'auto': Strict when the console and API share a site, None when they
    // do not. Set strict, lax or none to force one.
    sameSite:
      (['strict', 'lax', 'none'] as const).find(
        (v) => v === (process.env.ADMIN_COOKIE_SAMESITE ?? '').toLowerCase(),
      ) ?? ('auto' as const),
    secureCookies: bool(
      process.env.ADMIN_SECURE_COOKIES,
      process.env.NODE_ENV === 'production',
    ),
  },

  auth: {
    maxFailedLogins: int(process.env.ADMIN_MAX_FAILED_LOGINS, 5),
    lockoutMinutes: int(process.env.ADMIN_LOCKOUT_MINUTES, 15),
    inviteTtlHours: int(process.env.ADMIN_INVITE_TTL_HOURS, 48),
    impersonationMinutes: int(process.env.ADMIN_IMPERSONATION_MINUTES, 30),
    code: {
      ttlMinutes: int(process.env.ADMIN_CODE_TTL_MINUTES, 10),
      maxAttempts: int(process.env.ADMIN_CODE_MAX_ATTEMPTS, 5),
      resendSeconds: int(process.env.ADMIN_CODE_RESEND_SECONDS, 30),
      maxRequestsPerHour: int(process.env.ADMIN_CODE_MAX_REQUESTS_PER_HOUR, 6),
    },
    webauthn: {
      rpId:
        process.env.WEBAUTHN_RP_ID ??
        hostnameOf(
          list(process.env.ADMIN_CORS_ORIGIN ?? 'http://localhost:3000')[0],
        ),
      rpName: process.env.WEBAUTHN_RP_NAME ?? 'Zapiack Console',
      origins: list(
        process.env.WEBAUTHN_ORIGINS ??
          process.env.ADMIN_CORS_ORIGIN ??
          'http://localhost:3000',
      ),
    },
  },

  limits: {
    creditApprovalThresholdNgn: int(
      process.env.CREDIT_APPROVAL_THRESHOLD_NGN,
      100_000,
    ),
    broadcastApprovalThreshold: int(
      process.env.BROADCAST_APPROVAL_THRESHOLD,
      1_000,
    ),
    documentUrlTtlSeconds: int(process.env.DOCUMENT_URL_TTL_SECONDS, 5 * 60),
    exportTtlHours: int(process.env.EXPORT_TTL_HOURS, 24),
    requestLogRetentionDays: int(process.env.REQUEST_LOG_RETENTION_DAYS, 90),
    liveMapEventsPerSecond: int(process.env.LIVE_MAP_EPS, 50),
    liveMapPollSeconds: int(process.env.LIVE_MAP_POLL_SECONDS, 10),
    reconciliationVariancePct: Number(
      process.env.RECONCILIATION_VARIANCE_PCT ?? 1,
    ),
    rollupLagAlertMinutes: int(process.env.ROLLUP_LAG_ALERT_MINUTES, 45),
  },

  apiCore: {
    baseUrl:
      process.env.API_CORE_BASE_URL ?? 'http://localhost:3000/internal/v1',
    serviceToken: process.env.API_CORE_SERVICE_TOKEN ?? '',
    signingSecret: process.env.API_CORE_SIGNING_SECRET ?? '',
    timeoutMs: int(process.env.API_CORE_TIMEOUT_MS, 10_000),
    adminBaseUrl:
      process.env.API_CORE_ADMIN_BASE_URL ?? 'http://api-core:3001/v1',
    adminKey: process.env.API_CORE_ADMIN_KEY ?? '',
  },

  s3: {
    region: process.env.AWS_REGION ?? 'eu-west-1',
    senderIdBucket: process.env.S3_SENDER_ID_BUCKET ?? '',
    senderIdPrefix: process.env.S3_SENDER_ID_PREFIX ?? 'sender-ids/',
    exportBucket: process.env.S3_EXPORT_BUCKET ?? '',
    exportPrefix: process.env.S3_EXPORT_PREFIX ?? 'exports/',
    cdnBaseUrl: process.env.CDN_BASE_URL ?? 'https://cdn.zapiack.com',
  },

  geoip: {
    cityDbPath: process.env.GEOIP_CITY_DB_PATH ?? './data/GeoLite2-City.mmdb',
    asnDbPath: process.env.GEOIP_ASN_DB_PATH || undefined,
  },

  mail: {
    sesRegion: process.env.SES_REGION ?? process.env.AWS_REGION ?? 'eu-west-1',
    fromAddress: process.env.SES_FROM_ADDRESS ?? 'no-reply@zapiack.com',
    replyTo: process.env.SES_REPLY_TO || undefined,
  },

  smsCore: {
    baseUrl: process.env.SMS_CORE_BASE_URL ?? '',
    apiKey: process.env.SMS_CORE_API_KEY ?? '',
    senderId: process.env.SMS_CORE_SENDER_ID ?? 'Zapiack',
  },
});
