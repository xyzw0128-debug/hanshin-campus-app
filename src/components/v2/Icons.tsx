import React from 'react';
import { fileTypeOf } from '../../utils/materials';

/**
 * 한신대 앱 v2.0 전용 24px 스트로크 SVG 아이콘 키트.
 * 조합 시안 수정판의 아이콘 언어를 JSX로 직접 구현한다(innerHTML 미사용).
 */
export type V2IconName =
  | 'search'
  | 'bell'
  | 'bellOff'
  | 'sync'
  | 'back'
  | 'close'
  | 'chev'
  | 'tabToday'
  | 'tabTodo'
  | 'tabClass'
  | 'tabCampus'
  | 'tabMe'
  | 'eye'
  | 'eyeOff'
  | 'pin'
  | 'person'
  | 'clock'
  | 'file'
  | 'calPlus'
  | 'cal'
  | 'flag'
  | 'seat'
  | 'check'
  | 'warn'
  | 'info'
  | 'gear'
  | 'shield'
  | 'hook'
  | 'palette'
  | 'spark'
  | 'notice'
  | 'book'
  | 'leaf'
  | 'users'
  | 'wallet'
  | 'award'
  | 'swap'
  | 'rules'
  | 'period'
  | 'branch'
  | 'ext'
  | 'logout'
  | 'play'
  | 'quiz'
  | 'assign'
  | 'lecture'
  | 'grad'
  | 'chart'
  | 'download'
  | 'house'
  | 'globe'
  | 'portal'
  | 'uchek'
  | 'libcard'
  | 'enroll'
  | 'lms'
  | 'sun'
  | 'moon'
  | 'auto'
  | 'door'
  | 'mail'
  | 'dots'
  | 'stack'
  | 'phone'
  | 'lock'
  | 'battery'
  | 'link'
  | 'login';

interface V2IconProps {
  name: V2IconName;
  size?: number;
  className?: string;
  strokeWidth?: number;
}

const renderGlyph = (name: V2IconName): React.ReactNode => {
  switch (name) {
    case 'search':
      return (
        <>
          <circle cx="11" cy="11" r="6.5" />
          <path d="M16 16l4.5 4.5" />
        </>
      );
    case 'bell':
      return (
        <>
          <path d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 2h-15z" />
          <path d="M10 20.8a2.1 2.1 0 0 0 4 0" />
        </>
      );
    case 'bellOff':
      return (
        <>
          <path d="M8.2 6.2A6 6 0 0 1 18 11v4.2M6 11v5.5l-1.5 2H17" />
          <path d="M10 20.8a2.1 2.1 0 0 0 4 0" />
          <path d="M4 4l16 16" />
        </>
      );
    case 'sync':
      return (
        <>
          <path d="M19.5 12a7.5 7.5 0 0 1-13.1 5" />
          <path d="M4.5 12a7.5 7.5 0 0 1 13.1-5" />
          <path d="M17.8 3.5v3.7h-3.7" />
          <path d="M6.2 20.5v-3.7h3.7" />
        </>
      );
    case 'back':
      return <path d="M15 5l-7 7 7 7" />;
    case 'close':
      return <path d="M6.5 6.5l11 11M17.5 6.5l-11 11" />;
    case 'chev':
      return <path d="M9.5 5.5L16 12l-6.5 6.5" />;
    case 'tabToday':
      return (
        <>
          <path d="M7 3.5v17" />
          <circle cx="7" cy="7.5" r="2.4" fill="currentColor" />
          <circle cx="7" cy="16.5" r="2.4" fill="var(--bg)" />
          <path d="M12.5 7.5h8M12.5 16.5h5.5" />
        </>
      );
    case 'tabTodo':
      return (
        <>
          <path d="M20.5 12A8.5 8.5 0 1 1 14 3.75" />
          <path d="M8.5 11.8l3 3L20 6.2" />
        </>
      );
    case 'tabClass':
      return (
        <>
          <rect x="3.5" y="4.5" width="17" height="15.5" rx="2.5" />
          <path d="M3.5 9.5h17M9.2 9.5V20M14.8 9.5V20" />
          <path d="M12 14.5h.01" />
        </>
      );
    case 'tabCampus':
      return (
        <>
          <path d="M12 2.8l4.3 5.6h-2.5l3.7 4.8h-2.7l3.7 5.1H5.5l3.7-5.1H6.5l3.7-4.8H7.7z" />
          <path d="M12 18.3V21.5" />
        </>
      );
    case 'tabMe':
      return (
        <>
          <circle cx="12" cy="8.3" r="3.9" />
          <path d="M4.5 20.5c1.2-3.8 4-5.7 7.5-5.7s6.3 1.9 7.5 5.7" />
        </>
      );
    case 'eye':
      return (
        <>
          <path d="M2.5 12s3.5-6.5 9.5-6.5 9.5 6.5 9.5 6.5-3.5 6.5-9.5 6.5S2.5 12 2.5 12z" />
          <circle cx="12" cy="12" r="2.8" />
        </>
      );
    case 'eyeOff':
      return (
        <>
          <path d="M9.9 5.7A9.8 9.8 0 0 1 12 5.5c6 0 9.5 6.5 9.5 6.5a16 16 0 0 1-2.6 3.4M6.1 7.2C3.7 8.9 2.5 12 2.5 12s3.5 6.5 9.5 6.5a9 9 0 0 0 4.4-1.1" />
          <path d="M10 10.1a2.8 2.8 0 0 0 3.9 3.9" />
          <path d="M4 4l16 16" />
        </>
      );
    case 'pin':
      return (
        <>
          <path d="M12 21s-6.5-6-6.5-11a6.5 6.5 0 0 1 13 0c0 5-6.5 11-6.5 11z" />
          <circle cx="12" cy="10" r="2.3" />
        </>
      );
    case 'person':
      return (
        <>
          <circle cx="12" cy="8.5" r="3.5" />
          <path d="M5.5 20c1-3.3 3.6-5 6.5-5s5.5 1.7 6.5 5" />
        </>
      );
    case 'clock':
      return (
        <>
          <circle cx="12" cy="12" r="8.5" />
          <path d="M12 7.5V12l3 2" />
        </>
      );
    case 'file':
      return (
        <>
          <path d="M6.5 3.5h7l4 4v13h-11z" />
          <path d="M13.5 3.5v4h4" />
        </>
      );
    case 'calPlus':
      return (
        <>
          <rect x="3.5" y="5" width="17" height="15.5" rx="2.5" />
          <path d="M3.5 10h17M8 3v4M16 3v4M12 12.8v5M9.5 15.3h5" />
        </>
      );
    case 'cal':
      return (
        <>
          <rect x="3.5" y="5" width="17" height="15.5" rx="2.5" />
          <path d="M3.5 10h17M8 3v4M16 3v4M7.5 14h2M11 14h2M14.5 14h2M7.5 17h2M11 17h2" />
        </>
      );
    case 'flag':
      return (
        <>
          <path d="M5.5 21V4" />
          <path d="M5.5 4.5h11.5l-2.2 4 2.2 4H5.5" />
        </>
      );
    case 'seat':
      return (
        <>
          <path d="M7.5 4v9h9.5" />
          <path d="M7.5 13l-1.3 7.5M17 13l1.3 7.5M7 17h10.5" />
        </>
      );
    case 'check':
      return <path d="M5 12.5l4.5 4.5L19 7.5" />;
    case 'warn':
      return (
        <>
          <path d="M12 4l9 16H3z" />
          <path d="M12 10v4.5M12 17.4v.1" />
        </>
      );
    case 'info':
      return (
        <>
          <circle cx="12" cy="12" r="8.5" />
          <path d="M12 11v5.5M12 7.8v.1" />
        </>
      );
    case 'gear':
      return (
        <>
          <circle cx="12" cy="12" r="3" />
          <path d="M19.4 13.5l1.6 1.2-2 3.5-1.9-.7a7.6 7.6 0 0 1-2.4 1.4l-.3 2.1h-4l-.3-2.1a7.6 7.6 0 0 1-2.4-1.4l-1.9.7-2-3.5 1.6-1.2a7.4 7.4 0 0 1 0-3L3 9.3l2-3.5 1.9.7a7.6 7.6 0 0 1 2.4-1.4L9.6 3h4l.3 2.1a7.6 7.6 0 0 1 2.4 1.4l1.9-.7 2 3.5-1.6 1.2a7.4 7.4 0 0 1 0 3z" />
        </>
      );
    case 'shield':
      return (
        <>
          <path d="M12 3l7.5 3v5.5c0 4.6-3.2 8.2-7.5 9.5-4.3-1.3-7.5-4.9-7.5-9.5V6z" />
          <path d="M8.8 12l2.2 2.2 4.2-4.4" />
        </>
      );
    case 'hook':
      return (
        <>
          <circle cx="6.8" cy="16.8" r="2.4" />
          <circle cx="17.2" cy="16.8" r="2.4" />
          <circle cx="12" cy="6.8" r="2.4" />
          <path d="M10.8 9L8 14.6M13.2 9l2.8 5.6M9.2 16.8h5.6" />
        </>
      );
    case 'palette':
      return (
        <>
          <path d="M12 3.5a8.5 8.5 0 1 0 0 17c1.2 0 1.6-.9 1.2-1.8-.5-1-.1-2.2 1.2-2.2h2.2a3.9 3.9 0 0 0 3.9-3.9c0-5-3.8-9.1-8.5-9.1z" />
          <circle cx="7.8" cy="11.5" r="1.1" fill="currentColor" stroke="none" />
          <circle cx="10.6" cy="7.6" r="1.1" fill="currentColor" stroke="none" />
          <circle cx="15.1" cy="8" r="1.1" fill="currentColor" stroke="none" />
        </>
      );
    case 'spark':
      return (
        <>
          <path d="M11 3.5l1.7 4.8 4.8 1.7-4.8 1.7L11 16.5l-1.7-4.8L4.5 10l4.8-1.7z" />
          <path d="M18 14.5l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8z" />
        </>
      );
    case 'notice':
      return (
        <>
          <path d="M4 10v4h3l7.5 4.5v-13L7 10z" />
          <path d="M17.8 9a4 4 0 0 1 0 6" />
        </>
      );
    case 'book':
      return (
        <>
          <path d="M4.5 5.5c2.5-1 5-1 7.5.5v13c-2.5-1.5-5-1.5-7.5-.5z" />
          <path d="M19.5 5.5c-2.5-1-5-1-7.5.5v13c2.5-1.5 5-1.5 7.5-.5z" />
        </>
      );
    case 'leaf':
      return (
        <>
          <path d="M5 19c0-8 5-13.5 14.5-14 0 9.5-5.5 14-14.5 14z" />
          <path d="M5 19l7.5-7.5" />
        </>
      );
    case 'users':
      return (
        <>
          <circle cx="9" cy="9" r="3" />
          <path d="M3.5 19c.8-3 3-4.5 5.5-4.5s4.7 1.5 5.5 4.5" />
          <circle cx="16.5" cy="9.5" r="2.4" />
          <path d="M16.2 14.5c2.2 0 3.7 1.3 4.3 4" />
        </>
      );
    case 'wallet':
      return (
        <>
          <rect x="3.5" y="6" width="17" height="13" rx="2.5" />
          <path d="M3.5 10.2h17" />
          <path d="M15.5 14.8h2" />
        </>
      );
    case 'award':
      return (
        <>
          <circle cx="12" cy="9" r="5" />
          <path d="M9.2 13.3L7.8 21l4.2-2.4 4.2 2.4-1.4-7.7" />
        </>
      );
    case 'swap':
      return <path d="M5 8.5h13l-3.5-3.5M19 15.5H6l3.5 3.5" />;
    case 'rules':
      return (
        <>
          <path d="M6.5 3.5h11v17h-11z" />
          <path d="M9.5 8h5M9.5 11.5h5M9.5 15h3" />
        </>
      );
    case 'period':
      return (
        <>
          <rect x="3.5" y="5" width="17" height="15.5" rx="2.5" />
          <path d="M3.5 10h17M8 3v4M16 3v4M7.5 15h9" />
          <path d="M7.5 13.5v3M16.5 13.5v3" />
        </>
      );
    case 'branch':
      return (
        <>
          <circle cx="6.5" cy="5.8" r="2.2" />
          <circle cx="6.5" cy="18.2" r="2.2" />
          <circle cx="17.5" cy="8.8" r="2.2" />
          <path d="M6.5 8v8M6.5 13.2c0-3 3-4.4 8.8-4.4" />
        </>
      );
    case 'ext':
      return (
        <>
          <path d="M13.5 4.5h6v6M19.5 4.5L11 13" />
          <path d="M17.5 14v5.5h-13v-13H10" />
        </>
      );
    case 'logout':
      return (
        <>
          <path d="M14 4.5h4.5v15H14" />
          <path d="M10 8l-4 4 4 4M6 12h9.5" />
        </>
      );
    case 'play':
      return <path d="M9 7.2v9.6l7.6-4.8z" fill="currentColor" />;
    case 'quiz':
      return (
        <>
          <rect x="5" y="3.5" width="14" height="17" rx="2.2" />
          <path d="M9.6 9.3a2.4 2.4 0 1 1 3.2 2.3c-.5.2-.8.6-.8 1.1v.8M12 16.6v.1" />
        </>
      );
    case 'assign':
      return (
        <>
          <path d="M6.5 3.5h7l4 4v13h-11z" />
          <path d="M13.5 3.5v4h4M9 13.5l2 2 4-4" />
        </>
      );
    case 'lecture':
      return (
        <>
          <rect x="3.5" y="5" width="17" height="12" rx="2" />
          <path d="M10.5 8.6v4.8l4-2.4z" fill="currentColor" />
          <path d="M8.5 20h7" />
        </>
      );
    case 'grad':
      return (
        <>
          <path d="M2.5 9.5L12 5l9.5 4.5L12 14z" />
          <path d="M6.5 11.6v4.4c1.5 1.5 3.5 2.2 5.5 2.2s4-.7 5.5-2.2v-4.4" />
          <path d="M21.5 9.5v5" />
        </>
      );
    case 'chart':
      return (
        <>
          <path d="M4 19.5h16" />
          <path d="M5.5 15l4.5-4.5 3 3 6-6.5" />
        </>
      );
    case 'download':
      return <path d="M12 4v11M7.5 10.5L12 15l4.5-4.5M5 19.5h14" />;
    case 'house':
      return (
        <>
          <path d="M4 11l8-6.5 8 6.5" />
          <path d="M6 9.8v9.7h12V9.8" />
          <path d="M10 19.5v-5h4v5" />
        </>
      );
    case 'globe':
      return (
        <>
          <circle cx="12" cy="12" r="8.5" />
          <path d="M3.5 12h17M12 3.5c2.4 2.4 3.5 5.4 3.5 8.5s-1.1 6.1-3.5 8.5c-2.4-2.4-3.5-5.4-3.5-8.5s1.1-6.1 3.5-8.5z" />
        </>
      );
    case 'portal':
      return (
        <>
          <path d="M3.5 9L12 4.2 20.5 9" />
          <path d="M5.8 9.8v7.7M9.9 9.8v7.7M14.1 9.8v7.7M18.2 9.8v7.7M3.5 19.8h17" />
        </>
      );
    case 'uchek':
      return (
        <>
          <rect x="6.8" y="2.8" width="10.4" height="18.4" rx="2.6" />
          <path d="M9.4 11.8l2 2 3.3-3.8" />
          <path d="M11 18.2h2" />
        </>
      );
    case 'libcard':
      return (
        <>
          <rect x="3" y="5.5" width="18" height="13" rx="2.2" />
          <circle cx="8.3" cy="10.6" r="2" />
          <path d="M5.6 15.4c.6-1.4 1.6-2 2.7-2s2.1.6 2.7 2" />
          <path d="M13.5 9.5h4.5M13.5 12.2h4.5M13.5 14.9h2.5" />
        </>
      );
    case 'login':
      return (
        <>
          <path d="M13.5 4.5h4a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2h-4" />
          <path d="M4.5 12h10M11 8.5l3.5 3.5-3.5 3.5" />
        </>
      );
    case 'enroll':
      return (
        <>
          <path d="M8.5 3.8h7v3h-7z" />
          <path d="M8.5 5.3H5.8v15h12.4v-15h-2.7" />
          <path d="M12 10.3v6M9 13.3h6" />
        </>
      );
    case 'lms':
      return (
        <>
          <rect x="3" y="4.5" width="18" height="12.5" rx="2" />
          <path d="M10.4 8.3v5.2l4.3-2.6z" />
          <path d="M8.5 20.3h7M12 17v3.3" />
        </>
      );
    case 'sun':
      return (
        <>
          <circle cx="12" cy="12" r="4" />
          <path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4" />
        </>
      );
    case 'moon':
      return <path d="M19.5 14.5A8 8 0 0 1 9.5 4.5a8 8 0 1 0 10 10z" />;
    case 'auto':
      return (
        <>
          <circle cx="12" cy="12" r="8.5" />
          <path d="M12 3.5v17a8.5 8.5 0 0 0 0-17z" fill="currentColor" />
        </>
      );
    case 'door':
      return (
        <>
          <path d="M6 20.5V4.5h9v16" />
          <path d="M15 6.5h3v14M4 20.5h16" />
          <path d="M12 12.5v.1" />
        </>
      );
    case 'mail':
      return (
        <>
          <rect x="3.5" y="5.5" width="17" height="13" rx="2" />
          <path d="M4 6.5l8 6 8-6" />
        </>
      );
    case 'dots':
      return (
        <>
          <circle cx="6" cy="12" r="1.3" fill="currentColor" />
          <circle cx="12" cy="12" r="1.3" fill="currentColor" />
          <circle cx="18" cy="12" r="1.3" fill="currentColor" />
        </>
      );
    case 'stack':
      return (
        <>
          <path d="M12 4l8.5 4.5L12 13 3.5 8.5z" />
          <path d="M3.5 12.5L12 17l8.5-4.5M3.5 16.2L12 20.7l8.5-4.5" />
        </>
      );
    case 'phone':
      return (
        <path d="M6.6 4.5h2.8l1.4 3.6-1.9 1.5a11.5 11.5 0 0 0 5.5 5.5l1.5-1.9 3.6 1.4v2.8a1.8 1.8 0 0 1-1.9 1.8A14.5 14.5 0 0 1 4.8 6.4 1.8 1.8 0 0 1 6.6 4.5z" />
      );
    case 'lock':
      return (
        <>
          <rect x="5" y="10.5" width="14" height="10" rx="2.2" />
          <path d="M8.5 10.5V7.5a3.5 3.5 0 0 1 7 0v3" />
          <circle cx="12" cy="15.5" r="1.2" fill="currentColor" stroke="none" />
        </>
      );
    case 'battery':
      return (
        <>
          <rect x="3" y="7" width="16.5" height="10" rx="2" />
          <path d="M21 10.2v3.6" />
          <path d="M11.8 9.5L9.5 12h3.2l-2 2.5" />
        </>
      );
    case 'link':
      return (
        <>
          <path d="M10.5 13.5l3-3" />
          <path d="M13 7.5l1.8-1.8a3.2 3.2 0 1 1 4.5 4.5L17.5 12" />
          <path d="M11 16.5l-1.8 1.8a3.2 3.2 0 1 1-4.5-4.5L6.5 12" />
        </>
      );
  }
};

export const V2Icon: React.FC<V2IconProps> = ({
  name,
  size = 20,
  className = '',
  strokeWidth = 1.7,
}) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth={strokeWidth}
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    className={`inline-block shrink-0 ${className}`}
  >
    {renderGlyph(name)}
  </svg>
);

/** 확장자별 파일 아이콘 (PDF/ZIP/XLSX/HWP/PPTX 등 색상 분기) */
export const FileTypeIcon: React.FC<{ fileName: string; className?: string }> = ({
  fileName,
  className = '',
}) => {
  const type = fileTypeOf(fileName);
  const ext = type || 'FILE';
  const color =
    type === 'PDF'
      ? 'var(--urgent)'
      : type === 'ZIP' || type === 'PPT'
        ? 'var(--soon)'
        : type === 'XLS'
          ? 'var(--ok)'
          : type === 'HWP' || type === 'DOC'
            ? 'var(--info)'
            : 'var(--ink-2)';

  return (
    <svg
      width={32}
      height={36}
      viewBox="0 0 32 36"
      aria-hidden="true"
      className={`shrink-0 ${className}`}
    >
      <path
        d="M5 2.5h15l7 7v22a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-27a2 2 0 0 1 2-2z"
        fill="var(--surface)"
        stroke="var(--line-strong)"
      />
      <path d="M20 2.5v7h7" fill="none" stroke="var(--line-strong)" />
      <rect x="0" y="18" width="24" height="10" rx="2" fill={color} />
      <text
        x="12"
        y="25.4"
        textAnchor="middle"
        fontSize="7.4"
        fontWeight="700"
        fill="#ffffff"
      >
        {ext}
      </text>
    </svg>
  );
};
