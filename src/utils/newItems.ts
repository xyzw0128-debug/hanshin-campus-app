/** 요청이 따로 실패할 수 있어 첫 확인 여부를 따로 보는 묶음: 과제·퀴즈 / 과목 공지 / 포털 공지 */
export type SeenGroup = 'todo' | 'notice' | 'portal';

export function seenGroupOf(id: string): SeenGroup {
  if (id.startsWith('PORTAL_LMS_')) return 'portal';
  return /_(assignment|lecture|quiz)_/.test(id) ? 'todo' : 'notice';
}

/**
 * 앱이 알릴 새 항목인지 판단하는 함수를 만든다: 같은 묶음을 전에 받은 적이 있고, 그때 없던 항목만 새것.
 * (첫 동기화에서 포털 공지만 받았다고 다음에 받은 기존 과제를 모두 새것으로 알리지 않게)
 * 본 항목 ID로 짐작하지 않음: 워커가 기록한 항목도 섞여 있어, 앱이 받은 적 없는 묶음을 받은 것으로 잘못 볼 수 있다.
 */
export function newItemChecker(
  savedSeen: readonly string[],
  baselines: readonly SeenGroup[],
  backgroundSeen: readonly string[] = []
): (id: string) => boolean {
  const known = new Set(baselines);
  const seen = new Set([...savedSeen, ...backgroundSeen]);
  return id => !seen.has(id) && known.has(seenGroupOf(id));
}

/** 저장된 첫 확인 기록. 이 값이 없는 1.4.0의 저장 상태에서만 본 항목 ID로 짐작한다 */
export function savedBaselines(state: { seenItemKeys?: string[]; seenBaselines?: SeenGroup[] }): SeenGroup[] {
  return state.seenBaselines ?? [...new Set((state.seenItemKeys || []).map(seenGroupOf))];
}
