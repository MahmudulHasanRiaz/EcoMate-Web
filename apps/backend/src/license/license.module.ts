import { Module, Global } from '@nestjs/common';
import { FeatureFlagsService } from '@ecomate/feature-flags';
import { LicenseEngine } from '@ecomate/license-engine';
import { ConfigService } from '@nestjs/config';
import { EncryptionService } from '../common/utils/encryption';
import { EncryptionKeyProvisioner } from '../common/utils/encryption-key-provisioner';
import { LicenseController } from './license.controller';
import { LicenseService } from './license.service';
import { LicenseActivationService } from './license-activation.service';
import { LicenseGuard } from './license.guard';
import { CachePurgeModule } from '../cache-purge/cache-purge.module';

export function createLicenseEngine(config: ConfigService): LicenseEngine {
  const url =
    config.get<string>('STACKMATE_API_URL') ||
    // Legacy env name, still honoured until deployments are renamed.
    config.get<string>('KEYMATE_API_URL') ||
    process.env.STACKMATE_API_URL ||
    process.env.KEYMATE_API_URL ||
    'https://sm.commercians.com/api/v1';
  const productCode =
    config.get<string>('STACKMATE_PRODUCT_CODE') ||
    process.env.STACKMATE_PRODUCT_CODE ||
    'ecomate';
  // Pass both option spellings: the StackMate engine reads
  // { stackmateUrl, productCode }; older builds read { keymateUrl }.
  return new LicenseEngine({
    stackmateUrl: url,
    productCode,
    keymateUrl: url,
  } as any);
}

@Global()
@Module({
  // CachePurgeModule only depends on the global Prisma/Cache modules,
  // so importing it here is cycle-free; it lets licence changes
  // revalidate the storefront `config` tag (no manual purge).
  imports: [CachePurgeModule],
  controllers: [LicenseController],
  providers: [
    LicenseService,
    LicenseActivationService,
    LicenseGuard,
    EncryptionService,
    // Runs onModuleInit and ensures LICENSE_ENCRYPTION_KEY exists (env →
    // persisted volume → freshly generated) before anything encrypts. Registered
    // here because LicenseModule is @Global, so the other two consumers —
    // attendance devices and marketing OAuth — get the same provisioned key.
    EncryptionKeyProvisioner,
    FeatureFlagsService,
    {
      provide: LicenseEngine,
      useFactory: createLicenseEngine,
      inject: [ConfigService],
    },
  ],
  exports: [
    LicenseService,
    LicenseActivationService,
    LicenseGuard,
    FeatureFlagsService,
    EncryptionService,
    EncryptionKeyProvisioner,
  ],
})
export class LicenseModule {}
