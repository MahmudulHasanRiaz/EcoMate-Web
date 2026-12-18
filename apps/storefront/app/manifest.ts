import type { MetadataRoute } from 'next'
import { getStorefrontConfigServer } from '@/lib/api/storefront-config-server'
import { hasLicenseFeature } from '@/lib/api/storefront-config'

export default async function manifest(): Promise<MetadataRoute.Manifest> {
  try {
    const config = await getStorefrontConfigServer()
    const licenseFeatures: string[] = (config as any)?.licenseFeatures ?? [];
    const hasMobileDistro =
      hasLicenseFeature({ licenseFeatures }, 'mobile_distribution') ||
      hasLicenseFeature({ licenseFeatures }, 'pwa_setup');

    // Without pwa_setup/mobile distribution: non-installable manifest
    if (!hasMobileDistro) {
      return {
        name: config.store.name || 'EcoMate',
        short_name: config.store.name || 'EcoMate',
        description: config.seo.description || '',
        start_url: '/',
        display: 'browser',
        background_color: '#ffffff',
        theme_color: config.branding?.colors?.primary || '#1446CB',
      };
    }

    let faviconUrl = config.branding?.storefrontFavicon || '/favicon.svg'
    const primaryColor = config.branding?.colors?.primary || '#1446CB'
    const faviconPngUrl = faviconUrl.replace(/\.svg$/, '.png')
    return {
      name: config.store.name || 'EcoMate',
      short_name: config.store.name || 'EcoMate',
      description: config.seo.description || '',
      start_url: '/',
      display: 'standalone',
      background_color: '#ffffff',
      theme_color: primaryColor,
      icons: [
        { src: faviconUrl, sizes: 'any', type: 'image/svg+xml' },
        { src: faviconPngUrl, sizes: '192x192', type: 'image/png' },
        { src: faviconPngUrl, sizes: '512x512', type: 'image/png' },
        { src: faviconPngUrl, sizes: '512x512', type: 'image/png', purpose: 'maskable' },
      ],
    }
  } catch {
    return {
      name: 'EcoMate',
      short_name: 'EcoMate',
      description: '',
      start_url: '/',
      display: 'browser',
      background_color: '#ffffff',
      theme_color: '#1446CB',
    }
  }
}
