import { ForbiddenException, NotFoundException } from '@nestjs/common';
import {
  LandingPagesService,
  LANDING_CUSTOM_CODE_FEATURE,
} from '../landing-pages.service';

/**
 * Custom Landing Page micro gate: template mode stays in the main
 * Landing Pages feature; custom HTML/CSS/JS needs
 * admin_landing_custom_code on top — create, save, publish and
 * serving all block without it, switching to template never does.
 * Mocks: prisma.landingPage (create/update/findUnique/findMany/count/
 * delete jest.fn) + FeatureFlagsService stub { canUse }.
 * Grandfathering itself is pinned in shared-types feature-catalogue
 * tests (legacy licence defaultOpen, catalogue_v2 explicit-only).
 */
describe('LandingPagesService — custom code micro feature gate', () => {
  function makeService(customAllowed: boolean, existingType = 'custom') {
    const prisma = {
      landingPage: {
        create: jest.fn().mockResolvedValue({ id: 'lp-1', slug: 'sale' }),
        update: jest.fn().mockResolvedValue({ id: 'lp-1', slug: 'sale' }),
        findUnique: jest
          .fn()
          .mockResolvedValue({ id: 'lp-1', slug: 'sale', pageType: existingType }),
        findMany: jest.fn().mockResolvedValue([]),
        count: jest.fn().mockResolvedValue(0),
        delete: jest.fn().mockResolvedValue({ id: 'lp-1' }),
      },
    };
    const featureFlags = {
      canUse: (key: string) =>
        key === LANDING_CUSTOM_CODE_FEATURE ? customAllowed : true,
    };
    return {
      svc: new LandingPagesService(prisma as any, featureFlags as any),
      prisma,
    };
  }

  it('blocks creating a custom page without the flag, no DB write', async () => {
    const { svc, prisma } = makeService(false);
    await expect(
      svc.create({ title: 'Sale', slug: 'sale', pageType: 'custom', customHtml: '<h1>x</h1>' }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.landingPage.create).not.toHaveBeenCalled();
  });

  it('allows template create without the flag (ready-made stays in main feature)', async () => {
    const { svc, prisma } = makeService(false);
    await svc.create({ title: 'Sale', slug: 'sale', pageType: 'template', sections: [] });
    expect(prisma.landingPage.create).toHaveBeenCalled();
  });

  it('allows custom create with the flag', async () => {
    const { svc, prisma } = makeService(true);
    await svc.create({ title: 'Sale', slug: 'sale', pageType: 'custom', customHtml: '<h1>x</h1>' });
    expect(prisma.landingPage.create).toHaveBeenCalled();
  });

  it('blocks saving an existing custom page without the flag', async () => {
    const { svc, prisma } = makeService(false, 'custom');
    await expect(svc.update('lp-1', { title: 'New' })).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(prisma.landingPage.update).not.toHaveBeenCalled();
  });

  it('allows switching a custom page to template without the flag (code preserved)', async () => {
    const { svc, prisma } = makeService(false, 'custom');
    await svc.update('lp-1', { pageType: 'template' });
    expect(prisma.landingPage.update).toHaveBeenCalled();
  });

  it('blocks publish of a custom page without the flag; unpublish stays allowed', async () => {
    const { svc } = makeService(false, 'custom');
    await expect(svc.publish('lp-1')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(svc.unpublish('lp-1')).resolves.toBeDefined();
  });

  it('stops serving a published custom page without the flag; template still serves', async () => {
    const locked = makeService(false, 'custom');
    await expect(locked.svc.findPublishedBySlug('sale')).rejects.toBeInstanceOf(
      NotFoundException,
    );
    await expect(locked.svc.findBySlug('sale')).rejects.toBeInstanceOf(
      NotFoundException,
    );
    const template = makeService(false, 'template');
    await expect(template.svc.findPublishedBySlug('sale')).resolves.toMatchObject({
      pageType: 'template',
    });
    const allowed = makeService(true, 'custom');
    await expect(allowed.svc.findPublishedBySlug('sale')).resolves.toMatchObject({
      pageType: 'custom',
    });
  });
});

describe('LandingPagesService — custom code payload + licence opt-out', () => {
  const OLD_ENV = process.env.SKIP_LICENSE_CHECK;
  afterEach(() => {
    if (OLD_ENV === undefined) delete process.env.SKIP_LICENSE_CHECK;
    else process.env.SKIP_LICENSE_CHECK = OLD_ENV;
  });

  function makeSvc() {
    const prisma = {
      landingPage: {
        create: jest.fn().mockResolvedValue({ id: 'lp-1' }),
        update: jest.fn().mockResolvedValue({ id: 'lp-1' }),
        findUnique: jest
          .fn()
          .mockResolvedValue({ id: 'lp-1', slug: 'sale', pageType: 'custom' }),
      },
    };
    return { prisma, svc: new LandingPagesService(prisma as any, { canUse: () => true } as any) };
  }

  it('persists customJs on create and update; sections:null preserves stored sections', async () => {
    const { svc, prisma } = makeSvc();
    await svc.create({
      title: 'Sale', slug: 'sale', pageType: 'custom',
      customHtml: '<h1>x</h1>', customCss: '.a{}', customJs: 'go()',
    } as any);
    expect(prisma.landingPage.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ customJs: 'go()', customHtml: '<h1>x</h1>' }),
      }),
    );
    await svc.update('lp-1', { customJs: 'go2()', sections: null } as any);
    const updateArg = (prisma.landingPage.update as jest.Mock).mock.calls[0][0];
    expect(updateArg.data.customJs).toBe('go2()');
    expect('sections' in updateArg.data).toBe(false);
  });

  it('SKIP_LICENSE_CHECK=true bypasses the micro gate (demo/dev, mirrors FeatureGuard)', async () => {
    process.env.SKIP_LICENSE_CHECK = 'true';
    const prisma = {
      landingPage: { create: jest.fn().mockResolvedValue({ id: 'lp-1' }) },
    };
    const svc = new LandingPagesService(prisma as any, { canUse: () => false } as any);
    await expect(
      svc.create({ title: 'Sale', slug: 'sale', pageType: 'custom', customHtml: '<h1>x</h1>' } as any),
    ).resolves.toBeDefined();
  });

  it('no licence service injected = fail closed for custom, template unaffected', async () => {
    delete process.env.SKIP_LICENSE_CHECK;
    const prisma = {
      landingPage: { create: jest.fn().mockResolvedValue({ id: 'lp-1' }) },
    };
    const svc = new LandingPagesService(prisma as any);
    await expect(
      svc.create({ title: 'Sale', slug: 'sale', pageType: 'custom', customHtml: '<h1>x</h1>' } as any),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      svc.create({ title: 'Sale', slug: 'sale-2', pageType: 'template', sections: [] } as any),
    ).resolves.toBeDefined();
  });
});
