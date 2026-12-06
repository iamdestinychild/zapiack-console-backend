import {
  BadRequestException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type RegistrationResponseJSON,
} from '@simplewebauthn/server';
import { randomBytes } from 'node:crypto';
import { AdminPrismaService } from '../../common/prisma/admin-prisma.service';
import { RedisService } from '../../common/redis/redis.service';
import type { AdminConfig } from '../../common/config/configuration';

const CHALLENGE_SECONDS = 5 * 60;

/** What a staff member may do with passkeys. Verification of a sign-in lives here; making the session is AuthService's. */
@Injectable()
export class PasskeyService {
  private readonly cfg: AdminConfig['auth']['webauthn'];

  constructor(
    private readonly prisma: AdminPrismaService,
    private readonly redis: RedisService,
    config: ConfigService<{ admin: AdminConfig }, true>,
  ) {
    this.cfg = config.get('admin', { infer: true }).auth.webauthn;
  }

  // ------------------------------------------------------------- adding one (signed in)

  async registrationOptions(staff: {
    id: string;
    email: string;
    name: string;
  }) {
    const existing = await this.prisma.staffPasskey.findMany({
      where: { staffId: staff.id },
      select: { id: true, transports: true },
    });
    const options = await generateRegistrationOptions({
      rpName: this.cfg.rpName,
      rpID: this.cfg.rpId,
      userName: staff.email,
      userDisplayName: staff.name,
      userID: new TextEncoder().encode(staff.id),
      attestationType: 'none',
      excludeCredentials: existing.map((p) => ({
        id: p.id,
        transports: p.transports as never,
      })),
      // Resident, so the browser can offer it without being told who is signing in.
      authenticatorSelection: {
        residentKey: 'required',
        userVerification: 'required',
      },
    });
    return {
      challengeId: await this.remember(
        options.challenge,
        `register:${staff.id}`,
      ),
      options,
    };
  }

  async register(
    staffId: string,
    challengeId: string,
    response: RegistrationResponseJSON,
    name: string,
  ) {
    const expectedChallenge = await this.consume(
      challengeId,
      `register:${staffId}`,
    );
    const result = await verifyRegistrationResponse({
      response,
      expectedChallenge,
      expectedOrigin: this.cfg.origins,
      expectedRPID: this.cfg.rpId,
      requireUserVerification: true,
    }).catch(() => null);
    if (!result?.verified)
      throw new BadRequestException(
        "That passkey couldn't be verified. Try again.",
      );

    const { credential } = result.registrationInfo;
    await this.prisma.staffPasskey.create({
      data: {
        id: credential.id,
        staffId,
        publicKey: new Uint8Array(credential.publicKey),
        counter: credential.counter,
        transports: credential.transports ?? [],
        name: name.trim().slice(0, 80) || 'Passkey',
      },
    });
  }

  list(staffId: string) {
    return this.prisma.staffPasskey.findMany({
      where: { staffId },
      select: { id: true, name: true, createdAt: true, lastUsedAt: true },
      orderBy: { createdAt: 'asc' },
    });
  }

  async remove(staffId: string, id: string) {
    const { count } = await this.prisma.staffPasskey.deleteMany({
      where: { id, staffId },
    });
    if (!count)
      throw new BadRequestException('That passkey is not on your account.');
  }

  // ------------------------------------------------------------- signing in

  async loginOptions() {
    // No list of allowed keys: the browser offers the passkeys it holds for this site, so nothing says who exists.
    const options = await generateAuthenticationOptions({
      rpID: this.cfg.rpId,
      userVerification: 'required',
    });
    return {
      challengeId: await this.remember(options.challenge, 'login'),
      options,
    };
  }

  /** The staff member a passkey sign-in proves, or an error that does not say which part failed. */
  async verifyLogin(
    challengeId: string,
    response: AuthenticationResponseJSON,
  ): Promise<{ staffId: string }> {
    const expectedChallenge = await this.consume(challengeId, 'login');
    const denied = new UnauthorizedException("That passkey wasn't recognised.");

    const passkey = await this.prisma.staffPasskey.findUnique({
      where: { id: String(response?.id) },
    });
    if (!passkey) throw denied;

    const result = await verifyAuthenticationResponse({
      response,
      expectedChallenge,
      expectedOrigin: this.cfg.origins,
      expectedRPID: this.cfg.rpId,
      requireUserVerification: true,
      credential: {
        id: passkey.id,
        publicKey: new Uint8Array(passkey.publicKey),
        counter: passkey.counter,
        transports: passkey.transports,
      },
    }).catch(() => null);
    if (!result?.verified) throw denied;

    await this.prisma.staffPasskey.update({
      where: { id: passkey.id },
      data: {
        counter: result.authenticationInfo.newCounter,
        lastUsedAt: new Date(),
      },
    });
    return { staffId: passkey.staffId };
  }

  // ------------------------------------------------------------- challenges

  private async remember(challenge: string, purpose: string) {
    const id = randomBytes(18).toString('base64url');
    await this.redis.client.set(
      this.redis.key('webauthn', id),
      JSON.stringify({ challenge, purpose }),
      'EX',
      CHALLENGE_SECONDS,
    );
    return id;
  }

  /** A challenge can be answered once, and only for what it was made for. */
  private async consume(id: string, purpose: string) {
    const raw = await this.redis.client.getdel(
      this.redis.key('webauthn', String(id)),
    );
    const found = raw
      ? (JSON.parse(raw) as { challenge: string; purpose: string })
      : null;
    if (!found || found.purpose !== purpose)
      throw new BadRequestException('That sign-in attempt expired. Try again.');
    return found.challenge;
  }
}
