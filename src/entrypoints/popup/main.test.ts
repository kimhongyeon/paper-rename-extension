import { expect, it, vi } from 'vitest';
import { t, uiLanguage } from '../../ui/i18n';
const createRoot = vi.fn(),
  render = vi.fn();
vi.mock('react-dom/client', () => ({ createRoot }));
it('문서 언어와 제목을 적용하고 루트에 렌더링한다', async () => {
  const root = document.createElement('div');
  root.id = 'root';
  document.body.append(root);
  createRoot.mockReturnValue({ render });
  await (
    await import('./main')
  ).mounted;
  expect(document.documentElement.lang).toBe(uiLanguage());
  expect(document.title).toBe(t('extName'));
  expect(createRoot).toHaveBeenCalledWith(root);
  expect(render).toHaveBeenCalledOnce();
  root.remove();
});
