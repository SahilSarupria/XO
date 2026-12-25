# Connector recipes (C4)

Each file here is what XO knows about one named system's API: its address, how it signs in, and which of its operations fulfil
which of XO's capability contracts. A manager picks a recipe under Settings → Your systems, gives the credentials and the few
options it asks for, and XO makes an ordinary declared integration from it (ADR 0092). Nothing here runs by itself: every
operation a recipe adds is unused until a manager checks it, exactly like an operation declared by hand.

- `{{option}}` is one of the recipe's options (validated against its pattern; URL-encoded where it lands in a path).
- `{input}` is a contract input, filled per row; `{input|sq}`, `{input|zc}`, `{input|xml}`, `{input|tdl}`, `{input|x100}` escape or
  shape it (see `apps/api/src/capabilities/integrations.ts`).
- An operation's `needs` lists the options it cannot work without; it is offered only when they are given.
- An operation that moves money is taken only with the limits a manager sets for it.

These files are data, outside the engine's code, so vendors' own words (their paths and field names) never enter generic code
(the K13 guard). Each recipe is tested against a fake of its system in `apps/api/test/connector-recipes.test.ts`; none has been
run against the real system yet.
