import React, { useState } from 'react';
import { AppStateData } from '../types';
import { pinWidget } from '../services/appShell';
import { useNow } from '../hooks/useNow';
import { buildJobs, dayGap } from './TodoAgenda';
import { RowText, SectionNote, SectionTitle, sectionClass } from './settingsUi';
import { SubjectDot } from './ui';

/** 위젯 추가 단추. 런처가 바로 추가를 지원하지 않으면 손으로 추가하는 법을 알려 줌 */
export const AddWidgetButton: React.FC<{ quiet?: boolean }> = ({ quiet }) => {
  const [failed, setFailed] = useState(false);
  return (
    <>
      <button
        onClick={() => pinWidget().then(ok => setFailed(!ok))}
        className={`w-full h-12 rounded-surface text-[15px] font-bold ${quiet ? 'text-accent-ink' : 'bg-accent text-on-accent'}`}
      >
        위젯 추가하기
      </button>
      {failed && (
        <p role="alert" className="pt-2 text-[12px] leading-[18px] text-ink-2 break-keep">
          이 휴대폰은 여기서 바로 추가할 수 없어요. 홈 화면 빈 곳을 길게 눌러 위젯에서 추가해 주세요.
        </p>
      )}
    </>
  );
};

/** 설정 > 홈 화면 위젯: 미리보기(내 할 일)와 추가하는 법. 실제 위젯은 DeadlineWidgetProvider.java */
export const WidgetView: React.FC<{ state: AppStateData; colors: Map<string, number> }> = ({ state, colors }) => {
  const nowMs = useNow().getTime();
  const jobs = buildJobs(state.assignments, state.lectures, nowMs).filter(j => j.live && Number.isFinite(j.ms));
  const when = (ms: number) => {
    const d = new Date(ms);
    const g = dayGap(ms, nowMs);
    const day = g <= 0 ? '오늘' : g === 1 ? '내일' : g < 7 ? '일월화수목금토'[d.getDay()] : `${d.getMonth() + 1}/${d.getDate()}`;
    return `${day} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  };
  return (
    <div className="pt-1.5">
      <div className="mx-4 p-4 rounded-card bg-[#b7b0c2] dark:bg-[#29242f]">
        <div className="rounded-[26px] px-[18px] pt-3 pb-2.5 bg-[#f7f4fa] text-[#1c1920] dark:bg-[#201c25] dark:text-[#ebe6f0]">
          <div className="pb-1 flex justify-between gap-2 text-[12px]">
            <b className="font-bold">다가오는 마감</b>
            <span className="opacity-70">{jobs.length > 3 ? `외 ${jobs.length - 3}건` : ''}</span>
          </div>
          {jobs.slice(0, 3).map(j => (
            <div key={j.id} className="py-1 flex items-center gap-2.5">
              <span className="flex-1 min-w-0">
                <span className="block text-[14px] font-semibold truncate">{j.title}</span>
                <span className="block text-[12px] opacity-70 truncate">
                  <SubjectDot index={colors.get(j.courseId) ?? 8} />
                  {j.courseNm} {j.kind}
                </span>
              </span>
              <span className={`text-[12px] whitespace-nowrap ${dayGap(j.ms, nowMs) <= 0 ? 'font-bold text-urgent' : 'opacity-70'}`}>{when(j.ms)}</span>
            </div>
          ))}
          {jobs.length === 0 && <p className="py-6 text-[14px] opacity-70">다가오는 마감이 없어요</p>}
        </div>
      </div>
      <SectionNote>
        가장 가까운 마감을 3개까지 보여 줘요. 줄을 누르면 그 할 일이 열려요. 안드로이드 12부터는 바탕색이 배경화면에 맞춰 바뀌어요.
      </SectionNote>
      <div className="px-4 pt-3">
        <AddWidgetButton />
      </div>
      <SectionTitle>직접 추가하는 법</SectionTitle>
      <p className="px-4 text-[14px] leading-[21px] text-ink break-keep">홈 화면 빈 곳을 길게 누르고, 위젯에서 이 앱의 "다가오는 마감"을 끌어다 놓으세요. 위젯을 길게 누르면 크기를 바꿀 수 있어요.</p>
      <SectionTitle>앱 아이콘을 길게 누르면</SectionTitle>
      <div className={sectionClass}>
        <div className="flex px-4 py-3">
          <RowText title="전자출결" description="전자출결 앱이 바로 열려요" />
        </div>
        <div className="flex px-4 py-3">
          <RowText title="마감 임박" description="할 일 목록이 바로 열려요" />
        </div>
      </div>
    </div>
  );
};
