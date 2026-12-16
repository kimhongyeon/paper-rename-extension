import { browser } from 'wxt/browser';
import { createFolderStore } from '../library/folder-store';
import { inboxStore, ORGANIZER, OrganizerSettings } from '../library/organizer-config';
import { INBOX_STARTUP_ACCESS_KEY, recordStartupAccessOnce } from '../library/startup-access';

// Offer setup once per connected pair. Later revocations are handled when a download needs access.
const OFFERED = 'organizerPermissionOffer';
export function startFolderChecks() {
  const { local, session } = browser.storage;
  const checks = Promise.all([
    recordStartupAccessOnce(createFolderStore(), local, session),
    recordStartupAccessOnce(inboxStore(), local, session, Date.now(), INBOX_STARTUP_ACCESS_KEY),
  ]).catch(() => null);
  browser.runtime.onStartup.addListener(() => {
    void offer().catch(() => undefined);
  });
  async function offer() {
    const result = await checks;
    if (!result) return;
    const [root, inbox] = result;
    if (!root || root === 'skipped' || !inbox || inbox === 'skipped') return;
    if (root.access !== 'prompt' && inbox.access !== 'prompt') return;
    const data = await local.get([ORGANIZER, OFFERED]);
    const cfg = OrganizerSettings.safeParse(data[ORGANIZER]).data;
    const pair = root.pickedAt + '/' + inbox.pickedAt;
    if (cfg?.root !== root.pickedAt || cfg.inbox !== inbox.pickedAt || data[OFFERED] === pair) return;
    // Chrome's toolbar popup can grant session access silently. The persistent
    // restore prompt needs a normal tab with a permission request manager.
    await browser.tabs.create({ url: browser.runtime.getURL('/options.html#folder-access') });
    await local.set({ [OFFERED]: pair });
  }
}
