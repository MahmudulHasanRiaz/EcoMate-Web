/**
 * Stores controller — Sales Channels API (Phase 7 WS-A).
 * Class licence gate `admin_stores`; per-kind micros enforced in the
 * service. Permissions (permission-catalogue `stores` module):
 * view_stores reads, manage_stores CRUD/settings/credentials,
 * sync_stores triggers. Reads never include credential values.
 */
import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { RequiresFeature } from '@ecomate/feature-flags';
import { Roles } from '../common/decorators/roles.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import {
  Permissions,
  PermissionsAny,
} from '../common/decorators/permissions.decorator';
import { STORES_FEATURE, type StoreSyncScope } from './store.constants';
import { StoresService } from './stores.service';
import { StoreSyncService } from './sync/store-sync.service';
import { StoreProductsService } from './store-products.service';
import { ProviderRegistryService } from './providers/provider-registry.service';
import {
  CreateStoreDto,
  ListSyncLogsQueryDto,
  ListSyncRunsQueryDto,
  RotateStoreCredentialsDto,
  TestConnectionDto,
  TriggerSyncDto,
  UpdateStoreDto,
  UpdateStoreSettingsDto,
} from './dto/stores.dto';

@Roles('superadmin', 'admin', 'employee')
@Controller('stores')
@RequiresFeature(STORES_FEATURE)
export class StoresController {
  constructor(
    private readonly stores: StoresService,
    private readonly sync: StoreSyncService,
    private readonly products: StoreProductsService,
    private readonly registry: ProviderRegistryService,
  ) {}

  @Get()
  @PermissionsAny('view_stores', 'manage_stores', 'sync_stores')
  list() {
    return this.stores.list();
  }

  /** Declared before :id so `status` is never parsed as a store id. */
  @Get('status')
  @PermissionsAny('view_stores', 'manage_stores', 'sync_stores')
  status() {
    return this.stores.status();
  }

  /** BYO only (no central OAuth app/relay): one-click stays hidden. */
  @Get('oauth/capabilities')
  @PermissionsAny('view_stores', 'manage_stores', 'sync_stores')
  oauthCapabilities() {
    return { shopify: false, woocommerce: false };
  }

  @Post('sync-all')
  @PermissionsAny('sync_stores', 'manage_stores')
  syncAll(@Body() dto: TriggerSyncDto, @CurrentUser() user?: any) {
    const scope = (dto?.scope as string) === 'ORDERS' ? 'ORDER_INGEST' : ((dto?.scope as StoreSyncScope) ?? 'RECONCILE');
    return this.sync.triggerAll(scope, user?.userId ?? user?.id);
  }

  // ── Sync center (all stores) ──
  @Get('sync/runs')
  @PermissionsAny('view_stores', 'manage_stores', 'sync_stores')
  allRuns() { return this.products.allRuns(); }

  @Get('sync/runs/:runId/items')
  @PermissionsAny('view_stores', 'manage_stores', 'sync_stores')
  runItems(@Param('runId', ParseUUIDPipe) runId: string) { return this.products.runItems(runId); }

  @Get('sync/issues')
  @PermissionsAny('view_stores', 'manage_stores', 'sync_stores')
  issues(@Query('status') status?: string) { return this.products.issues(status); }

  @Post('sync/issues/:id/resolve')
  @Permissions('manage_stores')
  resolveIssue(@Param('id', ParseUUIDPipe) id: string) { return this.products.setIssueStatus(id, 'RESOLVED'); }

  @Post('sync/issues/:id/ignore')
  @Permissions('manage_stores')
  ignoreIssue(@Param('id', ParseUUIDPipe) id: string) { return this.products.setIssueStatus(id, 'IGNORED'); }

  @Get('sync/attempts')
  @PermissionsAny('view_stores', 'manage_stores', 'sync_stores')
  attempts(@Query('status') status?: string) { return this.products.attempts(status); }

  @Post('sync/attempts/:id/retry')
  @PermissionsAny('sync_stores', 'manage_stores')
  retryAttempt(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user?: any) {
    return this.products.retryAttempt(id, user?.userId ?? user?.id);
  }

  @Post('sync/attempts/:id/ignore')
  @Permissions('manage_stores')
  ignoreAttempt(@Param('id', ParseUUIDPipe) id: string) { return this.products.ignoreAttempt(id); }

  @Post()
  @Permissions('manage_stores')
  create(@Body() dto: CreateStoreDto, @CurrentUser() user?: any) {
    return this.stores.create(dto, user?.userId ?? user?.id);
  }

  @Get(':id')
  @PermissionsAny('view_stores', 'manage_stores', 'sync_stores')
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.stores.get(id);
  }

  @Patch(':id')
  @Permissions('manage_stores')
  update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateStoreDto) {
    return this.stores.update(id, dto);
  }

  @Put(':id/settings')
  @Permissions('manage_stores')
  updateSettings(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateStoreSettingsDto,
  ) {
    return this.stores.update(id, dto);
  }

  /** Soft disconnect: retains row/credentials/history (MT BR-09). */
  @Delete(':id')
  @Permissions('manage_stores')
  disconnect(@Param('id', ParseUUIDPipe) id: string) {
    return this.stores.disconnect(id);
  }

  @Post(':id/reconnect')
  @Permissions('manage_stores')
  reconnect(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: TestConnectionDto,
    @CurrentUser() user?: any,
  ) {
    return this.stores.reconnect(id, dto?.credentials, user?.userId ?? user?.id);
  }

  @Post(':id/ensure-webhooks')
  @Permissions('manage_stores')
  async ensureWebhooks(@Param('id', ParseUUIDPipe) id: string) {
    const store = await this.stores.mustFind(id, { licensed: true });
    const adapter = this.registry.get(store.kind);
    const credentials = await this.stores.loadSecrets(id).catch(() => null);
    if (!adapter?.ensureWebhooks || !credentials) {
      return { ok: false, configured: false, reason: !adapter ? 'adapter_not_configured' : 'credentials_missing' };
    }
    return { ok: true, ...(await adapter.ensureWebhooks({ store, credentials })) };
  }

  @Get(':id/products')
  @PermissionsAny('view_stores', 'manage_stores', 'sync_stores')
  storeProducts(@Param('id', ParseUUIDPipe) id: string, @Query() query: any) {
    return this.products.listProducts(id, query ?? {});
  }

  @Put(':id/products/:productId/availability')
  @Permissions('manage_stores')
  setAvailability(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('productId', ParseUUIDPipe) productId: string,
    @Body() dto: { available?: boolean },
  ) {
    return this.products.setAvailability(id, productId, dto?.available !== false);
  }

  @Post(':id/sync-product')
  @PermissionsAny('sync_stores', 'manage_stores')
  syncProduct(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: { productId?: string },
    @CurrentUser() user?: any,
  ) {
    return this.products.syncProduct(id, dto?.productId ?? '', user?.userId ?? user?.id);
  }

  @Get(':id/import-catalog')
  @PermissionsAny('view_stores', 'manage_stores', 'sync_stores')
  importCatalog(@Param('id', ParseUUIDPipe) id: string, @Query() query: any) {
    return this.products.importCatalog(id, query ?? {});
  }

  @Post(':id/import')
  @Permissions('manage_stores')
  startImport(@Param('id', ParseUUIDPipe) id: string, @Body() dto: any) {
    return this.products.startImport(id, dto ?? {});
  }

  /** Write-only credential rotation; response is the masked view. */
  @Post(':id/credentials')
  @Permissions('manage_stores')
  rotateCredentials(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RotateStoreCredentialsDto,
    @CurrentUser() user?: any,
  ) {
    return this.stores.rotateCredentials(id, dto.credentials, user?.userId ?? user?.id);
  }

  @Post(':id/test-connection')
  @Permissions('manage_stores')
  testConnection(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: TestConnectionDto,
  ) {
    return this.stores.testConnection(id, dto ?? {});
  }

  @Get(':id/health')
  @PermissionsAny('view_stores', 'manage_stores', 'sync_stores')
  health(@Param('id', ParseUUIDPipe) id: string) {
    return this.stores.health(id);
  }

  @Post(':id/sync')
  @PermissionsAny('sync_stores', 'manage_stores')
  triggerSync(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: TriggerSyncDto,
    @CurrentUser() user?: any,
  ) {
    return this.sync.trigger(
      id,
      ((dto?.scope as string) === 'ORDERS' ? 'ORDER_INGEST' : (dto?.scope as StoreSyncScope)) ?? 'RECONCILE',
      'MANUAL',
      user?.userId ?? user?.id,
    );
  }

  @Get(':id/sync-status')
  @PermissionsAny('view_stores', 'manage_stores', 'sync_stores')
  syncStatus(@Param('id', ParseUUIDPipe) id: string) {
    return this.sync.syncStatus(id);
  }

  @Get(':id/sync-runs')
  @PermissionsAny('view_stores', 'manage_stores', 'sync_stores')
  listRuns(
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: ListSyncRunsQueryDto,
  ) {
    return this.sync.listRuns(id, query);
  }

  @Get(':id/sync-runs/:runId')
  @PermissionsAny('view_stores', 'manage_stores', 'sync_stores')
  getRun(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('runId', ParseUUIDPipe) runId: string,
  ) {
    return this.sync.getRun(id, runId);
  }

  @Get(':id/sync-logs')
  @PermissionsAny('view_stores', 'manage_stores', 'sync_stores')
  listLogs(
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: ListSyncLogsQueryDto,
  ) {
    return this.sync.listLogs(id, query);
  }
}
