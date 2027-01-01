import React from 'react';
import { openExternal } from '../../services/appShell';
import { LMS_BASE } from '../../services/lmsAuth';
import { parseLectureDeadline, stripLectureProgress } from '../../services/lmsScraper';
import type { AssignmentItem, LectureItem, MaterialItem } from '../../types';
import { isActiveAssignment, isQuizItem } from '../../utils/lmsItems';
import { fileTypeOf, materialDeadline } from '../../utils/materials';
import { dayGap } from '../TodoAgenda';
import { DueRing, LectureProgressBar } from './DataGraphics';
import { V2Icon } from './Icons';
import { StatusPill } from './Primitives';

/* 학습 탭과 과목 상세가 같이 쓰는 LMS 목록 줄 (과제·퀴즈 / 온라인 강의 / 자료) */

const DOW = ['일', '월', '화', '수', '목', '금', '토'];
const hm = (ms: number) =>
  `${String(new Date(ms).getHours()).padStart(2, '0')}:${String(new Date(ms).getMinutes()).padStart(2, '0')}`;
export const mdOf = (ms: number) => `${new Date(ms).getMonth() + 1}/${new Date(ms).getDate()}`;
const mdw = (ms: number) => `${mdOf(ms)}(${DOW[new Date(ms).getDay()]})`;
const dueLabel = (ms: number, nowMs: number) => {
  if (!Number.isFinite(ms)) return '기한 없음';
  const dd = dayGap(ms, nowMs);
  return `${dd === 0 ? '오늘' : dd === 1 ? '내일' : mdw(ms)} ${hm(ms)}`;
};

/** 교수 이름 뒤 호칭 (LMS 이름에 이미 '교수'가 붙어 있으면 그대로) */
export const profLabel = (name?: string): string => (!name ? '' : /교수$/.test(name) ? name : `${name} 교수`);

/** 보조 줄 사이의 얇은 세로선 */
export const Sep: React.FC = () => (
  <span aria-hidden="true" className="inline-block w-px h-2.5 bg-current opacity-30 mx-1.5 shrink-0" />
);

export const CourseDot: React.FC<{ color: string }> = ({ color }) => (
  <span aria-hidden="true" className="w-[7px] h-[7px] rounded-[3px] shrink-0 mr-[5px]" style={{ backgroundColor: color }} />
);

/** 둥근 묶음 상자. indent면 구분선이 40px 앞 그림 뒤에서 시작 */
export const RowGroup: React.FC<{ indent?: boolean; faded?: boolean; children: React.ReactNode }> = ({ indent, faded, children }) => (
  <div
    className={`rounded-[16px] bg-surface overflow-hidden [&>*]:relative [&>*+*]:before:content-[''] [&>*+*]:before:absolute [&>*+*]:before:top-0 [&>*+*]:before:right-0 [&>*+*]:before:h-px [&>*+*]:before:bg-line ${
      indent ? '[&>*+*]:before:left-[66px]' : '[&>*+*]:before:left-3.5'
    } ${faded ? 'opacity-75' : ''}`}
  >
    {children}
  </div>
);

const rowClass = 'w-full flex gap-3 px-3.5 min-h-[58px] text-left text-ink active:bg-surface-2';
const titleClass = 'block text-[15px] leading-[20px] tracking-[-0.02em] break-keep';
const subClass = 'mt-0.5 flex items-center flex-wrap gap-y-0.5 text-[12.5px] leading-[17px] text-ink-3';

export const AssignmentRow: React.FC<{
  item: AssignmentItem;
  color: string;
  nowMs: number;
  manualDone?: boolean;
  /** 과목 상세에서는 과목 이름을 다시 쓰지 않음 */
  hideCourse?: boolean;
  onOpen: (a: AssignmentItem) => void;
}> = ({ item: a, color, nowMs, manualDone: manual, hideCourse, onOpen }) => {
  const dueMs = a.deadlineDate ? new Date(a.deadlineDate).getTime() : NaN;
  const manualDone = !a.isSubmitted && !!manual;
  const done = a.isSubmitted || manualDone;
  const quiz = isQuizItem(a);
  const active = isActiveAssignment(a, nowMs);
  const minsLeft = Number.isFinite(dueMs) ? (dueMs - nowMs) / 60_000 : Infinity;
  const scored = !!a.scoreText && a.scoreText !== '-' && a.scoreText !== '미채점';
  const label = a.isSubmitted
    ? scored
      ? a.scoreText
      : '제출 완료'
    : manualDone
      ? '직접 완료'
      : !active
        ? quiz
          ? '마감됨'
          : '마감 지남'
        : quiz
          ? '미응시'
          : '미제출';
  return (
    <button type="button" onClick={() => onOpen(a)} className={`${rowClass} items-center py-[11px]`}>
      <DueRing dueMs={Number.isFinite(dueMs) ? dueMs : null} done={done} nowMs={nowMs} />
      <span className="flex-1 min-w-0">
        <span className={`${titleClass} line-clamp-2 ${done ? 'font-medium text-ink-2' : 'font-semibold'}`}>{a.title}</span>
        <span className={subClass}>
          {!hideCourse && (
            <>
              <CourseDot color={color} />
              {a.courseNm}
              <Sep />
            </>
          )}
          {quiz ? '퀴즈' : '과제'}
          <Sep />
          {a.isSubmitted ? a.statusInfo || '완료' : dueLabel(dueMs, nowMs)}
        </span>
      </span>
      <StatusPill tone={done ? 'ok' : !active ? 'urgent' : minsLeft < 1440 ? 'solid' : 'line'}>{label}</StatusPill>
    </button>
  );
};

/** 기간 문자열의 시작·끝. 날짜가 하나뿐이면 끝만 (LMS 목록에는 대개 종료시한만 있음) */
const lecturePeriod = (raw: string): string => {
  const ds = Array.from((raw || '').matchAll(/(\d{4})[.\-/](\d{2})[.\-/](\d{2})/g)).map(m => `${+m[2]}/${+m[3]}`);
  if (!ds.length) return raw || '';
  return ds.length > 1 ? `${ds[0]}–${ds[ds.length - 1]}` : `${ds[0]}까지`;
};

export const LectureRow: React.FC<{
  item: LectureItem;
  color: string;
  nowMs: number;
  manualDone?: boolean;
  hideCourse?: boolean;
  onOpen: (l: LectureItem) => void;
}> = ({ item: l, color, nowMs, manualDone: manual, hideCourse, onOpen }) => {
  const endMs = parseLectureDeadline(l.periodStr);
  const ok = l.isAttended || !!manual;
  const past = Number.isFinite(endMs) && endMs <= nowMs;
  const dd = Number.isFinite(endMs) ? dayGap(endMs, nowMs) : Infinity;
  const period = lecturePeriod(l.periodStr);
  return (
    <button type="button" onClick={() => onOpen(l)} className={`${rowClass} py-[13px]`}>
      <span className="flex-1 min-w-0">
        <span className="flex items-center gap-2">
          <span className={`${titleClass} flex-1 min-w-0 line-clamp-2 font-semibold`}>{stripLectureProgress(l.title)}</span>
          {ok ? (
            <StatusPill tone="ok" icon="check">{l.isAttended ? '출석 인정' : '직접 완료'}</StatusPill>
          ) : (
            <StatusPill tone={dd <= 1 ? 'urgent' : dd <= 3 ? 'warn' : 'line'}>
              {!Number.isFinite(endMs) ? '진행 중' : past ? '기간 종료' : dd === 0 ? '오늘' : `D-${dd}`}
            </StatusPill>
          )}
        </span>
        <span className={subClass}>
          {!hideCourse && (
            <>
              <CourseDot color={color} />
              {l.courseNm}
            </>
          )}
          {!hideCourse && period && <Sep />}
          {period}
          {!ok && (
            <>
              {(!hideCourse || period) && <Sep />}
              미인정
            </>
          )}
        </span>
        <span className="mt-2 flex items-center gap-2.5">
          <LectureProgressBar percent={l.progressPercent} color={color} className="flex-1" />
          <b className="min-w-[42px] text-right text-[15px] font-extrabold tracking-[-0.03em]">{Math.round(l.progressPercent)}%</b>
        </span>
      </span>
    </button>
  );
};

const FILE_TONE: Record<string, string> = {
  PDF: 'bg-accent-soft text-accent-ink',
  ZIP: 'bg-info-soft text-info',
  XLS: 'bg-ok-soft text-ok',
  PPT: 'bg-soon-soft text-soon-ink',
  HWP: 'bg-info-soft text-info',
  DOC: 'bg-info-soft text-info',
};

/** 40px 확장자 배지. 제목에 확장자가 없으면 종류를 지어내지 않고 파일 그림만 */
export const FileBadge: React.FC<{ name: string }> = ({ name }) => {
  const type = fileTypeOf(name);
  return (
    <span
      aria-hidden="true"
      className={`w-10 h-10 rounded-[12px] grid place-items-center shrink-0 text-[11px] font-extrabold ${
        (type && FILE_TONE[type]) || 'bg-surface-2 text-ink-2'
      }`}
    >
      {type || <V2Icon name="file" size={18} />}
    </span>
  );
};

/** 자료 한 줄. 목록 응답에는 파일 주소가 없어 받기는 LMS 화면에서 한다 */
export const MaterialRow: React.FC<{ item: MaterialItem; nowMs: number }> = ({ item: m, nowMs }) => {
  const until = materialDeadline(m);
  const left = until === null ? null : dayGap(until, nowMs);
  return (
    <button
      type="button"
      onClick={() => openExternal(LMS_BASE)}
      aria-label={`${m.title}, LMS에서 받기`}
      className={`${rowClass} items-center py-[11px]`}
    >
      <FileBadge name={m.title} />
      <span className="flex-1 min-w-0">
        <span className={`${titleClass} line-clamp-2 font-semibold`}>{m.title}</span>
        <span className={subClass}>
          {until !== null && left !== null ? (
            until < nowMs ? (
              '열람 기간이 끝났어요'
            ) : (
              <>
                {mdOf(until)}까지 열람
                <Sep />
                <span className={left <= 3 ? 'text-soon-ink' : ''}>{left === 0 ? '오늘까지' : `D-${left}`}</span>
              </>
            )
          ) : (
            m.dateStr || 'LMS 강의 자료실'
          )}
        </span>
      </span>
      <V2Icon name="download" size={18} className="text-ink-3" />
    </button>
  );
};
