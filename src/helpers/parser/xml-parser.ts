import { deprecatedJsonPropertiesRegExp } from '@const';
import { markXmlElement } from './xml-element';

type XmlValue = string | XmlObject | XmlValue[];
type XmlObject = { [key: string]: XmlValue };

type NamespaceScope = {
  defaultUri: string | null;
  prefixes: { [prefix: string]: string };
};

// Same keys the JSON body parser drops: assigning them on a plain object can
// replace its prototype (__proto__) or shadow built-ins.
const isUnsafeKey = (key: string): boolean => deprecatedJsonPropertiesRegExp.test(key);

// Elements are parsed recursively: without a limit, deep nesting ends in a RangeError whose
// message ("Maximum call stack size exceeded") reaches the client. Real documents stay far below it.
export const MAX_XML_DEPTH: number = 256;

function removeSections(input: string, open: string, close: string, keepContent: boolean): string {
  let output: string = '';
  let from: number = 0;
  let start: number = input.indexOf(open);
  while (start !== -1) {
    const end: number = input.indexOf(close, start + open.length);
    if (end === -1) {
      break;
    }
    output += input.slice(from, start);
    if (keepContent) {
      output += input.slice(start + open.length, end);
    }
    from = end + close.length;
    start = input.indexOf(open, from);
  }
  return output + input.slice(from);
}

type XmlAttribute = { name: string; value?: string; end: number };

const namedEntities: Record<string, string> = { lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' };
// one pass, so a decoded '&' never starts another reference ("&amp;lt;" is "&lt;", not "<")
const entityRegExp: RegExp = /&(lt|gt|quot|apos|amp|#[0-9]{1,7}|#x[0-9a-fA-F]{1,6});/g;

function decodeEntity(reference: string, name: string): string {
  if (name.charCodeAt(0) !== 35) {
    return namedEntities[name];
  }
  // character reference: &#65; or &#x41;
  const code: number = name[1] === 'x' ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
  // a reference to a character XML does not allow (NUL and other controls, a surrogate half,
  // U+FFFE/U+FFFF, past U+10FFFF) is a well-formedness error (XML 1.0, 4.1 and 2.2)
  const allowed: boolean =
    code === 0x9 ||
    code === 0xa ||
    code === 0xd ||
    (code >= 0x20 && code <= 0xd7ff) ||
    (code >= 0xe000 && code <= 0xfffd) ||
    (code >= 0x10000 && code <= 0x10ffff);
  if (!allowed) {
    throw new Error(`Invalid character reference ${reference}`);
  }
  return String.fromCodePoint(code);
}

// the characters of names (XML 1.0, 2.3): letters of any script, then digits and marks as well
const attributeNameStartRegExp: RegExp = /[:_\p{L}\p{Nl}]/gu;
const attributeNameRestRegExp: RegExp = /[-.:_\u00b7\p{L}\p{M}\p{N}]*/uy;

function skipSpaces(text: string, from: number): number {
  let i: number = from;
  while (i < text.length && /\s/.test(text[i])) {
    i++;
  }
  return i;
}

/**
 * The next `name="value"` / `name='value'` in a tag from `from` on, or null when no name is left.
 * A name without a value is returned without `value`, with `end` after the name, so the caller
 * resumes there. Same matches as the former /(name)\s*=\s*"([^"]*)"|.../g RegExp, but every
 * character is read once: the RegExp retried each failed name from every one of its characters,
 * so a long run of name characters without "=" cost quadratic time (40 KB took ~4 s).
 */
function nextAttribute(text: string, from: number): XmlAttribute | null {
  attributeNameStartRegExp.lastIndex = from;
  const start: RegExpExecArray | null = attributeNameStartRegExp.exec(text);
  if (start === null) {
    return null;
  }
  attributeNameRestRegExp.lastIndex = start.index + start[0].length;
  attributeNameRestRegExp.exec(text);
  const nameEnd: number = attributeNameRestRegExp.lastIndex;
  const name: string = text.slice(start.index, nameEnd);
  // a match starting later inside the same name would end at the same place, so it fails too
  let i: number = skipSpaces(text, nameEnd);
  if (text[i] === '=') {
    i = skipSpaces(text, i + 1);
    const quote: string = text[i];
    if (quote === '"' || quote === "'") {
      const close: number = text.indexOf(quote, i + 1);
      if (close !== -1) {
        return { name, value: text.slice(i + 1, close), end: close + 1 };
      }
    }
  }
  return { name, end: nameEnd };
}

type XmlTag = { name: string; attributes: string; selfClosing: boolean; end: number };

const tagNameRegExp: RegExp = /[:_\p{L}\p{Nl}][-.:_\u00b7\p{L}\p{M}\p{N}]*/uy;
const tagTextRegExp: RegExp = /[^>"']*/y;

/**
 * The opening tag at `start` (a '<'), or null when it is malformed. A quoted attribute value may hold
 * '>' (XML 1.0, 2.4): the tag ends at the first '>' outside quotes; one whose quotes do not pair up
 * ends at its first '>'. Every character is read at most twice. The RegExp used before tried a run of
 * whitespace in every possible split, so `<a`, 100 KB of spaces and a quote took about 10 seconds.
 */
function readTag(xml: string, start: number): XmlTag | null {
  tagNameRegExp.lastIndex = start + 1;
  const name: RegExpExecArray | null = tagNameRegExp.exec(xml);
  if (name === null) {
    return null;
  }
  const nameEnd: number = tagNameRegExp.lastIndex;
  const next: string | undefined = xml[nameEnd];
  if (next !== '>' && !(next === '/' && xml[nameEnd + 1] === '>') && !(next !== undefined && /\s/.test(next))) {
    return null;
  }
  let close: number = -1;
  let i: number = nameEnd;
  while (i < xml.length) {
    tagTextRegExp.lastIndex = i;
    tagTextRegExp.exec(xml);
    i = tagTextRegExp.lastIndex;
    if (xml[i] === '>') {
      close = i;
      break;
    }
    const quoteEnd: number = i < xml.length ? xml.indexOf(xml[i], i + 1) : -1;
    if (quoteEnd === -1) {
      break;
    }
    i = quoteEnd + 1;
  }
  if (close === -1) {
    close = xml.indexOf('>', nameEnd);
    if (close === -1) {
      return null;
    }
  }
  const selfClosing: boolean = close > nameEnd && xml[close - 1] === '/';
  return {
    name: name[0],
    attributes: xml.slice(nameEnd, selfClosing ? close - 1 : close),
    selfClosing,
    end: close + 1,
  };
}

export function xmlParser(xmlInput: string): XmlObject {
  let xml: string = xmlInput;
  let pos: number = 0;

  // the <?xml ...?> declaration is a processing instruction like the others, skipped where it stands:
  // removing every "<?xml...?>" in the text also removed it from CDATA sections, which are data
  // comments are skipped where they stand (skipComment): removing every "<!--...-->" in the text
  // also removed them from CDATA sections, which are data
  xml = xml.trim();

  if (!xml) {
    return {};
  }

  function skipWhitespace(): void {
    while (pos < xml.length && /\s/.test(xml[pos])) {
      pos++;
    }
  }

  // a processing instruction (<?target data?>) carries nothing for the data: it is skipped wherever
  // XML allows one, before and after the root element and inside elements (XML 1.0, 2.6)
  function skipProcessingInstruction(): boolean {
    if (!xml.startsWith('<?', pos)) {
      return false;
    }
    const end: number = xml.indexOf('?>', pos + 2);
    if (end === -1) {
      throw new Error(`Unterminated processing instruction at position ${pos}`);
    }
    pos = end + 2;
    return true;
  }

  function skipComment(): boolean {
    if (!xml.startsWith('<!--', pos)) {
      return false;
    }
    const end: number = xml.indexOf('-->', pos + 4);
    if (end === -1) {
      throw new Error(`Unterminated comment at position ${pos}`);
    }
    pos = end + 3;
    return true;
  }

  // whitespace and the markup allowed around the root element
  function skipMisc(): void {
    for (;;) {
      skipWhitespace();
      if (!skipProcessingInstruction() && !skipComment()) {
        return;
      }
    }
  }

  function parseAttributes(tagContent: string): { [key: string]: string } {
    const attrs: { [key: string]: string } = {};
    const seen: Set<string> = new Set();
    let i: number = 0;
    for (;;) {
      const attribute: XmlAttribute | null = nextAttribute(tagContent, i);
      if (attribute === null) {
        break;
      }
      if (attribute.value !== undefined) {
        // XML 1.0, 3.1: an attribute name appears once per element
        if (seen.has(attribute.name)) {
          const shown: string = attribute.name.length > 64 ? `${attribute.name.slice(0, 64)}...` : attribute.name;
          throw new Error(`Attribute "${shown}" repeated`);
        }
        seen.add(attribute.name);
        if (!isUnsafeKey(attribute.name)) {
          attrs[attribute.name] = decodeEntities(attribute.value);
        }
      }
      i = attribute.end;
    }
    return attrs;
  }

  function decodeEntities(str: string): string {
    return removeSections(str, '<![CDATA[', ']]>', true).replace(entityRegExp, decodeEntity);
  }

  function resolveScope(
    rawAttrs: { [key: string]: string },
    parentScope: NamespaceScope,
  ): { scope: NamespaceScope; dataAttrs: { [key: string]: string } } {
    const scope: NamespaceScope = {
      defaultUri: parentScope.defaultUri,
      prefixes: parentScope.prefixes,
    };
    const dataAttrs: { [key: string]: string } = {};

    for (const [
      key,
      value,
    ] of Object.entries(rawAttrs)) {
      if (key === 'xmlns') {
        scope.defaultUri = value;
      } else if (key.startsWith('xmlns:')) {
        const prefix = key.slice('xmlns:'.length);
        if (scope.prefixes === parentScope.prefixes) {
          scope.prefixes = Object.create(parentScope.prefixes);
        }
        scope.prefixes[prefix] = value;
      } else {
        dataAttrs[key] = value;
      }
    }

    return { scope, dataAttrs };
  }

  function resolveTagNamespace(
    tagName: string,
    scope: NamespaceScope,
  ): { localName: string; namespaceUri: string | null } {
    const colonIndex = tagName.indexOf(':');

    if (colonIndex === -1) {
      return { localName: tagName, namespaceUri: scope.defaultUri };
    }

    const prefix: string = tagName.slice(0, colonIndex);
    const localName: string = tagName.slice(colonIndex + 1);
    const namespaceUri: string = scope.prefixes[prefix] ?? null;

    return { localName, namespaceUri };
  }

  function addChild(parent: XmlObject, key: string, value: XmlValue): void {
    if (isUnsafeKey(key)) {
      return;
    }
    if (Object.prototype.hasOwnProperty.call(parent, key)) {
      const existing = parent[key];
      if (Array.isArray(existing)) {
        existing.push(value);
      } else {
        parent[key] = [
          existing,
          value,
        ];
      }
    } else {
      parent[key] = value;
    }
  }

  // length of `</tagName>` (whitespace allowed before '>') at pos, or 0. Compared as a string:
  // compiling a RegExp per element costs a regexp compilation for every distinct tag name, and
  // when that compilation runs out of stack V8 aborts the process instead of throwing.
  function closingTagLength(tagName: string): number {
    if (!xml.startsWith('</', pos) || !xml.startsWith(tagName, pos + 2)) {
      return 0;
    }
    let end: number = pos + 2 + tagName.length;
    while (end < xml.length && /\s/.test(xml[end])) {
      end++;
    }
    return xml[end] === '>' ? end + 1 - pos : 0;
  }

  function parseElement(
    parentScope: NamespaceScope,
    depth: number = 1,
  ):
    | [
        string,
        XmlValue,
      ]
    | null {
    skipWhitespace();

    if (xml[pos] !== '<') {
      return null;
    }
    if (depth > MAX_XML_DEPTH) {
      throw new Error(`Elements are nested deeper than ${MAX_XML_DEPTH} levels`);
    }

    const tag: XmlTag | null = readTag(xml, pos);
    if (tag === null) {
      // the message reaches the client: the position only, never the request content
      throw new Error(`Malformed XML near position ${pos}`);
    }
    const { name: rawTagName, attributes: rawAttrsText, selfClosing } = tag;
    pos = tag.end;

    const rawAttrs: Record<string, string> = parseAttributes(rawAttrsText);
    const { scope, dataAttrs } = resolveScope(rawAttrs, parentScope);
    const { localName, namespaceUri } = resolveTagNamespace(rawTagName, scope);
    const hasAttrs: boolean = Object.keys(dataAttrs).length > 0;

    if (selfClosing) {
      // <b/> is the same element as <b></b> (XML 1.0, 3.1): without attributes, both are the empty
      // string, so a validator sees the same value whichever way the client wrote it
      if (!hasAttrs) {
        return [
          localName,
          '',
        ];
      }
      return [
        localName,
        markXmlElement({ '@ns': namespaceUri as unknown as string, '@attrs': dataAttrs }),
      ];
    }

    const children: XmlObject = markXmlElement({});
    let textContent = '';
    // where the CDATA text starts and ends in textContent: only the text around it is trimmed
    let literalStart: number = -1;
    let literalEnd: number = -1;
    let sawChildElement: boolean = false;
    let closed: boolean = false;

    while (pos < xml.length) {
      skipWhitespace();

      const closeLength: number = closingTagLength(rawTagName);
      if (closeLength) {
        pos += closeLength;
        closed = true;
        break;
      }

      if (xml[pos] === '<') {
        if (skipProcessingInstruction() || skipComment()) {
          continue;
        }
        if (xml.slice(pos, pos + 9) === '<![CDATA[') {
          const end = xml.indexOf(']]>', pos);
          if (end === -1) {
            throw new Error('Unterminated CDATA section');
          }
          // CDATA is literal: no entity decoding
          if (literalStart === -1) {
            literalStart = textContent.length;
          }
          textContent += xml.slice(pos + 9, end);
          literalEnd = textContent.length;
          pos = end + 3;
          continue;
        }

        const child = parseElement(scope, depth + 1);
        if (child) {
          const [
            childName,
            childValue,
          ] = child;
          sawChildElement = true;
          addChild(children, childName, childValue);
        }
      } else {
        const nextTag = xml.indexOf('<', pos);
        const end = nextTag === -1 ? xml.length : nextTag;
        textContent += decodeEntities(xml.slice(pos, end));
        pos = end;
      }
    }

    if (!closed) {
      // a name has name characters only, but its length is the client's: cut it to stay readable
      throw new Error(`Unclosed element <${rawTagName.length > 64 ? `${rawTagName.slice(0, 64)}...` : rawTagName}>`);
    }

    const trimmedText: string =
      literalStart === -1
        ? textContent.trim()
        : textContent.slice(0, literalStart).trimStart() +
          textContent.slice(literalStart, literalEnd) +
          textContent.slice(literalEnd).trimEnd();

    if (sawChildElement) {
      children['@ns'] = namespaceUri as unknown as string;
      if (hasAttrs) {
        children['@attrs'] = dataAttrs;
      }
      // mixed content (<p>Total: <b>5</b> EUR</p>): the text pieces around the children, joined
      if (trimmedText) {
        children['#text'] = trimmedText;
      }
      return [
        localName,
        children,
      ];
    }

    // Leaf node (no child elements). If there are no attributes, return a plain
    // string for ergonomics — the common case for payment-message field values
    // like <IBAN>...</IBAN> or <MsgId>...</MsgId>. Namespace on a plain-string
    // leaf is recoverable from its parent's "@ns", since a leaf can't redeclare
    // scope for anything beneath it (it has no children).
    if (!hasAttrs) {
      return [
        localName,
        trimmedText,
      ];
    }

    const leaf: XmlObject = markXmlElement({ '@ns': namespaceUri as unknown as string, '@attrs': dataAttrs });
    if (trimmedText) {
      leaf['#text'] = trimmedText;
    }

    return [
      localName,
      leaf,
    ];
  }

  const rootScope: NamespaceScope = { defaultUri: null, prefixes: Object.create(null) };
  const root: XmlObject = {};
  skipMisc();
  if (pos >= xml.length) {
    return {};
  }
  if (xml[pos] !== '<') {
    throw new Error('Text before the root element');
  }
  const rootElement = parseElement(rootScope);
  // a document has exactly one root (comments and processing instructions are skipped)
  skipMisc();
  if (pos < xml.length) {
    throw new Error(`Content after the root element at position ${pos}`);
  }

  if (rootElement) {
    const [
      rootName,
      rootValue,
    ] = rootElement;
    if (!isUnsafeKey(rootName)) {
      root[rootName] = rootValue;
    }
  }

  return root;
}
