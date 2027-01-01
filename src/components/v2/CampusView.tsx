import React, { useMemo, useState } from 'react';
import type { SourceGroup } from '../../data/schoolSources';
import { openExternal } from '../../services/appShell';
import { isExtraCurricularExempt } from '../../data/academicRules';
import { buildStudentContext } from '../../utils/graduationCheck';
import type { AppStateData, HomepageNotice, NonsubjectProgram, UserConfig } from '../../types';
import { displayEnd, programDetailUrl, programTimeMs, schedulePrograms } from '../../utils/nonsubject';
import type { ScheduleCategory, ScheduleItem } from '../../utils/schedule';
import { isSchoolRead } from '../../utils/schoolRead';
import type { CampusSeg } from '../../utils/v2Nav';
import { useNow } from '../../hooks/useNow';
import { ScheduleCalendar } from '../ScheduleCalendar';
import { dayGap } from '../TodoAgenda';
import { V2Icon } from './Icons';
import { PhonebookPanel } from './PhonebookPanel';
import { Badge, EmptyState, SegmentedControl } from './Primitives';
import { SchoolNewsPanel, useSchoolNews } from './SchoolNewsPanel';
import { SourcesScreen } from './SourcesScreen';

export interface CampusViewProps {
  state: AppStateData;
  config: UserConfig;
  seg: CampusSeg;
  onSegChange: (seg: CampusSeg) => void;
  scheduleItems: ScheduleItem[];
  onUpdateConfig: (partial: Partial<UserConfig>) => void;
  onOpenSchoolNotice: (n: HomepageNotice) => void;
  onOpenSchedule: (s: ScheduleItem) => void;
  /** 구독 관리 화면 (알림·바로가기로도 열 수 있어 App이 상태를 가짐) */
  sourcesOpen: boolean;
  onSourcesOpenChange: (open: boolean) => void;
  isAlertOn: (i: ScheduleItem) => boolean;
  onToggleAlert: (i: ScheduleItem, on: boolean) => void;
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
  sourcesOpen,
  onSourcesOpenChange,
  isAlertOn,
  onToggleAlert,
  onRefreshAcademic,
  isAcademicLoading = false,
  onToast,
}) => {
  const nowMs = useNow().getTime();
  const [sourceFocus, setSourceFocus] = useState<SourceGroup | undefined>();
  const [mileageExpanded, setMileageExpanded] = useState(false);

  const schoolNotices = useSchoolNews(state.homepage, config);
  const unreadSchoolCount = useMemo(
    () => schoolNotices.filter(n => !isSchoolRead(n, state)).length,
    [schoolNotices, state],
  );

  // 이룸 비교과 + 누적 마일리지 (마감 지난 항목·비대상 항목 제외 · L6)
  const mileage = state.academicData?.nonsubjectMileage;
  const mileageExempt = isExtraCurricularExempt(buildStudentContext(state.profile?.studentNo, state.academicData?.studentRecord));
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
        <SchoolNewsPanel
          homepage={state.homepage}
          config={config}
          isRead={n => isSchoolRead(n, state)}
          onOpen={onOpenSchoolNotice}
          onOpenSources={focus => {
            setSourceFocus(focus);
            onSourcesOpenChange(true);
          }}
        />
      )}

      {/* ================= 2) 일정 ================= */}
      {seg === 'schedule' && (
        <ScheduleCalendar
          items={scheduleItems}
          onOpen={onOpenSchedule}
          isAlertOn={isAlertOn}
          onToggleAlert={onToggleAlert}
          alertCategories={config.scheduleAlertCategories}
          onToggleCategory={(id: ScheduleCategory, on) => {
            const cur = (config.scheduleAlertCategories || []).filter(c => c !== id);
            onUpdateConfig({ scheduleAlertCategories: on ? [...cur, id] : cur });
          }}
          alertsDisabled={config.pushNotificationsEnabled === false}
        />
      )}

      {/* ================= 3) 비교과 (이룸 + 누적 마일리지) ================= */}
      {seg === 'nonsubject' && (
        <div>
          {/* 누적 마일리지 카드 (1단계 nonsubjectMileage 연동) */}
          <div className="mx-4 mt-2 rounded-surface bg-surface p-3.5">
            <div className="flex items-center gap-3.5">
              <div className="flex-1 min-w-0">
                <span className="block text-[12px] text-ink-2">
                  내 비교과 마일리지 · {mileageExempt ? '졸업인증 대상 아님' : `졸업 기준 ${mileage?.required ?? 300}`}
                </span>
                <b className="block text-[22px] leading-[28px] font-bold text-ink mt-0.5">
                  {mileage ? mileage.earned : '-'}
                  <small className="text-[13px] font-medium text-ink-3">
                    {' '}
                    {mileageExempt ? '점' : `/ ${mileage?.required ?? 300}`}
                  </small>
                </b>
                {!mileageExempt && (
                  <div className="mt-2 h-1.5 rounded-full bg-surface-2 overflow-hidden">
                    <i
                      className="block h-full rounded-full bg-ok v2-grow-x"
                      style={{
                        width: `${mileage && mileage.required > 0 ? Math.min(100, (mileage.earned / mileage.required) * 100) : 0}%`,
                      }}
                    />
                  </div>
                )}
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

      {sourcesOpen && (
        <SourcesScreen
          config={config}
          onUpdateConfig={onUpdateConfig}
          onBack={() => {
            setSourceFocus(undefined);
            onSourcesOpenChange(false);
          }}
          onToast={onToast}
          focusGroup={sourceFocus}
        />
      )}
    </div>
  );
};
