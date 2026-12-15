import test from 'node:test';
import assert from 'node:assert/strict';
import { mapGenre, CATEGORIES } from '../src/services/ai/taxonomy.js';
import { classify as classifyTitle } from '../src/services/ai/classifier.js';

test('maps raw genres to canonical categories', () => {
  assert.equal(mapGenre('Science Fiction'), 'Sci-Fi');
  assert.equal(mapGenre('sci-fi'), 'Sci-Fi');
  assert.equal(mapGenre('Kids'), 'Family');
  assert.equal(mapGenre('Action'), 'Action');
  assert.equal(mapGenre('Soap Opera'), null);
});

test('classify caps at 2 categories, priority first', () => {
  const result = classifyTitle({ name: 'X', genres: ['Comedy', 'Horror', 'Action'], type: 'movie' });
  assert.equal(result.length, 2);
  assert.equal(result[0], 'Horror');
});

test('keyword fallback when genres are missing', () => {
  assert.ok(classifyTitle({ name: 'Love at First Sight', genres: [], type: 'movie' }).includes('Romance'));
  assert.ok(classifyTitle({ name: 'Space Robot Future', genres: [], type: 'movie' }).includes('Sci-Fi'));
  assert.deepEqual(classifyTitle({ name: 'Untitled', genres: [], type: 'movie' }), []);
});
