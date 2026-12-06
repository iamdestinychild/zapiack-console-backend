import { Global, Module } from '@nestjs/common';
import { SessionService } from '../../common/auth/session.service';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { LoginCodeService } from './login-code.service';
import { PasskeyService } from './passkey.service';

@Global()
@Module({
  controllers: [AuthController],
  providers: [AuthService, LoginCodeService, PasskeyService, SessionService],
  exports: [SessionService, LoginCodeService],
})
export class AuthModule {}
