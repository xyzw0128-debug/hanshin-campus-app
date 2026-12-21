import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Banknote, ChartNoAxesColumn, ChevronRight, ExternalLink, Eye, EyeOff, GraduationCap, HandCoins, IdCard, Layers, ListChecks, RefreshCw, Search, Settings } from 'lucide-react';
import { AcademicData } from '../types';
import { openExternal } from '../services/appShell';
import { Card, Section } from './ui';
import { HeaderIconButton, HeaderTabs, HeaderTitleRow } from './TabHeader';
import { checkAcademicWarnings, findRetakeCandidates } from '../utils/gradeChecks';
import { buildStudentContext, reviewGraduation } from '../utils/graduationCheck';
import type { AcademicSub } from '../utils/navHistory';

/** 학사 정보를 불러온 적이 있는지 (성적·졸업 진단·시간표 중 하나라도) */
export const hasAcademicData = (academicData?: AcademicData | null): academicData is AcademicData =>
  !!academicData &&
  (!!academicData.gradeSummary || !!academicData.graduation || (academicData.timetable || []).length > 0);

type AcademicScreen = Exclude<AcademicSub, 'hub' | 'schedule'>;

/** 학사 하위 화면 이름 (허브 목록 순서, docs/ia-redesign.md 2.2) */
export const ACADEMIC_SCREENS: Array<{ id: AcademicScreen; label: string }> = [
  { id: 'grades', label: '성적' },
  { id: 'check', label: '학업 점검' },
  { id: 'graduation', label: '졸업 진단' },
  { id: 'multiMajor', label: '다전공' },
  { id: 'record', label: '학적·휴복학' },
  { id: 'tuition', label: '등록금' },
  { id: 'scholarship', label: '장학금' },
  { id: 'rules', label: '학사 규정' },
];

const SCREEN_ICONS: Partial<Record<AcademicScreen, React.ComponentType<{ className?: string }>>> = {
  grades: ChartNoAxesColumn,
  check: ListChecks,
  graduation: GraduationCap,
  multiMajor: Layers,
  record: IdCard,
  tuition: Banknote,
  scholarship: HandCoins,
};

/** 길게 누르면 잠깐 보여 주는 동안의 시간 */
const PEEK_MS = 3000;

/** 가려진 값 */
const Masked: React.FC<{ hidden: boolean; children: React.ReactNode }> = ({ hidden, children }) =>
  hidden ? (
    <span aria-label="가려진 값, 칸을 길게 눌러 보기" className="tracking-widest">
      •••
    </span>
  ) : (
    <>{children}</>
  );

/** 가려 둔 칸: 칸 어디든 길게 누르면 그 칸의 값만 3초 보여 줌. 누르면 이동하는 칸은 onClick을 넘김 */
const PeekBox: React.FC<{ hidden: boolean; className: string; onClick?: () => void; children: (masked: boolean) => React.ReactNode }> = ({
  hidden,
  className,
  onClick,
  children,
}) => {
  const [peek, setPeek] = useState(false);
  const pressTimer = useRef<ReturnType<typeof setTimeout>>();
  const peekTimer = useRef<ReturnType<typeof setTimeout>>();
  const startPos = useRef({ x: 0, y: 0 });
  useEffect(
    () => () => {
      clearTimeout(pressTimer.current);
      clearTimeout(peekTimer.current);
    },
    []
  );
  useEffect(() => {
    if (!hidden) setPeek(false);
  }, [hidden]);
  // 앱을 벗어나면 엿보던 값도 바로 가림
  useEffect(() => {
    const onVis = () => document.hidden && setPeek(false);
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, []);
  const start = (e: React.PointerEvent) => {
    startPos.current = { x: e.clientX, y: e.clientY };
    clearTimeout(pressTimer.current);
    pressTimer.current = setTimeout(() => {
      setPeek(true);
      clearTimeout(peekTimer.current);
      peekTimer.current = setTimeout(() => setPeek(false), PEEK_MS);
      // 길게 누른 뒤 손을 떼며 생기는 클릭으로 화면이 넘어가지 않게, 손을 뗀 직후의 클릭 한 번만 막음
      const swallow = (ev: Event) => {
        ev.stopPropagation();
        ev.preventDefault();
      };
      window.addEventListener('click', swallow, { capture: true, once: true });
      const release = () => setTimeout(() => window.removeEventListener('click', swallow, { capture: true }), 100);
      window.addEventListener('pointerup', release, { once: true });
      window.addEventListener('pointercancel', release, { once: true });
    }, 450);
  };
  const cancel = () => clearTimeout(pressTimer.current);
  // 손가락이 조금 떨리는 정도로는 취소하지 않고, 눈에 띄게 움직이면(스크롤) 취소
  const move = (e: React.PointerEvent) => {
    if (Math.abs(e.clientX - startPos.current.x) > 10 || Math.abs(e.clientY - startPos.current.y) > 10) cancel();
  };
  const Tag = onClick ? 'button' : 'div';
  const press = hidden
    ? { onPointerDown: start, onPointerMove: move, onPointerUp: cancel, onPointerCancel: cancel, onContextMenu: (e: React.MouseEvent) => e.preventDefault() }
    : {};
  return (
    <Tag onClick={onClick} {...press} className={`${className} ${hidden ? 'select-none' : ''}`}>
      {children(hidden && !peek)}
    </Tag>
  );
};

/** 학사 상단 바: 일정·내 학사면 제목 + 두 탭, 하위 화면이면 ‹ 화면 이름. 새로고침 · 가리기(눈) · 설정 */
export const AcademicHubHeader: React.FC<{
  screen: AcademicSub;
  onBack: () => void;
  academicData?: AcademicData;
  isLoading: boolean;
  onRefresh: () => void;
  hidden: boolean;
  /** 가리기 설정이 꺼져 있으면 눈 아이콘 없음 */
  canHide: boolean;
  onToggleHidden: () => void;
  onOpenSettings: () => void;
  onOpenSearch: () => void;
  onTabChange: (s: 'schedule' | 'hub') => void;
}> = ({ screen, onBack, onTabChange, academicData, isLoading, onRefresh, hidden, canHide, onToggleHidden, onOpenSettings, onOpenSearch }) => {
  const label = ACADEMIC_SCREENS.find(s => s.id === screen)?.label;
  const buttons = (
    <>
      <HeaderIconButton label={screen === 'schedule' ? '일정 새로고침' : '학사 새로고침'} onClick={onRefresh} disabled={isLoading}>
        <RefreshCw className={`w-5 h-5 ${isLoading ? 'animate-spin' : ''}`} />
      </HeaderIconButton>
      {canHide && screen !== 'schedule' && (
        <HeaderIconButton label={hidden ? '학사 정보 보기' : '학사 정보 가리기'} onClick={onToggleHidden} active={!hidden}>
          {hidden ? <EyeOff className="w-5 h-5" /> : <Eye className="w-5 h-5" />}
        </HeaderIconButton>
      )}
      <HeaderIconButton label="통합 검색" onClick={onOpenSearch}>
        <Search className="w-5 h-5" />
      </HeaderIconButton>
      <HeaderIconButton label="설정" onClick={onOpenSettings}>
        <Settings className="w-5 h-5" />
      </HeaderIconButton>
    </>
  );
  if (label) {
    return (
      <div className="flex items-center gap-1 min-h-14 py-1 -ml-4">
        <button onClick={onBack} aria-label="학사 목록으로" className="w-12 h-12 flex items-center justify-center text-on-surface">
          <ArrowLeft className="w-6 h-6" />
        </button>
        <h1 className="flex-1 min-w-0 text-title-l text-on-surface truncate">{label}</h1>
        <div className="flex items-center -mr-1.5">{buttons}</div>
      </div>
    );
  }
  return (
    <>
    <HeaderTitleRow
      title={
        screen === 'schedule' ? (
          <>
            학사 <span className="text-body-m font-medium text-on-surface-muted tracking-normal">오늘 {new Date().getMonth() + 1}월 {new Date().getDate()}일</span>
          </>
        ) : (
          '학사'
        )
      }
    >
      {buttons}
    </HeaderTitleRow>
      <HeaderTabs
        tabs={[
          { id: 'schedule' as const, label: '일정' },
          { id: 'hub' as const, label: '내 학사' },
        ]}
        active={screen === 'schedule' ? 'schedule' : 'hub'}
        onChange={onTabChange}
      />
    </>
  );
};

interface CheckLine {
  text: React.ReactNode;
  to: AcademicScreen;
  danger?: boolean;
}

/** 학사 허브: 점검 요약 카드(해당될 때만) + 하위 화면 목록(한 줄 요약값) */
export const AcademicHub: React.FC<{
  academicData?: AcademicData;
  studentNo?: string;
  hidden: boolean;
  isLoading: boolean;
  onRefresh: () => void;
  onOpen: (screen: AcademicScreen) => void;
  /** 가린 값 모두 보기 */
  onReveal: () => void;
  /** 진행 중인 일정 제목 (학적·다전공 관련 신청 기간을 요약 카드에 띄움) */
  ongoingTitles?: string[];
}> = ({ academicData, studentNo, hidden, isLoading, onRefresh, onOpen, onReveal, ongoingTitles = [] }) => {
  const grades = academicData?.gradeSummary;
  const record = academicData?.studentRecord;

  const review = useMemo(
    () => reviewGraduation(academicData?.graduation, grades, record, buildStudentContext(studentNo, record)),
    [academicData?.graduation, grades, record, studentNo]
  );
  // 성적으로 취득학점을 계산하지 못했으면(성적 조회 실패 등) 학점 수치를 믿을 수 없어 보여 주지 않음
  const total = review?.creditsComputed ? review.credits.find(c => c.key === 'total') : undefined;
  const missing = review?.creditsComputed ? review.missingCourses.length : 0;
  const { registered, left, neededPerSemester } = review?.semesters || { registered: null, left: null, neededPerSemester: null };
  const retake = useMemo(() => findRetakeCandidates(grades).length, [grades]);

  const lines: CheckLine[] = [];
  // 학사경고·재수강은 줄이 있다는 것만으로도 민감 정보라 가리기 중에는 줄 자체를 빼고, 펼쳤을 때만 보여 줌
  if (!hidden) {
    const warn = checkAcademicWarnings(grades);
    if (warn.consecutive > 0) {
      lines.push({
        to: 'check',
        danger: true,
        text: warn.dismissalRisk ? '학사경고 받음, 다음 학기에 또 받으면 제적' : `학사경고 받음 (연속 ${warn.consecutive}회)`,
      });
    }
    if (retake > 0) lines.push({ to: 'check', text: `재수강할 수 있는 과목 ${retake}개` });
    const short = review?.creditsComputed ? review.credits.filter(c => c.key !== 'total' && c.remaining > 0) : [];
    if (total && total.remaining <= 0 && short.length > 0) lines.push({ to: 'graduation', text: `${short.map(c => c.label).join(', ')} 학점 부족` });
    if (missing > 0) lines.push({ to: 'graduation', text: `졸업 필수 ${missing}개 남음` });
  }
  // 학적·다전공과 관련된 신청 기간만 (신청 기간 자체는 민감 정보가 아님)
  const periodOf = (re: RegExp) => ongoingTitles.some(t => re.test(t));
  if (periodOf(/휴학|복학/)) lines.push({ to: 'record', text: '휴학, 복학 신청 기간이에요' });
  if (periodOf(/복수전공|부전공|다전공|융합전공|연계전공/)) lines.push({ to: 'multiMajor', text: '다전공 신청 기간이에요' });

  const values: Partial<Record<AcademicScreen, string>> = {
    grades: grades ? `누적 평점 ${grades.totalGpa.toFixed(2)}` : undefined,
    check: grades ? (retake > 0 ? `재수강 가능 ${retake}과목` : '재수강할 과목 없음') : undefined,
    graduation: academicData?.graduation && review?.creditsComputed ? `${academicData.graduation.completionPercent}% 채움` : undefined,
    record: record?.status || undefined,
    scholarship: academicData?.scholarships?.length ? `받은 내역 ${academicData.scholarships.length}건` : undefined,
  };

  if (!hasAcademicData(academicData)) {
    return (
      <div className="space-y-3.5">
      <div className="p-6 bg-surface-container border border-outline-variant rounded-2xl text-center space-y-3.5">
        <div>
          <h3 className="text-sm font-bold text-on-surface">학사 정보</h3>
          <p className="text-xs text-on-surface-muted mt-1 leading-relaxed">
            종합정보시스템에서 성적·졸업 진단을 불러옵니다. 처음에는 몇 초 걸려요.
          </p>
        </div>
        <button
          onClick={onRefresh}
          disabled={isLoading}
          className="w-full py-3.5 bg-primary text-on-primary font-bold text-xs rounded-xl disabled:opacity-50 flex items-center justify-center gap-2"
        >
          <RefreshCw className={`w-4 h-4 ${isLoading ? 'animate-spin' : ''}`} />
          {isLoading ? '처음 불러오는 중이에요 (몇 초 걸려요)' : '학사 정보 불러오기'}
        </button>
      </div>
      {/* 학사 규정은 앱 안 고정 데이터라 불러오기 전에도 볼 수 있음 */}
      <button
        onClick={() => onOpen('rules')}
        className="w-full flex items-center gap-3 px-4 py-3.5 bg-surface-container rounded-2xl border border-outline-variant text-left"
      >
        <span className="flex-1 text-sm font-bold text-on-surface">학사 규정</span>
        <ChevronRight className="w-4 h-4 text-on-surface-muted" />
      </button>
      </div>
    );
  }

  const row = 'w-full min-h-[56px] px-4 py-2.5 flex items-center gap-3 text-left';
  return (
    <div className="space-y-3">
      {total && (
        <PeekBox hidden={hidden} className="p-4 bg-surface-container border border-outline-variant rounded-card">
          {masked => (
            <>
          <p className="text-body-m text-on-surface-muted">졸업까지</p>
          <p className="text-[36px] leading-[44px] font-bold tracking-[-0.03em] text-primary">
            <Masked hidden={masked}>{total.remaining > 0 ? `${total.remaining}학점` : '다 채웠어요'}</Masked>
          </p>
          {hidden ? (
            <p className="text-body-m text-on-surface-muted break-keep">가려 뒀어요. 이 칸을 길게 누르면 3초만 보여요.</p>
          ) : (
            <>
              <p className="text-body-m text-on-surface-muted break-keep">
                {total.required}학점 중 {total.acquired}학점을 채웠어요.{registered ? ` ${registered}학기를 마쳤어요.` : ''}
              </p>
              {registered !== null && left !== null && registered <= 8 && (
                <div role="img" aria-label={`8학기 중 ${registered}학기를 마쳤어요`} className="mt-4 mb-1 grid grid-cols-8 gap-1 text-center text-label-m text-on-surface-muted">
                  {[1, 2, 3, 4, 5, 6, 7, 8].map(n => (
                    <span key={n} className={n <= registered ? 'text-on-surface' : ''}>
                      <i className={`block h-2.5 mb-1 ${n <= registered ? 'bg-primary' : 'bg-surface-container-high'}`} />
                      {n}
                    </span>
                  ))}
                </div>
              )}
              {!!left && !!neededPerSemester && total.remaining > 0 && (
                <p className="text-body-m text-on-surface-muted break-keep">
                  남은 {left}학기에 {Math.ceil(neededPerSemester)}학점쯤씩 들으면 돼요.
                </p>
              )}
            </>
          )}
            </>
          )}
        </PeekBox>
      )}
      {hidden && (
        <button onClick={onReveal} className="w-full min-h-[52px] rounded-control bg-primary text-on-primary text-body-l font-bold">
          모두 보기
        </button>
      )}
      {lines.length > 0 && (
        <Section title="확인할 것">
          <Card>
            {lines.map((l, i) => (
              <button key={i} onClick={() => onOpen(l.to)} className={row}>
                <span className={`flex-1 text-body-l font-semibold break-keep ${l.danger ? 'text-urgent' : 'text-on-surface'}`}>{l.text}</span>
                <ChevronRight className="w-[18px] h-[18px] text-on-surface-muted flex-none" />
              </button>
            ))}
          </Card>
        </Section>
      )}
      <Section title="내 정보">
        <Card>
          {ACADEMIC_SCREENS.filter(s => s.id !== 'rules').map(s => {
            const Icon = SCREEN_ICONS[s.id];
            return (
              <PeekBox key={s.id} hidden={hidden && !!values[s.id]} onClick={() => onOpen(s.id)} className={row}>
                {masked => (
                  <>
                {Icon && <Icon className="w-[22px] h-[22px] text-primary flex-none" />}
                <span className="flex-1 min-w-0">
                  <span className="block text-body-l font-semibold text-on-surface">{s.label}</span>
                  {values[s.id] && (
                    <span className="block text-body-m text-on-surface-muted">
                      <Masked hidden={masked}>{values[s.id]}</Masked>
                    </span>
                  )}
                </span>
                <ChevronRight className="w-[18px] h-[18px] text-on-surface-muted flex-none" />
                  </>
                )}
              </PeekBox>
            );
          })}
        </Card>
      </Section>
      <Section title="안내">
        <Card>
          <button onClick={() => onOpen('rules')} className={row}>
            <span className="flex-1 text-body-l font-semibold text-on-surface">학사 규정</span>
            <ChevronRight className="w-[18px] h-[18px] text-on-surface-muted" />
          </button>
          <button onClick={() => openExternal('https://hsctis.hs.ac.kr/')} className={row}>
            <span className="flex-1 text-body-l font-semibold text-on-surface">종합정보시스템</span>
            <ExternalLink className="w-[18px] h-[18px] text-on-surface-muted" />
          </button>
        </Card>
      </Section>
      <p className="px-1 text-body-s text-on-surface-muted">종합정보시스템에서 {academicData.lastUpdated || '-'}에 받은 거예요</p>
    </div>
  );
};
