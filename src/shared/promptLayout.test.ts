import { describe, expect, it } from 'vitest';
import { applyLayout, cleanLayout, defaultOrder, EMPTY_LAYOUT, type LayoutSection, partLabel, partPlace, sectionOrder, shownOrder } from './promptLayout';

const section = (id: string, priority: number, text = id): LayoutSection => ({ id, text, position: 'system', priority });
const ids = (list: LayoutSection[]) => list.map((entry) => entry.id);

describe('prompt layout', () => {
  it('leaves sections and their order alone when nothing is set', () => {
    const list = [section('b', 20), section('a', 10), section('c', 30)];
    expect(applyLayout(list, EMPTY_LAYOUT)).toEqual(list);
    expect(ids([...list].sort(sectionOrder(EMPTY_LAYOUT)))).toEqual(['a', 'b', 'c']);
  });

  it('drops the parts turned off, with a trailing star matching a family of ids', () => {
    const list = [section('core:role', 0), section('lorebook:depth-2', 40), section('lorebook:depth-6', 40), section('memories:notes', 45)];
    expect(ids(applyLayout(list, { ...EMPTY_LAYOUT, off: ['lorebook:depth-*', 'memories:notes'] }))).toEqual(['core:role']);
  });

  it('puts the listed parts first in the listed order and the rest by priority', () => {
    const layout = { ...EMPTY_LAYOUT, order: ['c', 'a'] };
    const list = [section('a', 10), section('b', 20), section('c', 30), section('d', 5)];
    expect(ids([...list].sort(sectionOrder(layout)))).toEqual(['c', 'a', 'd', 'b']);
  });

  it('swaps in replacement wording only for a part that is present, and adds custom parts with text', () => {
    const layout = cleanLayout({ text: { a: 'New a', gone: 'x' }, custom: [{ id: 'one', label: 'One', text: 'Be brief.', place: 'atDepth', depth: 3 }, { id: 'empty', text: ' ' }] });
    const result = applyLayout([section('a', 10, 'Old a')], layout);
    expect(result.map((entry) => [entry.id, entry.text])).toEqual([['a', 'New a'], ['custom:one', 'Be brief.']]);
    expect(result[1]).toMatchObject({ position: 'atDepth', depth: 3 });
  });

  it('cleans junk, keeps one custom part per id and caps what it keeps', () => {
    const cleaned = cleanLayout({ order: ['a', 'a', 5, ''], off: 'x', text: { a: 3, b: 'ok' }, custom: [{ id: 'x y!', text: 't', place: 'weird', depth: -4 }, { id: 'xy', text: 'dup' }, 7] });
    expect(cleaned.order).toEqual(['a']);
    expect(cleaned.off).toEqual([]);
    expect(cleaned.text).toEqual({ b: 'ok' });
    expect(cleaned.custom).toEqual([{ id: 'xy', label: 'xy', text: 't', place: 'system', depth: 0 }]);
  });

  it('keeps the system parts ahead of the ones near the chat in the manager, and names each part', () => {
    const layout = cleanLayout({ order: ['core:reminder', 'core:user'], custom: [{ id: 'late', label: 'Late', text: 't', place: 'atDepth', role: 'user' }] });
    const shown = shownOrder(layout);
    expect(shown.indexOf('core:user')).toBeLessThan(shown.indexOf('core:reminder'));
    expect(shown.indexOf('custom:late')).toBeGreaterThan(shown.indexOf('core:reminder'));
    expect(layout.custom[0].role).toBe('user');
    expect(partLabel('lorebook:depth-3', layout)).toBe('Lorebook entries placed at a depth');
    expect(partLabel('custom:late', layout)).toBe('Late');
  });

  it('lists the parts for the manager: the saved order first, then the rest in default order', () => {
    const layout = cleanLayout({ order: ['core:user', 'custom:gone', 'core:role'], custom: [{ id: 'mine', text: 't' }] });
    const shown = shownOrder(layout);
    expect(shown.slice(0, 3)).toEqual(['core:main', 'core:user', 'core:role']);
    expect(shown).not.toContain('custom:gone');
    expect(shown.filter((id) => partPlace(id, layout) === 'system').at(-1)).toBe('custom:mine');
    expect(new Set(shown).size).toBe(shown.length);
    expect(shown.length).toBe(defaultOrder(layout).length);
  });
});
