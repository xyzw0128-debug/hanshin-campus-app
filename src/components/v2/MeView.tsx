import React, { useEffect, useMemo, useState } from 'react';
import { openExternal } from '../../services/appShell';
import { LMS_BASE } from '../../services/lmsAuth';
import type {
  AcademicData,
  AppStateData,
  Course,
  StudentProfile,
  UserConfig,
} from '../../types';
import { launchCampusApp } from '../../utils/campusLauncher';
import { checkAcademicWarnings, findRetakeCandidates } from '../../utils/gradeChecks';
import { adjustGraduation, multiMajorAreas, multiMajorDuty, reviewGraduation, studentContextOf } from '../../utils/graduationCheck';
import { FOREIGN_KOREAN_TEST_FROM, isExtraCurricularExempt, MULTI_MAJOR } from '../../data/academicRules';
import { activeMultiMajors, hasSecondMajor } from '../../utils/studentRecord';
import { gradeNotices, homepageEvents, termLabel } from '../../utils/academicTerm';
import { filterStudentPeriods } from '../../utils/applicationPeriods';
import { useNow } from '../../hooks/useNow';
import {
  MultiMajorScreen,
  RecordScreen,
  RulesScreen,
  ScholarshipScreen,
  StudyCheckScreen,
  TuitionScreen,
  type RuleTopicId,
} from '../AcademicScreens';
import type { ScheduleItem } from '../../utils/schedule';
import { dayGap } from '../TodoAgenda';
import { CreditRuler, GpaTrendChart, PeekHoldButton } from './DataGraphics';
import { GradeNoticeCard } from './GradeNoticeCard';
import { V2Icon, type V2IconName } from './Icons';
import { Badge, EmptyState, NoticeBanner, SectionLabel } from './Primitives';
import { SubScreen } from './Shell';

export type MeDetailScreen =
  | null
  | 'grades'
  | 'graduation'
  | 'check'
  | 'multiMajor'
  | 'record'
  | 'tuition'
  | 'scholarship'
  | 'rules'
  | 'periods'
  | 'library';

/** 졸업 필수 요건 한 줄. none = 해당 없음(충족·미충족을 따지지 않음) */
const RequirementRow: React.FC<{
  name: string;
  desc: string;
  state: 'ok' | 'left' | 'unknown' | 'none';
  badge: string;
}> = ({ name, desc, state, badge }) => (
  <div className="py-3 flex items-center gap-3">
    <span
      className={`w-[26px] h-[26px] rounded-full grid place-items-center shrink-0 ${
        state === 'ok' ? 'bg-ok-soft text-ok' : state === 'left' ? 'bg-soon-soft text-soon-ink' : 'bg-surface-2 text-ink-2'
      }`}
    >
      <V2Icon name={state === 'ok' ? 'check' : state === 'left' ? 'clock' : 'info'} size={15} />
    </span>
    <div className="flex-1 min-w-0">
      <b className="block text-[14.5px] font-medium text-ink">{name}</b>
      <span className="block text-[12px] text-ink-2 truncate">{desc}</span>
    </div>
    <Badge tone={state === 'ok' ? 'ok' : state === 'left' ? 'soon' : 'line'}>{badge}</Badge>
  </div>
);

const QUICK_LINKS: ReadonlyArray<{
  id: 'attendance' | 'library' | 'sugang' | 'lms' | 'portal';
  name: string;
  kind: '앱' | '웹';
  desc: string;
  icon: V2IconName;
  url?: string;
}> = [
  { id: 'attendance', name: 'U-Check+', kind: '앱', desc: '대면 전자출결', icon: 'uchek' },
  { id: 'library', name: '도서관 회원증', kind: '앱', desc: '도서관 모바일 회원증', icon: 'libcard' },
  { id: 'sugang', name: '한신대 수강신청', kind: '앱', desc: '수강신청 앱', icon: 'enroll' },
  { id: 'lms', name: 'LMS', kind: '웹', desc: 'LMS 웹', icon: 'lms', url: LMS_BASE },
  { id: 'portal', name: '종합정보시스템', kind: '웹', desc: '종합정보시스템 웹', icon: 'portal', url: 'https://hsctis.hs.ac.kr/' },
];

/** 3×2 여섯 칸. 학업 점검은 성적 조회 아래 `점검`에서 엶 */
const ACAD_MENU: ReadonlyArray<{ k: Exclude<MeDetailScreen, null | 'grades' | 'graduation' | 'check' | 'library'>; name: string; sub: string; icon: V2IconName }> = [
  { k: 'multiMajor', name: '다전공', sub: '신청·이수 이력', icon: 'branch' },
  { k: 'record', name: '학적변동', sub: '휴·복학 신청', icon: 'swap' },
  { k: 'tuition', name: '등록금', sub: '납부·감면 내역', icon: 'wallet' },
  { k: 'scholarship', name: '장학금', sub: '수혜 내역', icon: 'award' },
  { k: 'rules', name: '학사 규정', sub: '자주 찾는 조항', icon: 'rules' },
  { k: 'periods', name: '신청·조회 기간', sub: '종합정보 일정', icon: 'period' },
];

const parseIsoMs = (iso: string): number => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || '');
  return m ? new Date(+m[1], +m[2] - 1, +m[3], 23, 59).getTime() : NaN;
};

export interface MeViewProps {
  state: AppStateData;
  config: UserConfig;
  profile: StudentProfile;
  screen: MeDetailScreen;
  onScreenChange: (s: MeDetailScreen) => void;
  schedule: ScheduleItem[];
  onOpenSchedule: (i: ScheduleItem) => void;
  /** 마지막 동기화 시각·상태 문구 (헤더 칩과 같음) */
  syncText: string;
  isAcademicLoading: boolean;
  onOpenSync: () => void;
  onRefreshAcademic: () => void;
  onOpenSettings: () => void;
  onGoNonsubject: () => void;
}

/**
 * 한신대 앱 v2.0 `나` 탭:
 * - 프로필 · 3열 요약(평점 마스킹/취득학점/이룸 마일리지)
 * - 성적 조회(3초 길게 눌러 엿보기 + 당해학기 성적 `1483` + 학기별 평점 SVG 차트)
 * - 졸업 진단(130학점 자 눈금 + 영역별 막대 + 필수 요건 + 마일리지)
 * - 조건부 도서관 대출/반납(1권 이상일 때만 노출 · D5)
 * - 학사 6메뉴 · 빠른 이동 · 설정 · 동기화(헤더 칩과 같은 시트)
 */
export const MeView: React.FC<MeViewProps> = ({
  state,
  config,
  profile,
  screen,
  onScreenChange,
  schedule,
  onOpenSchedule,
  syncText,
  isAcademicLoading,
  onOpenSync,
  onRefreshAcademic,
  onOpenSettings,
  onGoNonsubject,
}) => {
  const [ruleFocus, setRuleFocus] = useState<RuleTopicId | null>(null);
  const now = useNow();
  const nowMs = now.getTime();
  const academic: AcademicData | undefined = state.academicData;
  const grades = academic?.gradeSummary || null;
  const record = academic?.studentRecord || null;
  const studentCtx = useMemo(() => studentContextOf(profile.studentNo, academic, config), [profile.studentNo, academic, config.foreignStudent, config.disabledStudent]);
  const { grad, transfer: transferCredits } = useMemo(
    () => adjustGraduation(academic?.graduation, grades, record, studentCtx, academic?.transferCredits),
    [academic?.graduation, academic?.transferCredits, grades, record, studentCtx],
  );
  const multiAreas = useMemo(
    // 다른 영역의 학점을 계산하지 못했으면(0) 다전공만 따로 세지 않음
    () => multiMajorAreas(academic?.majorRequests, grad?.creditsComputed ? grades : null, transferCredits?.state === 'added' ? academic?.transferCredits : undefined),
    [academic?.majorRequests, academic?.transferCredits, grad?.creditsComputed, grades, transferCredits?.state],
  );
  const multiDuty = multiMajorDuty(studentCtx, academic?.majorRequests, multiAreas);
  const koreanTest = !!studentCtx.foreign && (studentCtx.admissionYear || 0) >= FOREIGN_KOREAN_TEST_FROM;
  const mileage = academic?.nonsubjectMileage;
  const loans = academic?.libraryLoans?.loans || [];

  const hideDefault = config.hideGrades !== false;
  const [revealed, setRevealed] = useState(false);
  const [peeking, setPeeking] = useState(false);
  /** 규정 화면을 연 화면 (뒤로가기로 돌아갈 곳) */
  const [ruleFrom, setRuleFrom] = useState<MeDetailScreen>(null);
  const [expandedSem, setExpandedSem] = useState<string | null>(null);

  const isMasked = hideDefault && !revealed && !peeking;

  // L3: 성적·학업 점검을 벗어났거나 앱이 백그라운드로 내려가면 즉시 다시 가림
  useEffect(() => {
    setRevealed(false);
    setPeeking(false);
  }, [screen, hideDefault]);
  useEffect(() => {
    const onHidden = () => {
      if (document.hidden) {
        setRevealed(false);
        setPeeking(false);
      }
    };
    document.addEventListener('visibilitychange', onHidden);
    return () => document.removeEventListener('visibilitychange', onHidden);
  }, []);

  const review = useMemo(() => reviewGraduation(grad, grades, record, studentCtx), [grad, grades, record, studentCtx]);
  // 필수 요건: 해당 없는 과목은 빼고, 판단할 수 없는 과목은 '확인 필요'로 남김
  const shownCourses = (review?.requiredCourses || []).filter(c => c.applies !== false);
  const hiddenCourses = (review?.requiredCourses.length || 0) - shownCourses.length;
  // 비교과: 이룸 마일리지를 먼저 쓰고, 없으면 종합정보 졸업진단의 점수
  const extra = review?.extraCurricular;
  const extraExempt = isExtraCurricularExempt(studentCtx);
  const extraEarned = mileage?.earned ?? extra?.points ?? 0;
  const extraRequired = mileage?.required ?? 300;
  const extraMet = extra?.met === true || extraEarned >= extraRequired;
  const showExtra = !!mileage || (extra?.points ?? null) !== null;
  const totalCred = review?.creditsComputed ? review.credits.find(c => c.key === 'total') : undefined;
  const retakeList = useMemo(() => findRetakeCandidates(grades), [grades]);
  const warnings = useMemo(() => checkAcademicWarnings(grades), [grades]);

  const avatarText = (profile.name || '한신').slice(-2);
  const handleQuick = (q: (typeof QUICK_LINKS)[number]) => {
    if (q.url) openExternal(q.url);
    else launchCampusApp(q.id as 'attendance' | 'library' | 'sugang').catch(() => {});
  };

  // 졸업 영역 막대 계산
  const gradAreas = useMemo(() => {
    if (!grad) return [];
    const list: { label: string; acquired: number; required: number; color: string; note?: string }[] = [
      { label: '전공', acquired: grad.majorAcquiredCredits, required: grad.majorRequiredCredits, color: 'var(--area-1)' },
      {
        label: '교양',
        acquired: grad.generalAcquiredCredits,
        required: grad.generalRequiredCredits,
        color: 'var(--area-2)',
        note: [
          studentCtx.bachelorTransfer && '학사편입생은 교양을 이수하지 않아도 돼요',
          grad.generalMaxCredits && `최대 ${grad.generalMaxCredits}학점까지 인정`,
        ]
          .filter(Boolean)
          .join(' · '),
      },
    ];
    if (grad.commonRequiredCredits || grad.commonAcquiredCredits) {
      list.push({
        label: '계열공통',
        acquired: grad.commonAcquiredCredits || 0,
        required: grad.commonRequiredCredits || 0,
        color: 'var(--area-3)',
      });
    }
    for (const m of multiAreas) {
      list.push({ label: m.label, acquired: m.acquired, required: m.required, color: 'var(--area-5)', note: m.depts.join(', ') });
    }
    const multiAcquired = multiAreas.reduce((a, m) => a + m.acquired, 0);
    const multiRequired = multiAreas.reduce((a, m) => a + m.required, 0);
    list.push({
      label: '기타(일반선택)',
      acquired: Math.round(Math.max(0, grad.otherAcquiredCredits - multiAcquired) * 10) / 10,
      required: Math.max(
        0,
        grad.totalRequiredCredits -
          grad.majorRequiredCredits -
          grad.generalRequiredCredits -
          (grad.commonRequiredCredits || 0) -
          multiRequired,
      ),
      color: 'var(--area-4)',
    });
    return list;
  }, [grad, multiAreas, studentCtx.bachelorTransfer]);

  const gpaChartTerms = useMemo(() => {
    if (!grades?.semesters?.length) return [];
    return grades.semesters
      .slice()
      .reverse()
      .filter(s => Number.isFinite(s.semesterGpa) && s.semesterGpa > 0)
      .map(s => ({
        label: `${s.year.slice(-2)}-${s.semesterCode || s.semester.replace(/[^0-9]/g, '').slice(-1) || '1'}`,
        gpa: s.adjustedGpa ?? s.semesterGpa,
      }));
  }, [grades]);

  const studentPeriods = useMemo(() => {
    const raw = academic?.applicationPeriods || [];
    return filterStudentPeriods(raw).filter(p => !p.always && parseIsoMs(p.endDate) >= nowMs);
  }, [academic?.applicationPeriods, nowMs]);

  const activeSchedule = useMemo(
    () => schedule.filter(i => !i.long && i.deadlineMs >= nowMs),
    [schedule, nowMs],
  );
  /** 취소하지 않은 다전공 신청. 아직 안 받았으면 null */
  const activeMajors = academic?.majorRequests ? activeMultiMajors(academic.majorRequests) : null;
  const openRuleTopic = (topic: RuleTopicId) => {
    setRuleFocus(topic);
    setRuleFrom(screen);
    onScreenChange('rules');
  };

  /** 3초 엿보기 + 계속 보기 */
  const maskTools = hideDefault && (
    <div className="flex gap-1.5 px-4 pt-2.5">
      <PeekHoldButton onPeekChange={setPeeking} />
      <button
        type="button"
        aria-pressed={revealed}
        aria-label={revealed ? '평점 가리기' : '평점 계속 보기'}
        onClick={() => setRevealed(v => !v)}
        className={`w-11 h-11 rounded-surface inline-flex items-center justify-center shrink-0 transition-colors ${
          revealed ? 'bg-ink text-bg' : 'bg-surface text-ink'
        }`}
      >
        <V2Icon name={revealed ? 'eyeOff' : 'eye'} size={20} />
      </button>
    </div>
  );

  /** 공시 성적: 같은 학기가 과목별 성적에 들어오고 이의신청 기간도 끝나면 숨김 */
  const events = useMemo(() => homepageEvents(state.homepage), [state.homepage]);
  const gradeCards = useMemo(() => gradeNotices(academic, events, nowMs), [academic, events, nowMs]);

  return (
    <div className="pb-8">
      {/* 넓은 화면(wide): 왼쪽 학업, 오른쪽 바로가기·앱 */}
      <div className="wide:grid wide:grid-cols-2 wide:items-start">
      <div>
      {/* 프로필 */}
      <div className="flex items-center gap-3.5 px-4 pt-2 pb-3.5">
        <div
          aria-hidden="true"
          className="w-14 h-14 rounded-full bg-accent text-on-accent grid place-items-center text-[19px] font-bold shrink-0"
        >
          {avatarText}
        </div>
        <div className="flex-1 min-w-0">
          <b className="block text-[20px] leading-[26px] font-bold tracking-[-0.01em] text-ink truncate">
            {profile.name || '한신대학교 학생'}
          </b>
          <span className="block text-[13px] text-ink-2 truncate">
            {[profile.studentNo, record?.dept || profile.dept].filter(Boolean).join(' · ') || '종합정보 미연결'}
          </span>
          {(record || profile.gradeYear) && (
            <span className="block text-[12px] text-ink-2 mt-0.5 truncate">
              {[
                record?.major && record.major !== record.dept ? record.major : '',
                record?.grade ? `${record.grade}학년` : profile.gradeYear,
                record?.status,
                record?.completedSemesters ? `이수 ${record.completedSemesters}학기` : '',
              ]
                .filter(Boolean)
                .join(' · ')}
            </span>
          )}
        </div>
      </div>

      {/* 3열 요약 */}
      <div className="grid grid-cols-3 mx-4 border-y border-line divide-x divide-line">
        <button
          type="button"
          onClick={() => onScreenChange('grades')}
          className="py-3 pl-3 text-left"
        >
          <b className="block text-[20px] leading-6 font-semibold text-ink">
            {grades ? (isMasked ? '•.••' : grades.totalGpa.toFixed(2)) : '-'}
            <small className="text-[12px] text-ink-3 font-medium"> /4.5</small>
          </b>
          <span className="text-[11px] text-ink-2">전체 평점</span>
        </button>
        <button
          type="button"
          onClick={() => onScreenChange('graduation')}
          className="py-3 pl-3 text-left"
        >
          <b className="block text-[20px] leading-6 font-semibold text-ink">
            {totalCred ? totalCred.acquired : grades ? grades.totalAcquiredCredits : '-'}
            <small className="text-[12px] text-ink-3 font-medium">
              {' '}
              /{grad?.totalRequiredCredits || 130}
            </small>
          </b>
          <span className="text-[11px] text-ink-2">취득 학점</span>
        </button>
        <button
          type="button"
          onClick={onGoNonsubject}
          className="py-3 pl-3 text-left"
        >
          <b className="block text-[20px] leading-6 font-semibold text-ink">
            {mileage ? mileage.earned : '-'}
            <small className="text-[12px] text-ink-3 font-medium">
              {' '}
              {extraExempt ? '점' : `/${mileage?.required ?? 300}`}
            </small>
          </b>
          <span className="text-[11px] text-ink-2">비교과 마일리지</span>
        </button>
      </div>

      {!academic && (
        <div className="mx-4 mt-3 p-4 rounded-card bg-surface flex items-center gap-3">
          <div className="flex-1 min-w-0">
            <b className="block text-[14.5px] font-bold text-ink">학사 정보를 불러와 보세요</b>
            <span className="block text-[12px] text-ink-2 mt-0.5">
              성적·졸업 진단·마일리지·도서관 대출 현황을 한 번에 가져와요.
            </span>
          </div>
          <button
            type="button"
            disabled={isAcademicLoading}
            onClick={onRefreshAcademic}
            className="h-9 px-3 rounded-surface bg-accent text-on-accent text-[12.5px] font-bold whitespace-nowrap disabled:opacity-50"
          >
            {isAcademicLoading ? '조회 중...' : '불러오기'}
          </button>
        </div>
      )}

      {/* 학업 */}
      <SectionLabel>학업</SectionLabel>
      <div className="mx-4 rounded-surface bg-surface overflow-hidden divide-y divide-line">
        <button
          type="button"
          onClick={() => onScreenChange('grades')}
          className="w-full px-4 py-3 min-h-[56px] flex items-center gap-3 text-left active:bg-surface-2"
        >
          <span className="w-8 h-8 rounded-[8px] bg-bg dark:bg-surface-2 text-ink-2 grid place-items-center shrink-0">
            <V2Icon name="chart" size={18} />
          </span>
          <span className="flex-1 min-w-0">
            <span className="flex items-center gap-1.5 text-[15px] font-medium text-ink">
              <span>성적 조회</span>
              {gradeCards.length > 0 && (
                <Badge tone="accent">{termLabel(gradeCards[0].grades)} 공시</Badge>
              )}
            </span>
            <span className="block text-[12px] text-ink-2 mt-0.5">
              {hideDefault ? '평점은 가려져 있어요 · 길게 눌러 엿보기' : '학기별 평점·당해학기 공시 성적'}
            </span>
          </span>
          <V2Icon name="chev" size={16} className="text-ink-3" />
        </button>

        <button
          type="button"
          onClick={() => onScreenChange('graduation')}
          className="w-full px-4 py-3 min-h-[56px] flex items-center gap-3 text-left active:bg-surface-2"
        >
          <span className="w-8 h-8 rounded-[8px] bg-bg dark:bg-surface-2 text-ink-2 grid place-items-center shrink-0">
            <V2Icon name="grad" size={18} />
          </span>
          <span className="flex-1 min-w-0">
            <span className="block text-[15px] font-medium text-ink">졸업 진단</span>
            {grad && gradAreas.length > 0 && (
              <span className="flex h-[5px] rounded-full overflow-hidden bg-surface-2 mt-1.5">
                {gradAreas.map(a => (
                  <i
                    key={a.label}
                    style={{
                      width: `${Math.min(100, (a.acquired / Math.max(1, grad.totalRequiredCredits)) * 100)}%`,
                      backgroundColor: a.color,
                    }}
                  />
                ))}
              </span>
            )}
            <span className="block text-[12px] text-ink-2 mt-1">
              {totalCred
                ? `${totalCred.acquired}/${totalCred.required}학점 · 남은 ${Math.max(0, totalCred.remaining)}학점`
                : '이수 학점·필수 요건 점검'}
            </span>
          </span>
          <V2Icon name="chev" size={16} className="text-ink-3" />
        </button>

        {/* 도서관 대출 현황: 1권 이상일 때만 조건부 표시 (D5) */}
        {loans.length > 0 && (
          <button
            type="button"
            onClick={() => onScreenChange('library')}
            className="w-full px-4 py-3 min-h-[56px] flex items-center gap-3 text-left active:bg-surface-2"
          >
            <span className="w-8 h-8 rounded-[8px] bg-info-soft text-info grid place-items-center shrink-0">
              <V2Icon name="book" size={18} />
            </span>
            <span className="flex-1 min-w-0">
              <span className="flex items-center gap-1.5 text-[15px] font-medium text-ink">
                <span>도서관 대출 도서</span>
                <Badge tone="info">{loans.length}권</Badge>
              </span>
              <span className="block text-[12px] text-ink-2 mt-0.5 truncate">
                가장 빠른 반납 {loans.map(l => l.dueDate).filter(Boolean).sort()[0] || '-'}
              </span>
            </span>
            <V2Icon name="chev" size={16} className="text-ink-3" />
          </button>
        )}
      </div>

      {/* 학사 메뉴 6구 */}
      <SectionLabel>학사 메뉴</SectionLabel>
      <div className="grid grid-cols-3 gap-1.5 mx-4">
        {ACAD_MENU.map(m => (
          <button
            key={m.k}
            type="button"
            onClick={() => onScreenChange(m.k)}
            className="rounded-surface bg-surface px-2.5 py-3 min-h-[78px] flex flex-col items-start gap-2 text-left active:scale-[0.96] transition-transform"
          >
            <span className="text-accent-ink">
              <V2Icon name={m.icon} size={22} />
            </span>
            <span>
              <b className="block text-[13px] font-semibold text-ink">{m.name}</b>
              <small className="block text-[11px] font-normal text-ink-2 mt-0.5">{m.sub}</small>
            </span>
          </button>
        ))}
      </div>

      </div>

      <div>
      {/* 빠른 이동 */}
      <SectionLabel>빠른 이동</SectionLabel>
      <div className="mx-4 rounded-surface bg-surface overflow-hidden divide-y divide-line">
        {QUICK_LINKS.map(q => (
          <button
            key={q.id}
            type="button"
            onClick={() => handleQuick(q)}
            className="w-full px-4 py-3 min-h-[54px] flex items-center gap-3 text-left active:bg-surface-2"
          >
            <span className="w-8 h-8 rounded-[8px] bg-bg dark:bg-surface-2 text-accent-ink grid place-items-center shrink-0">
              <V2Icon name={q.icon} size={18} />
            </span>
            <span className="flex-1 min-w-0">
              <span className="block text-[15px] font-medium text-ink">{q.name}</span>
              <span className="block text-[12px] text-ink-2">
                {q.kind === '앱' ? '설치된 앱 열기' : '웹 브라우저로 열기'} · {q.desc}
              </span>
            </span>
            <V2Icon name={q.kind === '앱' ? 'chev' : 'ext'} size={16} className="text-ink-3" />
          </button>
        ))}
      </div>

      {/* 앱 */}
      <SectionLabel>앱</SectionLabel>
      <div className="mx-4 rounded-surface bg-surface overflow-hidden divide-y divide-line">
        <button
          type="button"
          onClick={onOpenSettings}
          className="w-full px-4 py-3 min-h-[54px] flex items-center gap-3 text-left active:bg-surface-2"
        >
          <span className="w-8 h-8 rounded-[8px] bg-bg dark:bg-surface-2 text-ink-2 grid place-items-center shrink-0">
            <V2Icon name="gear" size={18} />
          </span>
          <span className="flex-1 min-w-0">
            <span className="block text-[15px] font-medium text-ink">설정</span>
            <span className="block text-[12px] text-ink-2">알림 · 화면 테마 · 과목 색</span>
          </span>
          <V2Icon name="chev" size={16} className="text-ink-3" />
        </button>

        <button
          type="button"
          onClick={onOpenSync}
          className="w-full px-4 py-3 min-h-[54px] flex items-center gap-3 text-left active:bg-surface-2"
        >
          <span className="w-8 h-8 rounded-[8px] bg-bg dark:bg-surface-2 text-ink-2 grid place-items-center shrink-0">
            <V2Icon name="sync" size={18} />
          </span>
          <span className="flex-1 min-w-0">
            <span className="block text-[15px] font-medium text-ink">동기화</span>
            <span className="block text-[12px] text-ink-2">마지막 동기화 · {syncText}</span>
          </span>
          <V2Icon name="chev" size={16} className="text-ink-3" />
        </button>

        <button
          type="button"
          onClick={onOpenSettings}
          className="w-full px-4 py-3 min-h-[54px] flex items-center gap-3 text-left active:bg-surface-2"
        >
          <span className="w-8 h-8 rounded-[8px] bg-bg dark:bg-surface-2 text-ink-2 grid place-items-center shrink-0">
            <V2Icon name="person" size={18} />
          </span>
          <span className="flex-1 min-w-0">
            <span className="block text-[15px] font-medium text-ink">계정</span>
            <span className="block text-[12px] text-ink-2">
              {academic ? 'LMS · 종합정보시스템 연결됨' : 'LMS 연결됨 · 학사 정보는 아직 안 받았어요'}
            </span>
          </span>
          <V2Icon name="chev" size={16} className="text-ink-3" />
        </button>
      </div>

      </div>
      </div>

      {/* ================= 서브화면 1: 성적 조회 ================= */}
      {screen === 'grades' && (
        <SubScreen
          title="성적 조회"
          onBack={() => {
            setRevealed(false);
            setPeeking(false);
            onScreenChange(null);
          }}
          right={
            <button
              type="button"
              disabled={isAcademicLoading}
              onClick={onRefreshAcademic}
              aria-label="성적 새로고침"
              className="w-11 h-11 rounded-full inline-flex items-center justify-center text-ink"
            >
              <V2Icon name="sync" size={19} className={isAcademicLoading ? 'animate-spin text-accent' : ''} />
            </button>
          }
        >
          {!grades && !gradeCards.length ? (
            <EmptyState
              icon="chart"
              title="성적 정보가 아직 없어요"
              description="종합정보시스템에서 누적 평점과 당해학기 공시 성적을 불러와요."
              action={{ label: isAcademicLoading ? '조회 중...' : '성적 불러오기', onClick: onRefreshAcademic }}
            />
          ) : (
            <div>
              {/* 당해학기 공시 성적 (1483 · 1단계 수집기 연동) */}
              {/* 이의신청이 끝나고 과목별 성적에 들어오면 사라짐 */}
              {gradeCards.map(c => (
                <GradeNoticeCard key={c.grades.semester} grades={c.grades} fixPeriod={c.fixPeriod} isMasked={isMasked} />
              ))}

              {/* 전체 누적 평점 히어로 */}
              {!grades && maskTools}
              {grades && (
                <>
                  <div className="px-4 pt-1.5 pb-1 flex items-end gap-3">
                    <span className="text-[44px] leading-[48px] font-bold tracking-[-0.03em] text-ink">
                      {isMasked ? '•.••' : grades.totalGpa.toFixed(2)}
                    </span>
                    <span className="text-[15px] text-ink-3 pb-[7px]">/ 4.5 전체 평점</span>
                  </div>
                  <p className="px-4 text-[12px] text-ink-2">
                    {grades.semesters.length}학기 기록
                    {!isMasked &&
                      (warnings.warnedTerms.length > 0 ? ` · 학사경고 ${warnings.warnedTerms.length}회` : ' · 학사경고 없음')}
                  </p>
                  {maskTools}

                  <div className="grid grid-cols-3 mx-4 mt-3 border-y border-line divide-x divide-line">
                    <div className="py-2.5 pl-3">
                      <b className="block text-[17px] font-semibold text-ink">
                        {grades.totalPercentile ? (isMasked ? '••.•' : `${grades.totalPercentile}`) : '-'}
                      </b>
                      <span className="text-[11px] text-ink-2">백분위</span>
                    </div>
                    <div className="py-2.5 pl-3">
                      <b className="block text-[17px] font-semibold text-ink">
                        {grades.totalAppliedCredits}
                      </b>
                      <span className="text-[11px] text-ink-2">신청 학점</span>
                    </div>
                    <div className="py-2.5 pl-3">
                      <b className="block text-[17px] font-semibold text-ink">{grades.totalAcquiredCredits}</b>
                      <span className="text-[11px] text-ink-2">취득 학점</span>
                    </div>
                  </div>

                  {/* 학기별 평점 SVG 추이 차트 */}
                  {gpaChartTerms.length > 0 && (
                    <>
                      <SectionLabel>학기별 평점</SectionLabel>
                      <div className="px-3">
                        <GpaTrendChart terms={gpaChartTerms} masked={isMasked} />
                      </div>
                    </>
                  )}

                  {/* 학기별 성적 아코디언 */}
                  <SectionLabel>과목별 성적</SectionLabel>
                  <div className="divide-y divide-line border-t border-line">
                    {grades.semesters.map(sem => {
                      const key = `${sem.year}-${sem.semester}`;
                      const open = expandedSem === key;
                      return (
                        <div key={key}>
                          <button
                            type="button"
                            onClick={() => setExpandedSem(open ? null : key)}
                            className="w-full px-4 py-3 flex items-center gap-3 text-left active:bg-surface"
                          >
                            <span className="flex-1 text-[15px] font-semibold text-ink">
                              {sem.semester || `${sem.year}학기`}
                            </span>
                            <span className="text-[12px] text-ink-3">{sem.acquiredCredits}학점</span>
                            <span className="w-12 text-right text-[16px] font-bold text-ink">
                              {isMasked ? '•.••' : (sem.adjustedGpa ?? sem.semesterGpa).toFixed(2)}
                            </span>
                            <V2Icon
                              name="chev"
                              size={16}
                              className={`text-ink-3 transition-transform ${open ? 'rotate-90' : ''}`}
                            />
                          </button>
                          {open && (
                            <div className="bg-surface px-4 divide-y divide-line">
                              {sem.subjects.map((sub, i) => (
                                <div key={`${sub.subjCode}-${i}`} className="py-2.5 flex items-center gap-2.5">
                                  <span className="flex-1 min-w-0 flex items-center gap-1.5 text-[14px] text-ink">
                                    {sub.retake && <Badge tone="soon">재수강</Badge>}
                                    <span className="truncate">{sub.subjNm}</span>
                                  </span>
                                  <span className="text-[11.5px] text-ink-3 shrink-0">
                                    {sub.compDiv} · {sub.credits}학점
                                  </span>
                                  <span className="w-9 text-right text-[15px] font-bold text-ink shrink-0">
                                    {isMasked ? '••' : sub.grade || <span className="text-[11px] font-normal text-ink-3">미확정</span>}
                                  </span>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>

                  {/* 점검: 학사경고 · 재수강 후보 → 학업 점검 전체 화면 */}
                  <SectionLabel action={{ label: '전체 보기', onClick: () => onScreenChange('check') }}>점검</SectionLabel>
                  <button
                    type="button"
                    onClick={() => onScreenChange('check')}
                    className="w-full text-left active:bg-surface"
                  >
                    <div className="mx-4 divide-y divide-line border-t border-line">
                      <div className="py-3 flex items-center gap-3">
                        <span
                          className={`w-[26px] h-[26px] rounded-full grid place-items-center shrink-0 ${
                            isMasked
                              ? 'bg-surface-2 text-ink-3'
                              : warnings.warnedTerms.length > 0
                                ? 'bg-urgent-soft text-urgent'
                                : 'bg-ok-soft text-ok'
                          }`}
                        >
                          <V2Icon
                            name={isMasked ? 'shield' : warnings.warnedTerms.length > 0 ? 'warn' : 'check'}
                            size={15}
                          />
                        </span>
                        <div className="flex-1 min-w-0">
                          <b className="block text-[15px] font-medium text-ink">
                            {isMasked
                              ? '학사경고 · 재수강 · 기준 점검 (가려짐)'
                              : warnings.consecutive > 0
                                ? `학사경고 이력 (최근 연속 ${warnings.consecutive}회 · 누적 ${warnings.warnedTerms.length}회)`
                                : warnings.warnedTerms.length > 0
                                  ? `학사경고 누적 ${warnings.warnedTerms.length}회 (연속 경고 없음)`
                                  : '학사경고 없음'}
                          </b>
                          <span className="block text-[12px] text-ink-2">
                            {isMasked
                              ? '눌러서 학업 점검 전체 보기'
                              : '전과·조기졸업 기준 · 계절학기 한도 · 규정 보기'}
                          </span>
                        </div>
                        <V2Icon name="chev" size={16} className="text-ink-3 shrink-0" />
                      </div>
                      {!isMasked && retakeList.length > 0 && (
                        <div className="py-3 flex items-center gap-3">
                          <span className="w-[26px] h-[26px] rounded-full bg-soon-soft text-soon-ink grid place-items-center shrink-0">
                            <V2Icon name="sync" size={15} />
                          </span>
                          <div className="flex-1 min-w-0">
                            <b className="block text-[14.5px] font-medium text-ink">
                              재수강 후보 {retakeList.length}과목
                            </b>
                            <span className="block text-[12px] text-ink-2 truncate">
                              {retakeList
                                .slice(0, 3)
                                .map(r => `${r.subjNm}(${r.grade})`)
                                .join(', ')}
                              {retakeList.length > 3 ? ` 외 ${retakeList.length - 3}개` : ''}
                            </span>
                          </div>
                        </div>
                      )}
                    </div>
                  </button>
                  {hideDefault && (
                    <p className="px-4 pt-3.5 text-[11px] leading-4 text-ink-3 break-keep">
                      평점은 기본으로 가려져 있어요. 눈 버튼으로 계속 보거나, 버튼을 길게 눌러 3초 동안만 볼 수 있어요.
                    </p>
                  )}
                </>
              )}
            </div>
          )}
        </SubScreen>
      )}

      {/* ================= 서브화면 2: 졸업 진단 (130학점 자 눈금) ================= */}
      {screen === 'graduation' && (
        <SubScreen
          title="졸업 진단"
          onBack={() => onScreenChange(null)}
          right={
            <button
              type="button"
              disabled={isAcademicLoading}
              onClick={onRefreshAcademic}
              aria-label="졸업 진단 새로고침"
              className="w-11 h-11 rounded-full inline-flex items-center justify-center text-ink"
            >
              <V2Icon name="sync" size={19} className={isAcademicLoading ? 'animate-spin text-accent' : ''} />
            </button>
          }
        >
          {!grad ? (
            <EmptyState
              icon="grad"
              title="졸업 진단 데이터가 없어요"
              description="종합정보시스템에서 졸업 기준과 영역별 이수 학점을 불러와요."
              action={{ label: isAcademicLoading ? '조회 중...' : '졸업 진단 불러오기', onClick: onRefreshAcademic }}
            />
          ) : (
            <div>
              {grad.criteriaMissing && (
                <NoticeBanner tone="warn" className="!mt-1 mb-3">
                  종합정보에서 내 졸업 기준을 받지 못해 기준 학점과 진행률이 실제와 다를 수 있어요. 학과나 교무팀에 확인하세요.
                </NoticeBanner>
              )}
              <div className="mx-4 mt-2">
                <div className="flex items-baseline gap-1.5 mb-2.5">
                  <b className="text-[40px] leading-[44px] font-bold tracking-[-0.03em] text-ink">
                    {grad.totalAcquiredCredits}
                  </b>
                  <span className="text-[15px] text-ink-3">/ {grad.totalRequiredCredits}학점</span>
                  <em className="ml-auto not-italic text-[13px] text-ink-2">
                    남은 {Math.max(0, grad.totalRequiredCredits - grad.totalAcquiredCredits)}학점 ·{' '}
                    {grad.completionPercent}%
                  </em>
                </div>
                <CreditRuler
                  acquired={grad.totalAcquiredCredits}
                  required={grad.totalRequiredCredits}
                  areas={gradAreas.map(a => ({
                    label: a.label,
                    // 교양은 상한까지만 그려 합계 표시와 맞춤
                    acquired: a.label === '교양' && grad.generalMaxCredits ? Math.min(a.acquired, grad.generalMaxCredits) : a.acquired,
                    color: a.color,
                  }))}
                />

                {/* 영역별 상세 막대 */}
                <div className="mt-4 divide-y divide-line border-t border-line">
                  {gradAreas.map(a => (
                    <div key={a.label} className="py-2.5">
                      <div className="flex items-center gap-2.5">
                        <span
                          aria-hidden="true"
                          className="w-2.5 h-2.5 rounded-[2px] shrink-0"
                          style={{ backgroundColor: a.color }}
                        />
                        <span className="flex-1 text-[15px] font-medium text-ink">{a.label}</span>
                        <span className="text-[15px] font-semibold text-ink">
                          {a.acquired}
                          <small className="text-[12px] text-ink-3 font-medium">{a.required > 0 ? ` / ${a.required}` : '학점'}</small>
                        </span>
                      </div>
                      <div className="mt-2 ml-5 h-1 rounded-full bg-surface-2 overflow-hidden">
                        <i
                          className="block h-full rounded-full v2-grow-x"
                          style={{
                            width: `${a.required > 0 ? Math.min(100, (a.acquired / a.required) * 100) : 0}%`,
                            backgroundColor: a.color,
                          }}
                        />
                      </div>
                      {a.note && <p className="mt-1 ml-5 text-[12px] text-ink-2">{a.note}</p>}
                    </div>
                  ))}
                </div>
              </div>

              {transferCredits && (
                <NoticeBanner tone="info" icon="info" className="mt-4">
                  {transferCredits.state === 'added'
                    ? `편입 때 인정받은 ${transferCredits.credits}학점을 포함했어요.`
                    : `편입 때 인정받은 ${transferCredits.credits}학점은 종합정보 총 취득학점과 맞지 않아 진행률에 더하지 않았어요. 종합정보의 학업성적확인서에서 확인하세요.`}
                  {(academic?.graduation?.commonRequiredCredits || 0) > 0 &&
                    ' 편입생은 계열공통 대신 그 학점만큼 전공을 더 들어야 해서 전공 기준에 합쳤어요.'}
                </NoticeBanner>
              )}
              {review && review.unlistedCredits > 0 && transferCredits?.state !== 'separate' && (
                <NoticeBanner tone="info" icon="info" className="mt-4">
                  종합정보 총 취득학점은 {grades?.totalAcquiredCredits}학점이에요. 이 중{' '}
                  <b className="text-ink font-semibold">{review.unlistedCredits}학점</b>은 과목 목록에 없어 위 진행률에 넣지 못했어요. 편입 때
                  인정받은 학점일 수 있어요.
                </NoticeBanner>
              )}
              {activeMajors && activeMajors.length > 0 && (
                <NoticeBanner tone="info" icon="branch" className="mt-4">
                  {multiAreas.length > 0
                    ? '다전공 학점은 성적의 이수구분(복필·복선·부전 등)으로 셌어요. 이수구분이 아직 바뀌지 않은 과목은 빠져 있어요. 전공필수와 졸업논문은 따로 확인하세요.'
                    : '다전공 이수 요건은 위 진행률에 포함되지 않아요. 학점과 전공필수는 따로 확인하세요.'}
                  {hasSecondMajor(activeMajors) &&
                    (grad.multiMajorText
                      ? ` 복수전공 기준: ${grad.multiMajorText}`
                      : ' 전공·계열공통 기준은 단일전공 값일 수 있어요. 복수·융합전공을 하면 주전공 기준이 더 낮아져요.')}
                  {hasSecondMajor(activeMajors) &&
                    (studentCtx.admissionYear || 0) >= 2023 &&
                    ' 제2전공의 계열공통 과목도 계열공통으로 세요.'}
                </NoticeBanner>
              )}

              {/* 필수 요건: 학번·소속·입학구분으로 해당 여부를 가린 결과(reviewGraduation)를 씀 */}
              {(shownCourses.length > 0 || showExtra || multiDuty || koreanTest) && (
                <>
                  <SectionLabel>필수 요건</SectionLabel>
                  <div className="mx-4 divide-y divide-line border-t border-line">
                    {showExtra && (
                      <RequirementRow
                        name="비교과 마일리지"
                        desc={extraExempt ? '비교과 졸업인증 대상이 아니에요' : '이룸 교내비교과 누적 적립'}
                        state={extraExempt ? 'none' : extraMet ? 'ok' : 'left'}
                        badge={extraExempt ? `${extraEarned}점` : `${extraEarned}/${extraRequired}`}
                      />
                    )}
                    {multiDuty && (
                      <RequirementRow
                        name="다전공 1개 이상"
                        desc={`${MULTI_MAJOR.requiredFrom}학번부터 졸업 필수`}
                        state={multiDuty === 'met' ? 'ok' : multiDuty === 'unknown' ? 'unknown' : 'left'}
                        badge={{ met: '학점 충족', progress: '이수 중', none: '신청 필요', unknown: '확인 필요' }[multiDuty]}
                      />
                    )}
                    {koreanTest && (
                      <RequirementRow
                        name="한국어능력시험"
                        desc="TOPIK 4급 이상 또는 교내 한국어시험 통과"
                        state="unknown"
                        badge="확인 필요"
                      />
                    )}
                    {shownCourses.map((c, idx) => (
                      <RequirementRow
                        key={`${c.name}-${idx}`}
                        name={c.name}
                        desc={`${c.category}${c.note ? ` · ${c.note}` : ''}`}
                        state={c.remaining === null ? 'unknown' : c.remaining === 0 ? 'ok' : 'left'}
                        badge={c.remaining === null ? '확인 필요' : `${c.completedCount}/${c.requiredCount}과목`}
                      />
                    ))}
                  </div>
                  {hiddenCourses > 0 && (
                    <p className="px-4 pt-2 text-[12px] leading-[18px] text-ink-2 break-keep">
                      내 학번·소속·입학 구분에 해당하지 않는 과목 {hiddenCourses}개는 뺐어요.
                    </p>
                  )}
                </>
              )}

              <SectionLabel>다전공</SectionLabel>
              <div className="mx-4 border-t border-line py-[11px] flex items-center gap-3">
                <span className="w-[26px] h-[26px] rounded-full bg-surface-2 text-ink-2 grid place-items-center shrink-0">
                  <V2Icon name="branch" size={15} />
                </span>
                <div className="flex-1 min-w-0">
                  <b className="block text-[15px] font-medium text-ink truncate">
                    {activeMajors === null
                      ? '신청 이력을 아직 받지 않았어요'
                      : activeMajors.length === 0
                        ? '신청한 다전공 없음'
                        : activeMajors.map(m => `${m.type} ${m.dept}`).join(', ')}
                  </b>
                  <span className="block text-[12px] text-ink-2">
                    {activeMajors && activeMajors.length > 0
                      ? activeMajors.every(m => m.confirmed)
                        ? '이수 확정'
                        : '신청함 · 이수 여부는 아직 확정되지 않았어요'
                      : '신청 기간과 이수 기준을 볼 수 있어요'}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => onScreenChange('multiMajor')}
                  className="relative shrink-0 h-8 px-2.5 rounded-[7px] bg-surface text-[12px] font-semibold text-ink after:content-[''] after:absolute after:-inset-1.5"
                >
                  기준 보기
                </button>
              </div>

              {grad.generalMaxCredits > 0 && (
                <NoticeBanner tone="info" icon="info" className="mt-4">
                  교양은 {grad.generalRequiredCredits > 0 ? `${grad.generalRequiredCredits}학점이 기준이며 ` : ''}최대{' '}
                  <b className="text-ink font-semibold">{grad.generalMaxCredits}학점</b>까지 졸업 학점으로 인정돼요. 최대를 넘긴 교양은 졸업 학점에 들어가지 않아요.
                </NoticeBanner>
              )}
            </div>
          )}
        </SubScreen>
      )}

      {/* ================= 서브화면 3: 조건부 도서관 대출 현황 ================= */}
      {screen === 'library' && (
        <SubScreen title="도서관 대출 도서" onBack={() => onScreenChange(null)}>
          {loans.length === 0 ? (
            <EmptyState icon="book" description="현재 대출 중인 도서가 없어요." />
          ) : (
            <div className="px-4 pt-2 space-y-2.5">
              {loans.map((loan, i) => {
                const dueMs = parseIsoMs(loan.dueDate);
                const dd = Number.isFinite(dueMs) ? dayGap(dueMs, nowMs) : Infinity;
                const overdue = dd < 0;
                return (
                  <div
                    key={`${loan.regNo || loan.title}-${i}`}
                    className="p-3.5 rounded-card bg-surface space-y-1.5"
                  >
                    <div className="flex items-start gap-2">
                      <b className="flex-1 text-[15px] leading-[21px] font-semibold text-ink">
                        {loan.title}
                      </b>
                      {Number.isFinite(dd) && (
                        <Badge tone={overdue || dd <= 1 ? 'urgent' : dd <= 3 ? 'soon' : 'info'}>
                          {overdue ? `${Math.abs(dd)}일 연체` : dd === 0 ? '오늘 반납' : `D-${dd}`}
                        </Badge>
                      )}
                    </div>
                    <div className="text-[12.5px] text-ink-2 flex flex-wrap gap-x-2.5 gap-y-0.5">
                      <span>대출 {loan.loanDate || '-'}</span>
                      <span>반납 예정 {loan.dueDate || '-'}</span>
                      {loan.regNo && <span>등록번호 {loan.regNo}</span>}
                    </div>
                    {(loan.status || loan.renewStatus) && (
                      <div className="text-[12px] text-ink-3">
                        {[loan.status, loan.renewStatus].filter(Boolean).join(' · ')}
                      </div>
                    )}
                  </div>
                );
              })}
              <button
                type="button"
                onClick={() => openExternal('https://hslib.hs.ac.kr/lend_lend.mir')}
                className="w-full h-12 rounded-surface bg-accent text-on-accent text-[15px] font-bold inline-flex items-center justify-center gap-1.5"
              >
                <V2Icon name="ext" size={17} />
                도서관 대출/연장 웹 열기
              </button>
            </div>
          )}
        </SubScreen>
      )}

      {/* ================= 서브화면 4: 신청·조회 기간 ================= */}
      {screen === 'periods' && (
        <SubScreen title="신청·조회 기간" onBack={() => onScreenChange(null)}>
          {studentPeriods.length === 0 ? (
            <EmptyState icon="period" description="다가오는 종합정보 신청·조회 기간이 없어요." />
          ) : (
            <div className="mx-4 mt-1.5 divide-y divide-line border-t border-line">
              {studentPeriods.map(p => {
                const startMs = parseIsoMs(p.startDate);
                const dd = Number.isFinite(startMs) ? dayGap(startMs, nowMs) : Infinity;
                const soon = dd >= 0 && dd <= 7;
                return (
                  <div key={p.id} className="py-3 flex items-start gap-3">
                    <span
                      className={`mt-1.5 w-2.5 h-2.5 rounded-full shrink-0 ${
                        soon ? 'bg-soon' : 'ring-2 ring-inset ring-ink-3'
                      }`}
                    />
                    <div className="flex-1 min-w-0">
                      <b className="block text-[15px] font-semibold text-ink">{p.name}</b>
                      <span className="block text-[12px] text-ink-2 mt-0.5">
                        {p.startDate} ~ {p.endDate}
                        {p.group ? ` · ${p.group}` : ''}
                      </span>
                    </div>
                    {Number.isFinite(dd) && (
                      <Badge tone={soon ? 'soon' : 'line'}>
                        {dd <= 0 ? '진행 중' : `D-${dd}`}
                      </Badge>
                    )}
                  </div>
                );
              })}
            </div>
          )}
          <NoticeBanner tone="info" icon="info" className="mt-4">
            학부생 대상 종합정보 신청·조회 기간이에요. 캠퍼스 › 일정 달력에서도 함께 볼 수 있어요.
          </NoticeBanner>
        </SubScreen>
      )}

      {/* ================= 서브화면 5~10: 기존 검증된 학사 화면들 ================= */}
      {screen === 'check' && (
        <SubScreen
          title="학업 점검"
          onBack={() => onScreenChange('grades')}
          right={
            hideDefault ? (
              <button
                type="button"
                onClick={() => setRevealed(v => !v)}
                aria-label={isMasked ? '학업 점검 표시' : '학업 점검 가리기'}
                className="w-11 h-11 rounded-full inline-flex items-center justify-center text-ink active:bg-surface-2"
              >
                <V2Icon name={isMasked ? 'eye' : 'eyeOff'} size={20} />
              </button>
            ) : undefined
          }
        >
          <div>
            {isMasked ? (
              <div className="mx-4 mt-1.5 p-6 rounded-card bg-surface text-center space-y-3">
                <p className="text-[15px] font-bold text-ink">학업 점검이 가려져 있어요</p>
                <p className="text-[12.5px] text-ink-2">
                  학사경고·재수강·전과·조기졸업 기준을 보려면 가림을 해제해 주세요. 화면을 나가면 다시 가려져요.
                </p>
                <button
                  type="button"
                  onClick={() => setRevealed(true)}
                  className="px-4 h-10 rounded-surface bg-accent text-on-accent text-[13.5px] font-bold"
                >
                  잠시 보기
                </button>
              </div>
            ) : academic ? (
              <StudyCheckScreen
                data={academic}
                studentNo={profile.studentNo}
                schedule={activeSchedule}
                onOpenSchedule={onOpenSchedule}
                onOpenRule={openRuleTopic}
              />
            ) : (
              <EmptyState icon="shield" description="학사 정보를 먼저 불러와 주세요." action={{ label: '불러오기', onClick: onRefreshAcademic }} />
            )}
          </div>
        </SubScreen>
      )}
      {screen === 'multiMajor' && (
        <SubScreen title="다전공" onBack={() => onScreenChange(null)}>
          <div>
            {academic ? (
              <MultiMajorScreen
                data={academic}
                studentNo={profile.studentNo}
                schedule={activeSchedule}
                onOpenSchedule={onOpenSchedule}
                onOpenRule={openRuleTopic}
              />
            ) : (
              <EmptyState icon="branch" description="학사 정보를 먼저 불러와 주세요." action={{ label: '불러오기', onClick: onRefreshAcademic }} />
            )}
          </div>
        </SubScreen>
      )}
      {screen === 'record' && (
        <SubScreen title="학적변동" onBack={() => onScreenChange(null)}>
          <div>
            {academic ? (
              <RecordScreen
                data={academic}
                studentNo={profile.studentNo}
                schedule={activeSchedule}
                onOpenSchedule={onOpenSchedule}
                onOpenRule={openRuleTopic}
              />
            ) : (
              <EmptyState icon="swap" description="학사 정보를 먼저 불러와 주세요." action={{ label: '불러오기', onClick: onRefreshAcademic }} />
            )}
          </div>
        </SubScreen>
      )}
      {screen === 'tuition' && (
        <SubScreen title="등록금" onBack={() => onScreenChange(null)}>
          <div>
            {academic ? (
              <TuitionScreen
                data={academic}
                studentNo={profile.studentNo}
                schedule={activeSchedule}
                onOpenSchedule={onOpenSchedule}
                onOpenRule={openRuleTopic}
              />
            ) : (
              <EmptyState icon="wallet" description="학사 정보를 먼저 불러와 주세요." action={{ label: '불러오기', onClick: onRefreshAcademic }} />
            )}
          </div>
        </SubScreen>
      )}
      {screen === 'scholarship' && (
        <SubScreen title="장학금" onBack={() => onScreenChange(null)}>
          <div>
            {academic ? (
              <ScholarshipScreen
                data={academic}
                studentNo={profile.studentNo}
                schedule={activeSchedule}
                onOpenSchedule={onOpenSchedule}
                onOpenRule={openRuleTopic}
              />
            ) : (
              <EmptyState icon="award" description="학사 정보를 먼저 불러와 주세요." action={{ label: '불러오기', onClick: onRefreshAcademic }} />
            )}
          </div>
        </SubScreen>
      )}
      {screen === 'rules' && (
        <SubScreen title="학사 규정" onBack={() => {
            setRuleFocus(null);
            setRuleFrom(null);
            onScreenChange(ruleFrom);
          }}>
          <RulesScreen focus={ruleFocus} />
        </SubScreen>
      )}
    </div>
  );
};

/* ============================================================================
   CourseLinkSubScreen — SQLite us_course_link 수동 매칭 관리
   ============================================================================ */
export const CourseLinkSubScreen: React.FC<{
  timetableSubjects: string[];
  courses: Course[];
  links: Record<string, string>; // subjectNm → course_id
  onSetLink: (subjectNm: string, courseId: string | null) => void;
  onBack: () => void;
}> = ({ timetableSubjects, courses, links, onSetLink, onBack }) => (
  <SubScreen title="과목 수동 연결" onBack={onBack}>
    <NoticeBanner tone="info" icon="link" className="mt-2">
      시간표 과목명과 LMS 과목명이 달라 자동으로 이어지지 않을 때 직접 연결해 둘 수 있어요. 연결 정보는 이 기기 DB에 영구 보관돼요.
    </NoticeBanner>
    {timetableSubjects.length === 0 ? (
      <EmptyState icon="link" description="시간표를 먼저 불러오면 과목을 연결할 수 있어요." />
    ) : (
      <div className="mx-4 mt-4 rounded-surface bg-surface overflow-hidden divide-y divide-line">
        {timetableSubjects.map(subj => (
          <div key={subj} className="px-4 py-3 flex items-center gap-3">
            <span className="flex-1 min-w-0 text-[14.5px] font-medium text-ink truncate">{subj}</span>
            <select
              aria-label={`${subj} LMS 과목 연결`}
              value={links[subj] || ''}
              onChange={e => onSetLink(subj, e.target.value || null)}
              className="max-w-[170px] h-9 px-2.5 rounded-[8px] bg-bg border border-line text-[12.5px] text-ink"
            >
              <option value="">자동 매칭</option>
              {courses.map(c => (
                <option key={c.course_id} value={c.course_id}>
                  {c.course_nm}
                </option>
              ))}
            </select>
          </div>
        ))}
      </div>
    )}
  </SubScreen>
);
