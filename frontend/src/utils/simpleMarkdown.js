/**
 * @file Markdown simple para las respuestas del asistente de IA
 * @description Entiende solo lo que el asistente usa: párrafos, listas ("- ", "* ", "1. ", con
 * sangría), **negrita**, *cursiva* / _cursiva_ y `código`. No genera HTML: devuelve bloques que el
 * componente dibuja con la plantilla de Vue, así que un texto con "<script>" se muestra tal cual.
 *
 * @typedef {{text: string, bold?: boolean, italic?: boolean, code?: boolean}} Part
 * @typedef {{type: 'p', lines: Part[][]}} Paragraph
 * @typedef {{type: 'ul'|'ol', items: {indent: number, parts: Part[], number?: number}[]}} List
 */

const INLINE = /(\*\*[^*\n]+?\*\*|`[^`\n]+?`|\*[^*\s][^*\n]*?\*|_[^_\s][^_\n]*?_)/g;

/**
 * "Hola **mundo** y `x`" -> [{text:'Hola '},{text:'mundo',bold:true},{text:' y '},{text:'x',code:true}]
 * @param {string} line
 * @returns {Part[]}
 */
export const parseInline = (line) => {
  const parts = [];
  let last = 0;
  for (const match of line.matchAll(INLINE)) {
    if (match.index > last) parts.push({ text: line.slice(last, match.index) });
    const token = match[0];
    if (token.startsWith('**')) parts.push({ text: token.slice(2, -2), bold: true });
    else if (token.startsWith('`')) parts.push({ text: token.slice(1, -1), code: true });
    else parts.push({ text: token.slice(1, -1), italic: true });
    last = match.index + token.length;
  }
  if (last < line.length) parts.push({ text: line.slice(last) });
  return parts;
};

const BULLET = /^(\s*)[-*•]\s+(.*)$/;
const NUMBERED = /^(\s*)(\d+)[.)]\s+(.*)$/;

/**
 * @param {string} text
 * @returns {Array<Paragraph|List>}
 */
export const parseSimpleMarkdown = (text) => {
  const blocks = [];
  let current = null;

  const close = () => {
    if (current) blocks.push(current);
    current = null;
  };

  for (const raw of String(text || '').replace(/\r\n/g, '\n').split('\n')) {
    // Los encabezados ("## Título") se muestran como texto en negrita
    const line = raw.replace(/^\s{0,3}#{1,6}\s+(.*)$/, '**$1**');
    if (!line.trim()) {
      close();
      continue;
    }

    const bullet = line.match(BULLET);
    const numbered = !bullet && line.match(NUMBERED);
    if (bullet || numbered) {
      const type = bullet ? 'ul' : 'ol';
      const indent = Math.min(3, Math.floor((bullet ? bullet[1] : numbered[1]).replace(/\t/g, '  ').length / 2));
      const content = bullet ? bullet[2] : numbered[3];
      // Una sublista de otro tipo queda dentro de la lista de afuera (solo cambia la sangría)
      if (!current || current.type === 'p' || (indent === 0 && current.type !== type)) {
        close();
        current = { type, items: [] };
      }
      current.items.push({ indent, parts: parseInline(content), ...(numbered && { number: Number(numbered[2]) }) });
      continue;
    }

    // Una línea con sangría debajo de un ítem continúa ese ítem
    if (current && current.type !== 'p' && /^\s+/.test(raw)) {
      const item = current.items[current.items.length - 1];
      item.parts.push({ text: ' ' }, ...parseInline(line.trim()));
      continue;
    }

    if (!current || current.type !== 'p') {
      close();
      current = { type: 'p', lines: [] };
    }
    current.lines.push(parseInline(line.trim()));
  }
  close();
  return blocks;
};
