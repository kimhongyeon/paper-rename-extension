// 4.12: 테스트의 browser.i18n.getMessage. src/locales/<언어>.yml을 @wxt-dev/i18n의 빌드 코드로 크롬 메시지 모양(점 → 밑줄)으로 바꿔
// 읽는다(실제 빌드와 같은 변환). 이름 있는 치환({name})은 i18n.t가 getMessage 뒤에 하므로 여기서는 하지 않는다.
// 기본은 ko(기존 화면 테스트의 한국어 문구가 그대로 맞는다). useUiLanguage('en')으로 바꾼다.
import fs from 'node:fs';
import { generateChromeMessages, parseMessagesText } from '@wxt-dev/i18n/build';
import { fakeBrowser } from 'wxt/testing/fake-browser';

type Messages = Record<string, { message: string }>;
const cache = new Map<string, Messages>();

export function chromeMessages(language: 'ko' | 'en'): Messages {
  if (!cache.has(language)) {
    const text = fs.readFileSync(`src/locales/${language}.yml`, 'utf8');
    cache.set(language, generateChromeMessages(parseMessagesText(text, 'YAML')) as Messages);
  }
  return cache.get(language) as Messages;
}

let current: 'ko' | 'en' = 'ko';

export function useUiLanguage(language: 'ko' | 'en'): void {
  current = language;
}

export function installFakeI18n(): void {
  current = 'ko';
  const i18n = fakeBrowser.i18n as unknown as Record<string, unknown>;
  i18n.getMessage = (key: string) => chromeMessages(current)[key]?.message ?? '';
  i18n.getUILanguage = () => current;
}
