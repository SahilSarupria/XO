/**
 * O5 — the document of XO's own billing routes (how XO bills its customers in India): who invoices are made out to, and the
 * invoices themselves. XO's commerce, not the product's reasoning, so it lives here with the rest of it.
 */
const r = (d: string) => ({ description: d });
const std = { '401': r('Not signed in'), '403': r('Not allowed'), '404': r('Not found') };
const op = (
  summary: string,
  description: string,
  responses: Record<string, { description: string }>,
  extra: Record<string, unknown> = {},
) => ({ summary, description, responses: { ...responses, ...std }, ...extra });
const pathParam = (...names: string[]) => ({
  parameters: names.map((name) => ({ name, in: 'path', required: true, schema: { type: 'string' } })),
});

export const billingPaths = {
  '/organizations/{orgId}/billing-details': {
    get: {
      ...op('Who the organisation’s tax invoices are made out to (any member)', '', { '200': r('{ billing }') }, pathParam('orgId')),
      'x-xo-permission': 'member',
    },
    put: {
      ...op(
        'Set who the organisation’s tax invoices are made out to (owner)',
        'Body `{ legalName, address, gstin?, stateCode?, email? }`. A GSTIN is checked (its form and check character); its first two digits are the state. Without a GSTIN, `stateCode` (a two-digit GST state code) is required. The state decides the tax: CGST and SGST in the supplier’s state, IGST in another.',
        { '200': r('{ billing }'), '400': r('Invalid field') },
        pathParam('orgId'),
      ),
      'x-xo-permission': 'owner',
    },
  },
  '/organizations/{orgId}/invoices': {
    get: {
      ...op(
        'The organisation’s tax invoices, newest first (owner or admin)',
        'One per payment, numbered `PREFIX/YY-YY/NNNNNN` in the financial year’s series. Amounts in the currency’s smallest unit.',
        { '200': r('{ invoices }') },
        pathParam('orgId'),
      ),
      'x-xo-permission': 'admin',
    },
  },
  '/organizations/{orgId}/invoices/{invoiceId}': {
    get: {
      ...op(
        'One tax invoice; `?format=html` answers the printable page (owner or admin)',
        '',
        { '200': r('{ invoice } or the page'), '404': r('No such invoice') },
        pathParam('orgId', 'invoiceId'),
      ),
      'x-xo-permission': 'admin',
    },
  },
};
