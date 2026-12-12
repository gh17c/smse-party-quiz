import assert from 'node:assert/strict';
import test from 'node:test';
import { readRankedStudents } from '../src/admin-ranking.js';

test('ranks all roster pages, ties equal scores, and excludes missing scores', async () => {
  const pages = [
    [{ student_id: '001', latest_test_score: 70 }, { student_id: '002', latest_test_score: null }],
    [{ student_id: '003', latest_test_score: 95 }, { student_id: '004', latest_test_score: '95.0' }],
    [{ student_id: '005', latest_test_score: 0 }],
  ];
  const calls = [];
  const students = await readRankedStudents(async (index) => {
    calls.push(index);
    return { students: pages[index], total: 5 };
  }, 2);
  assert.deepEqual(calls, [0, 1, 2]);
  assert.deepEqual(students.map(({ student_id, rank }) => [student_id, rank]), [
    ['003', 1], ['004', 1], ['001', 3], ['005', 4],
  ]);
});
