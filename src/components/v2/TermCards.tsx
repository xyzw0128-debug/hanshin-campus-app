import React from 'react';
import { launchCampusApp } from '../../utils/campusLauncher';
import type { RegistrationWindow } from '../../utils/academicTerm';
import { V2Icon } from './Icons';

const md = (iso: string) => `${Number(iso.slice(5, 7))}월 ${Number(iso.slice(8, 10))}일`;

/** 수강신청·변경·취소 기간에만 보이는 카드: 수강신청 앱 열기 */
export const RegistrationCard: React.FC<{ window: RegistrationWindow }> = ({ window: w }) => (
  <div className="mx-4 mt-2.5 rounded-card bg-accent-soft px-3.5 py-3">
    <div className="flex items-center gap-3">
      <span className="w-10 h-10 rounded-[12px] bg-bg text-accent-ink grid place-items-center shrink-0">
        <V2Icon name="enroll" size={21} />
      </span>
      <span className="flex-1 min-w-0">
        <b className="block text-[15px] leading-5 font-bold text-ink">{w.kind} 기간이에요</b>
        <span className="block text-[12px] leading-4 text-ink-2 mt-0.5 break-keep">
          {md(w.end)}까지 · 학년마다 다를 수 있으니 학교 공지에서 날짜를 확인하세요
        </span>
      </span>
    </div>
    <button
      type="button"
      onClick={() => launchCampusApp('sugang').catch(e => console.warn('Campus app launch failed', e))}
      className="mt-2.5 w-full h-10 rounded-surface bg-accent text-on-accent text-[13.5px] font-bold"
    >
      수강신청 앱 열기
    </button>
  </div>
);

/** 방학 안내에 붙는 다음 수강신청·개강 날짜 줄 */
export const NextTermDates: React.FC<{ registrations: RegistrationWindow[]; nextStart?: string }> = ({ registrations, nextStart }) => {
  const rows = [
    ...registrations.map(w => ({ label: w.kind, date: `${md(w.start)}부터` })),
    ...(nextStart ? [{ label: '개강', date: md(nextStart) }] : []),
  ];
  if (!rows.length) return <p className="text-[13px] text-ink-2">다음 학기 일정은 학사일정에 올라오면 알려 드려요.</p>;
  return (
    <>
      <dl className="m-0 divide-y divide-line">
        {rows.map(r => (
          <div key={r.label} className="py-2 flex items-baseline justify-between gap-3 text-[13.5px]">
            <dt className="text-ink-2">{r.label}</dt>
            <dd className="m-0 font-semibold text-ink">{r.date}</dd>
          </div>
        ))}
      </dl>
      {registrations.length > 0 && <p className="mt-1.5 text-[11.5px] text-ink-3">학년마다 다를 수 있으니 학교 공지에서 날짜를 확인하세요.</p>}
    </>
  );
};
