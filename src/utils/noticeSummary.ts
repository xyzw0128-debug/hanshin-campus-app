/**
 * 공지 본문을 기기 안에서 3줄로 줄인다 (외부 서비스로 보내지 않음).
 * 본문이 없거나 제목과 같으면 null → 호출하는 쪽은 기존 summaryLines(제목)를 그대로 둔다.
 * 5자 이하 줄과 주소(http…)로 시작하는 줄은 건너뛴다.
 */
export function noticeSummaryLines(title: string, body?: string | null): string[] | null {
  if (!body || body === title) return null;
  const lines = body
    .split(/[\n\r]+/)
    .map(l => l.trim())
    .filter(l => l.length > 5 && !l.startsWith('http'));
  return lines.length > 0 ? lines.slice(0, 3) : null;
}
