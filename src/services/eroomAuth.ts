import { HttpClient } from './httpClient';
import { withSsoTurn } from './ssoQueue';
import { SSO_BASE, USER_AGENT } from './hsctisAuth';
import { extractAccessToken } from './ucheckAuth';
import { EROOM_BASE } from '../utils/nonsubject';

export { EROOM_BASE };

/**
 * 이룸(result.hs.ac.kr) 세션 (9c).
 *
 * 전자출결과 같이 비밀번호로 SSO에 다시 로그인하지 않는다. 종합정보·LMS 로그인이 남긴 sso2 쿠키로
 * checkSession.do를 통과해 이룸용 access_token을 받고 loginProc.do에 넘긴다. SSO 세션이 없으면 실패하고
 * 호출한 쪽은 이전 값을 유지한다.
 *
 * 흐름 (2026-12-12 사용자 Chrome에서 확인): GET /comm/login/user/ssoToken.do → 303 sso2 checkSession.do
 * (이룸 client_id, redirect_uri=loginProc.do) → 자동 POST 폼의 access_token → POST /comm/login/user/loginProc.do
 * (access_token, request_redirect_uri) → 303 /index.do. loginProc.do는 Referer가 없으면 error_referer.jsp로 보냄.
 * 첫 GET ssoToken.do는 checkSession 주소만 알려 주므로 건너뛰고 checkSession.do를 바로 부른다.
 *
 * 보안: checkSession.do의 리다이렉트는 따라가지 않는다(SSO 세션이 있으면 바로 200 폼, 없으면 로그인 화면으로 가므로 실패가 맞음).
 * 토큰은 그 폼이 이룸 loginProc.do로 보내는 것일 때만 꺼내 고정된 이룸 주소로만 보낸다(다른 서비스용 토큰을 넘기지 않게).
 * 토큰은 저장·기록하지 않는다(debugLog는 access_token을 가림).
 */
const EROOM_CLIENT_ID = '9942b96973b3473e9a745dcfbf0025d6';
const LOGIN_PROC_URI = `${EROOM_BASE}/comm/login/user/loginProc.do`;

const MAX_FORM_CHARS = 200_000;

/** SSO가 준 자동 POST 폼이 이룸 loginProc.do로 가는 것인지 (action 주소) */
export function isLoginProcForm(html: string): boolean {
  const m = /<form\b[^>]*\baction=["']([^"']+)["']/i.exec(html || '');
  return !!m && m[1].replace(/&amp;/g, '&').split('?')[0] === LOGIN_PROC_URI;
}

export class EroomAuthError extends Error {
  constructor(message = '이룸에 들어가지 못했어요.') {
    super(message);
    this.name = 'EroomAuthError';
  }
}

export class EroomAuthService {
  /** 이룸 세션을 연 계정 식별자 (계정 전환 시 이전 계정 쿠키 혼입 차단) */
  private static sessionOwner = '';

  public static getSessionOwner(): string {
    return this.sessionOwner;
  }

  public static isSessionFor(owner?: string): boolean {
    if (!owner) return false;
    return this.sessionOwner !== '' && this.sessionOwner === owner;
  }

  public static resetSession(): void {
    this.sessionOwner = '';
  }

  /** SSO 세션으로 이룸 세션을 연다. 성공 여부는 호출한 쪽이 목록·마일리지 화면으로 확인 */
  public static login(owner?: string): Promise<void> {
    return withSsoTurn(() => this.openSession(owner));
  }

  private static async openSession(owner?: string): Promise<void> {
    this.sessionOwner = '';
    const nav = { 'User-Agent': USER_AGENT };
    let html = '';
    try {
      const check = await HttpClient.get({
        url: `${SSO_BASE}/oauth2/checkSession.do`,
        params: { client_id: EROOM_CLIENT_ID, scope: 'http://sso.hs.ac.kr', redirect_uri: LOGIN_PROC_URI },
        headers: { ...nav, Referer: `${EROOM_BASE}/` },
        disableRedirects: true,
      });
      html = check.status === 200 && typeof check.data === 'string' && check.data.length <= MAX_FORM_CHARS ? check.data : '';
    } catch {
      throw new EroomAuthError('SSO 서버에 연결하지 못했어요.');
    }
    const token = isLoginProcForm(html) ? extractAccessToken(html) : '';
    if (!token) throw new EroomAuthError('SSO 로그인이 만료되어 이룸 비교과를 받지 못했어요.');
    await HttpClient.post({
      url: LOGIN_PROC_URI,
      headers: { ...nav, 'Content-Type': 'application/x-www-form-urlencoded', Origin: SSO_BASE, Referer: `${SSO_BASE}/` },
      data: new URLSearchParams({ access_token: token, request_redirect_uri: '' }).toString(),
      disableRedirects: true,
    });
    if (owner) this.sessionOwner = owner;
  }
}
