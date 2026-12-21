import React from 'react';
import { CheckCircle2, AlertCircle, ChevronRight, ExternalLink } from 'lucide-react';
import { Toggle } from './Toggle';

/** 설정·알림·앱 정보 화면이 같이 쓰는 줄·묶음 모양 */
export const sectionClass = 'bg-surface-container border border-outline-variant rounded-card overflow-hidden inset-lines';
export const smallButtonClass =
  'min-h-11 px-3.5 text-body-m font-semibold rounded-[10px] bg-primary text-on-primary disabled:opacity-40 whitespace-nowrap';
const rowClass = 'w-full min-h-[56px] flex items-center gap-3 px-4 py-2.5 text-left';

export const SectionTitle: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <h2 className="text-title-m text-on-surface px-1 pt-3">{children}</h2>
);

/** 제목과 그 아래 설명 */
export const RowText: React.FC<{ title: React.ReactNode; description?: React.ReactNode }> = ({ title, description }) => (
  <span className="flex-1 min-w-0">
    <span className="block text-body-l font-semibold text-on-surface break-keep">{title}</span>
    {description && <span className="block text-body-m text-on-surface-muted break-keep">{description}</span>}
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
    <Toggle checked={checked} onChange={onChange} label={title} disabled={disabled} />
  </div>
);

/** 누르면 다른 화면이나 바깥 사이트로 가는 줄 */
export const NavRow: React.FC<{
  title: string;
  description?: string;
  value?: string;
  icon?: React.ComponentType<{ className?: string }>;
  external?: boolean;
  onClick: () => void;
}> = ({ title, description, value, icon: Icon, external, onClick }) => (
  <button onClick={onClick} className={rowClass}>
    {Icon && <Icon className="w-[22px] h-[22px] text-primary flex-none" />}
    <RowText title={title} description={description} />
    {value && <span className="text-body-m text-on-surface-muted whitespace-nowrap">{value}</span>}
    {external ? (
      <ExternalLink className="w-[18px] h-[18px] text-on-surface-muted flex-none" />
    ) : (
      <ChevronRight className="w-[18px] h-[18px] text-on-surface-muted flex-none" />
    )}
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
      className="min-h-11 max-w-[60%] bg-surface-container text-body-m text-on-surface-muted text-right focus:outline-none"
    >
      {options.map(([v, label]) => (
        <option key={v} value={v}>
          {label}
        </option>
      ))}
    </select>
  </label>
);

export const ThemeRow: React.FC<{ value: string; onChange: (v: 'system' | 'light' | 'dark') => void }> = ({ value, onChange }) => (
  <SelectRow
    title="테마"
    value={value}
    options={[
      ['system', '휴대폰 설정대로'],
      ['light', '밝게'],
      ['dark', '어둡게'],
    ]}
    onChange={v => onChange(v as 'system' | 'light' | 'dark')}
  />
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
    {ok ? <CheckCircle2 className="w-5 h-5 text-done flex-none" /> : <AlertCircle className="w-5 h-5 text-soon flex-none" />}
    <RowText title={title} description={ok ? okText : badText} />
    {!ok && (
      <button onClick={onFix} className={smallButtonClass}>
        {action}
      </button>
    )}
  </div>
);
