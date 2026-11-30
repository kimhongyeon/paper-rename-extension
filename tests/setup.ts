import { beforeEach } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { installFakeExtras } from './helpers/fake-extras';

beforeEach(() => {
  fakeBrowser.reset();
  installFakeExtras();
});
