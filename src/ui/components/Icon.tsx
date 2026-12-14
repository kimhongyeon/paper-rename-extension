// 장식용 선 아이콘. 버튼과 탭의 접근 가능한 이름은 옆의 텍스트에서 가져온다.
const paths = {
  paper: 'M5 3h10l4 4v14H5z M14 3v5h5 M9 12h6 M9 16h5',
  report: 'M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5q-5-2-10 1v14',
  sites: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0 M2 12h20 M12 2q-8 10 0 20 8-10 0-20',
  presets: 'M3 4h18v16H3z M3 9h18 M9 9v11',
  general: 'M3 7h3m6 0h9M3 17h9m6 0h3M12 7a3 3 0 1 1-6 0 3 3 0 1 1 6 0 M18 17a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
  ai: 'M10 3Q11 12 19 13 11 14 10 22 9 14 2 13 9 12 10 3Z M19 2v6 M16 5h6',
  library: 'M2 6q0-2 2-2h5l3 3h8q2 0 2 2v9q0 2-2 2H4q-2 0-2-2z M2 10h20',
  copy: 'M9 9h12v12H9z M15 6V3H3v12h3',
  preview: 'M2 12Q12-3 22 12 12 27 2 12Z M15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
  check: 'M4 12l5 5L20 6',
  plus: 'M12 5v14M5 12h14',
  quote: 'M4 6h6v7l-4 5H4l3-6H4z M15 6h6v7l-4 5h-2l3-6h-3z',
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
