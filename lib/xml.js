/** Small dependency-free XML reader used for Torznab RSS responses. */

export function decodeXml(value) {
  return String(value ?? '')
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => {
      try { return String.fromCodePoint(parseInt(hex, 16)); } catch { return ''; }
    })
    .replace(/&#(\d+);/g, (_, dec) => {
      try { return String.fromCodePoint(parseInt(dec, 10)); } catch { return ''; }
    })
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

/** Parse XML into { localName, name, attrs, children, text }. */
export function parseXml(input) {
  const xml = String(input ?? '').replace(/^\uFEFF/, '');
  const root = { name: '#document', localName: '#document', attrs: {}, children: [], text: '' };
  const stack = [root];
  const len = xml.length;
  let i = 0;
  const addText = (text) => {
    if (text) stack[stack.length - 1].text += decodeXml(text);
  };

  while (i < len) {
    const lt = xml.indexOf('<', i);
    if (lt === -1) {
      addText(xml.slice(i));
      break;
    }
    if (lt > i) addText(xml.slice(i, lt));

    if (xml.startsWith('<!--', lt)) {
      const end = xml.indexOf('-->', lt + 4);
      i = end === -1 ? len : end + 3;
      continue;
    }
    if (xml.startsWith('<![CDATA[', lt)) {
      const end = xml.indexOf(']]>', lt + 9);
      const data = end === -1 ? xml.slice(lt + 9) : xml.slice(lt + 9, end);
      stack[stack.length - 1].text += data;
      i = end === -1 ? len : end + 3;
      continue;
    }
    if (xml.startsWith('<?', lt)) {
      const end = xml.indexOf('?>', lt + 2);
      i = end === -1 ? len : end + 2;
      continue;
    }
    if (xml.startsWith('<!', lt)) {
      let j = lt + 2;
      let bracket = 0;
      while (j < len) {
        const ch = xml[j];
        if (ch === '[') bracket++;
        else if (ch === ']') bracket--;
        else if (ch === '>' && bracket <= 0) { j++; break; }
        j++;
      }
      i = j;
      continue;
    }

    // Find the closing '>' of this tag, respecting quoted attributes.
    let j = lt + 1;
    let quote = null;
    while (j < len) {
      const ch = xml[j];
      if (quote) {
        if (ch === quote) quote = null;
      } else if (ch === '"' || ch === "'") {
        quote = ch;
      } else if (ch === '>') {
        break;
      }
      j++;
    }
    if (j >= len) {
      addText(xml.slice(lt));
      break;
    }
    const raw = xml.slice(lt + 1, j).trim();
    i = j + 1;
    if (!raw) continue;

    if (raw.startsWith('/')) {
      if (stack.length > 1) stack.pop();
      continue;
    }

    const selfClosing = /\/\s*$/.test(raw);
    const content = selfClosing ? raw.replace(/\/\s*$/, '') : raw;
    const nameMatch = /^([^\s/>]+)/.exec(content);
    if (!nameMatch) continue;
    const name = nameMatch[1];
    const attrs = {};
    const attrRe = /([^\s=/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g;
    let match;
    const attrText = content.slice(name.length);
    while ((match = attrRe.exec(attrText)) !== null) {
      attrs[match[1]] = decodeXml(match[2] ?? match[3] ?? match[4] ?? '');
    }
    const localName = name.includes(':') ? name.slice(name.lastIndexOf(':') + 1) : name;
    const node = { name, localName, attrs, children: [], text: '' };
    stack[stack.length - 1].children.push(node);
    if (!selfClosing) stack.push(node);
  }
  return root;
}

export function childOf(node, localName) {
  if (!node?.children) return undefined;
  return node.children.find((c) => c.localName === localName);
}

export function childrenOf(node, localName) {
  if (!node?.children) return [];
  return node.children.filter((c) => c.localName === localName);
}

export function findFirst(node, localName) {
  if (!node) return undefined;
  if (node.localName === localName) return node;
  for (const child of node.children ?? []) {
    const hit = findFirst(child, localName);
    if (hit) return hit;
  }
  return undefined;
}

export function findAll(node, localName, out = []) {
  if (!node) return out;
  if (node.localName === localName) out.push(node);
  for (const child of node.children ?? []) findAll(child, localName, out);
  return out;
}

export function textOf(node) {
  return node ? (node.text ?? '').trim() : '';
}
