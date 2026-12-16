import { Module } from '@nestjs/common';
import { DashboardController } from './dashboard.controller';
import { DashboardService } from './dashboard.service';
import { BusinessAnalyticsModule } from '../business-analytics/business-analytics.module';

@Module({
  // BusinessAnalyticsModule exports AnalyticsDailyRollupReadService for
  // the dashboard rollup read path (Phase 5 WS-B); DashboardService
  // injects it @Optional() and falls back to live queries without it.
  imports: [BusinessAnalyticsModule],
  controllers: [DashboardController],
  providers: [DashboardService],
})
export class DashboardModule {}
