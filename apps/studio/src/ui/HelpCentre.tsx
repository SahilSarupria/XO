/**
 * M6 — the help centre: getting started, how XO decides, privacy in plain words, and the rest of what people ask. Searchable,
 * one article at a time, each with its related articles. It opens beside the work from the sidebar's Help, and as its own page at
 * `/help` (and `/help/<article>`) for anyone, signed in or not, so a link to an article can be sent to someone who has not joined.
 */
import { useEffect, useId, useState } from 'react';
import { HELP_ARTICLES, HELP_GROUPS, articleById, searchHelp, type HelpArticle } from '../help/articles';

export function HelpCentre(props: { article?: string | undefined; onOpen?: (id: string | undefined) => void }) {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState<string | undefined>(props.article);
  const searchId = useId();
  useEffect(() => setOpen(props.article), [props.article]);
  const go = (id: string | undefined) => {
    setOpen(id);
    props.onOpen?.(id);
  };
  const a = open !== undefined ? articleById(open) : undefined;
  if (a !== undefined) return <Article article={a} onBack={() => go(undefined)} onOpen={go} />;
  const found = searchHelp(query);
  return (
    <div className="help stack">
      {open !== undefined ? <p role="status">That help article no longer exists. Here are all the topics.</p> : null}
      <div className="help-search">
        <label htmlFor={searchId} className="k-label">
          Search help
        </label>
        <input
          id={searchId}
          className="k-input"
          type="search"
          value={query}
          placeholder="For example: approvals, privacy, invite"
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>
      {query.trim() !== '' && found.length === 0 ? (
        <p role="status">Nothing in help matches “{query.trim()}”. Try fewer or different words.</p>
      ) : null}
      {HELP_GROUPS.map((g) => {
        const list = found.filter((x) => x.group === g);
        if (list.length === 0) return null;
        return (
          <section key={g} className="help-group" aria-label={g}>
            <h3 className="help-group-h">{g}</h3>
            <ul className="help-list bare-list">
              {list.map((x) => (
                <li key={x.id}>
                  <button type="button" className="help-link" onClick={() => go(x.id)}>
                    <span className="help-link-title">{x.title}</span>
                    <span className="help-link-summary">{x.summary}</span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

function Article(props: { article: HelpArticle; onBack: () => void; onOpen: (id: string) => void }) {
  const a = props.article;
  const related = a.related.map(articleById).filter((x): x is HelpArticle => x !== undefined);
  return (
    <article className="help-article stack" aria-labelledby={`help-${a.id}`}>
      <button type="button" className="k-link help-back" onClick={props.onBack}>
        ← All help topics
      </button>
      <h2 id={`help-${a.id}`} className="help-title">
        {a.title}
      </h2>
      <p className="help-lede">{a.summary}</p>
      {a.sections.map((s) => (
        <section key={s.heading} className="help-section">
          <h3>{s.heading}</h3>
          {(s.paragraphs ?? []).map((p) => (
            <p key={p}>{p}</p>
          ))}
          {s.steps !== undefined ? (
            <ol>
              {s.steps.map((x) => (
                <li key={x}>{x}</li>
              ))}
            </ol>
          ) : null}
          {s.points !== undefined ? (
            <ul>
              {s.points.map((x) => (
                <li key={x}>{x}</li>
              ))}
            </ul>
          ) : null}
        </section>
      ))}
      {related.length > 0 ? (
        <nav aria-label="Related help" className="help-related">
          <h3>Related</h3>
          <ul className="bare-list">
            {related.map((r) => (
              <li key={r.id}>
                <button type="button" className="k-link" onClick={() => props.onOpen(r.id)}>
                  {r.title}
                </button>
              </li>
            ))}
          </ul>
        </nav>
      ) : null}
    </article>
  );
}

/** The help article a path names (`/help`, `/help/<id>`), or undefined when the path is not help. */
export function helpRoute(pathname: string): { readonly article?: string } | undefined {
  const m = /^\/help(?:\/([a-z0-9-]+))?\/?$/.exec(pathname);
  if (m === null) return undefined;
  return m[1] !== undefined ? { article: m[1] } : {};
}

/** `/help` as its own page, for anyone: the help centre with a way back to Studio. Moving between articles keeps the address. */
export function HelpPage(props: { article?: string | undefined; signedIn: boolean; onLeave: () => void }) {
  const [article, setArticle] = useState(props.article);
  useEffect(() => {
    const onPop = () => setArticle(helpRoute(window.location.pathname)?.article);
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);
  useEffect(() => {
    const a = article !== undefined ? articleById(article) : undefined;
    document.title = a !== undefined ? `${a.title} · XO help` : 'XO help';
  }, [article]);
  return (
    <main className="help-page">
      <header className="help-page-head">
        <p className="help-brand">XO help</p>
        <button type="button" className="k-link" onClick={props.onLeave}>
          {props.signedIn ? 'Back to Studio' : 'Sign in'}
        </button>
      </header>
      {article === undefined ? (
        <>
          <h1>How can we help?</h1>
          <p className="help-lede">{HELP_ARTICLES.length} short articles on using XO, in plain words.</p>
        </>
      ) : null}
      <HelpCentre
        article={article}
        onOpen={(id) => {
          setArticle(id);
          window.history.pushState(null, '', id === undefined ? '/help' : `/help/${id}`);
          // a new article starts at its top (scrollingElement is missing in some embedded browsers)
          const page = document.scrollingElement ?? document.documentElement;
          if (page !== null && page !== undefined) page.scrollTop = 0;
        }}
      />
    </main>
  );
}
