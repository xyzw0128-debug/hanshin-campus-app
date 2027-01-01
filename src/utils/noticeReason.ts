import type { NoticeItem } from '../types';
import { parseNoticeDate } from './date';

/**
 * LMS 공지 분류. 먼저 올라온 게시판으로 나누고(과목 / LMS 안내 / 학습지원), 제목 단어로 이유를 찾는 것은 과목 공지에만 쓴다.
 * 본문에는 '중요'·'시험'이 흔해 오탐이 많으므로 제목만 본다. 학생이 직접 중요 표시·해제한 값(mark)이 늘 우선.
 */
export type NoticeReason = '휴강·수업 변경' | '마감 변경' | '시험' | '장소·시간 변경' | '확인 필요';

const RULES: Array<[NoticeReason, RegExp]> = [
  ['휴강·수업 변경', /휴강|보강|결강|수업\s*취소|대체\s*수업|(줌|zoom|비대면|온라인|실시간)\s*(수업|강의)/i],
  ['마감 변경', /(마감|기한|제출일?)\s*(연장|변경)|추가\s*제출/],
  ['장소·시간 변경', /(강의실|실습실|장소|시간|일정)\s*변경/],
  ['시험', /중간\s*고사|기말\s*고사|(시험|퀴즈)\s*(일정|범위|장소|시간|변경|안내|공지)/],
  // 이유는 알 수 없지만 교수가 직접 [긴급] 말머리를 단 공지
  ['확인 필요', /^\s*[[(]\s*긴급/],
];

export const PORTAL_COURSE_ID = 'PORTAL_LMS';

export type NoticeBoard = '과목' | 'LMS 안내' | '학습지원';

/** 어느 게시판 공지인지: 과목 공지 / 이러닝 공지(LMS 안내) / 교수학습 공지(학습지원) */
export function noticeBoard(n: Pick<NoticeItem, 'courseId' | 'courseNm'>): NoticeBoard {
  if (n.courseId !== PORTAL_COURSE_ID) return '과목';
  return /교수학습/.test(n.courseNm || '') ? '학습지원' : 'LMS 안내';
}

export function noticeReason(n: Pick<NoticeItem, 'courseId' | 'title'>): NoticeReason | null {
  if (n.courseId === PORTAL_COURSE_ID) return null;
  return RULES.find(([, re]) => re.test(n.title || ''))?.[0] ?? null;
}

/** 공지에 붙일 표시. 직접 해제했으면 없음, 직접 표시했는데 찾은 이유가 없으면 '중요' */
export function noticeTag(n: Pick<NoticeItem, 'courseId' | 'title' | 'mark'>): NoticeReason | '중요' | null {
  if (n.mark === false) return null;
  return noticeReason(n) ?? (n.mark ? '중요' : null);
}

/** 이보다 오래된 공지는 처음 설치했을 때 한 학기치가 한꺼번에 올라오지 않게 '먼저 볼 것'에 넣지 않음 */
export const PIN_DAYS = 30;

/**
 * '먼저 볼 것'에 남아 있어야 하는 공지. 열어 본 것만으로는 빠지지 않고, 학생이 확인을 눌러(읽음) 야 빠진다.
 * 직접 중요 표시한 공지는 읽음·날짜와 관계없이 해제할 때까지 남는다.
 */
export function needsConfirm(n: Pick<NoticeItem, 'id' | 'courseId' | 'title' | 'dateStr' | 'mark'>, readIds: Set<string>, nowMs: number): boolean {
  if (n.mark !== undefined) return n.mark;
  if (readIds.has(n.id) || !noticeReason(n)) return false;
  const ms = parseNoticeDate(n.dateStr);
  return !ms || nowMs - ms <= PIN_DAYS * 86_400_000;
}
