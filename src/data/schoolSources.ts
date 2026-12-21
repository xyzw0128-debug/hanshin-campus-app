/**
 * 학교 새 글 출처 목록 (소식 > 학교, 새 글 알림). 모두 로그인 없이 받는다. 2026-12-12 Chrome으로 확인.
 *
 * id 규칙: 홈페이지 본 사이트(kor) 게시판은 번호만('24'), 다른 K2Web 사이트는 'site/bbs'('domitory/1371'),
 * 그 밖의 사이트는 'lib/…', 'sw/…', 'job/…', 'him'. 처음부터 있던 '24'~'276'은 읽음·알림 기록이 이 id를 쓰므로 바꾸지 않는다.
 *
 * 글 번호(artclNo): 출처마다 새 글일수록 커지는 숫자 (K2Web 글 번호, 도서관 sb_no, 그누보드 wr_id, 일자리 id, 학보 idxno).
 * 새 글 판단(findNewNotices)이 '이전에 본 가장 큰 번호보다 큰 글'이라 이 성질이 필요하다.
 *
 * 열 주소는 항상 휴대폰 화면으로 (글 본문 주소만 열면 휴대폰에서 PC 화면이 됨).
 * K2Web은 게시판이 들어 있는 메뉴 화면(/{site}/{menuId}/subview.do?enc=…)으로 연다.
 */

export type SourceGroup = 'school' | 'life' | 'dept' | 'outside';

export const SOURCE_GROUPS: Array<{ id: SourceGroup; name: string }> = [
  { id: 'school', name: '학교' },
  { id: 'life', name: '학생 생활' },
  { id: 'dept', name: '학과' },
  { id: 'outside', name: '다른 학교 사이트' },
];

/** 목록 모양 (services/schoolSources.ts의 파서를 고름) */
export type SourceKind =
  | 'k2' // www.hs.ac.kr K2Web 게시판 (표형·카드형 모두)
  | 'hslib' // 도서관 공지
  | 'swNotice' // SW중심대학사업단 공지 (그누보드)
  | 'swProgram' // SW중심대학사업단 프로그램 신청 (모집기간)
  | 'jobBoard' // 대학일자리플러스센터 공지 (JSON)
  | 'jobPosting' // 대학일자리플러스센터 채용 (JSON)
  | 'rss'; // 한신학보 RSS

export interface SchoolSource {
  id: string;
  name: string;
  group: SourceGroup;
  kind: SourceKind;
  /** K2Web: 사이트 이름(kor, domitory …)과 게시판 번호, 휴대폰 화면 메뉴 번호 */
  site?: string;
  bbs?: string;
  menuId?: string;
  /** 도서관: 목록 화면 이름 (default_notice_list → 글은 default_notice_view) */
  page?: string;
  /** 학과 게시판: 학적의 학과·전공 이름과 맞춰 볼 이름들 (자동 추적) */
  depts?: string[];
  /** 기본으로 보여 주는 출처 (처음부터 있던 홈페이지 공지 5개). 알림은 따로 켬 */
  base?: boolean;
  /** 백그라운드 워커 확인 여부 (기본 true, false면 앱을 열 때만 확인 · D3) */
  backgroundCheck?: boolean;
}

const k2 = (
  id: string,
  name: string,
  group: SourceGroup,
  site: string,
  bbs: string,
  menuId: string,
  extra: Partial<SchoolSource> = {}
): SchoolSource => ({ id, name, group, kind: 'k2', site, bbs, menuId, ...extra });

export const SCHOOL_SOURCES: SchoolSource[] = [
  // 홈페이지 본 사이트 (처음부터 있던 5개는 id를 그대로)
  k2('24', '일반', 'school', 'kor', '24', '4953', { base: true }),
  k2('273', '행사', 'school', 'kor', '273', '4955', { base: true }),
  k2('274', '학사', 'school', 'kor', '274', '4956', { base: true }),
  k2('275', '장학', 'school', 'kor', '275', '4957', { base: true }),
  k2('276', '취업', 'school', 'kor', '276', '4958', { base: true }),
  k2('277', '학교 뉴스', 'school', 'kor', '277', '4954'),
  k2('278', '언론 보도', 'school', 'kor', '278', '4869'), // 글이 바깥 기사 링크 (extUrl)
  k2('2215', '전공 소식', 'school', 'kor', '2215', '10671'),

  // 학생 생활
  k2('1463', '식단표', 'life', 'kor', '1463', '8398'),
  k2('domitory/1371', '생활관', 'life', 'domitory', '1371', '8191'),
  k2('counsel/1783', '학생상담센터', 'life', 'counsel', '1783', '5972'),
  k2('advising/3184', '전공설계지원센터', 'life', 'advising', '3184', '17225'),
  k2('link/3065', '융합전공', 'life', 'link', '3065', '16713'),
  k2('able/1575', '장애학생지원센터', 'life', 'able', '1575', '6592'),
  k2('humanrights/2811', '인권센터', 'life', 'humanrights', '2811', '14557'),
  k2('interedu/1392', '파견유학', 'life', 'interedu', '1392', '8201'),

  // 학과 (학적의 학과·전공 이름으로 자동 추적)
  k2('aisw/3140', 'AI·SW학', 'dept', 'aisw', '3140', '16921', { depts: ['AI·SW학', 'AI·SW계열', 'AISW'] }),
  k2('aisw/3151', 'AI·SW학 인공지능', 'dept', 'aisw', '3151', '16957', { depts: ['인공지능'] }),
  k2('sce/2229', '컴퓨터공학부', 'dept', 'sce', '2229', '11214', { depts: ['컴퓨터공학'] }),
  k2('IT/1412', '소프트웨어융합학부', 'dept', 'IT', '1412', '4784', { depts: ['소프트웨어융합', '소프트웨어'] }),
  k2('itct/437', 'IT영상콘텐츠학과', 'dept', 'itct', '437', '6551', { depts: ['IT영상콘텐츠'] }),
  k2('aisemicon/2588', 'AI시스템반도체학', 'dept', 'aisemicon', '2588', '13287', { depts: ['AI시스템반도체'] }),
  k2('finmath/2241', '금융공학', 'dept', 'finmath', '2241', '11323', { depts: ['금융공학'] }),
  k2('hsstats/1196', '빅데이터융합학', 'dept', 'hsstats', '1196', '6273', { depts: ['빅데이터', '정보통계'] }),
  k2('hseco/1564', '경제금융학', 'dept', 'hseco', '1564', '6574', { depts: ['경제금융', '경제'] }),
  k2('hseco/1480', '경제금융학 학사', 'dept', 'hseco', '1480', '8430', { depts: ['경제금융', '경제'] }),
  k2('inno/1615', '경영학 학사', 'dept', 'inno', '1615', '4240', { depts: ['경영'] }),
  k2('itm/1895', '경영학(ITM)', 'dept', 'itm', '1895', '9199', { depts: ['ITM', 'IT경영'] }),
  k2('hsad/1565', '미디어영상광고홍보학', 'dept', 'hsad', '1565', '11855', { depts: ['광고홍보', '미디어영상'] }),
  k2('eact/3130', '동아시아통상학', 'dept', 'eact', '3130', '16899', { depts: ['동아시아통상'] }),
  k2('kca/3157', 'K-문화예술학', 'dept', 'kca', '3157', '16978', { depts: ['K-문화예술', '문화예술'] }),
  k2('deu/2312', '독일어문화학', 'dept', 'deu', '2312', '11641', { depts: ['독일'] }),
  k2('khistory/593', '한국사학', 'dept', 'khistory', '593', '3575', { depts: ['한국사'] }),
  k2('chinese/1636', '중국어문화학', 'dept', 'chinese', '1636', '6378', { depts: ['중국'] }),
  k2('hsrnc/1717', '종교문화학', 'dept', 'hsrnc', '1717', '6396', { depts: ['종교문화'] }),
  k2('philosophy/575', '철학', 'dept', 'philosophy', '575', '3516', { depts: ['철학'] }),
  k2('sis/3060', '자유전공학부', 'dept', 'sis', '3060', '16516', { depts: ['자유전공'] }),

  // 다른 학교 사이트
  { id: 'lib/notice', name: '도서관', group: 'outside', kind: 'hslib', page: 'default_notice' },
  { id: 'lib/academic', name: '도서관(서울)', group: 'outside', kind: 'hslib', page: 'default_academicnotice', backgroundCheck: false },
  { id: 'sw/notice', name: 'SW중심대학사업단', group: 'outside', kind: 'swNotice' },
  { id: 'sw/program', name: 'SW사업단 프로그램', group: 'outside', kind: 'swProgram' },
  { id: 'job/board', name: '일자리센터 공지', group: 'outside', kind: 'jobBoard' },
  { id: 'job/posting', name: '일자리센터 채용', group: 'outside', kind: 'jobPosting' },
  { id: 'him', name: '한신학보', group: 'outside', kind: 'rss' },
];

export const sourceById = (id: string): SchoolSource | undefined => SCHOOL_SOURCES.find(s => s.id === id);

/** 처음부터 있던 홈페이지 공지 5개 (소식 > 학교 기본 칩) */
export const BASE_SOURCES = SCHOOL_SOURCES.filter(s => s.base);

/**
 * 학적의 학과·전공 이름으로 학과 게시판 찾기 (자동 추적). 못 찾으면 빈 배열 → 학생이 직접 고름.
 * 학적 이름은 'AI·SW학', 'AI·SW계열 인공지능' 처럼 계열·세부전공이 섞여 올 수 있어 포함 관계로 본다.
 */
export function deptSourcesFor(...names: Array<string | undefined>): SchoolSource[] {
  const norm = (s: string) => s.replace(/[\s·ㆍ.\-()（）]/g, '').toUpperCase();
  const mine = names.filter(Boolean).map(n => norm(n!));
  if (mine.length === 0) return [];
  return SCHOOL_SOURCES.filter(
    s => s.group === 'dept' && (s.depts || []).some(d => mine.some(m => m.includes(norm(d))))
  );
}

/** 출처 이름 (모르는 id는 '학교') */
export const sourceName = (id: string): string => sourceById(id)?.name || '학교';

/**
 * 받아 오는 출처: 기본 5개 + 학생이 구독하거나 알림을 켠 출처.
 * - `subscribed`를 넘기지 않은 기존 호출은 `alerts`를 구독 목록으로 함께 취급(하위 호환).
 * - 알림(`alerts`)을 켠 출처는 목록에도 항상 포함된다.
 */
export function followedSources(alerts: string[] | undefined, subscribed?: string[] | undefined): SchoolSource[] {
  const on = new Set([...(alerts || []), ...(subscribed || [])]);
  return SCHOOL_SOURCES.filter(s => s.base || on.has(s.id));
}

/** 백그라운드 워커가 확인할 수 있는 출처인지 (D3: 도서관(서울)만 제외, 나머지 비-K2Web 6개 포함 유지) */
export const isBackgroundCheckable = (src: SchoolSource): boolean => src.backgroundCheck !== false;

/** 백그라운드 워커에 넘길 학교 새 글 출처 (학생이 알림을 켠 것 중 백그라운드 지원 출처만) */
export function backgroundCheckSources(alerts: string[] | undefined): SchoolSource[] {
  const on = new Set(alerts || []);
  return SCHOOL_SOURCES.filter(s => on.has(s.id) && isBackgroundCheckable(s));
}

/**
 * 학적으로 찾은 학과 게시판 중 아직 켜지 않은 것 (자동 추적). done은 이전에 자동으로 켠 id(config.schoolDeptAuto).
 * 한 번 자동으로 켠 게시판은 학생이 끄면 다시 켜지 않는다. 학과가 바뀌어 새 게시판이 찾아지면 그것만 켠다.
 */
export function deptSourcesToEnable(done: string | undefined, ...names: Array<string | undefined>): { add: string[]; key: string } | null {
  const found = deptSourcesFor(...names).map(s => s.id);
  if (found.length === 0) return null;
  const before = new Set((done || '').split(',').filter(Boolean));
  const add = found.filter(id => !before.has(id));
  if (add.length === 0) return null;
  return { add, key: [...before, ...add].join(',') };
}
