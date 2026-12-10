/** Daily-question and progress rules. Copied to app/js/progress.js by scripts/sync-questions.mjs. */

export function optionalOn(value) {
  if (Array.isArray(value)) return value.map(String).map((s) => s.trim()).filter(Boolean);
  return String(value || "")
    .split(/[,|]/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export function chaptersFor(bank, optionalValue) {
  const on = new Set(optionalOn(optionalValue));
  return bank.chapters.filter((ch) => !ch.optional || on.has(ch.id));
}

export function questionsFor(bank, optionalValue) {
  const chapters = chaptersFor(bank, optionalValue);
  const order = new Map(chapters.map((c, i) => [c.id, i]));
  return bank.questions
    .map((q, i) => ({ q, i }))
    .filter((row) => order.has(row.q.chapterId))
    .sort((a, b) => {
      const d = order.get(a.q.chapterId) - order.get(b.q.chapterId);
      return d || a.i - b.i;
    })
    .map((row) => row.q);
}

export function answerMap(answers) {
  const map = new Map();
  for (const answer of answers || []) map.set(answer.questionId, answer);
  return map;
}

export function isAnswered(answer) {
  return !!(answer && answer.status === "answered");
}

export function isSkipped(answer) {
  return !!(answer && answer.status === "skipped");
}

/** First enabled question that is neither answered nor set aside. */
export function todayQuestionId(questions, answers) {
  const map = answerMap(answers);
  for (const question of questions) {
    const answer = map.get(question.id);
    if (!isAnswered(answer) && !isSkipped(answer)) return question.id;
  }
  return null;
}

export function skippedIds(questions, answers) {
  const map = answerMap(answers);
  return questions.filter((q) => isSkipped(map.get(q.id))).map((q) => q.id);
}

export function progressSummary(questions, answers) {
  const map = answerMap(answers);
  const chapters = new Map();
  let answered = 0;
  let skipped = 0;
  for (const question of questions) {
    if (!chapters.has(question.chapterId)) {
      chapters.set(question.chapterId, { id: question.chapterId, total: 0, answered: 0, skipped: 0 });
    }
    const row = chapters.get(question.chapterId);
    row.total += 1;
    const answer = map.get(question.id);
    if (isAnswered(answer)) {
      answered += 1;
      row.answered += 1;
    } else if (isSkipped(answer)) {
      skipped += 1;
      row.skipped += 1;
    }
  }
  return { answered, skipped, total: questions.length, chapters: [...chapters.values()] };
}
