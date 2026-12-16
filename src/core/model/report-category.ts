// A filing distinction only. Both categories still use the report citation format.
export const REPORT_FILING_GUIDE =
  'Separate excavation reports from general reports before matching topics or locations. An excavation report documents archaeological digging, trial trenches or a named archaeological site alone. A place, a survey or a discussion of archaeology alone is insufficient. Never file one report category inside the other. Respect the supplied category.';

export function excavationTitle(...parts: unknown[]) {
  return parts.some(
    (part) =>
      typeof part === 'string' &&
      /발굴\s*(?:조사|보고)|시굴\s*(?:조사|보고)|수중\s*발굴|유적(?:\s*(?:조사|발굴|보고)|[\s\dⅠ-Ⅻ.,()·_『』「」-]*(?:\.pdf)?$)|\b(?:archaeological excavations?|excavation reports?|trial trenching|excavations? at)\b/i.test(
        part.normalize('NFC'),
      ),
  );
}
