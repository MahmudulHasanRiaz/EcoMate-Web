import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import {
  encryptAuthSecret,
  decryptAuthSecret,
} from './crypto';

@Injectable()
export class AuthSettingsService {
  constructor(private prisma: PrismaService) {}

  async findAll() {
    const settings = await this.prisma.authSettings.findMany();
    return settings.map((s) => ({
      ...s,
      clientId: decryptAuthSecret(s.clientId),
      clientSecret: s.clientSecret ? decryptAuthSecret(s.clientSecret) : '',
    }));
  }

  async upsert(
    providerName: string,
    data: { isEnabled?: boolean; clientId?: string; clientSecret?: string },
  ) {
    const updateData: any = {};
    if (data.isEnabled !== undefined) updateData.isEnabled = data.isEnabled;
    if (data.clientId !== undefined)
      updateData.clientId = encryptAuthSecret(data.clientId);
    if (data.clientSecret !== undefined)
      updateData.clientSecret = encryptAuthSecret(data.clientSecret);

    return this.prisma.authSettings.upsert({
      where: { providerName },
      create: { providerName, ...updateData },
      update: updateData,
    });
  }
}
