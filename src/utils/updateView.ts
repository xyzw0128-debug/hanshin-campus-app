/** 앱 안 업데이트의 진행 상태 → 배너·앱 정보에 보여줄 문구와 버튼 */

export type UpdatePhase =
  | 'idle'
  | 'permission'
  | 'download'
  | 'install'
  | 'confirm'
  | 'cancelled'
  | 'blocked'
  | 'conflict'
  | 'storage'
  | 'network'
  | 'failed';

export interface UpdateState {
  phase: UpdatePhase;
  /** 내려받은 정도 (0~100) */
  percent: number;
  manufacturer: string;
}

/** start: 받아서 설치 · permission: 설치 허용 설정 열기 · page: 릴리스 페이지 열기 */
export type UpdateActionKind = 'start' | 'permission' | 'page';

export interface UpdateView {
  title: string;
  body: string;
  action: { kind: UpdateActionKind; label: string } | null;
  /** 릴리스 페이지로 가는 보조 링크 (버튼이 이미 그 페이지면 없음) */
  pageLink: string | null;
  /** 받거나 설치하는 중 (안내를 닫지 못하게) */
  busy: boolean;
}

const START = { kind: 'start', label: '업데이트' } as const;
const RETRY = { kind: 'start', label: '다시 시도' } as const;
const PAGE = { kind: 'page', label: '릴리스 보기' } as const;

/** 갤럭시의 "보안 위험 자동 차단"이 켜져 있으면 스토어 밖 앱은 업데이트도 막힌다 */
const blockedHint = (manufacturer: string) =>
  /samsung/i.test(manufacturer)
    ? '설정 > 보안 및 개인정보 보호에서 보안 위험 자동 차단이 켜져 있는지 확인해 주세요.'
    : '기기의 보안 설정에서 앱 설치가 막혀 있는지 확인해 주세요.';

/** inApp: 앱 안에서 받을 수 있는지 (아니면 릴리스 페이지로 보냄) */
export function updateView(version: string, currentVersion: string, state: UpdateState, inApp: boolean): UpdateView {
  const view = (title: string, body: string, action: UpdateView['action'] = null): UpdateView => ({
    title,
    body,
    action,
    pageLink: action === START ? '바뀐 점 보기' : action === RETRY ? PAGE.label : null,
    busy: state.phase === 'download' || state.phase === 'install',
  });
  switch (state.phase) {
    case 'permission':
      return view('앱 설치를 허용해 주세요', "설정에서 '이 출처 허용'을 켜고 돌아오면 업데이트를 시작해요.", {
        kind: 'permission',
        label: '설정 열기',
      });
    case 'download':
      return view(`새 버전을 받는 중이에요 (${state.percent}%)`, '다 받을 때까지 앱을 열어 두세요.');
    case 'install':
      return view('설치하는 중이에요', '끝나면 앱이 닫혀요. 닫히면 다시 열어 주세요.');
    case 'confirm':
      return view("확인 창에서 '업데이트'를 눌러 주세요", '끝나면 앱이 닫혀요. 닫히면 다시 열어 주세요.', {
        kind: 'start',
        label: '창 다시 열기',
      });
    case 'cancelled':
      return view('업데이트를 마치지 못했어요', `직접 취소한 게 아니라면 ${blockedHint(state.manufacturer)}`, RETRY);
    case 'blocked':
      return view('기기에서 설치를 막았어요', blockedHint(state.manufacturer), RETRY);
    case 'conflict':
      return view('이 기기에는 바로 설치할 수 없어요', '릴리스 페이지에서 설치 방법을 확인해 주세요.', PAGE);
    case 'storage':
      return view('저장 공간이 부족해요', '공간을 비운 뒤 다시 시도해 주세요.', RETRY);
    case 'network':
      return view('새 버전을 받지 못했어요', '인터넷 연결을 확인하고 다시 시도해 주세요.', RETRY);
    case 'failed':
      return view('설치하지 못했어요', '다시 시도하거나 릴리스 페이지에서 직접 받아 설치해 주세요.', RETRY);
    default:
      return view(
        `새 버전이 나왔어요 (v${version})`,
        `지금 쓰는 버전은 v${currentVersion}이에요. 업데이트해도 데이터는 그대로예요.`,
        inApp ? START : PAGE,
      );
  }
}
