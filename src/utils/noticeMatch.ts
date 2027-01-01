/** 받은 상세가 그 공지의 것인지 (다른 글·오류 화면이 오면 쓰지 않음). 목록 제목은 잘리거나 말머리가 붙을 수 있어 포함 관계로 봄.
 * 상세 제목이 더 짧으면 "안내"처럼 흔한 말만 같은 경우를 빼려고 6자 이상일 때만 인정 */
export function isSameNoticeTitle(detailTitle: string | undefined, listTitle: string): boolean {
  const key = (t: string) => t.replace(/\s+/g, '');
  const a = key(detailTitle || '');
  const b = key(listTitle || '');
  return !!a && !!b && (a.includes(b) || (a.length >= 6 && b.includes(a)));
}
