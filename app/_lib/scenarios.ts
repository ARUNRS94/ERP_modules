/*
 * A scenario per module: the calls a person would make to try it, in order. Steps save ids from their
 * responses ({{name}}) for later steps; {{run}} is a short code unique to each run, for codes that
 * must not repeat. Steps from another module (`from`) set up what this one needs.
 * The same scenarios run in the tests (scenarios.test.ts), so they stay in step with the APIs.
 */

export interface Step {
  title: string;
  /** What to notice in the response. */
  note?: string;
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  /** Under /api/erp. */
  path: string;
  body?: unknown;
  /** Values to keep: name → dotted path in the response ("id", "lines.0.id"). */
  save?: Record<string, string>;
  /** The status a refused request should get. Without it, any 2xx passes. */
  expect?: number;
  /** Fields the response should have: dotted path → value. */
  check?: Record<string, unknown>;
  /** The module this setup step belongs to, when it isn't the one being tested. */
  from?: string;
  /** Act as someone else (the demo signs everyone in as visitor@demo), e.g. a manager who approves. */
  as?: string;
}

export interface Scenario {
  module: string;
  summary: string;
  steps: Step[];
}

/* Setup steps shared by several scenarios. */

const customer = (from?: string): Step => ({
  title: "Add a customer",
  method: "POST",
  path: "/customers",
  body: { name: "Meera Interiors {{run}}", state: "Tamil Nadu", mobile: "9840000001", billingAddress: "12 Anna Salai, Chennai" },
  save: { customerId: "id" },
  from,
});

const vendor = (from?: string): Step => ({
  title: "Add a vendor",
  method: "POST",
  path: "/vendors",
  body: { name: "Plywood House {{run}}", state: "Karnataka", upiId: "plywood@upi" },
  save: { vendorId: "id" },
  from,
});

const crib = { name: "Baby crib", quantity: 2, unitPrice: 15000, taxRate: 18, attributes: { Colour: "White" } };

const order = (from?: string): Step[] => [
  {
    title: "Take an order for 2 cribs",
    method: "POST",
    path: "/sales-orders",
    body: { customerId: "{{customerId}}", channel: "offline", lines: [crib] },
    save: { orderId: "id" },
    from,
  },
  { title: "Confirm the order", method: "POST", path: "/sales-orders/{{orderId}}/status", body: { status: "confirmed" }, from },
  { title: "Open the order", method: "GET", path: "/sales-orders/{{orderId}}", save: { orderLineId: "lines.0.id" }, from },
];

const lead = (from?: string): Step => ({
  title: "Add a lead for the customer",
  method: "POST",
  path: "/leads",
  body: { name: "Meera & Arjun", phone: "9800000001", source: "Instagram", customerId: "{{customerId}}" },
  save: { leadId: "id" },
  from,
});

const enquiry = (from?: string): Step => ({
  title: "Record the reception enquiry",
  method: "POST",
  path: "/enquiries",
  body: { leadId: "{{leadId}}", type: "Reception", aspects: ["Stage", "Flowers"], eventDate: "2027-02-14", venue: "Leela Palace", guests: "400", budget: 250000, seriousness: "S75" },
  save: { enquiryId: "id" },
  from,
});

const receive = (item: string, quantity: number, unitCost: number, from?: string): Step => ({
  title: `Receive ${quantity} ${item} into stock`,
  method: "POST",
  path: "/inventory/receive",
  body: { itemId: `{{${item}Id}}`, quantity, unitCost, reason: "Opening stock" },
  from,
});

const item = (key: string, sku: string, name: string, extra: Record<string, unknown> = {}, from = "catalog"): Step => ({
  title: `Add the item “${name}”`,
  method: "POST",
  path: "/catalog/items",
  body: { sku: `${sku}-{{run}}`, name, ...extra },
  save: { [`${key}Id`]: "id" },
  from,
});

const stage = { aspect: "Stage", element: "Backdrop", subItem: "Floral arch", size: "20 x 10 ft", qty: 1, rate: 120000, cost: 80000 };
const flowers = { aspect: "Flowers", element: "Table centrepieces", qty: 40, rate: 1500, cost: 900 };

export const SCENARIOS: Scenario[] = [
  {
    module: "core",
    summary: "Change how a document is numbered, see the next order use it, and read the audit log.",
    steps: [
      { title: "See the number formats", method: "GET", path: "/core/number-formats" },
      {
        title: "Number orders by financial year",
        method: "PUT",
        path: "/core/number-formats/sales.order",
        body: { pattern: "SO/{fy}/{seq:4}" },
        check: { pattern: "SO/{fy}/{seq:4}" },
      },
      { title: "Try a pattern without {seq}", note: "Every pattern needs a running number.", method: "PUT", path: "/core/number-formats/sales.order", body: { pattern: "SO-" }, expect: 400 },
      customer("customers"),
      {
        title: "Take an order",
        note: "The order number follows the new pattern.",
        method: "POST",
        path: "/sales-orders",
        body: { customerId: "{{customerId}}", lines: [crib] },
        from: "sales-orders",
      },
      { title: "Put the default back", method: "PUT", path: "/core/number-formats/sales.order", body: { pattern: "SO-{seq:5}" } },
      { title: "Read the audit log", note: "Each change above is recorded, with who made it.", method: "GET", path: "/core/audit?limit=10" },
    ],
  },
  {
    module: "access",
    summary: "Make a role, give it to someone and check what they may do.",
    steps: [
      { title: "List every permission", method: "GET", path: "/access/permissions" },
      {
        title: "Make a “site lead” role",
        method: "PUT",
        path: "/access/roles",
        body: { key: "site{{run}}", name: "Site lead", description: "Runs one site", permissions: ["sales-orders.view", "indents.*"] },
      },
      { title: "Try a key with capitals and spaces", method: "PUT", path: "/access/roles", body: { key: "Site Lead", name: "Site lead", permissions: [] }, expect: 400 },
      { title: "Give the role to Ravi", method: "PUT", path: "/access/users/ravi{{run}}/roles", body: { roles: ["site{{run}}"] } },
      { title: "See Ravi's roles", method: "GET", path: "/access/users/ravi{{run}}/roles" },
      { title: "See the roles", method: "GET", path: "/access/roles" },
      { title: "What may I do?", note: "The demo signs you in as an admin.", method: "GET", path: "/access/me" },
    ],
  },
  {
    module: "customers",
    summary: "Add a customer with a site, change their terms, and find them again.",
    steps: [
      customer(),
      { title: "Open the customer", method: "GET", path: "/customers/{{customerId}}" },
      {
        title: "Give 30 days to pay",
        method: "PATCH",
        path: "/customers/{{customerId}}",
        body: { name: "Meera Interiors {{run}}", state: "Tamil Nadu", paymentTermsDays: 30, taxId: "33AABCM1234F1Z5" },
        check: { paymentTermsDays: 30 },
      },
      { title: "Add a site", method: "POST", path: "/customers/{{customerId}}/sites", body: { name: "Anna Nagar flat", address: "4th Ave, Anna Nagar", contactMobile: "9840000002" }, save: { siteId: "id" } },
      { title: "Try a bad email", method: "POST", path: "/customers", body: { name: "Ravi Traders", email: "ravi@" }, expect: 400 },
      { title: "Search for the customer", method: "GET", path: "/customers?search={{run}}" },
      { title: "Mark the customer inactive", method: "POST", path: "/customers/{{customerId}}/active", body: { active: false } },
    ],
  },
  {
    module: "vendors",
    summary: "Add a vendor with bank and UPI details and keep them up to date.",
    steps: [
      {
        title: "Add a vendor",
        method: "POST",
        path: "/vendors",
        body: { name: "Sri Balaji Hardware {{run}}", state: "Tamil Nadu", upiId: "balaji@upi", bankName: "Indian Bank", bankAccountNo: "6012345678", bankIfsc: "IDIB000A001", rating: 4 },
        save: { vendorId: "id" },
      },
      { title: "Open the vendor", method: "GET", path: "/vendors/{{vendorId}}" },
      { title: "Change the payment terms", method: "PATCH", path: "/vendors/{{vendorId}}", body: { name: "Sri Balaji Hardware {{run}}", paymentTerms: "15 days from bill" } },
      { title: "Try a vendor without a name", method: "POST", path: "/vendors", body: { name: "" }, expect: 400 },
      { title: "Search for vendors", method: "GET", path: "/vendors?search={{run}}" },
    ],
  },
  {
    module: "catalog",
    summary: "Set up a tax code and category, add an item and give it a bulk price.",
    steps: [
      { title: "Add a tax code", method: "POST", path: "/catalog/tax-codes", body: { code: "94{{run}}", description: "Furniture", rate: 18 }, save: { taxCodeId: "id" } },
      { title: "Add a category", method: "POST", path: "/catalog/categories", body: { name: "Nursery {{run}}" }, save: { categoryId: "id" } },
      {
        title: "Add an item",
        method: "POST",
        path: "/catalog/items",
        body: { sku: "CRIB-{{run}}", name: "Baby crib", categoryId: "{{categoryId}}", taxCodeId: "{{taxCodeId}}", salePrice: 15000, purchasePrice: 9000, attributes: { Colour: "White" } },
        save: { itemId: "id" },
      },
      { title: "Try the same SKU again", method: "POST", path: "/catalog/items", body: { sku: "CRIB-{{run}}", name: "Another crib" }, expect: 409 },
      { title: "Give a lower price from 5 units", method: "POST", path: "/catalog/items/{{itemId}}/prices", body: { list: "sale", rate: 14000, minQty: 5 } },
      { title: "See the item's prices", method: "GET", path: "/catalog/items/{{itemId}}/prices" },
      { title: "Get the item as an order line", note: "Ready to drop into a quotation or order.", method: "GET", path: "/catalog/items/{{itemId}}/line" },
      { title: "Search the catalog", method: "GET", path: "/catalog/items?search=CRIB-{{run}}" },
    ],
  },
  {
    module: "leads",
    summary: "Take a lead, follow up, warm it up and see the funnel.",
    steps: [
      { title: "Add a lead", method: "POST", path: "/leads", body: { name: "Anand Kumar {{run}}", phone: "9840011122", source: "Instagram", expectedValue: 180000 }, save: { leadId: "id" }, check: { status: "new" } },
      { title: "Plan a call", method: "POST", path: "/leads/follow-ups", body: { leadId: "{{leadId}}", type: "call", notes: "Ask about the kitchen" }, save: { followUpId: "id" } },
      { title: "Note how the call went", note: "A new lead becomes contacted.", method: "POST", path: "/leads/follow-ups/{{followUpId}}/complete", body: { outcome: "Wants a site visit" } },
      { title: "Mark the lead hot", method: "POST", path: "/leads/{{leadId}}/temperature", body: { temperature: "hot" } },
      { title: "Try losing it without a reason", method: "POST", path: "/leads/{{leadId}}/status", body: { status: "lost" }, expect: 400 },
      { title: "Qualify the lead", method: "POST", path: "/leads/{{leadId}}/status", body: { status: "qualified" }, check: { status: "qualified" } },
      { title: "Open the lead", method: "GET", path: "/leads/{{leadId}}" },
      { title: "See the funnel", method: "GET", path: "/leads/funnel" },
    ],
  },
  {
    module: "enquiries",
    summary: "Two enquiries for one lead, numbered from it; one is lost and re-opened.",
    steps: [
      customer("customers"),
      lead("leads"),
      { ...enquiry(), note: "Numbered from the lead: L-… becomes E-…-1.", check: { idx: 1, status: "ongoing" } },
      { title: "Record the mehendi enquiry", method: "POST", path: "/enquiries", body: { leadId: "{{leadId}}", type: "Mehendi", eventDate: "2027-02-12", seriousness: "S50" }, save: { enquiry2Id: "id" }, check: { idx: 2 } },
      { title: "See the lead", note: "Its first enquiry qualified it.", method: "GET", path: "/leads/{{leadId}}", check: { status: "qualified" }, from: "leads" },
      { title: "Put the mehendi on hold", method: "POST", path: "/enquiries/{{enquiry2Id}}/hold", check: { status: "on_hold" } },
      { title: "Lose it without a reason", method: "POST", path: "/enquiries/{{enquiry2Id}}/lost", body: { reason: "" }, expect: 400 },
      { title: "Lose it to a cheaper decorator", method: "POST", path: "/enquiries/{{enquiry2Id}}/lost", body: { reason: "Budget", remarks: "Went with a cheaper decorator" }, check: { status: "lost" } },
      { title: "Re-open it", method: "POST", path: "/enquiries/{{enquiry2Id}}/reopen", check: { status: "ongoing" } },
      { title: "Try an enquiry with no lead or customer", method: "POST", path: "/enquiries", body: { type: "Reception" }, expect: 400 },
      { title: "Open the first enquiry", note: "Its sibling enquiries are listed.", method: "GET", path: "/enquiries/{{enquiryId}}" },
      { title: "See the summary by type", method: "GET", path: "/enquiries/summary" },
    ],
  },
  {
    module: "quotations",
    summary: "Quote an enquiry, send Rev 0, revise it after negotiation, compare and convert Rev 1.",
    steps: [
      customer("customers"),
      lead("leads"),
      enquiry("enquiries"),
      { title: "Start the quotation", note: "It shares the enquiry's number.", method: "POST", path: "/quotations", body: { enquiryId: "{{enquiryId}}" }, save: { quotationId: "id" } },
      { title: "Open it", note: "Rev 0 is a draft.", method: "GET", path: "/quotations/{{quotationId}}", save: { rev0Id: "draft.id" }, check: { status: "draft" } },
      { title: "Try sending an empty draft", method: "POST", path: "/quotations/revisions/{{rev0Id}}/send", expect: 400 },
      {
        title: "Fill in Rev 0",
        method: "PUT",
        path: "/quotations/revisions/{{rev0Id}}",
        body: { items: [stage, flowers], discountType: "amount", discountValue: 0 },
        check: { subtotal: 180000, taxAmount: 32400, total: 212400, margin: 64000 },
      },
      { title: "Send Rev 0", method: "POST", path: "/quotations/revisions/{{rev0Id}}/send", check: { status: "sent" } },
      { title: "Try editing the sent Rev 0", note: "Sent revisions are locked.", method: "PUT", path: "/quotations/revisions/{{rev0Id}}", body: { items: [stage] }, expect: 409 },
      { title: "Start Rev 1", method: "POST", path: "/quotations/{{quotationId}}/revise", body: { summary: "Client cut the flower budget" }, save: { rev1Id: "id" }, check: { revNo: 1 } },
      {
        title: "Change Rev 1",
        method: "PUT",
        path: "/quotations/revisions/{{rev1Id}}",
        body: { items: [{ ...stage, rate: 110000 }, { aspect: "Light", element: "Fairy lights", qty: 1, rate: 15000, cost: 8000 }], discountType: "amount", discountValue: 5000 },
      },
      { title: "Compare Rev 1 with Rev 0", note: "Backdrop changed, lights added, centrepieces removed.", method: "GET", path: "/quotations/revisions/{{rev1Id}}/diff" },
      { title: "Send Rev 1", note: "Rev 0 is superseded.", method: "POST", path: "/quotations/revisions/{{rev1Id}}/send" },
      { title: "See how much negotiation took off", method: "GET", path: "/quotations/negotiation" },
      { title: "Make the order from Rev 1", method: "POST", path: "/sales-orders/from-quotation/{{quotationId}}", body: { revisionId: "{{rev1Id}}" }, from: "sales-orders" },
      { title: "Open the quotation again", note: "Rev 1 is accepted.", method: "GET", path: "/quotations/{{quotationId}}", check: { status: "accepted" } },
    ],
  },
  {
    module: "sales-orders",
    summary: "Take an order, confirm it, finish and deliver it, then raise a service order.",
    steps: [
      customer("customers"),
      { title: "Take an order for 2 cribs", method: "POST", path: "/sales-orders", body: { customerId: "{{customerId}}", channel: "offline", lines: [crib] }, save: { orderId: "id" }, check: { status: "order_received", grandTotal: 35400 } },
      { title: "Open the order", method: "GET", path: "/sales-orders/{{orderId}}", save: { orderLineId: "lines.0.id" } },
      { title: "Try delivering it before confirming", method: "POST", path: "/sales-orders/{{orderId}}/status", body: { status: "delivered" }, expect: 409 },
      { title: "Confirm the order", method: "POST", path: "/sales-orders/{{orderId}}/status", body: { status: "confirmed" } },
      { title: "Finish both cribs", method: "POST", path: "/sales-orders/{{orderId}}/lines/{{orderLineId}}/completed", body: { completedQty: 2 } },
      { title: "Try delivering 3", method: "POST", path: "/sales-orders/{{orderId}}/deliveries", body: { lines: [{ lineId: "{{orderLineId}}", quantity: 3 }] }, expect: 400 },
      { title: "Deliver both", method: "POST", path: "/sales-orders/{{orderId}}/deliveries", body: { lines: [{ lineId: "{{orderLineId}}", quantity: 2 }] } },
      { title: "Raise a service order", note: "Numbered after the order, with an S.", method: "POST", path: "/sales-orders/{{orderId}}/service-orders", body: { issue: "Wobbly leg" }, check: { type: "service", grandTotal: 0 } },
      { title: "List service orders", method: "GET", path: "/sales-orders?type=service" },
    ],
  },
  {
    module: "invoicing",
    summary: "Bill an order in two parts, issue a direct invoice and cancel it.",
    steps: [
      customer("customers"),
      ...order("sales-orders"),
      { title: "Preview what can be billed", method: "GET", path: "/invoicing/preview/sales-order/{{orderId}}" },
      { title: "Bill 1 crib", method: "POST", path: "/invoicing", body: { sourceType: "sales-order", sourceId: "{{orderId}}", lines: [{ sourceLineId: "{{orderLineId}}", quantity: 1 }] }, save: { invoiceId: "id" }, check: { grandTotal: 17700 } },
      { title: "Bill the rest", method: "POST", path: "/invoicing", body: { sourceType: "sales-order", sourceId: "{{orderId}}" }, check: { grandTotal: 17700 } },
      { title: "Try billing it again", note: "Nothing is left to bill.", method: "POST", path: "/invoicing", body: { sourceType: "sales-order", sourceId: "{{orderId}}" }, expect: 409 },
      {
        title: "Issue a direct invoice",
        method: "POST",
        path: "/invoicing/direct",
        body: { customerId: "{{customerId}}", lines: [{ name: "Design fee", quantity: 1, unitPrice: 10000, taxRate: 18 }] },
        save: { directId: "id" },
        check: { grandTotal: 11800 },
      },
      { title: "Cancel it", method: "POST", path: "/invoicing/{{directId}}/cancel", body: { reason: "Wrong address" }, check: { status: "cancelled" } },
      { title: "Open the first invoice", note: "CGST and SGST: the customer is in the same state.", method: "GET", path: "/invoicing/{{invoiceId}}" },
      { title: "See what customers owe", method: "GET", path: "/invoicing/aging" },
    ],
  },
  {
    module: "payments",
    summary: "Take part payment of an invoice, stop an overpayment, void a receipt and pay out.",
    steps: [
      customer("customers"),
      {
        title: "Issue an invoice for ₹11,800",
        method: "POST",
        path: "/invoicing/direct",
        body: { customerId: "{{customerId}}", lines: [{ name: "Design fee", quantity: 1, unitPrice: 10000, taxRate: 18 }] },
        save: { invoiceId: "id" },
        from: "invoicing",
      },
      { title: "See the payment modes", method: "GET", path: "/payments/modes" },
      { title: "Receive ₹5,000 by UPI", method: "POST", path: "/payments/receipts", body: { against: { type: "invoice", id: "{{invoiceId}}" }, amount: 5000, mode: "upi", reference: "UPI-{{run}}" }, save: { paymentId: "id" } },
      { title: "Try receiving ₹10,000 more", note: "Only ₹6,800 is still due.", method: "POST", path: "/payments/receipts", body: { against: { type: "invoice", id: "{{invoiceId}}" }, amount: 10000, mode: "cash" }, expect: 409 },
      { title: "Void the UPI receipt", note: "Voided, never deleted.", method: "POST", path: "/payments/{{paymentId}}/void", body: { reason: "Payment reversed by the bank" } },
      { title: "Pay out petty cash", method: "POST", path: "/payments/payouts", body: { partyName: "Auto fare {{run}}", amount: 350, mode: "cash" } },
      { title: "See the ledger", method: "GET", path: "/payments/ledger" },
    ],
  },
  {
    module: "purchasing",
    summary: "Raise a PO, approve it, receive goods with damage, then pay the vendor.",
    steps: [
      vendor("vendors"),
      {
        title: "Raise a PO for 10 sheets",
        method: "POST",
        path: "/purchasing/orders",
        body: { vendorId: "{{vendorId}}", lines: [{ itemId: "ply-{{run}}", name: "Plywood 18 mm", uom: "sheet", quantity: 10, unitPrice: 2200, taxRate: 18 }] },
        save: { poId: "id" },
        check: { status: "draft", grandTotal: 25960 },
      },
      { title: "Open the PO", method: "GET", path: "/purchasing/orders/{{poId}}", save: { poLineId: "lines.0.id" } },
      { title: "Try receiving before approval", method: "POST", path: "/purchasing/orders/{{poId}}/receive", body: { lines: [{ orderLineId: "{{poLineId}}", receivedQty: 10 }] }, expect: 409 },
      { title: "Submit it for approval", method: "POST", path: "/purchasing/orders/{{poId}}/submit" },
      { title: "Approve it", method: "POST", path: "/purchasing/orders/{{poId}}/approve" },
      {
        title: "Receive 10, 1 damaged",
        method: "POST",
        path: "/purchasing/orders/{{poId}}/receive",
        body: { vendorInvoiceNo: "PH/{{run}}", lines: [{ orderLineId: "{{poLineId}}", receivedQty: 10, damagedQty: 1 }] },
      },
      { title: "See the stock", note: "The damaged sheet stays out.", method: "GET", path: "/inventory/stock", from: "inventory" },
      { title: "See what vendors are owed", method: "GET", path: "/purchasing/vendor-balances?vendorId={{vendorId}}" },
      { title: "Pay ₹15,000", method: "POST", path: "/payments/payouts", body: { against: { type: "purchase-order", id: "{{poId}}" }, amount: 15000, mode: "bank_transfer", reference: "NEFT-{{run}}" }, from: "payments" },
      { title: "Try cancelling the received PO", method: "POST", path: "/purchasing/orders/{{poId}}/cancel", body: { reason: "Ordered by mistake" }, expect: 409 },
      { title: "Copy it into a new draft", method: "POST", path: "/purchasing/orders/{{poId}}/duplicate", check: { status: "draft" } },
    ],
  },
  {
    module: "expenses",
    summary: "Record spends, approve one, reject one and see the summary.",
    steps: [
      { title: "Record a site-visit fare", method: "POST", path: "/expenses", body: { payeeName: "Auto fare", description: "Site visit", lines: [{ description: "Chennai to Tambaram", rate: 350 }] }, save: { expenseId: "id" } },
      { title: "Try approving your own expense", note: "Someone else has to review it.", method: "POST", path: "/expenses/{{expenseId}}/approve", body: {}, expect: 403 },
      { title: "Approve it as the manager", method: "POST", path: "/expenses/{{expenseId}}/approve", body: { note: "OK" }, check: { status: "approved" }, as: "manager@demo" },
      {
        title: "Record a hardware bill",
        method: "POST",
        path: "/expenses",
        body: { payeeName: "Sri Balaji Hardware", billNo: "B-{{run}}", lines: [{ description: "Hinges", quantity: 40, rate: 180, taxRate: 18 }] },
        save: { billId: "id" },
      },
      { title: "Reject it as the manager", method: "POST", path: "/expenses/{{billId}}/reject", body: { reason: "No bill attached" }, check: { status: "rejected" }, as: "manager@demo" },
      { title: "Try an expense with no lines", method: "POST", path: "/expenses", body: { payeeName: "Tea", lines: [] }, expect: 400 },
      { title: "See the summary", method: "GET", path: "/expenses/summary" },
    ],
  },
  {
    module: "inventory",
    summary: "Receive at two costs, issue, transfer, adjust, count and set a reorder level.",
    steps: [
      item("hinge", "HINGE", "Soft-close hinge", { kind: "material", purchasePrice: 175 }),
      { title: "Add a site store", method: "POST", path: "/inventory/locations", body: { code: "S{{run}}", name: "Site 4 store", kind: "site" }, save: { siteStoreId: "id" } },
      receive("hinge", 20, 175),
      { ...receive("hinge", 10, 190), note: "The average cost moves to ₹180." },
      { title: "Try issuing 40", note: "Only 30 are in stock.", method: "POST", path: "/inventory/issue", body: { itemId: "{{hingeId}}", quantity: 40 }, expect: 409 },
      { title: "Issue 8 for a job", method: "POST", path: "/inventory/issue", body: { itemId: "{{hingeId}}", quantity: 8, reason: "Kitchen job" } },
      { title: "See the stores", method: "GET", path: "/inventory/locations", save: { mainStoreId: "0.id" } },
      { title: "Send 5 to the site", method: "POST", path: "/inventory/transfer", body: { itemId: "{{hingeId}}", quantity: 5, fromLocationId: "{{mainStoreId}}", toLocationId: "{{siteStoreId}}" } },
      { title: "Write off a broken one", method: "POST", path: "/inventory/adjust", body: { itemId: "{{hingeId}}", quantity: -1, reason: "Broken in handling" } },
      { title: "Count the main store", note: "Found 15, so 1 more is written off.", method: "POST", path: "/inventory/counts", body: { lines: [{ itemId: "{{hingeId}}", countedQty: 15 }] } },
      { title: "Reorder below 20", method: "PUT", path: "/inventory/reorder/{{hingeId}}", body: { level: 20 } },
      { title: "See what's running low", method: "GET", path: "/inventory/low-stock" },
      { title: "See the item's ledger", method: "GET", path: "/inventory/ledger/{{hingeId}}" },
      { title: "See the stock value", method: "GET", path: "/inventory/valuation" },
    ],
  },
  {
    module: "manufacturing",
    summary: "Give a product a bill of materials, make it for an order and use stock.",
    steps: [
      item("crib", "CRIB", "Baby crib", { salePrice: 15000 }),
      item("wood", "TEAK", "Teak plank", { kind: "material", uom: "cft" }),
      item("polish", "POLISH", "Melamine polish", { kind: "material", uom: "litre" }),
      receive("wood", 20, 2500, "inventory"),
      receive("polish", 5, 600, "inventory"),
      {
        title: "Set the crib's bill of materials",
        method: "PUT",
        path: "/manufacturing/boms/{{cribId}}",
        body: [
          { materialId: "{{woodId}}", qtyPerUnit: 4.5 },
          { materialId: "{{polishId}}", qtyPerUnit: 0.75 },
        ],
      },
      customer("customers"),
      { title: "Take an order for 2 cribs", method: "POST", path: "/sales-orders", body: { customerId: "{{customerId}}", lines: [{ ...crib, itemId: "{{cribId}}" }] }, save: { orderId: "id" }, from: "sales-orders" },
      { title: "Confirm the order", method: "POST", path: "/sales-orders/{{orderId}}/status", body: { status: "confirmed" }, from: "sales-orders" },
      { title: "Plan production for the order", method: "POST", path: "/manufacturing/orders/for/sales-order/{{orderId}}", body: {}, save: { moId: "id" } },
      { title: "Try planning it twice", method: "POST", path: "/manufacturing/orders/for/sales-order/{{orderId}}", body: {}, expect: 409 },
      { title: "See the materials needed", method: "GET", path: "/manufacturing/requirements" },
      { title: "Start production", method: "POST", path: "/manufacturing/orders/{{moId}}/start" },
      { title: "Open the production order", method: "GET", path: "/manufacturing/orders/{{moId}}", save: { outputId: "outputs.0.id" } },
      { title: "Use 9 cft teak and 1.5 l polish", method: "POST", path: "/manufacturing/orders/{{moId}}/consume", body: { lines: [{ materialId: "{{woodId}}", quantity: 9 }, { materialId: "{{polishId}}", quantity: 1.5 }] } },
      { title: "Try using 20 cft more", note: "Only 11 are left.", method: "POST", path: "/manufacturing/orders/{{moId}}/consume", body: { lines: [{ materialId: "{{woodId}}", quantity: 20 }] }, expect: 409 },
      { title: "Finish both cribs", note: "They go into stock and onto the order.", method: "POST", path: "/manufacturing/orders/{{moId}}/complete", body: { lines: [{ outputId: "{{outputId}}", quantity: 2 }] }, check: { status: "completed" } },
      { title: "See the production board", method: "GET", path: "/manufacturing/board" },
    ],
  },
  {
    module: "indents",
    summary: "A site asks stores for rice; it is approved, issued in part and closed.",
    steps: [
      item("rice", "RICE", "Rice", { kind: "material", uom: "kg" }),
      receive("rice", 25, 60, "inventory"),
      { title: "Raise an indent for 30 kg", method: "POST", path: "/indents", body: { requesterUnitName: "Site 4 kitchen", priority: "urgent", lines: [{ itemId: "{{riceId}}", name: "Rice", uom: "kg", requestedQty: 30 }] }, save: { indentId: "id" } },
      { title: "See what awaits me", method: "GET", path: "/indents/awaiting-me" },
      { title: "Approve it", note: "As admin you can approve every level.", method: "POST", path: "/indents/{{indentId}}/approve", body: {} },
      { title: "Open the indent", method: "GET", path: "/indents/{{indentId}}", save: { indentLineId: "lines.0.id" } },
      { title: "Issue 20 kg", method: "POST", path: "/indents/{{indentId}}/fulfil", body: { lines: [{ lineId: "{{indentLineId}}", quantity: 20 }] }, check: { status: "partially_fulfilled" } },
      { title: "Try issuing 15 kg more", note: "Only 10 kg are still asked for.", method: "POST", path: "/indents/{{indentId}}/fulfil", body: { lines: [{ lineId: "{{indentLineId}}", quantity: 15 }] }, expect: 400 },
      { title: "Close it", method: "POST", path: "/indents/{{indentId}}/close", body: { note: "The rest isn't needed" } },
    ],
  },
  {
    module: "projects",
    summary: "Budget a job, commit a PO and an expense against it, and track cost and tasks.",
    steps: [
      customer("customers"),
      vendor("vendors"),
      { title: "Start a project", method: "POST", path: "/projects", body: { name: "Meera flat {{run}}", customerId: "{{customerId}}", budget: 240000, contractValue: 320000, status: "active" }, save: { projectId: "id" } },
      { title: "Budget by cost head", method: "PUT", path: "/projects/{{projectId}}/budget", body: [{ costHead: "Carpentry", amount: 180000 }, { costHead: "Electrical", amount: 60000 }] },
      {
        title: "Raise a carpentry PO",
        method: "POST",
        path: "/purchasing/orders",
        body: { vendorId: "{{vendorId}}", projectId: "{{projectId}}", costHead: "Carpentry", lines: [{ name: "Plywood 18 mm", uom: "sheet", quantity: 30, unitPrice: 2200, taxRate: 18 }] },
        save: { poId: "id" },
        from: "purchasing",
      },
      { title: "Submit the PO", method: "POST", path: "/purchasing/orders/{{poId}}/submit", from: "purchasing" },
      { title: "Approve the PO", method: "POST", path: "/purchasing/orders/{{poId}}/approve", from: "purchasing" },
      {
        title: "Record the electrician's bill",
        method: "POST",
        path: "/expenses",
        body: { payeeName: "Electrician", projectId: "{{projectId}}", costHead: "Electrical", lines: [{ description: "Wiring", rate: 12000 }] },
        save: { expenseId: "id" },
        from: "expenses",
      },
      { title: "Approve the bill as the manager", method: "POST", path: "/expenses/{{expenseId}}/approve", body: {}, from: "expenses", as: "manager@demo" },
      { title: "See the cost against budget", note: "Committed from the PO, actual from the bill.", method: "GET", path: "/projects/{{projectId}}/costs" },
      { title: "Add a task", method: "POST", path: "/projects/{{projectId}}/tasks", body: { title: "Fit the wardrobes", weight: 2 }, save: { taskId: "id" } },
      { title: "Mark it done", method: "PATCH", path: "/projects/{{projectId}}/tasks/{{taskId}}", body: { status: "done" } },
      { title: "See every project", method: "GET", path: "/projects/portfolio" },
    ],
  },
  {
    module: "auth",
    summary: "Add a person, sign them in, change and reset their password, and switch the account off.",
    steps: [
      {
        title: "Add Ravi with a first password",
        method: "POST",
        path: "/auth/users",
        body: { email: "ravi.{{run}}@example.com", name: "Ravi", password: "first-pass1" },
        save: { userId: "id" },
        check: { state: "active", mustChangePassword: true },
      },
      { title: "Try to add him again", method: "POST", path: "/auth/users", body: { email: "RAVI.{{run}}@example.com", name: "Ravi again", password: "first-pass1" }, expect: 409 },
      { title: "Sign in with a wrong password", note: "The same answer as for an email nobody has.", method: "POST", path: "/auth/login", body: { email: "ravi.{{run}}@example.com", password: "wrong-pass1" }, expect: 401 },
      { title: "Sign in", note: "Keep the token: it is the session.", method: "POST", path: "/auth/login", body: { email: "ravi.{{run}}@example.com", password: "first-pass1" }, save: { token: "token" }, check: { mustChangePassword: true } },
      { title: "Who is signed in?", method: "POST", path: "/auth/session", body: { token: "{{token}}" }, check: { "user.name": "Ravi" } },
      { title: "Try a password without a digit", method: "POST", path: "/auth/password", body: { token: "{{token}}", current: "first-pass1", next: "onlyletters" }, expect: 400 },
      { title: "Choose his own password", method: "POST", path: "/auth/password", body: { token: "{{token}}", current: "first-pass1", next: "second-pass2" }, check: { mustChangePassword: false } },
      { title: "Make a one-time reset link", note: "For someone who forgot and can't get the email.", method: "POST", path: "/auth/users/{{userId}}/reset-link", save: { resetToken: "token" } },
      { title: "Set a new password with the link", method: "POST", path: "/auth/reset", body: { token: "{{resetToken}}", password: "third-pass3" } },
      { title: "Use the same link again", method: "POST", path: "/auth/reset", body: { token: "{{resetToken}}", password: "fourth-pass4" }, expect: 400 },
      { title: "The old session has ended", note: "A reset signs out every session.", method: "POST", path: "/auth/session", body: { token: "{{token}}" }, expect: 401 },
      { title: "Switch the account off", method: "POST", path: "/auth/users/{{userId}}/active", body: { active: false }, check: { state: "inactive" } },
      { title: "He can't sign in now", method: "POST", path: "/auth/login", body: { email: "ravi.{{run}}@example.com", password: "third-pass3" }, expect: 401 },
      { title: "See the sign-in history", method: "GET", path: "/auth/logins" },
      { title: "See everyone's accounts", method: "GET", path: "/auth/users" },
    ],
  },
  {
    module: "dashboard",
    summary: "See the figures, pick your own tiles, and go back to everyone's default.",
    steps: [
      customer("sales-orders"),
      ...order("sales-orders"),
      { title: "See the dashboard", note: "Each tile is worked out from its module now.", method: "GET", path: "/dashboard", check: { layout: "built-in" } },
      { title: "See the tiles you can add", method: "GET", path: "/dashboard/tiles" },
      { title: "Keep only money and orders", method: "PUT", path: "/dashboard/layout", body: { tiles: ["invoicing.receivable", "sales-orders.active"] }, check: { layout: "mine" } },
      { title: "See your own dashboard", method: "GET", path: "/dashboard", check: { layout: "mine", "tiles.1.key": "sales-orders.active", "tiles.1.ok": true } },
      { title: "Refresh one tile", method: "GET", path: "/dashboard/tiles/sales-orders.active" },
      { title: "Try a tile that doesn't exist", method: "PUT", path: "/dashboard/layout", body: { tiles: ["weather"] }, expect: 400 },
      { title: "Go back to the default", method: "DELETE", path: "/dashboard/layout", check: { layout: "built-in" } },
    ],
  },
  {
    module: "audit",
    summary: "Change a customer, then read its story, search the log and download it.",
    steps: [
      customer("customers"),
      { title: "Give the customer 30 days to pay", method: "PATCH", path: "/customers/{{customerId}}", body: { name: "Meera Interiors {{run}}", state: "Tamil Nadu", paymentTermsDays: 30 }, from: "customers" },
      { title: "See the customer's history", note: "Oldest first, in plain sentences.", method: "GET", path: "/audit/history/customer/{{customerId}}", check: { "0.action": "create", "1.action": "update" } },
      { title: "Search the customers module", method: "GET", path: "/audit?module=customers&limit=20" },
      { title: "Search by the customer's number", method: "GET", path: "/audit?search=CUST" },
      { title: "See who did how much", method: "GET", path: "/audit/activity" },
      { title: "Download it as a spreadsheet", note: "A CSV file that Excel opens.", method: "GET", path: "/audit/export?module=customers" },
      { title: "Try a date that doesn't exist", method: "GET", path: "/audit?from=2026-02-30", expect: 400 },
    ],
  },
  {
    module: "logs",
    summary: "Report a problem, find it by its reference and resolve it; catch an app error; read the logs and clear old notes.",
    steps: [
      {
        title: "Report a problem",
        note: "Keep the reference: it is what the person would quote.",
        method: "POST",
        path: "/logs/problems",
        body: { message: "Invoice for order {{run}} shows the wrong address", path: "/invoices", steps: ["10:01 page: /invoices", "10:02 click: Print"], device: { screen: "390x844" } },
        save: { ref: "ref" },
      },
      { title: "Try a report with no detail", method: "POST", path: "/logs/problems", body: { message: "bad" }, expect: 400 },
      { title: "Find it by the reference", note: "A reference finds its problem whatever the other filters say.", method: "GET", path: "/logs/problems?search={{ref}}", save: { problemId: "0.id" }, check: { "0.source": "report", "0.ref": "{{ref}}" } },
      { title: "Open the problem", note: "With the page, the steps before it and the device.", method: "GET", path: "/logs/problems/{{problemId}}" },
      { title: "Mark it resolved", method: "PUT", path: "/logs/problems/{{problemId}}", body: { resolved: true, note: "Fixed the address on the customer" }, check: { note: "Fixed the address on the customer" } },
      { title: "A screen crashes in the app", note: "The app sends it in by itself.", method: "POST", path: "/logs/client-errors", body: { kind: "screen", message: "Cannot read properties of undefined (reading 'lines') {{run}}", stack: "at InvoiceView (invoice.tsx:42)", path: "/invoices/7" }, save: { appRef: "ref" } },
      { title: "See the open problems", method: "GET", path: "/logs/problems?state=open" },
      {
        title: "Report an error from the browser",
        note: "The password in it is hidden before saving.",
        method: "POST",
        path: "/logs",
        body: { level: "error", source: "browser", message: "Chart failed to draw ({{run}})", data: { page: "/dashboard", password: "hunter22" } },
        check: { saved: true },
      },
      { title: "Read the errors", method: "GET", path: "/logs?level=error&search={{run}}", check: { "entries.0.source": "browser", "entries.0.data.password": "[hidden]" }, save: { requestId: "entries.0.requestId" } },
      { title: "Follow that request", note: "Every note made while handling it.", method: "GET", path: "/logs?requestId={{requestId}}" },
      { title: "Sign in with a wrong password", note: "Refused requests are kept as warnings.", method: "POST", path: "/auth/login", body: { email: "nobody.{{run}}@example.com", password: "wrong-pass1" }, expect: 401, from: "auth" },
      { title: "Read the warnings", method: "GET", path: "/logs?level=warn", check: { "entries.0.data.status": 401 } },
      { title: "See the last day at a glance", method: "GET", path: "/logs/summary" },
      { title: "Try to clear today's notes", method: "DELETE", path: "/logs?olderThanDays=0", expect: 400 },
      { title: "Clear notes older than 30 days", note: "Warnings and errors stay.", method: "DELETE", path: "/logs?olderThanDays=30&upToLevel=info" },
    ],
  },
  {
    module: "settings",
    summary: "Fill in the company's details, choose your own settings, and see the change in the audit log.",
    steps: [
      { title: "See every setting", method: "GET", path: "/settings" },
      { title: "Enter the company's name and GSTIN", method: "PUT", path: "/settings", body: { "company.name": "Meera Interiors {{run}}", "company.gstin": "33AABCM1234F1Z5" } },
      { title: "Try a GSTIN that's too short", method: "PUT", path: "/settings", body: { "company.gstin": "33AAB" }, expect: 400 },
      { title: "Try a time zone that doesn't exist", method: "PUT", path: "/settings", body: { "locale.timeZone": "Chennai/Marina" }, expect: 400 },
      { title: "Show 50 rows per page, just for me", method: "PUT", path: "/settings/mine", body: { "person.pageSize": 50 } },
      { title: "Try a personal setting for the whole company", method: "PUT", path: "/settings", body: { "person.theme": "dark" }, expect: 400 },
      { title: "Switch to US dollars", method: "PUT", path: "/settings", body: { "money.currency": "USD" } },
      { title: "Put the currency back to the default", method: "DELETE", path: "/settings/money.currency" },
      { title: "Read the values, as code would", method: "GET", path: "/settings/values" },
      { title: "See the change in the audit log", method: "GET", path: "/audit?module=settings", from: "audit" },
    ],
  },
];

export const scenarioFor = (module: string) => SCENARIOS.find((s) => s.module === module) ?? null;
