import React from 'react';
import { BookOpen, CalendarDays, ChevronLeft, Info, Megaphone, Menu, RefreshCw } from 'lucide-react';
import { HomepageData, HomepageNotice } from '../types';
import { HOMEPAGE_BOARDS } from '../services/homepageScraper';
import { openExternal } from '../services/appShell';
import { launchCampusApp } from '../utils/campusLauncher';
import { parseNoticeDate } from '../utils/date';
import { buildScheduleItems, ScheduleItem } from '../utils/schedule';
import { useNow } from '../hooks/useNow';
import { HeaderIconButton } from './TabHeader';
import { mergeSchoolNotices } from './NewsViews';
import { ScheduleCalendar } from './ScheduleCalendar';
import { dayGap } from './TodoAgenda';
import { Card, EmptyBox } from './ui';
import { NavRow, RowText, SectionTitle, sectionClass, ThemeRow } from './settingsUi';

export type GuestTab = 'school' | 'schedule' | 'more';

const TABS: Array<{ id: GuestTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'school', label: '학교 공지', icon: Megaphone },
  { id: 'schedule', label: '일정', icon: CalendarDays },
  { id: 'more', label: '더보기', icon: Menu },
];

/** 로그인 전 화면: 학교 공지(게시판별 최신 글) · 일정 달력 · 더보기. 모두 로그인 없이 볼 수 있는 공개 정보 */
export const GuestView: React.FC<{
  homepage?: HomepageData;
  tab: GuestTab;
  onTabChange: (t: GuestTab) => void;
  /** 열어 둔 게시판 ('all' = 게시판 목록) */
  board: string;
  onBoardChange: (id: string) => void;
  isLoading: boolean;
  onRefresh: () => void;
  onLogin: () => void;
  onOpenSchedule: (i: ScheduleItem) => void;
  onOpenNotice: (n: HomepageNotice) => void;
  onOpenRules: () => void;
  onOpenAppInfo: () => void;
  themeMode: string;
  onThemeChange: (m: 'system' | 'light' | 'dark') => void;
  children?: React.ReactNode;
}> = p => {
  const nowMs = useNow().getTime();
  const when = (dateStr: string) => {
    const ms = parseNoticeDate(dateStr);
    if (!ms) return '';
    const g = dayGap(nowMs, ms);
    return g <= 0 ? '오늘' : g === 1 ? '어제' : `${new Date(ms).getMonth() + 1}/${new Date(ms).getDate()}`;
  };
  const inBoard = p.tab === 'school' && p.board !== 'all';
  const boardName = HOMEPAGE_BOARDS.find(b => b.id === p.board)?.name;
  const latest = (id: string): HomepageNotice | undefined =>
    [...mergeSchoolNotices(p.homepage, id)].sort((a, b) => parseNoticeDate(b.dateStr) - parseNoticeDate(a.dateStr))[0];
  const boards = HOMEPAGE_BOARDS.map(b => ({ ...b, last: latest(b.id) })).sort(
    (a, b) => parseNoticeDate(b.last?.dateStr || '') - parseNoticeDate(a.last?.dateStr || '')
  );
  const empty = p.isLoading ? '불러오는 중이에요.' : '아직 불러오지 못했어요. 위의 새로고침을 눌러 주세요.';
  const app = (id: 'attendance' | 'library' | 'sugang') => () => {
    launchCampusApp(id).catch(e => console.warn('Campus app launch failed', e));
  };

  return (
    <div className="flex flex-col h-screen max-w-md mx-auto bg-surface text-on-surface overflow-clip relative">
      <header className="flex-shrink-0 pl-5 pr-3 min-h-14 py-1 flex items-center bg-surface-container border-b border-outline-variant">
        {inBoard && (
          <span className="-ml-4">
            <HeaderIconButton label="게시판 목록으로" onClick={() => p.onBoardChange('all')}>
              <ChevronLeft className="w-6 h-6" />
            </HeaderIconButton>
          </span>
        )}
        <h1 className="flex-1 min-w-0 text-title-l truncate">{inBoard ? `${boardName} 게시판` : TABS.find(t => t.id === p.tab)!.label}</h1>
        {p.tab !== 'more' && (
          <HeaderIconButton label="새로고침" onClick={p.onRefresh} disabled={p.isLoading}>
            <RefreshCw className={`w-5 h-5 ${p.isLoading ? 'animate-spin' : ''}`} />
          </HeaderIconButton>
        )}
        <button onClick={p.onLogin} className="min-h-11 px-3.5 rounded-[10px] bg-primary text-on-primary text-body-m font-semibold">
          로그인
        </button>
      </header>

      <div key={`${p.tab}_${p.board}`} className="flex-1 overflow-y-auto overflow-x-hidden no-scrollbar px-3 pt-3 pb-24">
        {p.tab === 'school' && !inBoard && (
          boards.some(b => b.last) ? (
            <Card>
              {boards.map(b => (
                <button key={b.id} onClick={() => p.onBoardChange(b.id)} className="w-full min-h-[56px] px-4 py-2.5 text-left">
                  <span className="flex items-center gap-2">
                    <b className="flex-1 text-body-l font-semibold">{b.name}</b>
                    <span className="text-label-m font-normal text-on-surface-muted">{b.last ? when(b.last.dateStr) : ''}</span>
                  </span>
                  <span className="block text-body-m text-on-surface-muted truncate">{b.last?.title || '글이 없어요'}</span>
                </button>
              ))}
            </Card>
          ) : (
            <EmptyBox text={empty} />
          )
        )}
        {inBoard && (
          mergeSchoolNotices(p.homepage, p.board).length > 0 ? (
            <Card>
              {mergeSchoolNotices(p.homepage, p.board).map(n => (
                <button key={n.artclNo} onClick={() => p.onOpenNotice(n)} className="w-full min-h-[56px] px-4 py-2.5 flex items-center gap-3 text-left">
                  <span className="flex-1 min-w-0">
                    {n.pinned && <span className="block text-label-m text-primary">고정 공지</span>}
                    <span className="block text-body-l font-semibold break-keep">{n.title}</span>
                  </span>
                  <span className="text-label-m font-normal text-on-surface-muted">{when(n.dateStr)}</span>
                </button>
              ))}
            </Card>
          ) : (
            <EmptyBox text={p.homepage?.noticesFetchedAt ? '글이 없어요.' : empty} />
          )
        )}
        {p.tab === 'schedule' && <ScheduleCalendar items={buildScheduleItems(p.homepage, undefined)} onOpen={p.onOpenSchedule} emptyHint={empty} />}
        {p.tab === 'more' && (
          <div className="space-y-2">
            <div className={`${sectionClass} p-4`}>
              <RowText title="로그인하면 더 볼 수 있어요" description="과제와 강의 마감 알림, 과목 공지, 시간표, 성적과 졸업 점검" />
            </div>
            <button onClick={p.onLogin} className="min-h-11 px-1 text-body-l font-semibold text-primary">
              로그인하기
            </button>
            <SectionTitle>학교 앱과 사이트</SectionTitle>
            <div className={sectionClass}>
              <NavRow title="전자출결" external onClick={app('attendance')} />
              <NavRow title="도서관 회원증" external onClick={app('library')} />
              <NavRow title="수강신청" external onClick={app('sugang')} />
              <NavRow title="학교 홈페이지" external onClick={() => openExternal('https://www.hs.ac.kr/')} />
            </div>
            <SectionTitle>안내와 설정</SectionTitle>
            <div className={sectionClass}>
              <NavRow icon={BookOpen} title="학사 규정" description="졸업, 재수강, 휴학 기준 요약" onClick={p.onOpenRules} />
              <ThemeRow value={p.themeMode} onChange={p.onThemeChange} />
              <NavRow icon={Info} title="앱 정보" description="버전, 문의, 개인정보 안내" onClick={p.onOpenAppInfo} />
            </div>
          </div>
        )}
      </div>

      <nav aria-label="주 메뉴" className="absolute bottom-0 inset-x-0 h-16 bg-surface-container border-t border-outline-variant flex px-1 z-20">
        {TABS.map(t => {
          const on = p.tab === t.id;
          return (
            <button
              key={t.id}
              onClick={() => {
                p.onBoardChange('all');
                p.onTabChange(t.id);
              }}
              aria-current={on ? 'page' : undefined}
              className={`flex-1 flex flex-col items-center justify-center gap-0.5 ${on ? 'text-primary' : 'text-on-surface-muted'}`}
            >
              <t.icon className="w-6 h-6" />
              <span className={`text-label-m ${on ? 'font-bold' : ''}`}>{t.label}</span>
            </button>
          );
        })}
      </nav>
      {p.children}
    </div>
  );
};
