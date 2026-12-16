import { expect, it, vi } from 'vitest';
import { render, fireEvent } from '@testing-library/react';
import { Chip } from './Chip';
import { t } from '../i18n';
it('끌기 표시가 없는 칩의 기본 삭제 안내와 동작을 제공한다', () => {
  const remove = vi.fn();
  const view = render(<Chip onRemove={remove}>제목</Chip>);
  expect(view.getByText('제목').classList.contains('cursor-grab')).toBe(false);
  fireEvent.click(view.getByRole('button', { name: t('common.remove') }));
  expect(remove).toHaveBeenCalledOnce();
  view.rerender(<Chip draggable>제목</Chip>);
  expect(view.getByText('제목').classList.contains('cursor-grab')).toBe(true);
  view.unmount();
});
