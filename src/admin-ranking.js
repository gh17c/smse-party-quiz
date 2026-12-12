export async function readRankedStudents(readPage, pageSize) {
  const firstPage = await readPage(0);
  const students = firstPage.students.slice();
  const pageCount = Math.ceil(firstPage.total / pageSize);
  for (let page = 1; page < pageCount; page++) {
    const result = await readPage(page);
    students.push(...result.students);
  }

  const scored = students
    .filter(({ latest_test_score }) => latest_test_score != null)
    .sort((a, b) => Number(b.latest_test_score) - Number(a.latest_test_score));
  let rank = 0;
  return scored.map((student, index) => {
    if (index === 0 || Number(student.latest_test_score) !== Number(scored[index - 1].latest_test_score)) {
      rank = index + 1;
    }
    return { ...student, rank };
  });
}
