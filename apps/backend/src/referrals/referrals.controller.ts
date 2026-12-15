import { Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { Roles } from '../common/decorators/roles.decorator';
import { Public } from '../common/decorators/public.decorator';
import { RequiresFeature } from '@ecomate/feature-flags';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { ReferralsService } from './referrals.service';
import { ClaimReferralDto } from './dto/claim-referral.dto';
import { ReferralSettingsDto, SetReferralActiveDto } from './dto/referral-settings.dto';

/**
 * License gating follows the single-tenant taxonomy: the customer side is
 * the Group B micro `storefront_referral`; the admin manage side keeps the
 * existing `admin_referrals` key (which depends on `storefront_referral`),
 * so existing licenses and the sidebar gate keep working unchanged.
 */
@Controller('referrals')
export class ReferralsController {
  constructor(private readonly referralsService: ReferralsService) {}

  @Roles('superadmin', 'admin', 'employee')
  @RequiresFeature('admin_referrals')
  @Get()
  async findAll(
    @Query('page') page?: string,
    @Query('perPage') perPage?: string,
  ) {
    return this.referralsService.findAll(
      page ? parseInt(page) : 1,
      perPage ? parseInt(perPage) : 20,
    );
  }

  @Roles('superadmin', 'admin')
  @RequiresFeature('admin_referrals')
  @Get('settings')
  async getSettings() {
    return this.referralsService.getSettings();
  }

  @Roles('superadmin', 'admin')
  @RequiresFeature('admin_referrals')
  @Patch('settings')
  async updateSettings(@Body() dto: ReferralSettingsDto) {
    return this.referralsService.updateSettings(dto);
  }

  @RequiresFeature('storefront_referral')
  @Get('my')
  async getMyReferral(@CurrentUser() user: { userId: string }) {
    return this.referralsService.getOrCreateReferral(user.userId);
  }

  @Public()
  @RequiresFeature('storefront_referral')
  @Get('validate/:code')
  async validateCode(@Param('code') code: string) {
    return this.referralsService.validateCode(code);
  }

  @Public()
  @RequiresFeature('storefront_referral')
  @Post('claim')
  async claimReferral(@Body() dto: ClaimReferralDto) {
    return this.referralsService.claimReferral(dto);
  }

  /** Manual qualify/issue from admin when an order was placed offline. */
  @Roles('superadmin', 'admin')
  @RequiresFeature('admin_referrals')
  @Post('leads/:leadId/convert')
  async convertLead(@Param('leadId') leadId: string) {
    return this.referralsService.convertLead(leadId);
  }

  @Roles('superadmin', 'admin', 'employee')
  @RequiresFeature('admin_referrals')
  @Get(':id')
  async findOne(@Param('id') id: string) {
    return this.referralsService.findOne(id);
  }

  @Roles('superadmin', 'admin')
  @RequiresFeature('admin_referrals')
  @Patch(':id/active')
  async setActive(@Param('id') id: string, @Body() dto: SetReferralActiveDto) {
    return this.referralsService.setActive(id, dto.isActive);
  }

  @Roles('superadmin', 'admin', 'employee')
  @RequiresFeature('admin_referrals')
  @Get(':id/leads')
  async findLeads(
    @Param('id') id: string,
    @Query('page') page?: string,
    @Query('perPage') perPage?: string,
  ) {
    return this.referralsService.findLeads(
      id,
      page ? parseInt(page) : 1,
      perPage ? parseInt(perPage) : 20,
    );
  }
}
