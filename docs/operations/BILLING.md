# Billing and GST invoices (O5)

XO sells paid plans through **Razorpay**. With no provider configured, paid plans cannot be chosen (the free plan still works).

## Configure

| Setting                                                           | What                                                                                                                                                                       |
| ----------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `XO_BILLING_PROVIDER=razorpay`                                    | Turns billing on.                                                                                                                                                          |
| `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`                          | The API key pair (`rzp_test_…` in test mode, `rzp_live_…` in production).                                                                                                  |
| `RAZORPAY_WEBHOOK_SECRET`                                         | The secret Razorpay signs webhooks with. In the Razorpay dashboard, add a webhook to `https://<your host>/billing/webhook` for `payment_link.paid` and `refund.processed`. |
| `XO_BILLING_LEGAL_NAME`, `XO_BILLING_GSTIN`, `XO_BILLING_ADDRESS` | The supplier on tax invoices. The GSTIN is checked.                                                                                                                        |
| `XO_BILLING_SAC`                                                  | The services accounting code (six digits) on invoices. Your accountant chooses it; XO does not.                                                                            |
| `XO_BILLING_INVOICE_PREFIX`                                       | Up to four characters that start each invoice number (default `XO`).                                                                                                       |
| `XO_BILLING_LUT`                                                  | The letter of undertaking an export invoice cites, if you have one.                                                                                                        |

Without the supplier settings, plans still change on payment, but no invoice is issued (the organisation's audit says so).

## How a purchase works

1. An owner asks for a paid plan (`POST /organizations/{id}/plan`). XO creates a Razorpay Payment Link for one month: the plan's
   price, plus GST at 18% when the price is in rupees, with the organisation and plan in its notes. The answer is `202` with the link.
2. Nothing changes until Razorpay's webhook says the link was paid. The webhook is checked against `RAZORPAY_WEBHOOK_SECRET`
   (`X-Razorpay-Signature`, HMAC-SHA256 of the exact body); anything else is refused with `401`.
3. On payment the plan changes and one tax invoice is issued for that payment. A repeated delivery finds the invoice already issued.
4. A refund (`refund.processed`) returns the organisation to the free plan.

## Invoices

- Numbered in one consecutive series per financial year (April to March): `XO/26-27/000001`, at most 16 characters.
- The place of supply is the customer's state (`PUT /organizations/{id}/billing-details`), or the supplier's when they gave none.
  In the supplier's state the tax is CGST 9% and SGST 9%; in another state, IGST 18%.
- A payment in another currency is an export of services: zero-rated, citing the letter of undertaking when one is set.
- `GET /organizations/{id}/invoices` lists them; `…/invoices/{invoiceId}?format=html` is the printable invoice.

## Not yet

A plan is bought a month at a time (no automatic renewal); credit notes for refunds are issued by the accountant, not by XO.
