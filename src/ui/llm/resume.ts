import { browser } from 'wxt/browser';
import { RESUME_SIGNAL, type ManualRequest } from '../../core/background/model-resume';

export async function signalResume(action: 'start' | 'ready' | 'cancel', job?: ManualRequest) {
  try {
    await browser.storage.session.set({ [RESUME_SIGNAL]: { action, job, nonce: crypto.randomUUID() } });
  } catch {
    // 닫힌 화면의 완료 알림은 알람이 대신한다.
  }
}
