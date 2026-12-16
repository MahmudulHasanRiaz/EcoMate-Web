import {
  normalizeFolder,
  isValidFolder,
  categoryOfMedia,
  categoryOfFolder,
  MAX_FOLDER_DEPTH,
} from './media-folders';

describe('normalizeFolder', () => {
  it('root forms normalise to empty', () => {
    expect(normalizeFolder(undefined)).toBe('');
    expect(normalizeFolder(null)).toBe('');
    expect(normalizeFolder('')).toBe('');
    expect(normalizeFolder('/')).toBe('');
  });

  it('built-in roots and nesting ≤5 pass', () => {
    expect(normalizeFolder('products')).toBe('products');
    expect(normalizeFolder('branding/hero')).toBe('branding/hero');
    expect(normalizeFolder('inbox/images')).toBe('inbox/images');
    expect(normalizeFolder('a/b/c/d/e')).toBe('a/b/c/d/e');
    expect(MAX_FOLDER_DEPTH).toBe(5);
  });

  it('depth >5, traversal and reserved segments throw', () => {
    expect(() => normalizeFolder('a/b/c/d/e/f')).toThrow(/too deep/);
    expect(() => normalizeFolder('../etc')).toThrow();
    expect(() => normalizeFolder('products/../x')).toThrow();
    expect(() => normalizeFolder('uploads/x')).toThrow(/reserved/);
    expect(() => normalizeFolder('backups')).toThrow(/reserved/);
    expect(() => normalizeFolder('private-r2/x')).toThrow(/reserved/);
    expect(isValidFolder('products/summer-sale')).toBe(true);
    expect(isValidFolder('api')).toBe(false);
  });

  it('bad segment characters throw', () => {
    expect(() => normalizeFolder('a<b')).toThrow();
    expect(() => normalizeFolder('-lead')).toThrow();
    expect(() => normalizeFolder('trail.')).toThrow();
    expect(() => normalizeFolder(42 as unknown)).toThrow(/string/);
  });
});

describe('categoryOfMedia', () => {
  it('folder root wins', () => {
    expect(categoryOfMedia('products/x')).toBe('products');
    expect(categoryOfMedia('inbox/voice')).toBe('inbox');
    expect(categoryOfMedia('custom')).toBe('general');
  });

  it('legacy rows fall back to attachments', () => {
    expect(categoryOfMedia('', [{ entityType: 'product' }])).toBe('products');
    expect(categoryOfMedia('', [{ entityType: 'variant' }])).toBe('products');
    expect(categoryOfMedia('', [{ entityType: 'storefront' }])).toBe(
      'branding',
    );
    expect(categoryOfMedia('', [])).toBe('general');
    expect(categoryOfFolder('branding')).toBe('branding');
  });
});
