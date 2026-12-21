import type { Course, TimetableItem, UserConfig } from '../types';
import { matchCourse } from './courseMatch';
import { getSubjectColorIndex, normalizeSubjectName } from './timetable';

/** v2 과목 팔레트 5종 (기본 · 송림 · 단풍 · 바다 · 먹선). 실제 CSS 변수도 index.css 의 [data-subject-theme] 에 동기화 */
export type SubjectPaletteId = 'gibon' | 'songrim' | 'danpung' | 'bada' | 'meok';
/** 구 v1.x 설정값 호환 타입 */
export type LegacySubjectTheme = 'clear' | 'soft' | 'vivid' | 'one' | 'gray';
export type SubjectTheme = NonNullable<UserConfig['subjectTheme']>;

export interface SubjectPaletteSpec {
  id: SubjectPaletteId;
  label: string;
  desc: string;
  /** 8색 [라이트, 다크] 쌍 */
  colors: ReadonlyArray<readonly [string, string]>;
}

export const SUBJECT_PALETTES: Record<SubjectPaletteId, SubjectPaletteSpec> = {
  gibon: {
    id: 'gibon',
    label: '기본',
    desc: '보라 테마에 맞춘 또렷한 색',
    colors: [
      ['#2563EB', '#60A5FA'],
      ['#0D9488', '#2DD4BF'],
      ['#5B35B5', '#A78BFA'],
      ['#D97706', '#FBBF24'],
      ['#E11D48', '#FB7185'],
      ['#15803D', '#4ADE80'],
      ['#64748B', '#94A3B8'],
      ['#0891B2', '#22D3EE'],
    ],
  },
  songrim: {
    id: 'songrim',
    label: '송림',
    desc: '흙과 숲에서 가져온 차분한 색',
    colors: [
      ['#B0573D', '#E58C70'],
      ['#3F6B8C', '#84B0D2'],
      ['#2F7C7A', '#6CC2BE'],
      ['#5E7F3E', '#9BC173'],
      ['#7D4F78', '#C291BC'],
      ['#A06F22', '#DDAE5C'],
      ['#5D6670', '#A2ACB6'],
      ['#8C7A4E', '#C9B784'],
    ],
  },
  danpung: {
    id: 'danpung',
    label: '단풍',
    desc: '따뜻한 가을 톤',
    colors: [
      ['#B4462E', '#F08A6E'],
      ['#C17A1C', '#EDB05A'],
      ['#8E5A3C', '#D09B78'],
      ['#9C3D54', '#E07F97'],
      ['#6F6A2E', '#BAB46A'],
      ['#A35F1F', '#E39A5A'],
      ['#6E625A', '#B3A79E'],
      ['#7E4A2E', '#C38A6A'],
    ],
  },
  bada: {
    id: 'bada',
    label: '바다',
    desc: '푸른 계열의 시원한 톤',
    colors: [
      ['#2D5F8A', '#7DB0DE'],
      ['#2F7C8C', '#6CC4D4'],
      ['#3D5A9C', '#8CA7E8'],
      ['#2E7A62', '#6CC9A8'],
      ['#5A5F9A', '#A3A8E4'],
      ['#3E7FA8', '#84C2E6'],
      ['#56657A', '#A0AEC2'],
      ['#4A6E7E', '#93B6C6'],
    ],
  },
  meok: {
    id: 'meok',
    label: '먹선',
    desc: '채도를 낮춘 단정한 톤',
    colors: [
      ['#3A3F3C', '#D3D8D5'],
      ['#5A615D', '#AEB6B1'],
      ['#1F5E4A', '#62C9A0'],
      ['#7A817D', '#8E9691'],
      ['#4A504D', '#C0C7C2'],
      ['#666D69', '#9EA6A1'],
      ['#8A918D', '#7B837E'],
      ['#2F3532', '#E0E4E1'],
    ],
  },
};

export const SUBJECT_THEMES: SubjectPaletteSpec[] = [
  SUBJECT_PALETTES.gibon,
  SUBJECT_PALETTES.songrim,
  SUBJECT_PALETTES.danpung,
  SUBJECT_PALETTES.bada,
  SUBJECT_PALETTES.meok,
];

const LEGACY_TO_PALETTE: Record<LegacySubjectTheme, SubjectPaletteId> = {
  clear: 'gibon',
  soft: 'songrim',
  vivid: 'danpung',
  one: 'bada',
  gray: 'meok',
};

/** 저장된 구/신 subjectTheme 값을 v2 5종 팔레트 ID로 정규화 */
export function normalizeSubjectTheme(theme?: string | null): SubjectPaletteId {
  if (!theme) return 'gibon';
  if (theme in SUBJECT_PALETTES) return theme as SubjectPaletteId;
  if (theme in LEGACY_TO_PALETTE) return LEGACY_TO_PALETTE[theme as LegacySubjectTheme];
  return 'gibon';
}

const CHAPEL = 8; // 채플은 늘 중립 회색
const COUNT = 8;

/** 팔레트 ID + 색 인덱스(0~7, 8=채플) → 실제 hex / CSS 변수 */
export function getCoursePaletteColor(
  theme: string | undefined,
  colorIndex: number,
  isDark = false,
): string {
  if (colorIndex === CHAPEL) return isDark ? '#94A3B8' : '#64748B';
  const pal = SUBJECT_PALETTES[normalizeSubjectTheme(theme)];
  const pair = pal.colors[((colorIndex % COUNT) + COUNT) % COUNT];
  return pair[isDark ? 1 : 0];
}

/** 색 인덱스(0~8)를 CSS 변수 표현(`var(--s0)` … `var(--ink-3)`)으로 반환 */
export function courseColorVar(colorIndex: number): string {
  if (colorIndex === CHAPEL) return 'var(--ink-3)';
  const idx = ((colorIndex % COUNT) + COUNT) % COUNT;
  return `var(--s${idx})`;
}

function validOverride(v: unknown): number | null {
  return typeof v === 'number' && Number.isInteger(v) && v >= 0 && v < COUNT ? v : null;
}

/**
 * 과목 색 번호. 이름에서 고른 색이 이미 쓰였으면 남은 색으로 옮겨 8과목까지는 서로 겹치지 않는다.
 * 시간표와 이어진 LMS 과목은 같은 색. bySubject = 시간표 과목 이름, byCourse = LMS course_id.
 * overrides(선택): course_id 또는 과목명(원문/정규화)에 지정한 0~7 색을 우선 적용한다.
 */
export function subjectColors(
  courses: Course[],
  timetable: TimetableItem[] | undefined,
  overrides?: Record<string, number>,
  courseLinks?: Record<string, string>,
): { bySubject: Map<string, number>; byCourse: Map<string, number> } {
  const bySubject = new Map<string, number>();
  const byCourse = new Map<string, number>();
  const used = new Set<number>();

  const lookupOverride = (courseId?: string, name?: string): number | null => {
    if (!overrides) return null;
    if (courseId) {
      const hit = validOverride(overrides[courseId]);
      if (hit !== null) return hit;
    }
    if (name) {
      const direct = validOverride(overrides[name]);
      if (direct !== null) return direct;
      const norm = validOverride(overrides[normalizeSubjectName(name)]);
      if (norm !== null) return norm;
    }
    return null;
  };

  // 시간표 과목별 매칭 LMS 과목 미리 파악 (courseId 오버라이드·수동 연결이 시간표에도 반영되도록)
  const matchedBySubject = new Map<string, Course>();
  for (const t of timetable || []) {
    if (!matchedBySubject.has(t.subjectNm)) {
      const c = matchCourse(t, courses, courseLinks);
      if (c) matchedBySubject.set(t.subjectNm, c);
    }
  }

  const names = [...new Set((timetable || []).map(t => t.subjectNm))].sort();
  // 1단계: 사용자가 명시적으로 지정한 오버라이드 색을 먼저 예약
  for (const n of names) {
    const matched = matchedBySubject.get(n);
    const ov = lookupOverride(matched?.course_id, n);
    if (ov !== null) {
      bySubject.set(n, ov);
      used.add(ov);
    }
  }

  const pick = (name: string) => {
    if (name.includes('채플')) return CHAPEL;
    const base = getSubjectColorIndex(name) % COUNT;
    for (let i = 0; i < COUNT; i++) {
      const c = (base + i) % COUNT;
      if (!used.has(c)) {
        used.add(c);
        return c;
      }
    }
    return base;
  };

  // 2단계: 나머지 시간표 과목 자동 배정
  for (const n of names) {
    if (!bySubject.has(n)) bySubject.set(n, pick(n));
  }

  // 3단계: 시간표와 이어진 LMS 과목은 같은 색
  for (const t of timetable || []) {
    const c = matchedBySubject.get(t.subjectNm);
    if (c && !byCourse.has(c.course_id)) byCourse.set(c.course_id, bySubject.get(t.subjectNm)!);
  }

  // 4단계: 시간표에 없는 LMS 과목 (오버라이드 우선, 없으면 자동 배정)
  const sortedCourses = [...courses].sort((a, b) => a.course_id.localeCompare(b.course_id));
  for (const c of sortedCourses) {
    if (byCourse.has(c.course_id)) continue;
    const ov = lookupOverride(c.course_id, c.course_nm);
    if (ov !== null) {
      byCourse.set(c.course_id, ov);
      used.add(ov);
    }
  }
  for (const c of sortedCourses) {
    if (!byCourse.has(c.course_id)) byCourse.set(c.course_id, pick(c.course_nm));
  }

  return { bySubject, byCourse };
}
