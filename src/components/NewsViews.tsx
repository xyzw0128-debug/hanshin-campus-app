import React, { useEffect, useState } from 'react';
import { HomepageData, HomepageNotice, NonsubjectProgram, SchoolNoticeDetail } from '../types';
import { displayEnd, programDetailUrl } from '../utils/nonsubject';
import { fetchSchoolNoticeDetail, noticeViewUrl } from '../services/homepageScraper';
import { SCHOOL_SOURCES, sourceById } from '../data/schoolSources';
import { schoolDate } from '../utils/schoolRead';
import { addAllDayToCalendar, addDeadlineToCalendar, openExternal } from '../services/appShell';
import { useNow } from '../hooks/useNow';
import { Badge, BottomSheet, FileTypeIcon, V2Icon } from './v2';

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

export type { ScheduleItem } from '../utils/schedule';
export { buildScheduleItems, groupSchedule } from '../utils/schedule';
import { ScheduleItem, todayIso } from '../utils/schedule';

const md = (iso: string) => {
  const [, m, d] = iso.split('-');
  return `${Number(m)}.${Number(d)}`;
};
export const formatRange = (i: ScheduleItem) => (i.startDate === i.endDate ? md(i.startDate) : `${md(i.startDate)} ~ ${md(i.endDate)}`);

/** 일정 상세 시트 (v2 BottomSheet): 기간 · D-day · 알림 토글 · 캘린더 추가 */
export const ScheduleSheet: React.FC<{ item: ScheduleItem | null; onClose: () => void; children?: React.ReactNode }> = ({
  item,
  onClose,
  children,
}) => {
  const nowMs = useNow().getTime();
  const today = todayIso(nowMs);
  const closed = item ? item.deadlineMs <= nowMs : false;
  const daysLeft = item
    ? Math.round((Date.UTC(...ymd(item.endDate)) - Date.UTC(...ymd(today))) / 86_400_000)
    : 0;
  const until = item
    ? Math.round((Date.UTC(...ymd(item.startDate)) - Date.UTC(...ymd(today))) / 86_400_000)
    : 0;
  const status = closed
    ? '지난 일정이에요.'
    : until > 0
      ? `${until}일 뒤에 시작해요.`
      : daysLeft <= 0
        ? '오늘이 마감이에요.'
        : `마감까지 ${daysLeft}일 남았어요.`;

  return (
    <BottomSheet open={Boolean(item)} onClose={onClose} ariaLabel={item?.title || '일정 상세'}>
      {item && (
        <div>
          <div className="flex items-start gap-2.5 pl-5 pr-3">
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-1.5 text-[13px] text-ink-2">
                <V2Icon name={item.program ? 'leaf' : 'cal'} size={14} className="text-accent-ink" />
                <span>{item.program ? '이룸 비교과' : item.source === 'hsctis' ? '종합정보 신청 기간' : '학사일정'}</span>
                {item.category && <Badge tone="accent">{item.category}</Badge>}
              </div>
              <h3 className="text-[20px] leading-[27px] font-bold text-ink mt-1 break-keep">{item.title}</h3>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="닫기"
              className="w-11 h-11 rounded-full inline-flex items-center justify-center text-ink"
            >
              <V2Icon name="close" size={20} />
            </button>
          </div>

          <div className="grid grid-cols-2 mx-5 mt-3.5 border-t border-line">
            <div className="py-2.5 pr-2.5 border-b border-line">
              <span className="block text-[11px] text-ink-2">기간</span>
              <b className="text-[13.5px] font-semibold text-ink">
                {item.program
                  ? `${longDateTime(item.program.applyStart)} ~ ${longDateTime(displayEnd(item.program.applyEnd))}`
                  : item.startDate === item.endDate
                    ? longDate(item.startDate)
                    : `${longDate(item.startDate)} ~ ${longDate(item.endDate)}`}
              </b>
            </div>
            <div className="py-2.5 pl-3 border-b border-l border-line">
              <span className="block text-[11px] text-ink-2">상태</span>
              <b className={`text-[13.5px] font-semibold ${closed ? 'text-ink-3' : 'text-accent-ink'}`}>
                {status}
              </b>
            </div>
          </div>

          {!closed && !item.program && (
            <p className="px-5 pt-2 text-[12px] text-ink-3">
              시각 정보가 없는 일정은 마지막 날 18시를 마감으로 계산해요.
            </p>
          )}

          {item.program && (
            <div className="px-5 pt-3">
              <ProgramFacts p={item.program} />
            </div>
          )}

          {children && <div className="px-5 pt-3">{children}</div>}

          <div className="px-5 pt-4 flex gap-2">
            {!closed && (
              <button
                type="button"
                onClick={() =>
                  (item.program
                    ? addDeadlineToCalendar({
                        title: item.title,
                        courseNm: '이룸 비교과 신청',
                        deadlineMs: item.deadlineMs,
                        deadlineStr: longDateTime(displayEnd(item.program.applyEnd)),
                      })
                    : // 날짜만 있는 일정이라 시작일~마지막 날 종일로 (18시는 마감 알림을 위한 기준일 뿐)
                      addAllDayToCalendar({
                        title: item.title,
                        kind: item.source === 'hsctis' ? '종합정보 신청 기간' : '학사일정',
                        startDate: item.startDate,
                        endDate: item.endDate,
                      })
                  ).catch(e => alert(e?.message || '캘린더를 열 수 없습니다.'))
                }
                className="flex-1 h-12 rounded-surface bg-accent text-on-accent text-[15px] font-bold inline-flex items-center justify-center gap-1.5"
              >
                <V2Icon name="calPlus" size={17} />
                캘린더에 추가
              </button>
            )}
            {!closed && item.source === 'hsctis' && (
              <button
                type="button"
                onClick={() => openExternal('https://hsctis.hs.ac.kr/')}
                className="flex-1 h-12 rounded-surface ring-1 ring-inset ring-line-strong text-[14.5px] font-semibold text-ink inline-flex items-center justify-center gap-1.5"
              >
                <V2Icon name="ext" size={16} />
                종합정보 열기
              </button>
            )}
            {item.program && (
              <button
                type="button"
                onClick={() => openExternal(programDetailUrl(item.program!.id))}
                className="flex-1 h-12 rounded-surface ring-1 ring-inset ring-line-strong text-[14.5px] font-semibold text-ink inline-flex items-center justify-center gap-1.5"
              >
                <V2Icon name="ext" size={16} />
                이룸에서 신청
              </button>
            )}
          </div>
        </div>
      )}
    </BottomSheet>
  );
};

const ProgramFacts: React.FC<{ p: NonsubjectProgram }> = ({ p }) => {
  const rows: Array<[string, string]> = [
    ['주관', p.org],
    ['교육', p.eduStart ? `${longDateTime(p.eduStart)} ~ ${longDateTime(p.eduEnd)}` : ''],
    ['대상', p.target],
    ['인원', p.capacity ? `신청 ${p.applicants ?? 0}명 / 정원 ${p.capacity}명` : p.applicants != null ? `신청 ${p.applicants}명` : ''],
    ['마일리지', p.mileage != null ? `${p.mileage}점` : ''],
  ].filter((r): r is [string, string] => !!r[1]);
  return (
    <div className="p-3.5 rounded-surface bg-surface">
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5 text-[13px]">
        {rows.map(([k, v]) => (
          <React.Fragment key={k}>
            <dt className="text-ink-2">{k}</dt>
            <dd className="text-ink font-medium break-keep">{v}</dd>
          </React.Fragment>
        ))}
      </dl>
    </div>
  );
};

const longDateTime = (s: string) => `${longDate(s.slice(0, 10))} ${s.slice(11)}`;

const longDate = (iso: string) => {
  const d = new Date(...ymd(iso));
  return `${d.getMonth() + 1}월 ${d.getDate()}일 (${'일월화수목금토'[d.getDay()]})`;
};

const ymd = (iso: string): [number, number, number] => {
  const [y, m, d] = iso.split('-').map(Number);
  return [y, m - 1, d];
};

// 학교 공지 온디맨드 상세 메모리 캐시 (15분)
const DETAIL_CACHE = new Map<string, { at: number; data: SchoolNoticeDetail }>();
const DETAIL_TTL_MS = 15 * 60 * 1000;

/**
 * 학교 공지 바텀시트 (v2):
 * - 열릴 때 `fetchSchoolNoticeDetail`로 본문·첨부·기기 내 3줄 요약을 온디맨드 조회
 * - 평문(`whitespace-pre-line`)으로만 렌더링(dangerouslySetInnerHTML 미사용)
 * - `us_read` 안 읽음으로 되돌리기 버튼 지원
 */
export const SchoolNoticeSheet: React.FC<{
  notice: HomepageNotice | null;
  isRead?: boolean;
  onSetRead?: (n: HomepageNotice, read: boolean) => void;
  onClose: () => void;
}> = ({ notice, isRead = true, onSetRead, onClose }) => {
  const [detail, setDetail] = useState<SchoolNoticeDetail | null>(null);
  const [loading, setLoading] = useState(false);

  const key = notice ? `${notice.boardId}_${notice.artclNo}` : '';

  useEffect(() => {
    if (!notice) {
      setDetail(null);
      setLoading(false);
      return;
    }
    const cached = DETAIL_CACHE.get(key);
    if (cached && Date.now() - cached.at < DETAIL_TTL_MS) {
      setDetail(cached.data);
      setLoading(false);
      return;
    }
    let cancelled = false;
    setDetail(null);
    setLoading(true);
    fetchSchoolNoticeDetail(notice)
      .then(res => {
        if (cancelled) return;
        DETAIL_CACHE.set(key, { at: Date.now(), data: res });
        setDetail(res);
      })
      .catch(() => {
        if (!cancelled) setDetail(null);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [key]);

  const src = notice ? sourceById(notice.boardId) : undefined;
  const board = src?.name;
  const where = !src || src.kind === 'k2' ? '학교 홈페이지' : `${src.name} 사이트`;
  const viewUrl = detail?.url || (notice ? noticeViewUrl(notice) : '');

  return (
    <BottomSheet open={Boolean(notice)} onClose={onClose} ariaLabel={notice?.title || '학교 공지'}>
      {notice && (
        <div>
          <div className="flex items-start gap-2.5 pl-5 pr-3">
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-1.5 flex-wrap text-[13px] text-ink-2">
                <V2Icon name="portal" size={14} className="text-accent-ink" />
                <span>{board || '학교 공지'}</span>
                {notice.pinned && <Badge tone="accent">고정</Badge>}
                <span className="ml-auto text-[12px] text-ink-3">{schoolDate(notice)}</span>
              </div>
              <h3 className="text-[20px] leading-[27px] font-bold text-ink mt-1 break-keep">
                {notice.title}
              </h3>
              {notice.author && <span className="text-[12px] text-ink-3">작성 · {notice.author}</span>}
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="닫기"
              className="w-11 h-11 rounded-full inline-flex items-center justify-center text-ink shrink-0"
            >
              <V2Icon name="close" size={20} />
            </button>
          </div>

          {/* 3줄 요약 */}
          {detail && detail.summaryLines.length > 0 && (
            <div className="px-5 pt-4">
              <h4 className="mb-2 text-[13px] font-semibold text-ink-2 flex items-center gap-1.5">
                <V2Icon name="spark" size={15} className="text-accent-ink" />
                3줄 요약
              </h4>
              <div className="rounded-surface bg-accent-soft px-3.5 py-3">
                <ol className="space-y-1.5">
                  {detail.summaryLines.slice(0, 3).map((line, i) => (
                    <li key={i} className="flex gap-2.5 text-[14px] leading-[20px] text-ink">
                      <span className="w-[18px] h-[18px] rounded-full bg-accent text-on-accent text-[11px] font-bold grid place-items-center shrink-0 mt-0.5">
                        {i + 1}
                      </span>
                      <span>{line}</span>
                    </li>
                  ))}
                </ol>
                <div className="mt-2 text-[11px] text-ink-2">
                  앱이 원문에서 핵심 문장을 추렸어요. 중요한 일정·조건은 원문을 확인하세요.
                </div>
              </div>
            </div>
          )}

          {/* 본문 (평문 렌더링) */}
          <div className="px-5 pt-4">
            <h4 className="mb-2 text-[13px] font-semibold text-ink-2 flex items-center gap-1.5">
              <V2Icon name="notice" size={15} className="text-accent-ink" />
              본문
            </h4>
            {loading ? (
              <div className="space-y-2 py-2">
                <div className="h-3.5 rounded bg-surface animate-pulse w-full" />
                <div className="h-3.5 rounded bg-surface animate-pulse w-5/6" />
                <div className="h-3.5 rounded bg-surface animate-pulse w-2/3" />
              </div>
            ) : detail?.bodyText ? (
              <div className="text-[14px] leading-[22px] text-ink whitespace-pre-line">
                {detail.bodyText}
              </div>
            ) : (
              <p className="text-[13.5px] text-ink-2 leading-[20px]">
                {notice.extUrl
                  ? '외부 언론 기사 링크예요. 아래 원문 보기로 이동해 확인하세요.'
                  : `본문을 미리 불러오지 못했어요. ${where}에서 원문을 확인할 수 있어요.`}
              </p>
            )}
          </div>

          {/* 첨부 파일 */}
          {detail && detail.attachments.length > 0 && (
            <div className="px-5 pt-4">
              <h4 className="mb-2 text-[13px] font-semibold text-ink-2 flex items-center gap-1.5">
                <V2Icon name="file" size={15} className="text-accent-ink" />
                첨부 파일 <span className="text-ink-3">{detail.attachments.length}</span>
              </h4>
              <div className="space-y-1.5">
                {detail.attachments.map((f, i) => (
                  <button
                    key={`${f.name}-${i}`}
                    type="button"
                    onClick={() => openExternal(f.url)}
                    className="w-full px-3 py-2.5 min-h-[52px] rounded-surface border border-line flex items-center gap-2.5 text-left active:bg-surface"
                  >
                    <FileTypeIcon fileName={f.name} />
                    <span className="flex-1 min-w-0">
                      <b className="block text-[14px] font-semibold text-ink truncate">{f.name}</b>
                      <span className="block text-[11px] text-ink-3">눌러서 내려받기</span>
                    </span>
                    <V2Icon name="download" size={18} className="text-ink-2" />
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="px-5 pt-4 flex gap-2">
            <button
              type="button"
              onClick={() => openExternal(viewUrl)}
              className="flex-1 h-12 rounded-surface bg-accent text-on-accent text-[15px] font-bold inline-flex items-center justify-center gap-1.5"
            >
              <V2Icon name="ext" size={17} />
              원문 보기
            </button>
            {onSetRead && (
              <button
                type="button"
                onClick={() => onSetRead(notice, !isRead)}
                className="h-12 px-4 rounded-surface bg-surface-2 text-ink text-[14px] font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap"
              >
                <V2Icon name={isRead ? 'eyeOff' : 'check'} size={16} />
                {isRead ? '안 읽음' : '읽음'}
              </button>
            )}
          </div>
        </div>
      )}
    </BottomSheet>
  );
};
