import { REQUIRES_FEATURE_KEY } from '@ecomate/feature-flags';
import { CmsPagesController } from '../cms-pages.controller';

describe('CmsPagesController', () => {
  const adminMethods = ['findAll', 'findOne', 'create', 'update', 'remove'];

  const publicMethods = ['findActiveForFooter', 'findBySlug'];

  describe('admin methods', () => {
    it.each(adminMethods)('adds RequiresFeature(admin_cms_pages) on %s', (method) => {
      const meta = Reflect.getMetadata(
        REQUIRES_FEATURE_KEY,
        CmsPagesController.prototype[method],
      );
      expect(meta).toBe('admin_cms_pages');
    });
  });

  describe('public methods', () => {
    it.each(publicMethods)('adds RequiresFeature(admin_cms_pages) on %s', (method) => {
      const meta = Reflect.getMetadata(
        REQUIRES_FEATURE_KEY,
        CmsPagesController.prototype[method],
      );
      expect(meta).toBe('admin_cms_pages');
    });
  });
});
