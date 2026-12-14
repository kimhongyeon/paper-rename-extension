import { expect, it } from 'vitest';
import { thesisResourceId } from '../../../src/core/download/riss-viewer';

it('참고문헌이나 다른 식별자 대신 상세의 유일한 UCI에서 앞자리 0을 보존한다', () => {
  const row = '<li class="on"><span class="strong">UCI식별코드</span><div><p>I804:11035-000000033819</p></div></li>';
  const doc = new DOMParser().parseFromString('<p>I804:11035-000000033818</p><ul>' + row + '</ul>', 'text/html');
  expect(thesisResourceId(doc)).toBe('000000033819');
  doc.querySelector('ul')!.append(doc.querySelector('li')!.cloneNode(true));
  expect(thesisResourceId(doc)).toBeUndefined();
});
