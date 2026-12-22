type Line = { id: string; name: string | null; is_active?: boolean | null };

const normalize = (name: string | null) => (name ?? '').trim().replace(/\s+/g, ' ').toLowerCase();

/** The line already using this name, ignoring case and spacing. An active one wins over a hidden one. */
export function findLineByName<T extends Line>(lines: T[], name: string): T | null {
  const matches = lines.filter((line) => normalize(line.name) === normalize(name));
  return matches.find((line) => line.is_active) ?? matches[0] ?? null;
}

export function withLine<T extends Line>(lines: T[], line: T): T[] {
  return [...lines.filter((existing) => existing.id !== line.id), line].sort((a, b) =>
    (a.name ?? '').localeCompare(b.name ?? ''),
  );
}
