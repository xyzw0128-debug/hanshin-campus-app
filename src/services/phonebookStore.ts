import type { PhonebookData } from '../types';
import { PHONEBOOK_REFRESH_MS } from '../utils/academicTerm';
import { fetchPhonebook } from './phonebookScraper';

/** 전화번호부 캐시 (공개 자료라 localStorage). 전화 탭과 앱 동기화가 같이 쓴다 */
const CACHE_KEY = 'hs_app_phonebook_v1';
/** 동기화가 전화번호부를 새로 받았을 때 열려 있는 전화 탭에 알림 */
export const PHONEBOOK_UPDATED_EVENT = 'hsPhonebookUpdated';

export function loadCachedPhonebook(): PhonebookData | null {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PhonebookData;
    if (!parsed || !Array.isArray(parsed.entries) || typeof parsed.fetchedAt !== 'number') {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

/** 마지막으로 온전히 받은 시각. 일부만 받았거나 비어 있으면 undefined (다시 받게) */
export function phonebookFetchedAt(): number | undefined {
  const c = loadCachedPhonebook();
  return c && !c.partial && c.entries.length > 0 ? c.fetchedAt : undefined;
}

/** 전화번호부를 받아 저장. 온전히 받은 지 maxAgeMs가 지났을 때만 (0이면 바로) */
export async function refreshPhonebook(maxAgeMs = PHONEBOOK_REFRESH_MS): Promise<PhonebookData> {
  const cached = loadCachedPhonebook();
  const at = phonebookFetchedAt();
  if (cached && at && Date.now() - at < maxAgeMs) return cached;
  const fetched = await fetchPhonebook();
  // M8: 부분 실패 시 기존 온전한 캐시의 누락된 kind(부서/교수)를 보존
  let next = fetched;
  if (fetched.partial && cached && cached.entries.length > 0) {
    const pick = (kind: 'org' | 'prof') => {
      const got = fetched.entries.filter(e => e.kind === kind);
      return got.length ? got : cached.entries.filter(e => e.kind === kind);
    };
    next = { ...fetched, entries: [...pick('org'), ...pick('prof')] };
  }
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(next));
  } catch {
    // 저장 공간 부족 등은 무시
  }
  window.dispatchEvent(new Event(PHONEBOOK_UPDATED_EVENT));
  return next;
}
