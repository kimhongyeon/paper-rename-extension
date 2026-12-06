// 등록된 LLM 작업. 5.3: 서지 추출(평가용으로 정의, 화면과 자동 실행은 5.4). 5.5 어댑터 생성, 5.6 자연어 프리셋, 5.7 표기 정규화에서 더한다. 6.4: PDF 서지(pdf-bib)와 스캔본 첫 쪽 OCR(ocr-bib). 6.7: 주제 폴더 분류(classify-topic).
import { classifyTopic } from './classify-topic';
import { extractBib } from './extract-bib';
import { learnAdapter } from './learn-adapter';
import { nlPreset } from './nl-preset';
import { ocrBib, pdfBib } from './pdf-bib';
import type { LlmTask } from './task';

export const LLM_TASKS: readonly LlmTask[] = [extractBib, learnAdapter, nlPreset, pdfBib, ocrBib, classifyTopic];
