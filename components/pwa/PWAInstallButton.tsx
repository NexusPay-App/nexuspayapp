"use client";

import { useState } from 'react';
import { Download, AlertTriangle } from 'lucide-react';
import { usePWA } from '@/context/PWAContext';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';

const INSTALL_STORAGE_KEY = 'nexuspay-pwa-installed';

export default function PWAInstallButton() {
  const { isInstalled, installationChecked, showInstallPrompt, setShowInstallPrompt, triggerInstall } = usePWA();
  const [isPrompting, setIsPrompting] = useState(false);
  const [showExistingConfirm, setShowExistingConfirm] = useState(false);

  const appAlreadyExists = async () => {
    try {
      if (window.matchMedia('(display-mode: standalone)').matches) return true;
      if ((navigator as Navigator & { standalone?: boolean }).standalone === true) return true;
      if (localStorage.getItem(INSTALL_STORAGE_KEY) === 'true') return true;
      if (typeof (navigator as Navigator & { getInstalledRelatedApps?: () => Promise<unknown[]> }).getInstalledRelatedApps === 'function') {
        const apps = await (navigator as Navigator & { getInstalledRelatedApps: () => Promise<unknown[]> }).getInstalledRelatedApps();
        if (Array.isArray(apps) && apps.length > 0) return true;
      }
    } catch { /* Ignore detection errors and allow install attempt. */ }
    return false;
  };

  if (!installationChecked || isInstalled) return null;

  const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const isMac = /Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints === 0;

  const install = async () => {
    if (isPrompting) return;
    const exists = await appAlreadyExists();
    if (exists) {
      setShowExistingConfirm(true);
      return;
    }
    setIsPrompting(true);
    try { await triggerInstall(); } finally { setIsPrompting(false); }
  };

  const confirmReinstall = async () => {
    setShowExistingConfirm(false);
    setIsPrompting(true);
    try { await triggerInstall(); } finally { setIsPrompting(false); }
  };

  return (
    <>
      <button
        type="button"
        aria-label="Install NexusPay"
        title="Install NexusPay"
        onClick={install}
        disabled={isPrompting}
        className="grid h-9 w-9 place-items-center text-white/70 transition-colors hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0795B0] disabled:opacity-40"
      >
        <Download className="h-4 w-4" aria-hidden="true" />
      </button>
      <Dialog open={showInstallPrompt} onOpenChange={setShowInstallPrompt}>
        <DialogContent className="sm:max-w-md bg-white text-gray-900">
          <DialogHeader>
            <DialogTitle>Install NexusPay</DialogTitle>
            <DialogDescription>Keep your wallet one tap away on your home screen.</DialogDescription>
          </DialogHeader>
          <p className="text-sm text-gray-700">
            {isIOS
              ? 'Open NexusPay in Safari, tap Share, then Add to Home Screen.'
              : isMac
                ? 'On macOS Safari, use File > Add to Dock (macOS Sonoma or later) or Share > Add to Home Screen. In Chrome/Edge, use the install icon in the address bar.'
                : 'Open your browser menu and look for Install app or Add to Home Screen. If neither is available, try Chrome or Edge.'}
          </p>
          <Button onClick={() => setShowInstallPrompt(false)}>Got it</Button>
        </DialogContent>
      </Dialog>
      <Dialog open={showExistingConfirm} onOpenChange={setShowExistingConfirm}>
        <DialogContent className="sm:max-w-md bg-white text-gray-900">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <AlertTriangle className="h-5 w-5 text-amber-500" aria-hidden="true" />
              NexusPay already installed?
            </DialogTitle>
            <DialogDescription>
              NexusPay appears to already be installed on this device. Installing again may create a duplicate shortcut.
            </DialogDescription>
          </DialogHeader>
          <div className="flex space-x-3 pt-2">
            <Button variant="outline" onClick={() => setShowExistingConfirm(false)} className="flex-1">Cancel</Button>
            <Button onClick={confirmReinstall} disabled={isPrompting} className="flex-1 bg-[#0795B0] hover:bg-[#067a8f] text-white">Install anyway</Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
