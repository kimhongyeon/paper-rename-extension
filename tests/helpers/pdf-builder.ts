// 6.3(PLAN.md 12.2): 시험용 PDF를 코드로 만든다(저장소에 PDF 파일을 두지 않는다).
// 글꼴은 넣지 않는다. 글자 추출은 표준 글꼴의 인코딩이나 ToUnicode·미리 정의된 CMap으로 되므로 충분하다.

/** 글자 조각: 글꼴 이름(아래 FONTS), 위치(pt), 크기 */
export interface PdfText {
  text: string;
  x: number;
  y: number;
  size?: number;
  /**
   * latin: Helvetica(WinAnsi). unicode: Type0 + ToUnicode(한글 등). pua: 개인 영역 문자로 매핑한 ToUnicode(깨진 글자 층).
   * predefined: Type0 + UniKS-UCS2-H(ToUnicode 없음, 크롬 확장에서는 cMap 자원이 필요하다).
   * raw: Type0 Identity-H, ToUnicode도 넣은 글꼴도 없음(한국 PDF에 흔한 깨진 글자 층: pdf.js가 글자 코드를 제어 문자로 준다).
   */
  font?: 'latin' | 'unicode' | 'pua' | 'predefined' | 'raw';
}

export interface PdfPageSpec {
  texts?: PdfText[];
  /**
   * 글자 없이 그림만 있는 쪽(스캔본 흉내). true면 회색 사각형 이미지 하나, 'noise'면 잡음 그림(400×560, 정해진 씨앗)이라
   * 첫 쪽 그림(JPEG)이 커진다(6.4: 메시지 관문의 큰 입력 상한을 실제로 넘기는지 보려고).
   */
  image?: boolean | 'noise';
}

export interface PdfSpec {
  pages: PdfPageSpec[];
  info?: Record<string, string>;
  /** XMP 메타데이터 본문(rdf:Description 안쪽) */
  xmp?: string;
  /** 표준 보안 처리기로 잠근 문서(빈 암호로 열리지 않는다) */
  encrypted?: boolean;
}

const latin1 = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0) & 0xff);
const hex4 = (n: number) => n.toString(16).toUpperCase().padStart(4, '0');
const pdfString = (s: string) => {
  // 바이트 문자열이 아닌 글자는 UTF-16BE(BOM) 16진 문자열로 쓴다.
  if (/^[\x20-\x7e]*$/.test(s)) return `(${s.replace(/[\\()]/g, (c) => `\\${c}`)})`;
  let out = '<FEFF';
  for (const ch of s) {
    const cp = ch.codePointAt(0) as number;
    if (cp > 0xffff) {
      const v = cp - 0x10000;
      out += hex4(0xd800 + (v >> 10)) + hex4(0xdc00 + (v & 0x3ff));
    } else out += hex4(cp);
  }
  return `${out}>`;
};

export function buildPdf(spec: PdfSpec): Uint8Array {
  const objects: string[] = [];
  const add = (body: string) => {
    objects.push(body);
    return objects.length;
  };
  const reserve = () => add('');

  // Type0 글꼴: 글자마다 2바이트 코드를 순서대로 준다.
  const codeMaps: Record<'unicode' | 'pua' | 'raw', Map<string, number>> = {
    unicode: new Map(),
    pua: new Map(),
    raw: new Map(),
  };
  for (const page of spec.pages)
    for (const t of page.texts ?? [])
      if (t.font === 'unicode' || t.font === 'pua' || t.font === 'raw')
        for (const ch of t.text) {
          const map = codeMaps[t.font];
          if (!map.has(ch)) map.set(ch, map.size + 1);
        }
  const toUnicode = (map: Map<string, number>, pua: boolean) => {
    const entries = [...map.entries()];
    let body = '/CIDInit /ProcSet findresource begin 12 dict begin begincmap\n';
    body +=
      '/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def\n/CMapName /Adobe-Identity-UCS def /CMapType 2 def\n';
    body += '1 begincodespacerange <0000> <FFFF> endcodespacerange\n';
    body += `${entries.length} beginbfchar\n`;
    for (const [ch, code] of entries) {
      const cp = pua ? 0xe000 + code : (ch.codePointAt(0) as number);
      body += `<${hex4(code)}> <${hex4(cp)}>\n`;
    }
    body += 'endbfchar\nendcmap CMapName currentdict /CMap defineresource pop end end';
    return add(`<< /Length ${body.length} >>\nstream\n${body}\nendstream`);
  };
  const type0 = (encoding: string, ordering: string, toUni?: number) => {
    const desc = add(
      `<< /Type /Font /Subtype /CIDFontType2 /BaseFont /NotEmbedded /CIDSystemInfo << /Registry (Adobe) /Ordering (${ordering}) /Supplement ${ordering === 'Korea1' ? 1 : 0} >> /FontDescriptor ${add('<< /Type /FontDescriptor /FontName /NotEmbedded /Flags 4 /FontBBox [0 -200 1000 900] /ItalicAngle 0 /Ascent 900 /Descent -200 /CapHeight 700 /StemV 80 >>')} 0 R /DW 1000 >>`,
    );
    return add(
      `<< /Type /Font /Subtype /Type0 /BaseFont /NotEmbedded /Encoding /${encoding} /DescendantFonts [${desc} 0 R]${toUni ? ` /ToUnicode ${toUni} 0 R` : ''} >>`,
    );
  };
  const fonts: Record<string, number> = {
    latin: add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>'),
    unicode: type0('Identity-H', 'Identity', toUnicode(codeMaps.unicode, false)),
    pua: type0('Identity-H', 'Identity', toUnicode(codeMaps.pua, true)),
    predefined: type0('UniKS-UCS2-H', 'Korea1'),
    raw: type0('Identity-H', 'Identity'),
  };
  const fontKey = { latin: 'F1', unicode: 'F2', pua: 'F3', predefined: 'F4', raw: 'F5' } as const;
  const encode = (t: PdfText) => {
    const font = t.font ?? 'latin';
    if (font === 'latin') return pdfString(t.text);
    if (font === 'predefined') return `<${[...t.text].map((c) => hex4(c.codePointAt(0) as number)).join('')}>`;
    return `<${[...t.text].map((c) => hex4(codeMaps[font].get(c) as number)).join('')}>`;
  };
  const image = add(
    `<< /Type /XObject /Subtype /Image /Width 2 /Height 2 /ColorSpace /DeviceGray /BitsPerComponent 8 /Length 4 >>\nstream\n\x80\x80\x80\x80\nendstream`,
  );
  let noise = 0;
  if (spec.pages.some((page) => page.image === 'noise')) {
    let seed = 42;
    let pixels = '';
    for (let i = 0; i < 400 * 560; i++) {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      pixels += String.fromCharCode(seed >> 23);
    }
    noise = add(
      `<< /Type /XObject /Subtype /Image /Width 400 /Height 560 /ColorSpace /DeviceGray /BitsPerComponent 8 /Length ${pixels.length} >>\nstream\n${pixels}\nendstream`,
    );
  }

  const pagesId = reserve();
  const pageIds: number[] = [];
  for (const page of spec.pages) {
    let content = '';
    for (const t of page.texts ?? [])
      content += `BT /${fontKey[t.font ?? 'latin']} ${t.size ?? 10} Tf ${t.x} ${t.y} Td ${encode(t)} Tj ET\n`;
    if (page.image) content += `q 500 0 0 700 50 50 cm /${page.image === 'noise' ? 'Im2' : 'Im1'} Do Q\n`;
    const contentId = add(`<< /Length ${content.length} >>\nstream\n${content}endstream`);
    const fontDict = Object.entries(fontKey)
      .map(([name, key]) => `/${key} ${fonts[name]} 0 R`)
      .join(' ');
    pageIds.push(
      add(
        `<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 595 842] /Resources << /Font << ${fontDict} >> /XObject << /Im1 ${image} 0 R${noise ? ` /Im2 ${noise} 0 R` : ''} >> >> /Contents ${contentId} 0 R >>`,
      ),
    );
  }
  objects[pagesId - 1] =
    `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>`;

  let metadata = '';
  if (spec.xmp) {
    const xmp = `<?xpacket begin="" id="W5M0MpCehiHzreSzNTczkc9d"?><x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description rdf:about="" xmlns:prism="http://prismstandard.org/namespaces/basic/2.0/" xmlns:dc="http://purl.org/dc/elements/1.1/">${spec.xmp}</rdf:Description></rdf:RDF></x:xmpmeta><?xpacket end="w"?>`;
    metadata = ` /Metadata ${add(`<< /Type /Metadata /Subtype /XML /Length ${xmp.length} >>\nstream\n${xmp}\nendstream`)} 0 R`;
  }
  const root = add(`<< /Type /Catalog /Pages ${pagesId} 0 R${metadata} >>`);
  const info = spec.info
    ? add(
        `<< ${Object.entries(spec.info)
          .map(([k, v]) => `/${k} ${pdfString(v)}`)
          .join(' ')} >>`,
      )
    : 0;
  const id = '<0123456789ABCDEF0123456789ABCDEF>';
  const encrypt = spec.encrypted
    ? add(`<< /Filter /Standard /V 1 /R 2 /O <${'AB'.repeat(32)}> /U <${'CD'.repeat(32)}> /P -4 >>`)
    : 0;

  let out = '%PDF-1.7\n%\xe2\xe3\xcf\xd3\n';
  const offsets: number[] = [];
  objects.forEach((body, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const off of offsets) out += `${String(off).padStart(10, '0')} 00000 n \n`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root ${root} 0 R${info ? ` /Info ${info} 0 R` : ''}${encrypt ? ` /Encrypt ${encrypt} 0 R` : ''} /ID [${id} ${id}] >>\nstartxref\n${xref}\n%%EOF\n`;
  return latin1(out);
}
