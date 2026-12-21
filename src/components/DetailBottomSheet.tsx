import React, { useState, useRef, useEffect } from 'react';
import { AssignmentItem, NoticeItem } from '../types';
import { ExternalLink, Paperclip, CalendarPlus } from 'lucide-react';
import { LMS_BASE } from '../services/lmsAuth';
import { addDeadlineToCalendar } from '../services/appShell';
import { noticeReason } from '../utils/noticeReason';
import { useNow } from '../hooks/useNow';
import { deadlineStatus } from '../utils/date';
import { urgencyOf, URGENCY_TEXT } from '../utils/urgency';
import { isQuizItem } from '../utils/lmsItems';

interface DetailBottomSheetProps {
  assignment: AssignmentItem | null;
  notice: NoticeItem | null;
  onClose: () => void;
  /** 먼저 볼 것: 있으면 '확인했어요' 버튼을 보여 줌 (창을 닫기만 하면 그대로 남음) */
  onConfirmNotice?: () => void;
  /** 공지 본문을 지금 받는 중 */
  bodyLoading?: boolean;
}

export const DetailBottomSheet: React.FC<DetailBottomSheetProps> = ({
  assignment,
  notice,
  onClose,
  onConfirmNotice,
  bodyLoading,
}) => {
  const isOpen = Boolean(assignment || notice);
  // 남은 시간·제출 상태는 동기화 때 저장한 글자가 아니라 지금 시각으로 계산 (열어 둔 동안에도 매 분 갱신)
  const now = useNow();
  const deadlineMs = assignment?.deadlineDate ? new Date(assignment.deadlineDate).getTime() : NaN;
  const expired = deadlineMs <= now.getTime();
  const timeLeftText = assignment ? deadlineStatus(deadlineMs, assignment.isSubmitted, now).timeLeftText : '';
  // 퀴즈는 마감이 지나면 "마감됨", 그 전에는 "미응시"
  const statusLabel = assignment?.isSubmitted
    ? '제출완료'
    : assignment && isQuizItem(assignment)
    ? expired
      ? '마감됨'
      : '미응시'
    : '미제출';
  // 마감이 남은 미제출 과제·퀴즈만 캘린더에 추가 가능
  const canAddCalendar = !!assignment && !assignment.isSubmitted && deadlineMs > now.getTime();

  const [dragY, setDragY] = useState(0);
  const [isDragging, setIsDragging] = useState(false);
  const startYRef = useRef(0);

  const handleTouchStart = (e: React.TouchEvent) => {
    startYRef.current = e.touches[0].clientY;
    setIsDragging(true);
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    if (!isDragging) return;
    const delta = e.touches[0].clientY - startYRef.current;
    if (delta > 0) setDragY(delta);
  };

  const handleTouchEnd = () => {
    if (dragY > 100) onClose();
    setDragY(0);
    setIsDragging(false);
  };

  return (
    <>
      <div
        onClick={onClose}
        className={`absolute inset-0 bg-black/40 backdrop-blur-[1px] z-30 transition-opacity ${
          isOpen ? 'opacity-100' : 'opacity-0 pointer-events-none'
        }`}
      />

      <div
        className={`bottom-sheet absolute inset-x-0 bottom-0 max-h-[85%] bg-surface-container rounded-t-sheet z-40 flex flex-col p-5 overflow-hidden ${
          isOpen ? '' : 'closed'
        }`}
        style={isOpen && isDragging ? { transform: `translateY(${dragY}px)` } : undefined}
      >
        <div
          className="-mt-3 mb-2 py-3 cursor-pointer"
          onClick={onClose}
          onTouchStart={handleTouchStart}
          onTouchMove={handleTouchMove}
          onTouchEnd={handleTouchEnd}
        >
          <div className="w-8 h-1 bg-outline rounded-full mx-auto" />
        </div>

        <div className="flex-1 overflow-y-auto no-scrollbar space-y-3.5 pb-4">
          {assignment && (
            <>
              <div className="flex items-center justify-between">
                <span
                  className={`px-2 py-1 text-label-s rounded-chip ${
                    assignment.isSubmitted ? 'bg-done-container text-done' : 'bg-urgent-container text-urgent'
                  }`}
                >
                  {statusLabel}
                </span>
                <span className="text-label-m text-on-surface-muted">{assignment.courseNm}</span>
              </div>

              <h3 className="text-title-m text-on-surface">{assignment.title}</h3>

              <div className="text-body-s text-on-surface-muted space-y-1.5 bg-surface-container-high p-3 rounded-control">
                <div className="flex justify-between">
                  <span>마감 기한</span>
                  <b className="text-on-surface font-semibold">{assignment.deadlineStr}</b>
                </div>
                <div className="flex justify-between">
                  <span>남은 시간</span>
                  <b className={URGENCY_TEXT[urgencyOf(deadlineMs, assignment.isSubmitted, now.getTime())]}>
                    {timeLeftText}
                  </b>
                </div>
                <div className="flex justify-between">
                  <span>배점</span>
                  <b className="text-on-surface font-semibold">{assignment.scoreText}</b>
                </div>
              </div>

              <div>
                <h4 className="text-label-m text-on-surface-muted mb-1">상세 내용</h4>
                <div className="text-body-m text-on-surface bg-surface-container-high p-3.5 rounded-control whitespace-pre-line">
                  {assignment.description || '상세 지침이 없습니다.'}
                </div>
              </div>
            </>
          )}

          {notice && (
            <>
              <div>
                {noticeReason(notice) && <p className="text-body-m font-bold text-soon">{noticeReason(notice)}</p>}
                <h3 className="text-[18px] leading-[25px] font-bold text-on-surface break-keep">{notice.title}</h3>
              </div>
              <div className="text-body-m text-on-surface-muted space-y-1 bg-surface-container-high px-3.5 py-3 rounded-control">
                {[
                  ['보낸 곳', notice.courseNm],
                  ['등록일', notice.dateStr || '최근'],
                  ['작성자', notice.author],
                ].map(([k, v]) =>
                  v ? (
                    <div key={k} className="flex justify-between gap-3">
                      <span className="flex-none">{k}</span>
                      <b className="text-on-surface font-semibold text-right">{v}</b>
                    </div>
                  ) : null
                )}
              </div>
              {notice.fullBody && notice.fullBody !== notice.title ? (
                <div className="text-body-m text-on-surface bg-surface-container-high p-3.5 rounded-control whitespace-pre-line">{notice.fullBody}</div>
              ) : (
                <p className="text-body-m text-on-surface-muted">{bodyLoading ? '본문을 가져오고 있어요.' : '본문을 가져오지 못했어요. LMS에서 볼 수 있어요.'}</p>
              )}
              {notice.attachments && notice.attachments.length > 0 && (
                <div className="space-y-1">
                  <h4 className="text-label-m text-on-surface-muted">첨부파일</h4>
                  {notice.attachments.map((file, i) => (
                    <div
                      key={i}
                      className="p-3 bg-surface-container-high rounded-control flex items-center justify-between text-body-s"
                    >
                      <span className="truncate text-on-surface flex items-center gap-1.5">
                        <Paperclip className="w-4 h-4 text-on-surface-muted" />
                        {file}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
        </div>

        {onConfirmNotice && <p className="pb-3 text-body-m text-on-surface-muted">확인을 누를 때까지 맨 위에 남아 있어요.</p>}
        <div className={`flex gap-2 ${onConfirmNotice ? '' : 'pt-3 border-t border-outline-variant'}`}>
          <a
            href={LMS_BASE}
            target="_blank"
            rel="noreferrer"
            className="flex-[1.9] min-h-[52px] bg-primary text-on-primary text-center font-bold text-body-l rounded-control flex items-center justify-center gap-1.5"
          >
            <ExternalLink className="w-4 h-4" />
            LMS 열기
          </a>
          {onConfirmNotice && (
            <button onClick={onConfirmNotice} className="flex-1 min-h-[52px] bg-surface-container-high text-on-surface font-bold text-body-m rounded-control">
              확인했어요
            </button>
          )}
          {canAddCalendar && (
            <button
              onClick={() =>
                addDeadlineToCalendar({
                  title: assignment!.title,
                  courseNm: assignment!.courseNm,
                  deadlineMs,
                  deadlineStr: assignment!.deadlineStr,
                }).catch(e => alert(e?.message || '캘린더를 열 수 없습니다.'))
              }
              className="px-3.5 min-h-12 bg-primary-container text-on-primary-container font-bold text-body-m rounded-control flex items-center gap-1"
              aria-label="캘린더에 추가"
            >
              <CalendarPlus className="w-4 h-4" />
              캘린더
            </button>
          )}
          {!onConfirmNotice && (
            <button
              onClick={onClose}
              className="px-5 min-h-12 bg-surface-container-high text-on-surface-variant font-bold text-body-m rounded-control"
            >
              닫기
            </button>
          )}
        </div>
      </div>
    </>
  );
};
