// 장식용 선 아이콘. 버튼의 접근 가능한 이름은 옆의 텍스트에서 가져온다.
const paths = {
  general: 'M3 7h3m6 0h9M3 17h9m6 0h3M12 7a3 3 0 1 1-6 0 3 3 0 1 1 6 0 M18 17a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
  copy: 'M9 9h12v12H9z M15 6V3H3v12h3',
  check: 'M4 12l5 5L20 6',
  plus: 'M12 5v14M5 12h14',
};
export type IconName = keyof typeof paths;
export function Icon({ name, size = 17 }: { name: IconName; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      className="shrink-0"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={paths[name]} />
    </svg>
  );
}
