import js from '@eslint/js';
import prettier from 'eslint-config-prettier';
import globals from 'globals';
import tseslint from 'typescript-eslint';

// 페이지에서 온 문자열이 HTML로 해석되는 경로를 막는다(PLAN.md 1절 규칙 13).
const unsafeHtml = [
  { property: 'innerHTML', message: 'textContent 또는 DOM API를 쓴다.' },
  { property: 'outerHTML', message: 'DOM API를 쓴다.' },
  { property: 'insertAdjacentHTML', message: 'DOM API를 쓴다.' },
  { object: 'document', property: 'write', message: 'DOM API를 쓴다.' },
  { object: 'document', property: 'writeln', message: 'DOM API를 쓴다.' },
];

export default tseslint.config(
  { ignores: ['legacy-paper/', 'legacy-archreport/', '.output/', '.wxt/', 'node_modules/'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: {
      globals: { ...globals.browser, ...globals.webextensions, ...globals.node },
    },
    rules: {
      'no-restricted-properties': ['error', ...unsafeHtml],
      'no-empty': ['error', { allowEmptyCatch: false }],
      '@typescript-eslint/no-explicit-any': 'error',
    },
  },
  {
    // 1단계에서 그대로 옮긴 코드. 2~4단계에서 해소하며 줄여 간다.
    files: ['src/legacy/**'],
    rules: {
      'no-empty': 'warn',
      '@typescript-eslint/no-explicit-any': 'warn',
    },
  },
  prettier,
);
