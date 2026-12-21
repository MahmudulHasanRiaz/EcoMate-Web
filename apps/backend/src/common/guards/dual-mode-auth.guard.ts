import {
  Injectable,
  ExecutionContext,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { fromNodeHeaders } from 'better-auth/node';
import { auth } from '../../better-auth/auth.config';
import { PrismaService } from '../../prisma/prisma.service';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';

/**
 * Better Auth session guard (legacy Bearer JWT acceptance removed —
 * Better Auth only). The historical class/file name is kept to avoid
 * churn across app.module and call-site comments; there is no second
 * mode anymore.
 */
@Injectable()
export class DualModeAuthGuard {
  constructor(
    private readonly reflector: Reflector,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    const request = context.switchToHttp().getRequest();

    // Better Auth session (role/permissions attached directly to user by customSession plugin)
    const headers = fromNodeHeaders(request.headers);
    const session = await auth.api.getSession({ headers }).catch(() => null);

    const sessionUser = session?.user;
    if (sessionUser) {
      const userProfile = await this.prisma.userProfile.findFirst({
        where: { betterAuthUserId: sessionUser.id },
      });

      if (userProfile) {
        // Check account status — prevents deactivated/locked users from accessing API via BA session
        if (userProfile.status !== 'active') {
          throw new UnauthorizedException('Account is not active');
        }
        if (userProfile.lockoutUntil && userProfile.lockoutUntil > new Date()) {
          throw new UnauthorizedException('Account is temporarily locked');
        }
        request.user = {
          ...userProfile,
          userId: userProfile.id,
          permissions: (session.user as any).permissions || [],
          betterAuthSession: session,
        };
      } else {
        // Auto-create UserProfile for social-login / BA-only users
        try {
          const nameParts = (
            sessionUser.name ||
            sessionUser.email ||
            'User'
          ).split(' ');
          const firstName = nameParts[0] || 'User';
          const lastName = nameParts.slice(1).join(' ') || 'User';
          const baseUsername = (sessionUser.email || 'user').split('@')[0];
          let username = baseUsername;
          let counter = 1;
          while (
            await this.prisma.userProfile.findUnique({ where: { username } })
          ) {
            username = `${baseUsername}${counter++}`;
          }

          const newProfile = await this.prisma.userProfile.create({
            data: {
              firstName,
              lastName,
              username,
              email: sessionUser.email || '',
              phoneNumber: '',
              password: '',
              role: (sessionUser as any).role || 'customer',
              emailVerified: sessionUser.emailVerified || false,
              betterAuthUserId: sessionUser.id,
            },
          });

          await this.prisma.userSettings.create({
            data: { userId: newProfile.id },
          });

          request.user = {
            ...newProfile,
            userId: newProfile.id,
            permissions: (session.user as any).permissions || [],
            betterAuthSession: session,
          };
        } catch {
          // Race condition: another concurrent request created the UserProfile first.
          // Retry findFirst to get the existing record.
          const existing = await this.prisma.userProfile.findFirst({
            where: { betterAuthUserId: sessionUser.id },
          });
          if (!existing) {
            throw new UnauthorizedException('Failed to create user profile');
          }
          // The race-retry profile gets the same status/lockout gate as the
          // primary BA path — a deactivated account must not slip in here.
          if (existing.status !== 'active') {
            throw new UnauthorizedException('Account is not active');
          }
          if (existing.lockoutUntil && existing.lockoutUntil > new Date()) {
            throw new UnauthorizedException('Account is temporarily locked');
          }
          request.user = {
            ...existing,
            userId: existing.id,
            permissions: (session.user as any).permissions || [],
            betterAuthSession: session,
          };
        }
      }
      return true;
    }

    // Public routes: allow through
    if (isPublic) return true;

    // 401 so clients can run Better Auth session recovery and replay once
    throw new UnauthorizedException('Authentication required');
  }
}
