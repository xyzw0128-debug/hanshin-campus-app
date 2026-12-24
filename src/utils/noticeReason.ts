import type { NoticeItem } from '../types';
import { parseNoticeDate } from './date';

/**
 * 소식 > '먼저 볼 것': 내 수업이나 제출 일정이 바뀌는 과목 공지.
 * 제목의 단어로만 판정한다(본문에는 '중요'·'시험'이 흔해 오탐이 많음). LMS 전체(포털) 공지는 해당하지 않음.
 */
export type NoticeReason = '휴강·수업 변경' | '마감 변경' | '시험' | '장소·시간 변경' | '긴급';

const RULES: Array<[NoticeReason, RegExp]> = [
  // 교수가 직접 단 말머리가 먼저: '[긴급] 휴강 안내'는 긴급
  ['긴급', /^\s*[[(]\s*긴급/],
  ['휴강·수업 변경', /휴강|보강|결강|수업\s*취소|대체\s*수업|(줌|zoom|비대면|온라인|실시간)\s*(수업|강의)/i],
  ['마감 변경', /(마감|기한|제출일?)\s*(연장|변경)|추가\s*제출/],
  ['장소·시간 변경', /(강의실|실습실|장소|시간|일정)\s*변경/],
  ['시험', /중간\s*고사|기말\s*고사|(시험|퀴즈)\s*(일정|범위|장소|시간|변경|안내|공지)/],
];

export const PORTAL_COURSE_ID = 'PORTAL_LMS';

export function noticeReason(n: Pick<NoticeItem, 'courseId' | 'title'>): NoticeReason | null {
  if (n.courseId === PORTAL_COURSE_ID) return null;
  return RULES.find(([, re]) => re.test(n.title || ''))?.[0] ?? null;
}

/** 이보다 오래된 공지는 처음 설치했을 때 한 학기치가 한꺼번에 올라오지 않게 '먼저 볼 것'에 넣지 않음 */
export const PIN_DAYS = 30;

/**
 * '먼저 볼 것'에 남아 있어야 하는 공지. 열어 본 것만으로는 빠지지 않고, 학생이 확인을 눌러(읽음) 야 빠진다.
 */
export function needsConfirm(n: Pick<NoticeItem, 'id' | 'courseId' | 'title' | 'dateStr'>, readIds: Set<string>, nowMs: number): boolean {
  if (readIds.has(n.id) || !noticeReason(n)) return false;
  const ms = parseNoticeDate(n.dateStr);
  return !ms || nowMs - ms <= PIN_DAYS * 86_400_000;
}
