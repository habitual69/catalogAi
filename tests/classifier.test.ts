import { expect, test } from 'vitest';
import { mapGenre } from '@/lib/ai/taxonomy';
import { classify as classifyTitle } from '@/lib/ai/classifier';

test('maps raw genres to canonical categories', () => {
  expect(mapGenre('Science Fiction')).toBe('Sci-Fi');
  expect(mapGenre('sci-fi')).toBe('Sci-Fi');
  expect(mapGenre('Kids')).toBe('Family');
  expect(mapGenre('Action')).toBe('Action');
  expect(mapGenre('Soap Opera')).toBeNull();
});

test('classify caps at 2 categories, priority first', () => {
  const result = classifyTitle({ name: 'X', genres: ['Comedy', 'Horror', 'Action'], type: 'movie' });
  expect(result.length).toBe(2);
  expect(result[0]).toBe('Horror');
});

test('keyword fallback when genres are missing', () => {
  expect(classifyTitle({ name: 'Love at First Sight', genres: [], type: 'movie' })).toContain('Romance');
  expect(classifyTitle({ name: 'Space Robot Future', genres: [], type: 'movie' })).toContain('Sci-Fi');
  expect(classifyTitle({ name: 'Untitled', genres: [], type: 'movie' })).toEqual([]);
});
