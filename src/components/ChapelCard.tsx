import React from 'react';
import { Armchair } from 'lucide-react';
import { ChapelInfo } from '../types';

/** 수업 > 시간표 아래 채플 좌석 (이번 학기 채플을 들을 때만, docs/ia-redesign.md 3.4) */
export const ChapelCard: React.FC<{ chapel: ChapelInfo }> = ({ chapel }) => {
  const seat = (chapel.seats || []).find(s => s.floor || s.seatName || s.seatCode);
  return (
    <div className="mt-3.5 p-4 bg-surface-container border border-outline-variant rounded-2xl flex items-center gap-3">
      <div className="w-10 h-10 rounded-xl bg-primary-container text-primary flex items-center justify-center flex-shrink-0">
        <Armchair className="w-5 h-5" />
      </div>
      <div className="flex-1 min-w-0">
        <div className="text-xs font-bold text-on-surface">채플 좌석</div>
        {seat ? (
          <div className="text-xs text-on-surface-variant mt-0.5">
            {[seat.floor, seat.seatName || seat.seatCode].filter(Boolean).join(' · ')}
            {(seat.dayOfWeek || seat.timeLabel) && (
              <span className="text-on-surface-muted"> ({[seat.dayOfWeek, seat.timeLabel].filter(Boolean).join(' ')})</span>
            )}
          </div>
        ) : (
          <div className="text-xs text-on-surface-muted mt-0.5">좌석이 아직 배정되지 않았어요.</div>
        )}
      </div>
    </div>
  );
};
