import React, { useEffect, useMemo, useState } from 'react';
import { ChevronRight, ExternalLink, Search, X } from 'lucide-react';
import { AppStateData, AssignmentItem, LectureItem, NoticeItem, HomepageNotice } from '../types';
import { sourceName as boardName } from '../data/schoolSources';
import { stripLectureProgress } from '../services/lmsScraper';
import { matchesQuery } from './LmsView';
import { mergeSchoolNotices } from './NewsViews';
import type { ScheduleItem } from '../utils/schedule';
import { formatRange } from './NewsViews';
import { useBackHandler } from '../services/backNav';

/**
 * 통합 검색 (docs/ia-redesign.md 3.7): 과제·퀴즈 · 온라인 강의 · 과목 공지 · 학교 공지 · 일정을 종류별로 묶어 보여 줌.
 * 성적·학적 같은 민감 정보는 검색하지 않는다 (6절)
 */
export const SearchOverlay: React.FC<{
  open: boolean;
  onClose: () => void;
  state: AppStateData;
  schedule: ScheduleItem[];
  onOpenAssignment: (a: AssignmentItem) => void;
  onOpenLecture: (l: LectureItem) => void;
  onOpenNotice: (n: NoticeItem) => void;
  onOpenSchoolNotice: (n: HomepageNotice) => void;
  onOpenSchedule: (s: ScheduleItem) => void;
}> = ({ open, onClose, state, schedule, onOpenAssignment, onOpenLecture, onOpenNotice, onOpenSchoolNotice, onOpenSchedule }) => {
  const [query, setQuery] = useState('');
  useBackHandler(open, onClose);
  // 닫으면 검색어도 비움 (다시 열 때 새로 찾기)
  useEffect(() => {
    if (!open) setQuery('');
  }, [open]);
  const q = query.trim();

  const groups = useMemo(() => {
    if (!q) return [];
    const LIMIT = 20;
    return [
      {
        title: '과제·퀴즈',
        rows: state.assignments
          .filter(a => matchesQuery(a, q))
          .slice(0, LIMIT + 1)
          .map(a => ({ key: a.id, sub: a.courseNm, title: a.title, onClick: () => onOpenAssignment(a) })),
      },
      {
        title: '온라인 강의',
        rows: state.lectures
          .filter(l => matchesQuery({ title: stripLectureProgress(l.title), courseNm: l.courseNm }, q))
          .slice(0, LIMIT + 1)
          .map(l => ({ key: l.id, sub: l.courseNm, title: stripLectureProgress(l.title), onClick: () => onOpenLecture(l) })),
      },
      {
        title: '과목 공지',
        rows: state.notices
          .filter(n => matchesQuery(n, q))
          .slice(0, LIMIT + 1)
          .map(n => ({ key: n.id, sub: `${n.courseNm} · ${n.dateStr}`, title: n.title, onClick: () => onOpenNotice(n) })),
      },
      {
        title: '학교 공지',
        rows: mergeSchoolNotices(state.homepage, 'all')
          .filter(n => matchesQuery({ title: n.title, courseNm: boardName(n.boardId) }, q))
          .slice(0, LIMIT + 1)
          .map(n => ({
            key: `${n.boardId}_${n.artclNo}`,
            sub: [boardName(n.boardId), n.dateStr || n.seenDate].filter(Boolean).join(' · '),
            title: n.title,
            external: true,
            onClick: () => onOpenSchoolNotice(n),
          })),
      },
      {
        title: '일정',
        rows: schedule
          .filter(s => matchesQuery({ title: s.title, courseNm: '' }, q))
          .sort((a, b) => b.endDate.localeCompare(a.endDate))
          .slice(0, LIMIT + 1)
          .map(s => ({ key: s.id, sub: formatRange(s), title: s.title, onClick: () => onOpenSchedule(s) })),
      },
    ]
      .filter(g => g.rows.length > 0)
      // LIMIT+1개를 받아 넘치면 'N+'로 표시 (더 좁혀 찾도록)
      .map(g => ({ ...g, more: g.rows.length > LIMIT, rows: g.rows.slice(0, LIMIT) }));
  }, [q, state.assignments, state.lectures, state.notices, state.homepage, schedule, onOpenAssignment, onOpenLecture, onOpenNotice, onOpenSchoolNotice, onOpenSchedule]);

  if (!open) return null;
  return (
    <div className="absolute inset-0 z-30 flex flex-col bg-surface">
      <div className="flex items-center gap-2 px-4 min-h-[56px] py-2 bg-surface-container border-b border-outline-variant">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-on-surface-muted absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            autoFocus
            type="text"
            enterKeyHint="search"
            aria-label="통합 검색어"
            value={query}
            onChange={e => setQuery(e.target.value)}
            placeholder="과제·강의·공지·일정 제목이나 과목명"
            className="w-full bg-surface-container-high rounded-xl pl-9 pr-9 py-2.5 text-xs text-on-surface focus:outline-none focus:ring-1 focus:ring-hs-400"
          />
          {query && (
            <button onClick={() => setQuery('')} className="absolute right-2.5 top-1/2 -translate-y-1/2 p-0.5 text-on-surface-muted" aria-label="검색어 지우기">
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
        <button onClick={onClose} className="px-1 py-2 text-xs font-bold text-on-surface-variant whitespace-nowrap">
          닫기
        </button>
      </div>
      <div className="flex-1 overflow-y-auto no-scrollbar p-4 space-y-4">
        {!q ? (
          <p className="text-xs text-center text-on-surface-muted pt-6">과제·퀴즈, 온라인 강의, 과목 공지, 학교 공지, 일정에서 찾아요.</p>
        ) : groups.length === 0 ? (
          <p className="text-xs text-center text-on-surface-muted pt-6">검색 결과가 없어요.</p>
        ) : (
          groups.map(g => (
            <div key={g.title} className="space-y-1.5">
              <div className="px-1 text-xs font-bold text-on-surface-variant">
                {g.title} {g.rows.length}
                {g.more ? '+ (검색어를 더 자세히 적어 보세요)' : ''}
              </div>
              <div className="bg-surface-container rounded-2xl border border-outline-variant divide-y divide-outline-variant overflow-hidden">
                {g.rows.map(r => (
                  <button key={r.key} onClick={r.onClick} className="w-full px-4 py-3 text-left flex items-center gap-2 active:bg-zinc-50 dark:active:bg-zinc-800/60">
                    <div className="flex-1 min-w-0">
                      <div className="text-label-s font-semibold text-on-surface-muted truncate">{r.sub}</div>
                      <div className="text-sm font-bold text-on-surface leading-snug break-keep">{r.title}</div>
                    </div>
                    {'external' in r && r.external ? (
                      <ExternalLink className="w-3.5 h-3.5 text-on-surface-muted flex-shrink-0" />
                    ) : (
                      <ChevronRight className="w-4 h-4 text-on-surface-muted flex-shrink-0" />
                    )}
                  </button>
                ))}
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
};
