import React, { useEffect } from 'react';
import { X } from 'lucide-react';

interface SlideOverDrawerProps {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  headerActions?: React.ReactNode;
  footerText?: string;
  maxWidthClass?: string;
  children: React.ReactNode;
}

export const SlideOverDrawer: React.FC<SlideOverDrawerProps> = ({
  open,
  onClose,
  title,
  subtitle,
  headerActions,
  footerText,
  maxWidthClass = 'md:max-w-[480px]',
  children,
}) => {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = prevOverflow;
    };
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col md:flex-row justify-end bg-black/65 backdrop-blur-xs"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className={`mt-auto md:mt-0 w-full ${maxWidthClass} max-h-[88vh] md:max-h-none md:h-full bg-[#0D1422] border-t md:border-t-0 md:border-l border-[#1E2B3E] rounded-t-2xl md:rounded-none shadow-2xl flex flex-col overflow-hidden animate-slide-in-up md:animate-slide-in-right`}
      >
        {/* Mobile drag handle */}
        <div className="md:hidden flex justify-center pt-2 pb-1">
          <span className="w-10 h-1 rounded-full bg-[#2B3B55]" />
        </div>

        {/* Sticky Header */}
        <div className="px-4 py-3 border-b border-[#1E2B3E] flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <h3 className="text-sm font-semibold text-[#E6EDF5] truncate">{title}</h3>
            {subtitle && (
              <p className="text-[11px] text-[#8C9DB5] mt-0.5 truncate">{subtitle}</p>
            )}
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {headerActions}
            <button
              type="button"
              onClick={onClose}
              aria-label="Schließen"
              className="p-1.5 rounded-lg bg-[#101826] border border-[#253347] text-[#94A3B8] hover:text-[#E6EDF5] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto p-4 space-y-4">{children}</div>

        {/* Sticky Footer */}
        <div className="px-4 py-3 border-t border-[#1E2B3E] bg-[#0A0F1A]/80 flex items-center justify-between gap-3 shrink-0 pb-safe">
          <span className="text-xs text-[#8C9DB5] truncate">{footerText ?? ''}</span>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 text-xs font-semibold rounded-lg bg-amber-500 hover:bg-amber-400 text-[#0A0F1A] transition-colors cursor-pointer shrink-0"
          >
            Fertig
          </button>
        </div>
      </div>
    </div>
  );
};
