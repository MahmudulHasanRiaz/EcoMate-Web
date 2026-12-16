import { Controller, Get, Post, Body, Req } from '@nestjs/common';
import { LicenseService, normalizeDomain } from './license.service';
import { ActivateLicenseDto } from './dto/activate-license.dto';
import { DemoProvisionDto } from './dto/demo-provision.dto';
import { SkipLicenseCheck } from '../common/decorators/skip-license-check.decorator';
import { Permissions } from '../common/decorators/permissions.decorator';
import { Public } from '../common/decorators/public.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';

@Controller('license')
export class LicenseController {
  constructor(private licenseService: LicenseService) {}

  /**
   * Activate or replace the license.
   *
   * Requires an admin session. This endpoint used to be @Public(), which meant
   * any anonymous visitor who could reach the backend could overwrite the
   * license of a live deployment: @Public short-circuits DualModeAuthGuard
   * before any token is examined, and with no @Roles metadata the remaining
   * guards all pass too.
   *
   * There is deliberately no anonymous bootstrap path. A fresh deployment seeds
   * its super admin from ADMIN_EMAIL/ADMIN_PASSWORD at startup, so an owner
   * signs in with those credentials and activates here. Adding a bypass to
   * make first-run easier would reintroduce exactly the hole this closes.
   *
   * @SkipLicenseCheck is required: a deployment whose license has lapsed must
   * still be able to renew it, or it would be permanently unrecoverable.
   */
  @SkipLicenseCheck()
  @Post('activate')
  @Permissions('manage_license')
  async activate(@Body() dto: ActivateLicenseDto, @Req() req: any) {
    const domain = normalizeDomain(req?.hostname) || undefined;
    return this.licenseService.activateWithStackMate(
      dto.licenseKey,
      domain || '',
      dto.apiKey,
      req.user?.userId,
      req.ip,
    );
  }

  /**
   * Re-verify the stored license against the license server.
   *
   * Passes the *current* hostname so a redeploy behind a different host can
   * re-validate; the service falls back to the stored domain on a mismatch.
   */
  /**
   * Provision a local demo licence for this domain. Hard-gated in the
   * service behind LICENSE_DEMO_MODE=true (403 otherwise) and requires the
   * same manage_license permission as activation. SkipLicenseCheck so a
   * fresh/locked demo install can be provisioned.
   */
  @SkipLicenseCheck()
  @Post('demo-provision')
  @Permissions('manage_license')
  async demoProvision(@Body() dto: DemoProvisionDto, @Req() req: any) {
    return this.licenseService.demoProvision(
      dto || {},
      normalizeDomain(req?.hostname),
      req.user?.userId,
      req.ip,
    );
  }

  @SkipLicenseCheck()
  @Post('sync')
  @Permissions('manage_license')
  async sync(@Req() req: any) {
    return this.licenseService.sync(normalizeDomain(req?.hostname));
  }

  /**
   * License status.
   *
   * Public, because the admin app calls it before a user is signed in — the
   * sign-in screen shows whether the deployment is licensed. So the anonymous
   * shape is reduced to what the UI genuinely needs to render that message.
   *
   * The previous response included the full LicenseInfo: plan name, price,
   * every unlocked feature, usage limits and the authorised domains. That is
   * reconnaissance handed to any anonymous visitor, so it now requires an admin
   * session; see getStatus({ includeDetails }).
   */
  @Public()
  @Get('status')
  getStatus(@CurrentUser() user?: any) {
    const isAdmin = user?.role === 'superadmin' || user?.role === 'admin';
    return this.licenseService.getStatus({ includeDetails: isAdmin });
  }
}