import React from 'react';
import { Tint } from './Tint';

/* 오늘 탭(로그인 후·전)의 펼친 목록 줄 */

export type TagTone = 'accent' | 'urgent' | 'soon' | 'info' | 'ok' | 'mute';

const TAG_CLASS: Record<TagTone, string> = {
  accent: 'bg-accent-soft text-accent-ink',
  urgent: 'bg-urgent-soft text-urgent',
  soon: 'bg-soon-soft text-soon-ink',
  info: 'bg-info-soft text-info',
  ok: 'bg-ok-soft text-ok',
  mute: 'bg-bg text-ink-2 ring-1 ring-inset ring-line',
};

/** 학교 소식 출처 묶음별 태그 색 */
export const GROUP_TAG_TONE = { school: 'info', life: 'ok', dept: 'accent', outside: 'mute' } as const;

/** 소식·일정 한 줄: [태그] 제목 / 보조 글 · 안 읽음 점 */
export const HomeNewsRow: React.FC<{
  tag: string;
  tone?: TagTone;
  /** 일정 카테고리처럼 정해진 색을 쓸 때 (CSS 색) */
  tagColor?: string;
  title: string;
  meta: React.ReactNode;
  dotColor?: string;
  unread?: boolean;
  onClick: () => void;
}> = ({ tag, tone = 'accent', tagColor, title, meta, dotColor, unread, onClick }) => (
  <button
    type="button"
    onClick={onClick}
    className="w-full py-2.5 min-h-[46px] flex items-start gap-2 text-left border-b border-line last:border-b-0 active:bg-surface"
  >
    <span
      className={`relative isolate shrink-0 mt-px max-w-[84px] truncate px-1.5 py-0.5 rounded-[6px] text-[11px] leading-[15px] font-bold ${tagColor ? '' : TAG_CLASS[tone]}`}
      style={tagColor ? { color: tagColor } : undefined}
    >
      {tagColor && <Tint color={tagColor} pct={16} />}
      {tag}
    </span>
    <span className="flex-1 min-w-0">
      <span className={`block text-[13.5px] leading-[19px] truncate ${unread === false ? 'font-medium text-ink-2' : 'font-semibold text-ink'}`}>
        {title}
      </span>
      <span className="mt-px flex items-center gap-[5px] text-[12px] leading-4 text-ink-3">
        {dotColor && <span aria-hidden="true" className="w-[7px] h-[7px] rounded-[3px] shrink-0" style={{ backgroundColor: dotColor }} />}
        <span className="truncate">{meta}</span>
      </span>
    </span>
    {unread && <span role="img" aria-label="안 읽음" className="mt-2 w-1.5 h-1.5 rounded-full bg-accent shrink-0" />}
  </button>
);
