import { defineConfig, Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'path';

const ALLOWED_PROXY_HOSTS = [
  'sso2.hs.ac.kr',
  'lms.hs.ac.kr',
  'sso.hs.ac.kr',
  'hsctis.hs.ac.kr',
  'www.hs.ac.kr',
  // 학교 새 글 출처 (data/schoolSources.ts)
  'hslib.hs.ac.kr',
  'swuniv.hs.ac.kr',
  'job.hs.ac.kr',
  'him.hs.ac.kr',
  // 전자출결 (services/ucheckAuth.ts), 이룸 교내비교과 (services/eroomAuth.ts)
  'ucheck.hs.ac.kr',
  'result.hs.ac.kr',
] as const;

const ALLOWED_PROXY_HOST_SET = new Set<string>(ALLOWED_PROXY_HOSTS);
const MAX_PROXY_BODY = 4 * 1024 * 1024;
const MAX_PROXY_REDIRECTS = 5;

function isAllowedProxyUrl(u: URL): boolean {
  return u.protocol === 'https:' && ALLOWED_PROXY_HOST_SET.has(u.hostname.toLowerCase());
}

/** 개발 서버(vite dev)에서만 HMR·로컬 프록시용 CSP를 주입해 프로덕션 index.html CSP를 엄격하게 유지 (M-4) */
function devCspPlugin(): Plugin {
  const devCsp =
    "default-src 'self' capacitor: http://localhost:* ws://localhost:*; " +
    "script-src 'self' 'unsafe-inline' capacitor:; " +
    "style-src 'self' 'unsafe-inline'; " +
    "img-src 'self' data: blob: https:; " +
    "connect-src 'self' capacitor: http://localhost:* ws://localhost:* https://*.hs.ac.kr https://api.github.com https://discord.com; " +
    "font-src 'self' data:; object-src 'none'; base-uri 'self'; form-action 'none';";
  return {
    name: 'dev-csp',
    apply: 'serve',
    transformIndexHtml(html) {
      return html.replace(
        /(<meta\s+http-equiv="Content-Security-Policy"\s+content=")[^"]+(")/i,
        `$1${devCsp}$2`
      );
    },
  };
}

function lmsDevProxyPlugin(): Plugin {
  // 도메인/호스트별 쿠키 격리 저장: host -> { cookieName: cookieValue }
  let cookieStore: Record<string, Record<string, string>> = {};

  function saveCookies(targetUrl: URL, headers: Headers) {
    const raw = (headers as any).getSetCookie ? (headers as any).getSetCookie() : [headers.get('set-cookie') || ''];
    const reqHost = targetUrl.hostname.toLowerCase();
    raw.forEach((header: string) => {
      if (!header) return;
      // Set-Cookie 형식: <name>=<value>; <attr1>=<val1>; <attr2>...
      const [cookiePair, ...attrParts] = header.split(';');
      const eqIdx = cookiePair.indexOf('=');
      if (eqIdx <= 0) return;
      const k = cookiePair.substring(0, eqIdx).trim();
      const v = cookiePair.substring(eqIdx + 1).trim();

      // RFC 6265 Domain 일치 검증: 요청 호스트와 일치하거나 허용된 상위 서브도메인일 때만 채택, 광역 hs.ac.kr·타 호스트 차단 (L-1)
      let domain = reqHost;
      for (const attr of attrParts) {
        const trimmed = attr.trim();
        const aEq = trimmed.indexOf('=');
        if (aEq > 0) {
          const aKey = trimmed.substring(0, aEq).trim().toLowerCase();
          if (aKey === 'domain') {
            const aVal = trimmed.substring(aEq + 1).trim().replace(/^\./, '').toLowerCase();
            if (
              aVal &&
              aVal !== 'hs.ac.kr' &&
              ALLOWED_PROXY_HOST_SET.has(aVal) &&
              (reqHost === aVal || reqHost.endsWith('.' + aVal))
            ) {
              domain = aVal;
            }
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
    const host = targetUrl.hostname.toLowerCase();
    const applicable: Record<string, string> = {};

    // 해당 호스트 및 허용된 상위 도메인 쿠키 병합
    for (const [domain, cMap] of Object.entries(cookieStore)) {
      if (host === domain || host.endsWith('.' + domain)) {
        Object.assign(applicable, cMap);
      }
    }

    return Object.entries(applicable)
      .map(([k, v]) => `${k}=${v}`)
      .join('; ');
  }

  function buildCookieHeader(targetUrl: URL, callerCookie: string): string {
    const storeCookie = getCookieHeader(targetUrl);
    const mergedCookies: Record<string, string> = {};
    for (const src of [storeCookie, callerCookie]) {
      if (!src) continue;
      for (const part of src.split(';')) {
        const eqIdx = part.indexOf('=');
        if (eqIdx > 0) {
          mergedCookies[part.substring(0, eqIdx).trim()] = part.substring(eqIdx + 1).trim();
        }
      }
    }
    return Object.entries(mergedCookies)
      .map(([k, v]) => `${k}=${v}`)
      .join('; ');
  }

  return {
    name: 'lms-dev-proxy',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        if (req.url !== '/api/proxy' || req.method !== 'POST') {
          return next();
        }

        let responded = false;
        const send = (status: number, payload: unknown, close = false) => {
          if (responded || res.writableEnded) return;
          responded = true;
          res.statusCode = status;
          res.setHeader('Content-Type', 'application/json');
          if (close) res.setHeader('Connection', 'close');
          res.end(JSON.stringify(payload));
        };

        // localhost로 연 개발 화면이 보낸 JSON 요청만 허용 (L-1: 엄격 Content-Type 정규식 + 본문 상한)
        const host = req.headers.host || '';
        const origin = req.headers.origin;
        const isLocalHost = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(host);
        const isSameOrigin = !origin || origin === `http://${host}`;
        const isJson = /^application\/json(?:\s*;|$)/i.test(String(req.headers['content-type'] || '').trim());
        if (!isLocalHost || !isSameOrigin || !isJson) {
          return send(403, { error: '개발 서버 화면(localhost)에서 보낸 요청만 허용합니다.' });
        }

        const contentLength = Number(req.headers['content-length']);
        if (Number.isFinite(contentLength) && contentLength > MAX_PROXY_BODY) {
          send(413, { error: '요청 본문이 너무 큽니다 (최대 4MB).' }, true);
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
          if (size > MAX_PROXY_BODY) {
            tooLarge = true;
            chunks.length = 0;
            send(413, { error: '요청 본문이 너무 큽니다 (최대 4MB).' }, true);
            res.once('finish', () => req.destroy());
            req.resume();
            return;
          }
          chunks.push(buf);
        });

        req.on('end', async () => {
          if (tooLarge) return;
          try {
            const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
            if (parsed.action === 'clear') {
              cookieStore = {};
              return send(200, { success: true });
            }

            const { url, method, headers = {}, data } = parsed;

            // SSRF & Open Proxy 방어: 허용된 한신대학교 공식 도메인 및 HTTPS 프로토콜만 프록시 허용
            let currentUrl = new URL(url);
            if (!isAllowedProxyUrl(currentUrl)) {
              return send(403, { error: 'SSRF 방어: 허용되지 않은 도메인 접근입니다.' });
            }

            // Start of a brand new SSO login flow -> clear only SSO cookies
            if (url === 'https://sso2.hs.ac.kr/' || url === 'https://sso2.hs.ac.kr') {
              delete cookieStore['sso2.hs.ac.kr'];
            }

            const callerCookie = headers['Cookie'] || headers['cookie'] || '';
            const isManualRedirect =
              ['ucheck.hs.ac.kr', 'result.hs.ac.kr'].includes(currentUrl.hostname) ||
              (currentUrl.hostname === 'hslib.hs.ac.kr' &&
                (currentUrl.pathname.startsWith('/sso_portal_goto') || currentUrl.pathname.startsWith('/lend_lend')));

            let curMethod = (method || 'GET').toUpperCase();
            let curBody: string | undefined =
              data && curMethod !== 'GET' ? (typeof data === 'string' ? data : JSON.stringify(data)) : undefined;

            // 리다이렉트를 수동 추적하며 매 홉마다 허용 호스트·HTTPS를 재검증 (L-1)
            let upstreamRes: Response | null = null;
            for (let hop = 0; hop <= MAX_PROXY_REDIRECTS; hop++) {
              const reqHeaders: Record<string, string> = {
                ...headers,
                'User-Agent':
                  'Mozilla/5.0 (Linux; Android 13; Mobile) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36',
              };
              delete reqHeaders['cookie'];
              delete reqHeaders['Cookie'];
              const finalCookie = buildCookieHeader(currentUrl, hop === 0 ? callerCookie : '');
              if (finalCookie) reqHeaders['Cookie'] = finalCookie;

              const fetchOpts: RequestInit = {
                method: curMethod,
                headers: reqHeaders,
                redirect: 'manual',
                ...(curBody !== undefined && curMethod !== 'GET' && curMethod !== 'HEAD' ? { body: curBody } : {}),
              };

              upstreamRes = await fetch(currentUrl.href, fetchOpts);
              saveCookies(currentUrl, upstreamRes.headers);

              if (isManualRedirect) break;
              if (upstreamRes.status < 300 || upstreamRes.status >= 400) break;
              const loc = upstreamRes.headers.get('location');
              if (!loc || hop === MAX_PROXY_REDIRECTS) break;

              const nextUrl = new URL(loc, currentUrl);
              if (!isAllowedProxyUrl(nextUrl)) {
                return send(403, { error: 'SSRF 방어: 허용되지 않은 리다이렉트 대상입니다.' });
              }
              if (upstreamRes.status === 303 || ((upstreamRes.status === 301 || upstreamRes.status === 302) && curMethod === 'POST')) {
                curMethod = 'GET';
                curBody = undefined;
              }
              currentUrl = nextUrl;
            }

            if (!upstreamRes) return send(500, { error: 'Upstream response missing' });
            const contentType = upstreamRes.headers.get('content-type') || '';
            const text = await upstreamRes.text();
            let parsedData: any = text;
            if (contentType.includes('application/json')) {
              try {
                parsedData = JSON.parse(text);
              } catch {}
            }

            return send(200, {
              status: upstreamRes.status,
              data: parsedData,
              headers: Object.fromEntries(upstreamRes.headers.entries()),
            });
          } catch (err: any) {
            return send(500, { error: err.message || 'Internal proxy error' });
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
  plugins: [react(), devCspPlugin(), lmsDevProxyPlugin(), localDbDevPlugin()],
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules')) {
            if (id.includes('react-dom') || id.includes('/react/') || id.includes('\\react\\') || id.includes('scheduler')) {
              return 'vendor-react';
            }
            if (id.includes('@capacitor') || id.includes('@aparajita')) {
              return 'vendor-capacitor';
            }
            if (id.includes('lucide-react')) {
              return 'vendor-icons';
            }
          }
          return undefined;
        },
      },
    },
  },
  server: {
    port: 3000,
  },
});
