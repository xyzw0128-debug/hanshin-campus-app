import React, { useState, useEffect, useMemo } from 'react';
import {
  GraduationCap,
  Award,
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  RefreshCw,
  BookOpen,
  MapPin,
  TrendingUp,
  Clock,
  X,
  EyeOff,
} from 'lucide-react';
import { AcademicData, SemesterGrade, TimetableItem } from '../types';

// 기존 import 경로 호환용 재내보내기
export { SUBJECT_PALETTE, mergeDayTimetable } from '../utils/timetable';
export type { TimetablePaletteColor, MergedTimetableItem } from '../utils/timetable';

import type { AcademicSub } from '../utils/navHistory';

/** 이 화면이 그리는 것: 학사 하위 화면 중 성적·졸업 진단 */
export type AcademicSection = Exclude<AcademicSub, 'hub' | 'schedule'>;

interface AcademicViewProps {
  academicData?: AcademicData;
  isLoading: boolean;
  onRefresh: () => void;
  section: AcademicSection;
  /** 학사 탭 가리기 중 (성적·졸업 진단은 내용 대신 안내를 보여 줌, 펼치기는 App이 관리) */
  hidden?: boolean;
  onReveal?: () => void;
}

export const AcademicView: React.FC<AcademicViewProps> = ({
  academicData,
  isLoading,
  onRefresh,
  section,
  hidden,
  onReveal,
}) => {
  // 화면 이름과 새로고침·가리기 버튼은 상단 바(ClassesHeader, AcademicHubHeader)에 있음
  const activeSection = section;
  const gradesHidden = !!hidden;
  const [expandedSemester, setExpandedSemester] = useState<string | null>(() => {
    return academicData?.gradeSummary?.semesters[0]
      ? `${academicData.gradeSummary.semesters[0].year}-${academicData.gradeSummary.semesters[0].semester}`
      : null;
  });

  // academicData가 로드된 후 최신 학기를 자동으로 확장
  useEffect(() => {
    if (academicData?.gradeSummary?.semesters[0]) {
      setExpandedSemester(
        `${academicData.gradeSummary.semesters[0].year}-${academicData.gradeSummary.semesters[0].semester}`
      );
    }
  }, [academicData?.gradeSummary?.semesters]);

  const gradeSummary = academicData?.gradeSummary;
  const timetable = academicData?.timetable || [];
  const graduation = academicData?.graduation;

  const toggleSemester = (semKey: string) => {
    setExpandedSemester(prev => (prev === semKey ? null : semKey));
  };

  const getGradeBadge = (grade: string) => {
    const g = grade.toUpperCase();
    if (g.startsWith('A')) {
      return 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300 border-emerald-300';
    }
    if (g.startsWith('B')) {
      return 'bg-blue-100 text-blue-800 dark:bg-blue-950/60 dark:text-blue-300 border-blue-300';
    }
    if (g.startsWith('C') || g.startsWith('D')) {
      return 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300 border-amber-300';
    }
    if (g === 'P') {
      return 'bg-zinc-100 text-zinc-800 dark:bg-zinc-800 dark:text-zinc-200 border-zinc-300';
    }
    return 'bg-red-100 text-red-800 dark:bg-red-950/60 dark:text-red-300 border-red-300';
  };

  if (!academicData || (!gradeSummary && !graduation && timetable.length === 0)) {
    return (
      <div className="space-y-4 pb-6">
        <div className="p-6 bg-surface-container border border-outline-variant rounded-2xl text-center space-y-3.5">
          <div className="w-14 h-14 rounded-2xl bg-primary-container text-primary flex items-center justify-center mx-auto">
            <Award className="w-7 h-7" />
          </div>
          <div>
            <h3 className="text-sm font-bold text-on-surface">종합정보시스템 성적</h3>
            <p className="text-xs text-on-surface-muted mt-1 leading-relaxed max-w-xs mx-auto">
              학교 종합정보시스템(hsctis)과 연동하여 내 성적과 졸업 진단을 가져옵니다.
            </p>
          </div>
          <button
            onClick={onRefresh}
            disabled={isLoading}
            className="w-full py-3.5 bg-primary text-on-primary font-bold text-xs rounded-xl transition-all active:scale-[0.98] disabled:opacity-50 flex items-center justify-center gap-2"
          >
            <RefreshCw className={`w-4 h-4 ${isLoading ? 'animate-spin' : ''}`} />
            <span>{isLoading ? '종합정보시스템 데이터 조회 중...' : '학사 데이터 동기화하기'}</span>
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-3.5 pb-6">
      {/* 학사 가리기: 눌러야(또는 위 눈 아이콘) 성적·졸업 진단 표시 */}
      {gradesHidden && (
        <button
          onClick={onReveal}
          className="w-full p-8 bg-surface-container border border-outline-variant rounded-2xl text-center space-y-1"
        >
          <EyeOff className="w-6 h-6 mx-auto text-on-surface-muted" />
          <p className="text-sm font-bold text-on-surface">학사 정보가 가려져 있습니다</p>
          <p className="text-xs text-on-surface-muted">눌러서 보기 · 학사 탭을 떠나면 다시 가려요 · 설정에서 끌 수 있습니다</p>
        </button>
      )}

      {/* [1. 성적/평점 섹션] */}
      {activeSection === 'grades' && !gradesHidden && (
        <div className="space-y-3.5">
          {/* 전체 GPA 요약 카드 */}
          {gradeSummary && (
            <div className="bg-primary text-on-primary p-4 rounded-2xl relative overflow-hidden">
              <div className="relative z-10">
                <div className="flex items-center justify-between mb-2">
                  <span className="text-xs font-semibold text-on-primary/80">
                    전체 누적 학점 / 평점평균
                  </span>
                  <span className="px-2 py-0.5 rounded-full text-label-s font-bold bg-on-primary/20 text-on-primary">
                    {gradeSummary.totalGpa >= 4.0
                      ? '최우수'
                      : gradeSummary.totalGpa >= 3.5
                      ? '우수'
                      : '일반'}
                  </span>
                </div>

                <div className="flex items-baseline gap-2 mb-3">
                  <span className="text-3xl font-bold tracking-tight">
                    {gradeSummary.totalGpa.toFixed(2)}
                  </span>
                  <span className="text-sm font-semibold text-on-primary/80">
                    / 4.5
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-2 pt-2 border-t border-on-primary/20 text-xs">
                  <div>
                    <span className="text-on-primary/80 block text-label-s">
                      취득 / 신청 학점
                    </span>
                    <span className="font-bold">
                      {gradeSummary.totalAcquiredCredits} / {gradeSummary.totalAppliedCredits} 학점
                    </span>
                  </div>
                  <div>
                    <span className="text-on-primary/80 block text-label-s">
                      환산 백분율
                    </span>
                    <span className="font-bold">
                      {gradeSummary.totalPercentile ? `${gradeSummary.totalPercentile}점` : '-'}
                    </span>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* 학기별 성적 아코디언 */}
          <div className="space-y-2.5">
            <h3 className="text-xs font-bold text-on-surface px-1 flex items-center gap-1.5">
              <TrendingUp className="w-3.5 h-3.5 text-primary" />
              학기별 성적표
            </h3>

            {(!gradeSummary || gradeSummary.semesters.length === 0) ? (
              <div className="p-8 text-center bg-surface-container rounded-2xl border border-outline-variant text-xs text-on-surface-muted">
                조회된 성적 내역이 없습니다.
              </div>
            ) : (
              gradeSummary.semesters.map((sem: SemesterGrade) => {
                const semKey = `${sem.year}-${sem.semester}`;
                const isExpanded = expandedSemester === semKey;

                return (
                  <div
                    key={semKey}
                    className="bg-surface-container border border-outline-variant rounded-2xl overflow-hidden transition-all"
                  >
                    <button
                      onClick={() => toggleSemester(semKey)}
                      className="w-full p-3.5 flex items-center justify-between text-left hover:bg-zinc-50 dark:hover:bg-zinc-800/50 transition-colors"
                    >
                      <div className="flex items-center gap-2">
                        <span className="font-bold text-xs text-on-surface">
                          {sem.year}학년도 {sem.semester}
                        </span>
                        <span className="text-label-s font-semibold text-on-surface-muted">
                          {sem.acquiredCredits}학점
                        </span>
                      </div>

                      <div className="flex items-center gap-2.5">
                        <span className="text-xs font-bold text-primary">
                          {sem.semesterGpa.toFixed(2)}
                          <span className="text-label-s font-normal text-on-surface-muted ml-0.5">/ 4.5</span>
                        </span>
                        {isExpanded ? (
                          <ChevronUp className="w-4 h-4 text-on-surface-muted" />
                        ) : (
                          <ChevronDown className="w-4 h-4 text-on-surface-muted" />
                        )}
                      </div>
                    </button>

                    {isExpanded && (
                      <div className="p-3 bg-surface border-t border-outline-variant space-y-1.5">
                        {sem.subjects.map((sub, idx) => (
                          <div
                            key={idx}
                            className="p-2.5 bg-surface-container rounded-xl border border-outline-variant flex items-center justify-between"
                          >
                            <div className="min-w-0 flex-1 pr-2">
                              <div className="flex items-center gap-1.5 mb-0.5">
                                <span className="text-label-s font-bold text-on-surface-muted bg-surface-container-high px-1.5 py-0.5 rounded">
                                  {sub.compDiv}
                                </span>
                                <span className="text-xs font-bold text-on-surface truncate">
                                  {sub.subjNm}
                                </span>
                              </div>
                              <span className="text-label-s text-on-surface-muted">
                                {sub.credits}학점 {sub.subjCode ? `• ${sub.subjCode}` : ''}
                              </span>
                            </div>

                            <div className="flex items-center gap-2 flex-shrink-0">
                              <span
                                className={`px-2 py-0.5 text-xs font-bold rounded-lg border ${getGradeBadge(
                                  sub.grade
                                )}`}
                              >
                                {sub.grade}
                              </span>
                              {sub.gpaPoint !== undefined && (
                                <span className="text-label-s font-semibold text-on-surface-muted w-7 text-right">
                                  {sub.gpaPoint.toFixed(1)}
                                </span>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}

      {/* [3. 졸업사정 진단 섹션] */}
      {activeSection === 'graduation' && !gradesHidden && (
        <div className="space-y-3.5">
          {graduation ? (
            <>
              {/* 졸업 달성도 메인 게이지 카드 */}
              <div className="p-4 bg-surface-container border border-outline-variant rounded-2xl space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Award className="w-5 h-5 text-primary" />
                    <span className="text-xs font-bold text-on-surface">
                      졸업학점 달성도
                    </span>
                  </div>
                  <span className="text-xs font-bold text-primary">
                    {graduation.completionPercent}% 달성
                  </span>
                </div>

                {/* 프로그레스 바 */}
                <div className="w-full bg-surface-container-high h-3 rounded-full overflow-hidden p-0.5">
                  <div
                    className="bg-primary h-full rounded-full transition-all duration-500"
                    style={{ width: `${Math.min(100, graduation.completionPercent)}%` }}
                  />
                </div>

                <div className="flex items-center justify-between text-xs font-semibold text-on-surface-muted">
                  <span>취득 {graduation.totalAcquiredCredits}학점</span>
                  <span>기준 {graduation.totalRequiredCredits}학점</span>
                </div>
              </div>

              {/* 영역별 세부 진단 (교양 / 계열공통 / 전공 / 타전공) */}
              <div className="p-4 bg-surface-container border border-outline-variant rounded-2xl space-y-3">
                <span className="text-xs font-bold text-on-surface">영역별 이수 현황</span>
                {[
                  {
                    label: '교양',
                    acquired: graduation.generalAcquiredCredits,
                    required: graduation.generalRequiredCredits,
                    hint: graduation.generalMaxCredits ? `최대 ${graduation.generalMaxCredits}학점까지 인정` : undefined,
                  },
                  ...(graduation.commonRequiredCredits
                    ? [
                        {
                          label: '계열공통',
                          acquired: graduation.commonAcquiredCredits || 0,
                          required: graduation.commonRequiredCredits,
                          hint: undefined,
                        },
                      ]
                    : []),
                  {
                    label: '전공',
                    acquired: graduation.majorAcquiredCredits,
                    required: graduation.majorRequiredCredits,
                    hint: undefined,
                  },
                ].map(area => {
                  const met = area.acquired >= area.required;
                  const pct = area.required > 0 ? Math.min(100, (area.acquired / area.required) * 100) : 100;
                  return (
                    <div key={area.label} className="space-y-1">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-bold text-on-surface-variant">
                          {area.label}
                          {area.hint && (
                            <span className="ml-1.5 text-label-s font-medium text-on-surface-muted">{area.hint}</span>
                          )}
                        </span>
                        <span className="flex items-center gap-1.5">
                          <span className="font-bold text-on-surface">
                            {area.acquired}
                            <span className="font-semibold text-on-surface-muted"> / {area.required}</span>
                          </span>
                          <span
                            className={`text-label-s font-bold px-1.5 py-0.5 rounded ${
                              met
                                ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300'
                                : 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300'
                            }`}
                          >
                            {met ? '충족' : `${Math.round((area.required - area.acquired) * 10) / 10} 부족`}
                          </span>
                        </span>
                      </div>
                      <div className="w-full bg-surface-container-high h-2 rounded-full overflow-hidden">
                        <div
                          className={`h-full rounded-full ${met ? 'bg-emerald-500' : 'bg-primary'}`}
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
                {graduation.otherAcquiredCredits > 0 && (
                  <div className="flex items-center justify-between text-xs pt-0.5">
                    <span className="font-bold text-on-surface-variant">타전공·일반선택</span>
                    <span className="font-bold text-on-surface">{graduation.otherAcquiredCredits}학점</span>
                  </div>
                )}
                {graduation.ruleText && (
                  <p className="text-label-s leading-relaxed text-on-surface-muted border-t border-outline-variant pt-2">
                    기준: {graduation.ruleText}
                    {graduation.multiMajorText && <><br />다전공: {graduation.multiMajorText}</>}
                  </p>
                )}
                {graduation.creditsComputed === false && (
                  <p className="text-label-s text-soon">{graduation.note}</p>
                )}
              </div>

              {/* 졸업 사정 상태 안내 배너 */}
              <div
                className={`p-3.5 rounded-2xl border flex items-center gap-3 ${
                  graduation.status === 'satisfied'
                    ? 'bg-done-container border-emerald-200 dark:border-emerald-800/60'
                    : graduation.status === 'insufficient'
                    ? 'bg-soon-container border-amber-200 dark:border-amber-800/60'
                    : 'bg-primary-container border-hs-200 dark:border-hs-800/60'
                }`}
              >
                <CheckCircle2
                  className={`w-5 h-5 flex-shrink-0 ${
                    graduation.status === 'satisfied'
                      ? 'text-done'
                      : graduation.status === 'insufficient'
                      ? 'text-soon'
                      : 'text-primary'
                  }`}
                />
                <div
                  className={`text-xs font-medium ${
                    graduation.status === 'satisfied'
                      ? 'text-emerald-900 dark:text-emerald-200'
                      : graduation.status === 'insufficient'
                      ? 'text-soon'
                      : 'text-on-primary-container'
                  }`}
                >
                  {graduation.status === 'satisfied'
                    ? '🎉 졸업 이수학점 기준을 모두 충족하였습니다. 졸업논문/인증 요건을 확인하세요.'
                    : graduation.status === 'insufficient'
                    ? '⚠️ 전체 취득학점은 기준을 달성하였으나, 교양·계열공통·전공 중 부족한 영역이 있습니다. 위 영역별 현황을 확인하세요.'
                    : `현재 정상적으로 학점을 이수 중입니다. 남은 기준 학점(${
                        Math.round(Math.max(0, graduation.totalRequiredCredits - graduation.totalAcquiredCredits) * 10) / 10
                      }학점)을 순차적으로 취득해주세요.`}
                </div>
              </div>

              {/* 필수 이수 현황 (교양필수 / 주전공필수 / 비교과) — 적용 대상은 안내문 기준으로 본인 확인 필요 */}
              {graduation.requiredCourses && graduation.requiredCourses.length > 0 && (
                <div className="p-4 bg-surface-container border border-outline-variant rounded-2xl space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-on-surface">필수 이수 현황</span>
                    <span className="text-label-s text-on-surface-muted">적용 대상은 안내 문구 확인</span>
                  </div>
                  <div className="divide-y divide-outline-variant">
                    {graduation.requiredCourses.map((c, idx) => {
                      const done = c.completedCount !== null && c.completedCount > 0;
                      const statusText =
                        c.completedCount === null
                          ? `${c.earned}${c.unit === '점' ? '점' : ''}`
                          : done
                          ? `${c.completedCount}과목 이수`
                          : '미이수';
                      return (
                        <div key={`${c.category}_${c.name}_${idx}`} className="py-2 space-y-0.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-bold text-on-surface truncate">
                              {c.category === '주전공필수' && c.note ? `${c.note} (${c.name})` : c.name}
                              <span className="ml-1.5 text-label-s font-semibold text-on-surface-muted">{c.category}</span>
                            </span>
                            <span
                              className={`flex-shrink-0 text-label-s font-bold px-1.5 py-0.5 rounded ${
                                done
                                  ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300'
                                  : 'bg-zinc-100 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-400'
                              }`}
                            >
                              {statusText}
                            </span>
                          </div>
                          {c.note && c.category !== '주전공필수' && (
                            <p className="text-label-s leading-snug text-on-surface-muted">{c.note}</p>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </>
          ) : (
            <div className="p-8 text-center bg-surface-container rounded-2xl border border-outline-variant text-xs text-on-surface-muted">
              졸업사정 진단 데이터가 없습니다. 상단 동기화를 진행해주세요.
            </div>
          )}
        </div>
      )}

    </div>
  );
};
