import React, { useState } from 'react';
import { AppStateData } from '../types';
import { pinWidget, type WidgetKind } from '../services/appShell';
import type { WidgetDay, WidgetLesson } from '../utils/widgetTimetable';
import { useNow } from '../hooks/useNow';
import { buildJobs, dayGap } from './TodoAgenda';
import { RowText, SectionNote, SectionTitle, sectionClass } from './settingsUi';
import { SubjectDot } from './ui';

/** 위젯 추가 단추. 런처가 바로 추가를 지원하지 않으면 손으로 추가하는 법을 알려 줌 */
export const AddWidgetButton: React.FC<{ kind: WidgetKind; label: string }> = ({ kind, label }) => {
  const [failed, setFailed] = useState(false);
  return (
    <>
      <button
        onClick={() => pinWidget(kind).then(ok => setFailed(!ok))}
        aria-label={`${label} 위젯 추가하기`}
        className="w-full h-12 rounded-surface text-[15px] font-bold bg-accent text-on-accent"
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

const hm = (m: number) => `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

const LessonDot = ({ lesson }: { lesson: WidgetLesson }) => (lesson.color < 0 ? null : <SubjectDot index={lesson.color} />);

/** 위젯 바탕(배경화면 흉내) */
const Frame: React.FC<{ small?: boolean; children: React.ReactNode }> = ({ small, children }) => (
  <div className="mx-4 p-4 rounded-card bg-[#b7b0c2] dark:bg-[#29242f]">
    <div
      className={`rounded-[26px] px-[18px] pt-3 pb-2.5 bg-[#f7f4fa] text-[#1c1920] dark:bg-[#201c25] dark:text-[#ebe6f0] ${
        small ? 'w-[160px] min-h-[130px] mx-auto flex flex-col justify-center' : ''
      }`}
    >
      {children}
    </div>
  </div>
);

/** 시간표 위젯 미리보기: 오늘(수업이 없으면 다음 수업일) 시간표. 실제 위젯은 TimetableWidget.java */
const TimetablePreviews: React.FC<{ days: WidgetDay[]; minute: number }> = ({ days, minute }) => {
  const left = days[0]?.lessons.some(l => l.end > minute);
  const day = left ? days[0] : days.slice(1).find(d => d.lessons.length);
  const lesson = left ? day!.lessons.find(l => l.end > minute) : day?.lessons[0];
  const date = day ? `${Number(day.date.slice(5, 7))}/${Number(day.date.slice(8))} ${'일월화수목금토'[new Date(`${day.date}T12:00`).getDay()]}` : '';
  const empty = <p className="py-4 text-[14px] opacity-70 break-keep">앞으로 4주 안에 보여 줄 수업이 없어요</p>;
  return (
    <>
      <SectionTitle>지금·다음 수업</SectionTitle>
      <Frame small>
        {lesson ? (
          <>
            <span className="text-[12px] font-bold opacity-70">{lesson.start <= minute && left ? '지금 수업' : '다음 수업'}</span>
            <b className="pt-0.5 text-[16px] leading-[21px] line-clamp-2">
              <LessonDot lesson={lesson} />
              {lesson.name}
            </b>
            <span className="pt-0.5 text-[13px]">{left ? `${hm(lesson.start)}~${hm(lesson.end)}` : `${date} ${hm(lesson.start)}`}</span>
            <span className="text-[13px] opacity-70 truncate">{lesson.room}</span>
          </>
        ) : (
          empty
        )}
      </Frame>
      <div className="px-4 pt-3">
        <AddWidgetButton kind="timetableSmall" label="지금·다음 수업" />
      </div>
      <SectionTitle>오늘 시간표</SectionTitle>
      <Frame>
        <div className="pb-1 flex justify-between gap-2 text-[12px]">
          <b className="font-bold">오늘 시간표</b>
          <span className="opacity-70">{date}</span>
        </div>
        {day
          ? day.lessons.slice(0, 4).map(l => (
              <div key={`${l.start}${l.name}`} className="py-[3px] flex items-center gap-2 text-[13px]">
                <span className="tabular-nums">{`${hm(l.start)}~${hm(l.end)}`}</span>
                <b className="flex-1 min-w-0 truncate text-[14px] font-semibold">
                  <LessonDot lesson={l} />
                  {l.name}
                </b>
                <span className="opacity-70 text-[12px]">{l.room}</span>
              </div>
            ))
          : empty}
      </Frame>
      <SectionNote>
        누르면 시간표가 열려요. 휴강은 표시되지 않으니 전자출결이나 공지에서 확인해 주세요. 4주 넘게 앱을 열지 않으면 시간표가 보이지 않아요.
      </SectionNote>
      <div className="px-4 pt-3">
        <AddWidgetButton kind="timetableLarge" label="오늘 시간표" />
      </div>
    </>
  );
};

/** 설정 > 홈 화면 위젯: 미리보기(내 시간표·할 일)와 추가하는 법. 마감 위젯은 DeadlineWidgetProvider.java */
export const WidgetView: React.FC<{ state: AppStateData; colors: Map<string, number>; days: WidgetDay[] }> = ({ state, colors, days }) => {
  const now = useNow();
  const nowMs = now.getTime();
  const jobs = buildJobs(state.assignments, state.lectures, nowMs).filter(j => j.live && Number.isFinite(j.ms));
  const when = (ms: number) => {
    const d = new Date(ms);
    const g = dayGap(ms, nowMs);
    const day = g <= 0 ? '오늘' : g === 1 ? '내일' : g < 7 ? '일월화수목금토'[d.getDay()] : `${d.getMonth() + 1}/${d.getDate()}`;
    return `${day} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  };
  return (
    <div className="pt-1.5">
      <TimetablePreviews days={days} minute={now.getHours() * 60 + now.getMinutes()} />
      <SectionTitle>다가오는 마감</SectionTitle>
      <Frame>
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
      </Frame>
      <SectionNote>
        가장 가까운 마감을 3개까지 보여 줘요. 줄을 누르면 그 할 일이 열려요. 안드로이드 12부터는 바탕색이 배경화면에 맞춰 바뀌어요.
      </SectionNote>
      <div className="px-4 pt-3">
        <AddWidgetButton kind="deadlines" label="다가오는 마감" />
      </div>
      <SectionTitle>직접 추가하는 법</SectionTitle>
      <p className="px-4 text-[14px] leading-[21px] text-ink break-keep">홈 화면 빈 곳을 길게 누르고, 위젯에서 이 앱의 위젯을 골라 끌어다 놓으세요. 위젯을 길게 누르면 크기를 바꿀 수 있어요.</p>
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
