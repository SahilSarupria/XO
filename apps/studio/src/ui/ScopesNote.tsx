/**
 * UW-9 — before a person allows access at Google or Microsoft, exactly which permissions XO asks for, as the provider will name
 * them, and whether XO can withdraw them there later. Shown beside the consent link; if it cannot be loaded it says nothing.
 */
import { loadedValue, useLoad } from './primitives';
import { useSession } from './session';

/** `capability`: the capability, or capabilities, the consent asks for; their scopes are listed together, each once. */
export function ScopesNote(props: { workspaceId: string; provider: string; capability: string | readonly string[] }) {
  const { client } = useSession();
  const providers = useLoad(() => client.oauthProviders(props.workspaceId), [props.workspaceId]);
  const p = (loadedValue(providers.state) ?? []).find((x) => x.provider === props.provider);
  const wanted = typeof props.capability === 'string' ? [props.capability] : props.capability;
  const scopes = [...new Set((p?.capabilities ?? []).filter((c) => wanted.includes(c.capability)).flatMap((c) => c.scopes))];
  if (p === undefined || scopes.length === 0) return null;
  return (
    <div className="small muted scopes-note">
      <p>
        XO asks {p.displayName} for exactly {scopes.length === 1 ? 'this permission' : 'these permissions'}:
      </p>
      <ul aria-label={`Permissions asked of ${p.displayName}`}>
        {scopes.map((s) => (
          <li key={s} className="mono">
            {s}
          </li>
        ))}
      </ul>
      <p>
        {p.providerRevocation
          ? `Revoking the account in XO also withdraws them at ${p.displayName}.`
          : `You can withdraw them in your ${p.displayName} account settings at any time.`}
      </p>
    </div>
  );
}
