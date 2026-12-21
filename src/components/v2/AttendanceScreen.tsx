import React from 'react';
import type { ClassAttendance, ClassAttendStatus } from '../../types';
import { CLASS_STATUS_LABEL, sumClassAttendance } from '../../utils/classAttendance';
import { AttendanceIcon, AttendanceMatrix, type AttendanceGlyphKind } from './DataGraphics';
import { NoticeBanner } from './Primitives';
import { SubScreen } from './Shell';

const DOW = ['일', '월', '화', '수', '목', '금', '토'];

export const statusToGlyph = (s: ClassAttendStatus | null): AttendanceGlyphKind => {
  switch (s) {
    case 'attend':
      return '출석';
    case 'late':
      return '지각';
    case 'early':
      return '조퇴';
    case 'absent':
      return '결석';
    case 'excused':
      return '공결';
    case 'cancel':
      return '휴강';
    default:
      return '예정';
  }
};

/** 전자출결 주차 기록 → 주차 매트릭스 입력값. 주차 수는 받은 기록의 가장 큰 주차(최소 15주) */
export const buildMatrixProps = (c: ClassAttendance) => {
  const list = c.weeks || [];
  const weeks = Math.max(15, ...list.map(w => w.week || 0));
  const per = Math.max(1, ...list.map(w => w.cls || 1));
  const slots: AttendanceGlyphKind[] = new Array(weeks * per).fill('예정');
  let cur = 0;
  for (const w of list) {
    if (w.week < 1 || w.cls < 1) continue;
    slots[(w.week - 1) * per + (w.cls - 1)] = statusToGlyph(w.status);
    if (w.status !== null && w.week > cur) cur = w.week;
  }
  return { weeks, sessionsPerWeek: per, slots, currentWeek: cur || undefined };
};

const dayOf = (v: string): string => {
  if (!/^\d{8}$/.test(v)) return v;
  const d = new Date(+v.slice(0, 4), +v.slice(4, 6) - 1, +v.slice(6, 8));
  if (d.getMonth() !== +v.slice(4, 6) - 1 || d.getDate() !== +v.slice(6, 8)) return v; // 없는 날짜는 원문 그대로
  return `${d.getMonth() + 1}/${d.getDate()}(${DOW[d.getDay()]})`;
};
const clock = (v: string) => (/^\d{4}$/.test(v) ? `${v.slice(0, 2)}:${v.slice(2)}` : v);
const stamp = (ms: number) => {
  const d = new Date(ms);
  return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

/** 과목 출결 상세: 인정률·진행/남은 차시 → 종류별 횟수 → 주차 매트릭스 → 주차 표 (수업 > 출결, 과목 상세 공용) */
export const AttendanceScreen: React.FC<{
  record: ClassAttendance;
  fetchedAt?: number;
  onBack: () => void;
  zIndex?: number;
}> = ({ record, fetchedAt, onBack, zIndex }) => {
  const t = sumClassAttendance([record]);
  const weeks = record.weeks || [];
  const left = weeks.filter(w => w.status === null).length;
  const count = (k: AttendanceGlyphKind) => weeks.filter(w => w.status !== null && statusToGlyph(w.status) === k).length;
  const totals: Array<[AttendanceGlyphKind, number]> = [
    ['출석', t.attend],
    ['지각', t.late],
    ['조퇴', t.early],
    ['결석', t.absent],
    ['공결', t.excused],
    ['휴강', count('휴강')],
  ];
  const mat = buildMatrixProps(record);
  const byWeek = [...new Set(weeks.filter(w => w.status !== null).map(w => w.week))].sort((a, b) => b - a);
  const cols = Array.from({ length: mat.sessionsPerWeek }, (_, i) => i + 1);

  return (
    <SubScreen title={`${record.name} 출결`} onBack={onBack} zIndex={zIndex}>
      <div className="grid grid-cols-3 mx-4 mt-1 border-y border-line divide-x divide-line">
        {(
          [
            ['출석 인정률', t.rate === null ? '-' : t.rate.toFixed(1), t.rate === null ? '' : '%'],
            ['진행 차시', String(t.held), ''],
            ['남은 차시', record.weeks ? String(left) : '-', ''],
          ] as const
        ).map(([label, value, unit]) => (
          <div key={label} className="py-3 pl-3 flex flex-col gap-0.5">
            <b className="text-[20px] leading-6 font-semibold text-ink">
              {value}
              {unit && <small className="text-[13px] font-medium text-ink-3">{unit}</small>}
            </b>
            <span className="text-[11px] text-ink-2">{label}</span>
          </div>
        ))}
      </div>

      <div className="flex flex-wrap gap-x-3 gap-y-1.5 px-4 pt-2.5 text-[11px] text-ink-2">
        {totals.map(([k, n]) => (
          <span key={k} className="inline-flex items-center gap-1">
            <AttendanceIcon kind={k} size={12} />
            {k} <b className="text-ink">{n}</b>
          </span>
        ))}
      </div>

      {weeks.length > 0 && (
        <div className="px-4 pt-2.5">
          <AttendanceMatrix courseName={record.name} {...mat} />
        </div>
      )}

      {t.absent > 0 && (
        <NoticeBanner tone="warn">
          결석 <b className="text-ink">{t.absent}회</b>가 있어요. 출석 인정 기준은 강의계획서와 담당 교수님 안내를 확인해 주세요.
        </NoticeBanner>
      )}

      {byWeek.length > 0 ? (
        <table className="w-[calc(100%-32px)] mx-4 mt-2 border-collapse text-[13px]">
          <thead>
            <tr className="border-b border-line text-left text-[11px] text-ink-3">
              <th className="py-1.5 font-medium w-[52px]">주차</th>
              {cols.map(n => (
                <th key={n} className="py-1.5 font-medium">
                  {n}차시
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {byWeek.map((wk, i) => (
              <tr key={wk} className={`border-b border-line ${i === 0 ? 'bg-accent-soft' : ''}`}>
                <td className={`py-[9px] font-semibold text-ink ${i === 0 ? 'pl-2 shadow-[inset_3px_0_0_var(--accent)]' : ''}`}>
                  {wk}주차
                </td>
                {cols.map(n => {
                  const w = weeks.find(x => x.week === wk && x.cls === n);
                  return (
                    <td key={n} className="py-[9px] align-middle">
                      {w ? (
                        <>
                          <span className="inline-flex items-center gap-1.5 text-ink">
                            <AttendanceIcon kind={statusToGlyph(w.status)} size={14} />
                            {w.status ? CLASS_STATUS_LABEL[w.status] : '예정'}
                          </span>
                          <span className="block text-[11px] leading-4 text-ink-2">
                            {[dayOf(w.date), clock(w.start), w.room].filter(Boolean).join(' ')}
                          </span>
                        </>
                      ) : (
                        <span className="text-ink-3">-</span>
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <NoticeBanner>
          {record.weeks === null ? '주차별 기록은 받지 못했어요. 다음 새로고침 때 다시 받아요.' : '아직 진행한 수업이 없어요.'}
        </NoticeBanner>
      )}
      <p className="px-4 pt-2.5 text-[11px] leading-4 text-ink-3">
        출결은 전자출결 기록을 기준으로 해요.{fetchedAt ? ` ${stamp(fetchedAt)}에 받았어요.` : ''}
      </p>
    </SubScreen>
  );
};
