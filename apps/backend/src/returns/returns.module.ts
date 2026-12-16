import { Module } from '@nestjs/common';
import { ReturnsController } from './returns.controller';
import { ReturnsService } from './returns.service';
import { ReferralsModule } from '../referrals/referrals.module';

@Module({
  controllers: [ReturnsController],
  providers: [ReturnsService],
  exports: [ReturnsService],
  // Referral auto-issuance on partial-return Delivered (acyclic:
  // ReferralsModule imports nothing from returns/orders).
  imports: [ReferralsModule],
})
export class ReturnsModule {}
