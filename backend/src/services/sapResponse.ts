function decodeXmlText(valueToDecode: string): string {
  return valueToDecode
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code: string) => String.fromCodePoint(parseInt(code, 16)))
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

export function extractAccountingDocument(responseXml: string): string | null {
  const match = /<(?:[\w.-]+:)?AccountingDocument>([^<]*)<\/(?:[\w.-]+:)?AccountingDocument>/i.exec(responseXml);
  return match?.[1]?.trim() || null;
}

export function extractSapNote(responseXml: string): string | null {
  const log = /<(?:[\w.-]+:)?Log\b[^>]*>([\s\S]*?)<\/(?:[\w.-]+:)?Log>/i.exec(responseXml)?.[1];
  const source = log ?? responseXml;
  const notes = [...source.matchAll(/<(?:[\w.-]+:)?Note>([\s\S]*?)<\/(?:[\w.-]+:)?Note>/gi)]
    .map((match) => decodeXmlText(match[1].replace(/<[^>]+>/g, "").trim()))
    .filter(Boolean);
  const unique = [...new Set(notes)];
  if (unique.length === 0) return null;
  // SAP usually emits a generic "Error in document: ..." note followed by the
  // real reason (e.g. a closed posting period). Surface the specific notes so
  // the UI can show what finance actually has to fix.
  const specific = unique.filter((note) => !/^Error in document:/i.test(note));
  return (specific.length > 0 ? specific : unique).join(" | ");
}
