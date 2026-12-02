import js from '@eslint/js';
import prettier from 'eslint-config-prettier';
import reactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';
import tseslint from 'typescript-eslint';

// 페이지에서 온 문자열이 HTML로 해석되는 경로를 막는다(PLAN.md 1절 규칙 13).
// 이름이 _로 시작하는 변수·인자·catch 변수는 일부러 쓰지 않는 것이다.
const unusedVarsOptions = {
  argsIgnorePattern: '^_',
  varsIgnorePattern: '^_',
  caughtErrorsIgnorePattern: '^_',
  destructuredArrayIgnorePattern: '^_',
  ignoreRestSiblings: true,
};

const unsafeHtml = [
  { property: 'innerHTML', message: 'textContent 또는 DOM API를 쓴다.' },
  { property: 'outerHTML', message: 'DOM API를 쓴다.' },
  { property: 'insertAdjacentHTML', message: 'DOM API를 쓴다.' },
  { object: 'document', property: 'write', message: 'DOM API를 쓴다.' },
  { object: 'document', property: 'writeln', message: 'DOM API를 쓴다.' },
];

export default tseslint.config(
  { ignores: ['.output/', '.output-e2e/', '.wxt/', 'node_modules/'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  // 3.8(PLAN.md 9.5): 팝업·옵션 화면(React). 훅 규칙을 지킨다. dangerouslySetInnerHTML은 아래에서 막는다.
  {
    files: ['src/ui/**/*.{ts,tsx}', 'src/entrypoints/**/*.tsx', 'tests/**/*.tsx'],
    ...reactHooks.configs.flat.recommended,
  },
  {
    files: ['**/*.tsx'],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector: "JSXAttribute[name.name='dangerouslySetInnerHTML']",
          message: '페이지에서 온 글자를 HTML로 넣지 않는다.',
        },
      ],
    },
  },
  {
    languageOptions: {
      globals: { ...globals.browser, ...globals.webextensions, ...globals.node },
    },
    rules: {
      'no-restricted-properties': ['error', ...unsafeHtml],
      'no-empty': ['error', { allowEmptyCatch: false }],
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-unused-vars': ['error', unusedVarsOptions],
    },
  },
  {
    // 1단계에서 그대로 옮긴 코드. 2~4단계에서 해소하며 줄여 간다.
    // 코드를 고치지 않고 옮기는 것이 원칙이라 원본에 있던 문제는 경고로만 남긴다.
    // tests/helpers/legacy-site-rules: 4.6 전 legacy 사이트 판정을 그대로 얼려 둔 사본.
    files: [
      'src/legacy/**',
      'tests/legacy/**',
      'tests/helpers/legacy-site-rules.ts',
      'tests/helpers/legacy-report-rules.ts',
      'tests/helpers/legacy-scholar-rules.ts',
    ],
    rules: {
      'no-empty': 'warn',
      '@typescript-eslint/no-explicit-any': 'warn',
      '@typescript-eslint/no-unused-vars': ['warn', unusedVarsOptions],
      '@typescript-eslint/ban-ts-comment': ['error', { 'ts-nocheck': false }],
      'no-useless-escape': 'warn',
      'no-useless-assignment': 'warn',
      'no-regex-spaces': 'warn',
      'prefer-const': 'warn',
      // 파일명에서 제어 문자를 지우는 정규식이 의도적으로 쓴다.
      'no-control-regex': 'off',
    },
  },
  {
    // 2.19(2단계 완료 기준): 제품 코드에는 빈 catch를 두지 않는다. 비워 둘 때는 이유를 주석으로 적는다.
    files: ['src/legacy/**'],
    rules: {
      'no-empty': ['error', { allowEmptyCatch: false }],
    },
  },
  {
    // 실브라우저 e2e 하네스(CommonJS). 원본 tools/e2e에서 옮긴 코드라 원본 유래 문제는 경고로 둔다.
    files: ['e2e/**/*.cjs'],
    languageOptions: { sourceType: 'commonjs', globals: { ...globals.node } },
    rules: {
      '@typescript-eslint/no-require-imports': 'off',
      '@typescript-eslint/no-unused-vars': ['warn', unusedVarsOptions],
      'no-empty': 'warn',
      'no-redeclare': 'warn',
      '@typescript-eslint/no-unused-expressions': 'warn',
    },
  },
  prettier,
);
