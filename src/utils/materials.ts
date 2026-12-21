import type { MaterialItem } from '../types';
import { parseLectureDeadline } from '../services/lmsScraper';

const KNOWN: Record<string, string> = {
  pdf: 'PDF',
  zip: 'ZIP', '7z': 'ZIP', rar: 'ZIP', alz: 'ZIP', egg: 'ZIP',
  xls: 'XLS', xlsx: 'XLS', csv: 'XLS',
  ppt: 'PPT', pptx: 'PPT',
  hwp: 'HWP', hwpx: 'HWP',
  doc: 'DOC', docx: 'DOC',
};

/** 자료 제목·파일 이름에서 파일 종류 (제목만 있고 확장자가 없으면 null: 종류를 지어내지 않음) */
export function fileTypeOf(name: string): string | null {
  const m = /\.([a-z0-9]{2,5})\s*$/i.exec((name || '').trim());
  return m ? KNOWN[m[1].toLowerCase()] || m[1].toUpperCase().slice(0, 4) : null;
}

/** 자료의 열람 마감 시각 (`(종료시한 : 2026.08.22 17:00:00)`). 없거나 읽지 못하면 null */
export function materialDeadline(m: Pick<MaterialItem, 'dateStr'>): number | null {
  if (!/종료|마감|까지/.test(m.dateStr || '')) return null;
  const ms = parseLectureDeadline(m.dateStr);
  return Number.isFinite(ms) ? ms : null;
}
