import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Optional,
} from '@nestjs/common';
import { FeatureFlagsService } from '@ecomate/feature-flags';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import {
  CreateLandingPageDto,
  UpdateLandingPageDto,
} from './dto/landing-page.dto';
import { assertValidCustomCode } from './custom-code-validation';

/**
 * Custom Landing Page micro: template/ready-made mode is part of the
 * main Landing Pages feature (admin_landing_pages, enforced on the
 * controller); the full custom HTML/CSS/JS mode additionally requires
 * this licence key. Without it the backend blocks creating, saving,
 * publishing AND serving custom pages — the admin UI shows
 * locked+upgrade, but the API must not trust that. Stored custom code
 * is never wiped: switching a page to template mode stays allowed, and
 * the code is still there if the licence gains the key later.
 * Grandfathering (Q-L5): the key is defaultOpen for legacy licences
 * (custom HTML/CSS already shipped in EcoMate-Web before this micro
 * existed), so existing clients keep custom mode; catalogue_v2
 * licences need the key explicitly.
 */
export const LANDING_CUSTOM_CODE_FEATURE = 'admin_landing_custom_code';

@Injectable()
export class LandingPagesService {
  constructor(
    private readonly prisma: PrismaService,
    @Optional()
    private readonly featureFlags?: FeatureFlagsService,
  ) {}

  private canUseCustomCode(): boolean {
    // Mirror FeatureGuard: the operator opt-out must not leave the
    // service gate 403ing custom mode on demo/dev.
    if (process.env.SKIP_LICENSE_CHECK === 'true') return true;
    // Fail closed when licence state is unavailable in a real request;
    // unit constructions without the service must pass an explicit
    // stub to exercise custom mode (template behaviour stays testable).
    return this.featureFlags?.canUse(LANDING_CUSTOM_CODE_FEATURE) ?? false;
  }

  private assertCustomCodeAllowed(pageType?: string | null): void {
    if (pageType === 'custom' && !this.canUseCustomCode()) {
      throw new ForbiddenException(
        'Custom Landing Page is not included in your plan. Template landing pages remain available; upgrade to use custom HTML/CSS/JS.',
      );
    }
  }

  /** A custom page stops serving when the micro is not held (404, not
   * 403: the public route must not confirm the slug exists). */
  private assertCustomServingAllowed(pageType?: string | null): void {
    if (pageType === 'custom' && !this.canUseCustomCode()) {
      throw new NotFoundException('Landing page not found');
    }
  }

  private handlePrismaError(e: unknown, slug?: string): never {
    if (e instanceof Prisma.PrismaClientKnownRequestError) {
      if (e.code === 'P2002') {
        throw new ConflictException(`Slug "${slug}" is already in use`);
      }
    }
    throw e;
  }

  private validateSlug(slug: string): void {
    if (!/^[a-z0-9-]+$/.test(slug)) {
      throw new BadRequestException(
        'Slug must be lowercase alphanumeric with dashes only',
      );
    }
  }

  async list(query: { page?: number; perPage?: number }) {
    const page = query.page || 1;
    const perPage = query.perPage || 20;
    const [data, total] = await Promise.all([
      this.prisma.landingPage.findMany({
        skip: (page - 1) * perPage,
        take: perPage,
        orderBy: { updatedAt: 'desc' },
      }),
      this.prisma.landingPage.count(),
    ]);
    return {
      data,
      meta: { total, page, perPage, totalPages: Math.ceil(total / perPage) },
    };
  }

  async findById(id: string) {
    const page = await this.prisma.landingPage.findUnique({ where: { id } });
    if (!page) throw new NotFoundException('Landing page not found');
    return page;
  }

  async findBySlug(slug: string) {
    const page = await this.prisma.landingPage.findUnique({ where: { slug } });
    if (!page) throw new NotFoundException('Landing page not found');
    // Preview serving path (controller `preview/:slug`): a custom page
    // must stop serving when the micro is not held, exactly like the
    // published path below — otherwise the preview route leaks the
    // locked custom HTML/CSS/JS that findPublishedBySlug withholds.
    this.assertCustomServingAllowed(page.pageType);
    return page;
  }

  async findPublishedBySlug(slug: string) {
    const page = await this.prisma.landingPage.findUnique({
      where: { slug, isActive: true, isDraft: false },
    });
    if (!page) throw new NotFoundException('Landing page not found');
    this.assertCustomServingAllowed(page.pageType);
    return page;
  }

  async create(dto: CreateLandingPageDto) {
    this.assertCustomCodeAllowed(dto.pageType || 'template');
    // Fail fast on oversize/misshapen payloads before any other check or write.
    assertValidCustomCode(dto);
    if (!dto.title?.trim() || !dto.slug) {
      throw new BadRequestException(
        'Page title and URL slug are both required',
      );
    }
    this.validateSlug(dto.slug);
    try {
      return await this.prisma.landingPage.create({
        data: {
          title: dto.title,
          slug: dto.slug,
          pageType: dto.pageType || 'template',
          templateId: dto.templateId,
          sections: dto.sections || [],
          customHtml: dto.customHtml,
          customCss: dto.customCss,
          customJs: dto.customJs,
          productIds: dto.productIds || [],
          comboIds: dto.comboIds || [],
          trackingJson: dto.trackingJson || {},
        },
      });
    } catch (e) {
      this.handlePrismaError(e, dto.slug);
    }
  }

  async update(id: string, dto: UpdateLandingPageDto) {
    // Fail fast on oversize/misshapen payloads before any DB read or write.
    assertValidCustomCode(dto);
    const existing = await this.findById(id);
    // Resulting type decides: saving a custom page needs the micro;
    // switching it to template mode is always allowed.
    this.assertCustomCodeAllowed(dto.pageType ?? existing.pageType);
    if (dto.title !== undefined && !dto.title.trim()) {
      throw new BadRequestException('Page title must not be empty');
    }
    if (dto.slug !== undefined) {
      this.validateSlug(dto.slug);
    }
    try {
      return await this.prisma.landingPage.update({
        where: { id },
        data: {
          ...(dto.title !== undefined && { title: dto.title }),
          ...(dto.slug !== undefined && { slug: dto.slug }),
          ...(dto.pageType !== undefined && { pageType: dto.pageType }),
          ...(dto.templateId !== undefined && { templateId: dto.templateId }),
          // sections: null means "not sent" (older admin sent null in
          // custom mode) — preserve stored sections, never wipe them.
          ...(dto.sections != null && { sections: dto.sections }),
          ...(dto.customHtml !== undefined && { customHtml: dto.customHtml }),
          ...(dto.customCss !== undefined && { customCss: dto.customCss }),
          ...(dto.customJs !== undefined && { customJs: dto.customJs }),
          ...(dto.productIds !== undefined && { productIds: dto.productIds }),
          ...(dto.comboIds !== undefined && { comboIds: dto.comboIds }),
          ...(dto.trackingJson !== undefined && {
            trackingJson: dto.trackingJson,
          }),
        },
      });
    } catch (e) {
      this.handlePrismaError(e, dto.slug);
    }
  }

  async publish(id: string) {
    const page = await this.findById(id);
    this.assertCustomCodeAllowed(page.pageType);
    return this.prisma.landingPage.update({
      where: { id },
      data: { isActive: true, isDraft: false, publishedAt: new Date() },
    });
  }

  async unpublish(id: string) {
    await this.findById(id);
    return this.prisma.landingPage.update({
      where: { id },
      data: { isActive: false },
    });
  }

  async remove(id: string) {
    await this.findById(id);
    return this.prisma.landingPage.delete({ where: { id } });
  }
}
