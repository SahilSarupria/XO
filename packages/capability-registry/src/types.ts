/**
 * ADR 0092 — what a business can have done, as contracts XO can reason over.
 *
 * A capability is an outcome in another system or in XO ("verify that a payment arrived", "update a record", "send an email"),
 * described by what it takes, what it gives, what must be true first, what permission it needs, what it changes, whether that can
 * be undone, how a repeat is prevented, what happens when it fails, how XO checks it happened, and what XO keeps as evidence.
 * Contracts name no product and no trade: a provider (Gmail, a CRM a manager declared, XO itself) implements a contract.
 */

/** What a value is, in the roles the organisation model gives columns (ADR 0091), plus a document. */
export type Role =
  | 'identifier'
  | 'name'
  | 'email'
  | 'phone'
  | 'url'
  | 'money'
  | 'quantity'
  | 'percent'
  | 'date'
  | 'status'
  | 'category'
  | 'flag'
  | 'reference'
  | 'text'
  | 'document';

export const ROLES: readonly Role[] = [
  'identifier',
  'name',
  'email',
  'phone',
  'url',
  'money',
  'quantity',
  'percent',
  'date',
  'status',
  'category',
  'flag',
  'reference',
  'text',
  'document',
];

export type ValueType = 'string' | 'number' | 'boolean' | 'date' | 'file';

export interface ContractField {
  readonly name: string;
  readonly type: ValueType;
  /** The role a column must play to fill this input, or the role this output plays. */
  readonly role?: Role;
  readonly required: boolean;
  readonly description: string;
  /** A flag output: the words that say yes and no in a goal ("paid", "not paid"), for conditions on it. */
  readonly says?: { readonly yes: readonly string[]; readonly no: readonly string[] };
  /**
   * ADR 0093: an input only a column whose header says these words can fill (a decision's "claims last year"), rather than any
   * column of a fitting role. Used for an installed XO's decisions, whose inputs are specific facts.
   */
  readonly match?: readonly string[];
}

export type Family =
  'data' | 'documents' | 'communication' | 'finance' | 'people' | 'records' | 'decisions' | 'orchestration' | 'monitoring';

export const FAMILIES: readonly Family[] = [
  'data',
  'documents',
  'communication',
  'finance',
  'people',
  'records',
  'decisions',
  'orchestration',
  'monitoring',
];

/** `none`: reads or computes only. `write`: changes something that can be changed again. `irreversible`: cannot be taken back. */
export type SideEffect = 'none' | 'write' | 'irreversible';

/** A check on one row's inputs before anything is done for it. */
export interface Precondition {
  readonly input: string;
  readonly rule: 'present' | 'email' | 'phone' | 'positive' | 'url' | 'date';
  /** In words, for a person reading why a row was left out. */
  readonly says: string;
}

export type Reversibility =
  | { readonly kind: 'none' }
  | { readonly kind: 'reversible'; readonly by: string }
  | { readonly kind: 'irreversible' }
  | { readonly kind: 'changeable' };

/**
 * How a repeat is prevented. `natural`: reading twice changes nothing. `ledger`: XO keeps what it did per row and never does the
 * same thing twice (and never repeats a call whose outcome is unknown). `ledger+key`: the ledger, and the provider is also given an
 * idempotency key.
 */
export type Idempotency = 'natural' | 'ledger' | 'ledger+key';

export interface FailureSemantics {
  /** Failures worth trying again (the call surely did not happen). */
  readonly retryable: readonly ('timeout_before_send' | 'rate_limited' | 'unavailable')[];
  readonly maxAttempts: number;
  /** A call whose outcome is unknown is never repeated: a person is told. */
  readonly onUnknown: 'escalate';
}

export type Verification =
  | {
      readonly kind: 'read_back';
      readonly using: string;
      readonly compare: readonly string[];
      /**
       * G2g: an output the answer itself must hold first (as a receipt does), before it is read back: a system that took the change
       * but did not say so is not trusted to have made it, and a system with no way to read it back still has its receipt checked.
       */
      readonly receipt?: string;
    }
  | { readonly kind: 'receipt'; readonly field: string }
  | { readonly kind: 'none'; readonly why: string };

export interface CapabilityContract {
  /** `<family>.<object>.<verb>`, lower case. */
  readonly id: string;
  readonly version: 1;
  readonly family: Family;
  /** In words a person reads: "Verify that a payment was received". */
  readonly title: string;
  /** Verbs a goal uses for it ("verify", "check", "confirm"). */
  readonly verbs: readonly string[];
  /** Generic nouns a goal uses for its object ("payment", "transaction"); never a product or a trade. */
  readonly objects: readonly string[];
  readonly inputs: readonly ContractField[];
  readonly outputs: readonly ContractField[];
  readonly preconditions: readonly Precondition[];
  /** What is true after it succeeded, in words. */
  readonly postconditions: readonly string[];
  /** The abstract permission it needs (`records.write`); a provider maps it to its own scopes. */
  readonly permission: string;
  readonly sideEffect: SideEffect;
  readonly reversibility: Reversibility;
  readonly idempotency: Idempotency;
  /** Whether a person approves exactly what it will do, every run, before it happens. */
  readonly approval: 'never' | 'per_run';
  readonly failure: FailureSemantics;
  readonly verification: Verification;
  /** What XO keeps of each call. */
  readonly evidence: readonly string[];
  /** Moves money: the input whose sum is held to an authority ceiling. */
  readonly moneyInput?: string;
}

// ---------------------------------------------------------------------------------------------------------------------------
// Providers

/** What a workspace must have for a provider's implementation of a capability to be usable. */
export type Requirement =
  | { readonly kind: 'always' }
  | { readonly kind: 'mail_sending'; readonly provider?: MailProvider }
  | { readonly kind: 'mailbox'; readonly provider?: MailProvider }
  | { readonly kind: 'drive'; readonly provider?: MailProvider }
  | { readonly kind: 'destination'; readonly destination: 'webhook' | 'chat' }
  | { readonly kind: 'integration' }
  | { readonly kind: 'model' }
  | { readonly kind: 'members' }
  /** ADR 0093: an installed XO package does it itself (a decision tree), with that package's safety rules. */
  | { readonly kind: 'package' }
  /** C4: XO knows this named system's API (a connector recipe): connecting it makes a declared integration that does it. */
  | { readonly kind: 'recipe'; readonly recipe: string };

/** Who a workspace's mail, mailbox or drive is with (`smtp` and `imap` stand for any server reached by protocol). */
export type MailProvider = 'google' | 'microsoft' | 'smtp' | 'imap';

export type SystemKind =
  'native' | 'email' | 'storage' | 'webhook' | 'chat' | 'crm' | 'accounting' | 'documents' | 'payments' | 'messaging' | 'signing' | 'any';

export const SYSTEM_KINDS: readonly SystemKind[] = [
  'native',
  'email',
  'storage',
  'webhook',
  'chat',
  'crm',
  'accounting',
  'documents',
  'payments',
  'messaging',
  'signing',
  'any',
];

export interface ProviderBinding {
  readonly capability: string;
  /** `implemented`: this build can do it. `planned`: the contract is known and nothing here does it yet. */
  readonly status: 'implemented' | 'planned';
  readonly requires: Requirement;
  /** The provider's own permission names for the contract's permission (OAuth scopes and the like). */
  readonly scopes?: readonly string[];
  /** How far this implementation has been proved: against fake servers in tests, a provider's sandbox, or in production. */
  readonly evidence: 'fake_server' | 'sandbox' | 'production' | 'none';
}

export interface Provider {
  readonly id: string;
  readonly name: string;
  /** How XO reaches it. */
  readonly via: 'xo' | 'mail' | 'mailbox' | 'drive' | 'destination' | 'integration' | 'vendor' | 'package' | 'recipe';
  readonly system: SystemKind;
  readonly bindings: readonly ProviderBinding[];
  /** What connecting it takes, in words. */
  readonly connect: string;
}

// ---------------------------------------------------------------------------------------------------------------------------
// A workspace's means

export interface DeclaredOperation {
  readonly operationId: string;
  readonly capability: string;
  /** The business's own name for it ("Raise a bill"): its words count when goals are read. */
  readonly label?: string;
  /** A manager checked it (a live read, or a confirmed rendering of a write) and it may be used. */
  readonly verified: boolean;
}

export interface DeclaredIntegration {
  readonly integrationId: string;
  readonly name: string;
  readonly system: SystemKind;
  readonly operations: readonly DeclaredOperation[];
  /** C4: the connector recipe it was made from, when it was. */
  readonly recipe?: string;
}

/** What a workspace has connected and allowed: the facts capability states are worked out from. */
export interface WorkspaceMeans {
  /** Who the workspace sends mail through, when it does. */
  readonly mailSending?: MailProvider;
  readonly mailboxes: readonly MailProvider[];
  readonly drives: readonly MailProvider[];
  readonly destinations: readonly { readonly id: string; readonly name: string; readonly kind: 'webhook' | 'chat' }[];
  readonly integrations: readonly DeclaredIntegration[];
  readonly model: boolean;
  readonly members: number;
  /** Emergency stops that name a capability (`cap:<id>`) or a connector (`int_…`, `xo`). */
  readonly stopped?: readonly string[];
  /** ADR 0093: what installed XO packages can do here: their contracts, and the provider that does them. */
  readonly packages?: readonly PackageCapabilities[];
  /** C9: the contracts attached applications defined themselves and a manager accepted; done through the application's integration. */
  readonly applications?: readonly ApplicationCapabilities[];
}

/** C9: one attached application's own contracts, as a manager accepted them. */
export interface ApplicationCapabilities {
  readonly name: string;
  /** The application's integration, which has the operations that do them. */
  readonly integrationId: string;
  readonly contracts: readonly CapabilityContract[];
}

/** One installed XO package's capabilities (its decisions), as the registry reasons over them. */
export interface PackageCapabilities {
  readonly name: string;
  readonly version: string;
  readonly contracts: readonly CapabilityContract[];
  /** Which decision of the package each contract runs. */
  readonly trees: Readonly<Record<string, string>>;
  /** ADR 0094: which of the package's model-run capabilities each judgment contract runs (they need a model). */
  readonly judgments?: Readonly<Record<string, string>>;
  /** How many safety rules apply to each of its decisions. */
  readonly safetyRules: number;
}

/**
 * - `authorized`: connected, permitted and checked: a plan may use it now.
 * - `unverified`: a manager declared it, and nobody has checked it yet.
 * - `available`: this build can do it once something is connected.
 * - `unavailable`: nothing here does it (or it is stopped).
 */
export type CapabilityState = 'authorized' | 'unverified' | 'available' | 'unavailable';

/** One way a workspace could do a capability. */
export interface Means {
  readonly providerId: string;
  readonly providerName: string;
  readonly via: Provider['via'];
  readonly state: CapabilityState;
  /** Why it is in that state, and what would change it, in words. */
  readonly why: string;
  readonly integrationId?: string;
  readonly operationId?: string;
  readonly destinationId?: string;
  /** ADR 0093: the installed package, its version and the decision, when a package does it. */
  readonly package?: { readonly name: string; readonly version: string; readonly tree: string };
  readonly evidence: ProviderBinding['evidence'];
}

export interface ResolvedCapability {
  readonly contract: CapabilityContract;
  readonly state: CapabilityState;
  /** Every way it could be done here, best first. */
  readonly means: readonly Means[];
}
