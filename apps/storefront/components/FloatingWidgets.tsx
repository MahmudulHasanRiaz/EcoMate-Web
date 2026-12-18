"use client";

import React, { useEffect, useState } from "react";
import { MessageSquare, ShoppingBag, MessageCircle, Phone, X, MessageCircleMore } from "lucide-react";
import { useCart } from "@/context/CartContext";
import { useStorefrontConfig } from "@/context/StorefrontConfigContext";
import { motion, AnimatePresence } from "motion/react";
import { usePathname } from "next/navigation";

export default function FloatingWidgets() {
  const pathname = usePathname();
  const { cartCount, cartTotal, cartLoaded, setIsCartOpen } = useCart();
  const { config } = useStorefrontConfig();
  const [isChatOpen, setIsChatOpen] = useState(false);
  // Live chat lives INSIDE this support menu (never a second floating
  // button): WebsiteChatWidget announces availability + unread count
  // and listens for the open event; dataset flags cover either mount
  // order. On checkout this menu hides itself, so it must NOT announce
  // support presence there — the chat widget then shows its own
  // launcher instead of leaving live chat unreachable.
  const [liveChat, setLiveChat] = useState(false);
  const [liveChatUnread, setLiveChatUnread] = useState(0);
  const onCheckout = !!pathname && pathname.startsWith('/checkout');
  useEffect(() => {
    const root = document.documentElement;
    if (!onCheckout) {
      root.dataset.ecomateSupport = "1";
      window.dispatchEvent(new Event("ecomate:support-widget"));
    } else {
      delete root.dataset.ecomateSupport;
      window.dispatchEvent(new Event("ecomate:support-widget"));
    }
    const sync = () => {
      setLiveChat(root.dataset.ecomateLiveChat === "1");
      setLiveChatUnread(Number(root.dataset.ecomateLiveChatUnread || 0) || 0);
    };
    sync();
    window.addEventListener("ecomate:live-chat-available", sync);
    window.addEventListener("ecomate:live-chat-unread", sync);
    return () => {
      delete root.dataset.ecomateSupport;
      window.removeEventListener("ecomate:live-chat-available", sync);
      window.removeEventListener("ecomate:live-chat-unread", sync);
    };
  }, [onCheckout]);

  if (pathname && pathname.startsWith('/checkout')) return null;

  // PDP mobile keeps the screen clean for buying: the support widget stays
  // available on desktop PDP and on every other page.
  const isPdp = !!pathname && /^\/products\/.+/.test(pathname);

  const wa = config.social.whatsapp.replace(/[^0-9]/g, '');
  const phoneDigits = config.store.phone.replace(/[^0-9]/g, '');

  const chatOptions: Array<{ name: string; icon: React.ReactNode; color: string; link?: string; onClick?: () => void; badge?: number; delay: number }> = [
    ...(liveChat ? [{
      name: "Live Chat",
      icon: <MessageCircle size={20} />,
      color: "bg-brand-blue",
      onClick: () => { setIsChatOpen(false); window.dispatchEvent(new Event("ecomate:open-live-chat")); },
      badge: liveChatUnread,
      delay: 0.05
    }] : []),
    ...(wa ? [{
      name: "WhatsApp",
      icon: <MessageCircle size={20} />,
      color: "bg-[#25D366]",
      link: `https://wa.me/${wa}`,
      delay: 0.1
    }] : []),
    ...(config.social.messengerUsername ? [{
      name: "Messenger",
      icon: <MessageCircleMore size={20} />,
      color: "bg-[#0084FF]",
      link: `https://m.me/${config.social.messengerUsername.replace(/^@/, '').replace(/^https?:\/\/(www\.)?m\.me\//, '').replace(/\/$/, '')}`,
      delay: 0.2
    }] : []),
    ...(phoneDigits ? [{
      name: "Direct Call",
      icon: <Phone size={20} />,
      color: "bg-gray-800",
      link: `tel:+${phoneDigits}`,
      delay: 0.3
    }] : []),
  ];

  return (
    <>
      {/* Right side floating cart */}
      <button
        type="button"
        id="floating-cart"
        onClick={() => setIsCartOpen(true)}
        suppressHydrationWarning
        aria-label={cartLoaded ? `Open cart, ${cartCount} item${cartCount === 1 ? '' : 's'}, total ${config.currency.symbol}${cartTotal.toLocaleString()}` : 'Open cart'}
        aria-hidden={!(cartLoaded && cartCount > 0)}
        tabIndex={cartLoaded && cartCount > 0 ? 0 : -1}
        className={`fixed right-0 top-1/2 -translate-y-1/2 z-40 min-w-16 min-h-11 bg-brand-blue text-white rounded-l shadow-[-2px_0_10px_rgba(0,0,0,0.1)] flex flex-col items-center cursor-pointer hover:bg-brand-blue/90 overflow-hidden transition-all duration-300 ease-in-out focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue ${cartLoaded && cartCount > 0 ? 'translate-x-0 opacity-100 ease-out' : 'translate-x-[120%] opacity-0 ease-in pointer-events-none'}`}
      >
        <div className="flex flex-col items-center justify-center w-16 px-1 py-2">
          <ShoppingBag size={20} className="mb-0.5" strokeWidth={2} />
          <div className="text-[10px] font-medium leading-tight text-center tracking-wide" suppressHydrationWarning>
            {cartLoaded ? `${cartCount} Items` : ''}
          </div>
        </div>
        <div className="bg-white text-brand-blue w-full max-w-24 truncate px-1 text-center py-1.5 text-[11px] font-bold border-t border-brand-blue/10" suppressHydrationWarning>
          {config.currency.symbol}{cartTotal.toLocaleString()}
        </div>
      </button>

      {/* Floating Chat Button — hidden on PDP mobile, and hidden entirely
          when no contact channel is configured (never a dead-end widget).
          Closed button follows the branding/settings primary colour
          (brand-blue), not the accent (brand-coral). */}
      {chatOptions.length > 0 && (
      <div className={`fixed bottom-[calc(5.75rem+env(safe-area-inset-bottom)+var(--ecomate-live-chat-offset,0px))] md:bottom-[calc(max(1.5rem,env(safe-area-inset-bottom))+var(--ecomate-live-chat-offset,0px))] right-[max(1.5rem,env(safe-area-inset-right))] z-[60] flex flex-col items-end gap-3 ${isPdp ? 'max-[900px]:hidden' : ''}`}>
        <AnimatePresence>
          {isChatOpen && (
            <motion.div 
              initial={{ opacity: 0, y: 20, scale: 0.9 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 20, scale: 0.9 }}
              className="flex flex-col items-end gap-3 mb-2"
            >
              {chatOptions.map((option) => {
                const inner = (
                  <>
                    <span className="pointer-events-none bg-white text-gray-800 text-[12px] font-bold px-3 py-1.5 rounded-lg shadow-lg opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100 transition-opacity border border-gray-100">
                      {option.name}
                    </span>
                    <span className={`${option.color} relative w-12 h-12 rounded-full flex items-center justify-center text-white shadow-xl hover:scale-110 transition-transform active:scale-95`}>
                      {option.icon}
                      {!!option.badge && option.badge > 0 && (
                        <span aria-hidden="true" className="absolute -top-1 -right-1 min-w-5 h-5 px-1 rounded-full bg-red-600 text-white text-[11px] font-bold flex items-center justify-center ring-2 ring-white">
                          {option.badge > 99 ? "99+" : option.badge}
                        </span>
                      )}
                    </span>
                  </>
                );
                const className = "group flex min-h-11 items-center gap-3 rounded-full focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue";
                return option.onClick ? (
                  <motion.button
                    key={option.name}
                    type="button"
                    onClick={option.onClick}
                    aria-label={option.badge ? `${option.name}, ${option.badge} unread` : option.name}
                    initial={{ opacity: 0, x: 20 }}
                    animate={{ opacity: 1, x: 0 }}
                    transition={{ delay: option.delay }}
                    className={className}
                  >
                    {inner}
                  </motion.button>
                ) : (
                  <motion.a
                    key={option.name}
                    href={option.link}
                    target="_blank"
                    rel="noreferrer"
                    aria-label={option.name}
                    initial={{ opacity: 0, x: 20 }}
                    animate={{ opacity: 1, x: 0 }}
                    transition={{ delay: option.delay }}
                    className={className}
                  >
                    {inner}
                  </motion.a>
                );
              })}
            </motion.div>
          )}
        </AnimatePresence>

        <div className="flex items-center gap-3">
          {!isChatOpen && (
            <motion.div 
              initial={{ opacity: 0, x: 10 }}
              animate={{ opacity: 1, x: 0 }}
              className="bg-white shadow-lg border border-gray-100 px-4 py-2 rounded-xl hidden sm:flex items-center gap-2 relative"
            >
              <span className="text-xl leading-none animate-bounce">👋</span>
              <span className="text-[13px] font-bold text-gray-800 uppercase tracking-wider">
                Support
              </span>
              <div className="absolute -right-2 top-1/2 -translate-y-1/2 border-y-[6px] border-y-transparent border-l-[8px] border-l-white"></div>
            </motion.div>
          )}
          
          <button 
            onClick={() => setIsChatOpen(!isChatOpen)}
            aria-label={isChatOpen ? "Close chat options" : liveChatUnread > 0 ? `Open chat options, ${liveChatUnread} unread live chat messages` : "Open chat options"}
            aria-expanded={isChatOpen}
            aria-haspopup="true"
            className={`relative w-14 h-14 ${isChatOpen ? 'bg-gray-800' : 'bg-brand-blue hover:bg-brand-blue-dark'} text-white rounded-full flex items-center justify-center shadow-2xl hover:scale-105 transition-all outline outline-4 ${isChatOpen ? 'outline-gray-800/20' : 'outline-brand-blue/20'} z-50`}
          >
            {isChatOpen ? <X size={26} strokeWidth={2.5} /> : <MessageSquare size={26} fill="currentColor" />}
            {!isChatOpen && liveChatUnread > 0 && (
              <span aria-hidden="true" className="absolute -top-1 -right-1 min-w-5 h-5 px-1 rounded-full bg-red-600 text-white text-[11px] font-bold flex items-center justify-center ring-2 ring-white">
                {liveChatUnread > 99 ? "99+" : liveChatUnread}
              </span>
            )}
          </button>
        </div>
      </div>
      )}
    </>
  );
}
