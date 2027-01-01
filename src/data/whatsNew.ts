/**
 * 업데이트 뒤 한 번 보여 주는 "바뀐 점". 최신 버전이 위.
 * 버전을 올릴 때 package.json의 version과 같은 항목이 꼭 있어야 한다 (tests/test_widget_whats_new.mjs가 확인).
 */
export interface ReleaseNote {
  version: string;
  items: Array<{ title: string; body: string }>;
}

/** 이 기능이 없던 마지막 버전: 기록이 없는데 업데이트한 앱이면 여기서 올라온 것으로 봄 */
export const WHATS_NEW_BASELINE = '2.0.1';

export const WHATS_NEW: ReleaseNote[] = [
  {
    version: '2.1.0',
    items: [
      { title: '홈 화면 시간표 위젯', body: '지금·다음 수업만 보는 작은 것과 오늘 수업을 모두 보는 큰 것이 생겼어요. 나 > 설정 > 홈 화면 위젯에서 추가할 수 있어요.' },
      { title: '앱 안에서 업데이트', body: '새 버전이 나오면 앱에서 바로 받아 설치할 수 있어요.' },
      { title: '학적에 맞춘 졸업 요건', body: '복수·부전공, 편입 등 학적에 따라 다른 졸업 요건을 반영해요.' },
      { title: '화면 문제 수정', body: '목록 정렬, 화면 이동, 로그아웃 뒤 남던 학과 공지 등을 고쳤어요.' },
    ],
  },
];
