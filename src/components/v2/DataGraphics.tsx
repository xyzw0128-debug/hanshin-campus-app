import React, { useEffect, useRef, useState } from 'react';
import { V2Icon, type V2IconName } from './Icons';

/* ============================================================================
   1) 7일 마감 링 (DeadlineRing)
   - 7눈금 다이얼 + 남은 시간 호 + 중앙 D-day/오늘 텍스트 (완료 시 체크)
   ============================================================================ */
export interface DeadlineRingProps {
  /** 마감 시각(ms). null/NaN이면 상시/기한 미정 */
  dueMs: number | null | undefined;
  done?: boolean;
  size?: number;
  nowMs?: number;
  className?: string;
}

export const DeadlineRing: React.FC<DeadlineRingProps> = ({
  dueMs,
  done = false,
  size = 36,
  nowMs = Date.now(),
  className = '',
}) => {
  if (done) {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 32 32"
        aria-hidden="true"
        className={`block shrink-0 rounded-full bg-bg ${className}`}
      >
        <circle cx="16" cy="16" r="13.5" fill="none" stroke="var(--ok)" strokeWidth="2" />
        <path
          d="M10.6 16.4l3.6 3.6 7.2-7.4"
          fill="none"
          stroke="var(--ok)"
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
  }

  const r = 13;
  const C = 2 * Math.PI * r;
  const seg = C / 7;
  const hasDue = typeof dueMs === 'number' && Number.isFinite(dueMs);
  const hrs = hasDue ? (dueMs - nowMs) / 36e5 : 168;
  const overdue = hasDue && hrs < 0;
  const frac = overdue ? 0.04 : Math.max(0.05, Math.min(1, hrs / 168));
  const level: 'urgent' | 'soon' | 'calm' = overdue || hrs < 24 ? 'urgent' : hrs < 72 ? 'soon' : 'calm';
  const stroke =
    level === 'urgent' ? 'var(--urgent)' : level === 'soon' ? 'var(--soon)' : 'var(--ink-2)';
  const textFill =
    level === 'urgent' ? 'var(--urgent)' : level === 'soon' ? 'var(--soon-ink)' : 'var(--ink)';

  let label = '상시';
  if (hasDue) {
    const startNow = new Date(nowMs);
    startNow.setHours(0, 0, 0, 0);
    const startDue = new Date(dueMs);
    startDue.setHours(0, 0, 0, 0);
    const dd = Math.round((startDue.getTime() - startNow.getTime()) / 864e5);
    label = overdue ? '지남' : dd <= 0 ? '오늘' : `D-${dd}`;
  }
  const px = size >= 44 ? 12.5 : size >= 36 ? 10.5 : 10;
  const fs = ((px * 32) / size).toFixed(2);

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      aria-hidden="true"
      className={`block shrink-0 rounded-full bg-bg ${className}`}
    >
      <circle
        cx="16"
        cy="16"
        r={r}
        fill="none"
        stroke="var(--line-strong)"
        strokeWidth="2"
        strokeDasharray={`${(seg - 1.6).toFixed(2)} 1.6`}
        transform="rotate(-90 16 16)"
      />
      <circle
        cx="16"
        cy="16"
        r={r}
        fill="none"
        stroke={stroke}
        strokeWidth="2.6"
        strokeLinecap="round"
        strokeDasharray={`${(C * frac).toFixed(2)} ${C.toFixed(2)}`}
        transform="rotate(-90 16 16)"
      />
      <text
        x="16"
        y="16"
        dy="0.36em"
        textAnchor="middle"
        fontSize={fs}
        fontWeight="700"
        fill={textFill}
      >
        {label}
      </text>
    </svg>
  );
};

/** 학습 탭 마감 링: 매끈한 원(두께 4) + 가운데 `5h` / `D-2`, 끝났으면 체크 */
export const DueRing: React.FC<{
  dueMs: number | null | undefined;
  done?: boolean;
  size?: number;
  nowMs?: number;
}> = ({ dueMs, done = false, size = 40, nowMs = Date.now() }) => {
  const hasDue = typeof dueMs === 'number' && Number.isFinite(dueMs);
  const mins = hasDue ? (dueMs - nowMs) / 60_000 : Infinity;
  const days = hasDue
    ? Math.round((new Date(dueMs).setHours(0, 0, 0, 0) - new Date(nowMs).setHours(0, 0, 0, 0)) / 864e5)
    : Infinity;
  const level = done ? 'done' : mins < 1440 ? 'urgent' : days <= 3 ? 'soon' : 'calm';
  const arc = { done: 'var(--ok)', urgent: 'var(--urgent)', soon: 'var(--soon)', calm: 'var(--ink-3)' }[level];
  const txt = { done: 'var(--ok)', urgent: 'var(--urgent)', soon: 'var(--soon-ink)', calm: 'var(--ink-2)' }[level];
  // 기한 없는 항목은 호 없이 배경 원만 (남은 시간을 지어내지 않음)
  const pct = done ? 1 : !hasDue ? 0 : Math.max(0.04, Math.min(1, mins / (7 * 1440)));
  const label = !hasDue
    ? '상시'
    : mins < 0
      ? '지남'
      : mins < 60
        ? `${Math.max(1, Math.floor(mins))}m`
        : mins < 1440
          ? `${Math.floor(mins / 60)}h`
          : `D-${days}`;
  const r = (size - 4) / 2;
  const C = 2 * Math.PI * r;
  return (
    <span
      aria-hidden="true"
      className="relative grid place-items-center shrink-0"
      style={{ width: size, height: size, color: txt }}
    >
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="absolute inset-0">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--surface-2)" strokeWidth="4" />
        {pct > 0 && (
          <circle
            cx={size / 2}
            cy={size / 2}
            r={r}
            fill="none"
            stroke={arc}
            strokeWidth="4"
            strokeLinecap="round"
            strokeDasharray={`${(pct * C).toFixed(1)} ${C.toFixed(1)}`}
            transform={`rotate(-90 ${size / 2} ${size / 2})`}
          />
        )}
      </svg>
      {done ? (
        <V2Icon name="check" size={16} strokeWidth={2.2} className="relative" />
      ) : (
        <span className="relative text-[11px] font-extrabold tracking-[-0.03em]">{label}</span>
      )}
    </span>
  );
};

/* ============================================================================
   2) 홈 마감 임박용 아이콘 링 (HomeItemRing)
   ============================================================================ */
export const HomeItemRing: React.FC<{
  percent: number;
  color: string;
  icon: V2IconName;
  size?: number;
}> = ({ percent, color, icon, size = 32 }) => {
  const strokeW = 3;
  const r = size / 2 - strokeW;
  const C = 2 * Math.PI * r;
  const filled = Math.max(0, Math.min(1, percent / 100)) * C;
  return (
    <span
      className="relative inline-grid place-items-center shrink-0"
      style={{ width: size, height: size, color }}
    >
      <svg
        width={size}
        height={size}
        viewBox={`0 0 ${size} ${size}`}
        aria-hidden="true"
        className="absolute inset-0"
      >
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke="var(--line-strong)"
          strokeOpacity="0.6"
          strokeWidth={strokeW}
        />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke="currentColor"
          strokeWidth={strokeW}
          strokeDasharray={`${filled.toFixed(1)} ${C.toFixed(1)}`}
          strokeLinecap="round"
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
        />
      </svg>
      <V2Icon name={icon} size={14} />
    </span>
  );
};

/* ============================================================================
   3) 온라인 강의 한 줄 진도 바 (LectureProgressBar)
   ============================================================================ */
export const LectureProgressBar: React.FC<{
  percent: number;
  color?: string;
  height?: number;
  className?: string;
}> = ({ percent, color = 'var(--accent)', height = 6, className = '' }) => {
  const clamped = Math.max(0, Math.min(100, Math.round(percent)));
  return (
    <div
      className={`relative w-full rounded-full bg-surface-2 overflow-hidden ${className}`}
      style={{ height }}
      role="progressbar"
      aria-valuenow={clamped}
      aria-valuemin={0}
      aria-valuemax={100}
    >
      <i
        className="absolute inset-y-0 left-0 rounded-full v2-grow-x"
        style={{ width: `${clamped}%`, backgroundColor: color }}
      />
    </div>
  );
};

/* ============================================================================
   4) 6종 출결 도형 + 주차 매트릭스 (색맹 대응 도형·색 이중 인코딩)
   - 출석(초록 원) · 지각(주황 삼각) · 조퇴(주황 마름모) · 결석(빨강 X) · 공결(파랑 이중원) · 휴강(회색 대시) · 예정(작은 점)
   ============================================================================ */
export type AttendanceGlyphKind = '출석' | '지각' | '조퇴' | '결석' | '공결' | '휴강' | '예정';

export function normalizeAttendanceKind(raw: string): AttendanceGlyphKind {
  const s = (raw || '').trim();
  if (s.includes('출석') && !s.includes('미')) return '출석';
  if (s.includes('지각')) return '지각';
  if (s.includes('조퇴')) return '조퇴';
  if (s.includes('결석')) return '결석';
  if (s.includes('공결')) return '공결';
  if (s.includes('휴강')) return '휴강';
  return '예정';
}

const renderAttendanceShape = (kind: AttendanceGlyphKind, x: number, y: number, s = 4.6) => {
  switch (kind) {
    case '출석':
      return <circle cx={x} cy={y} r={s} fill="var(--ok)" />;
    case '지각':
      return (
        <path
          d={`M${x} ${y - s}L${x + s} ${y + s * 0.8}L${x - s} ${y + s * 0.8}Z`}
          fill="var(--soon)"
        />
      );
    case '조퇴':
      return (
        <path
          d={`M${x} ${y - s + 0.6}L${x + s - 0.6} ${y}L${x} ${y + s - 0.6}L${x - s + 0.6} ${y}Z`}
          fill="none"
          stroke="var(--soon)"
          strokeWidth="1.7"
          strokeLinejoin="round"
        />
      );
    case '결석':
      return (
        <path
          d={`M${x - s + 1} ${y - s + 1}L${x + s - 1} ${y + s - 1}M${x + s - 1} ${y - s + 1}L${x - s + 1} ${y + s - 1}`}
          stroke="var(--urgent)"
          strokeWidth="2.1"
          strokeLinecap="round"
        />
      );
    case '공결':
      return (
        <>
          <circle cx={x} cy={y} r={s - 0.9} fill="none" stroke="var(--info)" strokeWidth="1.7" />
          <circle cx={x} cy={y} r={1.3} fill="var(--info)" />
        </>
      );
    case '휴강':
      return (
        <path
          d={`M${x - s + 0.6} ${y}H${x + s - 0.6}`}
          stroke="var(--ink-3)"
          strokeWidth="2"
          strokeLinecap="round"
        />
      );
    default:
      return <circle cx={x} cy={y} r={1.5} fill="var(--line-strong)" />;
  }
};

export const AttendanceIcon: React.FC<{ kind: AttendanceGlyphKind | string; size?: number }> = ({
  kind,
  size = 14,
}) => (
  <svg width={size} height={size} viewBox="0 0 14 14" aria-hidden="true" className="shrink-0">
    {renderAttendanceShape(normalizeAttendanceKind(kind), 7, 7, 5)}
  </svg>
);

const LEGEND_KINDS: AttendanceGlyphKind[] = ['출석', '지각', '조퇴', '결석', '공결', '휴강'];

export const AttendanceLegend: React.FC<{ className?: string }> = ({ className = '' }) => (
  <div className={`flex flex-wrap gap-x-3 gap-y-1.5 text-[11px] text-ink-2 ${className}`}>
    {LEGEND_KINDS.map(k => (
      <span key={k} className="inline-flex items-center gap-1">
        <AttendanceIcon kind={k} size={13} />
        {k}
      </span>
    ))}
  </div>
);

export interface AttendanceMatrixProps {
  courseName: string;
  /** 주차 수 (기본 15주) */
  weeks?: number;
  /** 주당 차시 수 (기본 2차시) */
  sessionsPerWeek: number;
  /** 길이 weeks * sessionsPerWeek 배열 (주차 우선: wk * sessionsPerWeek + r) */
  slots: AttendanceGlyphKind[];
  /** 현재 주차 (1-indexed, 선택적 강조) */
  currentWeek?: number;
  className?: string;
}

export const AttendanceMatrix: React.FC<AttendanceMatrixProps> = ({
  courseName,
  weeks = 15,
  sessionsPerWeek,
  slots,
  currentWeek,
  className = '',
}) => {
  const per = Math.max(1, sessionsPerWeek);
  const cw = 19;
  const rh = 16;
  const lx = 32;
  const w = lx + weeks * cw;
  const h = per * rh + 17;
  const labelWeeks = new Set([0, 3, 7, 11, weeks - 1]);
  const curIdx = currentWeek ? currentWeek - 1 : -1;

  return (
    <svg
      viewBox={`0 0 ${w} ${h}`}
      role="img"
      aria-label={`${courseName} 주차별 출결`}
      className={`block w-full max-w-[480px] h-auto ${className}`}
    >
      {curIdx >= 0 && curIdx < weeks && (
        <rect
          x={lx + curIdx * cw + 1}
          y={0}
          width={cw - 2}
          height={per * rh}
          rx={4}
          fill="var(--accent-soft)"
        />
      )}
      {Array.from({ length: per }, (_, r) => (
        <text
          key={r}
          x={0}
          y={r * rh + rh / 2}
          dy="0.35em"
          fontSize="10.5"
          fill="var(--ink-3)"
        >
          {r + 1}차시
        </text>
      ))}
      {Array.from({ length: weeks }, (_, wk) => (
        <g key={wk}>
          {Array.from({ length: per }, (_, r) => {
            const st = slots[wk * per + r] || '예정';
            return (
              <g key={r}>{renderAttendanceShape(st, lx + wk * cw + cw / 2, r * rh + rh / 2, 4.5)}</g>
            );
          })}
          {(labelWeeks.has(wk) || wk === curIdx) && (
            <text
              x={lx + wk * cw + cw / 2}
              y={per * rh + 13}
              textAnchor="middle"
              fontSize="10"
              fill={wk === curIdx ? 'var(--accent-ink)' : 'var(--ink-3)'}
              fontWeight={wk === curIdx ? '700' : '400'}
            >
              {wk + 1}
            </text>
          )}
        </g>
      ))}
    </svg>
  );
};

/* ============================================================================
   5) 130학점 자 눈금 (CreditRuler)
   ============================================================================ */
export interface CreditAreaSegment {
  label: string;
  acquired: number;
  color: string;
}

export const CreditRuler: React.FC<{
  acquired: number;
  required: number;
  areas: CreditAreaSegment[];
  className?: string;
}> = ({ acquired, required, areas, className = '' }) => {
  const W = 330;
  const max = Math.max(1, required);
  const by = 22;
  const bh = 14;
  const x = (v: number) => (Math.min(v, max) / max) * W;

  let acc = 0;
  const segs: Array<{ x: number; w: number; color: string; first: boolean }> = [];
  for (const a of areas) {
    if (a.acquired <= 0) continue;
    const start = acc;
    const end = Math.min(max, acc + a.acquired);
    if (end > start) {
      segs.push({
        x: x(start),
        w: x(end) - x(start),
        color: a.color,
        first: segs.length === 0,
      });
    }
    acc = end;
  }

  const markerVal = Math.min(max, Math.max(0, acquired));
  const cx = x(markerVal);
  const tickStep = max <= 60 ? 5 : 5;
  const ticks: number[] = [];
  for (let v = 0; v <= max; v += tickStep) ticks.push(v);

  return (
    <svg
      viewBox={`0 -6 ${W} 64`}
      role="img"
      aria-label={`졸업 학점 ${acquired}/${required}`}
      className={`block w-full max-w-[480px] mx-auto h-auto overflow-visible ${className}`}
    >
      <rect x={0} y={by} width={W} height={bh} rx={3} fill="var(--surface-2)" />
      {segs.map((seg, i) => (
        <g key={i}>
          <rect
            x={seg.x}
            y={by}
            width={seg.w}
            height={bh}
            fill={seg.color}
            rx={seg.first ? 3 : 0}
          />
          {i < segs.length - 1 && (
            <rect x={seg.x + seg.w - 0.75} y={by} width={1.5} height={bh} fill="var(--bg)" />
          )}
        </g>
      ))}
      {ticks.map(v => {
        const big = v % 10 === 0;
        const tx = Math.min(x(v), W - 1);
        const showLabel = v % 20 === 0 && v <= max - 15;
        return (
          <g key={v}>
            <rect
              x={tx}
              y={by + bh + 2}
              width={1}
              height={big ? 6 : 3.5}
              fill="var(--ink-3)"
            />
            {showLabel && (
              <text
                x={Math.max(tx, 3)}
                y={by + bh + 18}
                textAnchor={v === 0 ? 'start' : 'middle'}
                fontSize="10.5"
                fill="var(--ink-3)"
              >
                {v}
              </text>
            )}
          </g>
        );
      })}
      <text
        x={W}
        y={by + bh + 18}
        textAnchor="end"
        fontSize="10.5"
        fontWeight="700"
        fill="var(--ink-2)"
      >
        {required}
      </text>
      {/* 절반 기준선 */}
      <rect x={x(max / 2)} y={by - 3} width={1} height={bh + 6} fill="var(--ink-2)" opacity="0.5" />
      {/* 현재 취득 마커 */}
      <path d={`M${cx - 5} 8h10l-5 6z`} fill="var(--ink)" />
      <text
        x={Math.max(12, Math.min(W - 12, cx))}
        y={4}
        textAnchor="middle"
        fontSize="12"
        fontWeight="700"
        fill="var(--ink)"
      >
        {acquired}
      </text>
    </svg>
  );
};

/* ============================================================================
   6) 학기별 평점 추이 SVG 차트 (GpaTrendChart)
   ============================================================================ */
export interface GpaTermPoint {
  label: string;
  gpa: number;
}

export const GpaTrendChart: React.FC<{
  terms: GpaTermPoint[];
  masked?: boolean;
  className?: string;
}> = ({ terms, masked = false, className = '' }) => {
  if (terms.length === 0) return null;

  const W = 330;
  const H = 128;
  const pl = 44;
  const pr = 24;
  const pt = 22;
  const pb = 26;

  const minRaw = Math.min(...terms.map(t => t.gpa));
  const minG = masked ? 2.5 : Math.max(0, Math.min(3.5, Math.floor(minRaw * 2) / 2 - 0.5));
  const maxG = 4.5;
  const spanG = Math.max(0.5, maxG - minG);
  const midG = Number(((minG + maxG) / 2).toFixed(1));
  const guides = [minG, midG, maxG];

  const xs =
    terms.length === 1
      ? [pl + (W - pl - pr) / 2]
      : terms.map((_, i) => pl + (i * (W - pl - pr)) / (terms.length - 1));
  const y = (g: number) => pt + ((maxG - Math.max(minG, Math.min(maxG, g))) / spanG) * (H - pt - pb);
  // L4: 가린 상태에서는 실제 곡선 모양이 보이지 않도록 수평 자리표시 선으로 대체
  const displayGpa = (g: number) => (masked ? midG : g);
  const pts = terms.map((t, i) => `${xs[i].toFixed(1)},${y(displayGpa(t.gpa)).toFixed(1)}`).join(' ');

  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      width="100%"
      role="img"
      aria-label={masked ? '학기별 평점 추이 (가려짐)' : '학기별 평점 추이'}
      className={`block max-w-[480px] mx-auto select-none ${className}`}
    >
      {guides.map((g, idx) => (
        <g key={idx}>
          <line
            x1={pl}
            x2={W - pr + 6}
            y1={y(g)}
            y2={y(g)}
            stroke="var(--line)"
            strokeWidth="1"
            strokeDasharray={idx === 1 ? '3 3' : undefined}
          />
          <text
            x={pl - 12}
            y={y(g)}
            dy="0.35em"
            textAnchor="end"
            fontSize="10.5"
            fill="var(--ink-3)"
          >
            {masked ? '•.•' : g.toFixed(1)}
          </text>
        </g>
      ))}
      {terms.length > 1 && (
        <>
          {!masked && (
            <polygon
              points={`${xs[0]},${y(minG)} ${pts} ${xs[xs.length - 1]},${y(minG)}`}
              fill="var(--accent-soft)"
              opacity="0.7"
            />
          )}
          <polyline
            points={pts}
            fill="none"
            stroke={masked ? 'var(--line-strong)' : 'var(--accent)'}
            strokeWidth="2.2"
            strokeDasharray={masked ? '4 4' : undefined}
            strokeLinejoin="round"
            strokeLinecap="round"
          />
        </>
      )}
      {terms.map((t, i) => {
        const last = i === terms.length - 1;
        const anchor =
          terms.length === 1 ? 'middle' : i === 0 ? 'start' : last ? 'end' : 'middle';
        const tx =
          terms.length === 1 ? xs[i] : i === 0 ? xs[i] - 4 : last ? xs[i] + 4 : xs[i];
        const gy = y(displayGpa(t.gpa));
        return (
          <g key={t.label + i}>
            <circle
              cx={xs[i]}
              cy={gy}
              r={last ? 4.5 : 3.5}
              fill={masked ? 'var(--surface-2)' : last ? 'var(--accent)' : 'var(--bg)'}
              stroke={masked ? 'var(--line-strong)' : 'var(--accent)'}
              strokeWidth="2"
            />
            <text
              x={tx}
              y={gy - 10}
              textAnchor={anchor}
              fontSize="11"
              fontWeight="700"
              fill={masked ? 'var(--ink-3)' : 'var(--ink)'}
            >
              {masked ? '•.••' : t.gpa.toFixed(2)}
            </text>
            <text x={xs[i]} y={H - 5} textAnchor="middle" fontSize="11" fill="var(--ink-2)">
              {t.label}
            </text>
          </g>
        );
      })}
    </svg>
  );
};

/* ============================================================================
   7) 3초 길게 눌러 성적 엿보기 버튼 (PeekHoldButton)
   ============================================================================ */
export const PeekHoldButton: React.FC<{
  onPeekChange: (peeking: boolean) => void;
  durationMs?: number;
  label?: string;
  holdingLabel?: string;
  className?: string;
}> = ({
  onPeekChange,
  durationMs = 3000,
  label = '3초 길게 눌러 잠깐 보기',
  holdingLabel = '놓으면 다시 가려집니다',
  className = '',
}) => {
  const [holding, setHolding] = useState(false);
  const timerRef = useRef<number | null>(null);

  const stop = () => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    setHolding(false);
    onPeekChange(false);
  };

  const start = () => {
    stop();
    setHolding(true);
    onPeekChange(true);
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      setHolding(false);
      onPeekChange(false);
    }, durationMs);
  };

  useEffect(() => stop, []);

  return (
    <button
      type="button"
      onPointerDown={start}
      onPointerUp={stop}
      onPointerLeave={stop}
      onPointerCancel={stop}
      onContextMenu={e => e.preventDefault()}
      className={`relative flex-1 h-11 rounded-surface border-0 text-[13px] font-semibold inline-flex items-center justify-center gap-2 select-none touch-none transition-colors ${
        holding
          ? 'bg-accent-soft text-accent-ink v2-peek-holding'
          : 'bg-surface text-ink'
      } ${className}`}
    >
      <svg
        width={22}
        height={22}
        viewBox="0 0 22 22"
        aria-hidden="true"
        className="-rotate-90 shrink-0"
      >
        <circle
          cx="11"
          cy="11"
          r="9"
          fill="none"
          stroke="var(--line-strong)"
          strokeWidth="2"
        />
        <circle
          cx="11"
          cy="11"
          r="9"
          fill="none"
          stroke="var(--accent)"
          strokeWidth="2.4"
          strokeLinecap="round"
          strokeDasharray="56.55"
          strokeDashoffset="56.55"
          className="v2-peek-arc"
        />
      </svg>
      <span>{holding ? holdingLabel : label}</span>
    </button>
  );
};
