import React from 'react';

/**
 * 바탕색 위에 색을 pct%만 얹는 겹. CSS color-mix()는 Chrome 111부터라 오래된 WebView(안드로이드 9 등)에서는
 * 선언이 통째로 무시되어 시간표 네모처럼 배경이 사라진다 → 불투명도로 같은 색을 만든다.
 * 부모에는 바탕색과 `isolate`, 그리고 relative나 absolute가 있어야 한다.
 */
export const Tint: React.FC<{ color: string; pct: number; className?: string }> = ({ color, pct, className = '' }) => (
  <span
    aria-hidden="true"
    className={`absolute inset-0 -z-10 rounded-[inherit] pointer-events-none ${className}`}
    style={{ backgroundColor: color, opacity: pct / 100 }}
  />
);
