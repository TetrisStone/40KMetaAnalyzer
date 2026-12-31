import React, { useEffect, useState } from 'react';

/** Meldet, wenn der Service Worker im Hintergrund eine neue Version der App übernommen hat. */
export const UpdateNotice: React.FC = () => {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const sw = navigator.serviceWorker;
    if (!sw) return;
    // Beim allerersten Besuch gibt es noch keinen Controller, dann ist es kein Update
    let hadController = sw.controller !== null;
    const onChange = () => {
      if (hadController) setReady(true);
      hadController = true;
    };
    const check = () => {
      if (document.visibilityState !== 'visible') return;
      sw.getRegistration().then((r) => r?.update()).catch(() => undefined);
    };
    sw.addEventListener('controllerchange', onChange);
    document.addEventListener('visibilitychange', check);
    return () => {
      sw.removeEventListener('controllerchange', onChange);
      document.removeEventListener('visibilitychange', check);
    };
  }, []);
  if (!ready) return null;
  return (
    <div role="status" className="fixed z-50 left-1/2 -translate-x-1/2 bottom-20 lg:bottom-6 flex items-center gap-3 rounded-xl border border-amber-500/50 bg-[#162235] px-4 py-2.5 text-xs text-[#E6EDF5] shadow-xl">
      Neue Version der App ist da.
      <button type="button" onClick={() => window.location.reload()} className="px-3 py-1.5 font-semibold rounded-lg bg-amber-500 hover:bg-amber-400 text-[#0A0F1A] cursor-pointer">
        Neu laden
      </button>
    </div>
  );
};
