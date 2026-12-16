import { Inject, Injectable, Optional } from '@nestjs/common';
import type { StoreKind } from '../store.constants';
import {
  STORE_PROVIDER_ADAPTERS,
  type StoreProviderAdapter,
} from './provider.contract';

/**
 * Resolves the adapter for a store kind. Empty registry is valid
 * (Phase 7 core before WS-B/C land): every lookup returns undefined
 * and callers degrade to the unconfigured state.
 */
@Injectable()
export class ProviderRegistryService {
  private readonly byKind = new Map<string, StoreProviderAdapter>();

  constructor(
    @Optional()
    @Inject(STORE_PROVIDER_ADAPTERS)
    adapters?: StoreProviderAdapter[],
  ) {
    for (const adapter of adapters ?? []) {
      this.byKind.set(adapter.kind, adapter);
    }
  }

  get(kind: string): StoreProviderAdapter | undefined {
    return this.byKind.get(kind);
  }

  has(kind: StoreKind | string): boolean {
    return this.byKind.has(kind);
  }

  registeredKinds(): string[] {
    return [...this.byKind.keys()];
  }
}
