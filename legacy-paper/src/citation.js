(function initCitationModule(global) {
  "use strict";

  function normalizeSpaces(value) {
    return String(value || "")
      .replace(/\s+/g, " ")
      .trim();
  }

  function stripPdfExtension(value) {
    return String(value || "").replace(/\.pdf$/i, "");
  }

  function compactPunctuation(value) {
    return normalizeSpaces(value)
      .replace(/\s+([,.)\]}])/g, "$1")
      .replace(/([([{])\s+/g, "$1")
      .replace(/(?:,\s*){2,}/g, ", ")
      .replace(/,\s*$/g, "")
      .replace(/^[,\s]+/g, "")
      .trim();
  }

  function asArray(value) {
    if (Array.isArray(value)) {
      return value.map(normalizeSpaces).filter(Boolean);
    }
    const text = normalizeSpaces(value);
    return text ? [text] : [];
  }

  const MAX_INLINE_AUTHORS = 5;

  const CHOSEONG_INITIALS = [
    /^[gkc]/i, /^[kg]/i, /^[nrl]/i, /^[dt]/i, /^[td]/i,
    /^[rln]/i, /^m/i, /^[bpv]/i, /^[pb]/i, /^s/i,
    /^s/i, /^[aeiouywlrh]/i, /^[jcz]/i, /^[jc]/i, /^[cj]/i,
    /^[kc]/i, /^t/i, /^[pf]/i, /^[hw]/i
  ];

  const KOREAN_ROMAN_SURNAME = /^(?:kim|gim|kym|lee|yi|ri|rhee|park|pak|bak|choi|choe|jung|jeong|chung|joung|kang|gang|cho|jo|yoon|yun|you|jang|chang|lim|im|yim|rim|han|oh|o|seo|suh|shin|sin|kwon|gwon|kwun|hwang|whang|ahn|an|song|ryu|yoo|yu|ryoo|hong|jeon|jun|chun|go|ko|koh|moon|mun|yang|ryang|son|sohn|bae|pae|baek|paek|paik|heo|hur|huh|uh|nam|sim|shim|no|noh|roh|ha|kwak|gwak|sung|seong|cha|joo|ju|woo|wu|koo|gu|ku|min|na|ra|ji|jee|chi|eom|um|uhm|chae|won|cheon|bang|pang|kong|gong|hyun|hyeon|ham|hahm|byun|byeon|pyun|yeom|yum|yeo|yuh|chu|chuh|do|doh|so|soh|seok|suk|seon|sun|seol|sul|ma|gil|kil|yeon|yon|wi|wie|pyo|myung|myeong|ki|gi|ban|pan|wang|keum|geum|ok|ohk|yuk|yook|in|maeng|je|jegal|namgung|hwangbo|seonu|dokgo|sagong)$/i;

  function matchesSyllableInitial(hangulChar, token) {
    if (!hangulChar || !token) return false;
    const code = hangulChar.charCodeAt(0);
    if (code < 0xac00 || code > 0xd7a3) return false;
    const choseong = Math.floor((code - 0xac00) / 588);
    const pattern = CHOSEONG_INITIALS[choseong];
    return Boolean(pattern && pattern.test(token));
  }

  // KCI 등 국내 DB가 동일 저자의 한글명과 로마자명을 함께 줄 때("이차원", "Lee ChaWon")만
  // 로마자 중복을 걷어내고, 실제 외국인 공동저자("김철수", "John Smith")는 그대로 유지한다.
  function isRomanizedDuplicate(koreanName, latinName) {
    if (!koreanName || !latinName || !/^[A-Za-z\s.,'-]+$/.test(latinName)) {
      return false;
    }
    const syllables = Array.from(String(koreanName).replace(/[^\uac00-\ud7a3]/g, ""));
    if (syllables.length < 2 || syllables.length > 4) {
      return false;
    }
    const words = String(latinName).replace(/[.,]/g, " ").trim().split(/\s+/).filter(Boolean);
    if (words.length < 2) {
      return false;
    }
    const subTokens = words
      .flatMap((word) => word.replace(/([a-z])([A-Z])/g, "$1 $2").split(/[-'\s]+/))
      .filter(Boolean);

    if (subTokens.length === syllables.length) {
      const easternMatch = syllables.every((ch, idx) => matchesSyllableInitial(ch, subTokens[idx]));
      const westernSyllables = syllables.slice(1).concat([syllables[0]]);
      const westernMatch = westernSyllables.every((ch, idx) => matchesSyllableInitial(ch, subTokens[idx]));
      if (easternMatch || westernMatch) {
        return true;
      }
    }

    const firstWord = words[0];
    const lastWord = words[words.length - 1];
    if (KOREAN_ROMAN_SURNAME.test(firstWord) &&
        matchesSyllableInitial(syllables[0], firstWord) &&
        matchesSyllableInitial(syllables[1], words[1])) {
      return true;
    }
    if (KOREAN_ROMAN_SURNAME.test(lastWord) &&
        matchesSyllableInitial(syllables[0], lastWord) &&
        matchesSyllableInitial(syllables[1], firstWord)) {
      return true;
    }
    return false;
  }

  function joinAuthors(authors) {
    const values = asArray(authors);
    const koreanAuthors = values.filter((value) => /[\uac00-\ud7a3]/.test(value));
    const preferred = koreanAuthors.length
      ? values.filter((value) => /[\uac00-\ud7a3]/.test(value) ||
          !koreanAuthors.some((kor) => isRomanizedDuplicate(kor, value)))
      : values;
    if (preferred.length > MAX_INLINE_AUTHORS) {
      return `${preferred[0]} 외 ${preferred.length - 1}명`;
    }
    return preferred.join("\u00b7");
  }

  function bracketPair(mode, defaultMode) {
    const activeMode = mode || defaultMode;
    if (activeMode === "none") {
      return null;
    }
    if (activeMode === "single") {
      return ["\u300c", "\u300d"];
    }
    if (activeMode === "angle") {
      return ["\u3008", "\u3009"];
    }
    if (activeMode === "doubleAngle") {
      return ["\u226a", "\u226b"];
    }
    return ["\u300e", "\u300f"];
  }

  function thesisTitleBrackets(settings) {
    return bracketPair(settings && settings.thesisTitleBracketMode, "double");
  }

  function isThesis(meta) {
    return Boolean(meta && (
      normalizeSpaces(meta.thesisInstitution) ||
      normalizeSpaces(meta.thesisDegree) ||
      /학위\s*논문/.test(normalizeSpaces(meta.publisher))
    ));
  }

  function bracketedText(text, brackets) {
    const clean = stripPdfExtension(text);
    return brackets ? `${brackets[0]}${clean}${brackets[1]}` : clean;
  }

  function titleText(meta, settings) {
    const main = normalizeSpaces(meta && meta.titleMain);
    const sub = normalizeSpaces(meta && meta.titleSub);
    if (!main && !sub) {
      return "";
    }
    const title = sub ? `${main}: ${sub}` : main || sub;
    const brackets = isThesis(meta)
      ? thesisTitleBrackets(settings)
      : bracketPair(settings && settings.titleBracketMode, "single");
    return bracketedText(title, brackets);
  }

  function journalText(meta, settings) {
    if (isThesis(meta)) return "";
    const journal = normalizeSpaces(meta && meta.journalName);
    return journal ? bracketedText(journal, bracketPair(settings && settings.journalBracketMode, "double")) : "";
  }

  function volumeIssueText(meta) {
    if (isThesis(meta)) return "";
    const volume = normalizeSpaces(meta && meta.volume);
    const issue = normalizeSpaces(meta && meta.issue);
    if (volume && issue) {
      return `${volume}(${issue})`;
    }
    // KCI 데이터에 권 또는 호 중 하나만 있는 학술지는 호수 표기로 통일한다.
    // 순수 숫자에만 적용한다(학술대회명 등 문자열 권호는 그대로 둔다).
    if (/^\d+$/.test(volume) && !issue) {
      return `제${volume}호`;
    }
    if (/^\d+$/.test(issue) && !volume) {
      return `제${issue}호`;
    }
    return volume || issue || "";
  }

  function pageRangeText(meta, settings) {
    const includePages = !settings || settings.includePages !== false;
    if (!includePages) {
      return "";
    }
    const first = normalizeSpaces(meta && meta.pageFirst);
    const last = normalizeSpaces(meta && meta.pageLast);
    if (first && last) {
      return `${first}-${last}\ucabd`;
    }
    if (first) {
      return `${first}\ucabd`;
    }
    return "";
  }

  function formatThesisDegree(value) {
    const deg = normalizeSpaces(value);
    if (!deg) return "";
    if (/학위\s*논문/.test(deg)) return deg;
    if (/박사/.test(deg)) return "박사학위논문";
    if (/석사/.test(deg)) return "석사학위논문";
    return deg;
  }

  function fieldValue(field, meta, settings) {
    const source = meta || {};
    switch (field) {
      case "authors":
        return joinAuthors(source.authors);
      case "year":
        return normalizeSpaces(source.year);
      case "title":
        return titleText(source, settings);
      case "journal":
        return journalText(source, settings);
      case "volumeIssue":
        return volumeIssueText(source);
      case "publisher":
        if (source.thesisInstitution) {
          const inst = source.thesisInstitution;
          const dept = source.thesisDept;
          const deg = formatThesisDegree(source.thesisDegree);
          const mode = (settings && settings.thesisDeptMode) || "none";
          
          let formatted = inst;
          if (dept && mode === "plain") {
            formatted += ` ${dept}`;
          }
          if (deg) {
            formatted += ` ${deg}`;
          }
          return normalizeSpaces(formatted);
        }
        return normalizeSpaces(source.publisher);
      case "pages":
        return pageRangeText(source, settings);
      case "originalFilename":
        return stripPdfExtension(normalizeSpaces(source.originalFilename));
      default:
        return normalizeSpaces(source[field]);
    }
  }

  function renderFullCitation(meta, settings) {
    const citationSettings = Object.assign({}, settings || {}, { includePages: true });
    const parts = [
      fieldValue("authors", meta, citationSettings),
      fieldValue("year", meta, citationSettings),
      fieldValue("title", meta, citationSettings)
    ];
    const journal = fieldValue("journal", meta, citationSettings);
    const volumeIssue = fieldValue("volumeIssue", meta, citationSettings);
    if (journal && volumeIssue) {
      parts.push(`${journal} ${volumeIssue}`);
    } else {
      parts.push(journal || volumeIssue);
    }
    parts.push(
      fieldValue("publisher", meta, citationSettings),
      fieldValue("pages", meta, citationSettings)
    );
    return compactPunctuation(parts.filter(Boolean).join(", "));
  }

  const api = {
    asArray,
    bracketPair,
    bracketedText,
    compactPunctuation,
    fieldValue,
    isThesis,
    joinAuthors,
    journalText,
    normalizeSpaces,
    pageRangeText,
    renderFullCitation,
    stripPdfExtension,
    thesisTitleBrackets,
    titleText,
    volumeIssueText
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  } else {
    global.PaperRenameCitation = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : this);
