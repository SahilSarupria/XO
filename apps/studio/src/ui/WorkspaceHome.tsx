import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import type { ApiProblem } from '../platform/client';
import type { Workspace, WorkspaceRole } from '../platform/wire';
import type { Me, MyInvitation } from '../platform/wire-invites';
import { roleLabel } from '../domain/access';
import { ProblemNotice } from './primitives';
import { useSession } from './session';
import { AppChrome } from './AppChrome';
import { WorkspaceView } from './WorkspaceView';
import { ChooseWorkspace, ordered, type WorkspaceChoice } from './ChooseWorkspace';
import { CreateWorkspace, type NewWorkspace } from './workspaces/CreateWorkspace';
import { Welcome } from './workspaces/Welcome';
import { ScreenFrame, Toasts, firstNameOf, nameOf, useToasts } from './workspaces/parts';
import { pathOf, workspaceInPath } from './sectionRoute';
import type { Tab as SettingsTab } from './SettingsScreen';

/** "Skip this screen next time": a per-browser convenience, on unless turned off. */
const SKIP_KEY = 'xo.studio.skipChooser';
function readSkip(): boolean {
  try {
    return window.localStorage.getItem(SKIP_KEY) !== '0';
  } catch {
    return true;
  }
}

interface Data {
  readonly workspaces: readonly Workspace[];
  readonly me: Me | undefined;
  readonly invitations: readonly MyInvitation[];
}
type State = { phase: 'loading' } | { phase: 'error'; problem: ApiProblem } | { phase: 'ready'; data: Data };

type View =
  | { readonly kind: 'arrive' }
  | { readonly kind: 'choose' }
  | { readonly kind: 'create'; readonly name?: string; readonly type?: 'team' | 'personal' }
  | { readonly kind: 'open'; readonly id: string; readonly tab?: SettingsTab };

export function WorkspaceHome(props: { account: ReactNode }) {
  const { client, signOut } = useSession();
  const [state, setState] = useState<State>({ phase: 'loading' });
  // S1-3: a link to a workspace (`/w/<id>/…`) opens that workspace, when the person is a member of it.
  const [view, setView] = useState<View>(() => {
    const linked = workspaceInPath(window.location.pathname);
    return linked !== undefined ? { kind: 'open', id: linked } : { kind: 'arrive' };
  });
  const [skip, setSkip] = useState(readSkip);
  // Changes still waiting behind an Undo are shown as done already.
  const [left, setLeft] = useState<ReadonlySet<string>>(new Set());
  const [answered, setAnswered] = useState<ReadonlySet<string>>(new Set());
  const [joining, setJoining] = useState<readonly Workspace[]>([]);
  const toasts = useToasts();
  const live = useRef(true);

  const load = useCallback(async () => {
    const [list, me, invitations] = await Promise.all([client.listWorkspaces(), client.me(), client.listMyInvitations()]);
    if (!live.current) return;
    if (!list.ok) return setState({ phase: 'error', problem: list.problem });
    // Who is signed in and what they are invited to are extras: without them the list still works.
    setState({
      phase: 'ready',
      data: { workspaces: list.value, me: me.ok ? me.value : undefined, invitations: invitations.ok ? invitations.value : [] },
    });
  }, [client]);
  useEffect(() => {
    live.current = true;
    void load();
    return () => {
      live.current = false;
    };
  }, [load]);

  const data = state.phase === 'ready' ? state.data : undefined;
  const real = (data?.workspaces ?? []).filter((w) => !left.has(w.workspaceId));
  const workspaces = [...real, ...joining.filter((j) => !real.some((w) => w.workspaceId === j.workspaceId))];
  const invitations = (data?.invitations ?? []).filter((i) => !answered.has(i.invitationId));

  // Where a person lands. One workspace opens directly, as does the last one when they chose to skip this screen; an
  // invitation waiting for an answer is a reason to show it instead.
  let shown: View = view;
  if (data !== undefined) {
    if (shown.kind === 'open' && !data.workspaces.some((w) => w.workspaceId === (shown as { id: string }).id) && joining.length === 0)
      // A link to a workspace this person cannot open is treated as no link: nothing about it is shown.
      shown = { kind: 'arrive' };
    if (shown.kind === 'arrive') {
      const [last] = ordered(data.workspaces);
      const direct = data.invitations.length === 0 && (data.workspaces.length === 1 || (skip && last?.lastOpenedAt !== undefined));
      shown = direct && last !== undefined ? { kind: 'open', id: last.workspaceId } : { kind: 'choose' };
    }
  }
  const openId = shown.kind === 'open' ? shown.id : undefined;
  const settled = shown.kind;

  // Fix where they landed, so a later change (an invitation arriving, the preference) does not move them.
  useEffect(() => {
    if (data !== undefined && view.kind === 'arrive' && shown.kind !== 'arrive') setView(shown);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when the first load arrives
  }, [data !== undefined, view.kind, settled]);

  useEffect(() => {
    if (data !== undefined && openId !== undefined) void client.markOpened(openId);
  }, [client, openId, data !== undefined]); // eslint-disable-line react-hooks/exhaustive-deps

  if (state.phase === 'loading')
    return (
      <ScreenFrame view="choose" email={undefined} onHome={() => undefined} onSwitchAccount={signOut}>
        <div className="wk-top">
          <div>
            <h1>Welcome back</h1>
          </div>
        </div>
        <div className="wk-list" role="status" aria-label="Loading your workspaces" aria-busy="true">
          <div className="wk-sk wk-tall" />
          <div className="wk-sk" />
          <div className="wk-sk" />
        </div>
      </ScreenFrame>
    );
  if (state.phase === 'error' || data === undefined)
    return (
      <AppChrome account={props.account}>
        <main className="page">
          {state.phase === 'error' ? (
            <ProblemNotice
              problem={state.problem}
              onRetry={() => {
                setState({ phase: 'loading' });
                void load();
              }}
            />
          ) : null}
        </main>
      </AppChrome>
    );

  const email = data.me?.email;
  const tray = <Toasts items={toasts.items} />;
  const switchAccount = () => void toasts.flush().then(signOut);

  async function toChooser() {
    await toasts.flush();
    leaveAddress();
    await load();
    setView({ kind: 'choose' });
  }

  async function open(id: string, how: WorkspaceChoice = 'open') {
    await toasts.flush();
    if (joining.some((j) => j.workspaceId === id)) await load();
    // The workspace keeps its own address; only Members and Settings need to say where to start.
    if (how !== 'open') window.history.pushState(null, '', pathOf('settings', id));
    setView({ kind: 'open', id, ...(how === 'members' ? { tab: 'Members' as const } : {}) });
  }

  function accept(i: MyInvitation) {
    const name = i.workspaceName ?? 'Untitled workspace';
    const row: Workspace = {
      workspaceId: i.workspaceId,
      name,
      // Sorts after everything already there, until the platform's own record arrives.
      createdAt: '',
      kind: 'team',
      role: i.role as WorkspaceRole,
      isOwner: false,
      joinedAt: new Date().toISOString(),
    };
    const put = (on: boolean) => {
      setAnswered((s) => toggled(s, i.invitationId, on));
      setJoining((all) => (on ? [...all, row] : all.filter((w) => w.workspaceId !== i.workspaceId)));
      if (on) setLeft((s) => toggled(s, i.workspaceId, false));
    };
    put(true);
    if (view.kind !== 'choose') setView({ kind: 'choose' });
    toasts.later(
      `You joined ${name} as ${roleLabel(i.role as WorkspaceRole)}.`,
      async () => {
        const r = await client.acceptMyInvitation(i.invitationId);
        if (!r.ok) {
          put(false);
          toasts.say(`Could not join ${name}: ${r.problem.message}`);
        } else await load();
      },
      () => put(false),
    );
  }

  function decline(i: MyInvitation) {
    const name = i.workspaceName ?? 'Untitled workspace';
    setAnswered((s) => toggled(s, i.invitationId, true));
    toasts.later(
      `Declined invitation to ${name}.`,
      async () => {
        const r = await client.declineMyInvitation(i.invitationId);
        if (!r.ok) {
          setAnswered((s) => toggled(s, i.invitationId, false));
          toasts.say(`Could not decline: ${r.problem.message}`);
        }
      },
      () => setAnswered((s) => toggled(s, i.invitationId, false)),
    );
  }

  function leave(w: Workspace) {
    setLeft((s) => toggled(s, w.workspaceId, true));
    toasts.later(
      `You left ${nameOf(w)}.`,
      async () => {
        const r = await client.leaveWorkspace(w.workspaceId);
        if (!r.ok) {
          setLeft((s) => toggled(s, w.workspaceId, false));
          toasts.say(`Could not leave ${nameOf(w)}: ${r.problem.message}`);
        } else await load();
      },
      () => setLeft((s) => toggled(s, w.workspaceId, false)),
    );
  }

  async function create(input: NewWorkspace): Promise<string | undefined> {
    const made = await client.createWorkspace(input.name, { kind: input.kind, region: input.region });
    if (!made.ok) return made.problem.message;
    const id = made.value.workspaceId;
    // The new workspace heads the list: it counts as the last one the person was in.
    await client.markOpened(id);
    let sent = 0;
    let emailed = 0;
    const failed: string[] = [];
    for (const i of input.invites) {
      const r = await client.inviteByEmail(id, i.email, i.role);
      if (r.ok) {
        sent += 1;
        if (r.value.emailed) emailed += 1;
      } else failed.push(`Could not invite ${i.email}: ${r.problem.message}`);
    }
    await load();
    leaveAddress();
    setView({ kind: 'choose' });
    const how = sent === 0 ? '' : ` · ${sent} invitation${sent > 1 ? 's' : ''} ${emailed === sent ? 'sent' : 'added'}`;
    toasts.say(`${input.name} created${how}.`);
    failed.forEach(toasts.say);
    return undefined;
  }

  async function join(token: string): Promise<string | undefined> {
    const r = await client.acceptInvitation(token);
    if (!r.ok)
      return r.problem.status === 409
        ? 'You already have access to this workspace.'
        : 'We couldn’t find that invitation. Check the link, or ask for a new one.';
    await load();
    setView({ kind: 'choose' });
    toasts.say(`You joined as ${roleLabel(r.value.role as WorkspaceRole)}.`);
    return undefined;
  }

  const back = () => {
    const [first] = ordered(workspaces);
    if (first === undefined) setView({ kind: 'choose' });
    else void toChooser();
  };

  if (shown.kind === 'create')
    return (
      <CreateWorkspace
        existing={workspaces}
        email={email}
        emailsInvitations={data.me?.emailsInvitations === true}
        initial={{
          ...(shown.name !== undefined ? { name: shown.name } : {}),
          ...(shown.type !== undefined ? { kind: shown.type } : {}),
        }}
        onCreate={create}
        onSample={async (id, name) => {
          // the sample heads the list like a workspace the person just made, and opens
          await client.markOpened(id);
          await load();
          leaveAddress();
          setView({ kind: 'open', id });
          toasts.say(`${name} is open: its documents are made up.`);
        }}
        onBack={back}
        onSwitchAccount={switchAccount}
        toasts={tray}
      />
    );

  if (workspaces.length === 0)
    return (
      <Welcome
        email={email}
        invitations={invitations}
        onAccept={accept}
        onDecline={decline}
        onCreate={(name, kind) => create({ name, kind, region: 'eu-frankfurt', invites: [] })}
        onMore={(name, type) => setView({ kind: 'create', name, type })}
        onJoin={join}
        onSwitchAccount={switchAccount}
        toasts={tray}
      />
    );

  const active = openId === undefined ? undefined : workspaces.find((w) => w.workspaceId === openId);
  if (shown.kind !== 'open' || active === undefined)
    return (
      <ChooseWorkspace
        workspaces={workspaces}
        invitations={invitations}
        email={email}
        greeting={firstNameOf(email)}
        skipNext={skip}
        onSkipNext={(on) => {
          setSkip(on);
          try {
            window.localStorage.setItem(SKIP_KEY, on ? '1' : '0');
          } catch {
            /* a preference that cannot be saved is not an error */
          }
        }}
        onOpen={(id, how) => void open(id, how)}
        onLeave={leave}
        onAccept={accept}
        onDecline={decline}
        onCreate={() => setView({ kind: 'create' })}
        onSwitchAccount={switchAccount}
        toasts={tray}
      />
    );

  return (
    <WorkspaceView
      key={active.workspaceId}
      workspace={active}
      workspaces={workspaces}
      initialSettingsTab={shown.tab}
      onSelectWorkspace={(id) => setView({ kind: 'open', id })}
      onNewWorkspace={() => setView({ kind: 'create' })}
      onShowChooser={() => void toChooser()}
      email={data.me?.email}
      frame={(parts) => (
        <AppChrome
          nav={parts.nav}
          layout={parts.layout}
          rail={parts.rail}
          {...(parts.bottomBar !== undefined ? { bottomBar: parts.bottomBar } : {})}
        >
          {parts.content}
        </AppChrome>
      )}
    />
  );
}

/** The list is not inside any workspace, so the address stops naming one. An address that names none is left alone. */
function leaveAddress(): void {
  if (workspaceInPath(window.location.pathname) !== undefined) window.history.pushState(null, '', '/');
}

function toggled(set: ReadonlySet<string>, value: string, on: boolean): ReadonlySet<string> {
  const next = new Set(set);
  if (on) next.add(value);
  else next.delete(value);
  return next;
}
