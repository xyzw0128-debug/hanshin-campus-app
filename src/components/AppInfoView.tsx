import React, { useState } from 'react';
import pkg from '../../package.json';
import { getLaunchLogs } from '../utils/campusLauncher';
import {
  isDebugBuild,
  isDebugLogEnabled,
  setReportLogEnabled,
  getCombinedDebugLog,
  shareDebugLog,
  clearDebugLogs,
} from '../services/debugLog';
import { NavRow, RowText, SectionTitle, ToggleRow, sectionClass } from './settingsUi';
import { NoticeBanner } from './v2';
import { checkForUpdate, CURRENT_VERSION, ISSUES_PAGE, UpdateInfo } from '../services/updateCheck';
import { canUpdateInApp, runUpdateAction, useUpdateState } from '../services/appUpdate';
import { updateView } from '../utils/updateView';
import { openExternal } from '../services/appShell';
import { WHATS_NEW } from '../data/whatsNew';
import { unseenNotes } from '../utils/whatsNew';
import { WhatsNewSheet } from './WhatsNewSheet';

/** 배포 앱에서 버전을 이만큼 연속으로 누르면 숨김 메뉴(문제 신고용 로그)가 열림 */
const REVEAL_TAPS = 7;

const logButtonClass = 'flex-1 h-10 rounded-surface bg-bg dark:bg-surface-2 text-ink text-[13px] font-semibold';

/** 로그 보기 · 공유 · 지우기 */
const LogTools: React.FC = () => {
  const [logText, setLogText] = useState<string | null>(null);
  const refresh = async () => setLogText(await getCombinedDebugLog());

  return (
    <div className="px-4 py-3">
      <div className="flex gap-1.5">
        <button
          onClick={() => (logText === null ? refresh() : setLogText(null))}
          className={logButtonClass}
        >
          {logText === null ? '보기' : '닫기'}
        </button>
        <button
          onClick={async () => {
            try {
              const result = await shareDebugLog();
              if (result === 'copied') alert('공유를 지원하지 않아 로그를 클립보드에 복사했습니다.');
            } catch (e: any) {
              alert('로그 공유 실패: ' + (e?.message || String(e)));
            }
          }}
          className={`${logButtonClass} !bg-accent-soft !text-accent-ink`}
        >
          공유
        </button>
        <button
          onClick={async () => {
            if (!confirm('수집된 로그를 모두 지울까요?')) return;
            await clearDebugLogs();
            if (logText !== null) await refresh();
          }}
          className={logButtonClass}
        >
          지우기
        </button>
      </div>
      {logText !== null && (
        <div className="mt-2">
          <button type="button" onClick={refresh} className="h-9 text-[12px] font-semibold text-accent-ink">
            새로고침
          </button>
          <pre className="max-h-96 overflow-auto p-2 bg-bg dark:bg-surface-2 text-ink rounded-[8px] text-[9px] leading-snug whitespace-pre-wrap break-all">
            {logText}
          </pre>
        </div>
      )}
    </div>
  );
};

/** 업데이트 확인 (누를 때마다 GitHub 최신 릴리스를 새로 확인). 새 버전을 찾으면 홈 안내와 같은 상태·버튼으로 바뀜 */
const UpdateRow: React.FC = () => {
  const [status, setStatus] = useState<'idle' | 'checking' | 'latest' | 'error'>('idle');
  const [update, setUpdate] = useState<UpdateInfo | null>(null);
  const updateState = useUpdateState();

  const check = async () => {
    setStatus('checking');
    try {
      const info = await checkForUpdate({ force: true });
      setUpdate(info);
      setStatus(info ? 'idle' : 'latest');
    } catch {
      setStatus('error');
    }
  };

  if (update) {
    const { title, body, action, pageLink } = updateView(update.version, CURRENT_VERSION, updateState, canUpdateInApp(update));
    return (
      <>
        {action ? (
          <NavRow
            title={title}
            description={body}
            value={action.label}
            external={action.kind === 'page'}
            onClick={() => runUpdateAction(action.kind, update)}
          />
        ) : (
          <div role="status" className="min-h-[56px] flex items-center px-4 py-2.5">
            <RowText title={title} description={body} />
          </div>
        )}
        {pageLink && <NavRow title={pageLink} external onClick={() => openExternal(update.url)} />}
      </>
    );
  }
  const value = status === 'checking'
    ? '확인 중…'
    : status === 'latest'
    ? '최신 버전이에요'
    : status === 'error'
    ? '확인 실패 (다시 시도)'
    : '';
  return <NavRow title="업데이트 확인" description="GitHub 릴리스에서 새 버전을 찾아요" value={value} onClick={check} />;
};

/** 버전 · 업데이트 확인 · 문의 · 라이선스 (앱 정보 화면과 로그인 전 설정이 같이 씀) */
export const AppVersionGroup: React.FC<{ onVersionTap?: () => void; children?: React.ReactNode }> = ({ onVersionTap, children }) => (
  <div className={sectionClass}>
    <div className="min-h-[56px] flex items-center px-4 select-none" onClick={onVersionTap}>
      <RowText title="버전" />
      <span className="text-[13px] font-semibold text-ink-2">
        v{pkg.version}
        {isDebugBuild() ? ' 디버그' : ''}
      </span>
    </div>
    <UpdateRow />
    {children}
  </div>
);

export const AppInfoView: React.FC<{ onOpenLicenses: () => void }> = ({ onOpenLicenses }) => {
  const debugBuild = isDebugBuild();
  const [reportOn, setReportOn] = useState(isDebugLogEnabled());
  // 배포 앱: 로그를 켜 둔 상태면 바로 보이고, 아니면 버전을 7번 눌러야 보임
  const [revealed, setRevealed] = useState(isDebugLogEnabled());
  const [taps, setTaps] = useState(0);
  const [notesOpen, setNotesOpen] = useState(false);
  const notes = unseenNotes('0', true, CURRENT_VERSION, WHATS_NEW);

  const onVersionTap = () => {
    if (debugBuild || revealed) return;
    const next = taps + 1;
    setTaps(next);
    if (next >= REVEAL_TAPS) setRevealed(true);
  };

  return (
    <div className="pt-1.5">
      <AppVersionGroup onVersionTap={onVersionTap}>
        {notes.length > 0 && <NavRow title="바뀐 점" onClick={() => setNotesOpen(true)} />}
        <NavRow title="문의와 오류 제보" external onClick={() => openExternal(ISSUES_PAGE)} />
        <NavRow title="오픈소스 라이선스" onClick={onOpenLicenses} />
      </AppVersionGroup>
      <WhatsNewSheet notes={notesOpen ? notes : null} onClose={() => setNotesOpen(false)} />

      <NoticeBanner icon="info">
        <b className="text-ink font-semibold">학교 공식 앱이 아니에요</b> · 학생이 만든 앱이에요. 학교 사이트의 정보를 대신 불러와 보여
        줘요. 중요한 내용은 학교 사이트에서 꼭 확인해 주세요.
      </NoticeBanner>

      <SectionTitle>개인정보</SectionTitle>
      <div className={sectionClass}>
        {[
          ['아이디와 비밀번호', '이 휴대폰에만 암호화해서 저장하고, 학교 서버(sso2·lms·hsctis.hs.ac.kr) 로그인에만 써요'],
          ['과제, 공지, 성적', '휴대폰에만 저장하고 다른 곳으로 보내지 않아요'],
          ['새 버전 확인', 'GitHub에 접속하지만 개인정보는 보내지 않아요'],
          ...(debugBuild ? [['디버그 빌드', '디스코드 알림을 켜면 공지 제목이 디스코드로 전송돼요']] : []),
          ['로그아웃하면', '저장한 비밀번호와 화면 데이터를 지워요'],
        ].map(([t, d]) => (
          <div key={t} className="flex px-4 py-3">
            <RowText title={t} description={d} />
          </div>
        ))}
      </div>

      {/* 디버그 빌드: 개발용 로그 (항상 기록) */}
      {debugBuild && (
        <div className={`${sectionClass} mt-5`}>
          <div className="px-4 py-3 flex">
            <RowText title="디버그 로그" description="비밀번호·쿠키는 가려져요" />
          </div>
          <LogTools />
          <button
            onClick={async () => {
              const logs = getLaunchLogs();
              if (logs.length === 0) {
                alert('수집된 퀵허브 로그가 없습니다.\n퀵허브 버튼을 사용한 후 다시 시도해주세요.');
                return;
              }
              const text = JSON.stringify(logs, null, 2);
              try {
                await navigator.clipboard.writeText(text);
                alert(`퀵허브 로그 ${logs.length}건이 클립보드에 복사되었습니다.`);
              } catch {
                prompt('아래 로그를 복사하세요:', text);
              }
            }}
            className="w-full h-12 px-4 text-[13px] font-semibold text-accent-ink"
          >
            캠퍼스 퀵허브 성능 로그 복사 ({getLaunchLogs().length}건)
          </button>
        </div>
      )}

      {/* 배포 앱: 숨김 메뉴 "문제 신고용 로그" (기본 꺼짐) */}
      {!debugBuild && revealed && (
        <div className={`${sectionClass} mt-5`}>
          <ToggleRow
            title="문제 신고용 로그"
            description="문제가 생겼을 때만 켜 주세요. 다시 겪은 뒤 공유로 보내 주시면 돼요. 비밀번호·쿠키는 가려져요."
            checked={reportOn}
            onChange={async v => setReportOn(await setReportLogEnabled(v))}
          />
          <LogTools />
        </div>
      )}
    </div>
  );
};
