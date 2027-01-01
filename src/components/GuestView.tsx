import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { SourceGroup } from '../data/schoolSources';
import { openExternal } from '../services/appShell';
import { useBackHandler } from '../services/backNav';
import { refreshPhonebook } from '../services/phonebookStore';
import { launchCampusApp } from '../utils/campusLauncher';
import {
  buildScheduleItems,
  nearestScheduleHint,
  SCHEDULE_CATEGORY_COLOR,
  scheduleCategoryLabel,
  scheduleCategoryOf,
  upcomingForHome,
  type ScheduleItem,
} from '../utils/schedule';
import { schoolDate } from '../utils/schoolRead';
import type { CampusSeg, V2Tab } from '../utils/v2Nav';
import { useNow } from '../hooks/useNow';
import type { HomepageData, HomepageNotice, PhonebookData, UserConfig } from '../types';
import { formatRange } from './NewsViews';
import { ScheduleCalendar } from './ScheduleCalendar';
import { dayGap } from './TodoAgenda';
import {
  Badge,
  BottomNav,
  EmptyState,
  HeaderIconButton,
  NoticeBanner,
  PageHeader,
  PhonebookPanel,
  SectionHeader,
  SectionLabel,
  SegmentedControl,
  SubScreen,
  ThemeFlipButton,
  V2Icon,
  dialPhoneNumber,
  loadCachedPhonebook,
  type V2IconName,
} from './v2';
import { Highlight } from './v2/Highlight';
import { GROUP_TAG_TONE, HomeNewsRow } from './v2/HomeRows';
import { newsWhen, SchoolNewsPanel, useSchoolNews } from './v2/SchoolNewsPanel';
import { SourcesScreen } from './v2/SourcesScreen';
import { AppVersionGroup } from './AppInfoView';
import { NavRow, ThemePicker } from './settingsUi';

const DOW = ['일', '월', '화', '수', '목', '금', '토'];
const LOCKED_TABS: ReadonlySet<V2Tab> = new Set(['learn', 'class']);

const QUICK_LINKS: ReadonlyArray<{
  id: 'attendance' | 'library' | 'homepage' | 'lms' | 'portal';
  label: string;
  name: string;
  kind: '앱' | '웹';
  desc: string;
  icon: V2IconName;
  url?: string;
}> = [
  { id: 'attendance', label: '전자출결', name: 'U-Check+', kind: '앱', desc: '대면 전자출결', icon: 'uchek' },
  { id: 'library', label: '도서관', name: '도서관 회원증', kind: '앱', desc: '도서관 모바일 회원증', icon: 'libcard' },
  { id: 'homepage', label: '홈페이지', name: '한신대 홈페이지', kind: '웹', desc: '학교 홈페이지', icon: 'globe', url: 'https://www.hs.ac.kr/' },
  { id: 'lms', label: 'LMS', name: 'LMS', kind: '웹', desc: 'LMS 웹', icon: 'lms', url: 'https://lms.hs.ac.kr/' },
  { id: 'portal', label: '종합정보', name: '종합정보시스템', kind: '웹', desc: '종합정보시스템 웹', icon: 'portal', url: 'https://hsctis.hs.ac.kr/' },
];

const LOGIN_SYSTEMS = {
  lms: {
    name: 'LMS',
    items: ['수강 과목과 미확인 소식', '과제·퀴즈 마감과 점수', '온라인 강의 진도와 출석 인정', '과목 공지', '강의 자료실'],
  },
  hsctis: {
    name: '종합정보시스템',
    items: ['주간 시간표', '채플 좌석', '성적·졸업 진단', '학적·등록금·장학금'],
  },
  ucheck: {
    name: '전자출결',
    items: ['과목별 출석·지각·결석 집계', '주차·차시별 출결 기록'],
  },
  eroom: {
    name: '이룸 비교과',
    items: ['신청 가능한 비교과 프로그램', '마일리지와 모집 정원'],
  },
} as const;

const GuestEmptyCard: React.FC<{
  icon: V2IconName;
  title: string;
  sub: string;
  systems: ReadonlyArray<keyof typeof LOGIN_SYSTEMS>;
  onLogin: () => void;
  onBrowseCampus?: () => void;
}> = ({ icon, title, sub, systems, onLogin, onBrowseCampus }) => (
  <div className="mx-4 mt-2 px-[18px] pt-5 pb-4 rounded-[16px] bg-surface flex flex-col items-center text-center gap-1.5">
    <span className="w-[52px] h-[52px] rounded-[16px] bg-accent-soft text-accent-ink grid place-items-center">
      <V2Icon name={icon} size={26} />
    </span>
    <b className="text-[18px] font-bold text-ink mt-1.5">{title}</b>
    <p className="text-[13.5px] leading-[20px] text-ink-2 max-w-[300px] mb-1.5">{sub}</p>
    <div className="w-full grid gap-2 mt-0.5">
      {systems.map(k => (
        <div key={k} className="text-left bg-bg rounded-card px-3.5 py-3">
          <span className="text-[12.5px] font-bold text-accent-ink">{LOGIN_SYSTEMS[k].name}에서 가져와요</span>
          <ul className="mt-1.5 grid gap-1">
            {LOGIN_SYSTEMS[k].items.map(it => (
              <li key={it} className="flex items-center gap-1.5 text-[13.5px] text-ink">
                <V2Icon name="check" size={14} className="text-ok" />
                <span>{it}</span>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
    <button
      type="button"
      onClick={onLogin}
      className="mt-3 w-full h-12 rounded-surface bg-accent text-on-accent text-[15px] font-bold inline-flex items-center justify-center gap-1.5 active:scale-[0.98] transition-transform"
    >
      <V2Icon name="login" size={18} />
      로그인하기
    </button>
    {onBrowseCampus && (
      <button
        type="button"
        onClick={onBrowseCampus}
        className="mt-1 min-h-10 px-3 text-[13px] font-semibold text-accent-ink inline-flex items-center gap-0.5"
      >
        <span>로그인 없이 캠퍼스 둘러보기</span>
        <V2Icon name="chev" size={14} />
      </button>
    )}
  </div>
);

/**
 * 로그인 전 게스트 5탭 화면 (v2.0 조합 시안 수정판 기준).
 * 공개 정보(학교 공지 · 공개 학사일정 · 교내 전화번호부 · 학사 규정 · 테마/앱 정보)만 제공하며
 * 로그인 필요 탭과 개인 데이터는 완전히 격리한다.
 */
export const GuestView: React.FC<{
  homepage?: HomepageData;
  config: UserConfig;
  isRead: (n: HomepageNotice) => boolean;
  isLoading: boolean;
  onRefresh: () => void;
  onLogin: () => void;
  onOpenSchedule: (i: ScheduleItem) => void;
  onOpenNotice: (n: HomepageNotice) => void;
  onOpenRules: () => void;
  onOpenAppInfo: () => void;
  onUpdateConfig: (patch: Partial<UserConfig>) => void;
  isDark: boolean;
  onToast: (msg: string) => void;
  children?: React.ReactNode;
}> = p => {
  const now = useNow();
  const nowMs = now.getTime();
  const [activeTab, setActiveTab] = useState<V2Tab>('today');
  const [campusSeg, setCampusSeg] = useState<CampusSeg>('news');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const [sources, setSources] = useState<{ focus?: SourceGroup } | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const setTheme = (themeMode: 'system' | 'light' | 'dark') => p.onUpdateConfig({ themeMode });
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQ, setSearchQ] = useState('');
  const [phonebook, setPhonebook] = useState<PhonebookData | null>(() => loadCachedPhonebook());

  // 탭 되돌리기는 늘 맨 아래에 둠. 검색·설정이 닫힐 때 다시 등록하면 그때 연 창보다 먼저 처리됨
  useBackHandler(activeTab !== 'today', () => setActiveTab('today'));
  useBackHandler(searchOpen, () => setSearchOpen(false));
  // 전화 탭을 열지 않았어도 검색되게 받아 둠 (받은 지 얼마 안 됐으면 저장된 것)
  useEffect(() => {
    if (!searchOpen) return;
    let alive = true;
    refreshPhonebook()
      .then(d => alive && setPhonebook(d))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [searchOpen]);
  useEffect(() => {
    scrollRef.current?.scrollTo(0, 0);
  }, [activeTab, campusSeg]);

  const handleQuick = (q: (typeof QUICK_LINKS)[number]) => {
    if (q.url) {
      openExternal(q.url);
    } else {
      launchCampusApp(q.id as 'attendance' | 'library').catch(e =>
        console.warn('Campus app launch failed', e),
      );
    }
  };

  const news = useSchoolNews(p.homepage, p.config);
  const newsUnread = news.filter(n => !p.isRead(n)).length;

  const publicSchedules = useMemo(() => buildScheduleItems(p.homepage, undefined), [p.homepage]);
  const upcomingPublicSchedules = useMemo(() => {
    return upcomingForHome(publicSchedules, nowMs, 365);
  }, [publicSchedules, nowMs]);

  const searchResults = useMemo(() => {
    const q = searchQ.trim().toLowerCase();
    if (!q) return { notices: [], schedules: [], phones: [] };
    const notices = news
      .filter(n => n.title.toLowerCase().includes(q) || n.sourceName.toLowerCase().includes(q))
      .slice(0, 12);
    const schedules = publicSchedules
      .filter(s => s.title.toLowerCase().includes(q) || scheduleCategoryLabel(scheduleCategoryOf(s)).toLowerCase().includes(q))
      .slice(0, 8);
    const phones = (phonebook?.entries || [])
      .filter(
        e =>
          e.dept.toLowerCase().includes(q) ||
          e.subDept.toLowerCase().includes(q) ||
          e.name.toLowerCase().includes(q) ||
          e.phone.toLowerCase().includes(q),
      )
      .slice(0, 12);
    return { notices, schedules, phones };
  }, [searchQ, news, publicSchedules, phonebook]);

  const dateTitle = `${now.getMonth() + 1}월 ${now.getDate()}일 ${DOW[now.getDay()]}요일`;
  const emptyHint = p.isLoading
    ? '불러오는 중이에요.'
    : '아직 불러오지 못했어요. 새로고침을 눌러 주세요.';

  const goCampus = (seg: CampusSeg = 'news') => {
    setCampusSeg(seg);
    setActiveTab('campus');
  };

  return (
    <div className="app-frame flex flex-col h-screen bg-bg text-ink overflow-hidden relative">
      <div
        ref={scrollRef}
        onScroll={e => setScrolled(e.currentTarget.scrollTop > 4)}
        className="page-col flex-1 overflow-y-auto overflow-x-hidden no-scrollbar pb-7"
      >
        {/* ================= 오늘 (게스트) ================= */}
        {activeTab === 'today' && (
          <div className="v2-view-in">
            <PageHeader
              guest
              scrolled={scrolled}
              left={
                <div className="flex flex-col min-w-0">
                  <b className="text-[19px] leading-6 font-bold tracking-[-0.01em] truncate">
                    {dateTitle}
                  </b>
                  <span className="text-[12px] leading-4 text-ink-2 truncate">{nearestScheduleHint(publicSchedules, nowMs) || '로그인 전 · 학교 소식과 일정'}</span>
                </div>
              }
              onSearchClick={() => setSearchOpen(true)}
              onLoginClick={p.onLogin}
            />

            <div className="wide:grid wide:grid-cols-2 wide:items-start">
            <div>
            {/* 게스트 히어로 */}
            <div className="mx-4 mt-1.5 p-3.5 rounded-card bg-surface grid grid-cols-[auto_1fr] gap-3 items-start">
              <span className="w-[38px] h-[38px] rounded-card bg-accent-soft text-accent-ink grid place-items-center">
                <V2Icon name="tabToday" size={20} />
              </span>
              <div className="min-w-0">
                <b className="block text-[16px] leading-[22px] font-bold">
                  로그인하면 오늘 수업과 마감이 여기 보여요
                </b>
                <span className="block text-[13px] leading-[18px] text-ink-2 mt-0.5">
                  지금 수업, 남은 시간, 다음 강의실과 채플 좌석까지 한눈에 볼 수 있어요.
                </span>
              </div>
              <button
                type="button"
                onClick={p.onLogin}
                className="col-span-2 h-12 rounded-surface bg-accent text-on-accent text-[15px] font-bold inline-flex items-center justify-center gap-1.5 active:scale-[0.98] transition-transform"
              >
                <V2Icon name="login" size={18} />
                로그인하기
              </button>
            </div>

            {/* 5구 빠른 이동 */}
            <div className="grid grid-cols-5 gap-0.5 px-2 pt-3 pb-1" role="group" aria-label="빠른 이동">
              {QUICK_LINKS.map(q => (
                <button
                  key={q.id}
                  type="button"
                  onClick={() => handleQuick(q)}
                  aria-label={`${q.name} ${q.kind} 열기`}
                  className="flex flex-col items-center gap-1.5 py-1.5 rounded-surface text-[11px] font-medium text-ink-2 active:scale-95 active:bg-surface transition-transform"
                >
                  <span className="relative w-11 h-11 rounded-[13px] bg-surface text-accent-ink grid place-items-center">
                    <V2Icon name={q.icon} size={23} />
                    {q.kind === '웹' && (
                      <span className="absolute -right-0.5 -bottom-0.5 w-[15px] h-[15px] rounded-full bg-bg text-ink-3 grid place-items-center">
                        <V2Icon name="ext" size={10} />
                      </span>
                    )}
                  </span>
                  <span>{q.label}</span>
                </button>
              ))}
            </div>

            {/* 펼친 목록: 학교 소식 */}
            <section className="px-4 pt-4 pb-1 mt-3 border-t-[8px] border-surface" aria-label="학교 소식">
              <SectionHeader
                title="학교 소식"
                icon="notice"
                count={newsUnread || undefined}
                action={{ label: '전체', onClick: () => goCampus('news') }}
              />
              {news.length > 0 ? (
                news.slice(0, 4).map(n => (
                  <HomeNewsRow
                    key={`${n.boardId}_${n.artclNo}`}
                    tag={n.sourceName}
                    tone={GROUP_TAG_TONE[n.group]}
                    title={n.title}
                    meta={['학교 소식', newsWhen(schoolDate(n), nowMs)].filter(Boolean).join(' · ')}
                    unread={!p.isRead(n)}
                    onClick={() => p.onOpenNotice(n)}
                  />
                ))
              ) : (
                <div className="py-6 text-center text-[13px] text-ink-3">{emptyHint}</div>
              )}
            </section>

            </div>

            {/* 펼친 목록: 다가오는 학사일정 */}
            <section className="px-4 pt-4 pb-3 mt-2.5 border-t-[8px] border-surface wide:mt-0 wide:pt-1.5 wide:border-t-0" aria-label="다가오는 학사일정">
              <SectionHeader
                title="다가오는 학사일정"
                icon="cal"
                action={{ label: '달력', onClick: () => goCampus('schedule') }}
              />
              {upcomingPublicSchedules.length > 0 ? (
                upcomingPublicSchedules.map(ev => {
                  const cat = scheduleCategoryOf(ev);
                  const [y, m, d] = ev.startDate.split('-').map(Number);
                  const dd = dayGap(new Date(y, m - 1, d).getTime(), nowMs);
                  return (
                    <HomeNewsRow
                      key={ev.id}
                      tag={scheduleCategoryLabel(cat)}
                      tagColor={SCHEDULE_CATEGORY_COLOR[cat]}
                      title={ev.title}
                      meta={`${formatRange(ev)} · ${dd <= 0 ? '진행 중' : `D-${dd}`}`}
                      onClick={() => p.onOpenSchedule(ev)}
                    />
                  );
                })
              ) : (
                <div className="py-6 text-center text-[13px] text-ink-3">{emptyHint}</div>
              )}
            </section>
            </div>
          </div>
        )}

        {/* ================= 학습 (게스트) ================= */}
        {activeTab === 'learn' && (
          <div className="v2-view-in">
            <PageHeader
              guest
              scrolled={scrolled}
              left={<h1 className="text-display text-ink">학습</h1>}
              onSearchClick={() => setSearchOpen(true)}
              onLoginClick={p.onLogin}
            />
            <GuestEmptyCard
              icon="book"
              title="로그인하면 과제와 강의가 여기 모여요"
              sub="포털 아이디로 한 번 로그인하면 LMS가 연결되고, 마감이 가까운 순서로 정리해 드려요."
              systems={['lms']}
              onLogin={p.onLogin}
              onBrowseCampus={() => goCampus('news')}
            />
          </div>
        )}

        {/* ================= 수업 (게스트) ================= */}
        {activeTab === 'class' && (
          <div className="v2-view-in">
            <PageHeader
              guest
              scrolled={scrolled}
              left={<h1 className="text-display text-ink">수업</h1>}
              onSearchClick={() => setSearchOpen(true)}
              onLoginClick={p.onLogin}
            />
            <GuestEmptyCard
              icon="tabClass"
              title="로그인하면 내 시간표가 열려요"
              sub="주간 시간표와 채플 좌석은 종합정보시스템에서, 출결은 전자출결에서 가져와요."
              systems={['hsctis', 'ucheck']}
              onLogin={p.onLogin}
              onBrowseCampus={() => goCampus('news')}
            />
          </div>
        )}

        {/* ================= 캠퍼스 (게스트: 소식 · 일정 · 비교과 · 전화) ================= */}
        {activeTab === 'campus' && (
          <div className="v2-view-in">
            <PageHeader
              guest
              scrolled={scrolled}
              left={<h1 className="text-display text-ink">캠퍼스</h1>}
              leading={
                campusSeg !== 'phonebook' && campusSeg !== 'nonsubject' ? (
                  <button
                    type="button"
                    onClick={p.onRefresh}
                    disabled={p.isLoading}
                    aria-label="새로고침"
                    className="w-11 h-11 rounded-full inline-flex items-center justify-center text-ink active:bg-surface-2 disabled:opacity-50"
                  >
                    <V2Icon name="sync" size={20} className={p.isLoading ? 'animate-spin text-accent' : ''} />
                  </button>
                ) : undefined
              }
              onSearchClick={() => setSearchOpen(true)}
              onLoginClick={p.onLogin}
            />

            <SegmentedControl<CampusSeg>
              ariaLabel="캠퍼스 보기"
              value={campusSeg}
              onChange={setCampusSeg}
              options={[
                { id: 'news', label: '소식' },
                { id: 'schedule', label: '일정' },
                { id: 'nonsubject', label: '비교과' },
                { id: 'phonebook', label: '전화' },
              ]}
            />

            {campusSeg === 'news' && (
              <SchoolNewsPanel
                guest
                homepage={p.homepage}
                config={p.config}
                isRead={p.isRead}
                onOpen={p.onOpenNotice}
                onOpenSources={focus => setSources({ focus })}
                emptyHint={emptyHint}
                emptyAction={{ label: '새로고침', onClick: p.onRefresh }}
              />
            )}

            {campusSeg === 'schedule' && (
              <>
                <NoticeBanner icon="info" className="mb-1">
                  수강철회·휴학 신청 같은 <b className="text-ink font-semibold">종합정보 신청·조회 기간</b>은 로그인하면 이 달력에 함께 보여요.
                </NoticeBanner>
                <ScheduleCalendar items={publicSchedules} onOpen={p.onOpenSchedule} emptyHint={emptyHint} />
              </>
            )}

            {campusSeg === 'nonsubject' && (
              <GuestEmptyCard
                icon="leaf"
                title="로그인하면 비교과 프로그램이 보여요"
                sub="이룸 계정으로 신청 가능한 프로그램과 내 누적 마일리지를 가져와요. 소식·학사일정·전화번호는 로그인 없이 볼 수 있어요."
                systems={['eroom']}
                onLogin={p.onLogin}
              />
            )}

            {campusSeg === 'phonebook' && <PhonebookPanel onDataLoaded={setPhonebook} />}
          </div>
        )}

        {/* ================= 나 (게스트) ================= */}
        {activeTab === 'me' && (
          <div className="v2-view-in">
            <PageHeader
              guest
              scrolled={scrolled}
              left={<h1 className="text-display text-ink">나</h1>}
              leading={<ThemeFlipButton isDark={p.isDark} onThemeModeChange={setTheme} />}
              trailing={<HeaderIconButton icon="gear" label="설정" onClick={() => setSettingsOpen(true)} />}
            />

            <div className="wide:grid wide:grid-cols-2 wide:items-start">
            <div>
            <div className="mx-4 mt-1 px-[18px] pt-5 pb-4 rounded-[16px] bg-surface flex flex-col items-center text-center gap-1.5">
              <span className="w-[52px] h-[52px] rounded-[16px] bg-accent-soft text-accent-ink grid place-items-center">
                <V2Icon name="person" size={26} />
              </span>
              <b className="text-[18px] font-bold text-ink mt-1">로그인하면 내 학사 정보가 보여요</b>
              <p className="text-[13.5px] leading-[20px] text-ink-2 max-w-[300px] mb-2">
                학적 요약, 성적과 졸업 진단, 등록금·장학금 내역을 한곳에서 볼 수 있어요.
              </p>
              <button
                type="button"
                onClick={p.onLogin}
                className="w-full h-12 rounded-surface bg-accent text-on-accent text-[15px] font-bold inline-flex items-center justify-center gap-1.5 active:scale-[0.98] transition-transform"
              >
                <V2Icon name="login" size={18} />
                로그인하기
              </button>
            </div>

            <SectionLabel>로그인 없이 볼 수 있어요</SectionLabel>
            <div className="mx-4 rounded-surface bg-surface overflow-hidden divide-y divide-line">
              <button
                type="button"
                onClick={p.onOpenRules}
                className="w-full px-4 py-3 min-h-[54px] flex items-center gap-3 text-left active:bg-surface-2"
              >
                <span className="w-8 h-8 rounded-[8px] bg-bg dark:bg-surface-2 text-ink-2 grid place-items-center shrink-0">
                  <V2Icon name="rules" size={18} />
                </span>
                <span className="flex-1 min-w-0">
                  <span className="block text-[15px] font-medium text-ink">학사 규정</span>
                  <span className="block text-[12px] text-ink-2">졸업·재수강·휴학 규정 요약</span>
                </span>
                <V2Icon name="chev" size={16} className="text-ink-3" />
              </button>

              <button
                type="button"
                onClick={() => goCampus('phonebook')}
                className="w-full px-4 py-3 min-h-[54px] flex items-center gap-3 text-left active:bg-surface-2"
              >
                <span className="w-8 h-8 rounded-[8px] bg-bg dark:bg-surface-2 text-ink-2 grid place-items-center shrink-0">
                  <V2Icon name="phone" size={18} />
                </span>
                <span className="flex-1 min-w-0">
                  <span className="block text-[15px] font-medium text-ink">교내 전화번호부</span>
                  <span className="block text-[12px] text-ink-2">학과 사무실·교무팀·장학팀·교수</span>
                </span>
                <V2Icon name="chev" size={16} className="text-ink-3" />
              </button>

              <button
                type="button"
                onClick={() => setSettingsOpen(true)}
                className="w-full px-4 py-3 min-h-[54px] flex items-center gap-3 text-left active:bg-surface-2"
              >
                <span className="w-8 h-8 rounded-[8px] bg-bg dark:bg-surface-2 text-ink-2 grid place-items-center shrink-0">
                  <V2Icon name="gear" size={18} />
                </span>
                <span className="flex-1 min-w-0">
                  <span className="block text-[15px] font-medium text-ink">설정</span>
                  <span className="block text-[12px] text-ink-2">화면 테마 · 앱 정보</span>
                </span>
                <V2Icon name="chev" size={16} className="text-ink-3" />
              </button>
            </div>

            </div>

            <div>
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

            <SectionLabel>로그인하면 열려요</SectionLabel>
            <div className="mx-4 rounded-surface bg-surface overflow-hidden divide-y divide-line">
              {(
                [
                  ['chart', '성적 조회', '평점·백분위·과목 성적'],
                  ['grad', '졸업 진단', '이수 학점·필수 요건'],
                  ['wallet', '등록금·장학금', '납부·감면·수혜 내역'],
                ] as const
              ).map(([icName, title, sub]) => (
                <button
                  key={title}
                  type="button"
                  onClick={p.onLogin}
                  className="w-full px-4 py-3 min-h-[54px] flex items-center gap-3 text-left active:bg-surface-2"
                >
                  <span className="w-8 h-8 rounded-[8px] bg-bg dark:bg-surface-2 text-ink-3 grid place-items-center shrink-0">
                    <V2Icon name={icName} size={18} />
                  </span>
                  <span className="flex-1 min-w-0">
                    <span className="block text-[15px] font-medium text-ink-2">{title}</span>
                    <span className="block text-[12px] text-ink-3">{sub}</span>
                  </span>
                  <span className="shrink-0 text-[11.5px] font-bold text-accent-ink bg-accent-soft px-2 py-0.5 rounded-full">
                    로그인 후
                  </span>
                </button>
              ))}
            </div>
            </div>
            </div>
          </div>
        )}
      </div>

      {/* 하단 5탭 */}
      <BottomNav
        activeTab={activeTab}
        onSelect={setActiveTab}
        lockedTabs={LOCKED_TABS}
      />

      {/* 게스트 설정 서브화면 */}
      {settingsOpen && (
        <SubScreen title="설정" onBack={() => setSettingsOpen(false)}>
          <SectionLabel className="!pt-2">화면 테마</SectionLabel>
          <ThemePicker value={p.config.themeMode || 'system'} onChange={setTheme} />

          <SectionLabel>앱 정보</SectionLabel>
          <AppVersionGroup>
            <NavRow title="앱 정보와 개인정보 안내" description="문의 · 오픈소스 라이선스" onClick={p.onOpenAppInfo} />
          </AppVersionGroup>

          <NoticeBanner tone="info" icon="info" className="mt-4">
            알림·과목 색·동기화·계정 설정은 로그인하면 열려요.
          </NoticeBanner>
          <div className="px-4 pt-3">
            <button
              type="button"
              onClick={() => {
                setSettingsOpen(false);
                p.onLogin();
              }}
              className="w-full h-12 rounded-surface bg-accent text-on-accent text-[15px] font-bold inline-flex items-center justify-center gap-1.5"
            >
              <V2Icon name="login" size={18} />
              로그인하기
            </button>
          </div>
        </SubScreen>
      )}

      {sources && (
        <SourcesScreen
          guest
          config={p.config}
          onUpdateConfig={p.onUpdateConfig}
          onBack={() => setSources(null)}
          onToast={p.onToast}
          focusGroup={sources.focus}
        />
      )}

      {/* 게스트 공개 통합 검색 오버레이 (학교 공지 · 공개 학사일정 · 전화번호부만) */}
      {searchOpen && (
        <div
          data-no-tab-swipe
          role="dialog"
          aria-modal="true"
          aria-label="공개 정보 검색"
          className="app-overlay fixed inset-0 z-40 bg-bg flex flex-col v2-view-in"
        >
          <div className="page-bar [--bar-l:12px] flex items-center gap-1 py-2 shrink-0">
            <label className="flex-1 flex items-center gap-2 h-11 px-3 rounded-surface bg-surface text-ink-3">
              <V2Icon name="search" size={18} />
              <input
                type="search"
                autoFocus
                value={searchQ}
                onChange={e => setSearchQ(e.target.value)}
                placeholder="학교 공지, 학사일정, 전화번호 검색"
                aria-label="공개 정보 검색어"
                className="flex-1 min-w-0 h-full bg-transparent border-0 outline-none text-[15px] text-ink placeholder:text-ink-3"
              />
            </label>
            <button
              type="button"
              onClick={() => setSearchOpen(false)}
              className="h-11 px-2.5 text-[15px] text-ink-2"
            >
              닫기
            </button>
          </div>

          <div className="page-col flex-1 overflow-y-auto no-scrollbar pb-8">
            {!searchQ.trim() ? (
              <div className="px-4 pt-2">
                <div className="text-[12px] font-semibold text-ink-2 mb-2">추천 검색어</div>
                <div className="flex flex-wrap gap-1.5 mb-4">
                  {['수강철회', '기말고사', '장학', '학생지원팀', '생활관', '도서관'].map(s => (
                    <button
                      key={s}
                      type="button"
                      onClick={() => setSearchQ(s)}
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
                      ['portal', '학교 공지'],
                      ['cal', '학사일정'],
                      ['phone', '전화번호부'],
                    ] as const
                  ).map(([icName, label]) => (
                    <Badge key={label} tone="line" icon={icName} className="h-[26px] px-2">
                      {label}
                    </Badge>
                  ))}
                </div>
                <p className="mt-2.5 text-[11px] leading-4 text-ink-3">
                  로그인 전에는 학교 공지·학사일정·전화번호만 찾을 수 있어요.
                </p>
              </div>
            ) : (
              <>
                {searchResults.notices.length > 0 && (
                  <section>
                    <div className="px-4 pt-3 pb-1 text-[12px] font-semibold text-ink-2">
                      학교 공지 <span className="text-ink-3">{searchResults.notices.length}</span>
                    </div>
                    {searchResults.notices.map(n => (
                      <button
                        key={`${n.boardId}_${n.artclNo}`}
                        type="button"
                        onClick={() => {
                          setSearchOpen(false);
                          p.onOpenNotice(n);
                        }}
                        className="w-full px-4 py-2.5 flex items-center gap-3 text-left active:bg-surface"
                      >
                        <span className="w-[30px] h-[30px] rounded-[8px] bg-surface text-ink-2 grid place-items-center shrink-0">
                          <V2Icon name="notice" size={16} />
                        </span>
                        <span className="flex-1 min-w-0">
                          <b className="block text-[14px] font-semibold text-ink truncate"><Highlight text={n.title} query={searchQ} /></b>
                          <span className="block text-[12px] text-ink-2">
                            {[n.sourceName, newsWhen(schoolDate(n), nowMs)].filter(Boolean).join(' · ')}
                          </span>
                        </span>
                      </button>
                    ))}
                  </section>
                )}

                {searchResults.schedules.length > 0 && (
                  <section>
                    <div className="px-4 pt-3 pb-1 text-[12px] font-semibold text-ink-2">
                      학사일정 <span className="text-ink-3">{searchResults.schedules.length}</span>
                    </div>
                    {searchResults.schedules.map(ev => (
                      <button
                        key={ev.id}
                        type="button"
                        onClick={() => {
                          setSearchOpen(false);
                          p.onOpenSchedule(ev);
                        }}
                        className="w-full px-4 py-2.5 flex items-center gap-3 text-left active:bg-surface"
                      >
                        <span className="w-[30px] h-[30px] rounded-[8px] bg-surface text-ink-2 grid place-items-center shrink-0">
                          <V2Icon name="cal" size={16} />
                        </span>
                        <span className="flex-1 min-w-0">
                          <b className="block text-[14px] font-semibold text-ink truncate"><Highlight text={ev.title} query={searchQ} /></b>
                          <span className="block text-[12px] text-ink-2">{formatRange(ev)}</span>
                        </span>
                      </button>
                    ))}
                  </section>
                )}

                {searchResults.phones.length > 0 && (
                  <section>
                    <div className="px-4 pt-3 pb-1 text-[12px] font-semibold text-ink-2">
                      전화번호부 <span className="text-ink-3">{searchResults.phones.length}</span>
                    </div>
                    {searchResults.phones.map((item, idx) => {
                      const title = item.kind === 'prof' ? item.name || item.subDept : item.subDept || item.dept;
                      return (
                        <button
                          key={`${item.phone}-${idx}`}
                          type="button"
                          onClick={() => dialPhoneNumber(item.phone)}
                          className="w-full px-4 py-2.5 flex items-center gap-3 text-left active:bg-surface"
                        >
                          <span className="w-[30px] h-[30px] rounded-[8px] bg-ok-soft text-ok grid place-items-center shrink-0">
                            <V2Icon name="phone" size={16} />
                          </span>
                          <span className="flex-1 min-w-0">
                            <b className="block text-[14px] font-semibold text-ink truncate"><Highlight text={title} query={searchQ} /></b>
                            <span className="block text-[12px] text-ink-2 truncate">
                              {item.dept} · {item.phone}
                            </span>
                          </span>
                        </button>
                      );
                    })}
                  </section>
                )}

                {searchResults.notices.length === 0 &&
                  searchResults.schedules.length === 0 &&
                  searchResults.phones.length === 0 && (
                    <EmptyState icon="search" description="검색 결과가 없어요." />
                  )}
              </>
            )}
          </div>
        </div>
      )}

      {p.children}
    </div>
  );
};
