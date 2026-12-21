import {
  Injectable,
  Logger,
  Module,
  OnModuleInit,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { EmailModule } from '../email/email.module';
import { EmailService } from '../email/email.service';
import { runCredentialBackfill } from './credential-backfill';
import { registerOtpEmailSender } from './login-methods';
import { LoginMethodsController } from './login-methods.controller';

/**
 * Boot wiring for the BA expand phase:
 *  - registers the Nest EmailService as the OTP email sender (BYO SMTP
 *    through the existing email queue), and
 *  - runs the idempotent credential backfill so every legacy user can
 *    sign in through BA with their old password. OnModuleInit is
 *    awaited before the HTTP listener starts, so traffic never races a
 *    half-backfilled credential store; re-runs insert nothing.
 *
 * Kill-switch for rollback drills: AUTH_CREDENTIAL_BACKFILL=off skips
 * the job (legacy login keeps working; BA password sign-in then only
 * works for already-backfilled users).
 */
@Injectable()
export class BetterAuthBootService implements OnModuleInit {
  private readonly logger = new Logger(BetterAuthBootService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly emailService: EmailService,
  ) {}

  async onModuleInit(): Promise<void> {
    registerOtpEmailSender((email, otp) =>
      this.emailService.sendLoginOtp(email, otp),
    );

    if (process.env.AUTH_CREDENTIAL_BACKFILL === 'off') {
      this.logger.warn(
        'Credential backfill disabled via AUTH_CREDENTIAL_BACKFILL=off',
      );
      return;
    }
    if (await this.prisma.isRestoreWriteBlocked()) {
      this.logger.warn(
        'Credential backfill skipped: restore write-block is active',
      );
      return;
    }
    try {
      await runCredentialBackfill(this.prisma, { logger: this.logger });
    } catch (err) {
      // DB-wide failure: fail the boot loudly rather than serve a
      // deployment where legacy users cannot sign in (PLAN.md §3).
      const e = err as { name?: string; code?: string; message?: string };
      this.logger.error(`Credential backfill failed: ${e?.name ?? 'Error'}${e?.code ? ` code=${e.code}` : ''} ${e?.message ?? String(err)}`, err);
      throw err;
    }
  }
}

@Module({
  imports: [EmailModule],
  controllers: [LoginMethodsController],
  providers: [BetterAuthBootService],
})
export class BetterAuthModule {}
