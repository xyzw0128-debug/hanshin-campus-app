import React from 'react';
import type { AppStateData } from '../../types';
import { formatSyncTime } from '../../utils/date';
import { V2Icon } from './Icons';
import { NoticeBanner } from './Primitives';
import { BottomSheet } from './Shell';

/** 시트 머리: 작은 분류 이름 + 제목 + 닫기 */
export const SheetHead: React.FC<{
  kicker: React.ReactNode;
  title: React.ReactNode;
  sub?: React.ReactNode;
  onClose: () => void;
}> = ({ kicker, title, sub, onClose }) => (
  <div className="flex items-start gap-2 pl-5 pr-3">
    <div className="flex-1 min-w-0">
      <div className="text-[13px] leading-[18px] text-ink-2 flex items-center gap-1.5">{kicker}</div>
      <h3 className="mt-1 text-[20px] leading-[27px] font-bold tracking-[-0.01em] text-ink break-keep">{title}</h3>
      {sub && <p className="mt-1 text-[13px] leading-[18px] text-ink-2 break-keep">{sub}</p>}
    </div>
    <button
      type="button"
      onClick={onClose}
      aria-label="닫기"
      className="w-11 h-11 -mt-1 rounded-full inline-flex items-center justify-center text-ink active:bg-surface-2 shrink-0"
    >
      <V2Icon name="close" size={20} />
    </button>
  </div>
);

export interface SyncSheetProps {
  open: boolean;
  onClose: () => void;
  state: AppStateData;
  /** 구독 중인 학교·기관 공지 출처 수 */
  subscribedCount: number;
  isSyncing: boolean;
  isAcademicLoading: boolean;
  /** '지금 동기화'로 모두 받는 중 */
  isFullSyncing: boolean;
  /** 전화번호부를 마지막으로 받은 시각 */
  phonebookAt?: number;
  /** 마지막 동기화에서 받지 못한 항목 */
  failures: string[];
  syncPaused: boolean;
  /** 자동 동기화 간격(분). 꺼져 있으면 null */
  backgroundMinutes: number | null;
  nowMs: number;
  onSync: () => void;
}

/** 동기화 상태 바텀시트: 모든 탭 머리의 동기화 칩과 `나 > 동기화`가 같은 시트를 연다 */
export const SyncSheet: React.FC<SyncSheetProps> = ({
  open,
  onClose,
  state,
  subscribedCount,
  isSyncing,
  isAcademicLoading,
  isFullSyncing,
  phonebookAt,
  failures,
  syncPaused,
  backgroundMinutes,
  nowMs,
  onSync,
}) => {
  const syncing = isSyncing || isFullSyncing;
  const at = (ms?: number) => (ms ? formatSyncTime(ms, new Date(nowMs)) : null);
  const ac = state.academicData;
  // hsctisScraper의 시각 문자열. 한 번도 받지 않은 초기값('동기화 대기 중')은 없는 것으로 봄
  const acAt = ac?.lastUpdated && /\d/.test(ac.lastUpdated) ? ac.lastUpdated : null;
  const rows: Array<{ name: string; desc: string; at: string | null; busy: boolean }> = [
    { name: 'LMS', desc: '과제 · 퀴즈 · 강의 · 과목 공지', at: at(state.lastSyncAt) || state.lastSyncTime, busy: isSyncing },
    { name: '종합정보시스템', desc: '시간표 · 성적 · 등록 · 장학 · 신청 기간', at: acAt, busy: isAcademicLoading },
    { name: '전자출결', desc: '강의실 출석', at: at(ac?.classAttendance?.fetchedAt), busy: isAcademicLoading },
    { name: '이룸', desc: '비교과 · 마일리지', at: at(ac?.nonsubject?.fetchedAt || ac?.nonsubjectMileage?.fetchedAt), busy: isAcademicLoading },
    { name: '도서관', desc: '대출 도서', at: at(ac?.libraryLoans?.fetchedAt), busy: isAcademicLoading },
    { name: '학교 소식', desc: `구독 ${subscribedCount}곳 · 학사일정`, at: at(state.homepage?.noticesFetchedAt), busy: isSyncing },
    { name: '전화번호부', desc: '부서 · 교수 전화번호', at: at(phonebookAt), busy: isFullSyncing },
  ];
  const last = at(state.lastSyncAt) || state.lastSyncTime;
  const auto = backgroundMinutes
    ? `백그라운드에서 ${backgroundMinutes}분마다 자동으로 확인해요.`
    : '백그라운드 자동 동기화가 꺼져 있어요.';

  return (
    <BottomSheet open={open} onClose={onClose} ariaLabel="동기화 상태">
      <SheetHead
        kicker={
          <>
            <V2Icon name="sync" size={15} className={syncing ? 'animate-spin text-accent' : ''} />
            동기화
          </>
        }
        title={
          syncPaused && !syncing
            ? '자동 동기화를 멈췄어요'
            : syncing
              ? '새 정보를 가져오는 중이에요'
              : last
                ? `마지막 동기화 ${last}`
                : '아직 동기화하지 않았어요'
        }
        sub={syncPaused ? '다른 곳에서 로그인한 것 같아 PC 세션을 보호하고 있어요.' : auto}
        onClose={onClose}
      />
      <ul className="mx-5 mt-2.5 m-0 p-0 list-none">
        {rows.map(r => (
          <li key={r.name} className="flex items-center gap-2.5 py-2.5 border-t border-line text-[14px]">
            <V2Icon
              name={r.busy ? 'sync' : r.at ? 'check' : 'info'}
              size={16}
              className={r.busy ? 'animate-spin text-accent' : r.at ? 'text-ok' : 'text-ink-3'}
            />
            <span className="flex-1 min-w-0">
              <b className="block font-medium text-ink">{r.name}</b>
              <span className="block text-[12px] leading-4 text-ink-2 truncate">{r.desc}</span>
            </span>
            <span className="text-[12px] text-ink-2 whitespace-nowrap">{r.busy ? '가져오는 중' : r.at || '아직 안 받았어요'}</span>
          </li>
        ))}
      </ul>
      {!syncing && failures.length > 0 && (
        <NoticeBanner icon="warn" tone="warn" className="!mx-5 mb-2">
          <b className="text-ink font-semibold">받지 못한 항목</b> · {failures.join(', ')}. 이전에 받은 내용을 그대로 보여 드려요.
        </NoticeBanner>
      )}
      <NoticeBanner icon="shield" className="!mx-5">
        <b className="text-ink font-semibold">PC 세션 보호</b> · 한신대 SSO는 다시 로그인하면 PC 세션이 끊겨요. 그래서 PC 로그인(세션 만료)이 감지되면 재로그인과 자동 동기화를 멈춰 PC 세션을 보호해요.
      </NoticeBanner>
      <div className="px-5 pt-4 flex flex-col gap-2">
        <button
          type="button"
          disabled={syncing}
          onClick={onSync}
          className="h-12 rounded-surface bg-accent text-on-accent text-[15px] font-bold inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
        >
          <V2Icon name="sync" size={17} className={syncing ? 'animate-spin' : ''} />
          {syncing ? '동기화 중…' : syncPaused ? '다시 연결하고 동기화' : '지금 동기화'}
        </button>
        <p className="text-center text-[12px] leading-[17px] text-ink-3 break-keep">
          성적·시간표는 성적 조회, 수강신청 같은 기간에 앱을 열면 하루 한 번 자동으로 확인해요.
        </p>
      </div>
    </BottomSheet>
  );
};
