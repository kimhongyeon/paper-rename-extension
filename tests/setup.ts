import { beforeEach } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { setAllowedSites } from '../src/core/sites/site-policy';
import { installFakeExtras } from '../src/testing/fake-extras';
import { installFakeI18n } from './helpers/fake-i18n';

beforeEach(() => {
  fakeBrowser.reset();
  installFakeExtras();
  installFakeI18n();
  // 사이트 판정 모듈의 허용 목록은 모듈 상태라 테스트 사이에 새지 않게 비운다.
  setAllowedSites([]);
});
