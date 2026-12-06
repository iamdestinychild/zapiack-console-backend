import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { CookieOptions, Request, Response } from 'express';
import { cookieScope } from '../../common/auth/cookie-scope';
import {
  CurrentStaff,
  Public,
  RequirePermissions,
} from '../../common/auth/decorators';
import type { StaffPrincipal } from '../../common/auth/staff-principal';
import type { AdminConfig } from '../../common/config/configuration';
import type { SessionRecord } from '../../common/auth/session.service';
import { AuthService } from './auth.service';
import { PasskeyService } from './passkey.service';
import {
  AcceptInviteDto,
  PasskeyDto,
  RequestCodeDto,
  StartImpersonationDto,
  VerifyCodeDto,
} from './dto/auth.dto';

@Controller('auth')
export class AuthController {
  private readonly cfg: AdminConfig;

  constructor(
    private readonly auth: AuthService,
    private readonly passkeys: PasskeyService,
    config: ConfigService<{ admin: AdminConfig }, true>,
  ) {
    this.cfg = config.get('admin', { infer: true });
  }

  /** Emails a sign-in code. Answers the same for any address. */
  @Public()
  @Post('code')
  @HttpCode(202)
  requestCode(@Body() dto: RequestCodeDto, @Req() req: Request) {
    return this.auth.requestCode(dto.email, this.context(req));
  }

  @Public()
  @Post('code/verify')
  @HttpCode(200)
  async verifyCode(
    @Body() dto: VerifyCodeDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const session = await this.auth.verifyCode(
      dto.email,
      dto.code,
      this.context(req),
    );
    this.setSessionCookies(req, res, session);
    return { status: 'authenticated', csrfToken: session.csrfToken };
  }

  @Public()
  @Post('passkey/options')
  @HttpCode(200)
  passkeyOptions() {
    return this.passkeys.loginOptions();
  }

  @Public()
  @Post('passkey/verify')
  @HttpCode(200)
  async passkeyVerify(
    @Body() dto: PasskeyDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const session = await this.auth.passkeyLogin(
      dto.challengeId,
      dto.response,
      this.context(req),
    );
    this.setSessionCookies(req, res, session);
    return { status: 'authenticated', csrfToken: session.csrfToken };
  }

  // ------------------------------------------------------------- your passkeys

  @Get('passkeys')
  listPasskeys(@CurrentStaff() staff: StaffPrincipal) {
    return this.passkeys.list(staff.id);
  }

  @Post('passkeys/options')
  @HttpCode(200)
  passkeyRegistrationOptions(@CurrentStaff() staff: StaffPrincipal) {
    return this.passkeys.registrationOptions(staff);
  }

  @Post('passkeys')
  async addPasskey(
    @CurrentStaff() staff: StaffPrincipal,
    @Body() dto: PasskeyDto,
  ) {
    await this.passkeys.register(
      staff.id,
      dto.challengeId,
      dto.response,
      dto.name ?? 'Passkey',
    );
    return this.passkeys.list(staff.id);
  }

  @Delete('passkeys/:id')
  @HttpCode(204)
  async removePasskey(
    @CurrentStaff() staff: StaffPrincipal,
    @Param('id') id: string,
  ) {
    await this.passkeys.remove(staff.id, id);
  }

  @Post('logout')
  @HttpCode(204)
  async logout(
    @CurrentStaff() staff: StaffPrincipal,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    await this.auth.logout(staff);
    this.clearSessionCookies(req, res);
  }

  @Get('me')
  me(@CurrentStaff() staff: StaffPrincipal) {
    return this.auth.me(staff);
  }

  @Public()
  @Post('invites/accept')
  @HttpCode(201)
  acceptInvite(@Body() dto: AcceptInviteDto, @Req() req: Request) {
    return this.auth.acceptInvite(dto.token, this.context(req));
  }

  @RequirePermissions('customers.impersonate')
  @Post('impersonate')
  startImpersonation(
    @CurrentStaff() staff: StaffPrincipal,
    @Body() dto: StartImpersonationDto,
  ) {
    return this.auth.startImpersonation(staff, dto.accountId, dto.reason);
  }

  @Post('impersonate/end')
  @HttpCode(204)
  async endImpersonation(@CurrentStaff() staff: StaffPrincipal) {
    await this.auth.endImpersonation(staff);
  }

  private context(req: Request) {
    return { ip: req.ip, userAgent: req.get('user-agent') ?? undefined };
  }

  // ---------------------------------------------------------------- cookies

  private cookieOptions(req: Request, maxAgeMs: number): CookieOptions {
    const { domain, sameSite } = cookieScope(
      {
        domain: this.cfg.session.cookieDomain,
        sameSite: this.cfg.session.sameSite,
        secure: this.cfg.session.secureCookies,
      },
      req.hostname,
      req.get('origin'),
    );
    return {
      httpOnly: true,
      secure: this.cfg.session.secureCookies,
      sameSite,
      domain,
      path: '/',
      maxAge: maxAgeMs,
    };
  }

  private setSessionCookies(
    req: Request,
    res: Response,
    session: SessionRecord,
  ) {
    const maxAge = session.absoluteExpiresAt - Date.now();
    res.cookie(
      this.cfg.session.accessCookie,
      session.sessionId,
      this.cookieOptions(req, maxAge),
    );
    // Readable by the frontend so it can echo the double-submit token on writes.
    res.cookie(this.cfg.session.csrfCookie, session.csrfToken, {
      ...this.cookieOptions(req, maxAge),
      httpOnly: false,
    });
  }

  private clearSessionCookies(req: Request, res: Response) {
    const base = { ...this.cookieOptions(req, 0), maxAge: undefined };
    res.clearCookie(this.cfg.session.accessCookie, base);
    res.clearCookie(this.cfg.session.csrfCookie, base);
    // A cookie set earlier under a different Domain is a different cookie and survives
    // the clear above, so clear the host-only variant too.
    {
      const hostOnly = { ...base, domain: undefined };
      res.clearCookie(this.cfg.session.accessCookie, hostOnly);
      res.clearCookie(this.cfg.session.csrfCookie, hostOnly);
    }
  }
}
