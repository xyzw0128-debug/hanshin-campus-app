import React, { useEffect, useMemo, useRef } from 'react';
import { followedSources, SCHOOL_SOURCES, SOURCE_GROUPS, type SourceGroup } from '../../data/schoolSources';
import type { UserConfig } from '../../types';
import { Badge, NoticeBanner, SwitchToggle } from './Primitives';
import { SubScreen } from './Shell';

/** 식단표('1463')는 D5에 따라 캠퍼스 소식·구독 관리에서 제외 */
export const MANAGED_SOURCES = SCHOOL_SOURCES.filter(s => s.id !== '1463');

type SourceConfig = Pick<UserConfig, 'schoolBoardAlerts' | 'schoolBoardSubscribed' | 'schoolDeptAuto'>;

/** 구독 중인 출처(목록)와 알림을 켠 출처 */
export function useSourceSets(config: SourceConfig) {
  const followed = useMemo(
    () => followedSources(config.schoolBoardAlerts, config.schoolBoardSubscribed).filter(s => s.id !== '1463'),
    [config.schoolBoardAlerts, config.schoolBoardSubscribed]
  );
  const subscribed = useMemo(() => new Set(followed.map(s => s.id)), [followed]);
  const alerts = useMemo(() => new Set(config.schoolBoardAlerts || []), [config.schoolBoardAlerts]);
  const autoDept = useMemo(
    () => new Set((config.schoolDeptAuto || '').split(',').filter(Boolean)),
    [config.schoolDeptAuto]
  );
  return { followed, subscribed, alerts, autoDept };
}

/**
 * 구독 관리: 출처마다 구독(목록에 보임)과 알림(새 글 푸시)을 따로 켠다.
 * 로그인 전에는 새 글 알림을 보내는 백그라운드 확인이 돌지 않으므로 알림 열을 숨기고 구독만 고른다.
 */
export const SourcesScreen: React.FC<{
  config: SourceConfig;
  onUpdateConfig: (partial: Partial<UserConfig>) => void;
  onBack: () => void;
  onToast?: (msg: string) => void;
  guest?: boolean;
  /** 열자마자 보여 줄 묶음 (게스트의 '내 학과 공지 고르기' → 학과) */
  focusGroup?: SourceGroup;
}> = ({ config, onUpdateConfig, onBack, onToast, guest = false, focusGroup }) => {
  const { subscribed, alerts, autoDept } = useSourceSets(config);
  const focusRef = useRef<HTMLElement>(null);
  useEffect(() => {
    focusRef.current?.scrollIntoView({ block: 'start' });
  }, []);

  const save = (sub: Set<string>, al: Set<string>) =>
    onUpdateConfig({ schoolBoardSubscribed: [...sub], schoolBoardAlerts: [...al] });

  const toggleSubscribed = (id: string, next: boolean) => {
    if (!next && SCHOOL_SOURCES.find(s => s.id === id)?.base) {
      onToast?.('기본 학교 공지 5곳은 항상 목록에 표시돼요.');
      return;
    }
    const sub = new Set(subscribed);
    const al = new Set(alerts);
    if (next) sub.add(id);
    else {
      sub.delete(id);
      al.delete(id);
    }
    save(sub, al);
  };

  const toggleAlert = (id: string, next: boolean) => {
    const sub = new Set(subscribed);
    const al = new Set(alerts);
    if (next) {
      sub.add(id);
      al.add(id);
    } else al.delete(id);
    save(sub, al);
  };

  return (
    <SubScreen title="구독 관리" onBack={onBack}>
      <NoticeBanner icon="notice" className="!mt-0.5">
        {guest ? (
          <>
            학교·기관 공지 <b className="font-semibold text-ink">{MANAGED_SOURCES.length}개</b> 출처 중{' '}
            <b className="font-semibold text-ink">{subscribed.size}</b>곳을 보고 있어요. 새 글 알림은 로그인하면 켤 수 있어요.
          </>
        ) : (
          <>
            학교·기관 공지 <b className="font-semibold text-ink">{MANAGED_SOURCES.length}개</b> 출처 중{' '}
            <b className="font-semibold text-ink">{subscribed.size}</b>곳을 구독하고,{' '}
            <b className="font-semibold text-ink">{alerts.size}</b>곳의 새 글을 알림으로 받고 있어요. 내 학과 게시판은 학적에 맞춰
            자동으로 구독돼요.
          </>
        )}
      </NoticeBanner>
      {SOURCE_GROUPS.map(g => {
        const list = MANAGED_SOURCES.filter(s => s.group === g.id);
        if (!list.length) return null;
        return (
          <section key={g.id} ref={g.id === focusGroup ? focusRef : undefined}>
            <div className="flex items-center gap-2 px-4 pt-[18px] pb-1.5">
              <b className="text-[15px] font-bold text-ink">{g.name}</b>
              <span className="text-[12px] text-ink-3">{list.length}</span>
              <div aria-hidden="true" className="ml-auto flex gap-2.5 text-[11px] text-ink-3">
                <span className="w-[38px] text-center">구독</span>
                {!guest && <span className="w-[38px] text-center">알림</span>}
              </div>
            </div>
            {list.map((src, i) => {
              const subOn = subscribed.has(src.id);
              const noBg = src.backgroundCheck === false;
              return (
                <div
                  key={src.id}
                  className={`mx-4 py-1.5 min-h-[48px] flex items-center gap-2.5 ${i > 0 ? 'border-t border-line' : ''}`}
                >
                  <div className="flex-1 min-w-0">
                    <div className={`text-[14px] flex items-center gap-1.5 flex-wrap ${subOn ? 'text-ink' : 'text-ink-3'}`}>
                      <span>{src.name}</span>
                      {autoDept.has(src.id) && <Badge tone="accent">자동</Badge>}
                      {src.base && <Badge tone="line">기본</Badge>}
                    </div>
                    {noBg && (
                      <span className="block text-[11.5px] font-medium text-soon-ink mt-px">
                        앱을 열 때만 확인 · 백그라운드 알림 제외
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2.5 shrink-0">
                    <SwitchToggle
                      size="sm"
                      checked={subOn}
                      onChange={next => toggleSubscribed(src.id, next)}
                      ariaLabel={`${src.name} 구독`}
                    />
                    {!guest && (
                      <SwitchToggle
                        size="sm"
                        checked={!noBg && subOn && alerts.has(src.id)}
                        disabled={noBg || !subOn}
                        onChange={next => toggleAlert(src.id, next)}
                        ariaLabel={noBg ? `${src.name} 새 글 알림 (백그라운드 알림 제외)` : `${src.name} 새 글 알림`}
                      />
                    )}
                  </div>
                </div>
              );
            })}
          </section>
        );
      })}
    </SubScreen>
  );
};
