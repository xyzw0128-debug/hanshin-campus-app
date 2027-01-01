import { HttpClient } from './httpClient';
import { withSsoTurn } from './ssoQueue';
import { SSO_BASE, USER_AGENT } from './hsctisAuth';
import { extractAccessToken } from './ucheckAuth';

export const HSLIB_BASE = 'https://hslib.hs.ac.kr';

/**
 * 중앙도서관(hslib.hs.ac.kr) SSO 세션.
 *
 * 이룸(eroomAuth.ts)과 동일하게 비밀번호로 SSO에 다시 로그인하지 않고(PC 세션 보호),
 * 이미 확보된 sso2 쿠키로 checkSession.do를 통과해 도서관용 access_token을 발급받아
 * /sso_portal_goto.mir로 POST한다.
 *
 * 보안: checkSession.do 리다이렉트는 따라가지 않으며, 폼 action이 정확히 도서관
 * sso_portal_goto.mir일 때만 토큰을 추출해 전송한다. 토큰은 저장·로깅하지 않는다.
 */
const HSLIB_CLIENT_ID = '22cb4b884345451a8ae482971e24a780';
const SSO_GOTO_URI = `${HSLIB_BASE}/sso_portal_goto.mir`;
const MAX_FORM_CHARS = 200_000;

/** SSO 자동 POST 폼이 도서관 sso_portal_goto.mir로 향하는지 검증 */
export function isLibraryGotoForm(html: string): boolean {
  const m = /<form\b[^>]*\baction=["']([^"']+)["']/i.exec(html || '');
  return !!m && m[1].replace(/&amp;/g, '&').split('?')[0] === SSO_GOTO_URI;
}

export class LibraryAuthError extends Error {
  constructor(message = '도서관에 연결하지 못했어요.') {
    super(message);
    this.name = 'LibraryAuthError';
  }
}

export class LibraryAuthService {
  /** 도서관 세션을 연 계정 식별자 (계정 전환 시 이전 계정 쿠키 혼입 차단) */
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

  /**
   * sso_portal_goto.mir는 302로 sso_portal_prss.mir에 넘기고, 로그인은 그 주소를 열어야 끝난다(2027-01-01 실기기 확인).
   * 열지 않으면 대출 화면이 로그인 화면으로 돌려보낸다. 도서관 호스트 안에서만, 대출 화면에 닿기 전까지 따라간다.
   */
  private static async followToEnd(first: { status: number; headers?: Record<string, string> }): Promise<void> {
    let resp = first;
    let base = SSO_GOTO_URI;
    for (let hop = 0; hop < 3 && resp?.status >= 300 && resp.status < 400; hop++) {
      const loc = Object.entries(resp.headers || {}).find(([k]) => k.toLowerCase() === 'location')?.[1];
      if (!loc) return;
      const next = new URL(String(loc), base);
      next.protocol = 'https:';
      if (next.origin !== HSLIB_BASE || next.pathname === '/lend_lend.mir') return;
      base = next.href;
      resp = await HttpClient.get({ url: base, headers: { 'User-Agent': USER_AGENT, Referer: SSO_GOTO_URI }, disableRedirects: true });
    }
  }

  /** 기존 SSO 세션 쿠키로 도서관 세션을 연다. 실패 시 LibraryAuthError */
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
        params: { client_id: HSLIB_CLIENT_ID, scope: 'http://sso.hs.ac.kr', redirect_uri: SSO_GOTO_URI },
        headers: { ...nav, Referer: `${HSLIB_BASE}/` },
        disableRedirects: true,
      });
      html = check.status === 200 && typeof check.data === 'string' && check.data.length <= MAX_FORM_CHARS ? check.data : '';
    } catch {
      throw new LibraryAuthError('SSO 서버에 연결하지 못했어요.');
    }
    const token = isLibraryGotoForm(html) ? extractAccessToken(html) : '';
    if (!token) throw new LibraryAuthError('SSO 로그인이 만료되어 도서관 대출 정보를 받지 못했어요.');
    const goto = await HttpClient.post({
      url: SSO_GOTO_URI,
      headers: { ...nav, 'Content-Type': 'application/x-www-form-urlencoded', Origin: SSO_BASE, Referer: `${SSO_BASE}/` },
      data: new URLSearchParams({ access_token: token }).toString(),
      disableRedirects: true,
    });
    await this.followToEnd(goto);
    if (owner) this.sessionOwner = owner;
  }
}
