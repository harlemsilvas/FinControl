import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8');
const versionOf = (path: string): string => (JSON.parse(read(path)) as { version: string }).version;

describe('versão do sistema', () => {
  it('a versão mais recente do CHANGELOG é a dos três package.json (evita rodapé desatualizado)', () => {
    const latest = /^## \[(\d+\.\d+\.\d+)\]/m.exec(read('../../web/src/changelog/CHANGELOG.md'))?.[1];
    expect(latest).toBeDefined();
    expect(versionOf('../../../package.json')).toBe(latest);
    expect(versionOf('../package.json')).toBe(latest);
    expect(versionOf('../../web/package.json')).toBe(latest);
  });
});
