(function initFilenameModule(global) {
  "use strict";

  const FIELD_LABELS = {
    reportTitle: "보고서제목",
    attachmentTitle: "첨부파일명",
    year: "발행연도",
    agency: "발행기관",
    permitNumber: "허가번호",
    siteName: "유적명",
    submittedDate: "제출일",
    province: "조사 시도",
    district: "조사 시군구",
    originalFilename: "원본파일명",
    sequenceNumber: "번호"
  };

  const DEFAULT_TEMPLATE = [
    { kind: "field", value: "agency" },
    { kind: "separator", value: "commaSpace" },
    { kind: "field", value: "year" },
    { kind: "separator", value: "commaSpace" },
    { kind: "field", value: "reportTitle" }
  ];

  const DEFAULT_SETTINGS = {
    enabled: true,
    template: DEFAULT_TEMPLATE
  };

  const SEPARATOR_VALUES = {
    space: " ",
    commaSpace: ", ",
    underscore: "_",
    hyphen: "-",
    openParen: "(",
    closeParen: ")"
  };

  function clone(value) {
    return JSON.parse(JSON.stringify(value));
  }

  function normalizeSpaces(value) {
    return String(value || "")
      .replace(/\s+/g, " ")
      .trim();
  }

  function normalizeComparable(value) {
    return normalizeSpaces(value)
      .replace(/[ㆍ·]/g, "")
      .replace(/[(){}\[\]<>「」『』,.;:，。·ㆍ\-_\s]/g, "")
      .toLowerCase();
  }

  const DOCUMENT_EXTENSIONS = /^\.(?:pdf|hwp|hwpx|doc|docx|zip|epub|djvu|ppt|pptx|xls|xlsx|txt|rtf|odt|xps|tif|tiff)$/;
  const MIME_EXTENSIONS = {
    "application/pdf": ".pdf",
    "application/x-pdf": ".pdf",
    "application/haansofthwp": ".hwp",
    "application/x-hwp": ".hwp",
    "application/vnd.hancom.hwp": ".hwp",
    "application/vnd.hancom.hwpx": ".hwpx",
    "application/msword": ".doc",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document": ".docx",
    "application/zip": ".zip",
    "application/epub+zip": ".epub"
  };

  function stripPdfExtension(value) {
    return String(value || "").replace(/\.pdf$/i, "");
  }

  function stripKnownExtension(value) {
    return String(value || "").replace(/\.(?:pdf|hwp|hwpx|doc|docx|zip|epub|djvu|ppt|pptx|xls|xlsx|txt|rtf|odt|xps|tif|tiff)$/i, "");
  }

  function extensionFromFilename(filename) {
    const clean = String(filename || "").split(/[?#]/)[0];
    const match = clean.match(/\.([A-Za-z0-9]{1,8})$/);
    return match ? `.${match[1].toLowerCase()}` : "";
  }

  // 실제 문서 형식을 알려주는 확장자만 신뢰한다(.do, .ajax, .jsp 등 서버 스크립트 확장자 배제).
  function chooseExtension(originalFilename, downloadItem) {
    const item = downloadItem || {};
    const mime = String(item.mime || "").toLowerCase().split(";")[0].trim();
    const candidates = [
      extensionFromFilename(item.filename),
      MIME_EXTENSIONS[mime] || "",
      extensionFromFilename(originalFilename),
      extensionFromFilename(item.finalUrl || item.url)
    ];
    return candidates.find((ext) => ext && DOCUMENT_EXTENSIONS.test(ext)) || ".pdf";
  }

  function filenameFromUrl(url) {
    if (!url) {
      return "";
    }
    try {
      const parsed = new URL(url, "https://example.invalid");
      const fileParam = parsed.searchParams.get("file") || parsed.searchParams.get("fileName") || parsed.searchParams.get("filename");
      if (fileParam) {
        return decodeURIComponent(fileParam.split("/").pop() || "");
      }
      return decodeURIComponent(parsed.pathname.split("/").pop() || "");
    } catch (_error) {
      const withoutQuery = String(url).split(/[?#]/)[0];
      try {
        return decodeURIComponent(withoutQuery.split("/").pop() || "");
      } catch (_decodeError) {
        return withoutQuery.split("/").pop() || "";
      }
    }
  }

  function byteLength(value) {
    const text = String(value || "");
    if (typeof TextEncoder === "function") {
      return new TextEncoder().encode(text).length;
    }
    if (typeof Buffer !== "undefined" && typeof Buffer.byteLength === "function") {
      return Buffer.byteLength(text, "utf8");
    }
    return text.length;
  }

  // 코드포인트 단위로 잘라 서로게이트 페어(이모지 등)가 반쪽만 남지 않게 한다.
  function truncateToByteLength(value, maxBytes) {
    const text = String(value || "");
    const limit = Math.max(0, Math.floor(Number(maxBytes) || 0));
    if (limit <= 0) {
      return "";
    }
    if (byteLength(text) <= limit) {
      return text;
    }
    let output = "";
    let used = 0;
    for (const char of text) {
      const size = byteLength(char);
      if (used + size > limit) {
        break;
      }
      output += char;
      used += size;
    }
    return output;
  }

  function sanitizeFilenameBase(value, maxLength, maxBytes) {
    const cleaned = stripKnownExtension(value)
      .replace(/[<>:"/\\|?*\x00-\x1F]/g, "")
      .replace(/\s+/g, " ")
      .replace(/[. ]+$/g, "")
      .trim();

    if (!cleaned) {
      return "";
    }
    const charLimit = Number.isFinite(Number(maxLength)) && Number(maxLength) > 0
      ? Math.floor(Number(maxLength))
      : 180;
    let sliced = cleaned.slice(0, charLimit);
    const byteLimit = Number(maxBytes);
    if (Number.isFinite(byteLimit) && byteLimit > 0) {
      sliced = truncateToByteLength(sliced, byteLimit);
    }
    return sliced.replace(/[. ]+$/g, "").trim();
  }

  function resolveSeparator(token) {
    if (!token) {
      return "";
    }
    if (token.value === "custom") {
      return String(token.text || "");
    }
    return SEPARATOR_VALUES[token.value] || String(token.text || token.value || "");
  }

  function fieldValue(field, context) {
    const value = context && Object.prototype.hasOwnProperty.call(context, field)
      ? context[field]
      : "";
    return stripKnownExtension(normalizeSpaces(value));
  }

  function deriveAttachmentTitle(reportTitle, fileTitle, originalFilename) {
    const fileStem = stripKnownExtension(normalizeSpaces(fileTitle || originalFilename || ""));
    const report = normalizeSpaces(reportTitle);
    if (!fileStem) {
      return "";
    }
    if (/^(원본|본문|다운로드|download|file|report|includeFileDownLoad|get_item_filedownload|filedownload|downloadfile|filedown)$/i.test(fileStem)) {
      return "";
    }
    if (normalizeComparable(fileStem) === normalizeComparable(report)) {
      return "";
    }

    const meaningfulSuffix = fileStem.match(/((?:제\s*)?\d+\s*권\s*\([^)]*\)|(?:제\s*)?\d+\s*권|도면\s*\d+|도판\s*\d+|부록\s*\d*|별책|상권|하권|본문|원색도판|사진도판)(?:.*)?$/);
    if (meaningfulSuffix && meaningfulSuffix[1]) {
      return normalizeSpaces(meaningfulSuffix[1]);
    }

    return fileStem;
  }

  function withDerivedContext(context) {
    const next = Object.assign({}, context || {});
    let urlFilename = filenameFromUrl(next.downloadUrl || "");
    const urlExt = extensionFromFilename(urlFilename);
    if (urlExt && !DOCUMENT_EXTENSIONS.test(urlExt)) {
      urlFilename = "";
    }
    next.originalFilename = normalizeSpaces(next.originalFilename || urlFilename);
    next.fileTitle = normalizeSpaces(next.fileTitle || next.originalFilename);
    next.reportTitle = normalizeSpaces(next.reportTitle || next.title || "");
    next.attachmentTitle = normalizeSpaces(
      next.attachmentTitle || deriveAttachmentTitle(next.reportTitle, next.fileTitle, next.originalFilename)
    );
    next.year = normalizeSpaces(next.year || "");
    next.agency = normalizeSpaces(next.agency || "");
    next.permitNumber = normalizeSpaces(next.permitNumber || "");
    next.siteName = normalizeSpaces(next.siteName || "");
    next.submittedDate = normalizeSpaces(next.submittedDate || "");
    next.province = normalizeSpaces(next.province || "");
    next.district = normalizeSpaces(next.district || "");
    next.sequenceNumber = normalizeSpaces(next.sequenceNumber || "");
    return next;
  }

  function renderTemplate(context, settings, maxLength, maxBytes) {
    const activeSettings = settings && Array.isArray(settings.template)
      ? settings
      : DEFAULT_SETTINGS;
    const derivedContext = withDerivedContext(context);

    let output = "";
    let pendingSeparator = "";
    let hasValue = false;

    for (const token of activeSettings.template) {
      if (!token || !token.kind) {
        continue;
      }

      if (token.kind === "separator") {
        pendingSeparator = resolveSeparator(token);
        continue;
      }

      let value = "";
      if (token.kind === "field") {
        value = fieldValue(token.value, derivedContext);
      } else if (token.kind === "text") {
        value = normalizeSpaces(token.value || token.text || "");
      }

      if (!value) {
        continue;
      }

      if (hasValue) {
        output += pendingSeparator || "";
      }
      output += value;
      hasValue = true;
      pendingSeparator = "";
    }

    return sanitizeFilenameBase(output, maxLength, maxBytes);
  }

  function fallbackBase(context, maxLength, maxBytes) {
    const derivedContext = withDerivedContext(context);
    return sanitizeFilenameBase(
      derivedContext.reportTitle ||
      stripKnownExtension(derivedContext.originalFilename) ||
      "국가유산 보고서",
      maxLength,
      maxBytes
    );
  }

  function renderFilename(context, settings, downloadItem, options) {
    const derivedContext = withDerivedContext(context);
    const activeSettings = settings && Array.isArray(settings.template)
      ? settings
      : DEFAULT_SETTINGS;
    const templateHasSequence = activeSettings.template.some(
      (token) => token && token.kind === "field" && token.value === "sequenceNumber"
    );
    const sequenceSuffix = derivedContext.sequenceNumber && !templateHasSequence
      ? ` ${derivedContext.sequenceNumber}`
      : "";
    const extension = chooseExtension(derivedContext.originalFilename, downloadItem);
    const maxBaseLength = Math.max(1, 180 - sequenceSuffix.length - extension.length);
    const byteBudget = Number(options && options.maxBytes);
    const maxBaseBytes = Number.isFinite(byteBudget) && byteBudget > 0
      ? Math.max(1, byteBudget - byteLength(sequenceSuffix) - byteLength(extension))
      : 0;

    const base = renderTemplate(derivedContext, activeSettings, maxBaseLength, maxBaseBytes) ||
      fallbackBase(derivedContext, maxBaseLength, maxBaseBytes) ||
      "보고서";

    return `${base}${sequenceSuffix}${extension}`;
  }

  function mergeSettings(stored) {
    const settings = Object.assign({}, DEFAULT_SETTINGS, stored || {});
    if (!Array.isArray(settings.template) || settings.template.length === 0) {
      settings.template = clone(DEFAULT_TEMPLATE);
    }
    return settings;
  }

  const api = {
    DEFAULT_SETTINGS,
    DEFAULT_TEMPLATE,
    FIELD_LABELS,
    SEPARATOR_VALUES,
    byteLength,
    chooseExtension,
    clone,
    deriveAttachmentTitle,
    extensionFromFilename,
    filenameFromUrl,
    mergeSettings,
    normalizeComparable,
    normalizeSpaces,
    renderFilename,
    renderTemplate,
    sanitizeFilenameBase,
    stripKnownExtension,
    stripPdfExtension,
    truncateToByteLength,
    withDerivedContext
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  } else {
    global.ArchReportFilename = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : this);
