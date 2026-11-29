export interface TestSource {
  readonly path: string;
  readonly source: string;
}

const FOCUSED_OR_SKIPPED_CALL = /\b(?:test|it|describe)\s*\.\s*(?:todo|skip|only)\s*\(/;

export function inspectAcceptance(
  requiredFiles: readonly string[],
  sources: readonly TestSource[],
  hasEntries: boolean,
): string[] {
  const problems: string[] = [];
  if (!hasEntries) {
    problems.push(
      "Missing required Vite multi-page entries (index.html or tools/score-import/index.html).",
    );
  }
  const byRel = new Set(sources.map((s) => s.path));
  for (const req of requiredFiles) {
    if (!byRel.has(req)) {
      problems.push(`Missing required test suite file: ${req}`);
    }
  }
  for (const file of sources) {
    if (FOCUSED_OR_SKIPPED_CALL.test(file.source)) {
      problems.push(`Disallowed .todo, .skip, or .only call in ${file.path}`);
    }
    if (!/\b(?:test|it)\s*\(/.test(file.source)) {
      problems.push(`Test file ${file.path} contains no active test(...) declarations.`);
    }
  }
  return problems;
}
