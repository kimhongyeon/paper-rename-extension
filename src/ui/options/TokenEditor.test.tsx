import { useState } from 'react';
import { cleanup, createEvent, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Token } from '../../core/format/template';
import { TokenEditor } from './TokenEditor';

afterEach(cleanup);

function setup(initial: Token[] = []) {
  const changed = vi.fn();
  function Harness() {
    const [tokens, setTokens] = useState(initial);
    return (
      <TokenEditor
        tokens={tokens}
        side="paper"
        onChange={(next) => {
          changed(next);
          setTokens(next);
        }}
      />
    );
  }
  render(<Harness />);
  return changed;
}

describe('인용 양식 항목 편집', () => {
  it('필드와 직접 쓴 글자를 추가하고 지운다', async () => {
    const changed = setup();
    await userEvent.click(screen.getByRole('button', { name: '제목 넣기' }));
    expect(changed).toHaveBeenLastCalledWith([{ kind: 'field', field: 'title' }]);
    await userEvent.type(screen.getByLabelText('직접 쓴 글자'), ' 학술총서 ');
    await userEvent.click(screen.getByRole('button', { name: '넣기' }));
    expect(changed).toHaveBeenLastCalledWith([
      { kind: 'field', field: 'title' },
      { kind: 'literal', text: '학술총서' },
    ]);
    await userEvent.click(
      within(screen.getByRole('region', { name: '고른 칩' })).getByRole('button', { name: '지우기' }),
    );
    expect(changed).toHaveBeenLastCalledWith([{ kind: 'field', field: 'title' }]);
  });

  it('고른 항목을 다시 누르면 옵션을 닫고 항목은 유지한다', async () => {
    const changed = setup([{ kind: 'field', field: 'title' }]);
    const chip = screen.getByRole('button', { name: '제목 (1번째)' });
    await userEvent.click(chip);
    expect(screen.getByRole('region', { name: '고른 칩' })).toBeTruthy();
    await userEvent.click(chip);
    expect(screen.queryByRole('region', { name: '고른 칩' })).toBeNull();
    expect(screen.getByRole('button', { name: '제목 (1번째)' })).toBeTruthy();
    expect(changed).not.toHaveBeenCalled();
  });

  it('보고서 양식은 보고서 항목을 팔레트 앞에 보여 준다', () => {
    render(<TokenEditor tokens={[]} side="report" onChange={vi.fn()} />);
    const buttons = screen.getAllByRole('button');
    expect(buttons.indexOf(screen.getByRole('button', { name: '허가번호 넣기' }))).toBeLessThan(
      buttons.indexOf(screen.getByRole('button', { name: '저자 넣기' })),
    );
  });

  it('키보드로 순서를 바꾸고 항목을 삭제한다', () => {
    const changed = setup([
      { kind: 'field', field: 'title' },
      { kind: 'field', field: 'year' },
    ]);
    const title = screen.getByRole('button', { name: '제목 (1번째)' });
    fireEvent.keyDown(title, { key: 'ArrowRight', altKey: true });
    expect(changed).toHaveBeenLastCalledWith([
      { kind: 'field', field: 'year' },
      { kind: 'field', field: 'title' },
    ]);
    fireEvent.keyDown(screen.getByRole('button', { name: '제목 (2번째)' }), { key: 'Delete' });
    expect(changed).toHaveBeenLastCalledWith([{ kind: 'field', field: 'year' }]);
  });

  it('목록이 가득 차면 추가하지 않고, 키보드 이동도 양 끝을 넘지 않는다', async () => {
    const initial: Token[] = Array.from({ length: 40 }, () => ({ kind: 'field', field: 'title' }));
    const changed = setup(initial);
    await userEvent.click(screen.getByRole('button', { name: '연도 넣기' }));
    expect(changed).not.toHaveBeenCalled();
    fireEvent.keyDown(screen.getByRole('button', { name: '제목 (1번째)' }), { key: 'ArrowLeft', altKey: true });
    fireEvent.keyDown(screen.getByRole('button', { name: '제목 (40번째)' }), { key: 'ArrowRight', altKey: true });
    expect(changed).not.toHaveBeenCalled();
  });

  it('저자 표시 옵션은 범위를 지키고 기본값으로 되돌릴 수 있다', async () => {
    const changed = setup([{ kind: 'field', field: 'authors' }]);
    await userEvent.click(screen.getByRole('button', { name: '저자 (1번째)' }));
    fireEvent.change(screen.getByLabelText('저자 수 상한'), { target: { value: '100' } });
    expect(changed).toHaveBeenLastCalledWith([{ kind: 'field', field: 'authors', options: { maxAuthors: 50 } }]);
    fireEvent.change(screen.getByLabelText('이름'), { target: { value: 'family' } });
    expect(changed).toHaveBeenLastCalledWith([
      { kind: 'field', field: 'authors', options: { maxAuthors: 50, authorForm: 'family' } },
    ]);
    fireEvent.change(screen.getByLabelText('저자 사이'), { target: { value: ' & ' } });
    expect(changed).toHaveBeenLastCalledWith([
      { kind: 'field', field: 'authors', options: { maxAuthors: 50, authorForm: 'family', joiner: ' & ' } },
    ]);
    fireEvent.change(screen.getByLabelText('저자 수 상한'), { target: { value: '' } });
    fireEvent.change(screen.getByLabelText('이름'), { target: { value: 'full' } });
    fireEvent.change(screen.getByLabelText('저자 사이'), { target: { value: '' } });
    expect(changed).toHaveBeenLastCalledWith([{ kind: 'field', field: 'authors' }]);
  });

  it('선택한 제목의 글자 수와 괄호를 조정하고 버튼으로 이동한다', async () => {
    const changed = setup([
      { kind: 'field', field: 'year' },
      { kind: 'field', field: 'title' },
    ]);
    await userEvent.click(screen.getByRole('button', { name: '제목 (2번째)' }));
    fireEvent.change(screen.getByLabelText('글자 수 상한'), { target: { value: '800' } });
    expect(changed).toHaveBeenLastCalledWith([
      { kind: 'field', field: 'year' },
      { kind: 'field', field: 'title', options: { truncate: 500 } },
    ]);
    fireEvent.change(screen.getByLabelText('괄호'), { target: { value: 'parens' } });
    await userEvent.click(screen.getByRole('button', { name: '앞으로 옮기기' }));
    expect(changed).toHaveBeenLastCalledWith([
      { kind: 'field', field: 'title', options: { truncate: 500, wrap: 'parens' } },
      { kind: 'field', field: 'year' },
    ]);
    const count = changed.mock.calls.length;
    await userEvent.click(screen.getByRole('button', { name: '앞으로 옮기기' }));
    expect(changed).toHaveBeenCalledTimes(count);
  });

  it('괄호를 기본값으로 돌리면 별도 괄호 옵션을 제거한다', async () => {
    const changed = setup([{ kind: 'field', field: 'title', options: { wrap: 'parens' } }]);
    await userEvent.click(screen.getByRole('button', { name: '(제목) (1번째)' }));
    fireEvent.change(screen.getByLabelText('괄호'), { target: { value: 'default' } });
    expect(changed).toHaveBeenLastCalledWith([{ kind: 'field', field: 'title' }]);
  });

  it('구분자와 직접 쓴 글자의 값을 각각 편집한다', async () => {
    const changed = setup([
      { kind: 'text', text: ', ' },
      { kind: 'literal', text: '총서' },
    ]);
    await userEvent.click(screen.getByRole('button', { name: /1번째/ }));
    fireEvent.change(screen.getByLabelText('글자'), { target: { value: ' / ' } });
    expect(changed).toHaveBeenLastCalledWith([
      { kind: 'text', text: ' / ' },
      { kind: 'literal', text: '총서' },
    ]);
    await userEvent.click(screen.getByRole('button', { name: /총서.*2번째/ }));
    fireEvent.change(screen.getByLabelText('글자'), { target: { value: '연구총서' } });
    expect(changed).toHaveBeenLastCalledWith([
      { kind: 'text', text: ' / ' },
      { kind: 'literal', text: '연구총서' },
    ]);
  });

  it('선택한 묶음에 필드를 추가하고 앞뒤 글자를 수정한다', async () => {
    const changed = setup([{ kind: 'group', prefix: '(', suffix: ')', tokens: [] }]);
    await userEvent.click(screen.getByRole('button', { name: '(…) (1번째)' }));
    fireEvent.change(screen.getByLabelText('앞'), { target: { value: '[' } });
    fireEvent.change(screen.getByLabelText('뒤'), { target: { value: ']' } });
    await userEvent.click(screen.getByRole('button', { name: '연도 넣기' }));
    expect(changed).toHaveBeenLastCalledWith([
      { kind: 'group', prefix: '[', suffix: ']', tokens: [{ kind: 'field', field: 'year' }] },
    ]);
  });

  it('빈 묶음 안내 문구 위에 끌어 놓아도 묶음 안에 항목을 넣는다', () => {
    const changed = setup([{ kind: 'group', prefix: '(', suffix: ')', tokens: [] }]);
    const palette = screen.getByRole('button', { name: '연도 넣기' });
    const placeholder = screen.getByText('묶음이 비었습니다');
    const dataTransfer = { effectAllowed: '', setData: vi.fn() };
    fireEvent.dragStart(palette, { dataTransfer });
    fireEvent.dragOver(placeholder, { dataTransfer });
    fireEvent.drop(placeholder, { dataTransfer });
    expect(changed).toHaveBeenLastCalledWith([
      { kind: 'group', prefix: '(', suffix: ')', tokens: [{ kind: 'field', field: 'year' }] },
    ]);
  });

  it('앞뒤 글자가 없는 묶음은 빈 칸으로 표시하고 수정할 수 있다', async () => {
    const changed = setup([{ kind: 'group', tokens: [{ kind: 'field', field: 'year' }] }]);
    await userEvent.click(screen.getByRole('button', { name: '… (1번째)' }));
    expect((screen.getByLabelText('앞') as HTMLInputElement).value).toBe('');
    expect((screen.getByLabelText('뒤') as HTMLInputElement).value).toBe('');
    fireEvent.change(screen.getByLabelText('앞'), { target: { value: '[' } });
    expect(changed).toHaveBeenLastCalledWith([
      { kind: 'group', prefix: '[', tokens: [{ kind: 'field', field: 'year' }] },
    ]);
  });

  it('내부에서 끈 필드는 위치를 바꾸고 외부에서 끈 내용은 무시한다', () => {
    const changed = setup([
      { kind: 'field', field: 'title' },
      { kind: 'field', field: 'year' },
    ]);
    const title = screen.getByRole('button', { name: '제목 (1번째)' }).parentElement!;
    const year = screen.getByRole('button', { name: '연도 (2번째)' }).parentElement!;
    const dataTransfer = { effectAllowed: '', setData: vi.fn() };
    fireEvent.dragOver(year, { dataTransfer, clientX: 10 });
    fireEvent.drop(year, { dataTransfer });
    expect(changed).not.toHaveBeenCalled();
    fireEvent.dragStart(title, { dataTransfer });
    const list = year.parentElement!.parentElement!;
    fireEvent.dragOver(list, { dataTransfer });
    fireEvent.drop(list, { dataTransfer });
    expect(changed).toHaveBeenLastCalledWith([
      { kind: 'field', field: 'year' },
      { kind: 'field', field: 'title' },
    ]);
  });

  it('팔레트에서 끈 새 항목을 지정한 칩 앞에 삽입한다', () => {
    const changed = setup([{ kind: 'field', field: 'title' }]);
    const palette = screen.getByRole('button', { name: '연도 넣기' });
    const title = screen.getByRole('button', { name: '제목 (1번째)' }).parentElement!;
    const dataTransfer = { effectAllowed: '', setData: vi.fn() };
    fireEvent.dragStart(palette, { dataTransfer });
    fireEvent.dragOver(title, { dataTransfer, clientX: 10 });
    fireEvent.drop(title, { dataTransfer });
    expect(changed).toHaveBeenLastCalledWith([
      { kind: 'field', field: 'year' },
      { kind: 'field', field: 'title' },
    ]);
  });

  it('팔레트 항목을 칩의 오른쪽에 놓으면 뒤에 삽입한다', () => {
    const changed = setup([{ kind: 'field', field: 'title' }]);
    const palette = screen.getByRole('button', { name: '연도 넣기' });
    const title = screen.getByRole('button', { name: '제목 (1번째)' }).parentElement!;
    vi.spyOn(title, 'getBoundingClientRect').mockReturnValue({ left: 0, width: 100 } as DOMRect);
    const dataTransfer = { effectAllowed: '', setData: vi.fn() };
    fireEvent.dragStart(palette, { dataTransfer });
    const dragOver = createEvent.dragOver(title, { dataTransfer });
    Object.defineProperty(dragOver, 'clientX', { value: 90 });
    fireEvent(title, dragOver);
    fireEvent.drop(title, { dataTransfer });
    expect(changed).toHaveBeenLastCalledWith([
      { kind: 'field', field: 'title' },
      { kind: 'field', field: 'year' },
    ]);
  });

  it('묶음 안의 칩을 선택한 상태에서 새 묶음을 넣으면 바깥에 추가한다', async () => {
    const changed = setup([{ kind: 'group', prefix: '(', suffix: ')', tokens: [{ kind: 'field', field: 'year' }] }]);
    await userEvent.click(screen.getByRole('button', { name: /연도.*묶음.*1번째/ }));
    await userEvent.click(screen.getByRole('button', { name: '( 묶음 ) 넣기' }));
    expect(changed).toHaveBeenLastCalledWith([
      { kind: 'group', prefix: '(', suffix: ')', tokens: [{ kind: 'field', field: 'year' }] },
      { kind: 'group', prefix: '(', suffix: ')', tokens: [] },
    ]);
  });
});
