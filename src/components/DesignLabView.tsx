import React, { useState } from 'react';
import { Check, ChevronDown, Clock, Copy, RotateCcw } from 'lucide-react';
import {
  applyDesignLab,
  contrastRatio,
  DEFAULT_CARD_RADIUS,
  DEFAULT_CONTROL_RADIUS,
  DesignLabSettings,
  isHex,
  loadDesignLab,
  resetDesignLab,
  saveDesignLab,
} from '../utils/designLab';
import { DEFAULT_GRAY, GrayScale, Shade, SHADES } from '../utils/themeColor';

/**
 * 디자인 실험 (개발용, 배포 앱에는 메뉴 없음): 기본 회색 위에 색 코드와 모서리를 덮어써 보는 화면.
 * 바꾼 값은 앱 전체에 바로 적용되고 이 기기에만 저장된다.
 */

const sectionClass =
  'bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-2xl shadow-sm';

const SectionTitle: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <h3 className="text-xs font-black text-zinc-500 dark:text-zinc-400 px-1 pt-1">{children}</h3>
);

const RADIUS_CHOICES = [8, 12, 16, 20, 24];

type ThemeMode = 'system' | 'light' | 'dark';

export const DesignLabView: React.FC<{
  themeMode: ThemeMode;
  onThemeChange: (mode: ThemeMode) => void;
}> = ({ themeMode, onThemeChange }) => {
  const [settings, setSettings] = useState<DesignLabSettings>(loadDesignLab);
  const [drafts, setDrafts] = useState<Partial<Record<Shade, string>>>({});
  const [customOpen, setCustomOpen] = useState(false);
  const [copied, setCopied] = useState(false);

  const update = (next: DesignLabSettings) => {
    setSettings(next);
    applyDesignLab(next);
    saveDesignLab(next);
    setCopied(false);
  };

  // 덮어쓴 회색이 없으면 기본 회색에서 시작
  const gray: GrayScale = settings.customGray ?? DEFAULT_GRAY;

  const editShade = (shade: Shade, value: string) => {
    setDrafts(d => ({ ...d, [shade]: value }));
    const hex = value.startsWith('#') ? value : `#${value}`;
    if (isHex(hex)) update({ ...settings, customGray: { ...gray, [shade]: hex.toUpperCase() } });
  };

  const clearGray = () => {
    setDrafts({});
    update({ ...settings, customGray: null });
  };

  const reset = () => {
    setDrafts({});
    const next = resetDesignLab();
    setSettings(next);
    setCopied(false);
  };

  const summary = [
    `회색: ${settings.customGray ? '직접 고침' : '기본'}`,
    ...SHADES.map(s => `  ${s}: ${gray[s]}`),
    `카드 모서리: ${settings.cardRadius}px`,
    `버튼·입력창 모서리: ${settings.controlRadius}px`,
  ].join('\n');

  const copySummary = async () => {
    try {
      await navigator.clipboard.writeText(summary);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  // 흐린 글자(메타 정보)가 읽히는지: 4.5 이상이면 기준(WCAG AA) 통과
  const g = gray;
  const contrasts = [
    { label: '라이트 · 흐린 글자(400)', fg: g['400'], bg: '#FFFFFF' },
    { label: '라이트 · 보조 글자(500)', fg: g['500'], bg: '#FFFFFF' },
    { label: '다크 · 흐린 글자(500)', fg: g['500'], bg: g['900'] },
    { label: '다크 · 보조 글자(400)', fg: g['400'], bg: g['900'] },
  ];

  return (
    <div className="space-y-3 pb-6">
      <p className="text-xs text-zinc-500 dark:text-zinc-400 px-1 leading-relaxed">
        개발용 화면입니다. 기본 회색 위에 색 코드와 모서리를 덮어써 봅니다.
      </p>

      {/* 테마: 라이트·다크를 오가며 비교 (설정의 테마와 같은 값) */}
      <div className="flex gap-1 p-1 rounded-xl bg-zinc-100 dark:bg-zinc-800">
        {(
          [
            ['light', '라이트'],
            ['dark', '다크'],
            ['system', '시스템'],
          ] as [ThemeMode, string][]
        ).map(([mode, label]) => (
          <button
            key={mode}
            onClick={() => onThemeChange(mode)}
            className={`flex-1 py-2 rounded-lg text-sm font-bold ${
              themeMode === mode ? 'bg-white dark:bg-zinc-700 text-hs-700 dark:text-hs-300 shadow-sm' : 'text-zinc-500 dark:text-zinc-400'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* 미리보기 */}
      <SectionTitle>미리보기</SectionTitle>
      <div className="rounded-2xl bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 p-3 space-y-2">
        <div className="bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-2xl shadow-sm p-4 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-hs-700 dark:text-hs-300">자료구조</span>
            <span className="px-2 py-0.5 rounded-lg text-[11px] font-bold text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/60">
              미제출
            </span>
          </div>
          <div className="text-sm font-bold text-zinc-900 dark:text-white">3주차 과제: 연결 리스트 구현</div>
          <div className="text-xs text-zinc-500 dark:text-zinc-400 flex items-center justify-between pt-2 border-t border-zinc-100 dark:border-zinc-800">
            <span className="flex items-center gap-1">
              <Clock className="w-3.5 h-3.5" />
              12월 2일 23:59
            </span>
            <span>
              남은 시간: <b className="text-red-600 dark:text-red-400">5시간</b>
            </span>
          </div>
        </div>
        <div className="bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-2xl shadow-sm p-4">
          <div className="text-xs text-hs-700 dark:text-hs-300 font-semibold">운영체제</div>
          <div className="text-sm font-semibold text-zinc-800 dark:text-zinc-100 mt-0.5">기말고사 범위 안내</div>
          <div className="text-xs text-zinc-500 dark:text-zinc-400 mt-1">7장부터 12장까지이며, 실습 문제가 포함됩니다.</div>
        </div>
        <div className="flex gap-2">
          <span className="px-3 py-1.5 rounded-full text-xs font-bold bg-hs-700 text-white dark:bg-hs-500">전체</span>
          <span className="px-3 py-1.5 rounded-full text-xs font-semibold bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 text-zinc-600 dark:text-zinc-300">
            과제·퀴즈
          </span>
          <span className="px-3 py-1.5 rounded-full text-xs font-semibold bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 text-zinc-600 dark:text-zinc-300">
            강의
          </span>
        </div>
        <div className="flex gap-2">
          <button className="flex-1 py-2.5 rounded-xl text-sm font-bold bg-hs-700 dark:bg-hs-500 text-white">LMS에서 열기</button>
          <button className="flex-1 py-2.5 rounded-xl text-sm font-bold bg-zinc-100 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-200">
            캘린더에 추가
          </button>
        </div>
      </div>

      {/* 회색 */}
      <SectionTitle>회색</SectionTitle>
      <div className={`${sectionClass} divide-y divide-zinc-100 dark:divide-zinc-800`}>
        <div className="px-4 py-3 flex items-center gap-3">
          <div className="flex-1 min-w-0">
            <div className="text-sm font-semibold text-zinc-800 dark:text-zinc-100">
              {settings.customGray ? '직접 고친 색 적용 중' : '기본 회색 그대로'}
            </div>
            <div className="flex mt-2 rounded-md overflow-hidden border border-zinc-200 dark:border-zinc-700">
              {SHADES.map(s => (
                <span key={s} className="flex-1 h-4" style={{ backgroundColor: gray[s] }} />
              ))}
            </div>
          </div>
          {settings.customGray && (
            <button onClick={clearGray} className="shrink-0 px-3 py-2 rounded-xl text-xs font-bold bg-zinc-100 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-200">
              기본 회색으로
            </button>
          )}
        </div>

        <button onClick={() => setCustomOpen(o => !o)} className="w-full px-4 py-3 text-left flex items-center justify-between">
          <span className="text-sm font-semibold text-zinc-800 dark:text-zinc-100">색 코드 직접 고치기</span>
          <ChevronDown className={`w-4 h-4 text-zinc-400 transition-transform ${customOpen ? 'rotate-180' : ''}`} />
        </button>
        {customOpen && (
          <div className="px-4 py-3 space-y-2">
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              50이 가장 밝고 950이 가장 어둡습니다. 라이트 모드는 주로 50~500, 다크 모드는 400~950을 씁니다.
            </p>
            {SHADES.map(s => (
              <div key={s} className="flex items-center gap-2">
                <span className="w-9 text-xs font-bold text-zinc-500 dark:text-zinc-400">{s}</span>
                <input
                  type="color"
                  value={gray[s]}
                  onChange={e => editShade(s, e.target.value)}
                  className="w-10 h-9 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-transparent"
                  aria-label={`${s} 색 고르기`}
                />
                <input
                  value={drafts[s] ?? gray[s]}
                  onChange={e => editShade(s, e.target.value.trim())}
                  maxLength={7}
                  spellCheck={false}
                  className="flex-1 bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 rounded-xl px-3 py-2 text-sm font-mono text-zinc-900 dark:text-white focus:outline-none"
                  aria-label={`${s} 색 코드`}
                />
              </div>
            ))}
          </div>
        )}
      </div>

      {/* 대비 */}
      <div className={`${sectionClass} px-4 py-3 space-y-1.5`}>
        <div className="text-xs font-bold text-zinc-700 dark:text-zinc-200">글자가 잘 읽히나 (명도 대비, 4.5 이상이면 통과)</div>
        {contrasts.map(c => {
          const ratio = contrastRatio(c.fg, c.bg);
          const ok = ratio >= 4.5;
          return (
            <div key={c.label} className="flex items-center justify-between text-xs">
              <span className="text-zinc-600 dark:text-zinc-300">{c.label}</span>
              <span className={`font-bold ${ok ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'}`}>
                {ratio.toFixed(2)} {ok ? '통과' : '부족'}
              </span>
            </div>
          );
        })}
      </div>

      {/* 모서리 */}
      <SectionTitle>모서리</SectionTitle>
      <div className={`${sectionClass} divide-y divide-zinc-100 dark:divide-zinc-800`}>
        <RadiusControl
          label="카드"
          value={settings.cardRadius}
          max={32}
          defaultValue={DEFAULT_CARD_RADIUS}
          onChange={v => update({ ...settings, cardRadius: v })}
        />
        <RadiusControl
          label="버튼·입력창"
          value={settings.controlRadius}
          max={24}
          defaultValue={DEFAULT_CONTROL_RADIUS}
          onChange={v => update({ ...settings, controlRadius: v })}
        />
      </div>

      {/* 값 복사·되돌리기 */}
      <SectionTitle>지금 값</SectionTitle>
      <div className={`${sectionClass} px-4 py-3 space-y-3`}>
        <pre className="text-xs font-mono text-zinc-600 dark:text-zinc-300 whitespace-pre-wrap select-text">{summary}</pre>
        <div className="flex gap-2">
          <button
            onClick={copySummary}
            className="flex-1 flex items-center justify-center gap-1.5 py-2.5 rounded-xl text-sm font-bold bg-hs-700 dark:bg-hs-500 text-white"
          >
            {copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
            {copied ? '복사됨' : '값 복사'}
          </button>
          <button
            onClick={reset}
            className="flex-1 flex items-center justify-center gap-1.5 py-2.5 rounded-xl text-sm font-bold bg-zinc-100 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-200"
          >
            <RotateCcw className="w-4 h-4" />
            기본값으로
          </button>
        </div>
      </div>
    </div>
  );
};

const RadiusControl: React.FC<{
  label: string;
  value: number;
  max: number;
  defaultValue: number;
  onChange: (v: number) => void;
}> = ({ label, value, max, defaultValue, onChange }) => (
  <div className="px-4 py-3 space-y-2.5">
    <div className="flex items-center justify-between">
      <span className="text-sm font-semibold text-zinc-800 dark:text-zinc-100">{label}</span>
      <span className="text-sm font-bold text-hs-700 dark:text-hs-300">
        {value}px{value === defaultValue && <span className="text-xs font-medium text-zinc-400"> (지금 기본)</span>}
      </span>
    </div>
    <div className="flex gap-1.5">
      {RADIUS_CHOICES.filter(r => r <= max).map(r => (
        <button
          key={r}
          onClick={() => onChange(r)}
          className={`flex-1 h-10 text-xs font-bold border ${
            value === r
              ? 'bg-hs-700 dark:bg-hs-500 text-white border-transparent'
              : 'bg-zinc-50 dark:bg-zinc-950 text-zinc-600 dark:text-zinc-300 border-zinc-200 dark:border-zinc-700'
          }`}
          style={{ borderRadius: r }}
        >
          {r}
        </button>
      ))}
    </div>
    <input
      type="range"
      min={0}
      max={max}
      step={1}
      value={value}
      onChange={e => onChange(Number(e.target.value))}
      className="w-full accent-hs-700"
      aria-label={`${label} 모서리`}
    />
  </div>
);
