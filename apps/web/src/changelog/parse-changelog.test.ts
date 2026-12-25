import { describe, expect, it } from 'vitest';
import { parseChangelog } from './parse-changelog';

describe('parseChangelog', () => {
  it('lê versão, data, release e itens por seção', () => {
    const [entry] = parseChangelog('## [1.2.3] — 2026-01-02\nRelease: `abc123`\n\n### Corrigido\n- Item A\n- Item B\n');
    expect(entry).toEqual({ version: '1.2.3', date: '2026-01-02', release: 'abc123', sections: [{ title: 'Corrigido', items: ['Item A', 'Item B'] }] });
  });

  it('release é opcional e ignora o texto antes da primeira versão', () => {
    const entries = parseChangelog('# Título\n- solto\n## [0.2.0] — 2026-01-02\n### Adicionado\n- X\n## [0.1.0] — 2026-01-01\n');
    expect(entries.map((e) => e.version)).toEqual(['0.2.0', '0.1.0']);
    expect(entries[0]?.release).toBeUndefined();
  });
});
