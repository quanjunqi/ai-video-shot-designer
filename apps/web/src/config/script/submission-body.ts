// EXPORTS: submissionBodyStart
/** Only an explicitly delimited submission packet has a metadata prefix.
 * Ordinary prose, legacy scripts and unknown preambles remain untouched.
 */
export function submissionBodyStart(text: string): number {
  const heading = /^(?:#{1,3}\s*)?13[、.．]\s*剧本正文\s*[:：]?\s*$/gm;
  for (const match of text.matchAll(heading)) {
    const prefix = text.slice(0, match.index);
    if (!/^(?:#{1,3}\s*)?1[、.．]\s*剧本名称\s*[:：]/m.test(prefix)
      || !/^(?:#{1,3}\s*)?12[、.．]\s*主要人设\s*[:：]?\s*$/m.test(prefix)) continue;
    const end = match.index + match[0].length;
    return text[end] === '\n' ? end + 1 : end;
  }
  return 0;
}
