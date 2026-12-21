import React, { useMemo, useState } from 'react';
import type { AppStateData, HomepageNotice, NoticeItem } from '../../types';
import { sourceName } from '../../data/schoolSources';
import { useNow } from '../../hooks/useNow';
import { buildNewsRows } from '../NewsInbox';
import { dayGap } from '../TodoAgenda';
import { V2Icon } from './Icons';
import { EmptyState } from './Primitives';
import { SubScreen } from './Shell';

/**
 * 알림함: 안 읽은 과목 공지와 구독 중인 학교 공지를 최신순으로.
 * 여는 순간의 목록을 붙잡아 두어, 하나씩 읽는 동안 항목이 사라지지 않고 '읽음' 모양으로만 바뀐다.
 */
export const AlertsScreen: React.FC<{
  state: AppStateData;
  readIds: Set<string>;
  onBack: () => void;
  onOpenNotice: (n: NoticeItem) => void;
  onOpenSchoolNotice: (n: HomepageNotice) => void;
  onReadAll: (rows: { notices: NoticeItem[]; school: HomepageNotice[] }) => void;
}> = ({ state, readIds, onBack, onOpenNotice, onOpenSchoolNotice, onReadAll }) => {
  const nowMs = useNow().getTime();
  const all = useMemo(() => buildNewsRows(state, readIds, 'all', nowMs), [state, readIds, nowMs]);
  const [heldKeys] = useState<Set<string>>(() => new Set(all.filter(r => !r.read).map(r => r.key)));
  const rows = all.filter(r => heldKeys.has(r.key) || !r.read);
  const unread = rows.filter(r => !r.read);

  const when = (ms: number) => {
    if (!ms) return '';
    const g = dayGap(nowMs, ms);
    return g <= 0 ? '오늘' : g === 1 ? '어제' : `${new Date(ms).getMonth() + 1}/${new Date(ms).getDate()}`;
  };

  return (
    <SubScreen
      title="알림"
      onBack={onBack}
      right={
        unread.length > 0 ? (
          <button
            type="button"
            onClick={() =>
              onReadAll({ notices: unread.flatMap(r => r.notice || []), school: unread.flatMap(r => r.school || []) })
            }
            className="relative h-8 px-2.5 mr-2 rounded-[7px] bg-surface text-ink text-[12px] font-semibold shrink-0 after:content-[''] after:absolute after:-inset-y-1.5 after:-inset-x-0.5"
          >
            모두 읽음
          </button>
        ) : undefined
      }
    >
      {rows.length > 0 ? (
        rows.map((r, i) => {
          const urgent = !!r.notice && (r.notice.isUrgent || r.reason === '긴급');
          return (
            <button
              key={r.key}
              type="button"
              onClick={() => (r.notice ? onOpenNotice(r.notice) : r.school && onOpenSchoolNotice(r.school))}
              className="relative w-full px-4 py-3 flex items-start gap-3 text-left active:bg-surface"
            >
              {i > 0 && <span aria-hidden="true" className="absolute top-0 left-14 right-0 h-px bg-line" />}
              <span
                className={`w-7 h-7 mt-px rounded-[8px] grid place-items-center shrink-0 ${
                  urgent ? 'bg-urgent-soft text-urgent' : 'bg-surface text-ink-2'
                }`}
              >
                <V2Icon name={r.notice ? 'notice' : 'portal'} size={16} />
              </span>
              <span className="flex-1 min-w-0 flex flex-col gap-[3px]">
                <span className="text-[12px] text-ink-2 flex items-center gap-1.5">
                  <span className="min-w-0 truncate">
                    {r.notice ? `${r.from} 공지${urgent ? ' · 긴급' : r.reason ? ` · ${r.reason}` : ''}` : `${sourceName(r.school!.boardId)} 새 글`}
                  </span>
                  {!r.read && <span role="img" aria-label="안 읽음" className="w-1.5 h-1.5 rounded-full bg-urgent shrink-0" />}
                </span>
                <span
                  className={`text-[15px] leading-[21px] break-keep ${r.read ? 'font-medium text-ink-2' : 'font-semibold text-ink'}`}
                >
                  {r.title}
                </span>
              </span>
              <span className="pt-px text-[12px] text-ink-3 shrink-0">{when(r.ms)}</span>
            </button>
          );
        })
      ) : (
        <EmptyState icon="bell" title="새 알림이 없어요" description="안 읽은 과목 공지와 구독 중인 학교 공지가 여기에 모여요." />
      )}
    </SubScreen>
  );
};
