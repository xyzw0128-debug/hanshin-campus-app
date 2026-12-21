import React from 'react';
import ReactDOM from 'react-dom/client';
import { App } from './App';
import { ErrorBoundary } from './components/ErrorBoundary';
import './index.css';
import { applyDesignLab, loadDesignLab } from './utils/designLab';

// 디자인 실험(개발용) 값이 저장돼 있으면 첫 화면 전에 덮어씀 (깜빡임 방지). 배포 앱에는 실험 메뉴가 없어 저장값도 없음.
applyDesignLab(loadDesignLab());

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </React.StrictMode>
);
