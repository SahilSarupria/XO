import { useState } from 'react';
import type { ApiProblem } from '../../platform/client';
import { useQuery, useQueryCache, wsKey } from '../../platform/query';
import type { PictureWire, PinWire, ViewWire } from '../../platform/wire-pictures';
import { Icon } from '../icons';
import { ActionMenu } from '../kit';
import { loadedValue, ProblemNotice } from '../primitives';
import { useSession } from '../session';
import { Glance, headline, Moved } from './Picture';
import '../../styles/pictures.css';

function Tile(props: { title: string; picture: PictureWire; onOpen: () => void }) {
  const { picture: p } = props;
  const lead = headline(p);
  return (
    <button type="button" className="pic-tile" onClick={props.onOpen}>
      <span className="pic-tile-name">{props.title}</span>
      <span className="pic-tile-big">
        {lead}
        {p.value === undefined && p.points?.[0] !== undefined && p.as !== 'table' ? <small>{p.points[0].label}</small> : null}
        {p.each !== undefined ? <small>a {p.each}</small> : null}
        {p.was !== undefined ? <Moved now={p.value} was={p.was} /> : null}
      </span>
      <Glance picture={p} />
    </button>
  );
}

/** ADR 0131 — a few pictures of what is here, before anybody asked. A tap opens one in the chat, to go on from there. */
export function FirstLook(props: { workspaceId: string; most?: number; onPick: (title: string, view: ViewWire) => void }) {
  const { client } = useSession();
  const look = loadedValue(useQuery(wsKey(props.workspaceId, 'first-look'), () => client.firstLook(props.workspaceId)).state);
  if (look === undefined || look.pictures.length === 0) return null;
  return (
    <ul className="pic-tiles" aria-label="Pictures of your numbers">
      {look.pictures.slice(0, props.most ?? 3).map((x) => (
        <li key={`${x.picture.from.source}-${x.picture.title}`}>
          <Tile title={x.picture.title} picture={x.picture} onOpen={() => props.onPick(x.picture.title, x.view)} />
        </li>
      ))}
    </ul>
  );
}

/** Home's pictures: those a person keeps, and until there are some, a first look at what is here. */
export function HomePictures(props: {
  workspaceId: string;
  canAuthor: boolean;
  onPick: (title: string, view: ViewWire) => void;
  onAsk?: () => void;
}) {
  const { client } = useSession();
  const pins = loadedValue(useQuery(wsKey(props.workspaceId, 'board'), () => client.board(props.workspaceId)).state);
  if (pins === undefined) return null;
  return pins.length > 0 ? <Board {...props} /> : <FirstLook workspaceId={props.workspaceId} onPick={props.onPick} />;
}

/** The pictures a person keeps, drawn from what the files say now. One that cannot be drawn says why, and stays. */
export function Board(props: {
  workspaceId: string;
  canAuthor: boolean;
  onPick: (title: string, view: ViewWire) => void;
  /** Room for one more: puts the person in the box. */
  onAsk?: () => void;
}) {
  const { client } = useSession();
  const cache = useQueryCache();
  const q = useQuery(wsKey(props.workspaceId, 'board'), () => client.board(props.workspaceId));
  const pins = loadedValue(q.state) ?? [];
  const [problem, setProblem] = useState<ApiProblem | undefined>();
  const done = (r: { ok: true } | { ok: false; problem: ApiProblem }) => {
    if (r.ok) cache?.invalidate(wsKey(props.workspaceId, 'board'));
    else setProblem(r.problem);
  };
  const menu = (p: PinWire, i: number) => [
    ...(props.canAuthor && p.mine
      ? [
          {
            id: 'share',
            label: p.shared ? 'Only for me' : 'Show to everyone here',
            onSelect: () => void client.changeOnBoard(props.workspaceId, p.pinId, { shared: !p.shared }).then(done),
          },
        ]
      : []),
    ...(i > 0 && p.mine
      ? [
          {
            id: 'earlier',
            label: 'Move earlier',
            onSelect: () => void client.changeOnBoard(props.workspaceId, p.pinId, { before: pins[i - 1]!.pinId }).then(done),
          },
        ]
      : []),
    { id: 'off', label: 'Take off Home', onSelect: () => void client.takeOffBoard(props.workspaceId, p.pinId).then(done) },
  ];
  if (pins.length === 0 && problem === undefined) return null;
  return (
    <section className="pic-board" aria-label="Pictures you keep">
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
      <ul className="pic-tiles">
        {pins.map((p, i) => (
          <li key={p.pinId} data-problem={p.problem !== null}>
            {p.picture !== null ? (
              <Tile title={p.title} picture={p.picture} onOpen={() => props.onPick(p.title, p.view)} />
            ) : (
              <div className="pic-tile">
                <span className="pic-tile-name">{p.title}</span>
                <span className="pic-tile-problem">
                  <Icon name="warn" size={16} />
                  {p.problem}
                </span>
              </div>
            )}
            {p.shared ? <span className="pic-tile-by">{p.mine ? 'For everyone' : `From ${p.by}`}</span> : null}
            {p.mine ? (
              <span className="pic-tile-menu">
                <ActionMenu label={`More for ${p.title}`} items={menu(p, i)} />
              </span>
            ) : null}
          </li>
        ))}
        {pins.length < 3 && props.onAsk !== undefined ? (
          <li>
            <button type="button" className="pic-tile pic-tile-more" onClick={props.onAsk}>
              <Icon name="plus" size={20} />
              Ask for another
            </button>
          </li>
        ) : null}
      </ul>
    </section>
  );
}
