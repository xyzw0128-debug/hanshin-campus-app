import React from 'react';
import type { Course } from '../../types';
import { getCoursePaletteColor, normalizeSubjectTheme, SUBJECT_PALETTES } from '../../utils/subjectTheme';
import { V2Icon } from './Icons';

/* ============================================================================
   CourseColorPicker — 과목별 개별 색 스와치 (과목 상세 · 설정 공용)
   ============================================================================ */
export const CourseColorPicker: React.FC<{
  course: Course;
  currentIndex: number;
  subjectTheme?: string;
  isDark?: boolean;
  onSelect: (colorIndex: number) => void;
}> = ({ course, currentIndex, subjectTheme, isDark = false, onSelect }) => {
  const palId = normalizeSubjectTheme(subjectTheme);
  const pal = SUBJECT_PALETTES[palId];

  return (
    <div>
      <div className="px-4 pt-5 pb-2 text-[13px] font-semibold text-ink-2">
        과목 색 ({pal.label})
      </div>
      <div className="flex flex-wrap gap-2 px-4">
        {pal.colors.map((_, i) => {
          const hex = getCoursePaletteColor(palId, i, isDark);
          const active = i === currentIndex;
          return (
            <button
              key={i}
              type="button"
              aria-pressed={active}
              aria-label={`${course.course_nm} 색 ${i + 1}`}
              onClick={() => onSelect(i)}
              style={{
                backgroundColor: hex,
                boxShadow: active ? `0 0 0 2px var(--bg), 0 0 0 4px ${hex}` : undefined,
              }}
              className="relative w-8 h-8 rounded-[9px] grid place-items-center text-white dark:text-[#10121A] after:content-[''] after:absolute after:-inset-1.5"
            >
              {active && <V2Icon name="check" size={16} strokeWidth={2.4} />}
            </button>
          );
        })}
      </div>
    </div>
  );
};
