// 한 칸 크기 상한 (6단계, docs/db-redesign.md 9절)
// Android는 조회 결과를 2MB짜리 CursorWindow로 읽는다. 한 행이 이보다 크면 API 28+에서 SQLiteBlobTooBigException이 나
// 그 행을 다시는 읽지 못하므로, 커질 수 있는 열(공지 본문·첨부·학사 JSON)은 쓰기 전에 여기서 막는다.
import { debugLog } from '../services/debugLog';

/** 한 칸에 쓸 수 있는 최대 UTF-8 바이트 (2MB에서 같은 행의 다른 열 몫을 뺀 값) */
export const MAX_CELL_BYTES = 1.5 * 1024 * 1024;
/** 첨부 목록 JSON 상한: 같은 행의 body_html(최대 1.5MB)과 합쳐도 2MB CursorWindow 미만이 되도록 제한 */
export const MAX_ATTACHMENTS_BYTES = 256 * 1024;

/** 문자열의 UTF-8 바이트 수 (짝이 없는 서로게이트는 U+FFFD 3바이트) */
export function utf8ByteLength(s: string): number {
  return new TextEncoder().encode(s).length;
}

/** 최대 maxBytes까지만. 글자(코드 포인트) 중간에서 자르지 않는다 */
export function truncateUtf8(s: string, maxBytes: number): string {
  const bytes = new TextEncoder().encode(s);
  if (bytes.length <= maxBytes) return s;
  let end = Math.max(0, maxBytes);
  while (end > 0 && (bytes[end] & 0xc0) === 0x80) end--;
  return new TextDecoder().decode(bytes.subarray(0, end));
}

/**
 * 본문 HTML/평문: 상한을 넘으면 자른다. 실제 HTML 태그(`<div...`, `</p`, `<!--`) 중간에서 잘렸으면 그 태그를 통째로 뺀다.
 * 평문 안의 부등호("점수 < 60")는 태그로 오인해 앞부분까지 날리지 않는다. 로그에는 크기만 남긴다.
 */
export function guardHtmlCell(html: string, what: string, maxBytes: number = MAX_CELL_BYTES): string {
  if (html.length * 3 <= maxBytes) return html; // UTF-16 한 단위는 UTF-8 3바이트를 넘지 않음
  const size = utf8ByteLength(html);
  if (size <= maxBytes) return html;
  const cut = truncateUtf8(html, maxBytes);
  const open = cut.lastIndexOf('<');
  debugLog('db', `${what}: ${size} bytes > ${maxBytes}, 잘라서 저장`);
  if (open > cut.lastIndexOf('>') && /^<\/?[A-Za-z!]/.test(cut.slice(open))) {
    return cut.slice(0, open);
  }
  return cut;
}

/** JSON 칸: 자르면 깨지므로 상한을 넘으면 쓰지 않는다 (false) */
export function jsonCellFits(json: string, what: string, maxBytes: number = MAX_CELL_BYTES): boolean {
  if (json.length * 3 <= maxBytes) return true;
  const size = utf8ByteLength(json);
  if (size <= maxBytes) return true;
  debugLog('db', `${what}: ${size} bytes > ${maxBytes}, 저장하지 않음`);
  return false;
}
