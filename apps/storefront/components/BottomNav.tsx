"use client";

import { Home, LayoutGrid, ShoppingBag, User, Search } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";

const itemClass =
  "flex min-h-11 min-w-11 flex-1 flex-col items-center justify-center rounded-full px-0.5 transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue";
const labelClass = "mt-0.5 max-w-full truncate whitespace-nowrap text-[10px] leading-none";

export default function BottomNav() {
  const pathname = usePathname();

  // PDP has its own sticky buy bar; checkout stays distraction-free.
  // Returning null (instead of mutating DOM display in an effect) also
  // guarantees the nav comes back after client-side navigation away.
  if (pathname?.startsWith("/checkout") || pathname?.startsWith("/products/")) {
    return null;
  }

  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-[calc(1rem+env(safe-area-inset-bottom))] z-50 flex justify-center px-2 md:hidden">
      {/* Floating pill nav: rounded-full is the pill case of the radius rule */}
      <nav
        aria-label="Primary"
        className="pointer-events-auto flex h-14 w-full max-w-sm items-center justify-around rounded-full border border-gray-100/80 bg-white/95 px-1 shadow-[0_8px_30px_rgba(0,0,0,0.12)] backdrop-blur-md"
      >
        <Link
          href="/"
          aria-current={pathname === "/" ? "page" : undefined}
          className={`${itemClass} ${pathname === "/" ? "text-brand-blue" : "text-gray-500 hover:text-gray-800"}`}
        >
          <Home size={20} className="stroke-[2.5]" aria-hidden="true" />
          <span className={`${labelClass} font-bold`}>Home</span>
        </Link>
        <button
          type="button"
          onClick={() => window.dispatchEvent(new CustomEvent("open-mobile-menu"))}
          aria-label="Open menu"
          className={`${itemClass} text-gray-500 hover:text-gray-800`}
        >
          <LayoutGrid size={20} className="stroke-[2.5]" aria-hidden="true" />
          <span className={`${labelClass} font-medium`}>Menu</span>
        </button>
        <Link
          href="/products"
          aria-current={pathname === "/products" ? "page" : undefined}
          className={`${itemClass} ${pathname === "/products" ? "text-brand-blue" : "text-gray-500 hover:text-gray-800"}`}
        >
          <ShoppingBag size={20} className="stroke-[2.5]" aria-hidden="true" />
          <span className={`${labelClass} font-medium`}>Shop</span>
        </Link>
        <button
          type="button"
          onClick={() => window.dispatchEvent(new CustomEvent("open-mobile-search"))}
          aria-label="Search"
          className={`${itemClass} text-gray-500 hover:text-gray-800`}
        >
          <Search size={20} className="stroke-[2.5]" aria-hidden="true" />
          <span className={`${labelClass} font-medium`}>Search</span>
        </button>
        <Link
          href="/account"
          aria-current={pathname?.startsWith("/account") ? "page" : undefined}
          className={`${itemClass} ${pathname?.startsWith("/account") ? "text-brand-blue" : "text-gray-500 hover:text-gray-800"}`}
        >
          <User size={20} className="stroke-[2.5]" aria-hidden="true" />
          <span className={`${labelClass} font-medium`}>Account</span>
        </Link>
      </nav>
    </div>
  );
}
