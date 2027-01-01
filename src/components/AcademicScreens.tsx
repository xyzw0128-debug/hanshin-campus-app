import React, { useEffect, useRef, useState } from 'react';
import { AcademicData } from '../types';
import {
  checkAcademicWarnings,
  checkGpaStanding,
  findRetakeCandidates,
  summarizeSeasonal,
  SEASONAL_TOTAL_LIMIT,
  TRANSFER_MIN_GPA,
  WARNING_GPA,
  DISMISSAL_CONSECUTIVE,
} from '../utils/gradeChecks';
import { buildStudentContext } from '../utils/graduationCheck';
import { activeMultiMajors, countGeneralLeaveSemesters, isTransferStudent } from '../utils/studentRecord';
import { LEAVE, MULTI_MAJOR, RULE_TOPICS, RULES_CHECKED_AT, RULES_DISCLAIMER } from '../data/academicRules';
import { openExternal } from '../services/appShell';
import { ScheduleItem, formatRange } from './NewsViews';
import { EmptyState, KvList, NoticeBanner, SectionLabel, V2Icon, type KvItem, type V2IconName } from './v2';

/**
 * 학사 하위 화면: 학업 점검 · 다전공 · 학적변동 · 등록금 · 장학금 · 학사 규정.
 * 화면마다 "내 현황 → 관련 신청 기간 → 기준" 순서. 바깥 틀(SubScreen)에는 좌우 여백이 없음
 */

export type RuleTopicId = (typeof RULE_TOPICS)[number]['id'];

const won = (n: number) => `${(Number(n) || 0).toLocaleString('ko-KR')}원`;
/** 종합정보시스템 (학교 공개 주소. hsctisAuth를 불러오지 않으려고 따로 둠) */
const HSCTIS_URL = 'https://hsctis.hs.ac.kr/';

const NOT_LOADED = '아직 불러오지 않았어요. 위 새로고침을 눌러 주세요.';

/** 목록 아래 짧은 설명 */
const Micro: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <p className="px-4 pt-2 text-[12px] leading-[18px] text-ink-2 break-keep">{children}</p>
);

/** 규정·종합정보로 가는 줄 묶음 */
const Links: React.FC<{ topics?: RuleTopicId[]; onOpenRule?: (t: RuleTopicId) => void; hsctis?: string }> = ({
  topics = [],
  onOpenRule,
  hsctis,
}) => {
  const rows: Array<{ key: string; icon: V2IconName; title: string; end: V2IconName; onClick: () => void }> = topics
    .map(id => RULE_TOPICS.find(r => r.id === id))
    .filter(Boolean)
    .map(t => ({ key: t.id, icon: 'rules', title: `${t.title} 규정`, end: 'chev', onClick: () => onOpenRule?.(t.id) }));
  if (hsctis) rows.push({ key: 'hsctis', icon: 'portal', title: hsctis, end: 'ext', onClick: () => openExternal(HSCTIS_URL) });
  return (
    <div className="mx-4 mt-3 rounded-surface bg-surface overflow-hidden divide-y divide-line">
      {rows.map(r => (
        <button
          key={r.key}
          type="button"
          onClick={r.onClick}
          className="w-full min-h-[48px] px-4 py-2.5 flex items-center gap-3 text-left active:bg-surface-2"
        >
          <V2Icon name={r.icon} size={18} className="text-ink-2 shrink-0" />
          <span className="flex-1 min-w-0 text-[14px] font-medium text-ink">{r.title}</span>
          <V2Icon name={r.end} size={16} className="text-ink-3 shrink-0" />
        </button>
      ))}
    </div>
  );
};

/** 관련 신청 기간 (예정·진행 중만). 누르면 일정 상세 시트 */
const Periods: React.FC<{ title: string; items: ScheduleItem[]; onOpen: (i: ScheduleItem) => void; empty: string }> = ({
  title,
  items,
  onOpen,
  empty,
}) => (
  <>
    <SectionLabel>{title}</SectionLabel>
    {items.length === 0 ? (
      <p className="mx-4 py-[11px] border-t border-line text-[14px] text-ink-2 break-keep">{empty}</p>
    ) : (
      <div className="mx-4">
        {items.map(i => (
          <button
            key={i.id}
            type="button"
            onClick={() => onOpen(i)}
            className="w-full min-h-[44px] py-[11px] border-t border-line flex items-center gap-3 text-left text-[14px] active:bg-surface"
          >
            <span className="flex-1 min-w-0 text-ink-2 break-keep">{i.title}</span>
            <span className="font-semibold text-ink whitespace-nowrap">{formatRange(i)}</span>
            <V2Icon name="chev" size={14} className="text-ink-3 shrink-0" />
          </button>
        ))}
      </div>
    )}
  </>
);

interface ScreenProps {
  data: AcademicData;
  studentNo?: string;
  /** 오늘 이후 끝나는 일정(학사일정 + 신청 기간) */
  schedule: ScheduleItem[];
  onOpenSchedule: (i: ScheduleItem) => void;
  onOpenRule: (t: RuleTopicId) => void;
}

const matching = (schedule: ScheduleItem[], re: RegExp) => schedule.filter(i => re.test(i.title));

// ---------- 학업 점검 ----------
export const StudyCheckScreen: React.FC<ScreenProps> = ({ data, studentNo, onOpenRule }) => {
  const grades = data.gradeSummary;
  const record = data.studentRecord;
  if (!grades) return <EmptyState icon="shield" description="성적을 불러오지 못했어요. 성적 조회에서 새로고침해 주세요." />;
  const warn = checkAcademicWarnings(grades);
  const retake = findRetakeCandidates(grades);
  const ctx = buildStudentContext(studentNo, record);
  const standing = checkGpaStanding(grades, record, ctx.admissionYear ?? undefined);
  const seasonal = summarizeSeasonal(grades, record);
  const warnItems: KvItem[] = [
    {
      label: '상태',
      value:
        warn.consecutive > 0
          ? `최근 ${warn.consecutive}학기 연속 경고`
          : warn.warnedTerms.length > 0
            ? '지금은 연속 경고 없음'
            : '받은 적 없음',
      tone: warn.consecutive > 0 ? 'urgent' : 'ok',
    },
    ...(warn.warnedTerms.length > 0 ? [{ label: '받은 학기', value: warn.warnedTerms.join(', ') }] : []),
  ];
  return (
    <div>
      <SectionLabel className="!pt-2">학사경고</SectionLabel>
      <KvList items={warnItems} />
      <Micro>
        학기 평점 {WARNING_GPA} 미만이면 학사경고예요
        {warn.fromServer ? ' (종합정보 판정 기준)' : ' (종합정보 판정이 없어 평점으로 추정)'}.
      </Micro>
      {warn.dismissalRisk && (
        <NoticeBanner tone="warn">다음 학기에 또 받으면 {DISMISSAL_CONSECUTIVE}회 연속으로 제적 대상이에요.</NoticeBanner>
      )}
      {warn.consecutive >= DISMISSAL_CONSECUTIVE && (
        <NoticeBanner tone="warn">
          연속 {warn.consecutive}회로 제적 기준({DISMISSAL_CONSECUTIVE}회)에 해당해요. 교무팀에 꼭 확인하세요.
        </NoticeBanner>
      )}

      <SectionLabel meta={retake.length > 0 ? `${retake.length}개` : undefined}>재수강 가능 과목</SectionLabel>
      {retake.length === 0 ? (
        <p className="mx-4 py-[11px] border-t border-line text-[14px] text-ink-2">C+ 이하인 과목이 없어요.</p>
      ) : (
        // findRetakeCandidates가 이미 성적 낮은 순으로 줌
        <KvList
          items={retake.map(c => ({
            label: (
              <>
                {c.subjNm}
                <br />
                <span className="text-[11px] text-ink-3">
                  {c.compDiv} · {c.credits}학점
                </span>
              </>
            ),
            value: `${c.grade} · ${c.retakesLeft === null ? '횟수 제한 없음' : `남은 ${c.retakesLeft}회`}`,
          }))}
        />
      )}

      <SectionLabel>평점 기준</SectionLabel>
      <KvList
        items={[
          { label: '누적 평점', value: standing.gpa.toFixed(2) },
          {
            label: `전과 (${TRANSFER_MIN_GPA} 이상)`,
            value: standing.transferEligible ? '충족' : '미달 · 전공 2과목 이수로도 가능',
            tone: standing.transferEligible ? 'ok' : undefined,
          },
          {
            label: `조기졸업 (${standing.earlyGraduation.minGpa.toFixed(1)} 이상)`,
            value:
              standing.earlyGraduation.allowed === false
                ? '편입학자는 대상 아님'
                : standing.earlyGraduation.gpaOk
                  ? '충족'
                  : '미달',
          },
        ]}
      />

      <SectionLabel>계절학기</SectionLabel>
      <KvList
        items={[
          { label: '들은 학점', value: seasonal.remaining === null ? `${seasonal.totalCredits}학점` : `${seasonal.totalCredits} / ${SEASONAL_TOTAL_LIMIT}학점` },
          { label: '남은 한도', value: seasonal.remaining === null ? '누적 제한 없음' : `${seasonal.remaining}학점` },
        ]}
      />
      {seasonal.eligible === false && <Micro>3학기 이상 재학생부터 들을 수 있어요.</Micro>}

      <SectionLabel>관련 규정</SectionLabel>
      <div className="-mt-3">
        <Links topics={['warning', 'retake', 'dept-transfer', 'early-graduation', 'seasonal']} onOpenRule={onOpenRule} />
      </div>
    </div>
  );
};

// ---------- 다전공 ----------
export const MultiMajorScreen: React.FC<ScreenProps> = ({ data, schedule, onOpenSchedule, onOpenRule }) => {
  const majors = activeMultiMajors(data.majorRequests);
  const multi = data.graduation?.multiMajorText;
  return (
    <div>
      {majors.length === 0 ? (
        <NoticeBanner icon="branch" className="!mt-1">
          {data.majorRequests === undefined ? NOT_LOADED : '현재 신청한 다전공(복수·부·융합 전공)이 없어요.'}
        </NoticeBanner>
      ) : (
        <>
          <SectionLabel className="!pt-2">신청 · 이수 이력</SectionLabel>
          <KvList
            items={majors.map(m => ({
              label: (
                <>
                  {m.dept}
                  <br />
                  <span className="text-[11px] text-ink-3">
                    {m.type}
                    {m.curriculumYear ? ` · ${m.curriculumYear} 교과과정` : ''}
                  </span>
                </>
              ),
              value: m.confirmed ? `확정${m.confirmedDate ? ` ${m.confirmedDate}` : ''}` : m.requested ? '신청함' : '-',
              tone: m.confirmed ? 'ok' : undefined,
            }))}
          />
        </>
      )}
      <Periods
        title="신청 기간"
        items={matching(schedule, /복수전공|부전공|다전공|융합전공|연계전공|전공신청/)}
        onOpen={onOpenSchedule}
        empty="지금 예정되거나 진행 중인 다전공 신청 기간이 없어요."
      />
      <SectionLabel>다전공 기준</SectionLabel>
      <KvList
        items={[
          { label: '복수·융합전공 신청 자격', value: `${MULTI_MAJOR.minCompletedSemesters}학기 이상 이수` },
          { label: '복수·융합전공', value: `${MULTI_MAJOR.secondCredits}학점 이상` },
          { label: '부전공·특화전공', value: `${MULTI_MAJOR.minorCredits}학점 이상` },
          { label: '마이크로전공', value: `${MULTI_MAJOR.microCredits}학점 이상` },
          { label: '졸업 필수', value: `${MULTI_MAJOR.requiredFrom}학번부터 1개 이상` },
        ]}
      />
      {multi && <Micro>복수전공 졸업 기준: {multi}</Micro>}
      <Links topics={['multi-major']} onOpenRule={onOpenRule} hsctis="종합정보시스템에서 신청" />
    </div>
  );
};

// ---------- 학적변동 ----------
export const RecordScreen: React.FC<ScreenProps> = ({ data, schedule, onOpenSchedule, onOpenRule }) => {
  const r = data.studentRecord;
  const changes = data.recordChanges || [];
  const requests = data.leaveRequests || [];
  // 입학 구분을 모르면(학적 요약 없음) 편입 여부를 단정하지 않고 둘 다 안내
  const transfer = isTransferStudent(r);
  const leaveMax = transfer ? LEAVE.generalMaxTransfer : LEAVE.generalMax;
  const used = countGeneralLeaveSemesters(changes);
  return (
    <div>
      {r ? (
        <KvList
          className="mt-1.5"
          items={[
            { label: '학적 상태', value: r.status || '-', tone: r.status === '재학' ? 'ok' : undefined },
            { label: '학년 · 이수 학기', value: `${r.grade || '-'}학년 · ${r.completedSemesters}학기` },
            { label: '소속', value: [r.dept, r.major].filter(Boolean).join(' ') || '-' },
            { label: '입학 구분', value: r.admissionType || '-' },
            ...(requests.length === 0 && data.leaveRequests
              ? [{ label: '휴·복학 신청', value: '처리 중인 신청 없음' }]
              : []),
          ]}
        />
      ) : (
        <NoticeBanner className="!mt-1">
          학적 요약은 종합정보에 새로 로그인할 때 받아요. 앱을 다시 열고 학사 새로고침을 눌러 주세요.
        </NoticeBanner>
      )}

      {requests.length > 0 && (
        <>
          <SectionLabel>휴·복학 신청 처리 상태</SectionLabel>
          <KvList
            items={requests.map(q => ({
              label: (
                <>
                  {q.kind === 'leave' ? '휴학' : '복학'}
                  {q.type ? ` (${q.type})` : ''}
                  <br />
                  <span className="text-[11px] text-ink-3">
                    {q.requestDate} 신청
                    {q.kind === 'leave' && q.returnYear ? ` · 복학 예정 ${q.returnYear}-${q.returnSemester}` : ''}
                  </span>
                </>
              ),
              value: (
                <>
                  {q.state || '-'}
                  {q.rejectReason && <span className="block text-[11px] font-medium">불가 사유: {q.rejectReason}</span>}
                </>
              ),
              tone: q.rejectReason ? 'urgent' : undefined,
            }))}
          />
        </>
      )}

      <Periods
        title="다음 신청 기간"
        items={matching(schedule, /휴학|복학/)}
        onOpen={onOpenSchedule}
        empty="지금 예정되거나 진행 중인 휴학·복학 신청 기간이 없어요."
      />

      <SectionLabel>일반휴학</SectionLabel>
      {data.recordChanges === undefined ? (
        <p className="mx-4 py-[11px] border-t border-line text-[14px] text-ink-2">학적 변동 이력을 아직 불러오지 않았어요.</p>
      ) : (
        <>
          <KvList
            items={[
              { label: '쓴 학기', value: `${used}학기` },
              {
                label: '남은 학기',
                value: `${Math.max(0, leaveMax - used)}학기 (통산 ${leaveMax}${transfer ? ', 편입' : ''})`,
                tone: used >= leaveMax ? 'urgent' : undefined,
              },
            ]}
          />
          <Micro>
            {transfer === null && `편입생은 통산 ${LEAVE.generalMaxTransfer}학기예요 (입학 구분을 아직 몰라 신입 기준으로 셈). `}
            군·창업·임신출산육아·특별휴학은 세지 않아요.
          </Micro>
        </>
      )}

      {data.recordChanges !== undefined && (
        <>
          <SectionLabel>학적 변동 이력</SectionLabel>
          {changes.length === 0 ? (
            <p className="mx-4 py-[11px] border-t border-line text-[14px] text-ink-2">변동 이력이 없어요.</p>
          ) : (
            <KvList items={changes.map(c => ({ label: c.date, value: [c.type, c.detail].filter(Boolean).join(' · ') }))} />
          )}
        </>
      )}

      <NoticeBanner className="!mt-4">
        휴학·복학 신청은 종합정보시스템에서 하고, 처리 상태는 이 화면에서 확인할 수 있어요.
      </NoticeBanner>
      <Links topics={['leave']} onOpenRule={onOpenRule} hsctis="종합정보시스템 열기" />
    </div>
  );
};

// ---------- 등록금 ----------
export const TuitionScreen: React.FC<ScreenProps> = ({ data }) => {
  const t = data.tuition;
  if (!t) return <EmptyState icon="wallet" description={NOT_LOADED} />;
  return (
    <div>
      {!t.available && (
        <NoticeBanner className="!mt-1">
          지금은 등록금 조회 기간이 아니에요.{t.payments.length > 0 ? ' 아래는 마지막으로 본 값이에요.' : ''}
        </NoticeBanner>
      )}
      {t.available && t.payments.length === 0 && <EmptyState icon="wallet" description="등록금 납부 내역이 없어요." />}
      {t.payments.map((p, i) => {
        const cut = p.innerScholarship + p.outerScholarship || p.scholarship;
        const fees = p.deptFee + p.studentUnionFee + p.orientationFee + p.alumniFee;
        const items: KvItem[] = [
          { label: '수업료', value: won(p.tuition) },
          ...(p.entranceFee > 0 ? [{ label: '입학금', value: won(p.entranceFee) }] : []),
          ...(fees > 0 ? [{ label: '회비', value: won(fees) }] : []),
          ...(cut > 0 ? [{ label: '장학 감면', value: `−${won(cut)}`, tone: 'ok' as const }] : []),
          { label: '실납부액', value: won(p.paid), total: true },
          ...(p.paidDate ? [{ label: '납부일', value: p.paidDate }] : []),
        ];
        return (
          <section key={i} className={i > 0 ? 'mt-7' : 'mt-2'}>
            <div className="mx-4">
              <p className="text-[13px] font-semibold text-ink-2">
                {p.year}학년도 {p.semester}학기 등록금{p.paidDate ? ` · 납부 완료 ${p.paidDate}` : ''}
              </p>
              {(p.paid > 0 || cut > 0) && (
                <>
                  <div className="flex gap-0.5 h-3 rounded-[6px] overflow-hidden mt-2.5 mb-1.5" aria-hidden="true">
                    {p.paid > 0 && <i className="bg-accent" style={{ flex: p.paid }} />}
                    {cut > 0 && <i style={{ flex: cut, backgroundColor: 'var(--area-3)' }} />}
                  </div>
                  <div className="flex gap-3 text-[12px] text-ink-2">
                    <span className="inline-flex items-center gap-1.5">
                      <i className="w-2 h-2 rounded-[2px] bg-accent" />
                      실납부
                    </span>
                    {cut > 0 && (
                      <span className="inline-flex items-center gap-1.5">
                        <i className="w-2 h-2 rounded-[2px]" style={{ backgroundColor: 'var(--area-3)' }} />
                        장학 감면
                      </span>
                    )}
                  </div>
                </>
              )}
            </div>
            <KvList className="mt-2.5" items={items} />
          </section>
        );
      })}
    </div>
  );
};

// ---------- 장학금 ----------
export const ScholarshipScreen: React.FC<ScreenProps> = ({ data }) => {
  const list = data.scholarships;
  if (!list) return <EmptyState icon="award" description={NOT_LOADED} />;
  if (list.length === 0) return <EmptyState icon="award" description="받은 장학금이 없어요." />;
  return (
    <KvList
      className="mt-1.5"
      items={[
        ...list.map(s => ({
          label: (
            <>
              {s.year}-{s.semester} · {s.name || s.code}
              {(s.paidDate || s.note) && (
                <>
                  <br />
                  <span className="text-[11px] text-ink-3">
                    {[s.paidDate && `${s.paidDate} 지급`, s.note].filter(Boolean).join(' · ')}
                  </span>
                </>
              )}
            </>
          ),
          value: won(s.amount),
        })),
        { label: '누적 수혜', value: won(list.reduce((a, s) => a + (Number(s.amount) || 0), 0)), total: true },
      ]}
    />
  );
};

// ---------- 학사 규정 ----------
export const RulesScreen: React.FC<{ focus?: RuleTopicId | null }> = ({ focus }) => {
  const refs = useRef<Record<string, HTMLDivElement | null>>({});
  const [open, setOpen] = useState<Set<string>>(() => new Set(focus ? [focus] : []));
  useEffect(() => {
    if (!focus) return;
    setOpen(prev => new Set(prev).add(focus));
    // scrollIntoView는 overflow-hidden인 바깥 틀까지 밀어 화면이 어긋나므로 본문 스크롤 영역만 움직임
    const t = setTimeout(() => {
      const el = refs.current[focus];
      const area = el?.closest('.overflow-y-auto') as HTMLElement | null;
      if (el && area) area.scrollTop += el.getBoundingClientRect().top - area.getBoundingClientRect().top - 8;
    }, 0);
    return () => clearTimeout(t);
  }, [focus]);
  const toggle = (id: string) =>
    setOpen(prev => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  return (
    <div>
      <div className="mx-4 mt-1.5">
        {RULE_TOPICS.map(t => {
          const isOpen = open.has(t.id);
          return (
            <div key={t.id} ref={el => (refs.current[t.id] = el)} className="border-t border-line">
              <button
                type="button"
                aria-expanded={isOpen}
                onClick={() => toggle(t.id)}
                className="w-full min-h-[48px] py-3.5 flex items-center gap-2.5 text-left text-[15px] font-medium text-ink"
              >
                <span className="flex-1 min-w-0">{t.title}</span>
                <V2Icon
                  name="chev"
                  size={16}
                  className={`text-ink-3 shrink-0 transition-transform duration-200 ${isOpen ? 'rotate-90' : ''}`}
                />
              </button>
              {isOpen && (
                <div className="pb-3.5">
                  <ul className="list-disc pl-4 space-y-1 text-[13px] leading-5 text-ink-2 marker:text-ink-3">
                    {t.points.map((p, i) => (
                      <li key={i}>{p}</li>
                    ))}
                  </ul>
                  <div className="mt-2 flex items-center justify-between gap-3 text-[12px] text-ink-3">
                    <span className="min-w-0">{t.regulation}</span>
                    <button
                      type="button"
                      onClick={() => openExternal(t.url)}
                      className="shrink-0 min-h-[36px] inline-flex items-center gap-1 font-semibold text-accent-ink"
                    >
                      전문 보기
                      <V2Icon name="ext" size={13} />
                    </button>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
      <p className="px-4 pt-3 text-[11px] leading-4 text-ink-3 break-keep">
        {RULES_DISCLAIMER} ({RULES_CHECKED_AT} 확인)
      </p>
    </div>
  );
};
