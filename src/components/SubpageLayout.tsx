import React from 'react';
import { ArrowLeft } from 'lucide-react';

interface SubpageLayoutProps {
  title: string;
  onBack: () => void;
  children: React.ReactNode;
}

/**
 * 설정·알림·앱 정보 같은 하위 화면 공통 레이아웃 (하단 탭을 덮는 전체 화면)
 * 안드로이드 뒤로가기는 onBack과 같게 동작 (App에서 services/backNav.ts의 useBackHandler로 등록)
 */
export const SubpageLayout: React.FC<SubpageLayoutProps> = ({ title, onBack, children }) => (
  <div className="absolute inset-0 z-30 flex flex-col bg-surface">
    <div className="flex items-center gap-1 pl-1 min-h-14 border-b border-outline-variant bg-surface-container">
      <button
        onClick={onBack}
        className="w-12 h-12 flex items-center justify-center rounded-full text-on-surface hover:bg-surface-container-high"
        aria-label="뒤로"
      >
        <ArrowLeft className="w-6 h-6" />
      </button>
      <h1 className="text-title-l text-on-surface">{title}</h1>
    </div>
    <div className="flex-1 overflow-y-auto no-scrollbar px-3 pt-3 pb-10">{children}</div>
  </div>
);
