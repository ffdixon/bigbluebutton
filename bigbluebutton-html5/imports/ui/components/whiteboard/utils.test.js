import { describe, expect, it } from 'vitest';
import { getDifferences } from './utils';

// The merge akka applies to an update (WhiteboardModel.deepMerge): maps merge key by key,
// anything else, arrays included, is replaced.
const isMap = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const serverMerge = (before, diff) => {
  if (!isMap(before) || !isMap(diff)) return diff;
  const merged = { ...before };
  Object.keys(diff).forEach((key) => {
    merged[key] = key in before ? serverMerge(before[key], diff[key]) : diff[key];
  });
  return merged;
};

const segment = (from, to) => ({ type: 'free', points: [{ x: from, y: 0 }, { x: to, y: 0 }] });
const stroke = (segments, rest = {}) => ({
  id: 'shape:a', type: 'draw', x: 0, y: 0, ...rest, props: { color: 'black', segments },
});

// These pin the behaviour found before the diff was fixed.
describe('current shape diff', () => {
  it('B: misses the previous shape, because container.jsx passes an array', () => {
    const before = stroke([segment(0, 1)]);
    const after = { ...before, x: 5 };
    const shapesProp = [before];

    expect(shapesProp[before.id]).toBeUndefined();
    // the whole record goes out for a one-field change
    expect(getDifferences(shapesProp[before.id], after)).toEqual(after);
    expect(getDifferences(before, after)).toEqual({ x: 5 });
  });

  it('C: a stroke extension keeps only the new segment once merged', () => {
    const first = segment(0, 1);
    const second = segment(1, 2);
    const before = stroke([first]);
    const after = stroke([first, second]);
    const diff = getDifferences(before, after);

    expect(diff.props.segments).toEqual([second]);
    expect(serverMerge(before, diff).props.segments).toEqual([second]);
  });

  it('C: removing the last item of an array sends an empty array', () => {
    const kept = segment(0, 1);
    const diff = getDifferences(stroke([kept, segment(1, 2)]), stroke([kept]));
    expect(diff.props.segments).toEqual([]);
  });

  it('D: a removed key is not in the diff and survives the merge', () => {
    const arrow = (start) => ({ id: 'shape:b', type: 'arrow', props: { start } });
    const before = arrow({ type: 'binding', boundShapeId: 'shape:a', isExact: false });
    const after = arrow({ type: 'point', x: 1, y: 2 });
    const diff = getDifferences(before, after);

    expect(diff.props.start).toEqual({ type: 'point', x: 1, y: 2 });
    expect(serverMerge(before, diff).props.start.boundShapeId).toBe('shape:a');
  });
});
