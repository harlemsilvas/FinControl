export interface ChangelogSection { title: string; items: string[] }
export interface ChangelogEntry { version: string; date: string; release?: string; sections: ChangelogSection[] }

const heading = /^## \[(\d+\.\d+\.\d+)\] — (\d{4}-\d{2}-\d{2})\s*$/;

export function parseChangelog(markdown: string): ChangelogEntry[] {
  const entries: ChangelogEntry[] = [];
  let entry: ChangelogEntry | undefined;
  let section: ChangelogSection | undefined;
  for (const raw of markdown.split(/\r?\n/)) {
    const line = raw.trimEnd();
    const match = heading.exec(line);
    if (match) {
      entry = { version: match[1] as string, date: match[2] as string, sections: [] };
      section = undefined;
      entries.push(entry);
    } else if (!entry) {
      continue;
    } else if (line.startsWith('### ')) {
      section = { title: line.slice(4).trim(), items: [] };
      entry.sections.push(section);
    } else if (line.startsWith('- ') && section) {
      section.items.push(line.slice(2).trim());
    } else if (line.startsWith('Release:')) {
      entry.release = line.slice('Release:'.length).replaceAll('`', '').trim() || undefined;
    }
  }
  return entries;
}
