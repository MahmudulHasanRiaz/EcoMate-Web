import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Put,
} from '@nestjs/common';
import { Permissions } from '../common/decorators/permissions.decorator';
import { Public } from '../common/decorators/public.decorator';
import { RequiresFeature } from '@ecomate/feature-flags';
import { RateLimitPolicy } from '../common/rate-limit/rate-limit-policy.decorator';
import { DiscountsService } from './discounts.service';
import {
  CreateDiscountDto,
  EvaluateDiscountsDto,
  UpdateDiscountDto,
} from './dto/discount.dto';

// Admin CRUD is the admin_discount_campaigns micro (2026-12-18 audit:
// it previously rode admin_coupons, so the micro could not be disabled).
// Public evaluate/active stay under the class gate and additionally
// return empty in the service when the micro is unlicensed, so checkout
// never 403s — it simply charges no automatic discount.
@Controller('discounts')
@RequiresFeature('admin_coupons')
export class DiscountsController {
  constructor(private readonly discountsService: DiscountsService) {}

  @Permissions('view_discounts')
  @RequiresFeature('admin_discount_campaigns')
  @Get()
  async findAll() {
    return this.discountsService.findAll();
  }

  // Storefront cart/checkout evaluate automatic discounts for display —
  // public like coupon validation; the order-creation hook recomputes
  // server-side, so this endpoint can never change what is charged.
  @Public()
  @RateLimitPolicy('strict_public')
  @Post('evaluate')
  async evaluate(@Body() dto: EvaluateDiscountsDto) {
    return this.discountsService.evaluateForCart(dto);
  }

  @Public()
  @Get('active')
  async findActive() {
    return this.discountsService.findActiveSummaries();
  }

  @Permissions('view_discounts')
  @RequiresFeature('admin_discount_campaigns')
  @Get(':id')
  async findOne(@Param('id') id: string) {
    return this.discountsService.findOne(id);
  }

  @Permissions('view_discounts')
  @RequiresFeature('admin_discount_campaigns')
  @Get(':id/applications')
  async findApplications(@Param('id') id: string) {
    return this.discountsService.findApplications(id);
  }

  @Permissions('create_discounts')
  @RequiresFeature('admin_discount_campaigns')
  @Post()
  async create(@Body() dto: CreateDiscountDto) {
    return this.discountsService.create(dto);
  }

  @Permissions('edit_discounts')
  @RequiresFeature('admin_discount_campaigns')
  @Put(':id')
  async update(@Param('id') id: string, @Body() dto: UpdateDiscountDto) {
    return this.discountsService.update(id, dto);
  }

  @Permissions('delete_discounts')
  @RequiresFeature('admin_discount_campaigns')
  @Delete(':id')
  async remove(@Param('id') id: string) {
    return this.discountsService.remove(id);
  }
}
