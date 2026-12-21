import React, { useEffect, useRef } from 'react';
import { ChevronRight, ExternalLink, EyeOff } from 'lucide-react';
import { AcademicData } from '../types';
import { checkAcademicWarnings, checkGpaStanding, findRetakeCandidates, summarizeSeasonal, SEASONAL_TOTAL_LIMIT, TRANSFER_MIN_GPA, WARNING_GPA, DISMISSAL_CONSECUTIVE } from '../utils/gradeChecks';
import { buildStudentContext } from '../utils/graduationCheck';
import { countGeneralLeaveSemesters } from '../utils/studentRecord';
import { LEAVE, MULTI_MAJOR, RULE_TOPICS, RULES_CHECKED_AT, RULES_DISCLAIMER } from '../data/academicRules';
import { openExternal } from '../services/appShell';
import { ScheduleItem, formatRange } from './NewsViews';

/**
 * 학사 하위 화면 중 4단계에서 새로 연결한 것: 학업 점검 · 다전공 · 학적·휴복학 · 등록금 · 장학금 · 학사 규정.
 * 화면마다 "내 현황 → 관련 신청 기간 → 규정 요약" 순서 (docs/ia-redesign.md 3.5)
 */

export type RuleTopicId = (typeof RULE_TOPICS)[number]['id'];

const Card: React.FC<{ title?: string; children: React.ReactNode }> = ({ title, children }) => (
  <div className="p-4 bg-surface-container border border-outline-variant rounded-2xl space-y-2">
    {title && <h3 className="text-xs font-bold text-on-surface">{title}</h3>}
    {children}
  </div>
);

const Row: React.FC<{ label: React.ReactNode; value: React.ReactNode; tone?: 'danger' | 'ok' }> = ({ label, value, tone }) => (
  <div className="flex items-start justify-between gap-3 text-xs">
    <span className="text-on-surface-muted">{label}</span>
    <span
      className={`font-bold text-right ${
        tone === 'danger' ? 'text-urgent' : tone === 'ok' ? 'text-done' : 'text-on-surface'
      }`}
    >
      {value}
    </span>
  </div>
);

const Note: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <p className="text-label-s text-on-surface-muted leading-relaxed">{children}</p>
);

const won = (n: number) => `${(Number(n) || 0).toLocaleString('ko-KR')}원`;
/** 종합정보시스템 (학교 공개 주소. hsctisAuth를 불러오지 않으려고 따로 둠) */
const HSCTIS_URL = 'https://hsctis.hs.ac.kr/';

/** 가리기 중 하위 화면 대신 보여 줄 카드 (AcademicView의 성적·졸업 진단과 같은 동작) */
export const HiddenCard: React.FC<{ onReveal: () => void }> = ({ onReveal }) => (
  <button
    onClick={onReveal}
    className="w-full p-8 bg-surface-container border border-outline-variant rounded-2xl text-center space-y-1"
  >
    <EyeOff className="w-6 h-6 mx-auto text-on-surface-muted" />
    <p className="text-sm font-bold text-on-surface">학사 정보가 가려져 있습니다</p>
    <p className="text-xs text-on-surface-muted">눌러서 보기 · 학사 탭을 떠나면 다시 가려요 · 설정에서 끌 수 있습니다</p>
  </button>
);

/** 관련 신청 기간 (예정·진행 중만). 누르면 일정 상세 시트 */
const PeriodCard: React.FC<{ title: string; items: ScheduleItem[]; onOpen: (i: ScheduleItem) => void; empty: string }> = ({
  title,
  items,
  onOpen,
  empty,
}) => (
  <Card title={title}>
    {items.length === 0 ? (
      <Note>{empty}</Note>
    ) : (
      items.map(i => (
        <button key={i.id} onClick={() => onOpen(i)} className="w-full flex items-center gap-2 py-1 text-left text-xs">
          <span className="flex-1 font-bold text-on-surface break-keep">{i.title}</span>
          <span className="text-on-surface-muted whitespace-nowrap">{formatRange(i)}</span>
          <ChevronRight className="w-3.5 h-3.5 text-on-surface-muted" />
        </button>
      ))
    )}
  </Card>
);

const RuleLink: React.FC<{ topic: RuleTopicId; onOpenRule: (t: RuleTopicId) => void }> = ({ topic, onOpenRule }) => {
  const t = RULE_TOPICS.find(r => r.id === topic);
  if (!t) return null;
  return (
    <button onClick={() => onOpenRule(topic)} className="w-full flex items-center justify-between px-1 py-1 text-xs font-bold text-primary">
      <span>규정 보기: {t.title}</span>
      <ChevronRight className="w-4 h-4" />
    </button>
  );
};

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
  if (!grades) return <Card><Note>성적을 불러오지 못했어요. 위 새로고침을 눌러 주세요.</Note></Card>;
  const warn = checkAcademicWarnings(grades);
  const retake = findRetakeCandidates(grades);
  const ctx = buildStudentContext(studentNo, record);
  const standing = checkGpaStanding(grades, record, ctx.admissionYear ?? undefined);
  const seasonal = summarizeSeasonal(grades, record);
  return (
    <div className="space-y-3.5">
      <Card title="학사경고">
        <Row
          label="상태"
          value={warn.consecutive > 0 ? `최근 ${warn.consecutive}학기 연속 경고` : warn.warnedTerms.length > 0 ? '지금은 연속 경고 없음' : '받은 적 없음'}
          tone={warn.consecutive > 0 ? 'danger' : 'ok'}
        />
        {warn.warnedTerms.length > 0 && <Row label="받은 학기" value={warn.warnedTerms.join(', ')} />}
        {warn.dismissalRisk && <Note>다음 학기에 또 받으면 {DISMISSAL_CONSECUTIVE}회 연속으로 제적 대상이에요.</Note>}
        {warn.consecutive >= DISMISSAL_CONSECUTIVE && (
          <Note>연속 {warn.consecutive}회로 제적 기준({DISMISSAL_CONSECUTIVE}회)에 해당해요. 교무팀에 꼭 확인하세요.</Note>
        )}
        <Note>
          학기 평점 {WARNING_GPA} 미만이면 학사경고{warn.fromServer ? ' (종합정보 판정 기준)' : ' (평점으로 추정, 종합정보 판정이 없을 때)'}.
        </Note>
        <RuleLink topic="warning" onOpenRule={onOpenRule} />
      </Card>
      <Card title={`재수강 가능 과목 ${retake.length}개`}>
        {retake.length === 0 ? (
          <Note>C+ 이하인 과목이 없어요.</Note>
        ) : (
          // findRetakeCandidates가 이미 성적 낮은 순으로 줌
          retake.map(c => (
              <Row
                key={c.subjCode || c.subjNm}
                label={`${c.subjNm} (${c.compDiv}, ${c.credits}학점)`}
                value={`${c.grade} · ${c.retakesLeft === null ? '횟수 제한 없음' : `남은 ${c.retakesLeft}회`}`}
              />
            ))
        )}
        <RuleLink topic="retake" onOpenRule={onOpenRule} />
      </Card>
      <Card title="평점 기준">
        <Row label="누적 평점" value={standing.gpa.toFixed(2)} />
        <Row label={`전과 평점 (${TRANSFER_MIN_GPA} 이상)`} value={standing.transferEligible ? '충족' : '미달 (전공 2과목 이수로도 가능)'} tone={standing.transferEligible ? 'ok' : undefined} />
        <Row
          label={`조기졸업 평점 (${standing.earlyGraduation.minGpa} 이상)`}
          value={standing.earlyGraduation.allowed === false ? '편입학자는 대상 아님' : standing.earlyGraduation.gpaOk ? '충족' : '미달'}
        />
        <RuleLink topic="dept-transfer" onOpenRule={onOpenRule} />
        <RuleLink topic="early-graduation" onOpenRule={onOpenRule} />
      </Card>
      <Card title="계절학기">
        <Row label="들은 학점" value={`${seasonal.totalCredits} / ${SEASONAL_TOTAL_LIMIT}학점`} />
        <Row label="남은 한도" value={`${seasonal.remaining}학점`} />
        {seasonal.eligible === false && <Note>3학기 이상 재학생부터 들을 수 있어요.</Note>}
        <RuleLink topic="seasonal" onOpenRule={onOpenRule} />
      </Card>
    </div>
  );
};

// ---------- 다전공 ----------
export const MultiMajorScreen: React.FC<ScreenProps> = ({ data, schedule, onOpenSchedule, onOpenRule }) => {
  const majors = (data.majorRequests || []).filter(m => !m.cancelled);
  const multi = data.graduation?.multiMajorText;
  return (
    <div className="space-y-3.5">
      <Card title="내 신청·이수 현황">
        {data.majorRequests === undefined ? (
          <Note>아직 불러오지 않았어요. 위 새로고침을 눌러 주세요.</Note>
        ) : majors.length === 0 ? (
          <Note>신청한 다전공이 없어요.</Note>
        ) : (
          majors.map((m, i) => (
            <Row
              key={i}
              label={`${m.type} · ${m.dept}`}
              value={`${m.confirmed ? `확정${m.confirmedDate ? ` ${m.confirmedDate}` : ''}` : m.requested ? '신청함' : '-'}${m.curriculumYear ? ` · ${m.curriculumYear} 교과과정` : ''}`}
              tone={m.confirmed ? 'ok' : undefined}
            />
          ))
        )}
      </Card>
      <PeriodCard
        title="다전공 신청 기간"
        items={matching(schedule, /복수전공|부전공|다전공|융합전공|연계전공|전공신청/)}
        onOpen={onOpenSchedule}
        empty="지금 예정되거나 진행 중인 다전공 신청 기간이 없어요."
      />
      <Card title="조건 요약">
        <Note>복수·융합전공은 {MULTI_MAJOR.minCompletedSemesters}학기 이상 이수 뒤 신청, 부전공은 {MULTI_MAJOR.minorCredits}학점 이상.</Note>
        {multi && <Note>{multi}</Note>}
        <RuleLink topic="multi-major" onOpenRule={onOpenRule} />
        <button
          onClick={() => openExternal(HSCTIS_URL)}
          className="w-full flex items-center justify-between px-1 py-1 text-xs font-bold text-primary"
        >
          <span>종합정보에서 신청</span>
          <ExternalLink className="w-3.5 h-3.5" />
        </button>
      </Card>
    </div>
  );
};

// ---------- 학적·휴복학 ----------
export const RecordScreen: React.FC<ScreenProps> = ({ data, schedule, onOpenSchedule, onOpenRule }) => {
  const r = data.studentRecord;
  const changes = data.recordChanges || [];
  // 입학 구분을 모르면(학적 요약 없음) 편입 여부를 단정하지 않고 둘 다 안내
  const transfer: boolean | null = r?.admissionType ? /편입/.test(r.admissionType) : null;
  const leaveMax = transfer ? LEAVE.generalMaxTransfer : LEAVE.generalMax;
  const used = countGeneralLeaveSemesters(changes);
  return (
    <div className="space-y-3.5">
      <Card title="학적 요약">
        {r ? (
          <>
            <Row label="학적 상태" value={r.status || '-'} />
            <Row label="학년 · 이수 학기" value={`${r.grade || '-'}학년 · ${r.completedSemesters}학기`} />
            <Row label="소속" value={[r.dept, r.major].filter(Boolean).join(' ') || '-'} />
            <Row label="입학 구분" value={r.admissionType || '-'} />
          </>
        ) : (
          <Note>학적 요약은 종합정보에 새로 로그인할 때 받아요. 앱을 다시 열고 학사 새로고침을 눌러 주세요.</Note>
        )}
      </Card>
      <Card title="일반휴학">
        {data.recordChanges === undefined ? (
          <Note>학적 변동 이력을 아직 불러오지 않았어요.</Note>
        ) : (
          <>
            <Row label="쓴 학기" value={`${used}학기`} />
            <Row
              label="남은 학기"
              value={`${Math.max(0, leaveMax - used)}학기 (통산 ${leaveMax}${transfer ? ', 편입' : ''})`}
              tone={used >= leaveMax ? 'danger' : undefined}
            />
            {transfer === null && <Note>편입생은 통산 {LEAVE.generalMaxTransfer}학기예요 (입학 구분을 아직 몰라 신입 기준으로 셈).</Note>}
            <Note>군·창업·임신출산육아 휴학은 세지 않아요.</Note>
          </>
        )}
        <RuleLink topic="leave" onOpenRule={onOpenRule} />
      </Card>
      <PeriodCard
        title="휴학·복학 신청 기간"
        items={matching(schedule, /휴학|복학/)}
        onOpen={onOpenSchedule}
        empty="지금 예정되거나 진행 중인 휴학·복학 신청 기간이 없어요."
      />
      {(data.leaveRequests || []).length > 0 && (
        <Card title="이번 학기 신청 처리 상태">
          {(data.leaveRequests || []).map((q, i) => (
            <div key={i} className="space-y-0.5">
              <Row
                label={`${q.kind === 'leave' ? '휴학' : '복학'} ${q.type ? `(${q.type})` : ''} · ${q.requestDate}`}
                value={q.state || '-'}
                tone={q.rejectReason ? 'danger' : undefined}
              />
              {q.rejectReason && <Note>불가 사유: {q.rejectReason}</Note>}
              {q.kind === 'leave' && q.returnYear && <Note>복학 예정: {q.returnYear}-{q.returnSemester}</Note>}
            </div>
          ))}
        </Card>
      )}
      {changes.length > 0 && (
        <Card title="학적 변동 이력">
          {changes.map((c, i) => (
            <Row key={i} label={c.date} value={[c.type, c.detail].filter(Boolean).join(' · ')} />
          ))}
        </Card>
      )}
    </div>
  );
};

// ---------- 등록금 ----------
export const TuitionScreen: React.FC<ScreenProps> = ({ data }) => {
  const t = data.tuition;
  if (!t) return <Card><Note>아직 불러오지 않았어요. 위 새로고침을 눌러 주세요.</Note></Card>;
  return (
    <div className="space-y-3.5">
      {!t.available && (
        <Card>
          <Note>
            지금은 등록금 조회 기간이 아니에요.{t.payments.length > 0 ? ' 아래는 마지막으로 본 값이에요.' : ''}
          </Note>
        </Card>
      )}
      {t.payments.map((p, i) => (
        <Card key={i} title={`${p.year}학년도 ${p.semester}학기`}>
          <Row label="수업료" value={won(p.tuition)} />
          {p.entranceFee > 0 && <Row label="입학금" value={won(p.entranceFee)} />}
          {p.deptFee + p.studentUnionFee + p.orientationFee + p.alumniFee > 0 && (
            <Row label="회비" value={won(p.deptFee + p.studentUnionFee + p.orientationFee + p.alumniFee)} />
          )}
          {(p.innerScholarship + p.outerScholarship || p.scholarship) > 0 && (
            <Row label="장학 감면" value={`-${won(p.innerScholarship + p.outerScholarship || p.scholarship)}`} tone="ok" />
          )}
          <Row label="납부액" value={won(p.paid)} />
          {p.paidDate && <Row label="납부일" value={p.paidDate} />}
        </Card>
      ))}
    </div>
  );
};

// ---------- 장학금 ----------
export const ScholarshipScreen: React.FC<ScreenProps> = ({ data }) => {
  const list = data.scholarships;
  if (!list) return <Card><Note>아직 불러오지 않았어요. 위 새로고침을 눌러 주세요.</Note></Card>;
  if (list.length === 0) return <Card><Note>받은 장학금이 없어요.</Note></Card>;
  return (
    <div className="space-y-3.5">
      {list.map((s, i) => (
        <Card key={i} title={`${s.year}학년도 ${s.semester}학기 · ${s.name || s.code}`}>
          <Row label="장학금" value={won(s.amount)} tone="ok" />
          {s.paidDate && <Row label="지급일" value={s.paidDate} />}
          {s.note && <Note>{s.note}</Note>}
        </Card>
      ))}
    </div>
  );
};

// ---------- 학사 규정 ----------
export const RulesScreen: React.FC<{ focus?: RuleTopicId | null }> = ({ focus }) => {
  const refs = useRef<Record<string, HTMLDivElement | null>>({});
  useEffect(() => {
    if (!focus) return;
    // scrollIntoView는 overflow-hidden인 바깥 틀까지 밀어 화면이 어긋나므로 본문 스크롤 영역만 움직임.
    // App이 화면을 바꿀 때 본문을 맨 위로 올리는 효과가 이 효과보다 나중에 돌아서 한 박자 뒤에 실행
    const t = setTimeout(() => {
      const el = refs.current[focus];
      const area = el?.closest('.overflow-y-auto') as HTMLElement | null;
      if (el && area) area.scrollTop += el.getBoundingClientRect().top - area.getBoundingClientRect().top - 8;
    }, 0);
    return () => clearTimeout(t);
  }, [focus]);
  return (
    <div className="space-y-3.5">
      <Note>
        {RULES_DISCLAIMER} ({RULES_CHECKED_AT} 확인)
      </Note>
      {RULE_TOPICS.map(t => (
        <div
          key={t.id}
          ref={el => (refs.current[t.id] = el)}
          className={`p-4 bg-surface-container border rounded-2xl space-y-2 scroll-mt-2 ${
            focus === t.id ? 'border-hs-400 dark:border-hs-600' : 'border-outline-variant'
          }`}
        >
          <h3 className="text-xs font-bold text-on-surface">{t.title}</h3>
          <ul className="list-disc pl-4 space-y-1">
            {t.points.map((p, i) => (
              <li key={i} className="text-xs text-on-surface-variant leading-relaxed">
                {p}
              </li>
            ))}
          </ul>
          <div className="flex items-center justify-between text-label-s text-on-surface-muted">
            <span>{t.regulation}</span>
            <button onClick={() => openExternal(t.url)} className="flex items-center gap-1 font-bold text-primary">
              전문 <ExternalLink className="w-3 h-3" />
            </button>
          </div>
        </div>
      ))}
    </div>
  );
};
