// B9(PLAN.md 8절): 옛 기본 템플릿은 한 번만 새 기본값으로 바꾼다. 그 뒤 사용자가 같은 순서를 고르면 지킨다.
import { describe, expect, it } from 'vitest';
import * as filename from '../../../tests/helpers/paper-filename-adapter';

const f = (value: string) => ({ kind: 'field', value });
const sep = (value: string) => ({ kind: 'separator', value });
const OLD = [
  f('authors'),
  sep('commaSpace'),
  f('title'),
  sep('commaSpace'),
  f('journal'),
  sep('space'),
  f('volumeIssue'),
  sep('commaSpace'),
  f('publisher'),
  sep('commaSpace'),
  f('year'),
  sep('commaSpace'),
  f('pages'),
];

describe('safeSettings template migration', () => {
  it('표식 없이 저장된 옛 기본 템플릿은 새 기본값으로 바꾸고 표식을 단다', () => {
    const settings = filename.safeSettings({ template: OLD }) as { template: unknown; templateVersion: number };
    expect(settings.template).toEqual(filename.DEFAULT_TEMPLATE);
    expect(settings.templateVersion).toBe(2);
  });
  it('표식이 있으면 같은 순서라도 사용자가 고른 것으로 보고 그대로 둔다', () => {
    const settings = filename.safeSettings({ template: OLD, templateVersion: 2 }) as { template: unknown };
    expect(settings.template).toEqual(OLD);
  });
  it('저장한 설정을 다시 읽어도 바뀌지 않는다(왕복)', () => {
    const first = filename.safeSettings({});
    const chosen = filename.safeSettings({ ...first, template: OLD });
    expect(filename.safeSettings(JSON.parse(JSON.stringify(chosen))).template).toEqual(OLD);
  });
});
