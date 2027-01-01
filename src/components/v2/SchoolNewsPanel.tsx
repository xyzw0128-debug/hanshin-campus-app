import React, { useMemo, useState } from 'react';
import { SOURCE_GROUPS, type SourceGroup } from '../../data/schoolSources';
import { useNow } from '../../hooks/useNow';
import type { HomepageData, HomepageNotice, UserConfig } from '../../types';
import { parseNoticeDate } from '../../utils/date';
import { schoolDate } from '../../utils/schoolRead';
import { mergeSchoolNotices } from '../NewsViews';
import { dayGap } from '../TodoAgenda';
import { V2Icon, type V2IconName } from './Icons';
import { Badge, EmptyState, FilterChips } from './Primitives';
import { MANAGED_SOURCES, useSourceSets } from './SourcesScreen';

const GROUP_ICON: Record<SourceGroup, V2IconName> = {
  school: 'portal',
  life: 'house',
  dept: 'book',
  outside: 'globe',
};

export type SourcedNotice = HomepageNotice & { sourceName: string; group: SourceGroup; isAuto: boolean };

/** 구독 중인 출처의 글을 최신순으로 (캠퍼스 > 소식, 로그인 전 오늘·검색 공용) */
export function useSchoolNews(
  homepage: HomepageData | undefined,
  config: Pick<UserConfig, 'schoolBoardAlerts' | 'schoolBoardSubscribed' | 'schoolDeptAuto'>
): SourcedNotice[] {
  const { followed, autoDept } = useSourceSets(config);
  return useMemo(() => {
    const out: SourcedNotice[] = [];
    for (const src of followed) {
      for (const n of mergeSchoolNotices(homepage, src.id)) {
        out.push({ ...n, sourceName: src.name, group: src.group, isAuto: autoDept.has(src.id) });
      }
    }
    return out.sort((a, b) => parseNoticeDate(schoolDate(b)) - parseNoticeDate(schoolDate(a)));
  }, [followed, autoDept, homepage]);
}

/** 목록의 짧은 날짜: 오늘 · 어제 · 12/3 */
export const newsWhen = (dateStr: string, nowMs: number): string => {
  const ms = parseNoticeDate(dateStr);
  if (!ms) return '';
  const g = dayGap(nowMs, ms);
  return g <= 0 ? '오늘' : g === 1 ? '어제' : `${new Date(ms).getMonth() + 1}/${new Date(ms).getDate()}`;
};

/** 캠퍼스 > 소식: 묶음 칩 → 구독 요약 줄 → 글 목록 */
export const SchoolNewsPanel: React.FC<{
  homepage?: HomepageData;
  config: UserConfig;
  isRead: (n: HomepageNotice) => boolean;
  onOpen: (n: HomepageNotice) => void;
  onOpenSources: (focus?: SourceGroup) => void;
  /** 로그인 전: 학과 게시판을 직접 고르는 카드를 보이고 알림 수는 숨김 */
  guest?: boolean;
  emptyHint?: string;
  emptyAction?: { label: string; onClick: () => void };
}> = ({ homepage, config, isRead, onOpen, onOpenSources, guest = false, emptyHint, emptyAction }) => {
  const nowMs = useNow().getTime();
  const [group, setGroup] = useState<'all' | SourceGroup>('all');
  const { followed, subscribed, alerts } = useSourceSets(config);
  const news = useSchoolNews(homepage, config);
  const visible = group === 'all' ? news : news.filter(n => n.group === group);
  const deptCount = MANAGED_SOURCES.filter(s => s.group === 'dept').length;
  const hasDept = followed.some(s => s.group === 'dept');

  return (
    <div>
      {guest && !hasDept && (
        <button
          type="button"
          onClick={() => onOpenSources('dept')}
          className="mx-4 mt-2 w-[calc(100%-32px)] p-3 rounded-card border-[1.5px] border-dashed border-line-strong flex items-center gap-3 text-left active:bg-surface"
        >
          <span className="w-9 h-9 rounded-[10px] bg-accent-soft text-accent-ink grid place-items-center shrink-0">
            <V2Icon name="book" size={18} />
          </span>
          <span className="flex-1 min-w-0">
            <b className="block text-[14.5px] font-semibold text-ink">내 학과 공지 고르기</b>
            <span className="block mt-0.5 text-[12px] leading-[17px] text-ink-2 break-keep">
              로그인하면 내 학과가 자동으로 구독돼요. 지금은 학과 게시판 {deptCount}곳 중에서 직접 골라 주세요.
            </span>
          </span>
          <V2Icon name="chev" size={16} className="text-ink-3 shrink-0" />
        </button>
      )}

      <FilterChips<'all' | SourceGroup>
        ariaLabel="출처 묶음"
        value={group}
        onChange={setGroup}
        options={[
          { id: 'all', label: '전체', count: news.length },
          ...SOURCE_GROUPS.map(g => ({
            id: g.id,
            label: g.id === 'outside' ? '외부' : g.name,
            count: news.filter(n => n.group === g.id).length,
          })),
        ]}
      />

      <button
        type="button"
        onClick={() => onOpenSources()}
        className="w-full px-4 py-2 min-h-[44px] flex items-center gap-2 text-left active:bg-surface border-b border-line"
      >
        <span className="flex-1 text-[12px] text-ink-2">
          구독 중인 출처 <b className="text-ink">{subscribed.size}</b>/{MANAGED_SOURCES.length}
          {!guest && (
            <>
              {' '}
              · 새 글 알림 <b className="text-ink">{alerts.size}</b>곳
            </>
          )}
        </span>
        <span className="text-[13px] font-semibold text-accent-ink">구독 관리</span>
        <V2Icon name="chev" size={16} className="text-ink-3" />
      </button>

      {visible.length > 0 ? (
        visible.map((n, i) => {
          const read = isRead(n);
          return (
            <button
              key={`${n.boardId}_${n.artclNo}`}
              type="button"
              onClick={() => onOpen(n)}
              className="relative w-full px-4 py-3 flex items-start gap-3 text-left active:bg-surface"
            >
              {i > 0 && <span aria-hidden="true" className="absolute top-0 left-14 right-0 h-px bg-line" />}
              <span className="w-7 h-7 rounded-[8px] bg-surface text-ink-2 grid place-items-center shrink-0 mt-px">
                <V2Icon name={GROUP_ICON[n.group]} size={16} />
              </span>
              <span className="flex-1 min-w-0 flex flex-col gap-[3px]">
                <span className="text-[12px] text-ink-2 flex items-center gap-1.5 flex-wrap">
                  <span>{n.sourceName}</span>
                  {n.isAuto && <Badge tone="accent">내 학과</Badge>}
                  {n.pinned && <Badge tone="line">고정</Badge>}
                  {!read && <span role="img" aria-label="안 읽음" className="w-1.5 h-1.5 rounded-full bg-urgent" />}
                </span>
                <span className={`text-[15px] leading-[21px] break-keep ${read ? 'font-medium text-ink-2' : 'font-semibold text-ink'}`}>
                  {n.title}
                </span>
              </span>
              <span className="text-[12px] text-ink-3 shrink-0 pt-px">{newsWhen(schoolDate(n), nowMs)}</span>
            </button>
          );
        })
      ) : (
        <EmptyState
          icon="notice"
          description={news.length === 0 && emptyHint ? emptyHint : '이 그룹에서 구독 중인 출처의 글이 없어요.'}
          action={
            news.length === 0 && emptyAction ? emptyAction : { label: '구독 관리 열기', onClick: () => onOpenSources(group === 'all' ? undefined : group) }
          }
        />
      )}
    </div>
  );
};
