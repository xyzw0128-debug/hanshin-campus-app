import { defineConfig, Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'path';

function lmsDevProxyPlugin(): Plugin {
  // 도메인/호스트별 쿠키 격리 저장: host -> { cookieName: cookieValue }
  let cookieStore: Record<string, Record<string, string>> = {};

  function saveCookies(targetUrl: URL, headers: Headers) {
    const raw = (headers as any).getSetCookie ? (headers as any).getSetCookie() : [headers.get('set-cookie') || ''];
    raw.forEach((header: string) => {
      if (!header) return;
      // Set-Cookie 형식: <name>=<value>; <attr1>=<val1>; <attr2>...
      // 첫 번째 세미콜론 이전만 쿠키 이름과 값
      const [cookiePair, ...attrParts] = header.split(';');
      const eqIdx = cookiePair.indexOf('=');
      if (eqIdx <= 0) return;
      const k = cookiePair.substring(0, eqIdx).trim();
      const v = cookiePair.substring(eqIdx + 1).trim();

      // Domain 속성 확인 (없으면 요청한 targetUrl.hostname 사용)
      let domain = targetUrl.hostname;
      for (const attr of attrParts) {
        const trimmed = attr.trim();
        const aEq = trimmed.indexOf('=');
        if (aEq > 0) {
          const aKey = trimmed.substring(0, aEq).trim().toLowerCase();
          if (aKey === 'domain') {
            const aVal = trimmed.substring(aEq + 1).trim().replace(/^\./, '');
            if (aVal) domain = aVal;
          }
        }
      }

      if (!cookieStore[domain]) {
        cookieStore[domain] = {};
      }
      cookieStore[domain][k] = v;
    });
  }

  function getCookieHeader(targetUrl: URL) {
    const host = targetUrl.hostname;
    const applicable: Record<string, string> = {};

    // 1. 해당 호스트 및 상위 도메인 쿠키 병합
    for (const [domain, cMap] of Object.entries(cookieStore)) {
      if (host === domain || host.endsWith('.' + domain)) {
        Object.assign(applicable, cMap);
      }
    }

    return Object.entries(applicable)
      .map(([k, v]) => `${k}=${v}`)
      .join('; ');
  }

  return {
    name: 'lms-dev-proxy',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        if (req.url !== '/api/proxy' || req.method !== 'POST') {
          return next();
        }

        // localhost로 연 개발 화면이 보낸 JSON 요청만 허용: 다른 사이트가 개발 중 로그인한 학교 세션을 쓰지 못하게.
        // 이 미들웨어는 Vite의 CORS·Host 검사보다 먼저 실행되어 text/plain POST·DNS 리바인딩을 직접 막아야 함
        const host = req.headers.host || '';
        const origin = req.headers.origin;
        const isLocalHost = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(host);
        const isSameOrigin = !origin || origin === `http://${host}`;
        const isJson = (req.headers['content-type'] || '').includes('application/json');
        if (!isLocalHost || !isSameOrigin || !isJson) {
          res.statusCode = 403;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ error: '개발 서버 화면(localhost)에서 보낸 요청만 허용합니다.' }));
          return;
        }

        let body = '';
        req.on('data', chunk => {
          body += chunk;
        });

        req.on('end', async () => {
          try {
            const parsed = JSON.parse(body);
            if (parsed.action === 'clear') {
              cookieStore = {};
              res.setHeader('Content-Type', 'application/json');
              res.end(JSON.stringify({ success: true }));
              return;
            }

            const { url, method, headers = {}, data } = parsed;

            // SSRF & Open Proxy 방어: 허용된 한신대학교 공식 도메인 및 HTTPS 프로토콜만 프록시 허용
            const targetUrl = new URL(url);
            const ALLOWED_HOSTS = ['sso2.hs.ac.kr', 'lms.hs.ac.kr', 'sso.hs.ac.kr', 'hsctis.hs.ac.kr', 'www.hs.ac.kr',
              // 학교 새 글 출처 (data/schoolSources.ts)
              'hslib.hs.ac.kr', 'swuniv.hs.ac.kr', 'job.hs.ac.kr', 'him.hs.ac.kr',
              // 전자출결 (services/ucheckAuth.ts), 이룸 교내비교과 (services/eroomAuth.ts)
              'ucheck.hs.ac.kr', 'result.hs.ac.kr'];
            if (!ALLOWED_HOSTS.includes(targetUrl.hostname) || targetUrl.protocol !== 'https:') {
              res.statusCode = 403;
              res.setHeader('Content-Type', 'application/json');
              res.end(JSON.stringify({ error: 'SSRF 방어: 허용되지 않은 도메인 접근입니다.' }));
              return;
            }

            // Start of a brand new SSO login flow -> clear only SSO cookies
            if (url === 'https://sso2.hs.ac.kr/' || url === 'https://sso2.hs.ac.kr') {
              delete cookieStore['sso2.hs.ac.kr'];
            }

            const reqHeaders: Record<string, string> = {
              ...headers,
              'User-Agent':
                'Mozilla/5.0 (Linux; Android 13; Mobile) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36',
            };

            const callerCookie = headers['Cookie'] || headers['cookie'] || '';
            const storeCookie = getCookieHeader(targetUrl);
            const mergedCookies: Record<string, string> = {};

            if (storeCookie) {
              for (const part of storeCookie.split(';')) {
                const eqIdx = part.indexOf('=');
                if (eqIdx > 0) {
                  mergedCookies[part.substring(0, eqIdx).trim()] = part.substring(eqIdx + 1).trim();
                }
              }
            }

            if (callerCookie) {
              for (const part of callerCookie.split(';')) {
                const eqIdx = part.indexOf('=');
                if (eqIdx > 0) {
                  mergedCookies[part.substring(0, eqIdx).trim()] = part.substring(eqIdx + 1).trim();
                }
              }
            }

            const finalCookie = Object.entries(mergedCookies)
              .map(([k, v]) => `${k}=${v}`)
              .join('; ');
            if (finalCookie) {
              reqHeaders['Cookie'] = finalCookie;
            }

            const isManualRedirect =
              ['ucheck.hs.ac.kr', 'result.hs.ac.kr'].includes(targetUrl.hostname) ||
              (targetUrl.hostname === 'hslib.hs.ac.kr' &&
                (targetUrl.pathname.startsWith('/sso_portal_goto') || targetUrl.pathname.startsWith('/lend_lend')));
            const fetchOpts: RequestInit = {
              method: method || 'GET',
              headers: reqHeaders,
              // 전자출결·이룸·도서관(로그인/대출)은 리다이렉트를 따라가지 않음 (앱의 disableRedirects와 같게)
              ...(isManualRedirect ? { redirect: 'manual' as const } : {}),
            };

            if (data && method !== 'GET') {
              fetchOpts.body = typeof data === 'string' ? data : JSON.stringify(data);
            }

            const upstreamRes = await fetch(url, fetchOpts);
            saveCookies(targetUrl, upstreamRes.headers);

            const contentType = upstreamRes.headers.get('content-type') || '';
            const text = await upstreamRes.text();
            let parsedData: any = text;
            if (contentType.includes('application/json')) {
              try {
                parsedData = JSON.parse(text);
              } catch {}
            }

            res.setHeader('Content-Type', 'application/json');
            res.end(
              JSON.stringify({
                status: upstreamRes.status,
                data: parsedData,
                headers: Object.fromEntries(upstreamRes.headers.entries()),
              })
            );
          } catch (err: any) {
            res.statusCode = 500;
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({ error: err.message || 'Internal proxy error' }));
          }
        });
      });
    },
  };
}

// 브라우저 개발용 LocalDb (src/db/webDriver.ts): 개발 서버가 node:sqlite로 실행한다. 앱 번들(dist/)에는 들어가지 않는다.
// DB 파일은 저장소 루트 .localdb/ (git 제외). docs/db-redesign.md 1.1
function localDbDevPlugin(): Plugin {
  let dbPromise: Promise<any> | null = null;
  const getDb = () => {
    if (!dbPromise) {
      dbPromise = import('./src/db/nodeDriver')
        .then(m =>
          m.createNodeLocalDb({
            dir: path.resolve(__dirname, '.localdb'),
            migrationsDir: path.resolve(__dirname, 'src/db/migrations'),
          }),
        )
        .catch(err => {
          // 실패한 Promise를 붙잡아 두지 않음: 다음 요청에서 다시 시도
          dbPromise = null;
          throw err;
        });
    }
    return dbPromise;
  };
  return {
    name: 'local-db-dev',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        if (req.url !== '/api/localdb' || req.method !== 'POST') return next();
        let responded = false;
        const send = (status: number, body: unknown, close = false) => {
          if (responded || res.writableEnded) return;
          responded = true;
          res.statusCode = status;
          res.setHeader('Content-Type', 'application/json');
          if (close) res.setHeader('Connection', 'close');
          res.end(JSON.stringify(body));
        };
        // /api/proxy 와 같은 기준: localhost 화면이 보낸 JSON 요청만
        const host = req.headers.host || '';
        const origin = req.headers.origin;
        const isLocalHost = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(host);
        const isSameOrigin = !origin || origin === `http://${host}`;
        const isJson = /^application\/json(?:\s*;|$)/i.test(String(req.headers['content-type'] || '').trim());
        if (!isLocalHost || !isSameOrigin || !isJson) return send(403, { error: '개발 서버 화면(localhost)에서 보낸 요청만 허용합니다.' });
        // 본문은 Buffer로 모아 한 번에 UTF-8 디코딩 (청크 경계에서 한글 등 멀티바이트 문자가 깨지지 않게), 16MB 상한
        const MAX_BODY = 16 * 1024 * 1024;
        const contentLength = Number(req.headers['content-length']);
        if (Number.isFinite(contentLength) && contentLength > MAX_BODY) {
          send(413, { error: '요청 본문이 너무 큽니다 (최대 16MB).' }, true);
          res.once('finish', () => req.destroy());
          req.resume();
          return;
        }
        const chunks: Buffer[] = [];
        let size = 0;
        let tooLarge = false;
        req.on('error', () => {
          chunks.length = 0;
        });
        req.on('data', (chunk: Buffer | string) => {
          if (tooLarge) return;
          const buf = typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk;
          size += buf.length;
          if (size > MAX_BODY) {
            tooLarge = true;
            chunks.length = 0;
            send(413, { error: '요청 본문이 너무 큽니다 (최대 16MB).' }, true);
            res.once('finish', () => req.destroy());
            req.resume();
            return;
          }
          chunks.push(buf);
        });
        req.on('end', async () => {
          if (tooLarge) return;
          try {
            const raw = Buffer.concat(chunks).toString('utf8');
            const { method, args } = JSON.parse(raw || '{}');
            const db = await getDb();
            let result: unknown;
            if (method === 'query') result = await db.query(args.account, args.sql, args.params);
            else if (method === 'batch') result = await db.batch(args.account, args.statements);
            else if (method === 'changes') result = await db.changes(args.since);
            else if (method === 'deleteAccount') {
              const r = await db.deleteAccount(args.account);
              const c = await db.changes(0);
              result = { deleted: r.deleted, seq: c.seq };
            }
            else return send(400, { error: `알 수 없는 메서드: ${method}` });
            send(200, { result });
          } catch (err: any) {
            send(500, { error: err?.message || 'LocalDb 오류' });
          }
        });
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), lmsDevProxyPlugin(), localDbDevPlugin()],
  server: {
    port: 3000,
  },
});
