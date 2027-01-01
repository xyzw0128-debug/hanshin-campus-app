// 홍보용 가상 데이터. 사람·학번·성적·공지 모두 지어낸 값이다.
export const NOW = new Date(2027, 2, 18, 9, 35).getTime(); // 2027-03-18(목) 09:35
const p = n => String(n).padStart(2, '0');
const stamp = d => `${d.getFullYear()}.${p(d.getMonth() + 1)}.${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:00`;
const at = (m, d, h = 23, mi = 59) => new Date(2027, m - 1, d, h, mi);

const C = {
  ds: ['202710HS00DS101A', '자료구조'],
  st: ['202710HS00ST101A', '통계학입문'],
  hi: ['202710HS00HI101A', '한국사의이해'],
  wr: ['202710HS00WR101A', '글쓰기의기초'],
  en: ['202710HS00EN101A', '영어회화'],
};
const c = k => ({ courseId: C[k][0], courseNm: C[k][1] });

const assign = (id, k, title, due, done = false) => {
  const h = (due - NOW) / 36e5, days = Math.ceil(h / 24), quiz = title.startsWith('[퀴즈]');
  return {
    id, ...c(k), title, deadlineStr: stamp(due), deadlineDate: due.toISOString(),
    statusInfo: done ? '제출완료' : quiz ? '미응시' : '미제출', isSubmitted: done,
    ddayBadgeText: done ? '제출완료' : h < 24 ? 'D-DAY' : `D-${days}`, badgeType: done ? 'done' : h < 24 ? 'urgent' : h < 72 ? 'warning' : 'normal',
    timeLeftText: done ? '' : h < 24 ? `${Math.floor(h)}시간 남음` : `${days}일 남음`, scoreText: '배점 미공개',
    description: `마감 기한: ${stamp(due)}\n제출 상태: ${done ? '제출완료' : '미제출'}`,
  };
};
const lecture = (id, k, title, due, pct) => ({
  id, ...c(k), title, periodStr: `~ ${stamp(due)}`, isAttended: pct === 100, progressPercent: pct, timeStr: `${pct}%`,
  statusInfo: pct === 100 ? '출석 완료' : pct ? `진행중 (${pct}%)` : '미수강',
});
const notice = (id, k, title, dateStr) => ({
  id, ...c(k), boardNo: '1', boardItemNo: id, title, author: '담당교수', dateStr, summaryLines: [title], fullBody: title, attachments: [], noTextBody: false,
});
const DAY = ['', '월', '화', '수', '목', '금'];
const cls = (d, s, e, nm, room, colorIndex) => {
  const m = t => +t.split(':')[0] * 60 + +t.split(':')[1];
  return { id: `${d}-${s}`, dayOfWeek: d, dayName: DAY[d], startTime: s, endTime: e, startMinutes: m(s), endMinutes: m(e), durationMinutes: m(e) - m(s), timeStr: `${s} - ${e}`, subjectNm: nm, profNm: '', classroom: room, colorIndex };
};
const school = (boardId, no, title, author, dateStr) => ({ boardId, artclNo: String(no), title, author, dateStr, pinned: false, url: 'https://www.hs.ac.kr/' });
const ev = (id, title, s, e = s) => ({ id, title, startDate: s, endDate: e, rawDate: s });
const weeks = absent => ['0304', '0311', '0318', '0325', '0401', '0408'].map((d, i) => ({
  week: i + 1, cls: 1, date: `2027${d}`, start: '1000', end: '1115', room: '7201', status: i > 1 ? null : i === absent ? 'late' : 'attend',
}));
const att = (k, code, o = {}) => ({ lectureNo: code, code, section: 'A', name: C[k][1], year: 2027, term: 1, attend: 4, late: 0, early: 0, absent: 0, weeks: weeks(o.late ? 1 : -1), ...o });
const subj = (nm, div, cr, grade, pt) => ({ subjCode: nm, subjNm: nm, compDiv: div, credits: cr, grade, gpaPoint: pt });
const sem = (year, n, subjects, gpa) => {
  const cr = subjects.reduce((a, s) => a + s.credits, 0);
  return { year, semester: `${year}-${n}학기`, semesterCode: String(n), appliedCredits: cr, acquiredCredits: cr, semesterGpa: gpa, adjustedGpa: gpa, subjects };
};
const semesters = [
  sem('2026', 2, [subj('프로그래밍기초', '전공선택', 3, 'A0', 4), subj('이산수학', '전공선택', 3, 'B+', 3.5), subj('철학의이해', '교양선택', 3, 'A+', 4.5), subj('영어읽기', '교양필수', 3, 'B+', 3.5), subj('컴퓨터개론', '전공선택', 3, 'A0', 4), subj('사회봉사', '교양선택', 3, 'A0', 4)], 3.92),
  sem('2026', 1, [subj('대학생활의설계', '교양필수', 3, 'A0', 4), subj('기초수학', '전공선택', 3, 'B+', 3.5), subj('심리학개론', '교양선택', 3, 'A0', 4), subj('기초영어', '교양필수', 3, 'B0', 3), subj('정보와사회', '교양선택', 3, 'A+', 4.5), subj('체육', '교양선택', 3, 'A0', 4)], 3.83),
];

export const config = {
  userId: 'sample', userPw: 'sample', discordWebhookUrl: '', pushNotificationsEnabled: true, ddayReminderEnabled: true, threeHourReminderEnabled: true,
  syncIntervalMinutes: 30, autoLogin: true, rememberId: true, backgroundSyncEnabled: true, newAssignmentAlert: true, newNoticeAlert: true,
  themeMode: 'light', hideGrades: true, protectPcSession: true, setupDone: true, schoolBoardAlerts: ['24'], schoolBoardSubscribed: ['24', 'lib/notice', 'job/board'],
};

export const state = {
  lastSyncTime: '09:30', lastSyncAt: NOW - 5 * 6e4,
  courses: Object.entries(C).map(([, [id, nm]]) => ({ course_id: id, class_no: 'A', course_nm: nm, prof_nm: '' })),
  assignments: [
    assign('q1', 'hi', '[퀴즈] 2주차 확인 퀴즈', at(3, 18)),
    assign('a1', 'ds', '3주차 과제', at(3, 19)),
    assign('a2', 'wr', '독후감 1차 제출', at(3, 23)),
    assign('a3', 'st', '연습문제 2', at(3, 26)),
    assign('a4', 'ds', '2주차 과제', at(3, 12), true),
  ],
  lectures: [
    lecture('l1', 'st', '3주차 확률의 기초', at(3, 19), 40),
    lecture('l2', 'hi', '3주차 고려의 사회', at(3, 21), 0),
    lecture('l3', 'st', '2주차 자료의 정리', at(3, 12), 100),
    lecture('l4', 'hi', '2주차 삼국의 성립', at(3, 14), 100),
    lecture('l5', 'st', '1주차 통계학이란', at(3, 5), 100),
    lecture('l6', 'hi', '1주차 강의 안내', at(3, 7), 100),
  ],
  notices: [
    notice('n1', 'st', '중간고사 범위 안내', '2027.03.18 08:40'),
    notice('n2', 'ds', '3주차 과제 제출 방법', '2027.03.17 15:20'),
    notice('n3', 'wr', '독후감 도서 목록', '2027.03.15 11:00'),
  ],
  materials: [{ id: 'm1', ...c('ds'), title: '3주차 강의 자료', dateStr: '(종료시한 : 2027.06.30 17:00:00)' }],
  seenItemKeys: [], sentReminders: {}, readNoticeIds: ['n3'], schoolReads: { '24:9001': true }, schoolReadFrom: '20270310',
  profile: { name: '김한신', studentNo: '202600000', dept: '컴퓨터공학부', gradeYear: '2학년' },
  academicData: {
    lastUpdated: '2027-03-18 09:30', timetableTerm: { year: '2027', semester: '1' },
    fetchedTimes: { timetable: NOW, seasonal: NOW, grades: NOW, tuition: NOW, periods: NOW },
    timetable: [
      cls(1, '09:00', '10:15', C.ds[1], '7305', 0), cls(3, '09:00', '10:15', C.ds[1], '7305', 0),
      cls(2, '10:30', '11:45', C.st[1], '7201', 1), cls(4, '10:00', '11:15', C.st[1], '7201', 1),
      cls(1, '13:00', '14:15', C.hi[1], '5102', 2), cls(4, '13:00', '14:15', C.hi[1], '5102', 2),
      cls(2, '14:00', '16:45', C.wr[1], '5208', 3), cls(5, '11:00', '12:45', C.en[1], '6110', 4), cls(3, '12:00', '12:50', '채플', '', 5),
    ],
    gradeSummary: { totalAppliedCredits: 36, totalAcquiredCredits: 36, totalGpa: 3.88, semesters, student: { name: '김한신', gradeYear: '2', major: '컴퓨터공학' } },
    graduation: {
      totalRequiredCredits: 130, totalAcquiredCredits: 36, majorRequiredCredits: 60, majorAcquiredCredits: 12, generalRequiredCredits: 35, generalAcquiredCredits: 24,
      otherAcquiredCredits: 0, status: 'in_progress', completionPercent: 28, creditsComputed: true,
    },
    chapel: { year: '2027', semester: '1', enrolled: true, seats: [{ year: '2027', semester: '1', seatCode: 'A12', seatName: 'A-12', floor: '1층', courseName: '채플', classNo: 'A', dayOfWeek: '수', timeLabel: '12:00', note: '' }] },
    studentRecord: { status: '재학', statusCode: '10', grade: '2', completedSemesters: 2, dept: '컴퓨터공학부', major: '컴퓨터공학', admissionType: '신입', userType: '학부생' },
    tuition: { available: true, payments: [] }, scholarships: [], leaveRequests: [], recordChanges: [], majorRequests: [], applicationPeriods: [], classPeriods: [],
    classAttendance: { fetchedAt: NOW, courses: [att('ds', 'DS101'), att('st', 'ST101', { attend: 3, late: 1 }), att('hi', 'HI101'), att('wr', 'WR101', { attend: 2 }), att('en', 'EN101', { attend: 2 })] },
    attendanceTerms: [{ year: '2027', semester: '1', start: '2027-03-02', end: '2027-06-21' }],
    nonsubject: { fetchedAt: NOW, programs: [{ id: 'p1', title: '발표 잘하는 법 특강', org: '교수학습지원센터', kinds: ['특강'], applyStart: '2027-03-10 09:00', applyEnd: '2027-03-24 18:00', eduStart: '2027-03-30 14:00', eduEnd: '2027-03-30 16:00', target: '한신대학교', mileage: 10, applicants: 12, capacity: 40 }] },
    nonsubjectMileage: { fetchedAt: NOW, earned: 120, required: 300, entries: [] },
    libraryLoans: { fetchedAt: NOW, loans: [] },
  },
  homepage: {
    schedules: { 2027: [ev('e1', '개강', '2027-03-02'), ev('e2', '수업일수 1/4', '2027-03-26'), ev('e3', '중간고사', '2027-04-20', '2027-04-26'), ev('e4', '종강', '2027-06-21')] },
    scheduleFetchedAt: NOW, noticesFetchedAt: NOW,
    notices: {
      24: [school('24', 9003, '1학기 교내 장학금 신청 안내', '학생지원', '2027.03.18'), school('24', 9002, '학생증 발급 일정 안내', '학생지원', '2027.03.17'), school('24', 9001, '셔틀버스 시간표 변경 안내', '총무', '2027.03.15')],
      'lib/notice': [school('lib/notice', 501, '시험 기간 열람실 연장 운영', '도서관', '2027.03.17')],
      'job/board': [school('job/board', 301, '현장실습 참여 학생 모집', '일자리센터', '2027.03.16')],
    },
    lastSeenArtclNo: { 24: 9003, 'lib/notice': 501, 'job/board': 301 },
  },
  notifiedPeriodIds: [], seenProgramIds: ['p1'],
};
