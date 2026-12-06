import {
  BadRequestException,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomBytes } from 'node:crypto';
import type { AuthenticationResponseJSON } from '@simplewebauthn/server';
import { DateTime } from 'luxon';
import { AdminPrismaService } from '../../common/prisma/admin-prisma.service';
import {
  SessionService,
  type SessionRecord,
} from '../../common/auth/session.service';
import { AuditService } from '../../common/audit/audit.service';
import { GeoIpService } from '../../integrations/geoip/geoip.service';
import type { AdminConfig } from '../../common/config/configuration';
import type { StaffPrincipal } from '../../common/auth/staff-principal';
import { MailerService } from '../../integrations/mailer/mailer.service';
import { LoginCodeService } from './login-code.service';
import { PasskeyService } from './passkey.service';

export interface LoginContext {
  ip?: string;
  userAgent?: string;
}

export type SignInMethod = 'email_code' | 'passkey';

/** What the sign-in screen is told whether or not the address belongs to staff, so it cannot be used to find out who does. */
export const CODE_SENT = {
  message: 'If that address belongs to staff, a sign-in code is on its way.',
};

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);
  private readonly cfg: AdminConfig;

  constructor(
    private readonly prisma: AdminPrismaService,
    private readonly sessions: SessionService,
    private readonly codes: LoginCodeService,
    private readonly passkeys: PasskeyService,
    private readonly mailer: MailerService,
    private readonly audit: AuditService,
    private readonly geoip: GeoIpService,
    config: ConfigService<{ admin: AdminConfig }, true>,
  ) {
    this.cfg = config.get('admin', { infer: true });
  }

  // -------------------------------------------------------------- email code

  /** Emails a sign-in code to an active staff member. Always answers the same, so it never says who is staff. */
  async requestCode(
    email: string,
    ctx: LoginContext,
  ): Promise<typeof CODE_SENT> {
    const address = email.toLowerCase().trim();
    const staff = await this.prisma.staff.findUnique({
      where: { email: address },
    });
    if (!staff || staff.status !== 'ACTIVE') {
      await this.recordAttempt(
        address,
        ctx,
        false,
        staff ? `status_${staff.status.toLowerCase()}` : 'unknown_email',
      );
      return CODE_SENT;
    }
    if (!(await this.codes.allowIp(ctx.ip))) {
      await this.recordAttempt(address, ctx, false, 'ip_rate_limited');
      return CODE_SENT;
    }

    const code = await this.codes.issue(address);
    if (!code) return CODE_SENT;

    const minutes = this.cfg.auth.code.ttlMinutes;
    // Development has no mail to read, so the code is in the log. Never in production.
    if (this.cfg.env === 'development')
      this.logger.warn(`Sign-in code for ${address}: ${code}`);

    try {
      await this.mailer.send({
        to: address,
        subject: `${code} is your Zapiack Console sign-in code`,
        html: `<p>Your sign-in code for the Zapiack Console is</p><p style="font-size:28px;font-weight:600;letter-spacing:6px">${code}</p><p>It works once and expires in ${minutes} minutes. If you did not ask for it, ignore this email: nobody can sign in without it.</p>`,
        text: `Your Zapiack Console sign-in code is ${code}. It works once and expires in ${minutes} minutes. If you did not ask for it, ignore this email.`,
      });
    } catch (error) {
      this.logger.error(
        `Could not email a sign-in code to ${address}: ${error instanceof Error ? error.message : error}`,
      );
    }
    return CODE_SENT;
  }

  async verifyCode(
    email: string,
    code: string,
    ctx: LoginContext,
  ): Promise<SessionRecord> {
    const address = email.toLowerCase().trim();
    const staff = await this.prisma.staff.findUnique({
      where: { email: address },
    });
    try {
      // The code is checked first even for an address that is not staff, so the answer and the time taken match.
      await this.codes.redeem(address, code);
    } catch (error) {
      await this.recordAttempt(address, ctx, false, 'bad_code');
      throw error;
    }
    if (!staff || staff.status !== 'ACTIVE') {
      await this.recordAttempt(address, ctx, false, 'not_active');
      throw new UnauthorizedException(
        'That code is wrong or has expired. Ask for a new one.',
      );
    }
    return this.completeLogin(staff.id, ctx, 'email_code');
  }

  // -------------------------------------------------------------- passkey

  async passkeyLogin(
    challengeId: string,
    response: AuthenticationResponseJSON,
    ctx: LoginContext,
  ): Promise<SessionRecord> {
    let staffId: string;
    try {
      ({ staffId } = await this.passkeys.verifyLogin(challengeId, response));
    } catch (error) {
      await this.recordAttempt('(passkey)', ctx, false, 'bad_passkey');
      throw error;
    }
    return this.completeLogin(staffId, ctx, 'passkey');
  }

  // -------------------------------------------------------------- the session

  /**
   * Both ways in end here. Checks the account is still allowed in, opens a session that is usable at once, and writes down where
   * the sign-in came from: the map and the risk rules read the same table as customer sign-ins.
   */
  private async completeLogin(
    staffId: string,
    ctx: LoginContext,
    method: SignInMethod,
  ): Promise<SessionRecord> {
    const staff = await this.prisma.staff.findUnique({
      where: { id: staffId },
    });
    if (!staff || staff.status !== 'ACTIVE') {
      throw new UnauthorizedException('This staff account is not active');
    }

    const session = await this.sessions.create({
      staffId: staff.id,
      sessionEpoch: staff.sessionEpoch,
      ip: ctx.ip,
      userAgent: ctx.userAgent,
      // The field keeps its old name: it means "fully signed in". A session is only ever made once the person has proved who they are.
      mfaVerified: true,
    });

    const geo = this.geoip.lookup(ctx.ip);

    await this.prisma.$transaction([
      this.prisma.staff.update({
        where: { id: staff.id },
        data: {
          lastLoginAt: new Date(),
          lastLoginIp: ctx.ip ?? null,
          failedLoginCount: 0,
          lockedUntil: null,
        },
      }),
      this.prisma.staffSession.create({
        data: {
          id: session.sessionId,
          staffId: staff.id,
          ip: ctx.ip,
          userAgent: ctx.userAgent,
          country: geo.country,
          city: geo.city,
          latitude: geo.latitude,
          longitude: geo.longitude,
          absoluteExpiresAt: new Date(session.absoluteExpiresAt),
        },
      }),
      this.prisma.signInEvent.create({
        data: {
          surface: 'ADMIN_CONSOLE',
          staffId: staff.id,
          email: staff.email,
          success: true,
          ip: ctx.ip,
          userAgent: ctx.userAgent,
          country: geo.country,
          region: geo.region,
          city: geo.city,
          latitude: geo.latitude,
          longitude: geo.longitude,
        },
      }),
    ]);

    await this.recordAttempt(staff.email, ctx, true, method);
    await this.audit.recordSafe({
      actor: {
        id: staff.id,
        email: staff.email,
        ip: ctx.ip,
        userAgent: ctx.userAgent,
      },
      action: 'auth.login',
      targetType: 'staff',
      targetId: staff.id,
      metadata: { method, country: geo.country, city: geo.city },
    });

    return session;
  }

  async logout(staff: StaffPrincipal): Promise<void> {
    await this.sessions.revoke(staff.sessionId, 'logout');
    await this.prisma.staffSession
      .update({
        where: { id: staff.sessionId },
        data: { revokedAt: new Date(), revokedReason: 'logout' },
      })
      .catch(() => undefined);
    await this.audit.recordSafe({
      actor: staff,
      action: 'auth.logout',
      targetType: 'staff',
      targetId: staff.id,
    });
  }

  async me(staff: StaffPrincipal) {
    const record = await this.prisma.staff.findUniqueOrThrow({
      where: { id: staff.id },
      include: { role: true },
    });
    const session = await this.sessions.get(staff.sessionId);

    return {
      id: record.id,
      email: record.email,
      name: record.name,
      role: {
        id: record.role.id,
        key: record.role.key,
        name: record.role.name,
      },
      permissions: staff.permissions,
      passkeyCount: await this.prisma.staffPasskey.count({
        where: { staffId: record.id },
      }),
      lastLoginAt: record.lastLoginAt,
      /** The frontend echoes this back in x-csrf-token on every write. */
      csrfToken: session?.csrfToken ?? null,
      sessionExpiresAt: session ? new Date(session.absoluteExpiresAt) : null,
      impersonating: staff.impersonating ?? null,
    };
  }

  // -------------------------------------------------------------- invites

  async acceptInvite(token: string, ctx: LoginContext) {
    const invite = await this.prisma.staffInvite.findUnique({
      where: { tokenHash: SessionService.hashToken(token) },
      include: { role: true },
    });

    if (!invite || invite.revokedAt)
      throw new BadRequestException('Invite is not valid');
    if (invite.acceptedAt)
      throw new BadRequestException('Invite has already been used');
    if (invite.expiresAt < new Date())
      throw new BadRequestException('Invite has expired');

    const staff = await this.prisma.$transaction(async (tx) => {
      const created = await tx.staff.create({
        data: {
          email: invite.email.toLowerCase(),
          name: invite.name,
          roleId: invite.roleId,
          status: 'ACTIVE',
        },
      });
      await tx.staffInvite.update({
        where: { id: invite.id },
        data: { acceptedAt: new Date() },
      });
      return created;
    });

    await this.audit.recordSafe({
      actor: {
        id: staff.id,
        email: staff.email,
        ip: ctx.ip,
        userAgent: ctx.userAgent,
      },
      action: 'staff.invite_accepted',
      targetType: 'staff',
      targetId: staff.id,
      metadata: { roleKey: invite.role.key },
    });

    return { id: staff.id, email: staff.email };
  }

  // -------------------------------------------------------------- impersonation

  /** Read-only "view as customer", time-boxed and audited. */
  async startImpersonation(
    staff: StaffPrincipal,
    accountId: string,
    reason: string,
  ) {
    const expiresAt = DateTime.now()
      .plus({ minutes: this.cfg.auth.impersonationMinutes })
      .toJSDate();

    const session = await this.sessions.get(staff.sessionId);
    if (!session) throw new UnauthorizedException('Session expired');

    session.impersonation = { accountId, expiresAt: expiresAt.getTime() };
    await this.sessions.update(session);

    const record = await this.prisma.impersonationSession.create({
      data: { staffId: staff.id, accountId, reason, expiresAt },
    });

    await this.audit.record({
      actor: staff,
      action: 'customers.impersonate',
      targetType: 'account',
      targetId: accountId,
      reason,
      metadata: { expiresAt, readOnly: true },
    });

    return { id: record.id, accountId, expiresAt, readOnly: true };
  }

  async endImpersonation(staff: StaffPrincipal) {
    const session = await this.sessions.get(staff.sessionId);
    if (session?.impersonation) {
      delete session.impersonation;
      await this.sessions.update(session);
    }
    await this.prisma.impersonationSession.updateMany({
      where: { staffId: staff.id, endedAt: null },
      data: { endedAt: new Date() },
    });
    await this.audit.recordSafe({
      actor: staff,
      action: 'customers.impersonate_end',
    });
  }

  // -------------------------------------------------------------- internals

  private async recordAttempt(
    email: string,
    ctx: LoginContext,
    success: boolean,
    reason?: string,
  ) {
    await this.prisma.loginAttempt.create({
      data: { email, ip: ctx.ip, userAgent: ctx.userAgent, success, reason },
    });
  }

  static newInviteToken() {
    return randomBytes(32).toString('base64url');
  }
}
