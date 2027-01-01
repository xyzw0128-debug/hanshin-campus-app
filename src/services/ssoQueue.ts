import { createLimiter } from '../utils/limiter';

/** 한 로그인 연결이 이보다 오래 걸리면 다음 연결을 막지 않음 */
const SSO_MAX_HOLD_MS = 20_000;

/**
 * SSO(sso2.hs.ac.kr)로 각 시스템 세션을 여는 과정은 한 번에 하나씩만.
 * 전자출결과 이룸이 동시에 checkSession을 부르면 한쪽 세션이 열리지 않았음(2026-12-12 확인). 세션을 연 뒤의 조회는 동시에 해도 된다.
 * 안에서 다시 부르지 말 것 (앞의 일이 끝나기를 서로 기다리게 됨).
 */
export const withSsoTurn = createLimiter(1, SSO_MAX_HOLD_MS);
