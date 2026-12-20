import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Download, Smartphone, Share, PlusSquare, X } from 'lucide-react';

function detectMobileOrTablet() {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  if (/android|iphone|ipad|ipod|blackberry|iemobile|opera mini|mobile|tablet/i.test(ua)) {
    return true;
  }
  // iPadOS 13+ reports Macintosh in UA with multi-touch support
  if (/macintosh/i.test(ua) && navigator.maxTouchPoints > 1) {
    return true;
  }
  return false;
}

/**
 * Customer-only PWA install button & iOS/Android guide for the ManiEats food-ordering app.
 * Shown only on phones and tablets (never on desktop).
 */
export function useCustomerPwaInstall() {
  const [deferredPrompt, setDeferredPrompt] = useState(null);
  const [isInstalled, setIsInstalled] = useState(false);
  const [showIosGuide, setShowIosGuide] = useState(false);
  const [isMobileOrTablet, setIsMobileOrTablet] = useState(detectMobileOrTablet);

  const isIos = typeof navigator !== 'undefined' && (
    /iphone|ipad|ipod/i.test(navigator.userAgent || '') ||
    (/macintosh/i.test(navigator.userAgent || '') && navigator.maxTouchPoints > 1)
  );

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;

    setIsMobileOrTablet(detectMobileOrTablet());

    const standalone =
      window.matchMedia?.('(display-mode: standalone)')?.matches ||
      window.navigator?.standalone === true;
    if (standalone) {
      setIsInstalled(true);
    }

    const handleBeforeInstall = (e) => {
      e.preventDefault();
      setDeferredPrompt(e);
    };

    const handleInstalled = () => {
      setIsInstalled(true);
      setDeferredPrompt(null);
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstall);
    window.addEventListener('appinstalled', handleInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstall);
      window.removeEventListener('appinstalled', handleInstalled);
    };
  }, []);

  const triggerInstall = async () => {
    if (typeof window !== 'undefined') {
      const host = window.location.hostname || '';
      const isLocal = host === 'localhost' || host === '127.0.0.1' || /^(127|10|192\.168)\./.test(host);
      if (!isLocal && host !== 'order.manipos.com') {
        window.location.href = 'https://order.manipos.com/?install=1';
        return;
      }
    }
    if (deferredPrompt) {
      deferredPrompt.prompt();
      try {
        const choice = await deferredPrompt.userChoice;
        if (choice?.outcome === 'accepted') {
          setIsInstalled(true);
        }
      } catch {
        // ignore prompt errors
      }
      setDeferredPrompt(null);
      return;
    }
    setShowIosGuide(true);
  };

  return {
    isInstalled,
    isMobileOrTablet,
    canInstallDirectly: Boolean(deferredPrompt),
    isIos,
    showIosGuide,
    setShowIosGuide,
    triggerInstall,
  };
}

export function CustomerInstallModal({ open, onClose, isIos, appName = 'Order Food Online' }) {
  if (!open || typeof document === 'undefined') return null;
  return createPortal(
    <div
      className="fixed inset-0 z-[9999] bg-black/70 backdrop-blur-sm flex items-end sm:items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="bg-white text-slate-900 rounded-3xl max-w-sm w-full p-5 sm:p-6 space-y-4 shadow-2xl border border-slate-200 max-h-[85vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-10 h-10 rounded-2xl bg-amber-400 text-slate-950 flex items-center justify-center font-black shrink-0">
              <Smartphone size={20} />
            </div>
            <div>
              <h3 className="font-black text-base leading-tight">Install {appName}</h3>
              <p className="text-xs text-slate-500">Order from your favorite kitchens in 1 tap</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-full hover:bg-slate-100 text-slate-500 cursor-pointer shrink-0"
          >
            <X size={16} />
          </button>
        </div>

        {isIos ? (
          <ol className="space-y-2.5 text-xs text-slate-700 bg-slate-50 rounded-2xl p-4 border border-slate-200">
            <li className="flex items-center gap-2">
              <Share size={15} className="text-sky-600 shrink-0" />
              <span>Tap the <strong>Share</strong> button in Safari&apos;s toolbar.</span>
            </li>
            <li className="flex items-center gap-2">
              <PlusSquare size={15} className="text-emerald-600 shrink-0" />
              <span>Scroll down and tap <strong>Add to Home Screen</strong>.</span>
            </li>
          </ol>
        ) : (
          <div className="space-y-2 text-xs text-slate-700 bg-slate-50 rounded-2xl p-4 border border-slate-200">
            <p>
              Open your browser menu (<strong>⋮</strong>) and tap <strong>Install app</strong> or{' '}
              <strong>Add to Home screen</strong> to save <strong>{appName}</strong> on your device.
            </p>
          </div>
        )}

        <button
          type="button"
          onClick={onClose}
          className="w-full py-2.5 rounded-xl bg-slate-900 text-white font-bold text-xs cursor-pointer"
        >
          Got it
        </button>
      </div>
    </div>,
    document.body
  );
}

export function CustomerInstallButton({
  className = '',
  label = 'Get App',
  appName = 'Order Food Online',
}) {
  const { isInstalled, isMobileOrTablet, canInstallDirectly, isIos, showIosGuide, setShowIosGuide, triggerInstall } = useCustomerPwaInstall();

  useEffect(() => {
    if (typeof window === 'undefined' || isInstalled || !isMobileOrTablet) return;
    const params = new URLSearchParams(window.location.search || '');
    if (params.get('install') === '1') {
      if (canInstallDirectly) {
        triggerInstall();
      } else {
        setShowIosGuide(true);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canInstallDirectly, isInstalled, isMobileOrTablet]);

  if (isInstalled || !isMobileOrTablet) return null;

  return (
    <>
      <button
        type="button"
        onClick={triggerInstall}
        className={
          className ||
          'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-amber-400 hover:bg-amber-300 text-slate-950 font-black text-xs transition-colors cursor-pointer shrink-0'
        }
        title={`Install ${appName} ordering app`}
      >
        <Download size={13} />
        <span>{label}</span>
      </button>
      <CustomerInstallModal
        open={showIosGuide}
        onClose={() => setShowIosGuide(false)}
        isIos={isIos}
        appName={appName}
      />
    </>
  );
}
