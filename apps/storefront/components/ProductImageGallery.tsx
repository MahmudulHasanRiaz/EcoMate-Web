"use client";

import { useState, useRef, useCallback, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { X, ChevronLeft, ChevronRight, Pause, Play, ZoomIn, ZoomOut } from 'lucide-react';
import Image from 'next/image';
import { PLACEHOLDER_IMAGE } from "@/lib/constants";
import { prefersReducedMotion } from "@/hooks/useReducedMotion";
import { resolveDerivativeUrl } from "@/lib/image-derivative";
import type { MediaMeta } from "@/lib/types";

interface Props {
  images: string[];
  productName: string;
  badge?: string;
  mediaMeta?: MediaMeta;
  fallbackImage?: string;
}

function resolveDerivative(url: string, mediaMeta: MediaMeta | undefined, variant: string): string {
  return resolveDerivativeUrl(mediaMeta, url, variant);
}

function displayUrl(
  raw: string,
  mediaMeta: MediaMeta | undefined,
  derivative: string,
  failed: boolean,
  fallbackImage?: string,
  index = 0,
): string {
  if (failed) {
    return index === 0 && fallbackImage ? fallbackImage : PLACEHOLDER_IMAGE;
  }
  if (!raw) {
    return index === 0 && fallbackImage ? fallbackImage : PLACEHOLDER_IMAGE;
  }
  return resolveDerivative(raw, mediaMeta, derivative);
}

const AUTO_SLIDE_MS = 4000;

export function ProductImageGallery({ images: rawImages, productName, badge, mediaMeta, fallbackImage }: Props) {
  const images = (rawImages || [])
    .map((img: any) => (typeof img === 'string' ? img.trim() : ''))
    .filter((img: any) => img !== '');

  const [activeIndex, setActiveIndex] = useState(0);
  const [imgLoaded, setImgLoaded] = useState<Record<number, boolean>>({});
  const [imgErrors, setImgErrors] = useState<Record<number, boolean>>({});
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const [lightboxIndex, setLightboxIndex] = useState(0);
  const [isAutoPlaying, setIsAutoPlaying] = useState(true);
  // P6: progress is written straight to the bar's DOM node — as React state
  // it re-rendered the ENTIRE gallery (every slide + thumbnail) on every
  // animation frame (~60×/s for the whole 4s slide, indefinitely).
  const progressBarRef = useRef<HTMLDivElement | null>(null);
  const setProgressBar = useCallback((pct: number) => {
    if (progressBarRef.current) {
      progressBarRef.current.style.width = `${pct}%`;
    }
  }, []);
  // P6: autoplay pauses when the tab is hidden or the gallery is off-screen
  // — a rAF loop nobody can see is pure main-thread cost.
  const galleryRootRef = useRef<HTMLDivElement>(null);
  const [isInView, setIsInView] = useState(true);
  const [isTabVisible, setIsTabVisible] = useState(
    () => typeof document === 'undefined' || document.visibilityState !== 'hidden',
  );

  useEffect(() => {
    const onVisibility = () => setIsTabVisible(document.visibilityState !== 'hidden');
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, []);

  useEffect(() => {
    const el = galleryRootRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) setIsInView(entry.isIntersecting);
      },
      { rootMargin: '100px 0px' },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const desktopScrollRef = useRef<HTMLDivElement>(null);
  const mobileScrollRef = useRef<HTMLDivElement>(null);
  const thumbRef = useRef<HTMLDivElement>(null);
  const progressRef = useRef<number>(0);

  const lightboxImageRef = useRef<HTMLDivElement>(null);
  const [zoomScale, setZoomScale] = useState(1);
  const [isZoomed, setIsZoomed] = useState(false);
  const lastTapRef = useRef<number>(0);
  const pinchDistRef = useRef<number>(0);

  const hasMultiple = images.length > 1;

  const scrollTo = useCallback((index: number) => {
    const desktopEl = desktopScrollRef.current;
    if (desktopEl && desktopEl.clientWidth > 0) {
      desktopEl.scrollTo({ left: desktopEl.clientWidth * index, behavior: 'smooth' });
    }
    const mobileEl = mobileScrollRef.current;
    if (mobileEl && mobileEl.clientWidth > 0) {
      mobileEl.scrollTo({ left: mobileEl.clientWidth * index, behavior: 'smooth' });
    }
    setActiveIndex(index);
  }, []);

  const startAutoPlay = useCallback(() => {
    if (!hasMultiple) return;
    if (progressRef.current) cancelAnimationFrame(progressRef.current);
    setProgressBar(0);
    const startTime = Date.now();
    const tick = () => {
      const elapsed = Date.now() - startTime;
      const pct = Math.min((elapsed / AUTO_SLIDE_MS) * 100, 100);
      setProgressBar(pct);
      if (pct >= 100) {
        scrollTo((activeIndex + 1) % images.length);
        return;
      }
      progressRef.current = requestAnimationFrame(tick);
    };
    progressRef.current = requestAnimationFrame(tick);
  }, [hasMultiple, images.length, activeIndex, scrollTo, setProgressBar]);

  const stopAutoPlay = useCallback(() => {
    if (progressRef.current) cancelAnimationFrame(progressRef.current);
    setProgressBar(0);
  }, [setProgressBar]);

  useEffect(() => {
    // Reduced motion: never autoplay the gallery. P6: also pause when
    // the gallery is off-screen or the tab is hidden.
    if (isAutoPlaying && hasMultiple && !lightboxOpen && !prefersReducedMotion() && isInView && isTabVisible) {
      startAutoPlay();
    } else {
      stopAutoPlay();
    }
    return () => {
      if (progressRef.current) cancelAnimationFrame(progressRef.current);
    };
  }, [activeIndex, isAutoPlaying, hasMultiple, lightboxOpen, isInView, isTabVisible, startAutoPlay, stopAutoPlay]);

  useEffect(() => {
    const thumbContainer = thumbRef.current;
    if (!thumbContainer) return;
    const containerRect = thumbContainer.getBoundingClientRect();
    if (containerRect.bottom < 0) return;
    const activeThumb = thumbContainer.children[activeIndex] as HTMLElement;
    if (activeThumb) {
      activeThumb.scrollIntoView?.({ behavior: 'smooth', block: 'nearest', inline: 'center' });
    }
  }, [activeIndex]);

  useEffect(() => {
    if (!lightboxOpen) {
      setIsZoomed(false);
      setZoomScale(1);
    }
  }, [lightboxOpen]);

  const handleScroll = useCallback((e: React.UIEvent<HTMLDivElement>) => {
    const el = e.currentTarget;
    if (!el) return;
    const newIndex = el.clientWidth > 0 ? Math.round(el.scrollLeft / el.clientWidth) : 0;
    const clamped = Math.max(0, Math.min(newIndex, images.length - 1));
    if (clamped !== activeIndex) setActiveIndex(clamped);
  }, [activeIndex, images.length]);

  const goNext = useCallback(() => {
    if (activeIndex < images.length - 1) scrollTo(activeIndex + 1);
  }, [activeIndex, images.length, scrollTo]);

  const goPrev = useCallback(() => {
    if (activeIndex > 0) scrollTo(activeIndex - 1);
  }, [activeIndex, scrollTo]);

  const lightboxGoNext = useCallback(() => {
    if (lightboxIndex < images.length - 1) {
      setLightboxIndex(lightboxIndex + 1);
      setIsZoomed(false);
      setZoomScale(1);
    }
  }, [lightboxIndex, images.length]);

  const lightboxGoPrev = useCallback(() => {
    if (lightboxIndex > 0) {
      setLightboxIndex(lightboxIndex - 1);
      setIsZoomed(false);
      setZoomScale(1);
    }
  }, [lightboxIndex]);

  const toggleZoom = useCallback(() => {
    if (isZoomed) {
      setZoomScale(1);
      setIsZoomed(false);
    } else {
      setZoomScale(2.5);
      setIsZoomed(true);
    }
  }, [isZoomed]);

  const getPinchDistance = (touches: React.TouchList): number => {
    const dx = touches[0].clientX - touches[1].clientX;
    const dy = touches[0].clientY - touches[1].clientY;
    return Math.sqrt(dx * dx + dy * dy);
  };

  const lightboxSwipeState = useRef({ startX: 0, startY: 0, isSwiping: false, translateX: 0 });

  useEffect(() => {
    if (!lightboxOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      switch (e.key) {
        case 'Escape':
          setLightboxOpen(false);
          break;
        case 'ArrowLeft':
          lightboxGoPrev();
          break;
        case 'ArrowRight':
          lightboxGoNext();
          break;
        case '+':
        case '=':
          e.preventDefault();
          setZoomScale(s => Math.min(s + 0.5, 4));
          setIsZoomed(true);
          break;
        case '-':
          e.preventDefault();
          setZoomScale(s => {
            const next = Math.max(s - 0.5, 0.5);
            if (next <= 1) setIsZoomed(false);
            return next;
          });
          break;
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [lightboxOpen, lightboxGoNext, lightboxGoPrev]);

  if (images.length === 0) {
    return (
      <div>
        <div className="aspect-square bg-gray-50 rounded-[3px] flex items-center justify-center">
          <Image src={PLACEHOLDER_IMAGE} alt={productName} width={600} height={600} className="w-full h-full object-contain" />
        </div>
      </div>
    );
  }

  return (
    <>
      <div className="min-w-0" ref={galleryRootRef}>
        <div className="hidden min-[901px]:flex gap-3">
          {hasMultiple && (
            <div ref={thumbRef} className="flex flex-col gap-[10px] overflow-y-auto hide-scrollbar max-h-[520px] flex-shrink-0 w-[76px]">
              {images.map((img, i) => (
                <button
                  key={i}
                  onClick={() => { scrollTo(i); setIsAutoPlaying(true); }}
                  className={`relative flex-shrink-0 w-[76px] h-[88px] rounded-[3px] overflow-hidden border-2 transition-all duration-200 ${
                    i === activeIndex
                      ? 'border-brand-blue shadow-md shadow-brand-blue/20 scale-105'
                      : 'border-gray-200 hover:border-gray-300 opacity-70 hover:opacity-100'
                  }`}
                >
                  <Image
                    src={displayUrl(img, mediaMeta, 'thumbnail', !!imgErrors[i], fallbackImage, i)}
                    alt=""
                    width={76} height={88}
                    className="w-full h-full object-cover"
                    onError={() => setImgErrors(prev => ({ ...prev, [i]: true }))}
                  />
                  {i === activeIndex && isAutoPlaying && (
                    <div className="absolute bottom-0 left-0 right-0 h-[2px] bg-brand-blue/30">
                      <div
                        ref={progressBarRef}
                        data-testid="gallery-progress-bar"
                        className="h-full bg-brand-blue transition-none"
                        style={{ width: '0%' }}
                      />
                    </div>
                  )}
                </button>
              ))}
            </div>
          )}

          <div className="relative flex-1 min-w-0">
            <div
              ref={desktopScrollRef}
              onScroll={handleScroll}
              className="flex overflow-x-auto snap-x snap-mandatory hide-scrollbar scroll-smooth rounded-[3px]"
            >
              {images.map((img, i) => (
                <div
                  key={i}
                  className="snap-center shrink-0 w-full rounded-[3px] overflow-hidden bg-gray-50 relative cursor-pointer group/gal"
                  style={{ aspectRatio: '4/5' }}
                  onClick={() => { setLightboxOpen(true); setLightboxIndex(activeIndex); }}
                >
                  <Image
                    src={displayUrl(img, mediaMeta, 'medium', !!imgErrors[i], fallbackImage, i)}
                    alt={`${productName} ${i + 1}`}
                    fill
                    sizes="(max-width: 900px) 100vw, 50vw"
                    className={`object-contain img-fade-in ${imgLoaded[i] ? 'opacity-100' : 'opacity-0'}`}
                    onLoad={() => setImgLoaded(prev => ({ ...prev, [i]: true }))}
                    onError={() => setImgErrors(prev => ({ ...prev, [i]: true }))}
                    draggable={false}
                    priority={i === 0}
                    fetchPriority={i === 0 ? "high" : "auto"}
                  />
                </div>
              ))}
            </div>

            {badge && (
              <div className="absolute top-4 left-4 bg-red-500 text-white text-sm font-bold px-3 py-1 rounded-full z-10 shadow-md">
                {badge}
              </div>
            )}

            {hasMultiple && (
              <div className="absolute right-[10px] bottom-[10px] bg-black/60 backdrop-blur-sm text-white text-[12px] font-medium px-2 py-0.5 rounded-[3px] z-10 flex items-center gap-1">
                <span className="font-semibold">{activeIndex + 1}</span>
                <span className="text-white/50">/</span>
                <span>{images.length}</span>
              </div>
            )}

            {hasMultiple && (
              <>
                {activeIndex > 0 && (
                  <button
                    onClick={(e) => { e.stopPropagation(); goPrev(); }}
                    aria-label="Previous image"
                    className="absolute left-2 top-1/2 z-10 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-[3px] bg-black/45 text-white opacity-100 transition-all hover:bg-black/70 focus-visible:opacity-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-white md:opacity-0 md:group-hover/gal:opacity-100"
                  >
                    <ChevronLeft size={18} strokeWidth={2.5} />
                  </button>
                )}
                {activeIndex < images.length - 1 && (
                  <button
                    onClick={(e) => { e.stopPropagation(); goNext(); }}
                    aria-label="Next image"
                    className="absolute right-2 top-1/2 z-10 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-[3px] bg-black/45 text-white opacity-100 transition-all hover:bg-black/70 focus-visible:opacity-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-white md:opacity-0 md:group-hover/gal:opacity-100"
                  >
                    <ChevronRight size={18} strokeWidth={2.5} />
                  </button>
                )}
              </>
            )}

            {hasMultiple && (
              <button
                onClick={() => setIsAutoPlaying(p => !p)}
                className="absolute bottom-3 left-3 z-10 flex h-11 w-11 items-center justify-center rounded-full bg-black/50 text-white/80 backdrop-blur-sm transition-all hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-white"
                title={isAutoPlaying ? 'Pause slideshow' : 'Play slideshow'}
              >
                {isAutoPlaying ? <Pause size={14} /> : <Play size={14} className="ml-0.5" />}
              </button>
            )}
          </div>
        </div>

        <div className="min-[901px]:hidden relative">
          <div
            ref={mobileScrollRef}
            onScroll={handleScroll}
            className="flex overflow-x-auto snap-x snap-mandatory hide-scrollbar scroll-smooth"
          >
            {images.map((img, i) => (
              <div
                key={i}
                className="snap-center shrink-0 w-full rounded-none overflow-hidden bg-gray-50 relative"
                style={{ aspectRatio: '4/5' }}
                onClick={() => { setLightboxOpen(true); setLightboxIndex(activeIndex); }}
              >
                <Image
                  src={displayUrl(img, mediaMeta, 'small', !!imgErrors[i], fallbackImage, i)}
                  alt={`${productName} image ${i + 1}`}
                  fill
                  // Hero priority (PLP/PDP scale round): the first slide
                  // is the LCP element on mobile too, so it carries the
                  // same priority treatment as the desktop slide above —
                  // `priority` (never lazy) + fetchPriority high. The
                  // priority BUDGET is still one effective preload: both
                  // carousels render the hero with the SAME `sizes`, and
                  // the custom image loader resolves every srcset width
                  // to the same derivative-variant ladder regardless of
                  // which variant URL is the src, so the two priority
                  // srcsets are identical and the browser fetches the
                  // hero candidate once. (P3's double preload was two
                  // different single-size preloads; that no longer
                  // applies.) Slides beyond the first stay unprioritised.
                  priority={i === 0}
                  fetchPriority={i === 0 ? "high" : "auto"}
                  sizes="(max-width: 900px) 100vw, 50vw"
                  className={`object-contain img-fade-in ${imgLoaded[i] ? 'opacity-100' : 'opacity-0'}`}
                  onLoad={() => setImgLoaded(prev => ({ ...prev, [i]: true }))}
                  onError={() => setImgErrors(prev => ({ ...prev, [i]: true }))}
                  draggable={false}
                />
              </div>
            ))}
          </div>

          {badge && (
            <div className="absolute top-4 left-4 bg-red-500 text-white text-sm font-bold px-3 py-1 rounded-full z-10 shadow-md">
              {badge}
            </div>
          )}

          {hasMultiple && (
            <div className="absolute right-[10px] bottom-[10px] bg-black/60 backdrop-blur-sm text-white text-[12px] font-medium px-2 py-0.5 rounded-[3px] z-10">
              <span className="font-semibold">{activeIndex + 1}</span>
              <span className="text-white/50 mx-0.5">/</span>
              <span>{images.length}</span>
            </div>
          )}

          {hasMultiple && (
            <div className="flex items-center gap-2 mt-3 overflow-x-auto hide-scrollbar px-4">
              {images.map((img, i) => (
                <button
                  key={i}
                  onClick={() => { scrollTo(i); setIsAutoPlaying(true); }}
                  aria-label={`Go to image ${i + 1}`}
                  className={`relative flex-shrink-0 w-14 h-[70px] rounded overflow-hidden border-2 transition-all duration-200 ${
                    i === activeIndex
                      ? 'border-brand-blue shadow-md shadow-brand-blue/20'
                      : 'border-gray-200 hover:border-gray-300 opacity-70 hover:opacity-100'
                  }`}
                >
                  <Image
                    src={displayUrl(img, mediaMeta, 'thumbnail', !!imgErrors[i], fallbackImage, i)}
                    alt=""
                    width={56} height={70}
                    className="w-full h-full object-cover"
                    onError={() => setImgErrors(prev => ({ ...prev, [i]: true }))}
                  />
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Portal to <body>: the gallery sits inside the PDP's sticky left
          column, whose stacking context caps this overlay's z-index — the
          sticky buy column, header and floating widgets painted OVER the
          lightbox (staging bug, 2026-11-10). At body level z-[100] competes
          globally and the lightbox always wins. Do not render inline. */}
      {lightboxOpen && createPortal(
        <div
          className="fixed inset-0 z-[100] bg-black/95 select-none"
          onClick={() => setLightboxOpen(false)}
        >
          <div className="absolute inset-0 flex items-center justify-center overflow-hidden">
            <div
              ref={lightboxImageRef}
              className="relative w-full h-full flex items-center justify-center cursor-grab active:cursor-grabbing"
              onClick={e => e.stopPropagation()}
              onTouchStart={(e) => {
                if (e.touches.length === 2) {
                  pinchDistRef.current = getPinchDistance(e.touches);
                  return;
                }
                lightboxSwipeState.current.startX = e.touches[0].clientX;
                lightboxSwipeState.current.startY = e.touches[0].clientY;
                lightboxSwipeState.current.isSwiping = true;
                lightboxSwipeState.current.translateX = 0;
              }}
              onTouchMove={(e) => {
                if (e.touches.length === 2) {
                  e.preventDefault();
                  const dist = getPinchDistance(e.touches);
                  const scale = pinchDistRef.current > 0 ? dist / pinchDistRef.current : 1;
                  const newScale = Math.max(0.5, Math.min(zoomScale * scale, 4));
                  setZoomScale(newScale);
                  if (newScale > 1) setIsZoomed(true);
                  pinchDistRef.current = dist;
                  return;
                }
                if (!lightboxSwipeState.current.isSwiping || isZoomed) return;
                const dx = e.touches[0].clientX - lightboxSwipeState.current.startX;
                lightboxSwipeState.current.translateX = dx;
                if (lightboxImageRef.current) {
                  const img = lightboxImageRef.current.firstChild as HTMLElement;
                  if (img) {
                    img.style.transform = `translateX(${dx}px) scale(${zoomScale})`;
                    img.style.transition = 'none';
                  }
                }
              }}
              onTouchEnd={(e) => {
                if (pinchDistRef.current > 0) {
                  pinchDistRef.current = 0;
                  return;
                }
                const now = Date.now();
                const dt = now - lastTapRef.current;
                lastTapRef.current = now;

                if (dt < 300 && dt > 50 && !lightboxSwipeState.current.isSwiping) {
                  toggleZoom();
                  e.preventDefault();
                  return;
                }

                const dx = lightboxSwipeState.current.translateX;
                if (lightboxImageRef.current) {
                  const img = lightboxImageRef.current.firstChild as HTMLElement;
                  if (img) {
                    img.style.transition = 'transform 0.3s ease';
                    img.style.transform = `scale(${zoomScale})`;
                  }
                }
                if (Math.abs(dx) > 60 && !isZoomed) {
                  if (dx < 0) lightboxGoNext();
                  else lightboxGoPrev();
                }
                lightboxSwipeState.current.isSwiping = false;
                lightboxSwipeState.current.translateX = 0;
              }}
            >
              <Image
                src={displayUrl(images[lightboxIndex] || '', mediaMeta, 'large', !!imgErrors[lightboxIndex], fallbackImage, lightboxIndex) || PLACEHOLDER_IMAGE}
                alt={productName}
                width={800} height={800}
                className="max-w-[95vw] max-h-[90vh] object-contain transition-transform duration-300 ease-out"
                style={{ transform: `scale(${zoomScale})` }}
                draggable={false}
                priority
              />
            </div>
          </div>

          <button
            onClick={() => setLightboxOpen(false)}
            className="absolute top-4 right-4 w-12 h-12 flex items-center justify-center text-white bg-black/50 backdrop-blur-sm hover:bg-black/70 hover:text-white rounded-full z-30 transition-all border border-white/20 shadow-lg"
            aria-label="Close"
          >
            <X size={24} strokeWidth={2} />
          </button>

          {hasMultiple && (
            <div className="absolute top-4 left-1/2 -translate-x-1/2 bg-black/60 backdrop-blur-sm text-white text-[12px] font-medium px-3 py-1.5 rounded-full z-30">
              <span className="font-semibold">{lightboxIndex + 1}</span>
              <span className="text-white/50 mx-1">/</span>
              <span>{images.length}</span>
            </div>
          )}

          {hasMultiple && images.length <= 10 && (
            <div className="absolute bottom-3 left-1/2 z-30 flex -translate-x-1/2 items-center gap-1">
              {images.map((_, i) => (
                <button key={i} type="button" aria-label={`View image ${i + 1}`} aria-current={i === lightboxIndex ? 'true' : undefined} onClick={(e) => { e.stopPropagation(); setLightboxIndex(i); setIsZoomed(false); setZoomScale(1); }}
                  className="flex h-11 w-11 items-center justify-center rounded-full focus-visible:outline focus-visible:outline-2 focus-visible:outline-white">
                  <span className={`block rounded-full transition-all ${
                    i === lightboxIndex ? 'h-2.5 w-2.5 bg-white' : 'h-2 w-2 bg-white/40 hover:bg-white/70'
                  }`} />
                </button>
              ))}
            </div>
          )}

          {lightboxIndex > 0 && (
            <button onClick={(e) => { e.stopPropagation(); lightboxGoPrev(); }} aria-label="Previous image"
              className="absolute left-4 top-1/2 -translate-y-1/2 w-12 h-12 flex items-center justify-center text-white/80 hover:text-white z-30 transition-all bg-black/40 backdrop-blur-sm hover:bg-black/60 rounded-full border border-white/15">
              <ChevronLeft size={22} strokeWidth={2.5} />
            </button>
          )}
          {lightboxIndex < images.length - 1 && (
            <button onClick={(e) => { e.stopPropagation(); lightboxGoNext(); }} aria-label="Next image"
              className="absolute right-4 top-1/2 -translate-y-1/2 w-12 h-12 flex items-center justify-center text-white/80 hover:text-white z-30 transition-all bg-black/40 backdrop-blur-sm hover:bg-black/60 rounded-full border border-white/15">
              <ChevronRight size={22} strokeWidth={2.5} />
            </button>
          )}

          {isZoomed && (
            <button onClick={(e) => { e.stopPropagation(); toggleZoom(); }}
              className="absolute bottom-6 right-6 z-30 flex h-11 w-11 items-center justify-center rounded-full border border-white/20 bg-black/50 text-white/80 backdrop-blur-sm transition-all hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-white"
              aria-label="Zoom out">
              <ZoomOut size={20} />
            </button>
          )}

          {!isZoomed && (
            <button onClick={(e) => { e.stopPropagation(); toggleZoom(); }}
              className="absolute bottom-6 right-6 z-30 flex h-11 w-11 items-center justify-center rounded-full border border-white/20 bg-black/50 text-white/80 backdrop-blur-sm transition-all hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-white"
              aria-label="Zoom in">
              <ZoomIn size={20} />
            </button>
          )}
        </div>,
        document.body,
      )}
    </>
  );
}
