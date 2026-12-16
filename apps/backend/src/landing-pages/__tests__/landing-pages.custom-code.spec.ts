import 'reflect-metadata';
import { BadRequestException, ValidationPipe } from '@nestjs/common';
import { validate } from 'class-validator';
import { plainToInstance } from 'class-transformer';
import {
  CUSTOM_CSS_MAX_BYTES,
  CUSTOM_HTML_MAX_BYTES,
  assertValidCustomCode,
  validateCustomCode,
} from '../custom-code-validation';
import {
  CreateLandingPageDto,
  UpdateLandingPageDto,
} from '../dto/landing-page.dto';
import { LandingPagesService } from '../landing-pages.service';

/**
 * Phase 4 WS-D (P4): custom landing code is isolated, not sanitized.
 * Full HTML/CSS/JS renders only inside the opaque-origin sandboxed
 * iframe (storefront CustomRenderer), so save-time validation no
 * longer bans constructs (script/iframe/handlers are inert there) —
 * it enforces byte caps + shape only. This spec replaces the old
 * construct-ban contract; the micro licence gate lives in
 * landing-pages.custom-feature.spec.ts.
 */

const FULL_CODE_HTML = [
  '<h2>Winter Sale</h2>',
  '<img src="https://cdn.example.com/hero.jpg" onerror="this.remove()">',
  '<form><input name="phone"><button type="submit">Order</button></form>',
  '<script>window.EcoMate && EcoMate.track("ViewContent")</script>',
].join('\n');

const SAFE_CSS = 'h2 { color: #0e5e5a; font-size: 28px; }';

describe('validateCustomCode (sandbox model)', () => {
  it('allows full HTML/CSS/JS constructs — isolation, not sanitization', () => {
    expect(
      validateCustomCode({
        customHtml: FULL_CODE_HTML,
        customCss: SAFE_CSS,
        customJs: 'document.querySelector("h2").textContent = "Sale";',
      }),
    ).toEqual([]);
    expect(() => assertValidCustomCode({ customHtml: FULL_CODE_HTML })).not.toThrow();
  });

  it('400s oversize customHtml (> 384 KB) and oversize customCss (> 128 KB)', () => {
    expect(
      validateCustomCode({ customHtml: 'a'.repeat(CUSTOM_HTML_MAX_BYTES + 1) }),
    ).toEqual([expect.stringContaining('384 KB')]);
    expect(
      validateCustomCode({ customHtml: 'a'.repeat(CUSTOM_HTML_MAX_BYTES) }),
    ).toEqual([]);
    expect(
      validateCustomCode({ customCss: 'a'.repeat(CUSTOM_CSS_MAX_BYTES + 1) }),
    ).toEqual([expect.stringContaining('128 KB')]);
    expect(
      validateCustomCode({ customCss: 'a'.repeat(CUSTOM_CSS_MAX_BYTES) }),
    ).toEqual([]);
  });

  it('treats absent / null custom code as valid', () => {
    expect(validateCustomCode({})).toEqual([]);
    expect(validateCustomCode({ customHtml: null, customCss: null })).toEqual([]);
  });
});

describe('LandingPagesService — custom-code validation on save', () => {
  function makeService() {
    const prisma = {
      landingPage: {
        create: jest.fn().mockResolvedValue({ id: 'lp-1', slug: 'sale' }),
        update: jest.fn().mockResolvedValue({ id: 'lp-1', slug: 'sale' }),
        findUnique: jest
          .fn()
          .mockResolvedValue({ id: 'lp-1', slug: 'sale', pageType: 'custom' }),
      },
    };
    const featureFlags = { canUse: () => true };
    return {
      svc: new LandingPagesService(prisma as any, featureFlags as any),
      prisma,
    };
  }

  it('create: rejects oversize customHtml with a 400, no DB write', async () => {
    const { svc, prisma } = makeService();
    await expect(
      svc.create({
        title: 'Sale',
        slug: 'sale',
        pageType: 'custom',
        customHtml: 'a'.repeat(CUSTOM_HTML_MAX_BYTES + 1),
      }),
    ).rejects.toThrow('384 KB');
    expect(prisma.landingPage.create).not.toHaveBeenCalled();
  });

  it('create: accepts full custom code and stores it', async () => {
    const { svc, prisma } = makeService();
    await svc.create({
      title: 'Sale',
      slug: 'sale',
      pageType: 'custom',
      customHtml: FULL_CODE_HTML,
      customCss: SAFE_CSS,
    });
    expect(prisma.landingPage.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          customHtml: FULL_CODE_HTML,
          customCss: SAFE_CSS,
        }),
      }),
    );
  });

  it('update: accepts full custom code', async () => {
    const { svc, prisma } = makeService();
    await svc.update('lp-1', { customHtml: FULL_CODE_HTML, customCss: SAFE_CSS });
    expect(prisma.landingPage.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ customHtml: FULL_CODE_HTML }),
      }),
    );
  });
});

describe('LandingPage DTOs — pageType validation', () => {
  it('CreateLandingPageDto rejects pageType outside template|custom', async () => {
    const dto = plainToInstance(CreateLandingPageDto, {
      title: 'Sale',
      slug: 'sale',
      pageType: 'bogus',
    });
    const errors = await validate(dto);
    expect(errors.map((e) => e.property)).toContain('pageType');
  });

  it('CreateLandingPageDto accepts template and custom', async () => {
    for (const pageType of ['template', 'custom']) {
      const dto = plainToInstance(CreateLandingPageDto, {
        title: 'Sale',
        slug: 'sale',
        pageType,
      });
      expect(await validate(dto)).toEqual([]);
    }
  });

  it('UpdateLandingPageDto rejects pageType outside template|custom', async () => {
    const dto = plainToInstance(UpdateLandingPageDto, { pageType: 'landing' });
    const errors = await validate(dto);
    expect(errors.map((e) => e.property)).toContain('pageType');
  });

  it('the wired ValidationPipe ({ whitelist: true }) rejects a bad pageType and strips unknown props', async () => {
    const pipe = new ValidationPipe({ whitelist: true });
    await expect(
      pipe.transform(
        { title: 'Sale', slug: 'sale', pageType: 'bogus' },
        { type: 'body', metatype: CreateLandingPageDto },
      ),
    ).rejects.toThrow(BadRequestException);

    const result: any = await pipe.transform(
      { title: 'Sale', slug: 'sale', pageType: 'custom', injected: 'x' },
      { type: 'body', metatype: CreateLandingPageDto },
    );
    expect(result.pageType).toBe('custom');
    expect(result).not.toHaveProperty('injected');
  });
});
