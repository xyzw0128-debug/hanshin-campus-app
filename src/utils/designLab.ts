/**
 * 디자인 실험 (개발용, 배포 앱에는 메뉴가 없음): 기본 회색 위에 색 코드와 모서리 값을 덮어써 본다.
 * tailwind.config.js 의 zinc 단계와 rounded-xl·rounded-2xl 이 CSS 변수를 읽으므로 변수만 바꾸면 앱 전체에 반영된다.
 * 값은 이 기기 localStorage 에만 저장. 마음에 드는 값은 themeColor.ts 나 index.css 기본값으로 옮긴다.
 */
import { applyGray, DEFAULT_GRAY, GrayScale, isHexScale } from './themeColor';

export const DEFAULT_CARD_RADIUS = 16; // rounded-2xl
export const DEFAULT_CONTROL_RADIUS = 12; // rounded-xl

export interface DesignLabSettings {
  /** null 이면 기본 회색 그대로 */
  customGray: GrayScale | null;
  cardRadius: number;
  controlRadius: number;
}

export const DEFAULT_DESIGN_LAB: DesignLabSettings = {
  customGray: null,
  cardRadius: DEFAULT_CARD_RADIUS,
  controlRadius: DEFAULT_CONTROL_RADIUS,
};

const STORAGE_KEY = 'designLab.v2';
const HEX = /^#[0-9A-Fa-f]{6}$/;

export function isHex(v: string): boolean {
  return HEX.test(v);
}

export function loadDesignLab(): DesignLabSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_DESIGN_LAB;
    const saved = JSON.parse(raw) as Partial<DesignLabSettings>;
    return {
      customGray: saved.customGray && isHexScale(saved.customGray) ? saved.customGray : null,
      cardRadius: clampNum(saved.cardRadius, 0, 40, DEFAULT_CARD_RADIUS),
      controlRadius: clampNum(saved.controlRadius, 0, 40, DEFAULT_CONTROL_RADIUS),
    };
  } catch {
    return DEFAULT_DESIGN_LAB;
  }
}

export function saveDesignLab(settings: DesignLabSettings): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // 저장이 막혀도 이번 실행에서는 적용된 채로 둔다
  }
}

/** 실험 값을 지우고 기본 회색·기본 모서리로 */
export function resetDesignLab(): DesignLabSettings {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // 무시
  }
  applyDesignLab(DEFAULT_DESIGN_LAB);
  return DEFAULT_DESIGN_LAB;
}

export function applyDesignLab(settings: DesignLabSettings): void {
  applyGray(settings.customGray ?? DEFAULT_GRAY);
  const root = document.documentElement.style;
  root.setProperty('--radius-card', `${settings.cardRadius}px`);
  root.setProperty('--radius-control', `${settings.controlRadius}px`);
}

function clampNum(v: unknown, min: number, max: number, fallback: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, Math.round(v))) : fallback;
}

/** WCAG 명도 대비 (글자색, 배경색) */
export function contrastRatio(fg: string, bg: string): number {
  const lum = (hex: string) => {
    const n = parseInt(hex.slice(1), 16);
    const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map(c => {
      const v = c / 255;
      return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const a = lum(fg);
  const b = lum(bg);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}
