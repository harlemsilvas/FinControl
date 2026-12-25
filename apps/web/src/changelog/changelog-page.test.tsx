import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ChangelogPage } from './changelog-page';

describe('ChangelogPage', () => {
  it('lista as versões com suas seções', () => {
    render(<ChangelogPage />);
    expect(screen.getByRole('heading', { name: 'Histórico de atualizações' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Versão 0.4.0' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Versão 0.1.0' })).toBeInTheDocument();
    expect(screen.getAllByRole('heading', { name: 'Segurança' }).length).toBeGreaterThan(0);
  });
});
