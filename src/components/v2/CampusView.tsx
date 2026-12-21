import React, { useMemo, useState } from 'react';
import {
  followedSources,
  SCHOOL_SOURCES,
  SOURCE_GROUPS,
  type SourceGroup,
} from '../../data/schoolSources';
import { openExternal } from '../../services/appShell';
import type { AppStateData, HomepageNotice, NonsubjectProgram, UserConfig } from '../../types';
import { parseNoticeDate } from '../../utils/date';
import { displayEnd, programDetailUrl, programTimeMs, schedulePrograms } from '../../utils/nonsubject';
import type { ScheduleItem } from '../../utils/schedule';
import { isSchoolRead } from '../../utils/schoolRead';
import type { CampusSeg } from '../../utils/v2Nav';
import { useNow } from '../../hooks/useNow';
import { mergeSchoolNotices } from '../NewsViews';
import { ScheduleCalendar } from '../ScheduleCalendar';
import { dayGap } from '../TodoAgenda';
import { V2Icon, type V2IconName } from './Icons';
import { PhonebookPanel } from './PhonebookPanel';
import { Badge, EmptyState, FilterChips, SegmentedControl, SwitchToggle } from './Primitives';
import { SubScreen } from './Shell';

const GROUP_ICON: Record<SourceGroup, V2IconName> = {
  school: 'portal',
  life: 'house',
  dept: 'book',
  outside: 'globe',
};

export interface CampusViewProps {
  state: AppStateData;
  config: UserConfig;
  seg: CampusSeg;
  onSegChange: (seg: CampusSeg) => void;
  scheduleItems: ScheduleItem[];
  onUpdateConfig: (partial: Partial<UserConfig>) => void;
  onOpenSchoolNotice: (n: HomepageNotice) => void;
  onOpenSchedule: (s: ScheduleItem) => void;
  onOpenScheduleAlerts: () => void;
  onRefreshAcademic?: () => void;
  isAcademicLoading?: boolean;
  onToast?: (msg: string) => void;
}

/**
 * 한신대 앱 v2.0 `캠퍼스` 탭:
 * - 4세그먼트: 소식 | 일정 | 비교과 | 전화 (식단표 미포함 · D5)
 * - 44출처 구독/알림 2단 분리 관리 SubScreen (D3 `도서관(서울)` 백그라운드 제외 표시)
 * - 이룸 비교과 + 1단계 누적 마일리지(`nonsubjectMileage`) 진행 바 및 내역
 * - 교내 전화번호부(4986/4987 608건) 공용 패널
 */
export const CampusView: React.FC<CampusViewProps> = ({
  state,
  config,
  seg,
  onSegChange,
  scheduleItems,
  onUpdateConfig,
  onOpenSchoolNotice,
  onOpenSchedule,
  onOpenScheduleAlerts,
  onRefreshAcademic,
  isAcademicLoading = false,
  onToast,
}) => {
  const nowMs = useNow().getTime();
  const [groupFilter, setGroupFilter] = useState<'all' | SourceGroup>('all');
  const [sourcesOpen, setSourcesOpen] = useState(false);
  const [mileageExpanded, setMileageExpanded] = useState(false);

  // 식단표('1463')는 D5에 따라 캠퍼스 소식·구독 관리에서 제외
  const managedSources = useMemo(() => SCHOOL_SOURCES.filter(s => s.id !== '1463'), []);
  const alertSet = useMemo(() => new Set(config.schoolBoardAlerts || []), [config.schoolBoardAlerts]);
  const followedList = useMemo(
    () =>
      followedSources(config.schoolBoardAlerts, config.schoolBoardSubscribed).filter(
        s => s.id !== '1463',
      ),
    [config.schoolBoardAlerts, config.schoolBoardSubscribed],
  );
  const subscribedSet = useMemo(() => new Set(followedList.map(s => s.id)), [followedList]);
  const autoDeptSet = useMemo(
    () => new Set((config.schoolDeptAuto || '').split(',').filter(Boolean)),
    [config.schoolDeptAuto],
  );

  // 학교 소식 목록 (구독 출처만)
  const schoolNotices = useMemo(() => {
    const out: Array<HomepageNotice & { sourceName: string; group: SourceGroup; isAuto: boolean }> = [];
    for (const src of followedList) {
      for (const n of mergeSchoolNotices(state.homepage, src.id)) {
        out.push({
          ...n,
          sourceName: src.name,
          group: src.group,
          isAuto: autoDeptSet.has(src.id),
        });
      }
    }
    return out.sort((a, b) => parseNoticeDate(b.dateStr) - parseNoticeDate(a.dateStr));
  }, [followedList, state.homepage, autoDeptSet]);

  const unreadSchoolCount = useMemo(
    () => schoolNotices.filter(n => !isSchoolRead(n, state)).length,
    [schoolNotices, state],
  );

  const visibleNotices = useMemo(
    () => (groupFilter === 'all' ? schoolNotices : schoolNotices.filter(n => n.group === groupFilter)),
    [schoolNotices, groupFilter],
  );

  const when = (dateStr: string) => {
    const ms = parseNoticeDate(dateStr);
    if (!ms) return '';
    const g = dayGap(nowMs, ms);
    return g <= 0 ? '오늘' : g === 1 ? '어제' : `${new Date(ms).getMonth() + 1}/${new Date(ms).getDate()}`;
  };

  // 구독/알림 2단 분리 토글
  const toggleSubscribed = (id: string, next: boolean) => {
    const src = SCHOOL_SOURCES.find(s => s.id === id);
    if (src?.base && !next) {
      onToast?.('기본 학교 공지 5곳은 항상 목록에 표시돼요. 알림만 끌 수 있어요.');
      return;
    }
    const nextSub = new Set(subscribedSet);
    const nextAlert = new Set(alertSet);
    if (next) {
      nextSub.add(id);
    } else {
      nextSub.delete(id);
      nextAlert.delete(id);
    }
    onUpdateConfig({
      schoolBoardSubscribed: [...nextSub],
      schoolBoardAlerts: [...nextAlert],
    });
  };

  const toggleAlert = (id: string, next: boolean) => {
    const src = SCHOOL_SOURCES.find(s => s.id === id);
    if (src?.backgroundCheck === false && next) {
      onToast?.('도서관(서울)은 백그라운드 알림에서 제외돼 앱을 열 때만 확인해요.');
      return;
    }
    const nextSub = new Set(subscribedSet);
    const nextAlert = new Set(alertSet);
    if (next) {
      nextSub.add(id);
      nextAlert.add(id);
    } else {
      nextAlert.delete(id);
    }
    onUpdateConfig({
      schoolBoardSubscribed: [...nextSub],
      schoolBoardAlerts: [...nextAlert],
    });
  };

  // 이룸 비교과 + 누적 마일리지 (마감 지난 항목·비대상 항목 제외 · L6)
  const mileage = state.academicData?.nonsubjectMileage;
  const programs: NonsubjectProgram[] = useMemo(() => schedulePrograms(state, nowMs), [state, nowMs]);

  return (
    <div className="pb-8">
      <SegmentedControl<CampusSeg>
        ariaLabel="캠퍼스 보기"
        value={seg}
        onChange={onSegChange}
        options={[
          { id: 'news', label: '소식', count: unreadSchoolCount },
          { id: 'schedule', label: '일정' },
          { id: 'nonsubject', label: '비교과' },
          { id: 'phonebook', label: '전화' },
        ]}
      />

      {/* ================= 1) 소식 ================= */}
      {seg === 'news' && (
        <div>
          <FilterChips<'all' | SourceGroup>
            value={groupFilter}
            onChange={setGroupFilter}
            options={[
              { id: 'all', label: '전체', count: schoolNotices.length },
              ...SOURCE_GROUPS.map(g => ({
                id: g.id,
                label: g.id === 'outside' ? '외부' : g.name,
                count: schoolNotices.filter(n => n.group === g.id).length,
              })),
            ]}
          />

          <button
            type="button"
            onClick={() => setSourcesOpen(true)}
            className="w-full px-4 py-2 min-h-[44px] flex items-center gap-2 text-left active:bg-surface border-b border-line"
          >
            <span className="flex-1 text-[12.5px] text-ink-2">
              구독 중인 출처 <b className="text-ink">{subscribedSet.size}</b>/{managedSources.length} · 새 글 알림{' '}
              <b className="text-ink">{alertSet.size}</b>곳
            </span>
            <span className="text-[13px] font-semibold text-accent-ink">구독 관리</span>
            <V2Icon name="chev" size={16} className="text-ink-3" />
          </button>

          {visibleNotices.length > 0 ? (
            <div className="divide-y divide-line">
              {visibleNotices.map(n => {
                const read = isSchoolRead(n, state);
                return (
                  <button
                    key={`${n.boardId}_${n.artclNo}`}
                    type="button"
                    onClick={() => onOpenSchoolNotice(n)}
                    className="w-full px-4 py-3 flex items-start gap-3 text-left active:bg-surface"
                  >
                    <span className="w-7 h-7 rounded-[8px] bg-surface text-ink-2 grid place-items-center shrink-0 mt-0.5">
                      <V2Icon name={GROUP_ICON[n.group]} size={15} />
                    </span>
                    <span className="flex-1 min-w-0 flex flex-col gap-0.5">
                      <span className="text-[12px] text-ink-2 flex items-center gap-1.5 flex-wrap">
                        <span>{n.sourceName}</span>
                        {n.isAuto && <Badge tone="accent">내 학과</Badge>}
                        {n.pinned && <Badge tone="line">고정</Badge>}
                        {!read && (
                          <span aria-label="새 글" className="w-1.5 h-1.5 rounded-full bg-urgent inline-block" />
                        )}
                      </span>
                      <span
                        className={`text-[15px] leading-[21px] ${
                          read ? 'font-medium text-ink-2' : 'font-semibold text-ink'
                        }`}
                      >
                        {n.title}
                      </span>
                    </span>
                    <span className="text-[12px] text-ink-3 shrink-0 pt-0.5">{when(n.dateStr)}</span>
                  </button>
                );
              })}
            </div>
          ) : (
            <EmptyState
              icon="notice"
              description="이 그룹에서 구독 중인 출처의 새 글이 없어요."
              action={{ label: '구독 관리 열기', onClick: () => setSourcesOpen(true) }}
            />
          )}
        </div>
      )}

      {/* ================= 2) 일정 ================= */}
      {seg === 'schedule' && (
        <div className="px-3 pt-2">
          <ScheduleCalendar
            items={scheduleItems}
            onOpen={onOpenSchedule}
            onOpenAlerts={onOpenScheduleAlerts}
          />
        </div>
      )}

      {/* ================= 3) 비교과 (이룸 + 누적 마일리지) ================= */}
      {seg === 'nonsubject' && (
        <div>
          {/* 누적 마일리지 카드 (1단계 nonsubjectMileage 연동) */}
          <div className="mx-4 mt-2 rounded-surface bg-surface p-3.5">
            <div className="flex items-center gap-3.5">
              <div className="flex-1 min-w-0">
                <span className="block text-[12px] text-ink-2">
                  내 비교과 마일리지 · 졸업 기준 {mileage?.required ?? 300}
                </span>
                <b className="block text-[22px] leading-[28px] font-bold text-ink mt-0.5">
                  {mileage ? mileage.earned : '-'}
                  <small className="text-[13px] font-medium text-ink-3">
                    {' '}
                    / {mileage?.required ?? 300}
                  </small>
                </b>
                <div className="mt-2 h-1.5 rounded-full bg-surface-2 overflow-hidden">
                  <i
                    className="block h-full rounded-full bg-ok v2-grow-x"
                    style={{
                      width: `${mileage && mileage.required > 0 ? Math.min(100, (mileage.earned / mileage.required) * 100) : 0}%`,
                    }}
                  />
                </div>
              </div>
              <span className="w-10 h-10 rounded-card bg-ok-soft text-ok grid place-items-center shrink-0">
                <V2Icon name="leaf" size={22} />
              </span>
            </div>
            {mileage && mileage.entries.length > 0 && (
              <div className="mt-2.5 pt-2 border-t border-line">
                <button
                  type="button"
                  onClick={() => setMileageExpanded(v => !v)}
                  className="w-full flex items-center justify-between text-[12.5px] font-semibold text-accent-ink"
                >
                  <span>획득 내역 {mileage.entries.length}건</span>
                  <span>{mileageExpanded ? '접기' : '펼치기'}</span>
                </button>
                {mileageExpanded && (
                  <div className="mt-2 divide-y divide-line">
                    {mileage.entries.slice(0, 15).map((e, idx) => (
                      <div key={`${e.date}-${e.title}-${idx}`} className="py-1.5 flex items-center gap-2 text-[12.5px]">
                        <span className="flex-1 min-w-0">
                          <span className="block text-ink font-medium truncate">{e.title}</span>
                          <span className="block text-[11px] text-ink-3">
                            {e.date} · {e.category}
                          </span>
                        </span>
                        <b className={e.points < 0 ? 'text-urgent' : 'text-ok'}>
                          {e.points > 0 ? `+${e.points}` : e.points}
                        </b>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="flex items-baseline justify-between px-4 pt-5 pb-1.5 text-[13px] font-semibold text-ink-2">
            <span>신청 가능한 프로그램</span>
            <span className="text-[11px] text-ink-3">{programs.length}</span>
          </div>

          {programs.length > 0 ? (
            <div className="divide-y divide-line">
              {programs.map(p => {
                const endMs = programTimeMs(p.applyEnd);
                const dd = Number.isFinite(endMs) ? dayGap(endMs, nowMs) : Infinity;
                const ratio =
                  p.capacity && p.capacity > 0 && p.applicants !== null
                    ? Math.min(1, p.applicants / p.capacity)
                    : null;
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => openExternal(programDetailUrl(p.id))}
                    className="w-full px-4 py-3.5 text-left active:bg-surface"
                  >
                    <div className="flex gap-1 flex-wrap">
                      {p.org && <Badge>{p.org}</Badge>}
                      {p.kinds.slice(0, 2).map(k => (
                        <Badge key={k} tone="accent">
                          {k}
                        </Badge>
                      ))}
                    </div>
                    <div className="text-[15px] leading-[21px] font-semibold text-ink mt-1.5">
                      {p.title}
                    </div>
                    <div className="mt-1 flex flex-wrap gap-x-2.5 gap-y-0.5 text-[12px] text-ink-2">
                      <span>
                        신청 {p.applyStart.slice(5, 10)} ~ {displayEnd(p.applyEnd).slice(5, 10)}
                      </span>
                      {p.eduStart && <span>교육 {p.eduStart.slice(5, 10)}</span>}
                      {p.target && <span>{p.target}</span>}
                    </div>
                    <div className="mt-2.5 flex items-center gap-2.5">
                      {p.mileage !== null && <Badge tone="ok">+{p.mileage}</Badge>}
                      {ratio !== null && (
                        <>
                          <div className="flex-1 h-[5px] rounded-full bg-surface-2 overflow-hidden">
                            <i
                              className="block h-full rounded-full"
                              style={{
                                width: `${Math.round(ratio * 100)}%`,
                                backgroundColor: ratio >= 0.85 ? 'var(--soon)' : 'var(--accent)',
                              }}
                            />
                          </div>
                          <span className="text-[12px] text-ink-2 shrink-0">
                            <b className="text-ink">{p.applicants}</b>/{p.capacity}명
                          </span>
                        </>
                      )}
                      {Number.isFinite(dd) && (
                        <Badge tone={dd <= 3 ? 'soon' : 'line'}>
                          {dd <= 0 ? '오늘 마감' : `D-${dd}`}
                        </Badge>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          ) : (
            <EmptyState
              icon="leaf"
              title="신청 가능한 비교과가 없어요"
              description="종합정보·이룸 새로고침을 누르면 신청 가능한 비교과와 내 마일리지를 불러와요."
              action={
                onRefreshAcademic
                  ? { label: isAcademicLoading ? '불러오는 중...' : '이룸 불러오기', onClick: onRefreshAcademic }
                  : undefined
              }
            />
          )}
        </div>
      )}

      {/* ================= 4) 전화 ================= */}
      {seg === 'phonebook' && <PhonebookPanel />}

      {/* ================= 44출처 구독/알림 2단 분리 관리 SubScreen ================= */}
      {sourcesOpen && (
        <SubScreen title="출처 구독 · 알림 관리" onBack={() => setSourcesOpen(false)}>
          <p className="px-4 pt-2 pb-1 text-[12.5px] leading-[18px] text-ink-2">
            <b>구독</b>을 켜면 캠퍼스 소식에 글이 모이고, <b>알림</b>을 켜면 새 글이 올라올 때 푸시 알림을 받아요.
          </p>
          {SOURCE_GROUPS.map(g => {
            const list = managedSources.filter(s => s.group === g.id);
            if (!list.length) return null;
            return (
              <section key={g.id}>
                <div className="flex items-center gap-2 px-4 pt-4 pb-1.5">
                  <b className="text-[15px] font-bold text-ink">{g.name}</b>
                  <span className="text-[12px] text-ink-3">{list.length}</span>
                  <div className="ml-auto flex gap-2.5 text-[11px] text-ink-3">
                    <span className="w-[38px] text-center">구독</span>
                    <span className="w-[38px] text-center">알림</span>
                  </div>
                </div>
                <div className="divide-y divide-line border-t border-line">
                  {list.map(src => {
                    const subOn = subscribedSet.has(src.id);
                    const noBg = src.backgroundCheck === false;
                    const alertOn = !noBg && subOn && alertSet.has(src.id);
                    return (
                      <div
                        key={src.id}
                        className={`flex items-center gap-2.5 px-4 py-2 min-h-[48px] ${
                          subOn ? '' : 'opacity-70'
                        }`}
                      >
                        <div className="flex-1 min-w-0">
                          <div className="text-[14px] text-ink flex items-center gap-1.5 flex-wrap">
                            <span>{src.name}</span>
                            {autoDeptSet.has(src.id) && <Badge tone="accent">내 학과</Badge>}
                            {src.base && <Badge tone="line">기본</Badge>}
                          </div>
                          {noBg && (
                            <span className="block text-[11.5px] text-soon-ink mt-0.5">
                              앱을 열 때만 확인 · 백그라운드 알림 제외
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-2.5 shrink-0">
                          <SwitchToggle
                            size="sm"
                            checked={subOn}
                            onChange={next => toggleSubscribed(src.id, next)}
                            ariaLabel={`${src.name} 구독`}
                          />
                          <SwitchToggle
                            size="sm"
                            checked={alertOn}
                            disabled={noBg}
                            onChange={next => toggleAlert(src.id, next)}
                            ariaLabel={
                              noBg ? `${src.name} 알림 (백그라운드 알림 제외)` : `${src.name} 알림`
                            }
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            );
          })}
        </SubScreen>
      )}
    </div>
  );
};
