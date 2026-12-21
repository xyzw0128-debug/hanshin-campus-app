import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronLeft, ChevronRight, ExternalLink } from 'lucide-react';
import { AppStateData, HomepageNotice, NoticeItem } from '../types';
import { useNow } from '../hooks/useNow';
import type { NewsSub } from '../utils/navHistory';
import { parseNoticeDate } from '../utils/date';
import { needsConfirm, noticeReason } from '../utils/noticeReason';
import { isSchoolRead, schoolDate, schoolKey } from '../utils/schoolRead';
import { SOURCE_GROUPS, followedSources, sourceById, sourceName as boardName } from '../data/schoolSources';
import { dayGap } from './TodoAgenda';
import { mergeSchoolNotices } from './NewsViews';
import { Toggle } from './Toggle';
import { Card, EmptyBox, Pill, Section } from './ui';

/** 과목 공지와 학교 공지를 한 줄 모양으로 */
interface Row {
  key: string;
  from: string;
  title: string;
  ms: number;
  read: boolean;
  /** 먼저 볼 것: 확인을 눌러야 빠짐 */
  pinned: boolean;
  reason: string | null;
  preview?: string;
  notice?: NoticeItem;
  school?: HomepageNotice;
}

export function buildNewsRows(
  state: Pick<AppStateData, 'notices' | 'homepage' | 'schoolReads' | 'schoolReadFrom'>,
  readIds: Set<string>,
  sub: NewsSub,
  nowMs: number
): Row[] {
  const rows: Row[] = [];
  if (sub !== 'school') {
    for (const n of state.notices) {
      const body = (n.fullBody || '').replace(/\s+/g, ' ').trim();
      rows.push({
        key: n.id,
        from: n.courseNm,
        title: n.title,
        ms: parseNoticeDate(n.dateStr),
        read: readIds.has(n.id),
        pinned: needsConfirm(n, readIds, nowMs),
        reason: noticeReason(n),
        preview: body && body !== n.title ? body : undefined,
        notice: n,
      });
    }
  }
  if (sub !== 'notices') {
    for (const n of mergeSchoolNotices(state.homepage, 'all')) {
      rows.push({
        key: `school_${schoolKey(n)}`,
        from: `학교 ${boardName(n.boardId)}`,
        title: n.title,
        ms: parseNoticeDate(schoolDate(n)),
        read: isSchoolRead(n, state),
        pinned: false,
        reason: null,
        school: n,
      });
    }
  }
  return rows.sort((a, b) => b.ms - a.ms);
}

const SWIPE_PX = 64;

const NewsRow: React.FC<{
  row: Row;
  onOpen: () => void;
  onConfirm: () => void;
  onToggle: () => void;
}> = ({ row, onOpen, onConfirm, onToggle }) => {
  const [dx, setDx] = useState(0);
  const [leaving, setLeaving] = useState<number | null>(null); // 확인 뒤 접히는 동안의 높이
  const drag = useRef<{ x: number; y: number; on: boolean } | null>(null);
  const swallow = useRef(false);
  const box = useRef<HTMLDivElement>(null);
  const when = !row.ms ? '' : dayGap(Date.now(), row.ms) === 0 ? '오늘' : dayGap(Date.now(), row.ms) === 1 ? '어제' : `${new Date(row.ms).getMonth() + 1}/${new Date(row.ms).getDate()}`;

  const confirm = () => {
    if (leaving !== null) return;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return onConfirm();
    setLeaving(box.current?.offsetHeight || 0);
    requestAnimationFrame(() => requestAnimationFrame(() => setLeaving(0)));
    setTimeout(onConfirm, 230);
  };
  // 먼저 볼 것은 밀어서 읽음 처리하지 않음 (실수로 넘기지 않게)
  const swipe = row.pinned
    ? {}
    : {
        onPointerDown: (e: React.PointerEvent) => {
          swallow.current = false;
          drag.current = { x: e.clientX, y: e.clientY, on: false };
        },
        onPointerMove: (e: React.PointerEvent) => {
          const d = drag.current;
          if (!d) return;
          const mx = e.clientX - d.x;
          if (!d.on) {
            if (Math.abs(mx) < 10 || Math.abs(e.clientY - d.y) > Math.abs(mx)) return;
            d.on = true;
            (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
          }
          setDx(Math.max(-120, Math.min(0, mx)));
        },
        onPointerUp: () => {
          const on = drag.current?.on;
          drag.current = null;
          if (!on) return;
          swallow.current = true;
          setTimeout(() => (swallow.current = false), 60);
          if (dx < -SWIPE_PX) onToggle();
          setDx(0);
        },
        onPointerCancel: () => {
          drag.current = null;
          setDx(0);
        },
        onClickCapture: (e: React.MouseEvent) => {
          if (!swallow.current) return;
          swallow.current = false;
          e.preventDefault();
          e.stopPropagation();
        },
      };

  return (
    <div
      ref={box}
      data-news={row.key}
      className={`relative overflow-hidden ${dx < 0 ? 'bg-primary text-on-primary' : ''} ${leaving !== null ? 'transition-[height,opacity] duration-200' : ''}`}
      style={leaving !== null ? { height: leaving, opacity: leaving === 0 ? 0 : 1 } : undefined}
    >
      {dx < 0 && <span className="absolute right-4 inset-y-0 flex items-center text-body-m font-bold">{row.read ? '안 읽음' : '읽음'}</span>}
      <div
        {...swipe}
        className={`relative flex items-center bg-surface-container text-on-surface select-none ${dx === 0 ? 'transition-transform' : ''}`}
        style={{ touchAction: 'pan-y', transform: dx ? `translateX(${dx}px)` : undefined }}
      >
        <button onClick={onOpen} className="flex-1 min-w-0 py-[11px] pl-4 text-left">
          <span className={`flex items-center gap-[7px] text-body-m ${row.read ? 'text-on-surface-muted' : 'font-bold'}`}>
            {!row.read && <i role="img" aria-label="안 읽음" className="w-2 h-2 rounded-full bg-primary flex-none" />}
            <span className="truncate">{row.from}</span>
            <span className="ml-auto flex-none text-label-m font-normal text-on-surface-muted">{when}</span>
          </span>
          <span className={`block mt-px text-body-l leading-[22px] break-keep ${row.read ? 'text-on-surface-muted' : 'font-bold'}`}>
            {row.pinned && <span className="text-soon">{row.reason} </span>}
            {row.title}
          </span>
          {!row.pinned && !row.read && row.preview && <span className="block text-body-m text-on-surface-muted truncate">{row.preview}</span>}
        </button>
        {row.pinned ? (
          <button
            onClick={confirm}
            aria-label={`${row.title} 확인`}
            className="flex-none min-h-11 mx-3 px-3.5 rounded-[10px] bg-primary text-on-primary text-body-m font-semibold"
          >
            확인
          </button>
        ) : (
          <button
            onClick={onToggle}
            aria-label={row.read ? '안 읽음으로' : '읽음으로'}
            className={`flex-none w-12 self-stretch flex items-center justify-center ${row.read ? 'text-primary' : 'text-on-surface-muted'}`}
          >
            <Check className="w-[19px] h-[19px]" />
          </button>
        )}
      </div>
    </div>
  );
};

/**
 * 소식 탭 (받은편지함형): 먼저 볼 것 → 오늘 → 어제 → 이번 주 → 그 전.
 * 눌러 본 것만으로 항목이 사라지거나 자리를 옮기지 않는다. 먼저 볼 것은 '확인'을 눌러야 아래로 내려간다.
 */
export const NewsInbox: React.FC<{
  state: AppStateData;
  readIds: Set<string>;
  sub: NewsSub;
  onSubChange: (s: NewsSub) => void;
  /** 처음에 안 읽음만 (새 공지 묶음 알림으로 열었을 때) */
  initialUnreadOnly?: boolean;
  /** 학교 공지에서 고른 게시판 ('all' = 전체) */
  board: string;
  onBoardChange: (id: string) => void;
  alertBoards: string[];
  subscribedBoards?: string[];
  onToggleAlert: (boardId: string, on: boolean) => void;
  /** 받을 출처 더 고르기 (설정 > 알림) */
  onMoreSources: () => void;
  onOpenNotice: (n: NoticeItem) => void;
  onOpenSchool: (n: HomepageNotice) => void;
  onConfirm: (n: NoticeItem) => void;
  onSetRead: (rows: { notices: NoticeItem[]; school: HomepageNotice[] }, read: boolean, message: string) => void;
}> = props => {
  const { state, readIds, sub, board, alertBoards, subscribedBoards } = props;
  const nowMs = useNow().getTime();
  const all = useMemo(() => buildNewsRows(state, readIds, sub, nowMs), [state.notices, state.homepage, state.schoolReads, state.schoolReadFrom, readIds, sub, nowMs]);
  // 안 읽음만: 켠 순간의 목록을 붙잡아 두어, 읽는 동안 항목이 눈앞에서 사라지지 않게
  const unreadKeys = () => new Set(all.filter(r => !r.read).map(r => r.key));
  const [held, setHeld] = useState<Set<string> | null>(() => (props.initialUnreadOnly ? unreadKeys() : null));
  useEffect(() => {
    setHeld(h => (h ? unreadKeys() : null));
  }, [sub]);

  const set = (r: Row, read: boolean, message: string) =>
    props.onSetRead({ notices: r.notice ? [r.notice] : [], school: r.school ? [r.school] : [] }, read, message);
  const render = (r: Row) => (
    <NewsRow
      key={`${r.key}${r.pinned ? '_p' : ''}`}
      row={r}
      onOpen={() => (r.notice ? props.onOpenNotice(r.notice) : props.onOpenSchool(r.school!))}
      onConfirm={() => r.notice && props.onConfirm(r.notice)}
      onToggle={() => set(r, !r.read, r.read ? '안 읽음으로 돌렸어요' : '읽음으로 했어요')}
    />
  );

  if (sub === 'school' && board !== 'all') {
    const rows = all.filter(r => r.school?.boardId === board);
    const on = alertBoards.includes(board);
    const base = !!sourceById(board)?.base;
    const subscribedOnly = (subscribedBoards || []).includes(board);
    return (
      <div className="space-y-3">
        <button onClick={() => props.onBoardChange('all')} className="-ml-2 min-h-12 pr-3 flex items-center gap-1 text-title-m text-on-surface">
          <ChevronLeft className="w-6 h-6" />
          학교 {boardName(board)} 게시판
        </button>
        <Card>
          <div className="px-4 py-3 flex items-center gap-3">
            <div className="flex-1 min-w-0">
              <div className="text-body-l font-semibold text-on-surface">새 글 알림</div>
              <div className="text-body-s text-on-surface-muted break-keep">
                {base || subscribedOnly ? '알림을 꺼도 소식 목록에서는 계속 볼 수 있어요' : '앱을 열어 새로고침할 때 확인해요. 끄면 소식에서도 빠져요'}
              </div>
            </div>
            <Toggle label="새 글 알림" checked={on} onChange={v => props.onToggleAlert(board, v)} />
          </div>
        </Card>
        <Section title="최근 글">{rows.length > 0 ? <Card full>{rows.map(render)}</Card> : <EmptyBox text="글이 없어요." />}</Section>
      </div>
    );
  }

  const shown = held ? all.filter(r => held.has(r.key)) : all;
  const pinned = shown.filter(r => r.pinned);
  const rest = shown.filter(r => !r.pinned);
  const age = (r: Row) => (r.ms ? dayGap(nowMs, r.ms) : Infinity);
  const groups: Array<[string, Row[]]> = [
    ['오늘', rest.filter(r => age(r) <= 0)],
    ['어제', rest.filter(r => age(r) === 1)],
    ['이번 주', rest.filter(r => age(r) > 1 && age(r) < 8)],
    ['그 전', rest.filter(r => age(r) >= 8)],
  ];
  const unreadRest = rest.filter(r => !r.read);
  const tabs: Array<[NewsSub, string]> = [
    ['all', '전체'],
    ['notices', '과목'],
    ['school', '학교'],
  ];
  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2 -mt-1">
        <div role="tablist" aria-label="공지 종류" className="flex gap-2">
          {tabs.map(([id, label]) => (
            <Pill key={id} role="tab" on={sub === id} onClick={() => props.onSubChange(id)}>
              {label}
            </Pill>
          ))}
        </div>
        <span className="flex-1" />
        <Pill on={!!held} onClick={() => setHeld(held ? null : unreadKeys())}>
          안 읽음만
        </Pill>
      </div>
      {pinned.length > 0 && (
        <Section title="먼저 볼 것" note={`${pinned.length}개`}>
          <Card full>{pinned.map(render)}</Card>
        </Section>
      )}
      {groups.map(([title, rows]) =>
        rows.length > 0 ? (
          <Section key={title} title={title}>
            <Card full>{rows.map(render)}</Card>
          </Section>
        ) : null
      )}
      {shown.length === 0 && (
        <EmptyBox text={held ? '안 읽은 공지가 없어요.' : '공지를 아직 불러오지 않았어요. 위의 새로고침을 눌러 주세요.'} />
      )}
      {unreadRest.length > 0 && (
        <button
          onClick={() =>
            props.onSetRead(
              { notices: unreadRest.flatMap(r => r.notice || []), school: unreadRest.flatMap(r => r.school || []) },
              true,
              pinned.length > 0 ? '먼저 볼 것만 남기고 읽음으로 했어요' : '모두 읽음으로 했어요'
            )
          }
          className="w-full min-h-12 text-body-m font-semibold text-primary"
        >
          모두 읽음
        </button>
      )}
      {sub === 'school' &&
        // 받고 있는 출처를 묶음별로 (기본 5개 + 구독·알림 출처). 더 고르기는 설정 > 알림
        SOURCE_GROUPS.map(g => {
          const list = followedSources(alertBoards, subscribedBoards).filter(s => s.group === g.id);
          if (list.length === 0) return null;
          return (
            <Section key={g.id} title={g.id === 'school' ? '게시판별로 보기' : g.name}>
              <Card>
                {list.map(b => (
                  <button key={b.id} onClick={() => props.onBoardChange(b.id)} className="w-full min-h-[56px] px-4 py-2.5 flex items-center gap-3 text-left">
                    <span className="flex-1">
                      <span className="block text-body-l font-semibold text-on-surface">{b.name}</span>
                      <span className="block text-body-s text-on-surface-muted">새 글 알림 {alertBoards.includes(b.id) ? '켜짐' : '꺼짐'}</span>
                    </span>
                    <ChevronRight className="w-[18px] h-[18px] text-on-surface-muted" />
                  </button>
                ))}
              </Card>
            </Section>
          );
        })}
      {sub === 'school' && (
        <button onClick={props.onMoreSources} className="w-full min-h-12 text-body-m font-semibold text-primary">
          학과·생활관·도서관 게시판 더 고르기
        </button>
      )}
    </div>
  );
};

/** 과목 화면의 공지 목록 (자리가 바뀌지 않는 최신순) */
export const CourseNotices: React.FC<{ notices: NoticeItem[]; readIds: Set<string>; onOpen: (n: NoticeItem) => void }> = ({ notices, readIds, onOpen }) => {
  const nowMs = useNow().getTime();
  const rows = [...notices].sort((a, b) => parseNoticeDate(b.dateStr) - parseNoticeDate(a.dateStr));
  if (rows.length === 0) return <EmptyBox text="공지가 없어요." />;
  return (
    <Card>
      {rows.map(n => {
        const read = readIds.has(n.id);
        const ms = parseNoticeDate(n.dateStr);
        return (
          <button key={n.id} onClick={() => onOpen(n)} className="w-full min-h-[56px] px-4 py-2.5 text-left">
            {needsConfirm(n, readIds, nowMs) && <span className="block text-label-m font-bold text-soon">{noticeReason(n)}</span>}
            <span className="flex items-center gap-2">
              {!read && <i role="img" aria-label="안 읽음" className="w-2 h-2 rounded-full bg-primary flex-none" />}
              <span className={`flex-1 min-w-0 text-body-l break-keep ${read ? 'text-on-surface-muted' : 'font-semibold text-on-surface'}`}>{n.title}</span>
              <span className="text-body-s text-on-surface-muted">{ms ? `${new Date(ms).getMonth() + 1}/${new Date(ms).getDate()}` : ''}</span>
            </span>
          </button>
        );
      })}
    </Card>
  );
};

/** 열 수 있는 바깥 화면 줄 (자료실) */
export const LinkRow: React.FC<{ title: string; note?: string; onClick: () => void }> = ({ title, note, onClick }) => (
  <button onClick={onClick} className="w-full min-h-[56px] px-4 py-2.5 flex items-center gap-3 text-left">
    <span className="flex-1 min-w-0">
      <span className="block text-body-l font-semibold text-on-surface break-keep">{title}</span>
      {note && <span className="block text-body-s text-on-surface-muted">{note}</span>}
    </span>
    <ExternalLink className="w-[18px] h-[18px] text-on-surface-muted flex-none" />
  </button>
);
