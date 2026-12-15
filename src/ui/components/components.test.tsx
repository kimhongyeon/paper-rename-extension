// 3.8(PLAN.md 9.5): 공용 컴포넌트와 저장소 훅.
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { storage } from 'wxt/utils/storage';
import { SourceBadge } from '../popup/parts';
import { Button } from './Button';
import { Chip } from './Chip';
import { Field } from './Field';
import { Tabs } from './Tabs';
import { useStorageItem } from '../hooks/use-storage-item';

afterEach(cleanup);

describe('Button', () => {
  it('기본은 type=button이고 눌리면 알린다, disabled면 알리지 않는다', async () => {
    const onClick = vi.fn();
    const { rerender } = render(<Button onClick={onClick}>복사</Button>);
    const button = screen.getByRole('button', { name: '복사' });
    expect(button.getAttribute('type')).toBe('button');
    await userEvent.click(button);
    expect(onClick).toHaveBeenCalledTimes(1);
    rerender(
      <Button onClick={onClick} disabled>
        복사
      </Button>,
    );
    await userEvent.click(screen.getByRole('button', { name: '복사' }));
    expect(onClick).toHaveBeenCalledTimes(1);
  });
  it('색은 의미 토큰 클래스만 쓴다', () => {
    render(<Button variant="primary">저장</Button>);
    expect(screen.getByRole('button').className).toMatch(/\bbg-primary\b/);
    expect(screen.getByRole('button').className).not.toMatch(/#[0-9a-f]{3,6}|\[/i);
  });
});

describe('Field', () => {
  it('이름표로 찾을 수 있고 도움말·오류가 연결된다', () => {
    render(<Field label="폴더" hint="{year}는 연도" error="너무 깁니다" defaultValue="논문" />);
    const input = screen.getByLabelText('폴더');
    expect((input as HTMLInputElement).value).toBe('논문');
    expect(input.getAttribute('aria-invalid')).toBe('true');
    const described = (input.getAttribute('aria-describedby') || '').split(' ');
    expect(described.map((id) => document.getElementById(id)?.textContent)).toEqual(['{year}는 연도', '너무 깁니다']);
    expect(screen.getByRole('alert').textContent).toBe('너무 깁니다');
  });

  it('도움말과 오류가 없으면 오류 속성 없이 사용자 클래스를 적용한다', () => {
    const { container } = render(<Field label="제목" className="custom-field" />);
    const input = screen.getByLabelText('제목');
    expect(input.hasAttribute('aria-invalid')).toBe(false);
    expect(input.hasAttribute('aria-describedby')).toBe(false);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(container.firstElementChild?.classList.contains('custom-field')).toBe(true);
  });
});

describe('Chip', () => {
  it('지우기 버튼은 이름이 있고 누르면 알린다', async () => {
    const onRemove = vi.fn();
    render(
      <Chip onRemove={onRemove} removeLabel="저자 지우기">
        저자
      </Chip>,
    );
    await userEvent.click(screen.getByRole('button', { name: '저자 지우기' }));
    expect(onRemove).toHaveBeenCalled();
  });
});

describe('Tabs', () => {
  function Example() {
    const [value, setValue] = useState('a');
    return (
      <Tabs
        label="설정"
        value={value}
        onChange={setValue}
        items={[
          { id: 'a', label: '프리셋', panel: <p>프리셋 내용</p> },
          { id: 'b', label: '사이트', panel: <p>사이트 내용</p> },
          { id: 'c', label: '일반', panel: <p>일반 내용</p> },
        ]}
      />
    );
  }
  it('누르면 바뀌고, 방향키·Home·End로 옮기며 선택한 탭만 Tab 순서에 든다', async () => {
    render(<Example />);
    expect(screen.getByRole('tabpanel').textContent).toBe('프리셋 내용');
    await userEvent.click(screen.getByRole('tab', { name: '사이트' }));
    expect(screen.getByRole('tabpanel').textContent).toBe('사이트 내용');
    await userEvent.keyboard('{ArrowRight}');
    expect(screen.getByRole('tab', { name: '일반' }).getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement?.textContent).toBe('일반');
    await userEvent.keyboard('{ArrowRight}');
    expect(screen.getByRole('tab', { name: '프리셋' }).getAttribute('aria-selected')).toBe('true');
    await userEvent.keyboard('{End}');
    expect(screen.getByRole('tabpanel').textContent).toBe('일반 내용');
    expect(screen.getAllByRole('tab').map((tab) => tab.tabIndex)).toEqual([-1, -1, 0]);
  });

  it('왼쪽 방향키는 처음과 끝을 순환하고 Home은 첫 탭으로 돌아간다', async () => {
    render(<Example />);
    await userEvent.click(screen.getByRole('tab', { name: '프리셋' }));
    await userEvent.keyboard('{ArrowLeft}');
    expect(screen.getByRole('tabpanel').textContent).toBe('일반 내용');
    await userEvent.keyboard('{ArrowLeft}');
    expect(screen.getByRole('tabpanel').textContent).toBe('사이트 내용');
    await userEvent.keyboard('{Home}');
    expect(screen.getByRole('tabpanel').textContent).toBe('프리셋 내용');
    await userEvent.keyboard('{Escape}');
    expect(screen.getByRole('tabpanel').textContent).toBe('프리셋 내용');
  });

  it('탭이 없으면 키를 눌러도 선택 변경이나 패널을 만들지 않는다', () => {
    const onChange = vi.fn();
    render(<Tabs label="빈 설정" value="missing" items={[]} onChange={onChange} />);
    fireEvent.keyDown(screen.getByRole('tablist'), { key: 'Home' });
    fireEvent.keyDown(screen.getByRole('tablist'), { key: 'End' });
    fireEvent.keyDown(screen.getByRole('tablist'), { key: 'ArrowRight' });
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.queryByRole('tabpanel')).toBeNull();
  });
});

describe('useStorageItem', () => {
  it('저장소 값을 읽고, 바꾸면 저장하며, 다른 곳에서 바뀌면 따라간다', async () => {
    const item = storage.defineItem<string>('sync:test-theme', { fallback: 'system' });
    await item.setValue('dark');
    const { result } = renderHook(() => useStorageItem(item));
    expect(result.current.value).toBe('system');
    await waitFor(() => expect(result.current.ready).toBe(true));
    expect(result.current.value).toBe('dark');
    await act(() => result.current.setValue('light'));
    expect(await item.getValue()).toBe('light');
    await act(async () => {
      await fakeBrowser.storage.sync.set({ 'test-theme': 'system' });
    });
    await waitFor(() => expect(result.current.value).toBe('system'));
  });
});

it('미등록 사이트의 출처 배지에 내부 식별자 대신 페이지를 표시한다', () => {
  render(<SourceBadge source="page" siteName="unknown" />);
  expect(screen.getByText('페이지')).toBeTruthy();
});
