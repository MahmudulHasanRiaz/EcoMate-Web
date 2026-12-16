import { Module } from '@nestjs/common';
import { OrdersController } from './orders.controller';
import { OrderStatusController } from './order-status.controller';
import { OrdersService } from './orders.service';
import { CustomizationService } from '../customization/customization.service';
import { OrderOthersService } from './order-others.service';
import { OrderEditLockService } from './order-edit-lock.service';
import { OrdersEventService } from './orders-event.service';
import { OrderStaffPerformanceService } from './order-staff-performance.service';
import { AnalyticsBackfillService } from './analytics-backfill.service';
import { TrackingModule } from '../tracking/tracking.module';
import { CustomersModule } from '../customers/customers.module';
import { SalesChannelModule } from '../sales-channel/sales-channel.module';
import { InventoryModule } from '../inventory/inventory.module';
import { CouponsModule } from '../coupons/coupons.module';
import { DiscountsModule } from '../discounts/discounts.module';
import { BlockedEntriesModule } from '../blocked-entries/blocked-entries.module';
import { MarketingModule } from '../marketing/marketing.module';
import { CommissionsModule } from '../commissions/commissions.module';
import { CodMismatchModule } from '../cod-mismatch/cod-mismatch.module';
import { DispatchCancelModule } from '../dispatch-cancel/dispatch-cancel.module';
import { AccountingModule } from '../accounting/accounting.module';
import { ReferralsModule } from '../referrals/referrals.module';

@Module({
  controllers: [OrdersController, OrderStatusController],
  providers: [
    OrdersService,
    OrdersEventService,
    OrderEditLockService,
    OrderOthersService,
    OrderStaffPerformanceService,
    // P12/Q-S3: automatic idempotent historical backfill on boot.
    AnalyticsBackfillService,
    CustomizationService,
  ],
  exports: [
    OrdersService,
    OrderEditLockService,
    OrdersEventService,
    OrderOthersService,
    OrderStaffPerformanceService,
  ],
  imports: [
    TrackingModule,
    CustomersModule,
    SalesChannelModule,
    InventoryModule,
    BlockedEntriesModule,
    CouponsModule,
    DiscountsModule,
    MarketingModule,
    CommissionsModule,
    CodMismatchModule,
    DispatchCancelModule,
    AccountingModule,
    // Referral auto-issuance order hook (acyclic: ReferralsModule imports
    // nothing from orders). OrdersService injects ReferralsService
    // @Optional; the hook itself is licence/settings/trigger-conditional.
    ReferralsModule,
  ],
})
export class OrdersModule {}
