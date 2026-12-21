import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { EmailModule } from '../email/email.module';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';

@Module({
  // JwtModule remains only for AuthService's short-lived password-reset
  // JWT (verifyOtp/resetPassword). Session auth is Better Auth only —
  // no passport strategies, no legacy access/refresh tokens.
  imports: [JwtModule.register({}), EmailModule],
  controllers: [AuthController],
  providers: [AuthService],
  exports: [AuthService],
})
export class AuthModule {}
