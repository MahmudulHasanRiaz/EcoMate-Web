import {
  Injectable,
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { FeatureFlagsService } from '@ecomate/feature-flags';
import { LicenseActivationService } from './license-activation.service';
import { SKIP_LICENSE_CHECK } from '../common/decorators/skip-license-check.decorator';
import { IS_PUBLIC_KEY } from '../common/decorators/public.decorator';

const LICENSE_ERROR_MESSAGES: Record<string, string> = {
  not_found: 'License key not found in system. Please reactivate your license.',
  domain_mismatch:
    'Domain mismatch. This license is not valid for this domain.',
  expired: 'License has expired. Please renew your license to continue.',
  trial_expired:
    'Your 30-day trial has ended. Please activate a license to continue.',
  grace_expired:
    'License grace period has ended. Please reconnect to StackMate or renew your license.',
  revoked: 'License has been revoked. Please contact your service provider.',
  suspended: 'License is suspended. Please contact your service provider.',
  invalid_api_key: 'Invalid API key. Please check your license configuration.',
  unauthorized:
    'Authorization failed. Please check your license configuration.',
  unreachable:
    'Cannot reach StackMate server. The admin is locked until connectivity is restored or the license is renewed.',
  offline_cache:
    'StackMate unreachable — using cached license in read-only grace mode.',
  engine_unavailable:
    'License engine not available. Please restart the application.',
  decryption_failed:
    'Cannot decrypt stored credentials. The encryption key may have changed.',
  validation_failed: 'License validation failed. Please contact support.',
  not_verified: 'License not yet verified. Please try again shortly.',
};

const READ_ONLY_MESSAGE =
  'License is in read-only grace mode. Changes are disabled until StackMate can be reached or the license is renewed.';

const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/**
 * Paths that must keep working in every licence state, including locked:
 * /license/* so a lapsed deployment can renew/provision, /auth/* so users
 * can sign in (to reach the license screen), hydrate their session and sign
 * out. Public routes (storefront) are exempted separately via @Public, so
 * the storefront is never affected by licence state.
 */
function isLicenseExemptPath(pathname: string): boolean {
  const p = (pathname || '').split('?', 1)[0].replace(/^\/api(?=\/)/, '');
  return (
    p === '/license' ||
    p.startsWith('/license/') ||
    p === '/auth' ||
    p.startsWith('/auth/')
  );
}

@Injectable()
export class LicenseGuard implements CanActivate {
  constructor(
    private reflector: Reflector,
    private licenseActivation: LicenseActivationService,
    private featureFlags: FeatureFlagsService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (process.env.SKIP_LICENSE_CHECK === 'true') return true;

    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const skipLicense = this.reflector.getAllAndOverride<boolean>(
      SKIP_LICENSE_CHECK,
      [context.getHandler(), context.getClass()],
    );
    if (skipLicense) return true;

    const request = context.switchToHttp().getRequest();
    if (isLicenseExemptPath(request?.url || '')) return true;

    const method = String(request?.method || 'GET').toUpperCase();
    const runtime = this.featureFlags.getRuntimeStatus?.();
    const state = runtime?.state;

    // State decided at boot / periodic revalidation by LicenseService —
    // the guard never revalidates against StackMate per request.
    if (state === 'active' || state === 'trial' || state === 'demo') {
      return true;
    }
    if (state === 'locked' || state === 'expired' || state === 'invalid') {
      const code = this.featureFlags.getLicense()?.code;
      throw new ForbiddenException(
        (code && LICENSE_ERROR_MESSAGES[code]) ||
          'This EcoMate installation requires a valid license. Please contact your service provider.',
      );
    }
    if (state === 'grace' || state === 'readOnly' || runtime?.readOnly) {
      // Admin read-only: reads pass, mutations are blocked (except the
      // exempt /license/* and /auth/* handled above).
      if (!MUTATING_METHODS.has(method)) return true;
      throw new ForbiddenException(READ_ONLY_MESSAGE);
    }

    // Uninitialized (boot validation still running or trial disabled):
    // fall back to the stored activation row, as before.
    try {
      const activation = await this.licenseActivation.find();
      if (!activation) {
        throw new ForbiddenException(
          process.env.NODE_ENV === 'production'
            ? 'This EcoMate installation requires a valid license. Please contact your service provider.'
            : 'License not activated. Please activate your license to continue.',
        );
      }

      if (activation.status !== 'active') {
        const code = activation.errorMessage || 'inactive';
        const message =
          LICENSE_ERROR_MESSAGES[code] ||
          `License is ${activation.status}: ${code}`;
        throw new ForbiddenException(message);
      }

      const lic = this.featureFlags.getLicense();
      if (lic && !lic.valid) {
        const code = lic.code || 'unknown';
        if (code !== 'not_verified' && code !== 'engine_unavailable') {
          const message =
            LICENSE_ERROR_MESSAGES[code] || `License error: ${code}`;
          throw new ForbiddenException(message);
        }
      }

      return true;
    } catch (err) {
      if (err instanceof ForbiddenException) throw err;
      throw new ServiceUnavailableException(
        'License check temporarily unavailable. Please try again.',
      );
    }
  }
}
