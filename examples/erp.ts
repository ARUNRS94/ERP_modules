/**
 * Every module wired together, as a host app would do it (e.g. in a Next.js app's lib/erp.ts).
 * Leave out the modules you don't need: each one only needs core and the ports you pass it.
 *
 * It is type-checked with the modules (npm run typecheck), so it stays in step with their APIs.
 */
import { createAccess, accessRoutes, manifest as access } from "@erp/access";
import { auditRoutes, createAudit, manifest as auditLog } from "@erp/audit";
import { authRoutes, createAuth, manifest as auth, tokenFrom } from "@erp/auth";
import { cashflowManifest } from "@erp/cashflow/erp";
import { createCashflow } from "@erp/cashflow/server";
import { catalogRoutes, createCatalog, manifest as catalog } from "@erp/catalog";
import { coreRoutes, createHandler, manifest as core, migrate, type PaidLookup, type Pool } from "@erp/core";
import { createCustomers, customerRoutes, manifest as customers } from "@erp/customers";
import { createDashboard, dashboardRoutes, manifest as dashboard } from "@erp/dashboard";
import { createEnquiries, enquiryRoutes, manifest as enquiries } from "@erp/enquiries";
import { createExpenses, expenseRoutes, manifest as expenses } from "@erp/expenses";
import { createIndents, indentRoutes, manifest as indents } from "@erp/indents";
import { createInventory, inventoryRoutes, manifest as inventory } from "@erp/inventory";
import { createInvoicing, invoiceRoutes, manifest as invoicing } from "@erp/invoicing";
import { createLeads, leadRoutes, manifest as leads } from "@erp/leads";
import { createLogs, logRequests, logRoutes, manifest as logs } from "@erp/logs";
import { createManufacturing, manufacturingRoutes, manifest as manufacturing } from "@erp/manufacturing";
import { createPayments, paymentRoutes, manifest as payments } from "@erp/payments";
import { createProjects, projectRoutes, manifest as projects } from "@erp/projects";
import { createPurchasing, purchasingRoutes, manifest as purchasing } from "@erp/purchasing";
import { createQuotations, quotationRoutes, manifest as quotations } from "@erp/quotations";
import { createSalesOrders, salesOrderRoutes, manifest as salesOrders } from "@erp/sales-orders";
import { createSettings, manifest as settings, settingRoutes } from "@erp/settings";
import { createVendors, vendorRoutes, manifest as vendors } from "@erp/vendors";
import { erpTiles } from "./tiles";

export interface ErpOptions {
  /** Signs session tokens: at least 32 characters, from an environment variable such as AUTH_SECRET. */
  secret: string;
  /** Which company a request is for, before anyone signs in: from the host name, a path segment, or one fixed value. */
  workspaceOf(request: Request): string;
  /** Sends "forgot password" links (by email, SMS…). Without it, administrators issue reset links. */
  deliverReset?: Parameters<typeof createAuth>[0]["deliverReset"];
}

export async function createErp(pool: Pool, options: ErpOptions) {
  /* 1. Tables: run once per deploy (safe to run concurrently). */
  const client = await pool.connect();
  try {
    await migrate(client, [core, access, auth, logs, auditLog, settings, dashboard, customers, vendors, catalog, leads, enquiries, quotations, salesOrders, invoicing, payments, purchasing, expenses, inventory, manufacturing, indents, projects, await cashflowManifest()]);
  } finally {
    client.release();
  }

  /* 2. Services. Ports connect them; none reads another's tables. */
  const company = () => ({ state: "Tamil Nadu" }); // your company's state, for CGST/SGST vs IGST
  const db = pool;

  // Warnings and errors also go to the console as JSON lines, for the host's own log search.
  const logService = createLogs({ db, echo: "warn" });
  const accessService = createAccess({ db });
  const authService = createAuth({ db, secret: options.secret, deliverReset: options.deliverReset });
  const auditService = createAudit({ db });
  const settingService = createSettings({ db });
  const customerService = createCustomers({ db });
  const vendorService = createVendors({ db });
  const catalogService = createCatalog({ db });
  const inventoryService = createInventory({ db, items: catalogService.directory() });
  const leadService = createLeads({ db });
  // Enquiries tell quotations when they are lost, and quotations tell enquiries when they are sent or ordered.
  let quotationService!: ReturnType<typeof createQuotations>;
  const enquiryService = createEnquiries({
    db,
    leads: leadService.enquiryLink(),
    customers: customerService.directory(),
    quotations: { closed: (...a) => quotationService.enquiryHooks().closed(...a) },
  });
  quotationService = createQuotations({ db, customers: customerService.directory(), enquiries: enquiryService.link() });

  // Orders, invoices and payments refer to each other, so the lookups are resolved lazily.
  let paymentService!: ReturnType<typeof createPayments>;
  let invoiceService!: ReturnType<typeof createInvoicing>;
  const paid: PaidLookup = { paidAgainst: (...a) => paymentService.paidLookup().paidAgainst(...a) };

  const orderService = createSalesOrders({
    db,
    customers: customerService.directory(),
    quotations: quotationService.orderSource(),
    company,
    paid,
    invoiced: { invoicedQty: (...a) => invoiceService.invoicedLookup().invoicedQty(...a) },
  });
  invoiceService = createInvoicing({ db, customers: customerService.directory(), sources: { "sales-order": orderService.billable() }, paid, company });

  const purchasingService = createPurchasing({
    db,
    vendors: vendorService.directory(),
    categories: catalogService.categoryDirectory(),
    paid,
    stock: inventoryService.stockPort(),
    company,
  });
  const expenseService = createExpenses({
    db,
    vendors: vendorService.directory(),
    categories: catalogService.categoryDirectory(),
    purchaseOrders: purchasingService.poLookup(),
    paid,
  });
  paymentService = createPayments({
    db,
    customers: customerService.directory(),
    vendors: vendorService.directory(),
    documents: {
      "sales-order": { direction: "in", source: orderService.payable(), label: "order" },
      invoice: { direction: "in", source: invoiceService.payable(), label: "invoice" },
      "purchase-order": { direction: "out", source: purchasingService.payable(), label: "purchase order" },
      expense: { direction: "out", source: expenseService.payable(), label: "expense" },
    },
  });

  const manufacturingService = createManufacturing({
    db,
    stock: inventoryService.stockPort(),
    items: catalogService.directory(),
    targets: { "sales-order": orderService.productionTarget() },
  });
  const indentService = createIndents({ db, stock: inventoryService.stockPort(), approvalChain: ["manager"] });
  const projectService = createProjects({
    db,
    customers: customerService.directory(),
    costSources: [purchasingService.projectCosts(), expenseService.projectCosts()],
  });
  const dashboardService = createDashboard({
    db,
    tiles: erpTiles({ leads: leadService, enquiries: enquiryService, orders: orderService, invoicing: invoiceService, purchasing: purchasingService, expenses: expenseService, inventory: inventoryService }),
    parallel: true, // a pg Pool runs the tiles' queries side by side
    onTileError: (key, error) => logService.logger("dashboard").error(`Tile ${key} failed`, error),
  });
  const cashflowService = createCashflow({ pool: pool as never, incomeProviders: [paymentService.cashflowIncome()] });

  /* 3. One HTTP handler for every module, e.g. app/api/erp/[...path]/route.ts exports GET/POST/PUT/PATCH/DELETE = handler. */
  const signedIn = async (request: Request) => {
    const s = await authService.verify(tokenFrom(request)); // the session cookie or Bearer token: never the URL or body
    return s ? accessService.contextFor({ workspaceId: s.workspaceId, userId: s.userId, actor: s.user.email }) : null;
  };
  const api = createHandler({
    basePath: "/api/erp",
    async getContext(request) {
      const ctx = await signedIn(request);
      if (ctx) return ctx;
      // Someone not signed in may only sign in (login, forgot, reset) and report an error in the app (the sign-in page can fail too).
      const path = new URL(request.url).pathname;
      return path.startsWith("/api/erp/auth/") || path === "/api/erp/logs/client-errors" ? { workspaceId: options.workspaceOf(request), permissions: [] } : null;
    },
    // Unexpected errors are kept in the logs with their stack and request id.
    onError: logService.errorReporter(),
    groups: [
      coreRoutes(pool),
      accessRoutes(accessService),
      authRoutes(authService, { cookie: { secure: true } }),
      logRoutes(logService),
      auditRoutes(auditService),
      settingRoutes(settingService),
      dashboardRoutes(dashboardService),
      customerRoutes(customerService),
      vendorRoutes(vendorService),
      catalogRoutes(catalogService),
      leadRoutes(leadService),
      enquiryRoutes(enquiryService),
      quotationRoutes(quotationService),
      salesOrderRoutes(orderService),
      invoiceRoutes(invoiceService),
      paymentRoutes(paymentService),
      purchasingRoutes(purchasingService),
      expenseRoutes(expenseService),
      inventoryRoutes(inventoryService),
      manufacturingRoutes(manufacturingService),
      indentRoutes(indentService),
      projectRoutes(projectService),
    ],
  });

  // Each request gets an id; refusals, failures and slow requests are logged.
  const handler = logRequests(api, { logs: logService, who: signedIn, skip: (r) => new URL(r.url).pathname === "/api/erp/health" });

  return {
    handler,
    services: {
      access: accessService,
      auth: authService,
      logs: logService,
      audit: auditService,
      settings: settingService,
      dashboard: dashboardService,
      customers: customerService,
      vendors: vendorService,
      catalog: catalogService,
      inventory: inventoryService,
      leads: leadService,
      enquiries: enquiryService,
      quotations: quotationService,
      orders: orderService,
      invoicing: invoiceService,
      payments: paymentService,
      purchasing: purchasingService,
      expenses: expenseService,
      manufacturing: manufacturingService,
      indents: indentService,
      projects: projectService,
      cashflow: cashflowService,
    },
  };
}
