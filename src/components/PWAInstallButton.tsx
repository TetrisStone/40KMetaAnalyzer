import React, { useState } from 'react';
import { Download, Smartphone, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  compact?: boolean;
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({ compact = false }) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  // Already running as an installed standalone PWA -> hide button
  if (isInstalled) {
    return null;
  }

  // Chromium / Android / Desktop native install prompt
  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={install}
        title="App auf dem Startbildschirm installieren (auch offline nutzbar)"
        className={`flex items-center gap-1.5 rounded-md bg-amber-500/20 border border-amber-500/60 text-amber-200 hover:bg-amber-500/30 font-medium transition-colors cursor-pointer whitespace-nowrap ${
          compact ? 'px-2.5 py-1.5 text-xs' : 'w-full justify-center px-3 py-2 text-xs'
        }`}
      >
        <Download className="w-3.5 h-3.5 shrink-0" />
        <span>App installieren</span>
      </button>
    );
  }

  // iOS Safari guided install instructions
  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          className={`flex items-center gap-1.5 rounded-md bg-[#111827] border border-[#253347] text-[#CBD5E1] hover:text-amber-200 hover:border-amber-500/50 font-medium transition-colors cursor-pointer whitespace-nowrap ${
            compact ? 'px-2.5 py-1.5 text-xs' : 'w-full justify-center px-3 py-2 text-xs'
          }`}
        >
          <Smartphone className="w-3.5 h-3.5 shrink-0" />
          <span>Auf iOS installieren</span>
        </button>

        {showIOSGuide && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
            <div className="w-full max-w-sm rounded-xl bg-[#0E1522] border border-[#253347] p-5 shadow-2xl space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-[#E6EDF5]">
                  Auf iPhone / iPad installieren
                </h3>
                <button
                  type="button"
                  onClick={() => setShowIOSGuide(false)}
                  className="p-1 text-[#94A3B8] hover:text-[#E6EDF5]"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <ol className="text-xs text-[#CBD5E1] space-y-1.5 list-decimal list-inside">
                <li>
                  In Safari unten auf das <strong>Teilen</strong>-Symbol tippen.
                </li>
                <li>
                  Nach unten scrollen und <strong>Zum Home-Bildschirm</strong> wählen.
                </li>
                <li>
                  Oben rechts auf <strong>Hinzufügen</strong> tippen – fertig, auch offline nutzbar.
                </li>
              </ol>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="w-full rounded-md bg-amber-500/20 border border-amber-500/60 py-2 text-xs font-medium text-amber-200 hover:bg-amber-500/30 cursor-pointer"
              >
                Verstanden
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
};
