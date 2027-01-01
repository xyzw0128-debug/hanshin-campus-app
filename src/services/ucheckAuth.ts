import { HttpResponse } from '@capacitor/core';
import { HttpClient } from './httpClient';
import { withSsoTurn } from './ssoQueue';
import type { AttendanceTerm } from '../types';
import { SSO_BASE, USER_AGENT } from './hsctisAuth';

/**
 * 전자출결(ucheck.hs.ac.kr) 세션 (9b-2).
 *
 * 비밀번호로 SSO에 다시 로그인하지 않는다(PC 세션을 끊을 수 있음). LMS·종합정보 로그인이 남긴 sso2 쿠키로
 * checkSession.do를 통과해 전자출결용 access_token을 받고, 그것으로 전자출결 세션을 연다. SSO 세션이 없으면 실패하고
 * 호출한 쪽은 이전 값을 유지한다.
 *
 * 흐름 (2026-12-12 Chrome·에뮬레이터에서 확인): sso2 checkSession.do(전자출결 client_id) → 자동 POST 폼의 access_token →
 * POST /sso/main/checkRefreshToken.jsp → /hsSso.do → **GET https://ucheck.hs.ac.kr/** (여기서 서버가 로그인을 마무리함.
 * 빼면 accountInfo가 session_expired로 감). 서버는 그다음 http://ucheck.hs.ac.kr/ 로 보내지만 따라가지 않는다
 * (https API만 씀, 앱은 http를 허용하지 않음).
 */
export const UCHECK_BASE = 'https://ucheck.hs.ac.kr';
const UCHECK_CLIENT_ID = 'c8c37debce43483088c9dc7524feeaca';
const REFRESH_URI = `${UCHECK_BASE}/sso/main/checkRefreshToken.jsp`;

export class UcheckAuthError extends Error {
  constructor(message = '전자출결에 들어가지 못했어요.') {
    super(message);
    this.name = 'UcheckAuthError';
  }
}

/** 로그인한 학생과 지금 학기 (accountInfo.json). 학번은 조회 조건과 응답 확인에만 쓰고 저장하지 않음 */
export interface UcheckAccount {
  studentNo: string;
  year: number;
  term: number;
  /** 기록이 있는 학기 (계절학기를 들으면 여기에 함께 옴) */
  terms?: AttendanceTerm[];
}

const json = (resp: HttpResponse): any => {
  if (typeof resp.data !== 'string') return resp.data;
  try {
    return JSON.parse(resp.data);
  } catch {
    return null;
  }
};

/** SSO가 돌려준 자동 POST 폼에서 access_token 값 */
export function extractAccessToken(html: string): string {
  const m =
    html.match(/name=["']access_token["']\s+value=["']([^"']+)["']/) ||
    html.match(/value=["']([^"']+)["']\s+name=["']access_token["']/);
  return m ? m[1] : '';
}

/** accountInfo.json 응답에서 학번·학기만 꺼냄. 로그인 안 됐으면 null */
export function parseAccountInfo(body: any): UcheckAccount | null {
  const d = body?.data;
  const studentNo = d?.student_no == null ? '' : String(d.student_no).trim();
  const yt = d?.target_yearterm?.lecture_year ? d.target_yearterm : d?.base_yearterm;
  const year = Number(yt?.lecture_year);
  const term = Number(yt?.lecture_term);
  if (!studentNo || !Number.isFinite(year) || !Number.isFinite(term) || !year || !term) return null;
  const ymd = (v: unknown) => String(v ?? '').replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3');
  const terms: AttendanceTerm[] = (Array.isArray(d?.yearterms) ? d.yearterms : [])
    .filter((t: any) => Number(t?.lecture_year) && Number(t?.lecture_term))
    .map((t: any) => ({ year: String(t.lecture_year), semester: String(t.lecture_term), start: ymd(t.start_date), end: ymd(t.end_date) }));
  return { studentNo, year, term, ...(terms.length ? { terms } : {}) };
}

export class UcheckAuthService {
  public static headers(extra: Record<string, string> = {}): Record<string, string> {
    return { 'User-Agent': USER_AGENT, Referer: `${UCHECK_BASE}/`, 'X-Requested-With': 'XMLHttpRequest', ...extra };
  }

  public static async account(): Promise<UcheckAccount | null> {
    const resp = await HttpClient.post({
      url: `${UCHECK_BASE}/common/account/ajax/accountInfo.json`,
      headers: this.headers({ 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' }),
      data: '',
      disableRedirects: true,
    });
    return resp.status === 200 ? parseAccountInfo(json(resp)) : null;
  }

  /**
   * 열린 세션이 있으면 그대로, 없으면 SSO 세션으로 새로 연다.
   * expectedStudentNo(종합정보 로그인이 준 학번)와 다른 계정의 세션이면 쓰지 않는다 (계정을 바꿨는데 이전 쿠키가 남은 경우)
   */
  public static async ensureSession(expectedStudentNo: string): Promise<UcheckAccount> {
    if (!expectedStudentNo) throw new UcheckAuthError('학번을 몰라 전자출결을 받지 않았어요.');
    // 세션 확인부터 차례 안에서: 먼저 부른 전자출결이 확인하는 사이 뒤의 도서관이 차례를 가져가지 않게
    return withSsoTurn(async () => {
      const current = await this.account().catch(() => null);
      return current?.studentNo === expectedStudentNo ? current : this.openSession(expectedStudentNo);
    });
  }

  private static async openSession(expectedStudentNo: string): Promise<UcheckAccount> {
    const nav = { 'User-Agent': USER_AGENT };
    // 1. SSO 세션 확인 → 전자출결용 access_token
    let check: HttpResponse;
    try {
      check = await HttpClient.get({
        url: `${SSO_BASE}/oauth2/checkSession.do`,
        params: { client_id: UCHECK_CLIENT_ID, scope: 'http://sso.hs.ac.kr', redirect_uri: REFRESH_URI },
        headers: { ...nav, Referer: `${UCHECK_BASE}/` },
      });
    } catch {
      throw new UcheckAuthError('SSO 서버에 연결하지 못했어요.');
    }
    const token = extractAccessToken(typeof check.data === 'string' ? check.data : '');
    if (!token) throw new UcheckAuthError('SSO 로그인이 만료되어 전자출결을 받지 못했어요.');

    // 2. 토큰으로 전자출결 세션 열기. http 이동은 따라가지 않음
    const form = { ...nav, 'Content-Type': 'application/x-www-form-urlencoded', Origin: SSO_BASE, Referer: `${SSO_BASE}/` };
    await HttpClient.post({
      url: REFRESH_URI,
      headers: form,
      data: new URLSearchParams({ access_token: token, request_redirect_uri: '' }).toString(),
      disableRedirects: true,
    }).catch(() => undefined);
    await HttpClient.get({ url: `${UCHECK_BASE}/hsSso.do`, headers: { ...nav, Referer: `${SSO_BASE}/` }, disableRedirects: true }).catch(
      () => undefined
    );
    // 3. hsSso.do가 보내는 http 첫 화면 대신 https 첫 화면: 이 요청에서 로그인이 마무리됨
    await HttpClient.get({ url: `${UCHECK_BASE}/`, headers: { ...nav, Referer: `${SSO_BASE}/` }, disableRedirects: true }).catch(() => undefined);

    const opened = await this.account().catch(() => null);
    if (!opened) throw new UcheckAuthError();
    if (opened.studentNo !== expectedStudentNo) throw new UcheckAuthError('전자출결 계정이 지금 계정과 달라요.');
    return opened;
  }
}
