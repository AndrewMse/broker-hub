/**
 * A small, strict XML reader for Flex statements. Anything it doesn't fully understand, including a
 * cut-off file, gives null: never a shorter answer. A document type is refused.
 */
export interface XmlElement {
  name: string;
  attrs: Record<string, string>;
  children: XmlElement[];
  text: string;
}

const maxLength = 20_000_000;
const maxDepth = 50;

const named: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

function decode(text: string): string | null {
  if (!text.includes('&')) return text;
  let bad = false;
  const out = text.replace(/&([^;&]{0,10};)?/g, (_, body?: string) => {
    const name = body?.slice(0, -1) ?? '';
    const number = /^#(?:x([0-9a-fA-F]+)|([0-9]+))$/.exec(name);
    const code = number ? parseInt(number[1] ?? number[2], number[1] ? 16 : 10) : 0;
    if (number && code > 0 && code <= 0x10ffff) return String.fromCodePoint(code);
    if (Object.hasOwn(named, name)) return named[name];
    bad = true;
    return '';
  });
  return bad ? null : out;
}

const name = '[A-Za-z_:][A-Za-z0-9_.:-]*';
const open = new RegExp(`<(${name})`, 'y');
const attribute = new RegExp(`\\s+(${name})\\s*=\\s*(?:"([^"<]*)"|'([^'<]*)')`, 'y');
const openEnd = /\s*(\/?)>/y;
const close = new RegExp(`</(${name})\\s*>`, 'y');

export function readXml(source: string): XmlElement | null {
  if (source.length > maxLength || source.includes('\u0000')) return null;
  let at = source.startsWith('\uFEFF') ? 1 : 0;
  let root: XmlElement | null = null;
  const stack: XmlElement[] = [];

  const match = (pattern: RegExp) => {
    pattern.lastIndex = at;
    const found = pattern.exec(source);
    if (found) at = pattern.lastIndex;
    return found;
  };
  /** The text between `start` and `end`, or null when `end` never comes. */
  const skip = (start: string, end: string) => {
    const stop = source.indexOf(end, at + start.length);
    if (stop < 0) return null;
    const inside = source.slice(at + start.length, stop);
    at = stop + end.length;
    return inside;
  };
  const addText = (text: string) => {
    const parent = stack[stack.length - 1];
    if (!parent) return text.trim() === '';
    parent.text += text;
    return true;
  };

  while (at < source.length) {
    if (source[at] !== '<') {
      const next = source.indexOf('<', at);
      const end = next < 0 ? source.length : next;
      const text = decode(source.slice(at, end));
      if (text === null || !addText(text)) return null;
      at = end;
    } else if (source.startsWith('<!--', at)) {
      if (skip('<!--', '-->') === null) return null;
    } else if (source.startsWith('<![CDATA[', at)) {
      const text = skip('<![CDATA[', ']]>');
      if (text === null || !stack.length) return null;
      addText(text);
    } else if (source.startsWith('<?', at)) {
      if (skip('<?', '?>') === null) return null;
    } else if (source.startsWith('</', at)) {
      const found = match(close);
      if (!found || stack.pop()?.name !== found[1]) return null;
    } else {
      const found = match(open);
      // A second root, or `<!DOCTYPE`, which is not a name
      if (!found || (root && !stack.length) || stack.length >= maxDepth) return null;
      const element: XmlElement = { name: found[1], attrs: Object.create(null), children: [], text: '' };
      let attr;
      while ((attr = match(attribute))) {
        const value = decode(attr[2] ?? attr[3]);
        if (value === null || attr[1] in element.attrs) return null;
        element.attrs[attr[1]] = value;
      }
      const end = match(openEnd);
      if (!end) return null;
      if (stack.length) stack[stack.length - 1].children.push(element);
      else root = element;
      if (!end[1]) stack.push(element);
    }
  }
  if (stack.length || !root) return null;
  root.text = root.text.trim();
  return root;
}
