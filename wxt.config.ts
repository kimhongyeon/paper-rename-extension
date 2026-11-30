import { defineConfig } from 'wxt';

// 1단계 값: 기존 두 확장 manifest의 합집합이다(동작 보존). 권한 축소는 2.10에서 한다.
export default defineConfig({
  srcDir: 'src',
  imports: false,
  manifest: {
    // 임시 이름. 원작자와 확정한다(PLAN.md 15절 D2).
    name: '논문·보고서 PDF 인용식 파일명',
    description: '학술 논문과 국가유산 보고서 PDF를 인용식 파일명으로 저장합니다.',
    permissions: ['downloads', 'storage', 'tabs', 'webNavigation'],
    host_permissions: ['https://*/*', 'http://*/*'],
    icons: {
      16: 'icons/icon-16.png',
      32: 'icons/icon-32.png',
      48: 'icons/icon-48.png',
      128: 'icons/icon-128.png',
    },
    action: {
      default_title: '논문·보고서 PDF 인용식 파일명',
      default_icon: {
        16: 'icons/icon-16.png',
        32: 'icons/icon-32.png',
        48: 'icons/icon-48.png',
        128: 'icons/icon-128.png',
      },
    },
  },
});
