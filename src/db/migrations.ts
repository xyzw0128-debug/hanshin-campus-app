// 마이그레이션 순서 정하기와 적용 (docs/db-redesign.md 1.2)
// 원본은 src/db/migrations/NNN_설명.sql 하나뿐이다. Android는 Gradle이 assets/db/migrations/로 복사하고 LocalDbHelper가 같은 규칙으로 적용한다.
// 이 파일은 fs를 쓰지 않는다: 파일 읽기는 nodeDriver(Node)가 맡는다.
import { splitStatements } from './sqlUtils';

export interface Migration {
  version: number;
  name: string;
  sql: string;
}

const NAME_RE = /^(\d{3})_[A-Za-z0-9_-]+\.sql$/;

/** 'NNN_설명.sql' → 번호 (형식이 아니면 null) */
export function migrationVersion(fileName: string): number | null {
  const m = NAME_RE.exec(fileName);
  return m ? parseInt(m[1], 10) : null;
}

/** 파일 이름들 → 번호순. 형식이 아닌 이름은 버리고, 번호가 1부터 빈칸 없이 이어지지 않으면 오류 */
export function sortMigrationNames(names: string[]): string[] {
  const list = names
    .map(name => ({ name, version: migrationVersion(name) }))
    .filter(x => x.version !== null)
    .sort((a, b) => a.version - b.version);
  list.forEach((x, i) => {
    if (x.version !== i + 1) throw new Error(`마이그레이션 번호가 이어지지 않습니다: ${x.name} (기대 ${String(i + 1).padStart(3, '0')})`);
  });
  return list.map(x => x.name);
}

/** 마이그레이션을 실행할 엔진이 제공할 것 (Node DatabaseSync 등) */
export interface MigrationEngine {
  exec(sql: string, params?: unknown[]): void;
  userVersion(): number;
  begin(): void;
  commit(): void;
  rollback(): void;
}

/**
 * user_version보다 큰 마이그레이션만 트랜잭션 하나로 적용하고 user_version = 마지막 번호로 올린다.
 * onCreate: user_version이 0(새 파일)일 때 같은 트랜잭션 안에서 한 번 (meta.account_hash 기록용).
 * 돌려주는 값: [이전 버전, 이후 버전]. DB가 앱보다 새 버전이면 오류(내려가기 없음).
 */
export function applyMigrations(engine: MigrationEngine, migrations: Migration[], onCreate?: () => void): [number, number] {
  const from = engine.userVersion();
  const target = migrations.length ? migrations[migrations.length - 1].version : 0;
  if (from > target) throw new Error(`DB 버전(${from})이 앱이 아는 버전(${target})보다 높습니다`);
  if (from === target) return [from, target];
  engine.begin();
  try {
    for (const m of migrations) {
      if (m.version <= from) continue;
      for (const stmt of splitStatements(m.sql)) engine.exec(stmt);
    }
    if (from === 0 && onCreate) onCreate();
    // PRAGMA는 자리표시자를 받지 않는다: 정수만 넣는다
    engine.exec(`PRAGMA user_version = ${Math.trunc(target)}`);
    engine.commit();
  } catch (e) {
    engine.rollback();
    throw e;
  }
  return [from, target];
}
