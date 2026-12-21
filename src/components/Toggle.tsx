import React from 'react';

interface ToggleProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string; // 접근성용 이름
  disabled?: boolean;
}

/** 켜고 끄는 스위치 (보이는 크기 48×28, 누르는 높이 48) */
export const Toggle: React.FC<ToggleProps> = ({ checked, onChange, label, disabled }) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    aria-label={label}
    disabled={disabled}
    onClick={() => onChange(!checked)}
    className="w-12 h-12 -my-1 flex-none flex items-center disabled:opacity-40"
  >
    <span className={`w-12 h-7 p-[3px] rounded-full transition-colors ${checked ? 'bg-primary' : 'bg-outline'}`}>
      <span className={`block w-[22px] h-[22px] rounded-full transition-transform ${checked ? 'translate-x-5 bg-on-primary' : 'bg-white'}`} />
    </span>
  </button>
);
