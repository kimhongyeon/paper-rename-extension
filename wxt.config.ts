import { defineConfig } from 'wxt';
import { APP_DESCRIPTION, APP_NAME } from './src/core/config/app';

// 1단계 값: 기존 두 확장 manifest의 합집합이다(동작 보존). 권한 축소는 2.10에서 한다.
export default defineConfig({
  srcDir: 'src',
  imports: false,
  manifest: {
    name: APP_NAME,
    description: APP_DESCRIPTION,
    permissions: ['downloads', 'storage', 'tabs', 'webNavigation'],
    host_permissions: ['https://*/*', 'http://*/*'],
    icons: {
      16: 'icons/icon-16.png',
      32: 'icons/icon-32.png',
      48: 'icons/icon-48.png',
      128: 'icons/icon-128.png',
    },
    action: {
      default_title: APP_NAME,
      default_icon: {
        16: 'icons/icon-16.png',
        32: 'icons/icon-32.png',
        48: 'icons/icon-48.png',
        128: 'icons/icon-128.png',
      },
    },
  },
});
