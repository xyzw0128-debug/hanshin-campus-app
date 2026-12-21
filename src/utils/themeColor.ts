/**
 * 앱의 회색 단계. tailwind.config.js 의 zinc 단계가 CSS 변수(--zinc-*)를 읽는다.
 * 고르는 테마 색은 없앴다(2026-12-11, 화면 전체를 한 가지 모양으로). 디자인 실험(개발용)만 덮어써 볼 수 있다.
 */

export const SHADES = ['50', '100', '200', '300', '400', '500', '600', '700', '800', '900', '950'] as const;
export type Shade = (typeof SHADES)[number];
export type GrayScale = Record<Shade, string>;

/** index.css 의 :root 기본값과 같아야 함 (첫 화면 깜빡임 방지) */
export const DEFAULT_GRAY = Object.fromEntries(
  ['#F4F4F6', '#EEEFF2', '#E5E7EA', '#CBCFD5', '#A3A9B2', '#626B77', '#4E5763', '#3D444E', '#26282D', '#18191C', '#0F0E12']
    .map((hex, i) => [SHADES[i], hex])
) as GrayScale;

export function isHexScale(v: unknown): v is GrayScale {
  return !!v && typeof v === 'object' && SHADES.every(s => /^#[0-9A-Fa-f]{6}$/.test((v as Record<string, unknown>)[s] as string));
}

/** '#RRGGBB' → 'R G B' (Tailwind 투명도 표기 bg-zinc-800/60 이 동작하도록) */
function hexToChannels(hex: string): string {
  const n = parseInt(hex.slice(1), 16);
  return `${(n >> 16) & 255} ${(n >> 8) & 255} ${n & 255}`;
}

export function applyGray(gray: GrayScale): void {
  const root = document.documentElement.style;
  for (const s of SHADES) root.setProperty(`--zinc-${s}`, hexToChannels(gray[s]));
}
