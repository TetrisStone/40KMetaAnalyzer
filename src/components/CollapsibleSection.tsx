import React, { useState } from 'react';
import { ChevronDown } from 'lucide-react';

export interface CollapsibleSectionProps {
  title: string;
  subtitle?: string;
  icon?: React.ReactNode;
  badge?: string | number | null;
  badgeTone?: 'amber' | 'sky' | 'emerald' | 'violet' | 'neutral';
  summary?: React.ReactNode;
  headerActions?: React.ReactNode;
  defaultOpen?: boolean;
  open?: boolean;
  onOpenChange?: (next: boolean) => void;
  noPadding?: boolean;
  className?: string;
  children: React.ReactNode;
}

const BADGE_CLASSES: Record<NonNullable<CollapsibleSectionProps['badgeTone']>, string> = {
  amber: 'bg-amber-500/15 text-amber-300 border-amber-500/35',
  sky: 'bg-sky-500/15 text-sky-300 border-sky-500/35',
  emerald: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35',
  violet: 'bg-violet-500/15 text-violet-300 border-violet-500/35',
  neutral: 'bg-[#192436] text-[#CBD5E1] border-[#29384F]',
};

export const CollapsibleSection: React.FC<CollapsibleSectionProps> = ({
  title,
  subtitle,
  icon,
  badge,
  badgeTone = 'amber',
  summary,
  headerActions,
  defaultOpen = true,
  open,
  onOpenChange,
  noPadding = false,
  className = '',
  children,
}) => {
  const [internalOpen, setInternalOpen] = useState(defaultOpen);
  const isControlled = open !== undefined;
  const isOpen = isControlled ? open : internalOpen;

  const toggle = () => {
    const next = !isOpen;
    if (!isControlled) setInternalOpen(next);
    onOpenChange?.(next);
  };

  const hasBadge = badge !== undefined && badge !== null && badge !== '' && badge !== 0;

  return (
    <section
      className={`bg-[#101826] border border-[#1E2B3E] rounded-xl overflow-hidden shadow-sm ${className}`}
    >
      <div className="flex items-center justify-between gap-2 px-4 py-3 hover:bg-[#141E30]/70 transition-colors">
        <button
          type="button"
          onClick={toggle}
          aria-expanded={isOpen}
          className="flex-1 min-w-0 flex items-center gap-2.5 text-left cursor-pointer focus-visible:outline-none"
        >
          <ChevronDown
            className={`w-4 h-4 text-[#8C9DB5] shrink-0 transition-transform duration-150 ${
              isOpen ? 'rotate-0' : '-rotate-90'
            }`}
          />
          {icon && <span className="shrink-0 flex items-center">{icon}</span>}
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-sm font-semibold text-[#E6EDF5] truncate">{title}</h3>
              {hasBadge && (
                <span
                  className={`inline-flex items-center px-2 py-0.5 text-[11px] font-mono tabular-nums font-medium rounded-full border ${BADGE_CLASSES[badgeTone]}`}
                >
                  {badge}
                </span>
              )}
              {summary && (
                <div className="text-xs text-[#8C9DB5] truncate flex items-center gap-1.5">
                  {summary}
                </div>
              )}
            </div>
            {subtitle && (
              <p className="text-[11px] text-[#7D8FA8] mt-0.5 truncate">{subtitle}</p>
            )}
          </div>
        </button>

        {headerActions && (
          <div
            className="shrink-0 flex items-center gap-2"
            onClick={(e) => e.stopPropagation()}
          >
            {headerActions}
          </div>
        )}
      </div>

      {isOpen && (
        <div className={`border-t border-[#1E2B3E] ${noPadding ? '' : 'p-4'}`}>
          {children}
        </div>
      )}
    </section>
  );
};
