import {
  afterEach, describe, expect, it, vi,
} from 'vitest';
import { push, remove } from './queue';

const state = vi.hoisted(() => ({ value: [] }));
vi.mock('/imports/ui/core/local-states/createUseLocalState', () => ({
  default: () => [
    () => [state.value],
    (value) => { state.value = value; },
    () => state.value,
  ],
}));

const ids = () => state.value.map(({ id }) => id);

describe('the queue of screen reader alerts', () => {
  afterEach(() => { state.value = []; });

  it('keeps only the latest alert of a topic, and all without one', () => {
    push({ id: 'a', text: 'message' });
    push({ id: 'b', text: 'slide 2', topic: 'slide' });
    push({ id: 'c', text: 'message' });
    push({ id: 'd', text: 'slide 3', topic: 'slide' });
    expect(ids()).toEqual(['a', 'c', 'd']);
  });

  it('removes the alert whose time is over, not the one that replaced it', () => {
    push({ id: 'a', text: 'slide 2', topic: 'slide' });
    push({ id: 'b', text: 'slide 3', topic: 'slide' });
    remove('a');
    expect(ids()).toEqual(['b']);
    remove('b');
    expect(ids()).toEqual([]);
  });
});
