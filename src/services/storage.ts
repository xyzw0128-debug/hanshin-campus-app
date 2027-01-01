import { Preferences } from '@capacitor/preferences';
import { SecureStorage } from '@aparajita/capacitor-secure-storage';
import { UserConfig, AppStateData } from '../types';
import { migrateAlertCategories } from '../utils/schedule';

const CONFIG_KEY = 'hs_lms_config';
/** v1.x 화면 상태. 읽어서 옮긴 뒤 지우기만 한다 (readLegacyAppState) */
const STATE_KEY = 'hs_lms_state';

// 하드웨어 보안 스토리지(Android KeyStore / iOS Keychain) 전용 키
const SEC_KEY_PW = 'sec_user_pw';
// 예전 버전의 Gemini API 키 자리. Gemini 요약을 없앴으므로 읽지 않고, 남아 있으면 지우기만 한다
const SEC_KEY_LEGACY_GEMINI = 'sec_gemini_api_key';
const SEC_KEY_DISCORD = 'sec_discord_webhook_url';

export const DEFAULT_CONFIG: UserConfig = {
  userId: '',
  userPw: '',
  discordWebhookUrl: '',
  pushNotificationsEnabled: true,
  ddayReminderEnabled: true,
  threeHourReminderEnabled: true,
  syncIntervalMinutes: 30,
  autoLogin: true,
  rememberId: true,
  backgroundSyncEnabled: true,
  newAssignmentAlert: true,
  newNoticeAlert: true,
  themeMode: 'system',
  hideGrades: true,
  protectPcSession: true,
};

export const DEFAULT_STATE: AppStateData = {
  lastSyncTime: null,
  courses: [],
  assignments: [],
  lectures: [],
  notices: [],
  seenItemKeys: [],
  sentReminders: {},
};

export async function loadConfig(): Promise<UserConfig> {
  try {
    const { value } = await Preferences.get({ key: CONFIG_KEY });
    const parsed = value ? JSON.parse(value) : {};
    // 예전 기기에 남은 Gemini 필드(geminiApiKey·useGeminiSummary)는 버린다
    const hadLegacyGemini = parsed && ('geminiApiKey' in parsed || 'useGeminiSummary' in parsed);
    if (hadLegacyGemini) {
      delete parsed.geminiApiKey;
      delete parsed.useGeminiSummary;
    }
    const raw: UserConfig = { ...DEFAULT_CONFIG, ...parsed };

    // 1. Android KeyStore 기반 하드웨어 보안 스토리지에서 민감 정보 병렬 로드
    let userPw = '';
    let discordWebhookUrl = '';

    try {
      const [pwData, discordData] = await Promise.all([
        SecureStorage.get(SEC_KEY_PW),
        SecureStorage.get(SEC_KEY_DISCORD),
      ]);
      if (typeof pwData === 'string') userPw = pwData;
      if (typeof discordData === 'string') discordWebhookUrl = discordData;
    } catch (e) {
      console.warn('SecureStorage read exception', e);
    }

    // 2. 레거시 마이그레이션: 만약 SecureStorage에 없고 이전 Preferences에 남아있던 경우 이관
    let needReSave = hadLegacyGemini;
    // 학교 일정 카테고리를 8개에서 5개로 합침 (v2.0.1): 켜 둔 알림을 합쳐진 카테고리로 옮김
    const categories = migrateAlertCategories(raw.scheduleAlertCategories);
    if (categories !== raw.scheduleAlertCategories) {
      raw.scheduleAlertCategories = categories;
      needReSave = true;
    }
    if (!userPw && raw.userPw) {
      userPw = raw.userPw.startsWith('enc:') ? '' : raw.userPw;
      if (userPw) {
        await SecureStorage.set(SEC_KEY_PW, userPw);
      }
      needReSave = true;
    }
    if (!discordWebhookUrl && raw.discordWebhookUrl) {
      discordWebhookUrl = raw.discordWebhookUrl.startsWith('enc:') ? '' : raw.discordWebhookUrl;
      if (discordWebhookUrl) {
        await SecureStorage.set(SEC_KEY_DISCORD, discordWebhookUrl);
      }
      needReSave = true;
    }

    if (hadLegacyGemini) {
      // 예전 Gemini 키가 보안 저장소에 남아 있으면 지운다 (실패해도 앱 동작과 무관)
      await SecureStorage.remove(SEC_KEY_LEGACY_GEMINI).catch(() => {});
    }

    if (needReSave) {
      await Preferences.set({
        key: CONFIG_KEY,
        value: JSON.stringify({
          ...raw,
          userPw: '',
          discordWebhookUrl: '',
        }),
      });
    }

    // SharedPreferences(CapacitorStorage.xml)에는 민감 데이터가 절대 저장되지 않음
    return {
      ...raw,
      userPw: userPw || '',
      discordWebhookUrl: discordWebhookUrl || '',
    };
  } catch (e) {
    console.error('Failed to load config', e);
    return DEFAULT_CONFIG;
  }
}

export async function saveConfig(config: UserConfig): Promise<void> {
  try {
    // 1. 비밀번호, Discord Webhook은 Android KeyStore 하드웨어 보안 스토리지에 병렬 격리 저장
    // autoLogin이 false인 경우 보안 스토리지에서 비밀번호 삭제 (자동 로그인 해제)
    const shouldSavePw = config.autoLogin !== false && !!config.userPw;
    await Promise.all([
      shouldSavePw ? SecureStorage.set(SEC_KEY_PW, config.userPw) : SecureStorage.remove(SEC_KEY_PW),
      config.discordWebhookUrl ? SecureStorage.set(SEC_KEY_DISCORD, config.discordWebhookUrl) : SecureStorage.remove(SEC_KEY_DISCORD),
    ]);

    // 2. 일반 SharedPreferences에는 비민감 설정만 저장 (민감 정보는 빈 문자열로 안전하게 처리)
    // rememberId가 false인 경우 아이디도 저장하지 않음 (단, 자동 로그인 사용 시 비밀번호만 남는 상태 방지를 위해 아이디 유지)
    const keepUserId = config.rememberId !== false || shouldSavePw;
    const sanitizedConfig: UserConfig = {
      ...config,
      userId: keepUserId ? config.userId : '',
      userPw: '',
      discordWebhookUrl: '',
    };

    await Preferences.set({
      key: CONFIG_KEY,
      value: JSON.stringify(sanitizedConfig),
    });
  } catch (e: any) {
    console.error('Failed to securely save config via KeyStore', e);
    throw new Error('보안 스토리지(KeyStore)에 계정 정보를 저장하는 중 오류가 발생했습니다: ' + (e.message || String(e)));
  }
}

export async function clearSecureStorage(): Promise<void> {
  try {
    await Promise.all([
      SecureStorage.remove(SEC_KEY_PW),
      SecureStorage.remove(SEC_KEY_LEGACY_GEMINI),
      SecureStorage.remove(SEC_KEY_DISCORD),
    ]);
  } catch (e) {
    console.warn('Failed to clear secure storage', e);
  }
}

/**
 * v1.x가 남긴 화면 상태(hs_lms_state). 2.0.0부터는 계정별 SQLite가 유일한 저장소라 새로 쓰지 않고,
 * 업데이트 뒤 한 번 DB로 옮기고 지운다(services/appStateDb migrateLegacyStateIfNeeded). 없거나 읽을 수 없으면 null.
 */
export async function readLegacyAppState(): Promise<AppStateData | null> {
  const { value } = await Preferences.get({ key: STATE_KEY });
  if (!value) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch (e) {
    console.error('Failed to parse legacy app state', e);
    return null;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  return { ...DEFAULT_STATE, ...(parsed as Partial<AppStateData>) };
}

export async function removeLegacyAppState(): Promise<void> {
  await Preferences.remove({ key: STATE_KEY });
}
