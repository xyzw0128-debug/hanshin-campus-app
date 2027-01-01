import React, { useEffect, useMemo, useState } from 'react';
import { AppStateData, AssignmentItem, LectureItem, NoticeItem, HomepageNotice, PhonebookData } from '../types';
import { fetchPhonebook } from '../services/phonebookScraper';
import { sourceName as boardName } from '../data/schoolSources';
import { stripLectureProgress } from '../services/lmsScraper';
import { matchesQuery } from './LmsView';
import { mergeSchoolNotices, formatRange } from './NewsViews';
import { scheduleCategoryLabel, scheduleCategoryOf, type ScheduleItem } from '../utils/schedule';
import { useBackHandler } from '../services/backNav';
import {
  Badge,
  EmptyState,
  V2Icon,
  dialPhoneNumber,
  loadCachedPhonebook,
  type V2IconName,
} from './v2';
import { Highlight } from './v2/Highlight';

const SUGGESTIONS = ['과제', '퀴즈', '강의실', '기말고사', '수강철회', '교무팀', '도서관'];

/**
 * 한신대 앱 v2.0 통합 검색:
 * 과제·퀴즈 · 온라인 강의 · 과목 공지 · 학교 공지 · 일정 · 시간표 · 교내 전화번호부(608건)를 묶어 검색한다.
 * 성적·학적 같은 민감 정보는 검색하지 않는다.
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
}> = ({
  open,
  onClose,
  state,
  schedule,
  onOpenAssignment,
  onOpenLecture,
  onOpenNotice,
  onOpenSchoolNotice,
  onOpenSchedule,
}) => {
  const [query, setQuery] = useState('');
  const [phonebook, setPhonebook] = useState<PhonebookData | null>(() => loadCachedPhonebook());
  useBackHandler(open, onClose);

  useEffect(() => {
    if (!open) {
      setQuery('');
      return;
    }
    const cached = loadCachedPhonebook();
    if (cached && cached.entries.length > 0) {
      setPhonebook(cached);
      return;
    }
    // L8: 전화 탭을 한 번도 열지 않았어도 통합 검색에서 전화번호부가 검색되도록 백그라운드 로드
    let alive = true;
    fetchPhonebook()
      .then(next => {
        try {
          localStorage.setItem('hs_app_phonebook_v1', JSON.stringify(next));
        } catch {}
        if (alive) setPhonebook(next);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [open]);

  const q = query.trim();
  const qLower = q.toLowerCase();

  const groups = useMemo(() => {
    if (!q) return [];
    const LIMIT = 15;
    const rawGroups: Array<{
      title: string;
      icon: V2IconName;
      rows: Array<{ key: string; sub: string; title: string; onClick: () => void }>;
    }> = [
      {
        title: '과제 · 퀴즈',
        icon: 'assign',
        rows: state.assignments
          .filter(a => matchesQuery(a, q))
          .slice(0, LIMIT + 1)
          .map(a => ({ key: a.id, sub: a.courseNm, title: a.title, onClick: () => onOpenAssignment(a) })),
      },
      {
        title: '온라인 강의',
        icon: 'lecture',
        rows: state.lectures
          .filter(l => matchesQuery({ title: stripLectureProgress(l.title), courseNm: l.courseNm }, q))
          .slice(0, LIMIT + 1)
          .map(l => ({
            key: l.id,
            sub: `${l.courseNm} · 진도 ${Math.round(l.progressPercent)}%`,
            title: stripLectureProgress(l.title),
            onClick: () => onOpenLecture(l),
          })),
      },
      {
        title: '과목 공지',
        icon: 'notice',
        rows: state.notices
          .filter(n => matchesQuery(n, q))
          .slice(0, LIMIT + 1)
          .map(n => ({
            key: n.id,
            sub: [n.courseNm, n.dateStr].filter(Boolean).join(' · '),
            title: n.title,
            onClick: () => onOpenNotice(n),
          })),
      },
      {
        title: '학교 공지',
        icon: 'portal',
        rows: mergeSchoolNotices(state.homepage, 'all')
          .filter(n => matchesQuery({ title: n.title, courseNm: boardName(n.boardId) }, q))
          .slice(0, LIMIT + 1)
          .map(n => ({
            key: `${n.boardId}_${n.artclNo}`,
            sub: [boardName(n.boardId), n.dateStr || n.seenDate].filter(Boolean).join(' · '),
            title: n.title,
            onClick: () => onOpenSchoolNotice(n),
          })),
      },
      {
        title: '일정',
        icon: 'cal',
        rows: schedule
          .filter(s => matchesQuery({ title: s.title, courseNm: scheduleCategoryLabel(scheduleCategoryOf(s)) }, q))
          .sort((a, b) => b.endDate.localeCompare(a.endDate))
          .slice(0, LIMIT + 1)
          .map(s => ({ key: s.id, sub: formatRange(s), title: s.title, onClick: () => onOpenSchedule(s) })),
      },
      {
        title: '전화번호부',
        icon: 'phone',
        rows: (phonebook?.entries || [])
          .filter(
            e =>
              e.dept.toLowerCase().includes(qLower) ||
              e.subDept.toLowerCase().includes(qLower) ||
              e.name.toLowerCase().includes(qLower) ||
              e.phone.toLowerCase().includes(qLower) ||
              e.room.toLowerCase().includes(qLower),
          )
          .slice(0, LIMIT + 1)
          .map((e, i) => {
            const title = e.kind === 'prof' ? e.name || e.subDept : e.subDept || e.dept;
            return {
              key: `ph_${e.phone}_${i}`,
              sub: [e.dept, e.room, e.phone].filter(Boolean).join(' · '),
              title,
              onClick: () => dialPhoneNumber(e.phone),
            };
          }),
      },
    ];

    return rawGroups
      .filter(g => g.rows.length > 0)
      .map(g => ({ ...g, more: g.rows.length > LIMIT, rows: g.rows.slice(0, LIMIT) }));
  }, [
    q,
    qLower,
    state.assignments,
    state.lectures,
    state.notices,
    state.homepage,
    schedule,
    phonebook,
    onOpenAssignment,
    onOpenLecture,
    onOpenNotice,
    onOpenSchoolNotice,
    onOpenSchedule,
  ]);

  if (!open) return null;

  return (
    <div
      data-no-tab-swipe
      role="dialog"
      aria-modal="true"
      aria-label="통합 검색"
      className="app-overlay fixed inset-0 z-40 flex flex-col bg-bg v2-view-in"
    >
      <div className="page-bar [--bar-l:12px] flex items-center gap-1 py-2 shrink-0">
        <label className="flex-1 flex items-center gap-2 h-11 px-3 rounded-surface bg-surface text-ink-3">
          <V2Icon name="search" size={18} />
          <input
            autoFocus
            type="search"
            enterKeyHint="search"
            aria-label="통합 검색어"
            value={query}
            onChange={e => setQuery(e.target.value)}
            placeholder="과제, 공지, 일정, 전화번호 검색"
            className="flex-1 min-w-0 h-full bg-transparent border-0 outline-none text-[15px] text-ink placeholder:text-ink-3"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              aria-label="검색어 지우기"
              className="w-7 h-7 rounded-full inline-flex items-center justify-center text-ink-3"
            >
              <V2Icon name="close" size={15} />
            </button>
          )}
        </label>
        <button
          type="button"
          onClick={onClose}
          className="h-11 px-2.5 text-[15px] text-ink-2 whitespace-nowrap"
        >
          닫기
        </button>
      </div>

      <div className="page-col flex-1 overflow-y-auto no-scrollbar pb-8">
        {!q ? (
          <div className="px-4 pt-3">
            <div className="text-[12px] font-semibold text-ink-2 mb-2">추천 검색어</div>
            <div className="flex flex-wrap gap-1.5 mb-5">
              {SUGGESTIONS.map(s => (
                <button
                  key={s}
                  type="button"
                  onClick={() => setQuery(s)}
                  className="h-8 px-3 rounded-chip border border-line bg-bg text-[13px] text-ink-2"
                >
                  {s}
                </button>
              ))}
            </div>
            <div className="text-[12px] font-semibold text-ink-2 mb-2">검색 범위</div>
            <div className="flex flex-wrap gap-1.5">
              {(
                [
                  ['assign', '과제·퀴즈'],
                  ['lecture', '온라인 강의'],
                  ['notice', '과목 공지'],
                  ['portal', '학교 공지'],
                  ['cal', '일정'],
                  ['phone', '전화번호부'],
                ] as const
              ).map(([icName, label]) => (
                <Badge key={label} tone="line" icon={icName} className="h-[26px] px-2">
                  {label}
                </Badge>
              ))}
            </div>
          </div>
        ) : groups.length === 0 ? (
          <EmptyState icon="search" description={`‘${q}’에 맞는 검색 결과가 없어요.`} />
        ) : (
          groups.map(g => (
            <section key={g.title}>
              <div className="px-4 pt-4 pb-1 text-[12px] font-semibold text-ink-2 flex items-center gap-1.5">
                <span>{g.title}</span>
                <span className="text-ink-3">
                  {g.rows.length}
                  {g.more ? '+' : ''}
                </span>
              </div>
              <div className="divide-y divide-line">
                {g.rows.map(r => (
                  <button
                    key={r.key}
                    type="button"
                    onClick={r.onClick}
                    className="w-full px-4 py-2.5 min-h-[54px] flex items-center gap-3 text-left active:bg-surface"
                  >
                    <span className="w-[30px] h-[30px] rounded-[8px] bg-surface text-ink-2 grid place-items-center shrink-0">
                      <V2Icon name={g.icon} size={16} />
                    </span>
                    <span className="flex-1 min-w-0">
                      <b className="block text-[14px] font-semibold text-ink truncate"><Highlight text={r.title} query={q} /></b>
                      <span className="block text-[12px] text-ink-2 truncate"><Highlight text={r.sub} query={q} /></span>
                    </span>
                    <V2Icon name="chev" size={16} className="text-ink-3 shrink-0" />
                  </button>
                ))}
              </div>
            </section>
          ))
        )}
      </div>
    </div>
  );
};
