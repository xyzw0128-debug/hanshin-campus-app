import React from 'react';
import type { ReleaseNote } from '../data/whatsNew';
import { BottomSheet } from './v2';

/** 바뀐 점: 업데이트 뒤 한 번, 그리고 앱 정보에서 다시 볼 때 */
export const WhatsNewSheet: React.FC<{ notes: ReleaseNote[] | null; onClose: () => void }> = ({ notes, onClose }) => (
  <BottomSheet open={!!notes?.length} onClose={onClose} ariaLabel="바뀐 점">
    <div className="px-5 pt-1">
      {notes?.map(n => (
        <section key={n.version} className="pb-4">
          <h2 className="text-[19px] leading-[26px] font-bold text-ink">v{n.version}에서 바뀐 점</h2>
          <ul className="pt-2">
            {n.items.map(i => (
              <li key={i.title} className="py-2">
                <b className="block text-[15px] leading-[22px] font-semibold text-ink">{i.title}</b>
                <span className="block text-[13px] leading-[20px] text-ink-2 break-keep">{i.body}</span>
              </li>
            ))}
          </ul>
        </section>
      ))}
      <button onClick={onClose} className="w-full h-12 rounded-surface bg-accent text-on-accent text-[15px] font-bold">
        확인
      </button>
    </div>
  </BottomSheet>
);
