/** Shared EcoMate product → provider input helpers (Phase 7). */
export const sellableQty = (row: any): number =>
  Math.max(0, Math.floor(Number(row?.managedStockQuantity ?? 0) - Number(row?.reservedStock ?? 0)));

export function productImages(product: any): { src: string }[] {
  const raw = Array.isArray(product?.images) ? product.images : [];
  return raw
    .map((i: any) => (typeof i === 'string' ? i : i?.src ?? i?.url ?? ''))
    .filter((src: string) => /^https?:\/\//i.test(src))
    .slice(0, 10)
    .map((src: string) => ({ src }));
}

export function variantOptions(variant: any): Record<string, string> {
  const out: Record<string, string> = {};
  for (const av of variant?.attributeValues ?? []) {
    const name = av?.attributeValue?.attribute?.name;
    const value = av?.attributeValue?.value;
    if (name && value) out[String(name)] = String(value);
  }
  return out;
}

export const priceOf = (v: unknown, fallback = 0): number => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : fallback;
};
