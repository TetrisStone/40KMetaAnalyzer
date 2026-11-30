import React from 'react';
import { WifiOff } from 'lucide-react';
import { useOnlineStatus } from '../hooks/usePWAInstall';

export const OfflineIndicator: React.FC = () => {
  const isOnline = useOnlineStatus();

  if (isOnline) return null;

  return (
    <div className="fixed bottom-4 left-4 z-50 flex items-center gap-2 rounded-lg bg-amber-500/95 border border-amber-300/60 px-3 py-1.5 text-xs font-semibold text-[#0B111B] shadow-xl">
      <WifiOff className="w-3.5 h-3.5 shrink-0" />
      <span>Offline-Modus – lokale Daten aktiv</span>
    </div>
  );
};
