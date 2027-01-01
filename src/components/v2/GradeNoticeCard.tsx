import React, { useState } from 'react';
import { openExternal } from '../../services/appShell';
import { termLabel, type DateWindow } from '../../utils/academicTerm';
import type { CurrentTermGrades } from '../../types';
import { V2Icon } from './Icons';
import { Badge } from './Primitives';

/** 공시 성적 카드 (1483). 정규학기와 계절학기에 각각 한 장. 머리를 누르면 접힘 */
export const GradeNoticeCard: React.FC<{ grades: CurrentTermGrades; fixPeriod: DateWindow | null; isMasked: boolean }> = ({
  grades,
  fixPeriod,
  isMasked,
}) => {
  const [open, setOpen] = useState(true);
  const [detail, setDetail] = useState<string | null>(null);
  return (
    <div className="mx-4 mt-1.5 mb-3 px-3.5 pt-3 pb-3.5 rounded-card bg-accent-soft">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(v => !v)}
        className="w-full flex items-center gap-2 text-left"
      >
      <span className="flex-1 min-w-0 flex flex-col gap-0.5">
        <Badge tone="accent" className="self-start bg-bg">
          {fixPeriod ? '성적 정정 기간' : '공시 성적'}
        </Badge>
        <b className="text-[16px] text-ink mt-1">
          {termLabel(grades)} 공시 성적
        </b>
        {grades.gpa !== null && (
          <span className="text-[12px] text-ink-2">
            학기 평점 {isMasked ? '•.••' : grades.gpa.toFixed(2)}
            {grades.appliedCredits ? ` · ${grades.appliedCredits}학점` : ''}
          </span>
        )}
      </span>
      <V2Icon name="chev" size={18} className={`text-ink-3 shrink-0 transition-transform ${open ? '-rotate-90' : 'rotate-90'}`} />
      </button>
      {open && (<>
      <div className="mt-2 divide-y divide-accent/15">
        {grades.subjects.map(s => {
          const expanded = detail === s.courseCd + s.classNo;
          const detailParts = [
            s.attendScore ? `출석 ${s.attendScore}` : '',
            s.taskScore ? `과제 ${s.taskScore}` : '',
            s.midtermScore ? `중간 ${s.midtermScore}` : '',
            s.finalScore ? `기말 ${s.finalScore}` : '',
            s.totalScore ? `총점 ${s.totalScore}` : '',
          ].filter(Boolean);
          return (
            <button
              key={`${s.courseCd}_${s.classNo}`}
              type="button"
              onClick={() => setDetail(expanded ? null : s.courseCd + s.classNo)}
              className="w-full py-2.5 text-left"
            >
              <div className="flex items-center gap-2.5">
                <span className="flex-1 min-w-0 text-[14.5px] font-medium text-ink truncate">
                  {s.courseNm}
                </span>
                <span className="text-[12px] text-ink-3 shrink-0">
                  {s.compDiv} · {s.credits}학점
                </span>
                <span className="w-11 text-right text-[15px] font-bold text-ink shrink-0">
                  {s.grade ? (isMasked ? '••' : s.grade) : <span className="text-[11px] font-normal text-ink-3">공시 전</span>}
                </span>
              </div>
              {expanded && (detailParts.length > 0 || s.feedback) && (
                <div className="mt-1.5 text-[12px] text-ink-2 space-y-0.5">
                  {detailParts.length > 0 && (
                    <p>{isMasked ? '세부 점수 가려짐' : detailParts.join(' · ')}</p>
                  )}
                  {s.feedback && (
                    <p className="text-accent-ink">
                      {isMasked ? '교수 피드백 가려짐' : `교수 피드백: ${s.feedback}`}
                    </p>
                  )}
                </div>
              )}
            </button>
          );
        })}
      </div>
      {fixPeriod && (
        <>
          <button
            type="button"
            onClick={() => openExternal('https://hsctis.hs.ac.kr/')}
            className="mt-2.5 w-full h-10 rounded-surface bg-bg text-ink text-[13.5px] font-semibold inline-flex items-center justify-center gap-1.5"
          >
            <V2Icon name="ext" size={16} />
            종합정보에서 {fixPeriod.title}
          </button>
          <p className="mt-1.5 text-center text-[11px] text-ink-2">
            {fixPeriod.start} ~ {fixPeriod.end}
          </p>
        </>
      )}
      </>)}
    </div>
  );
};
