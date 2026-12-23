import { describe, it, expect } from 'vitest';
import { parseInline, parseSimpleMarkdown } from '../simpleMarkdown';

describe('simpleMarkdown', () => {
  it('negrita, cursiva y código dentro de una línea', () => {
    expect(parseInline('El pasado de **go** es *went* y `did`.')).toEqual([
      { text: 'El pasado de ' },
      { text: 'go', bold: true },
      { text: ' es ' },
      { text: 'went', italic: true },
      { text: ' y ' },
      { text: 'did', code: true },
      { text: '.' },
    ]);
  });

  it('no confunde un asterisco suelto con cursiva', () => {
    expect(parseInline('2 * 3 = 6')).toEqual([{ text: '2 * 3 = 6' }]);
  });

  it('párrafos, listas con viñetas y numeradas', () => {
    const blocks = parseSimpleMarkdown('Hola:\nsegunda línea\n\n- uno\n- **dos**\n\n1. Abrí el chat\n2. Grabá');
    expect(blocks.map(block => block.type)).toEqual(['p', 'ul', 'ol']);
    expect(blocks[0].lines).toHaveLength(2);
    expect(blocks[1].items[1].parts).toEqual([{ text: 'dos', bold: true }]);
    expect(blocks[2].items.map(item => item.number)).toEqual([1, 2]);
  });

  it('una sublista con sangría queda dentro de la lista con su nivel', () => {
    const blocks = parseSimpleMarkdown('- **do**: acciones\n  *Ejemplos*:\n  - do the homework\n  - do exercise\n- **make**: crear');
    expect(blocks).toHaveLength(1);
    const items = blocks[0].items;
    expect(items.map(item => item.indent)).toEqual([0, 1, 1, 0]);
    // La línea con sangría sin viñeta continúa el ítem anterior
    expect(items[0].parts.some(part => part.italic && part.text === 'Ejemplos')).toBe(true);
  });

  it('el HTML queda como texto (nunca se interpreta)', () => {
    const blocks = parseSimpleMarkdown('<img src=x onerror=alert(1)> **hola**');
    expect(blocks[0].lines[0][0]).toEqual({ text: '<img src=x onerror=alert(1)> ' });
  });

  it('los encabezados se muestran en negrita', () => {
    expect(parseSimpleMarkdown('## Resumen')[0].lines[0]).toEqual([{ text: 'Resumen', bold: true }]);
  });
});
