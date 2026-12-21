import React from 'react';
import { SubScreen } from './v2/Shell';

/** 설정·알림·앱 정보 같은 하위 화면 공통 틀 (뒤로가기·스크롤 그림자는 SubScreen이 처리) */
export const SubpageLayout: React.FC<{ title: string; onBack: () => void; children: React.ReactNode }> = ({
  title,
  onBack,
  children,
}) => (
  // 하위 화면끼리 옮겨도 스크롤이 맨 위에서 시작하게 제목마다 새로 그림
  <SubScreen key={title} title={title} onBack={onBack}>
    {children}
  </SubScreen>
);
