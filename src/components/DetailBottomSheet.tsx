import React from 'react';
import { AssignmentItem, LectureItem, NoticeItem } from '../types';
import { LMS_BASE } from '../services/lmsAuth';
import { addDeadlineToCalendar, openExternal } from '../services/appShell';
import { parseLectureDeadline, stripLectureProgress } from '../services/lmsScraper';
import { noticeBoard, noticeTag } from '../utils/noticeReason';
import { useNow } from '../hooks/useNow';
import { deadlineStatus } from '../utils/date';
import { isQuizItem } from '../utils/lmsItems';
import { courseColorVar } from '../utils/subjectTheme';
import { Badge, BottomSheet, DeadlineRing, FileTypeIcon, LectureProgressBar, V2Icon } from './v2';

interface DetailBottomSheetProps {
  assignment: AssignmentItem | null;
  lecture?: LectureItem | null;
  notice: NoticeItem | null;
  courseColorIndex?: number;
  /** SQLite us_item_flag 상태 */
  itemDone?: boolean;
  itemHidden?: boolean;
  onToggleItemFlag?: (itemId: string, flag: 'done' | 'hidden', next: boolean) => void;
  /** SQLite us_read 상태 (공지 안 읽음 되돌리기 · 읽음 표시) */
  noticeRead?: boolean;
  onSetNoticeRead?: (notice: NoticeItem, read: boolean) => void;
  /** 직접 중요 표시·해제 (자동으로 찾은 이유보다 우선) */
  onSetNoticeImportant?: (notice: NoticeItem, important: boolean) => void;
  onOpenCourse?: (courseId: string) => void;
  onClose: () => void;
  /** 먼저 볼 것: 있으면 '확인했어요' 버튼 표시 */
  onConfirmNotice?: () => void;
  /** 공지 본문을 지금 받는 중 */
  bodyLoading?: boolean;
}

/**
 * 한신대 앱 v2.0 항목 상세 바텀시트 (과제·퀴즈 / 온라인 강의 / 과목 공지).
 * - `BottomSheet` 기반으로 안드로이드 뒤로가기(`useBackHandler`) + 아래 드래그 닫기 지원
 * - SQLite `us_item_flag`(수동 완료·숨김), `us_read`(안 읽음 되돌리기), `attachmentLinks` 직접 열기 연동
 * - 본문은 평문(`whitespace-pre-line`)으로만 렌더링(dangerouslySetInnerHTML 금지)
 */
export const DetailBottomSheet: React.FC<DetailBottomSheetProps> = ({
  assignment,
  lecture = null,
  notice,
  courseColorIndex,
  itemDone = false,
  itemHidden = false,
  onToggleItemFlag,
  noticeRead = false,
  onSetNoticeRead,
  onSetNoticeImportant,
  onOpenCourse,
  onClose,
  onConfirmNotice,
  bodyLoading,
}) => {
  const isOpen = Boolean(assignment || lecture || notice);
  const now = useNow();
  const nowMs = now.getTime();
  const cc = typeof courseColorIndex === 'number' ? courseColorVar(courseColorIndex) : 'var(--accent)';

  // 과제 계산
  const deadlineMs = assignment?.deadlineDate ? new Date(assignment.deadlineDate).getTime() : NaN;
  const expired = Number.isFinite(deadlineMs) && deadlineMs <= nowMs;
  const effectiveDone = Boolean(assignment?.isSubmitted || itemDone);
  const timeLeftText = assignment ? deadlineStatus(deadlineMs, effectiveDone, now).timeLeftText : '';
  const statusLabel = assignment?.isSubmitted
    ? '제출 완료'
    : itemDone
      ? '직접 완료'
      : assignment && isQuizItem(assignment)
        ? expired
          ? '마감됨'
          : '미응시'
        : expired
          ? '마감 지남'
          : '미제출';
  const canAddCalendar = !!assignment && !effectiveDone && Number.isFinite(deadlineMs) && deadlineMs > nowMs;

  // 강의 계산
  const lecEndMs = lecture ? parseLectureDeadline(lecture.periodStr) : NaN;
  const lecDone = Boolean(lecture?.isAttended || itemDone);
  const lecTitle = lecture ? stripLectureProgress(lecture.title) : '';

  // 공지 첨부 링크 병합 (1단계 attachmentLinks 우선, 없으면 이름만)
  const noticeFiles = notice
    ? notice.attachmentLinks && notice.attachmentLinks.length > 0
      ? notice.attachmentLinks
      : (notice.attachments || []).map(name => ({ name, url: '' }))
    : [];

  const ariaLabel = assignment?.title || lecTitle || notice?.title || '상세 보기';

  return (
    <BottomSheet open={isOpen} onClose={onClose} ariaLabel={ariaLabel}>
      {/* ================= 과제 · 퀴즈 ================= */}
      {assignment && (
        <div>
          <div className="flex items-start gap-2.5 pl-5 pr-3">
            <div className="flex-1 min-w-0 flex flex-col gap-1.5 pt-0.5">
              <div className="flex items-center gap-1.5 flex-wrap text-[13px] text-ink-2">
                <i aria-hidden="true" className="w-[9px] h-[9px] rounded-[2px] inline-block" style={{ backgroundColor: cc }} />
                <span>{assignment.courseNm}</span>
                <span>·</span>
                <span>{isQuizItem(assignment) ? '퀴즈' : '과제'}</span>
                <Badge tone={effectiveDone ? 'ok' : expired ? 'urgent' : 'soon'}>{statusLabel}</Badge>
              </div>
              <h3 className="text-[20px] leading-[27px] font-bold tracking-[-0.01em] text-ink">
                {assignment.title}
              </h3>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="닫기"
              className="w-11 h-11 rounded-full inline-flex items-center justify-center text-ink active:bg-surface-2 shrink-0"
            >
              <V2Icon name="close" size={21} />
            </button>
          </div>

          <div className="mx-5 mt-3.5 p-3.5 rounded-surface bg-surface flex items-center gap-3.5">
            <DeadlineRing
              dueMs={Number.isFinite(deadlineMs) ? deadlineMs : null}
              done={effectiveDone}
              size={48}
              nowMs={nowMs}
            />
            <div className="flex-1 min-w-0">
              <b
                className={`block text-[21px] leading-[26px] font-bold tracking-[-0.02em] ${
                  effectiveDone ? 'text-ok' : expired ? 'text-urgent' : 'text-ink'
                }`}
              >
                {effectiveDone ? (assignment.scoreText && assignment.scoreText !== '-' ? assignment.scoreText : statusLabel) : timeLeftText || statusLabel}
              </b>
              <span className="block text-[12px] text-ink-2 mt-0.5">
                {assignment.deadlineStr || '마감 기한 없음'}
                {assignment.scoreText && assignment.scoreText !== '-' ? ` · 배점 ${assignment.scoreText}` : ''}
              </span>
            </div>
          </div>

          <div className="px-5 pt-4">
            <h4 className="mb-2 text-[13px] font-semibold text-ink-2 flex items-center gap-1.5">
              <V2Icon name="assign" size={15} className="text-accent-ink" />
              {isQuizItem(assignment) ? '퀴즈 설명' : '과제 설명'}
            </h4>
            <div className="text-[14px] leading-[22px] text-ink whitespace-pre-line">
              {assignment.description || '상세 지침이 없습니다.'}
            </div>
          </div>

          {/* SQLite us_item_flag: 수동 완료 / 숨김 */}
          {onToggleItemFlag && (
            <div className="px-5 pt-4 flex gap-2">
              {!assignment.isSubmitted && (
                <button
                  type="button"
                  onClick={() => onToggleItemFlag(assignment.id, 'done', !itemDone)}
                  className={`flex-1 h-10 px-3 rounded-surface text-[13px] font-semibold inline-flex items-center justify-center gap-1.5 ${
                    itemDone ? 'bg-ok-soft text-ok' : 'bg-surface text-ink-2'
                  }`}
                >
                  <V2Icon name="check" size={15} />
                  {itemDone ? '직접 완료 해제' : '직접 완료 표시'}
                </button>
              )}
              <button
                type="button"
                onClick={() => onToggleItemFlag(assignment.id, 'hidden', !itemHidden)}
                className={`flex-1 h-10 px-3 rounded-surface text-[13px] font-semibold inline-flex items-center justify-center gap-1.5 ${
                  itemHidden ? 'bg-accent-soft text-accent-ink' : 'bg-surface text-ink-2'
                }`}
              >
                <V2Icon name={itemHidden ? 'eye' : 'eyeOff'} size={15} />
                {itemHidden ? '숨김 해제' : '목록에서 숨기기'}
              </button>
            </div>
          )}

          <div className="px-5 pt-4 flex gap-2">
            {onOpenCourse && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenCourse(assignment.courseId);
                }}
                className="h-12 px-3.5 rounded-surface ring-1 ring-inset ring-line-strong text-[14px] font-semibold text-ink whitespace-nowrap"
              >
                과목 보기
              </button>
            )}
            {canAddCalendar && (
              <button
                type="button"
                onClick={() =>
                  addDeadlineToCalendar({
                    title: assignment.title,
                    courseNm: assignment.courseNm,
                    deadlineMs,
                    deadlineStr: assignment.deadlineStr,
                  }).catch(e => alert(e?.message || '캘린더를 열 수 없습니다.'))
                }
                aria-label="캘린더에 추가"
                className="h-12 px-3.5 rounded-surface bg-surface text-ink text-[14px] font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
              >
                <V2Icon name="calPlus" size={17} />
                캘린더
              </button>
            )}
            <button
              type="button"
              onClick={() => openExternal(LMS_BASE)}
              className="flex-1 h-12 px-4 rounded-surface bg-accent text-on-accent text-[15px] font-bold inline-flex items-center justify-center gap-1.5"
            >
              <V2Icon name="ext" size={17} />
              {isQuizItem(assignment) ? 'LMS에서 응시' : 'LMS에서 열기'}
            </button>
          </div>
        </div>
      )}

      {/* ================= 온라인 강의 ================= */}
      {lecture && !assignment && (
        <div>
          <div className="flex items-start gap-2.5 pl-5 pr-3">
            <div className="flex-1 min-w-0 flex flex-col gap-1.5 pt-0.5">
              <div className="flex items-center gap-1.5 flex-wrap text-[13px] text-ink-2">
                <i aria-hidden="true" className="w-[9px] h-[9px] rounded-[2px] inline-block" style={{ backgroundColor: cc }} />
                <span>{lecture.courseNm}</span>
                <span>·</span>
                <span>온라인 강의</span>
                <Badge tone={lecDone ? 'ok' : 'line'}>
                  {lecture.isAttended ? '출석 인정' : itemDone ? '직접 완료' : '미인정'}
                </Badge>
              </div>
              <h3 className="text-[20px] leading-[27px] font-bold tracking-[-0.01em] text-ink">
                {lecTitle}
              </h3>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="닫기"
              className="w-11 h-11 rounded-full inline-flex items-center justify-center text-ink active:bg-surface-2 shrink-0"
            >
              <V2Icon name="close" size={21} />
            </button>
          </div>

          <div className="mx-5 mt-3.5 p-3.5 rounded-surface bg-surface">
            <div className="flex items-baseline justify-between mb-2">
              <b className="text-[24px] font-bold text-ink">{Math.round(lecture.progressPercent)}%</b>
              <span className="text-[12.5px] text-ink-2">
                {lecDone ? '출석 인정 완료' : `출석 인정까지 ${Math.max(0, 100 - Math.round(lecture.progressPercent))}%`}
              </span>
            </div>
            <LectureProgressBar percent={lecture.progressPercent} color={cc} height={8} />
          </div>

          <div className="grid grid-cols-2 mx-5 mt-3.5 border-t border-line">
            <div className="py-2.5 pr-2.5 border-b border-line">
              <span className="block text-[11px] text-ink-2">수강 기간</span>
              <b className="text-[13.5px] font-semibold text-ink">{lecture.periodStr || '-'}</b>
            </div>
            <div className="py-2.5 pl-3 border-b border-l border-line">
              <span className="block text-[11px] text-ink-2">상태</span>
              <b className={`text-[13.5px] font-semibold ${lecDone ? 'text-ok' : 'text-ink'}`}>
                {lecture.statusInfo || (lecDone ? '출석 인정' : '수강 전/진행 중')}
              </b>
            </div>
          </div>

          <div className="mx-5 mt-3.5 px-3.5 py-3 rounded-surface bg-surface flex gap-2.5 text-[13px] leading-[19px] text-ink-2">
            <V2Icon name="shield" size={18} className="shrink-0 mt-0.5" />
            <span>앱은 진도율만 읽어 와요. 강의는 LMS에서 들어야 출석으로 인정돼요.</span>
          </div>

          {onToggleItemFlag && (
            <div className="px-5 pt-3 flex gap-2">
              <button
                type="button"
                onClick={() => onToggleItemFlag(lecture.id, 'hidden', !itemHidden)}
                className={`flex-1 h-10 px-3 rounded-surface text-[13px] font-semibold inline-flex items-center justify-center gap-1.5 ${
                  itemHidden ? 'bg-accent-soft text-accent-ink' : 'bg-surface text-ink-2'
                }`}
              >
                <V2Icon name={itemHidden ? 'eye' : 'eyeOff'} size={15} />
                {itemHidden ? '숨김 해제' : '목록에서 숨기기'}
              </button>
            </div>
          )}

          <div className="px-5 pt-4 flex gap-2">
            {onOpenCourse && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenCourse(lecture.courseId);
                }}
                className="h-12 px-4 rounded-surface ring-1 ring-inset ring-line-strong text-[14px] font-semibold text-ink whitespace-nowrap"
              >
                과목 보기
              </button>
            )}
            {Number.isFinite(lecEndMs) && !lecDone && lecEndMs > nowMs && (
              <button
                type="button"
                onClick={() =>
                  addDeadlineToCalendar({
                    title: lecTitle,
                    courseNm: lecture.courseNm,
                    deadlineMs: lecEndMs,
                    deadlineStr: lecture.periodStr,
                  }).catch(e => alert(e?.message || '캘린더를 열 수 없습니다.'))
                }
                className="h-12 px-3.5 rounded-surface bg-surface text-ink text-[14px] font-semibold inline-flex items-center gap-1.5"
              >
                <V2Icon name="calPlus" size={17} />
                캘린더
              </button>
            )}
            <button
              type="button"
              onClick={() => openExternal(LMS_BASE)}
              className="flex-1 h-12 px-4 rounded-surface bg-accent text-on-accent text-[15px] font-bold inline-flex items-center justify-center gap-1.5"
            >
              <V2Icon name="play" size={17} />
              {lecture.progressPercent > 0 && lecture.progressPercent < 100
                ? '이어서 듣기'
                : lecture.progressPercent === 0
                  ? '강의 듣기'
                  : '다시 보기'}
            </button>
          </div>
        </div>
      )}

      {/* ================= 과목 공지 ================= */}
      {notice && !assignment && !lecture && (
        <div>
          <div className="flex items-start gap-2.5 pl-5 pr-3">
            <div className="flex-1 min-w-0 flex flex-col gap-1.5 pt-0.5">
              <div className="flex items-center gap-1.5 flex-wrap text-[13px] text-ink-2">
                <i aria-hidden="true" className="w-[9px] h-[9px] rounded-[2px] inline-block" style={{ backgroundColor: cc }} />
                <span>{notice.courseNm}</span>
                {noticeBoard(notice) !== '과목' && <Badge tone="accent">{noticeBoard(notice)}</Badge>}
                {noticeTag(notice) && <Badge tone="soon">{noticeTag(notice)}</Badge>}
                <span className="ml-auto text-[12px] text-ink-3">{notice.dateStr || '최근'}</span>
              </div>
              <h3 className="text-[20px] leading-[27px] font-bold tracking-[-0.01em] text-ink">
                {notice.title}
              </h3>
              {notice.author && <span className="text-[12px] text-ink-3">작성자 · {notice.author}</span>}
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="닫기"
              className="w-11 h-11 rounded-full inline-flex items-center justify-center text-ink active:bg-surface-2 shrink-0"
            >
              <V2Icon name="close" size={21} />
            </button>
          </div>

          {/* 3줄 요약 (기기 내 규칙 요약) */}
          {notice.summaryLines && notice.summaryLines.filter(Boolean).length > 0 && (
            <div className="px-5 pt-4">
              <h4 className="mb-2 text-[13px] font-semibold text-ink-2 flex items-center gap-1.5">
                <V2Icon name="spark" size={15} className="text-accent-ink" />
                핵심 요약
              </h4>
              <div className="rounded-surface bg-accent-soft px-3.5 py-3">
                <ol className="space-y-1.5">
                  {notice.summaryLines.filter(Boolean).slice(0, 3).map((line, i) => (
                    <li key={i} className="flex gap-2.5 text-[14px] leading-[20px] text-ink">
                      <span className="w-[18px] h-[18px] rounded-full bg-accent text-on-accent text-[11px] font-bold grid place-items-center shrink-0 mt-0.5">
                        {i + 1}
                      </span>
                      <span>{line}</span>
                    </li>
                  ))}
                </ol>
                <div className="mt-2 text-[11px] text-ink-2">
                  기기 안에서 핵심 문장을 추렸어요. 중요한 내용은 아래 본문과 원문을 확인하세요.
                </div>
              </div>
            </div>
          )}

          {/* 본문 (평문 렌더링 — dangerouslySetInnerHTML 미사용) */}
          <div className="px-5 pt-4">
            <h4 className="mb-2 text-[13px] font-semibold text-ink-2 flex items-center gap-1.5">
              <V2Icon name="notice" size={15} className="text-accent-ink" />
              본문
            </h4>
            {notice.fullBody && notice.fullBody !== notice.title ? (
              <div className="text-[14px] leading-[22px] text-ink whitespace-pre-line">
                {notice.fullBody}
              </div>
            ) : (
              <p className="text-[13.5px] text-ink-3">
                {bodyLoading ? '본문을 가져오고 있어요...' : '본문을 가져오지 못했어요. LMS에서 볼 수 있어요.'}
              </p>
            )}
          </div>

          {/* 첨부파일 (1단계 attachmentLinks 직접 열기 지원) */}
          {noticeFiles.length > 0 && (
            <div className="px-5 pt-4">
              <h4 className="mb-2 text-[13px] font-semibold text-ink-2 flex items-center gap-1.5">
                <V2Icon name="file" size={15} className="text-accent-ink" />
                첨부 파일 <span className="text-ink-3">{noticeFiles.length}</span>
              </h4>
              <div className="space-y-1.5">
                {noticeFiles.map((f, i) => (
                  <button
                    key={`${f.name}-${i}`}
                    type="button"
                    onClick={() => openExternal(f.url || LMS_BASE)}
                    className="w-full px-3 py-2.5 min-h-[52px] rounded-surface border border-line flex items-center gap-2.5 text-left active:bg-surface"
                  >
                    <FileTypeIcon fileName={f.name} />
                    <span className="flex-1 min-w-0">
                      <b className="block text-[14px] font-semibold text-ink truncate">{f.name}</b>
                      <span className="block text-[11px] text-ink-3">
                        {f.url ? '눌러서 바로 열기' : 'LMS에서 내려받기'}
                      </span>
                    </span>
                    <V2Icon name={f.url ? 'download' : 'ext'} size={18} className="text-ink-2" />
                  </button>
                ))}
              </div>
            </div>
          )}

          {onSetNoticeImportant && (
            <div className="px-5 pt-4">
              <button
                type="button"
                aria-pressed={!!noticeTag(notice)}
                onClick={() => onSetNoticeImportant(notice, !noticeTag(notice))}
                className="w-full h-11 rounded-surface bg-surface text-ink text-[14px] font-semibold inline-flex items-center justify-center gap-1.5 active:bg-surface-2"
              >
                <V2Icon name="flag" size={16} className={noticeTag(notice) ? 'text-soon-ink' : 'text-ink-3'} />
                {noticeTag(notice) ? '중요 표시 해제' : '중요 표시'}
              </button>
            </div>
          )}

          {onConfirmNotice && (
            <p className="px-5 pt-3 text-[12.5px] text-ink-3">
              확인을 누를 때까지 중요 공지 상단에 남아 있어요.
            </p>
          )}

          <div className="px-5 pt-4 flex gap-2">
            <button
              type="button"
              onClick={() => openExternal(LMS_BASE)}
              className="h-12 px-4 rounded-surface ring-1 ring-inset ring-line-strong text-[14px] font-semibold text-ink inline-flex items-center justify-center gap-1.5 whitespace-nowrap"
            >
              <V2Icon name="ext" size={16} />
              원문 보기
            </button>
            {onConfirmNotice ? (
              <button
                type="button"
                onClick={onConfirmNotice}
                className="flex-1 h-12 px-4 rounded-surface bg-accent text-on-accent text-[15px] font-bold inline-flex items-center justify-center gap-1.5"
              >
                <V2Icon name="check" size={17} />
                확인했어요
              </button>
            ) : (
              onSetNoticeRead && (
                <button
                  type="button"
                  onClick={() => onSetNoticeRead(notice, !noticeRead)}
                  className={`flex-1 h-12 px-4 rounded-surface text-[15px] font-bold inline-flex items-center justify-center gap-1.5 ${
                    noticeRead
                      ? 'bg-surface-2 text-ink'
                      : 'bg-accent text-on-accent'
                  }`}
                >
                  <V2Icon name={noticeRead ? 'eyeOff' : 'check'} size={17} />
                  {noticeRead ? '안 읽음으로 되돌리기' : '읽음으로 표시'}
                </button>
              )
            )}
          </div>
        </div>
      )}
    </BottomSheet>
  );
};
