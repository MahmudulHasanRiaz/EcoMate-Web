import {
  Controller,
  Get,
  Put,
  Body,
  Param,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { RequiresFeature } from '@ecomate/feature-flags';
import { Permissions } from '../common/decorators/permissions.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { UpdateOrderStatusDto } from './dto/update-order-status.dto';
import { withCanonicalNextStatuses } from './order-transitions';

@Controller('order-statuses')
@RequiresFeature('admin_orders')
export class OrderStatusController {
  constructor(private readonly prisma: PrismaService) {}

  @Roles('superadmin', 'admin', 'employee')
  @Get()
  async findAll() {
    const rows = await this.prisma.orderStatus.findMany({
      orderBy: { sortOrder: 'asc' },
    });
    // Canonical statuses report the transitions the runtime gate enforces;
    // the DB row remains the record for unknown/custom statuses.
    return rows.map((row) => withCanonicalNextStatuses(row, rows));
  }

  @Permissions('edit_orders')
  @Put(':id')
  async update(@Param('id') id: string, @Body() dto: UpdateOrderStatusDto) {
    const existing = await this.prisma.orderStatus.findUnique({
      where: { id },
    });
    if (!existing) throw new NotFoundException(`Order status ${id} not found`);

    if (dto.nextStatuses) {
      const valid = await this.prisma.orderStatus.count({
        where: { id: { in: dto.nextStatuses } },
      });
      if (valid !== dto.nextStatuses.length) {
        throw new BadRequestException(
          'One or more nextStatuses IDs are invalid',
        );
      }
    }

    const updated = await this.prisma.orderStatus.update({
      where: { id },
      data: dto as any,
    });
    const rows = await this.prisma.orderStatus.findMany({
      orderBy: { sortOrder: 'asc' },
    });
    return withCanonicalNextStatuses(updated, rows);
  }
}
