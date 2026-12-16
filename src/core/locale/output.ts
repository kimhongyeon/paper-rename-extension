// 출력 서식 로케일 (PLAN.md 10.2, 4.4). 파일명·인용문을 그릴 때 언어마다 다른 글자를 정한다.
// 템플릿의 locale로 고른다. 페이지 글의 언어(추출 규칙, core/extract/text-rules)와는 따로다:
// 한국어 프리셋으로 영어 논문을 받으면 "외 N명"·"쪽"으로 쓰고, 영어 프리셋으로 한국어 논문을 받으면 "et al."·"pp."로 쓴다.
import type { ItemType } from '../model/bib-item';
import { enOutput } from './en/output';
import { koOutput } from './ko/output';

export type OutputLocaleId = 'ko' | 'en';

export type Wrap = 'none' | 'single-corner' | 'double-corner' | 'angle' | 'double-angle' | 'quotes' | 'parens';

export interface OutputLocale {
  id: OutputLocaleId;
  /** maxAuthors를 넘을 때: 첫 저자와 전체 저자 수로 */
  authorOverflow(first: string, total: number): string;
  /** 템플릿에 joiner가 없을 때의 저자 구분자 */
  authorJoiner: string;
  /** 쪽 범위("15-42" 또는 "15")를 읽는 글로 */
  pages(page: string): string;
  /** 권·호(정리된 글자, 빈 문자열일 수 있다) */
  volumeIssue(volume: string, issue: string): string;
  /** 템플릿 결과·제목·원래 파일명이 다 비었을 때의 이름 */
  defaultName(type: ItemType): string;
  /** 템플릿에 wrap이 없을 때 제목의 괄호 */
  titleWrap(type: ItemType): Wrap;
  /** 템플릿에 wrap이 없을 때 학술지의 괄호 */
  journalWrap: Wrap;
}

export function outputLocale(id: OutputLocaleId | undefined): OutputLocale {
  return id === 'en' ? enOutput : koOutput;
}
