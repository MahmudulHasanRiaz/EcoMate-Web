import {
  Controller,
  Post,
  Get,
  Put,
  Body,
  Res,
  Req,
  HttpCode,
  HttpStatus,
  ForbiddenException,
} from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { AuthService } from './auth.service';
import { LoginDto } from './dto/login.dto';
import { RegisterDto } from './dto/register.dto';
import { ChangePasswordDto } from './dto/change-password.dto';
import { ForgotPasswordDto } from './dto/forgot-password.dto';
import { VerifyOtpDto } from './dto/verify-otp.dto';
import { ResetPasswordDto } from './dto/reset-password.dto';
import { VerifyEmailDto } from './dto/verify-email.dto';
import { UpdateProfileDto } from './dto/update-profile.dto';
import { Public } from '../common/decorators/public.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { RateLimitPolicy } from '../common/rate-limit/rate-limit-policy.decorator';
import { SecurityService } from '../security/security.service';
import {
  resolveSocialProviders,
  SOCIAL_PROVIDER_LABELS,
} from '../better-auth/social-providers';

@Controller('auth')
export class AuthController {
  constructor(
    private readonly authService: AuthService,
    private readonly security: SecurityService,
  ) {}

  @Public()
  @RateLimitPolicy('auth')
  @Post('register')
  async register(@Body() dto: RegisterDto) {
    // Better Auth only: no legacy tokens minted, returned or cookied.
    const result = await this.authService.register(dto);
    return { user: result.user };
  }

  @Public()
  @RateLimitPolicy('auth')
  @Post('login')
  @HttpCode(HttpStatus.OK)
  async login(@Body() dto: LoginDto, @Req() req: any) {
    try {
      const result = await this.authService.login(dto);
      return { user: result.user };
    } catch (error) {
      const ip = req?.ip || '';
      if (ip) this.security.recordFailedLogin(ip);
      throw error;
    }
  }

  @RateLimitPolicy('auth')
  @Public()
  @Post('admin-login')
  @HttpCode(HttpStatus.OK)
  async adminLogin(@Body() dto: LoginDto, @Req() req: any) {
    try {
      const result = await this.authService.adminLogin(dto);
      return { user: result.user };
    } catch (error) {
      const ip = req?.ip || '';
      if (ip && !(error instanceof ForbiddenException)) {
        this.security.recordFailedLogin(ip);
      }
      throw error;
    }
  }

  @RateLimitPolicy('auth')
  @Post('logout')
  @HttpCode(HttpStatus.OK)
  async logout(
    @CurrentUser() user: { userId: string },
    @Res({ passthrough: true }) res: FastifyReply,
    @Req() req: any,
    @Body() body?: { logoutAllDevices?: boolean },
  ) {
    // Purge any pre-cutover legacy refresh cookie/rows; the BA session
    // itself is revoked via Better Auth sign-out on the client.
    const refreshToken = req.cookies?.['refreshToken'];
    await this.authService.logout(user.userId, refreshToken, body?.logoutAllDevices);
    res.clearCookie('refreshToken', { path: '/api/auth/', sameSite: 'lax' });
    return { message: 'Logged out successfully' };
  }

  /**
   * Public list of social providers the customer login may offer.
   *
   * Resolved by the SAME module the Better Auth handler uses
   * (resolveSocialProviders), so the widget can never show a provider
   * that cannot actually sign in: a provider appears here only when it
   * is enabled AND has valid credentials (Admin Settings row, or the
   * pre-existing AUTH_* env vars when no row exists). Returns ids +
   * labels only — never credentials, never the credential source.
   */
  @Public()
  @RateLimitPolicy('auth')
  @Get('providers')
  async providers() {
    const { providers } = await resolveSocialProviders();
    return providers.map((p) => ({
      id: p.id,
      label: SOCIAL_PROVIDER_LABELS[p.id],
    }));
  }

  @RateLimitPolicy('auth')
  @Get('me')
  async me(@CurrentUser() user: any) {
    const profile = await this.authService.me(user.userId);
    // Include permissions from BA customSession, or compute them when
    // the session did not attach any. Shared computation in AuthService.
    let permissions = user.permissions;
    if (!permissions || !Array.isArray(permissions)) {
      permissions = await this.authService.computePermissionsForUser(user);
    }
    return { ...profile, permissions };
  }

  @RateLimitPolicy('auth')
  @Put('me')
  @HttpCode(HttpStatus.OK)
  async updateProfile(
    @CurrentUser() user: { userId: string },
    @Body() dto: UpdateProfileDto,
  ) {
    return this.authService.updateProfile(user.userId, dto);
  }

  @RateLimitPolicy('auth')
  @Post('change-password')
  @HttpCode(HttpStatus.OK)
  async changePassword(
    @CurrentUser() user: { userId: string },
    @Body() dto: ChangePasswordDto,
  ) {
    return this.authService.changePassword(user.userId, dto);
  }

  @Public()
  @RateLimitPolicy('auth')
  @Post('forgot-password')
  @HttpCode(HttpStatus.OK)
  async forgotPassword(@Body() dto: ForgotPasswordDto) {
    return this.authService.forgotPassword(dto.email);
  }

  @Public()
  @RateLimitPolicy('auth')
  @Post('verify-otp')
  @HttpCode(HttpStatus.OK)
  async verifyOtp(@Body() dto: VerifyOtpDto) {
    return this.authService.verifyOtp(dto.email, dto.otp);
  }

  @Public()
  @RateLimitPolicy('auth')
  @Post('reset-password')
  @HttpCode(HttpStatus.OK)
  async resetPassword(@Body() dto: ResetPasswordDto) {
    return this.authService.resetPassword(dto.token, dto.password);
  }

  @Public()
  @RateLimitPolicy('auth')
  @Post('verify-email')
  @HttpCode(HttpStatus.OK)
  async verifyEmail(@Body() dto: VerifyEmailDto) {
    return this.authService.verifyEmail(dto.token);
  }
}
