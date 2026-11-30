# ADR 0061: organizations as tenants above workspaces (D-C2)

- Status: accepted (P-1)
- Date: 2026-11-30

## Context

One hosted instance must serve many customers (D-C2): freemium on a free hosting tier cannot be one instance per customer. Until
now, the top of the model was the workspace, owned by one identity, with members. Quotas, billing, sign-up and deletion (P-2,
P-3) need a tenant that owns several workspaces and the people in them.

## Decision

1. **An organization** (`org_…`) owns workspaces and members. Its roles are:
   - `owner`: everything, including other owners, and (P-2) deletion;
   - `admin`: members and workspaces, never an owner;
   - `member`: may create workspaces in it and be added to them.

   An organization keeps at least one owner.

2. **Storage per organization.** Everything an organization holds is under `<dataRootDir>/_orgs/<orgId>/`:
   - the organization record;
   - its own audit log (creation and membership changes);
   - its own knowledge database (`knowledge.sqlite`): one database per organization.

   Workspace files stay under `<dataRootDir>/<workspaceId>/`. Each workspace belongs to exactly one organization (`orgId` on its
   record), so a tenant's files are the union of its workspaces' directories.

3. **Every workspace created from now on belongs to an organization:**
   - the one named in `POST /workspaces { orgId }`, where the caller must be a member (else 404);
   - otherwise the caller's personal organization, made on first need.
4. **Access needs both:** a role in the workspace and membership of its organization. The check sits at the single workspace
   enforcement point (`requireOwnedWorkspace`) and on `GET /workspaces`, `GET /workspaces/{id}`. An organization role alone never
   opens a workspace's content.
   - Adding a person to a workspace makes them a member of its organization. The organization's audit log records it.
   - Removing a person from the organization removes them from every workspace of it first, so no workspace role survives,
     including for background paths that read workspace roles (standing approvals, scheduled starts).
   - Removal is refused while they own a workspace of the organization.
5. **Instance operators are separate.** They are named by identity in `XO_INSTANCE_OPERATORS` and are not organization roles.
   `GET /instance/organizations` gives them each organization's id and its member and workspace counts: no names, no content. An
   operator who is not a member of an organization reaches nothing in it.
6. **Unknown or forbidden looks the same.** A caller outside an organization gets 404 for every route of it and of its
   workspaces, the same as for something that does not exist.

## Proof

`apps/api/test/organization-isolation.test.ts` generates its probes from the OpenAPI document. Every route that names a
workspace or an organization (520 route, method and caller combinations) is called by the owner of another organization and by
the instance operator. All of them answer 404, with none of A's names or content. Further tests cover the role rules, removal
cutting access, the per-organization database file, and the operator's counts-only view.

## Consequences

- Workspaces created before P-1 have no organization. They keep working with workspace roles only, as before, until they are
  moved into one (an operator step, not built).
- With `XO_KNOWLEDGE_STORE=postgres`, the knowledge base is one database for the instance, separated by tenant id. One
  database per organization holds for SQLite only.
- Listing organizations and an organization's workspaces scans files. That is fine for tens of thousands of records, not beyond.
