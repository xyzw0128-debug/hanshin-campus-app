import { WHATS_NEW, WHATS_NEW_BASELINE, type ReleaseNote } from '../data/whatsNew';
import { compareVersions } from '../services/updateCheck';

const SEEN_KEY = 'hs_whats_new_seen';

/**
 * 업데이트 뒤 보여 줄 바뀐 점. seen: 마지막으로 본 버전(기록이 없으면 null), updated: 전 버전 위에 업데이트한 앱인지.
 * 여러 버전을 건너뛰었으면 그 사이 것을 모두. 새로 설치한 앱이면 없음
 */
export function unseenNotes(seen: string | null, updated: boolean, current: string, notes: ReleaseNote[] = WHATS_NEW): ReleaseNote[] {
  const from = seen ?? (updated ? WHATS_NEW_BASELINE : current);
  return notes.filter(n => compareVersions(n.version, from) > 0 && compareVersions(n.version, current) <= 0);
}

export function seenVersion(): string | null {
  try {
    return localStorage.getItem(SEEN_KEY);
  } catch {
    return null;
  }
}

export function markSeen(version: string) {
  try {
    localStorage.setItem(SEEN_KEY, version);
  } catch {}
}
