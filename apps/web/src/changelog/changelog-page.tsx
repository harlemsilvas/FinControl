import type { ReactElement } from 'react';
import { environment } from '../config/environment';
import changelogSource from './CHANGELOG.md?raw';
import { parseChangelog } from './parse-changelog';

const entries = parseChangelog(changelogSource);

function formatDate(value: string): string {
  return new Intl.DateTimeFormat('pt-BR', { timeZone: 'UTC', dateStyle: 'long' }).format(new Date(`${value}T00:00:00Z`));
}

export function ChangelogPage(): ReactElement {
  return (
    <div className="mx-auto grid max-w-3xl gap-5">
      <header>
        <h1 className="text-2xl font-black tracking-tight text-slate-950">Histórico de atualizações</h1>
        <p className="mt-1 text-sm text-slate-500">Versão em uso: {environment.VITE_APP_VERSION} · release {environment.VITE_RELEASE_ID}</p>
      </header>
      {entries.map((entry) => {
        const installed = entry.version === environment.VITE_APP_VERSION;
        return (
          <article key={entry.version} className={`rounded-2xl border bg-white p-5 shadow-sm ${installed ? 'border-teal-500' : 'border-slate-200'}`}>
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <h2 className="text-lg font-black text-slate-950">Versão {entry.version}</h2>
              <span className="text-sm text-slate-500">{formatDate(entry.date)}</span>
              {entry.release ? <span className="text-xs text-slate-400">release {entry.release}</span> : null}
              {installed ? <span className="rounded-full bg-teal-50 px-2 py-0.5 text-xs font-bold text-teal-700">Em uso</span> : null}
            </div>
            {entry.sections.map((section) => (
              <section key={section.title} className="mt-3">
                <h3 className="text-sm font-bold text-slate-700">{section.title}</h3>
                <ul className="mt-1 list-disc space-y-1 pl-5 text-sm text-slate-700">
                  {section.items.map((item) => <li key={item}>{item}</li>)}
                </ul>
              </section>
            ))}
          </article>
        );
      })}
    </div>
  );
}
