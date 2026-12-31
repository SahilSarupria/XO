/**
 * E6, V3 — a third domain for compile-and-measure (ACCEPTANCE_CRITERIA row 13): an order release desk deciding whether a sales
 * order may be delivered, held, or sent to the credit manager. It is written as ordinary operations prose, after the compiler's rule
 * shapes were fixed, and is not to be edited to suit the compiler: a rule the compiler misses is a measured gap. Northwind Supplies is
 * fictional; so are its limits.
 */
export const ORDER_RELEASE_TITLE = 'Northwind Supplies — Order Release Desk Manual (Rev 2)';

export const ORDER_RELEASE_MANUAL = `# Northwind Supplies — Order Release Desk Manual (Rev 2)

Internal use only. This manual sets out how the order release desk decides whether a confirmed sales order may be released to the warehouse for delivery. The limits are Northwind house rules.

## About the desk

The desk reviews every order before it is picked. Staff should keep the sales team informed and record the reason for every hold.

## Rules

**R1 Blocked accounts.** An order from a customer whose account is blocked is held. The desk never releases an order for a blocked account.

**R2 Disputes.** If the customer has an open dispute, the order is referred to the Credit Manager.

**R3 Overdue invoices.** If the customer has an invoice more than 60 days overdue, the order is held.

**R4 New customers.** A customer with fewer than 3 paid orders must prepay. If a new customer has not prepaid, the order is held.

**R5 Credit limit.** The order is released only if the customer's outstanding balance plus the order value is within the credit limit. Where the outstanding balance plus the order value exceeds the credit limit, the order is referred to the Credit Manager.

**R6 Large orders.** Orders above $50,000 need Credit Manager approval; the desk refers them to the Credit Manager and does not release them.

**R7 Export orders.** An export order is only released once the export licence has been checked. If the export licence has not been checked, the order is held.

## Order of review

Work the rules in this order: blocked account, open dispute, overdue invoices, new customer, export licence, large order, credit limit.

## Conduct

Never tell a customer that an order has been released before the warehouse confirms the pick.
`;

/** The case record a desk works from: the fields an operator maps to the compiled tree's inputs. */
export const ORDER_RELEASE_FIELDS = [
  'account_blocked',
  'open_dispute',
  'oldest_overdue_days',
  'paid_orders',
  'prepaid',
  'export_order',
  'export_licence_checked',
  'order_value_usd',
  'outstanding_balance_usd',
  'credit_limit_usd',
] as const;
