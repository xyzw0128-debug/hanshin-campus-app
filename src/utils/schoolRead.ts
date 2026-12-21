import type { AppStateData, HomepageData, HomepageNotice } from '../types';

/**
 * 학교 공지(홈페이지 게시판) 읽음 기록. 학교 서버에는 읽음 정보가 없어 이 기기에만 둔다.
 * - schoolReadFrom: 이 기능을 처음 쓴 날의 기준일. 그 전 글은 읽은 것으로 봄 (처음부터 수십 개가 안 읽음으로 뜨지 않게)
 * - schoolReads: 학생이 직접 바꾼 값 (true 읽음, false 안 읽음)
 * - homepage.readBaseline: 기본 5개 밖 출처를 처음 받았을 때의 가장 큰 글 번호. 그 번호까지는 읽은 것으로 봄.
 *   카드형 게시판(학교 뉴스 등)은 목록에 날짜가 없어 기준일로 비교할 수 없어서 글 번호로 본다.
 */
export const schoolKey = (n: Pick<HomepageNotice, 'boardId' | 'artclNo'>) => `${n.boardId}_${n.artclNo}`;

/** 정렬·표시할 날짜: 목록의 날짜, 없으면 앱이 처음 본 날 */
export const schoolDate = (n: Pick<HomepageNotice, 'dateStr' | 'seenDate'>) => n.dateStr || n.seenDate || '';

const digits = (s?: string) => (s || '').replace(/\D/g, '').slice(0, 8);

const START_DAYS = 3;
export function initialSchoolReadFrom(nowMs: number): string {
  const d = new Date(nowMs - START_DAYS * 86_400_000);
  return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
}

export function isSchoolRead(
  n: HomepageNotice,
  state: Pick<AppStateData, 'schoolReads' | 'schoolReadFrom'> & { homepage?: Pick<HomepageData, 'readBaseline'> }
): boolean {
  const own = state.schoolReads?.[schoolKey(n)];
  if (own !== undefined) return own;
  if (!state.schoolReadFrom) return true;
  const baseline = state.homepage?.readBaseline?.[n.boardId];
  if (baseline !== undefined && (Number(n.artclNo) || 0) <= baseline) return true;
  const day = digits(n.dateStr);
  // 날짜가 없는 글: 기준 번호보다 큰 글(처음 받은 뒤에 올라온 글)만 안 읽음. 기준이 없으면 읽음으로 (안 읽음이 쌓이지 않게)
  if (!day) return baseline === undefined;
  return day < state.schoolReadFrom;
}

/** 게시판 목록에서 사라진 글의 기록은 지움 */
export function pruneSchoolReads(reads: Record<string, boolean>, notices: HomepageNotice[]): Record<string, boolean> {
  const alive = new Set(notices.map(schoolKey));
  return Object.fromEntries(Object.entries(reads).filter(([k]) => alive.has(k)));
}
