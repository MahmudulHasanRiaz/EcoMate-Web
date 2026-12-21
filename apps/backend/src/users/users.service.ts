import {
  Injectable,
  Logger,
  NotFoundException,
  ConflictException,
  BadRequestException,
  ForbiddenException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { CreateUserDto } from './dto/create-user.dto';
import { UpdateUserDto } from './dto/update-user.dto';
import { normalizePhone } from '../common/utils/phone-utils';
import * as bcrypt from 'bcryptjs';
import { randomUUID } from 'crypto';
import { Prisma, UserRole, UserStatus } from '@prisma/client';
import { baPrisma } from '../better-auth/prisma';
import { hashPassword } from 'better-auth/crypto';

const USER_SELECT = {
  id: true,
  firstName: true,
  lastName: true,
  username: true,
  email: true,
  phoneNumber: true,
  status: true,
  role: true,
  createdAt: true,
  updatedAt: true,
} as const;

type UserActor =
  | { userId?: string; id?: string; role?: string }
  | null
  | undefined;

@Injectable()
export class UsersService {
  constructor(private readonly prisma: PrismaService) {}

  private actorId(actor: UserActor): string | undefined {
    return actor?.userId ?? actor?.id;
  }

  /**
   * Safety gate for moving a user to a non-active status. Applied by
   * deactivate(), status-changing update() calls, and bulkUpdateStatus().
   */
  private async assertCanDeactivate(
    actor: UserActor,
    target: { id: string; role: string; status: string },
  ): Promise<void> {
    if (this.actorId(actor) === target.id) {
      throw new ForbiddenException('You cannot deactivate your own account');
    }
    if (target.role === 'superadmin' && actor?.role !== 'superadmin') {
      throw new ForbiddenException(
        'Only a superadmin can deactivate a superadmin account',
      );
    }
    if (target.role === 'superadmin' && target.status === 'active') {
      const activeSuperadmins = await this.prisma.userProfile.count({
        where: { role: 'superadmin', status: 'active' },
      });
      if (activeSuperadmins <= 1) {
        throw new ForbiddenException(
          'Cannot deactivate the last active superadmin',
        );
      }
    }
  }

  private assertCanReactivate(
    actor: UserActor,
    target: { role: string },
  ): void {
    if (target.role === 'superadmin' && actor?.role !== 'superadmin') {
      throw new ForbiddenException(
        'Only a superadmin can reactivate a superadmin account',
      );
    }
  }

  /**
   * Kill every live session for a profile: legacy refresh tokens (JWT path)
   * and Better Auth sessions. Runs on the caller's transaction client when
   * given one so revocation lands with the status change.
   */
  private async revokeSessions(
    client: Prisma.TransactionClient,
    profile: { id: string; betterAuthUserId?: string | null },
  ): Promise<void> {
    await client.refreshToken.deleteMany({ where: { userId: profile.id } });
    if (profile.betterAuthUserId) {
      const sessionDelegate =
        client.betterAuthSession ?? baPrisma.betterAuthSession;
      await sessionDelegate.deleteMany({
        where: { userId: profile.betterAuthUserId },
      });
    }
  }

  private readonly ALLOWED_SORT_FIELDS = [
    'createdAt',
    'updatedAt',
    'firstName',
    'lastName',
    'email',
    'username',
    'role',
    'status',
  ];

  async findAll(query: {
    page?: number;
    perPage?: number;
    search?: string;
    status?: string;
    role?: string;
    sort?: string;
    order?: string;
  }) {
    const page = Math.max(query.page || 1, 1);
    const perPage = Math.min(Math.max(query.perPage || 10, 1), 100);
    const skip = (page - 1) * perPage;

    const where: any = {};
    if (query.search) {
      where.OR = [
        { firstName: { contains: query.search, mode: 'insensitive' } },
        { lastName: { contains: query.search, mode: 'insensitive' } },
        { username: { contains: query.search, mode: 'insensitive' } },
        { email: { contains: query.search, mode: 'insensitive' } },
      ];
    }
    if (query.status) {
      where.status = query.status;
    }
    if (query.role) {
      if (query.role === 'all_except_customer') {
        where.role = { not: 'customer' };
      } else if (query.role !== 'all') {
        where.role = query.role;
      }
    }

    const orderBy: any = {};
    const sortField =
      query.sort && this.ALLOWED_SORT_FIELDS.includes(query.sort)
        ? query.sort
        : 'createdAt';
    const sortOrder = query.order === 'asc' ? 'asc' : 'desc';
    orderBy[sortField] = sortOrder;

    const [users, total] = await Promise.all([
      this.prisma.userProfile.findMany({
        where,
        skip,
        take: perPage,
        orderBy,
        select: {
          id: true,
          firstName: true,
          lastName: true,
          username: true,
          email: true,
          phoneNumber: true,
          status: true,
          role: true,
          createdAt: true,
          updatedAt: true,
        },
      }),
      this.prisma.userProfile.count({ where }),
    ]);

    return {
      data: users,
      meta: {
        total,
        page,
        perPage,
        totalPages: Math.ceil(total / perPage),
      },
    };
  }

  async findByEmail(email: string) {
    const user = await this.prisma.userProfile.findUnique({
      where: { email },
      select: {
        id: true,
        firstName: true,
        lastName: true,
        username: true,
        email: true,
        phoneNumber: true,
        status: true,
        role: true,
        createdAt: true,
        updatedAt: true,
      },
    });

    if (!user) {
      throw new NotFoundException('User not found');
    }

    return user;
  }

  async findOne(id: string) {
    const user = await this.prisma.userProfile.findUnique({
      where: { id },
      select: {
        id: true,
        firstName: true,
        lastName: true,
        username: true,
        email: true,
        phoneNumber: true,
        status: true,
        role: true,
        createdAt: true,
        updatedAt: true,
      },
    });

    if (!user) {
      throw new NotFoundException('User not found');
    }

    return user;
  }

  async create(dto: CreateUserDto) {
    const existingUser = await this.prisma.userProfile.findFirst({
      where: {
        OR: [{ email: dto.email }, { username: dto.username }],
      },
    });

    if (existingUser) {
      throw new ConflictException(
        'User with this email or username already exists',
      );
    }

    const normalizedPhone = normalizePhone(dto.phoneNumber);
    if (!normalizedPhone) throw new BadRequestException('Invalid phone number');

    const hashedPassword = await bcrypt.hash(dto.password, 12);

    return this.prisma.$transaction(async (tx) => {
      const user = await tx.userProfile.create({
        data: {
          firstName: dto.firstName,
          lastName: dto.lastName,
          username: dto.username,
          email: dto.email,
          phoneNumber: normalizedPhone,
          password: hashedPassword,
          role: dto.role,
        },
        select: {
          id: true,
          firstName: true,
          lastName: true,
          username: true,
          email: true,
          phoneNumber: true,
          status: true,
          role: true,
          createdAt: true,
          updatedAt: true,
        },
      });

      await tx.userSettings.create({
        data: { userId: user.id },
      });

      try {
        const baHashedPassword = await hashPassword(dto.password);
        const baUserData: any = {
          id: randomUUID(),
          name: `${dto.firstName} ${dto.lastName}`,
          email: dto.email,
          emailVerified: false,
          role: dto.role,
        };
        const baUser = await baPrisma.betterAuthUser.create({
          data: baUserData,
        });
        await baPrisma.betterAuthAccount.create({
          data: {
            id: randomUUID(),
            userId: baUser.id,
            accountId: baUser.id,
            providerId: 'credential',
            password: baHashedPassword,
          },
        });
        await tx.userProfile.update({
          where: { id: user.id },
          data: { betterAuthUserId: baUser.id },
        });
      } catch (err) {
        console.warn(`Failed to create BA user for ${dto.email}`, err);
      }

      return user;
    });
  }

  async update(actor: UserActor, id: string, dto: UpdateUserDto) {
    const existingUser = await this.prisma.userProfile.findUnique({
      where: { id },
    });

    if (!existingUser) {
      throw new NotFoundException('User not found');
    }

    if (dto.email && dto.email !== existingUser.email) {
      const emailTaken = await this.prisma.userProfile.findUnique({
        where: { email: dto.email },
      });
      if (emailTaken) {
        throw new ConflictException('Email already in use');
      }
    }

    if (dto.username && dto.username !== existingUser.username) {
      const usernameTaken = await this.prisma.userProfile.findUnique({
        where: { username: dto.username },
      });
      if (usernameTaken) {
        throw new ConflictException('Username already in use');
      }
    }

    // Status changes through update() go through the same safety gate as
    // deactivate()/reactivate() — update() must not be a bypass.
    const statusChanges =
      dto.status !== undefined && dto.status !== existingUser.status;
    const deactivates = statusChanges && dto.status !== 'active';
    const reactivates = statusChanges && dto.status === 'active';
    if (deactivates) {
      await this.assertCanDeactivate(actor, existingUser);
    }
    if (reactivates) {
      this.assertCanReactivate(actor, existingUser);
    }

    const data: any = {};
    if (dto.firstName !== undefined) data.firstName = dto.firstName;
    if (dto.lastName !== undefined) data.lastName = dto.lastName;
    if (dto.username !== undefined) data.username = dto.username;
    if (dto.email !== undefined) data.email = dto.email;
    if (dto.phoneNumber !== undefined) {
      const normalizedPhone = normalizePhone(dto.phoneNumber);
      if (!normalizedPhone)
        throw new BadRequestException('Invalid phone number');
      data.phoneNumber = normalizedPhone;
    }
    if (dto.status !== undefined) data.status = dto.status;
    if (dto.role !== undefined) data.role = dto.role;
    if (reactivates) {
      data.lockoutUntil = null;
      data.failedLoginAttempts = 0;
    }
    if (dto.password) {
      data.password = await bcrypt.hash(dto.password, 12);
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      const result = await tx.userProfile.update({
        where: { id },
        data,
        select: USER_SELECT,
      });
      // A status flip to non-active kills live sessions in the same
      // operation as the flip itself.
      if (deactivates) {
        await this.revokeSessions(tx, existingUser);
      }
      return result;
    });

    // Sync to BA. A password reset MUST land on a BA credential row:
    // previously updateMany silently updated 0 rows when the credential
    // row (or the whole BA user / link) was missing, the admin saw
    // success, and the user still got "invalid password" (avelto
    // 2026-12-21). Ensure BA user + credential row exist, clear the
    // failed-login lockout, and fail loudly if the reset cannot land.
    if (dto.password || existingUser.betterAuthUserId) {
      try {
        let baUserId: string | null = existingUser.betterAuthUserId ?? null;
        if (baUserId) {
          const linked = await baPrisma.betterAuthUser.findUnique({
            where: { id: baUserId },
            select: { id: true },
          });
          if (!linked) baUserId = null; // stale link, repair below
        }
        if (!baUserId && dto.password) {
          const byEmail = await baPrisma.betterAuthUser.findFirst({
            where: {
              email: {
                equals: updated.email,
                mode: 'insensitive' as const,
              },
            },
            select: { id: true },
          });
          if (byEmail) {
            baUserId = byEmail.id;
          } else {
            const created = await baPrisma.betterAuthUser.create({
              data: {
                id: randomUUID(),
                name: `${updated.firstName} ${updated.lastName}`,
                email: String(updated.email).trim().toLowerCase(),
                emailVerified: false,
                role: updated.role,
              },
            });
            baUserId = created.id;
          }
          await this.prisma.userProfile.update({
            where: { id },
            data: { betterAuthUserId: baUserId },
          });
        }
        if (baUserId) {
          const baUserData: any = {};
          if (dto.firstName !== undefined || dto.lastName !== undefined) {
            baUserData.name = `${updated.firstName} ${updated.lastName}`;
          }
          if (dto.email !== undefined)
            baUserData.email = dto.email.trim().toLowerCase();
          if (dto.role !== undefined) baUserData.role = dto.role;
          if (Object.keys(baUserData).length > 0) {
            await baPrisma.betterAuthUser.update({
              where: { id: baUserId },
              data: baUserData,
            });
          }
          if (dto.password) {
            const baHashedPassword = await hashPassword(dto.password);
            const res = await baPrisma.betterAuthAccount.updateMany({
              where: {
                userId: baUserId,
                providerId: { in: ['credential', 'email'] },
              },
              data: { password: baHashedPassword },
            });
            if (res.count === 0) {
              await baPrisma.betterAuthAccount.create({
                data: {
                  id: randomUUID(),
                  userId: baUserId,
                  accountId: baUserId,
                  providerId: 'credential',
                  password: baHashedPassword,
                },
              });
            }
            // Admin reset also unlocks: a user locked by failed
            // attempts must be able to sign in with the new password
            // immediately, not after the lockout window.
            await this.prisma.userProfile.update({
              where: { id },
              data: { failedLoginAttempts: 0, lockoutUntil: null },
            });
          }
        }
      } catch (err) {
        if (dto.password) {
          throw new BadRequestException(
            'Password could not be synced to the sign-in system. Please retry; if it persists, contact support.',
          );
        }
        console.warn(`Failed to sync BA user for ${id}`, err);
      }
    }

    // A password change must not leave stolen sessions alive: revoke after
    // the new password has synced (idempotent if the status flip already
    // revoked inside the transaction above).
    if (dto.password) {
      await this.revokeSessions(this.prisma, existingUser);
    }

    return updated;
  }

  async deactivate(actor: UserActor, id: string) {
    const target = await this.prisma.userProfile.findUnique({
      where: { id },
    });
    if (!target) {
      throw new NotFoundException('User not found');
    }

    await this.assertCanDeactivate(actor, target);

    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.userProfile.update({
        where: { id },
        data: { status: UserStatus.inactive },
        select: USER_SELECT,
      });
      await this.revokeSessions(tx, target);
      return updated;
    });
  }

  async reactivate(actor: UserActor, id: string) {
    const target = await this.prisma.userProfile.findUnique({
      where: { id },
    });
    if (!target) {
      throw new NotFoundException('User not found');
    }

    this.assertCanReactivate(actor, target);

    // Sessions revoked at deactivation stay revoked — reactivation only
    // flips status and clears lockout state; the user signs in fresh.
    return this.prisma.userProfile.update({
      where: { id },
      data: {
        status: UserStatus.active,
        lockoutUntil: null,
        failedLoginAttempts: 0,
      },
      select: USER_SELECT,
    });
  }

  async bulkUpdateStatus(actor: UserActor, ids: string[], status: string) {
    if (!Object.values(UserStatus).includes(status as UserStatus)) {
      throw new BadRequestException('Invalid user status');
    }
    const nextStatus = status as UserStatus;

    const skipped: { id: string; reason: string }[] = [];
    let updated = 0;

    for (const id of ids) {
      const target = await this.prisma.userProfile.findUnique({
        where: { id },
      });
      if (!target) {
        skipped.push({ id, reason: 'User not found' });
        continue;
      }

      // Safety applies per id: an unsafe target is skipped with a reason
      // instead of failing (or silently forcing) the whole batch.
      if (nextStatus !== target.status) {
        try {
          if (nextStatus !== 'active') {
            await this.assertCanDeactivate(actor, target);
          } else {
            this.assertCanReactivate(actor, target);
          }
        } catch (err) {
          skipped.push({
            id,
            reason:
              err instanceof Error ? err.message : 'Status change not allowed',
          });
          continue;
        }
      }

      await this.prisma.$transaction(async (tx) => {
        await tx.userProfile.update({
          where: { id },
          data:
            nextStatus === 'active'
              ? {
                  status: nextStatus,
                  lockoutUntil: null,
                  failedLoginAttempts: 0,
                }
              : { status: nextStatus },
        });
        if (nextStatus !== 'active') {
          await this.revokeSessions(tx, target);
        }
      });
      updated++;
    }

    return {
      message:
        skipped.length > 0
          ? `${updated} users updated successfully, ${skipped.length} skipped`
          : `${updated} users updated successfully`,
      updated,
      skipped,
    };
  }
}
