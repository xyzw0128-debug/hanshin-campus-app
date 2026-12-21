import React from 'react';
import { HomepageData, HomepageNotice, NonsubjectProgram } from '../types';
import { displayEnd, programDetailUrl } from '../utils/nonsubject';
import { noticeViewUrl } from '../services/homepageScraper';
import { SCHOOL_SOURCES, sourceById } from '../data/schoolSources';
import { schoolDate } from '../utils/schoolRead';
import { addDeadlineToCalendar, openExternal } from '../services/appShell';
import { useNow } from '../hooks/useNow';
import { Sheet } from './ui';

// ---------- 소식 > 학교 공지 (홈페이지 게시판) ----------

/** 여러 게시판 공지를 한 목록으로: 고정 공지는 맨 위에 한 번만, 나머지는 최신순 */
export function mergeSchoolNotices(homepage: HomepageData | undefined, boardId: string | 'all'): HomepageNotice[] {
  const seen = new Set<string>();
  const all: HomepageNotice[] = [];
  // 받아 둔 출처 모두 (출처 목록 순서, 목록에 없어진 출처는 뒤에)
  const order = new Map(SCHOOL_SOURCES.map((s, i) => [s.id, i]));
  const ids = Object.keys(homepage?.notices || {}).sort((a, b) => (order.get(a) ?? 999) - (order.get(b) ?? 999));
  for (const id of ids) {
    if (boardId !== 'all' && id !== boardId) continue;
    for (const n of homepage?.notices?.[id] || []) {
      const key = `${n.boardId}_${n.artclNo}`;
      if (seen.has(key)) continue;
      seen.add(key);
      all.push(n);
    }
  }
  const date = (n: HomepageNotice) => schoolDate(n).replace(/\D/g, '');
  return all.sort((a, b) => (a.pinned !== b.pinned ? (a.pinned ? -1 : 1) : date(b).localeCompare(date(a))));
}

// ---------- 소식 > 일정 (학사일정 + 종합정보 신청 기간) ----------

// 일정 목록 만들기·묶기는 마감 알림 예약에서도 써서 utils/schedule.ts에 있음
export type { ScheduleItem } from '../utils/schedule';
export { buildScheduleItems, groupSchedule } from '../utils/schedule';
import { ScheduleItem, groupSchedule, todayIso } from '../utils/schedule';

const md = (iso: string) => {
  const [, m, d] = iso.split('-');
  return `${Number(m)}.${Number(d)}`;
};
export const formatRange = (i: ScheduleItem) => (i.startDate === i.endDate ? md(i.startDate) : `${md(i.startDate)} ~ ${md(i.endDate)}`);

/** 일정 상세 시트: 기간 · D-day · 캘린더 추가 (열림·마감 알림 토글은 5단계) */
export const ScheduleSheet: React.FC<{ item: ScheduleItem | null; onClose: () => void; children?: React.ReactNode }> = ({
  item,
  onClose,
  children,
}) => {
  const nowMs = useNow().getTime();
  if (!item) return null;
  const today = todayIso(nowMs);
  // 마감(종료일 18시)이 지났으면 지난 일정으로 (종료일 저녁에 "마감까지 오늘"이 남지 않게)
  const closed = item.deadlineMs <= nowMs;
  // 남은 날은 시각 차이가 아니라 달력 날짜 차이 (종료일 당일 = 오늘)
  const [ey, em, ed] = item.endDate.split('-').map(Number);
  const [ty, tm, td] = today.split('-').map(Number);
  const daysLeft = Math.round((Date.UTC(ey, em - 1, ed) - Date.UTC(ty, tm - 1, td)) / (24 * 60 * 60 * 1000));
  const until = Math.round((Date.UTC(...ymd(item.startDate)) - Date.UTC(...ymd(today))) / (24 * 60 * 60 * 1000));
  const status = closed ? '지난 일정이에요.' : until > 0 ? `${until}일 뒤에 시작해요.` : daysLeft <= 0 ? '오늘이 마감이에요.' : `마감까지 ${daysLeft}일 남았어요.`;
  return (
    <Sheet title="일정" onClose={onClose}>
      <p className="text-[20px] leading-[28px] font-bold text-on-surface break-keep">{item.title}</p>
      {item.program ? (
        <p className="mt-1 text-body-l text-on-surface">
          신청 {longDateTime(item.program.applyStart)}부터 {longDateTime(displayEnd(item.program.applyEnd))}까지
        </p>
      ) : (
        <p className="mt-1 text-body-l text-on-surface">{item.startDate === item.endDate ? longDate(item.startDate) : `${longDate(item.startDate)}부터 ${longDate(item.endDate)}까지`}</p>
      )}
      <p className="mt-1 mb-4 text-body-m text-on-surface-muted break-keep">
        {status}
        {!closed && !item.program && ' 시각 정보가 없어서 마지막 날 18시를 마감으로 봐요.'}
      </p>
      {item.program && <ProgramFacts p={item.program} />}
      {children}
      {!closed && (
        <button
          onClick={() =>
            addDeadlineToCalendar({ title: item.title, courseNm: item.program ? '비교과' : '학사일정', deadlineMs: item.deadlineMs, deadlineStr: item.endDate }).catch(e =>
              alert(e?.message || '캘린더를 열 수 없습니다.')
            )
          }
          className="mt-2 w-full min-h-12 text-body-l font-semibold text-primary"
        >
          폰 캘린더에 마감 추가
        </button>
      )}
      {!closed && item.source === 'hsctis' && (
        <button onClick={() => openExternal('https://hsctis.hs.ac.kr/')} className="w-full min-h-12 text-body-l font-semibold text-primary">
          종합정보에서 신청하기
        </button>
      )}
      {item.program && (
        <button onClick={() => openExternal(programDetailUrl(item.program!.id))} className="w-full min-h-12 text-body-l font-semibold text-primary">
          이룸에서 신청하기
        </button>
      )}
    </Sheet>
  );
};

/** 비교과 카드 내용: 주관·교육기간·대상·인원·마일리지 */
const ProgramFacts: React.FC<{ p: NonsubjectProgram }> = ({ p }) => {
  const rows: Array<[string, string]> = [
    ['주관', p.org],
    ['교육', p.eduStart ? `${longDateTime(p.eduStart)} ~ ${longDateTime(p.eduEnd)}` : ''],
    ['대상', p.target],
    ['인원', p.capacity ? `신청 ${p.applicants ?? 0}명 / 정원 ${p.capacity}명` : p.applicants != null ? `신청 ${p.applicants}명` : ''],
    ['마일리지', p.mileage != null ? `${p.mileage}점` : ''],
  ].filter((r): r is [string, string] => !!r[1]);
  return (
    <div className="mb-4">
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-body-m">
        {rows.map(([k, v]) => (
          <React.Fragment key={k}>
            <dt className="text-on-surface-muted">{k}</dt>
            <dd className="text-on-surface break-keep">{v}</dd>
          </React.Fragment>
        ))}
      </dl>
      <p className="mt-2 text-body-m text-on-surface-muted break-keep">이룸 웹은 다시 로그인해야 할 수 있어요.</p>
    </div>
  );
};

/** "2026-12-21 00:00" → "12월 21일 (월) 00:00" */
const longDateTime = (s: string) => `${longDate(s.slice(0, 10))} ${s.slice(11)}`;

const longDate = (iso: string) => {
  const d = new Date(...ymd(iso));
  return `${d.getMonth() + 1}월 ${d.getDate()}일 (${'일월화수목금토'[d.getDay()]})`;
};

const ymd = (iso: string): [number, number, number] => {
  const [y, m, d] = iso.split('-').map(Number);
  return [y, m - 1, d];
};

/** 학교 공지를 누르면: 바로 웹으로 나가지 않고 먼저 물어봄 */
export const SchoolNoticeSheet: React.FC<{ notice: HomepageNotice | null; onClose: () => void }> = ({ notice, onClose }) => {
  if (!notice) return null;
  const src = sourceById(notice.boardId);
  const board = src?.name;
  const where = !src || src.kind === 'k2' ? '학교 홈페이지' : `${src.name} 사이트`;
  return (
    <Sheet title="학교 공지" onClose={onClose}>
      <p className="text-[18px] leading-[25px] font-bold text-on-surface break-keep">{notice.title}</p>
      <p className="mt-1 text-body-m text-on-surface-muted">{[board && `${board} 게시판`, notice.author, schoolDate(notice)].filter(Boolean).join(', ')}</p>
      <p className="mt-4 mb-3 text-body-m text-on-surface-muted break-keep">본문은 {where}에 있어요. 웹으로 이동할까요?</p>
      <div className="flex gap-2">
        <button
          onClick={() => {
            openExternal(noticeViewUrl(notice));
            onClose();
          }}
          className="flex-[1.9] min-h-[52px] rounded-control bg-primary text-on-primary text-body-l font-bold"
        >
          웹에서 보기
        </button>
        <button onClick={onClose} className="flex-1 min-h-[52px] rounded-control bg-surface-container-high text-on-surface text-body-m font-bold">
          닫기
        </button>
      </div>
    </Sheet>
  );
};
