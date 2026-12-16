// 시험용 권한과 화면은 운영 빌드·ZIP·설치 검사에서 제외 여부를 확인한다.
export const E2E_ONLY_ENTRYPOINTS = ['pdf-check'];
export const E2E_TEST_HOST_PATTERNS = [
  'https://openlib.uos.ac.kr/*',
  'https://*.openlib.uos.ac.kr/*',
  'https://libproxy.univ.ac.kr/*',
  'https://lib.opaque-univ.ac.kr/*',
  'https://journal.example.org/*',
  // 허용 목록에는 기본으로 넣지 않는다. 뷰어를 허용한 경우를 보는 시나리오만 넣는다.
  'https://viewer.publisher.example/*',
];

// 하위 도메인과 와일드카드도 잡도록 상위 도메인까지 검사한다.
const testDomains = ['openlib.uos.ac.kr', 'univ.ac.kr', 'opaque-univ.ac.kr', 'example.org', 'publisher.example'];

export function testHostsIn(manifest: string) {
  return testDomains.filter((host) => manifest.includes(host));
}
