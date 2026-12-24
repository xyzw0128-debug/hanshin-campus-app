/** 색 역할: index.css 의 --rgb-* 변수를 읽어 bg-accent/15 같은 투명도 표기가 동작하게 */
const rgb = name => `rgb(var(--rgb-${name}) / <alpha-value>)`;

/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  darkMode: 'class',
  theme: {
    extend: {
      // 폭으로만 나눈다. 방향(orientation)으로 나누면 세로 폰에서 키보드가 올라올 때 가로로 잘못 잡힌다
      screens: {
        rail: '600px', // 가로로 든 폰·태블릿: 하단 탭 → 왼쪽 세로 메뉴 (index.css .app-frame과 같은 값)
        wide: '840px', // 큰 폰 가로·태블릿 가로: 오늘·나·일정을 두 단으로
      },
      colors: {
        // v2 시맨틱 컬러 (src/index.css :root / .dark)
        bg: rgb('bg'),
        surface: {
          DEFAULT: rgb('surface'),
          2: rgb('surface-2'),
          // 구 UI 전환 호환 alias (U5에서 제거)
          container: rgb('bg'),
          'container-high': rgb('surface-2'),
        },
        line: {
          DEFAULT: rgb('line'),
          strong: rgb('line-strong'),
        },
        raise: rgb('raise'),
        ink: {
          DEFAULT: rgb('ink'),
          2: rgb('ink-2'),
          3: rgb('ink-3'),
        },
        accent: {
          DEFAULT: rgb('accent'),
          soft: rgb('accent-soft'),
          ink: rgb('accent-ink'),
        },
        'on-accent': rgb('on-accent'),
        soon: {
          DEFAULT: rgb('soon'),
          ink: rgb('soon-ink'),
          soft: rgb('soon-soft'),
          container: rgb('soon-soft'),
        },
        urgent: {
          DEFAULT: rgb('urgent'),
          soft: rgb('urgent-soft'),
          container: rgb('urgent-soft'),
        },
        ok: {
          DEFAULT: rgb('ok'),
          soft: rgb('ok-soft'),
        },
        info: {
          DEFAULT: rgb('info'),
          soft: rgb('info-soft'),
        },

        // 하위 화면(학사·알림설정·위젯 등) 호환 alias
        outline: { DEFAULT: rgb('line-strong'), variant: rgb('line') },
        'on-surface': { DEFAULT: rgb('ink'), variant: rgb('ink-2'), muted: rgb('ink-3') },
        primary: { DEFAULT: rgb('accent'), container: rgb('accent-soft') },
        'on-primary': { DEFAULT: rgb('on-accent'), container: rgb('accent-ink') },
        done: { DEFAULT: rgb('ok'), container: rgb('ok-soft') },
        'on-urgent': rgb('on-accent'),
        'on-soon': rgb('on-accent'),
        'on-done': rgb('on-accent'),
        hs: {
          50: '#EDE9FE',
          100: '#DDD6FE',
          200: '#C4B5FD',
          300: '#A78BFA',
          400: '#8B5CF6',
          500: '#7C3AED',
          600: '#6D28D9',
          700: '#5B35B5',
          800: '#4C2A9E',
          900: '#3B1F7A',
          950: '#140F24',
        },
      },
      borderRadius: {
        surface: 'var(--r-surface)',
        card: 'var(--r-card)',
        control: 'var(--r-surface)',
        chip: 'var(--r-chip)',
        sheet: 'var(--r-sheet)',
        xl: 'var(--r-surface)',
        '2xl': 'var(--r-card)',
      },
      boxShadow: {
        sheet: 'var(--shadow-sheet)',
        nav: 'var(--shadow-nav)',
      },
      fontSize: {
        display: ['22px', { lineHeight: '28px', fontWeight: '700', letterSpacing: '-0.01em' }],
        num: ['26px', { lineHeight: '32px', fontWeight: '700' }],
        'title-l': ['20px', { lineHeight: '28px', fontWeight: '700', letterSpacing: '-0.01em' }],
        'title-m': ['17px', { lineHeight: '24px', fontWeight: '600', letterSpacing: '-0.005em' }],
        'body-l': ['15px', { lineHeight: '22px' }],
        'body-m': ['14px', { lineHeight: '20px' }],
        'body-s': ['13px', { lineHeight: '18px' }],
        'label-m': ['12px', { lineHeight: '16px', fontWeight: '500' }],
        'label-s': ['11px', { lineHeight: '14px', fontWeight: '600' }],
        xs: ['12px', { lineHeight: '16px' }],
        sm: ['14px', { lineHeight: '20px' }],
      },
    },
  },
  plugins: [],
};
