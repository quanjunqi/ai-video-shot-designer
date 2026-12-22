const record = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const reserved = ['$text', '$table', '$object', '$node', '$json'];

/** Lossless wire encoding of JSON evidence. Long repeated values are indexed;
 * same-shaped object arrays become columns/rows. No semantic summarization. */
export function encodeReviewEvidence(value: unknown) {
  const original: unknown = JSON.parse(JSON.stringify(value));
  const counts = new Map<string, number>();
  const repeated = new Map<string, { value: unknown; count: number }>();
  const jsonStrings = new Map<string, unknown>();
  const scan = (node: unknown) => {
    if (typeof node === 'string' && node.length >= 80 && (node.startsWith('{') || node.startsWith('['))) {
      try {
        const parsed: unknown = JSON.parse(node);
        if (JSON.stringify(parsed) === node) { jsonStrings.set(node, parsed); scan(parsed); return; }
      } catch { /* Non-JSON text remains an exact string. */ }
    }
    if (node && typeof node === 'object') {
      const key = JSON.stringify(node);
      if (key.length >= 80) {
        const prior = repeated.get(key);
        repeated.set(key, { value: node, count: (prior?.count ?? 0) + 1 });
      }
    }
    if (typeof node === 'string' && node.length >= 32) counts.set(node, (counts.get(node) ?? 0) + 1);
    else if (Array.isArray(node)) node.forEach(scan);
    else if (record(node)) Object.values(node).forEach(scan);
  };
  scan(original);
  const strings = [...counts].filter(([, count]) => count > 1).map(([text]) => text);
  const indexes = new Map(strings.map((text, i) => [text, i + 1]));
  const nodes = [...repeated].filter(([, entry]) => entry.count > 1);
  const nodeIndexes = new Map(nodes.map(([key], i) => [key, i + 1]));
  const encode = (node: unknown, skip?: string): unknown => {
    if (typeof node === 'string' && jsonStrings.has(node)) return { $json: encode(jsonStrings.get(node)) };
    if (typeof node === 'string' && indexes.has(node)) return { $text: indexes.get(node) };
    if (node && typeof node === 'object') {
      const key = JSON.stringify(node), index = nodeIndexes.get(key);
      if (index && key !== skip) return { $node: index };
    }
    if (Array.isArray(node)) {
      const first = node[0];
      if (node.length > 1 && record(first)) {
        const columns = Object.keys(first);
        if (columns.length && node.every(item => record(item) && JSON.stringify(Object.keys(item)) === JSON.stringify(columns))) {
          return { $table: { columns, rows: node.map(item => columns.map(key => encode(item[key]))) } };
        }
      }
      return node.map(item => encode(item));
    }
    if (record(node)) {
      const pairs = Object.entries(node).map(([key, item]) => [key, encode(item)]);
      return reserved.some(key => key in node) ? { $object: pairs } : Object.fromEntries(pairs);
    }
    return node;
  };
  return { version: 'review-evidence-v1', strings, nodes: nodes.map(([key, entry]) => encode(entry.value, key)), data: encode(original) };
}

/** Decoder also serves as an offline round-trip audit of the exact wire data. */
export function decodeReviewEvidence(value: unknown): unknown {
  if (!record(value) || value.version !== 'review-evidence-v1' || !Array.isArray(value.strings) || !value.strings.every(s => typeof s === 'string')) throw new Error('复核证据协议无效');
  const strings: string[] = value.strings;
  const nodes = value.nodes === undefined ? [] : value.nodes;
  if (!Array.isArray(nodes)) throw new Error('复核证据共享节点无效');
  const resolving = new Set<number>();
  const decode = (node: unknown): unknown => {
    if (Array.isArray(node)) return node.map(decode);
    if (!record(node)) return node;
    if ('$json' in node) {
      if (Object.keys(node).length !== 1) throw new Error('复核证据JSON字符串节点无效');
      return JSON.stringify(decode(node.$json));
    }
    if ('$node' in node) {
      const index = node.$node;
      if (Object.keys(node).length !== 1 || typeof index !== 'number' || !Number.isInteger(index) || index < 1 || index > nodes.length || resolving.has(index)) throw new Error('复核证据共享节点越界或循环');
      resolving.add(index);
      const decoded = decode(nodes[index - 1]);
      resolving.delete(index);
      return decoded;
    }
    if ('$text' in node) {
      if (Object.keys(node).length !== 1 || !Number.isInteger(node.$text) || typeof node.$text !== 'number' || node.$text < 1 || node.$text > strings.length) throw new Error('复核证据字符串引用越界');
      return strings[node.$text - 1];
    }
    if ('$table' in node) {
      const table = node.$table;
      if (Object.keys(node).length !== 1 || !record(table) || !Array.isArray(table.columns) || !table.columns.every(c => typeof c === 'string') || new Set(table.columns).size !== table.columns.length || !Array.isArray(table.rows)) throw new Error('复核证据表格无效');
      const columns: string[] = table.columns;
      return table.rows.map(row => {
        if (!Array.isArray(row) || row.length !== columns.length) throw new Error('复核证据表格列数不符');
        return Object.fromEntries(columns.map((key, i) => [key, decode(row[i])]));
      });
    }
    if ('$object' in node) {
      if (Object.keys(node).length !== 1 || !Array.isArray(node.$object)) throw new Error('复核证据对象无效');
      const pairs = node.$object.map(pair => {
        if (!Array.isArray(pair) || pair.length !== 2 || typeof pair[0] !== 'string') throw new Error('复核证据对象字段无效');
        return [pair[0], decode(pair[1])];
      });
      if (new Set(pairs.map(pair => pair[0])).size !== pairs.length) throw new Error('复核证据对象字段重复');
      return Object.fromEntries(pairs);
    }
    return Object.fromEntries(Object.entries(node).map(([key, item]) => [key, decode(item)]));
  };
  return decode(value.data);
}
