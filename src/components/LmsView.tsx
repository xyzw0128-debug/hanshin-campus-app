import React, { useState } from 'react';
import { RefreshCw, Search, Settings } from 'lucide-react';
import { AppStateData, AssignmentItem } from '../types';
import { SubjectFilter } from './SubjectFilter';
import { TodoAgenda } from './TodoAgenda';
import { isActiveAssignment, isActiveLecture } from '../utils/lmsItems';
import type { TodoSub } from '../utils/navHistory';
import { useNow } from '../hooks/useNow';
import { HeaderIconButton, HeaderTabs, HeaderTitleRow } from './TabHeader';

/** 제목·과목명에서 찾기: 띄어 쓴 낱말이 모두 들어 있으면 일치 (대소문자·띄어쓰기 무시) */
const normalize = (s: string) => (s || '').toLowerCase().replace(/\s+/g, '');
export function matchesQuery(item: { title: string; courseNm: string }, query: string): boolean {
  const haystack = normalize(`${item.title} ${item.courseNm}`);
  return (query || '')
    .split(/\s+/)
    .map(normalize)
    .filter(Boolean)
    .every(term => haystack.includes(term));
}

const LMS_SUB_TABS: Array<{ id: TodoSub; label: string }> = [
  { id: 'all', label: '전체' },
  { id: 'assignments', label: '과제·퀴즈' },
  { id: 'lectures', label: '온라인 강의' },
];

export const TODO_TABS: TodoSub[] = ['all', 'assignments', 'lectures'];

/** 할 일·소식 상단 바: 제목 · 통합 검색 · 새로고침 · 설정 · 하위 탭(둘 이상일 때) */
export const LmsHeader: React.FC<{
  title: string;
  tabs: TodoSub[];
  state: AppStateData;
  subTab: TodoSub;
  onSubTabChange: (sub: TodoSub) => void;
  onOpenSearch: () => void;
  isSyncing: boolean;
  onSync: () => void;
  onOpenSettings: () => void;
}> = ({ title, tabs, state, subTab, onSubTabChange, onOpenSearch, isSyncing, onSync, onOpenSettings }) => {
  const nowMs = useNow().getTime();
  const badgeFor = (id: TodoSub): number => {
    if (id === 'all') return badgeFor('assignments') + badgeFor('lectures');
    if (id === 'assignments') return state.assignments.filter(a => isActiveAssignment(a, nowMs)).length;
    if (id === 'lectures') return state.lectures.filter(l => isActiveLecture(l, nowMs)).length;
    return 0;
  };

  return (
    <>
      <HeaderTitleRow title={title}>
          <HeaderIconButton label="LMS 새로고침" onClick={onSync} disabled={isSyncing}>
            <RefreshCw className={`w-5 h-5 ${isSyncing ? 'animate-spin' : ''}`} />
          </HeaderIconButton>
          <HeaderIconButton label="통합 검색" onClick={onOpenSearch}>
            <Search className="w-5 h-5" />
          </HeaderIconButton>
          <HeaderIconButton label="설정" onClick={onOpenSettings}>
            <Settings className="w-5 h-5" />
          </HeaderIconButton>
      </HeaderTitleRow>
      {tabs.length > 1 && (
        <HeaderTabs
          tabs={LMS_SUB_TABS.filter(t => tabs.includes(t.id)).map(t => ({ ...t, badge: badgeFor(t.id) }))}
          active={subTab}
          onChange={onSubTabChange}
        />
      )}
    </>
  );
};

/** 할 일 탭: 과목 거르기 + 날짜별 목록 */
export const TodoView: React.FC<{
  state: AppStateData;
  sub: TodoSub;
  colors: Map<string, number>;
  onOpenAssignment: (a: AssignmentItem) => void;
  onOpenCourse: (courseId: string) => void;
  focusId: string | null;
  onFocused: () => void;
}> = ({ state, sub, colors, onOpenAssignment, onOpenCourse, focusId, onFocused }) => {
  const [subject, setSubject] = useState('전체');
  const subjects = ['전체', ...Array.from(new Set(state.courses.map(c => c.course_nm)))];
  const mine = <T extends { courseNm: string }>(items: T[]) => (subject === '전체' ? items : items.filter(i => i.courseNm === subject));
  return (
    <div className="space-y-1">
      {subjects.length > 2 && <SubjectFilter subjects={subjects} selectedSubject={subject} onSelectSubject={setSubject} />}
      <TodoAgenda
        assignments={sub === 'lectures' ? [] : mine(state.assignments)}
        lectures={sub === 'assignments' ? [] : mine(state.lectures)}
        colors={colors}
        onOpenAssignment={onOpenAssignment}
        onOpenCourse={onOpenCourse}
        notSynced={state.courses.length === 0}
        focusId={focusId}
        onFocused={onFocused}
      />
    </div>
  );
};
