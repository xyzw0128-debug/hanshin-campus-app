import React, { useMemo, useState } from 'react';
import { Check, ChevronRight } from 'lucide-react';
import { AppStateData, AssignmentItem, NoticeItem, TimetableItem } from '../types';
import { useNow } from '../hooks/useNow';
import { matchCourse } from '../utils/courseMatch';
import { mergeDayTimetable, MergedTimetableItem } from '../utils/timetable';
import { SubjectTheme, SUBJECT_THEMES } from '../utils/subjectTheme';
import { parseNoticeDate } from '../utils/date';
import { buildJobs, dayGap } from './TodoAgenda';
import { Card, EmptyBox, Section, Sheet, SubjectDot } from './ui';

const DAY_NAMES = ['일', '월', '화', '수', '목', '금', '토'];
const HOUR_PX = 45;

interface SlotKey {
  subjectNm: string;
  profNm: string;
}
const keyOf = (s: SlotKey) => `${s.subjectNm}|${s.profNm}`;

/** 지금 듣는 수업, 없으면 앞으로 7일 안에 가장 먼저 오는 수업 */
export function nextClass(timetable: TimetableItem[], now: Date): { item: MergedTimetableItem; inDays: number; ongoing: boolean } | null {
  const min = now.getHours() * 60 + now.getMinutes();
  for (let d = 0; d <= 7; d++) {
    const list = mergeDayTimetable(timetable.filter(t => !t.unscheduled && t.dayOfWeek === (now.getDay() + d) % 7));
    const hit = d === 0 ? list.find(c => c.endMinutes > min) : list[0];
    if (hit) return { item: hit, inDays: d, ongoing: d === 0 && hit.startMinutes <= min };
  }
  return null;
}

/** 수업 탭: 시간표에서 과목을 누르면 아래에 그 과목의 할 일·공지 */
export const TimetableBoard: React.FC<{
  state: AppStateData;
  readIds: Set<string>;
  colors: Map<string, number>;
  /** 시간표 과목 이름 → 색 번호 */
  subjectColor: Map<string, number>;
  theme: SubjectTheme;
  onThemeChange: (t: SubjectTheme) => void;
  isLoading: boolean;
  onRefresh: () => void;
  onOpenCourse: (courseId: string) => void;
  onOpenJob: (id: string) => void;
  onOpenNotice: (n: NoticeItem) => void;
  onOpenAssignment?: (a: AssignmentItem) => void;
}> = ({ state, readIds, colors, subjectColor, theme, onThemeChange, isLoading, onRefresh, onOpenCourse, onOpenJob, onOpenNotice }) => {
  const now = useNow();
  const nowMs = now.getTime();
  const timetable = state.academicData?.timetable || [];
  const [view, setView] = useState<'week' | 'day'>('week');
  const [picked, setPicked] = useState<string | null>(null);
  const [choosing, setChoosing] = useState(false);
  const scheduled = timetable.filter(t => !t.unscheduled);
  const days = scheduled.some(t => t.dayOfWeek === 6) ? [1, 2, 3, 4, 5, 6] : [1, 2, 3, 4, 5];
  const [day, setDay] = useState(() => (days.includes(now.getDay()) ? now.getDay() : 1));
  const byDay = useMemo(() => new Map(days.map(d => [d, mergeDayTimetable(scheduled.filter(t => t.dayOfWeek === d))])), [timetable, days.length]);
  const next = useMemo(() => nextClass(timetable, now), [timetable, nowMs]);
  const unscheduled = timetable.filter(t => t.unscheduled);
  const jobs = useMemo(() => buildJobs(state.assignments, state.lectures, nowMs), [state.assignments, state.lectures, nowMs]);

  const courseList = (
    <Section title="과목">
      {state.courses.length === 0 ? (
        <EmptyBox text="LMS에서 받은 과목이 없어요. 할 일 탭에서 새로고침해 주세요." />
      ) : (
        <Card>
          {state.courses.map(c => {
            const todo = jobs.filter(j => j.live && j.courseId === c.course_id).length;
            const unread = state.notices.filter(n => n.courseId === c.course_id && !readIds.has(n.id)).length;
            return (
              <button
                key={`${c.course_id}_${c.class_no}`}
                onClick={() => onOpenCourse(c.course_id)}
                className="w-full min-h-[56px] px-4 py-2.5 flex items-center gap-3 text-left"
              >
                <span className="flex-1 min-w-0">
                  <span className="block text-body-l font-semibold text-on-surface break-keep">
                    <SubjectDot index={colors.get(c.course_id) ?? 0} />
                    {c.course_nm}
                  </span>
                  <span className="block text-body-s text-on-surface-muted">
                    {[c.prof_nm, todo > 0 && `할 일 ${todo}개`, unread > 0 && `안 읽은 공지 ${unread}개`].filter(Boolean).join(', ')}
                  </span>
                </span>
                <ChevronRight className="w-[18px] h-[18px] text-on-surface-muted flex-none" />
              </button>
            );
          })}
        </Card>
      )}
    </Section>
  );

  if (timetable.length === 0) {
    return (
      <div className="space-y-3">
        <div className="p-5 bg-surface-container border border-outline-variant rounded-card">
          <p className="text-title-m text-on-surface">시간표가 아직 없어요</p>
          <p className="mt-1 text-body-m text-on-surface-muted break-keep">종합정보시스템에서 받아 와요. 처음에는 몇 초 걸려요.</p>
          <button onClick={onRefresh} disabled={isLoading} className="mt-3 w-full min-h-[50px] rounded-control bg-primary text-on-primary text-body-l font-semibold disabled:opacity-50">
            {isLoading ? '불러오는 중이에요' : '시간표 불러오기'}
          </button>
        </div>
        {courseList}
      </div>
    );
  }

  const startHour = Math.min(9, ...scheduled.map(t => Math.floor(t.startMinutes / 60)));
  const endMin = Math.max(17 * 60 + 30, ...scheduled.map(t => t.endMinutes + 10));
  const endHour = Math.floor((endMin - 1) / 60);
  const y = (m: number) => ((m - startHour * 60) / 60) * HOUR_PX;
  const height = y(endMin);
  const hours = Array.from({ length: endHour - startHour + 1 }, (_, i) => startHour + i);

  const first: SlotKey | undefined = next?.item ?? timetable[0];
  const sel: SlotKey | undefined = timetable.find(t => keyOf(t) === picked) ?? first;
  const selKey = sel ? keyOf(sel) : '';
  const colorOf = (t: { subjectNm: string }) => subjectColor.get(t.subjectNm) ?? 0;

  const panel = () => {
    if (!sel) return null;
    const course = matchCourse(sel, state.courses);
    const slots = days.flatMap(d => (byDay.get(d) || []).filter(c => keyOf(c) === selKey));
    const rooms = [...new Set(slots.map(s => s.classroom).filter(Boolean))].join(', ');
    const todo = course ? jobs.filter(j => j.live && j.courseId === course.course_id).slice(0, 4) : [];
    const notices = course
      ? state.notices
          .filter(n => n.courseId === course.course_id)
          .sort((a, b) => parseNoticeDate(b.dateStr) - parseNoticeDate(a.dateStr))
          .slice(0, 2)
      : [];
    const line = 'w-full min-h-12 flex items-center gap-3 text-left text-body-m';
    const short = (ms: number) => {
      const g = dayGap(ms, nowMs);
      const t = `${String(new Date(ms).getHours()).padStart(2, '0')}:${String(new Date(ms).getMinutes()).padStart(2, '0')}`;
      return g === 0 ? `오늘 ${t}` : g === 1 ? `내일 ${t}` : g < 7 ? `${DAY_NAMES[new Date(ms).getDay()]} ${t}` : `${new Date(ms).getMonth() + 1}/${new Date(ms).getDate()}`;
    };
    return (
      <Section title={sel.subjectNm}>
        <div className="bg-surface-container border border-outline-variant rounded-card px-4 divide-y divide-outline-variant">
          <p className="py-3 text-body-m text-on-surface-muted break-keep">
            {[sel.profNm, ...slots.map(s => `${DAY_NAMES[s.dayOfWeek]} ${s.startTime}`), rooms].filter(Boolean).join(', ') || '시간표에 시간이 없어요'}
          </p>
          {todo.map(j => (
            <button key={j.id} onClick={() => onOpenJob(j.id)} className={line}>
              <span className="flex-1 min-w-0 text-body-l font-semibold text-on-surface break-keep">
                <span className="mr-1.5 text-label-m font-medium text-on-surface-muted">{j.kind}</span>
                {j.title}
              </span>
              <span className={`whitespace-nowrap ${dayGap(j.ms, nowMs) === 0 ? 'text-urgent font-bold' : 'text-on-surface-muted'}`}>
                {Number.isFinite(j.ms) ? short(j.ms) : '마감 없음'}
              </span>
            </button>
          ))}
          {notices.map(n => {
            const ms = parseNoticeDate(n.dateStr);
            return (
              <button key={n.id} onClick={() => onOpenNotice(n)} className={line}>
                <span className={`flex-1 min-w-0 text-body-l break-keep ${readIds.has(n.id) ? 'text-on-surface-muted' : 'font-semibold text-on-surface'}`}>
                  <span className="mr-1.5 text-label-m font-medium text-on-surface-muted">공지</span>
                  {n.title}
                </span>
                <span className="text-on-surface-muted">{ms ? `${new Date(ms).getMonth() + 1}/${new Date(ms).getDate()}` : ''}</span>
              </button>
            );
          })}
          {!course ? (
            <p className="py-3.5 text-body-m text-on-surface-muted break-keep">LMS에서 같은 이름의 과목을 찾지 못했어요. 아래 과목 목록에서 골라 주세요.</p>
          ) : (
            <>
              {todo.length === 0 && notices.length === 0 && <p className="py-3.5 text-body-m text-on-surface-muted">남은 할 일과 공지가 없어요.</p>}
              <button onClick={() => onOpenCourse(course.course_id)} className={`${line} text-primary font-semibold`}>
                <span className="flex-1">지난 것까지 모두 보기</span>
                <ChevronRight className="w-[18px] h-[18px]" />
              </button>
            </>
          )}
        </div>
      </Section>
    );
  };

  const updated = (state.academicData?.lastUpdated || '').match(/(\d{1,2})\.(\d{1,2})(?:\s|$)/);
  return (
    <div className="space-y-3">
      <div>
        <div className="flex items-center gap-2 -mt-1 mb-1">
          <Pills view={view} onChange={setView} />
          <span className="flex-1" />
          <button onClick={() => setChoosing(true)} aria-haspopup="dialog" className="min-h-11 px-1 text-body-m font-semibold text-primary">
            색 바꾸기
          </button>
        </div>
        {choosing && (
          <Sheet title="과목 색" onClose={() => setChoosing(false)}>
            <div className="divide-y divide-outline-variant">
              {SUBJECT_THEMES.map(t => (
                <button key={t.id} onClick={() => onThemeChange(t.id)} aria-pressed={theme === t.id} className="w-full min-h-[56px] flex items-center gap-3 text-left">
                  <span className="flex-1 text-body-l font-semibold text-on-surface">{t.label}</span>
                  <span data-subject-theme={t.id} className="flex gap-[3px]">
                    {[1, 3, 5, 0, 2].map(i => (
                      <i key={i} className={`subj-${i} w-[22px] h-[22px] rounded-[5px]`} />
                    ))}
                  </span>
                  <Check className={`w-5 h-5 text-primary ${theme === t.id ? '' : 'invisible'}`} />
                </button>
              ))}
            </div>
            <p className="pt-3 text-body-m text-on-surface-muted">과목 옆 작은 네모 색도 같이 바뀌어요.</p>
          </Sheet>
        )}
        {view === 'week' ? (
          <div className="bg-surface-container border border-outline-variant rounded-card pl-1 pr-2 py-2">
            <div className="grid text-label-m" style={{ gridTemplateColumns: `22px repeat(${days.length}, minmax(0, 1fr))` }}>
              <span />
              {days.map(d => (
                <span key={d} className={`py-1.5 text-center border-b border-outline-variant ${d === now.getDay() ? 'font-bold text-on-surface' : 'text-on-surface-muted'}`}>
                  {DAY_NAMES[d]}
                </span>
              ))}
              <div className="relative" style={{ height }}>
                {hours.map(h => (
                  <span key={h} className="absolute right-1 text-on-surface-muted" style={{ top: y(h * 60) }}>
                    {h}
                  </span>
                ))}
              </div>
              {days.map(d => (
                <div key={d} className="relative border-l border-b border-outline-variant" style={{ height }}>
                  {hours.slice(1).map(h => (
                    <i key={h} className="absolute inset-x-0 border-t border-outline-variant" style={{ top: y(h * 60) }} />
                  ))}
                  {(byDay.get(d) || []).map(c => {
                    const on = keyOf(c) === selKey;
                    return (
                      <button
                        key={c.id}
                        onClick={() => setPicked(keyOf(c))}
                        aria-pressed={on}
                        aria-label={`${c.subjectNm} ${c.startTime} ${c.classroom}`}
                        className={`subj-${colorOf(c)} absolute inset-x-px rounded-md px-[3px] pt-1 text-left overflow-hidden flex flex-col ${
                          on ? 'outline outline-[3px] outline-offset-0 outline-primary z-[1]' : ''
                        }`}
                        style={{ top: y(c.startMinutes) + 1, height: Math.max(26, y(c.endMinutes) - y(c.startMinutes) - 1) }}
                      >
                        <span className="text-[11px] leading-[13px] tracking-[-0.06em] font-semibold break-all line-clamp-2" style={{ textWrap: 'balance' } as React.CSSProperties}>{c.subjectNm}</span>
                        <span className="text-[11px] leading-[13px] tracking-[-0.06em] truncate">{c.classroom}</span>
                      </button>
                    );
                  })}
                </div>
              ))}
            </div>
          </div>
        ) : (
          <div className="space-y-2">
            <div className="flex gap-1">
              {days.map(d => (
                <button
                  key={d}
                  onClick={() => setDay(d)}
                  aria-pressed={day === d}
                  className={`flex-1 min-h-11 rounded-control text-body-m ${day === d ? 'bg-primary text-on-primary font-bold' : 'text-on-surface-muted font-medium'}`}
                >
                  {DAY_NAMES[d]}
                </button>
              ))}
            </div>
            {(byDay.get(day) || []).length === 0 ? (
              <EmptyBox text="이 요일은 수업이 없어요." />
            ) : (
              <Card>
                {(byDay.get(day) || []).map(c => (
                  <button key={c.id} onClick={() => setPicked(keyOf(c))} aria-pressed={keyOf(c) === selKey} className="w-full min-h-[56px] px-4 py-2.5 flex items-center gap-3 text-left">
                    <span className="w-12 flex-none text-label-m text-on-surface-muted tabular-nums">
                      <b className="block text-body-l font-bold text-on-surface">{c.startTime}</b>
                      {c.endTime}
                    </span>
                    <span className="flex-1 min-w-0">
                      <span className="block text-body-l font-semibold text-on-surface break-keep">{c.subjectNm}</span>
                      <span className="block text-body-s text-on-surface-muted">
                        <SubjectDot index={colorOf(c)} />
                        {[c.classroom, c.profNm].filter(Boolean).join(', ')}
                      </span>
                    </span>
                    {keyOf(c) === selKey && <Check className="w-5 h-5 text-primary flex-none" />}
                  </button>
                ))}
              </Card>
            )}
          </div>
        )}
      </div>
      {panel()}
      {unscheduled.length > 0 && (
        <Section title="시간 없는 과목">
          <Card>
            {unscheduled.map(t => (
              <button key={t.id} onClick={() => setPicked(keyOf(t))} className="w-full min-h-[56px] px-4 py-2.5 text-left">
                <span className="block text-body-l font-semibold text-on-surface">
                  <SubjectDot index={colorOf(t)} />
                  {t.subjectNm}
                </span>
                <span className="block text-body-s text-on-surface-muted">시간표에 시간이 없어요</span>
              </button>
            ))}
          </Card>
        </Section>
      )}
      {courseList}
      {updated && (
        <p className="px-1 text-body-s text-on-surface-muted break-keep">
          시간표는 {Number(updated[1])}월 {Number(updated[2])}일에 받은 거예요. 바뀌면 위의 새로고침을 눌러 주세요.
        </p>
      )}
    </div>
  );
};

const Pills: React.FC<{ view: 'week' | 'day'; onChange: (v: 'week' | 'day') => void }> = ({ view, onChange }) => (
  <div className="flex gap-1">
    {(
      [
        ['week', '한 주'],
        ['day', '요일별'],
      ] as const
    ).map(([id, label]) => (
      <button
        key={id}
        onClick={() => onChange(id)}
        aria-pressed={view === id}
        className={`min-h-11 px-2 first:pl-1 text-body-m ${view === id ? 'font-bold text-primary' : 'font-medium text-on-surface-muted'}`}
      >
        {label}
      </button>
    ))}
  </div>
);
