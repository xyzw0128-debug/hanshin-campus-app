import React from 'react';
import { SectionLabel, SwitchToggle, V2Icon, type V2IconName } from './v2';

/** 설정·알림·앱 정보 화면이 같이 쓰는 줄·묶음 모양 (바깥 틀 SubScreen에는 좌우 여백이 없음) */
export const sectionClass = 'mx-4 rounded-surface bg-surface overflow-hidden divide-y divide-line';
export const smallButtonClass =
  "relative shrink-0 h-8 px-2.5 rounded-[7px] bg-accent text-on-accent text-[12px] font-semibold whitespace-nowrap disabled:opacity-40 after:content-[''] after:absolute after:-inset-1.5";
const rowClass = 'w-full min-h-[56px] flex items-center gap-3 px-4 py-2.5 text-left';

export const SectionTitle: React.FC<{ children: React.ReactNode }> = ({ children }) => <SectionLabel>{children}</SectionLabel>;

/** 묶음 아래·위 짧은 설명 */
export const SectionNote: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <p className="px-4 pt-2 text-[12px] leading-[18px] text-ink-2 break-keep">{children}</p>
);

/** 줄 앞 32px 아이콘 칸 */
export const RowLead: React.FC<{ icon: V2IconName; urgent?: boolean }> = ({ icon, urgent }) => (
  <span
    className={`w-8 h-8 rounded-[8px] bg-bg dark:bg-surface-2 grid place-items-center shrink-0 ${
      urgent ? 'text-urgent' : 'text-ink-2'
    }`}
  >
    <V2Icon name={icon} size={18} />
  </span>
);

/** 제목과 그 아래 설명 */
export const RowText: React.FC<{ title: React.ReactNode; description?: React.ReactNode }> = ({ title, description }) => (
  <span className="flex-1 min-w-0">
    <span className="block text-[15px] leading-[21px] font-medium text-ink break-keep">{title}</span>
    {description && <span className="block mt-0.5 text-[12px] leading-4 text-ink-2 break-keep">{description}</span>}
  </span>
);

export const ToggleRow: React.FC<{
  title: string;
  description?: string;
  checked: boolean;
  onChange: (v: boolean) => void;
  disabled?: boolean;
}> = ({ title, description, checked, onChange, disabled }) => (
  <div className={`${rowClass} ${disabled ? 'opacity-50' : ''}`}>
    <RowText title={title} description={description} />
    <SwitchToggle checked={checked} onChange={onChange} ariaLabel={title} disabled={disabled} />
  </div>
);

/** 누르면 다른 화면이나 바깥 사이트로 가는 줄 */
export const NavRow: React.FC<{
  title: string;
  description?: React.ReactNode;
  value?: string;
  icon?: V2IconName;
  external?: boolean;
  onClick: () => void;
}> = ({ title, description, value, icon, external, onClick }) => (
  <button type="button" onClick={onClick} className={`${rowClass} active:bg-surface-2`}>
    {icon && <RowLead icon={icon} />}
    <RowText title={title} description={description} />
    {value && <span className="text-[13px] font-semibold text-accent-ink whitespace-nowrap">{value}</span>}
    <V2Icon name={external ? 'ext' : 'chev'} size={16} className="text-ink-3 shrink-0" />
  </button>
);

/** 여럿 중 하나 고르기 (휴대폰 기본 선택 창) */
export const SelectRow: React.FC<{
  title: string;
  value: string;
  options: Array<[string, string]>;
  onChange: (v: string) => void;
  disabled?: boolean;
}> = ({ title, value, options, onChange, disabled }) => (
  <label className={`${rowClass} ${disabled ? 'opacity-50' : ''}`}>
    <RowText title={title} />
    <select
      value={value}
      disabled={disabled}
      onChange={e => onChange(e.target.value)}
      className="h-11 max-w-[60%] bg-surface text-[13px] font-semibold text-accent-ink text-right outline-none"
    >
      {options.map(([v, label]) => (
        <option key={v} value={v}>
          {label}
        </option>
      ))}
    </select>
  </label>
);

export type ThemeMode = 'system' | 'light' | 'dark';

/** 화면 테마 3칸 고르기 */
export const ThemePicker: React.FC<{ value: string; onChange: (v: ThemeMode) => void }> = ({ value, onChange }) => (
  <div className="flex gap-1.5 px-4 pt-1" role="radiogroup" aria-label="화면 테마">
    {(
      [
        ['light', '라이트', 'sun'],
        ['dark', '다크', 'moon'],
        ['system', '시스템', 'auto'],
      ] as const
    ).map(([k, label, icon]) => {
      const checked = value === k;
      return (
        <button
          key={k}
          type="button"
          role="radio"
          aria-checked={checked}
          onClick={() => onChange(k)}
          className={`flex-1 h-[72px] rounded-surface flex flex-col items-center justify-center gap-1.5 text-[13px] transition-colors ${
            checked
              ? 'bg-accent-soft text-accent-ink font-bold ring-[1.5px] ring-inset ring-accent'
              : 'bg-surface text-ink-2 font-medium'
          }`}
        >
          <V2Icon name={icon} size={22} />
          <span>{label}</span>
        </button>
      );
    })}
  </div>
);

/** 알림이 늦거나 안 오는 원인 한 줄: 괜찮으면 체크, 아니면 설정 열기 버튼 */
export const CheckRow: React.FC<{ title: string; ok: boolean; okText: string; badText: string; action: string; onFix: () => void }> = ({
  title,
  ok,
  okText,
  badText,
  action,
  onFix,
}) => (
  <div className={rowClass}>
    <span
      className={`w-[26px] h-[26px] rounded-full grid place-items-center shrink-0 ${ok ? 'bg-ok-soft text-ok' : 'bg-soon-soft text-soon-ink'}`}
    >
      <V2Icon name={ok ? 'check' : 'warn'} size={15} />
    </span>
    <RowText title={title} description={ok ? okText : badText} />
    {!ok && (
      <button type="button" onClick={onFix} className={smallButtonClass}>
        {action}
      </button>
    )}
  </div>
);
