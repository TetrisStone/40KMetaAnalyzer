import React, { useEffect, useRef, useState } from 'react';
import { ResponsiveContainer } from 'recharts';

interface ChartContainerProps {
  className?: string;
  children: React.ReactElement;
}

/**
 * Wraps Recharts ResponsiveContainer and only mounts the chart once the host element
 * actually has positive dimensions (width > 0 && height > 0).
 * Prevents repeated Recharts "width(-1) and height(-1) of chart should be greater than 0"
 * console warnings when charts live inside hidden responsive tabs or collapsed panels.
 */
export const ChartContainer: React.FC<ChartContainerProps> = ({ className = 'h-[300px] w-full', children }) => {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const el = hostRef.current;
    if (!el) return;

    const check = () => {
      const rect = el.getBoundingClientRect();
      const nextReady = rect.width > 0 && rect.height > 0;
      setReady((prev) => (prev === nextReady ? prev : nextReady));
    };

    check();

    if (typeof ResizeObserver !== 'undefined') {
      const observer = new ResizeObserver(() => check());
      observer.observe(el);
      return () => observer.disconnect();
    }

    window.addEventListener('resize', check);
    return () => window.removeEventListener('resize', check);
  }, []);

  return (
    <div ref={hostRef} className={`${className} min-w-0`}>
      {ready ? (
        <ResponsiveContainer width="100%" height="100%" minWidth={1} minHeight={1}>
          {children}
        </ResponsiveContainer>
      ) : null}
    </div>
  );
};
