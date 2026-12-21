// 학사 묶음 데이터 rc_academic + 학생 정보 rc_profile (5단계, docs/db-redesign.md 8절)
// 개인 데이터(성적·시간표·학적·등록금 등)라 계정 DB에만 쓴다. 게스트 DB에는 절대 쓰지 않는다(sync/schoolShadow가 막음).
// AcademicData의 키 하나 = dataset 한 행(값은 JSON TEXT). 값이 undefined인 키는 쓰지 않아,
// 지금 화면처럼 조회에 실패한 하위 항목은 이전 값이 남는다.
import type { AcademicData, StudentProfile } from '../../types';
import type { CacheTx } from '../cacheTx';
import { jsonCellFits } from '../sizeGuard';
import type { AccountScope, LocalDbClient } from '../types';

export const ACADEMIC_SOURCE = 'academic';

export interface AcademicRow {
  dataset: string;
  json: string;
}

export interface AcademicWriteInput {
  datasets: AcademicRow[];
  /** null이면 rc_profile을 건드리지 않음 */
  profile: string | null;
}

const DATASET_RE = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;

/** 쓸 값. 쓸 것이 하나도 없으면 null */
export function academicWriteInput(academic: AcademicData | undefined | null, profile: StudentProfile | undefined | null): AcademicWriteInput | null {
  const datasets: AcademicRow[] = [];
  if (academic && typeof academic === 'object') {
    for (const key of Object.keys(academic).sort()) {
      const v = (academic as unknown as Record<string, unknown>)[key];
      if (v === undefined || !DATASET_RE.test(key)) continue;
      const json = JSON.stringify(v);
      if (json === undefined) continue; // 함수·심볼 등 JSON으로 못 바꾸는 값
      // 너무 크면(CursorWindow 2MB 예방) 그 묶음만 건너뛴다 → 전에 저장한 값이 남는다
      if (!jsonCellFits(json, `rc_academic.${key}`)) continue;
      datasets.push({ dataset: key, json });
    }
  }
  const profileJson = profile && typeof profile === 'object' ? JSON.stringify(profile) : null;
  const p = profileJson !== null && jsonCellFits(profileJson, 'rc_profile.json') ? profileJson : null;
  if (!datasets.length && p === null) return null;
  return { datasets, profile: p };
}

export function academicInputSignature(input: AcademicWriteInput): string {
  return JSON.stringify(input);
}

export function writeAcademic(tx: CacheTx, input: AcademicWriteInput): void {
  for (const d of input.datasets) {
    tx.upsert('rc_academic', ['dataset'], { dataset: d.dataset, json: d.json, sync_gen: tx.gen, fetched_at: tx.now });
  }
  if (input.profile !== null) tx.upsert('rc_profile', ['id'], { id: 1, json: input.profile, fetched_at: tx.now });
}

export const ACADEMIC_TABLES = ['rc_academic', 'rc_profile'];

export interface AcademicSnapshot {
  academicData: AcademicData | undefined;
  profile: StudentProfile | undefined;
}

function parse(json: unknown): unknown {
  if (typeof json !== 'string') return undefined;
  try {
    return JSON.parse(json);
  } catch {
    return undefined;
  }
}

export async function readAcademicSnapshot(db: LocalDbClient, account: AccountScope): Promise<AcademicSnapshot> {
  const [rows, prof] = await Promise.all([
    db.query<{ dataset: string; json: string | null }>(account, 'SELECT dataset, json FROM rc_academic ORDER BY dataset'),
    db.query<{ json: string | null }>(account, 'SELECT json FROM rc_profile WHERE id = 1'),
  ]);
  let academicData: AcademicData | undefined;
  for (const r of rows) {
    const v = parse(r.json);
    if (v === undefined) continue;
    (academicData ||= {} as AcademicData);
    (academicData as unknown as Record<string, unknown>)[r.dataset] = v;
  }
  const p = parse(prof[0]?.json);
  return { academicData, profile: p && typeof p === 'object' && !Array.isArray(p) ? (p as StudentProfile) : undefined };
}
