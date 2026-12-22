import { randomBytes } from "node:crypto";
import { accessRoutes, createAccess, manifest as access } from "@erp/access";
import { accountingRoutes, createAccounting, manifest as accounting } from "@erp/accounting";
import { approvalRoutes, createApprovals, manifest as approvals } from "@erp/approvals";
import { attachmentRoutes, createAttachments, manifest as attachments } from "@erp/attachments";
import { complianceRoutes, createCompliance, manifest as compliance } from "@erp/compliance";
import { createEmployees, employeeRoutes, manifest as employees } from "@erp/employees";
import { createImportExport, importExportRoutes, manifest as importExport, type Target } from "@erp/import-export";
import { createNotifications, manifest as notifications, notificationRoutes } from "@erp/notifications";
import { billingRoutes, createBilling, manifest as billing } from "@erp/billing";
import { createCrm, crmRoutes, manifest as crm } from "@erp/crm";
import { createHelpdesk, helpdeskRoutes, manifest as helpdesk } from "@erp/helpdesk";
import { createTimesheets, manifest as timesheets, timesheetRoutes } from "@erp/timesheets";
import { createTenancy, manifest as tenancy, tenancyRoutes } from "@erp/tenancy";
import { createPayroll, manifest as payroll, payrollRoutes } from "@erp/payroll";
import { createWarehouse, manifest as warehouse, warehouseRoutes } from "@erp/warehouse";
import { auditRoutes, createAudit, manifest as auditLog } from "@erp/audit";
import { authRoutes, createAuth, manifest as auth } from "@erp/auth";
import { catalogRoutes, createCatalog, manifest as catalog } from "@erp/catalog";
import { coreRoutes, createHandler, manifest as core, migrate, type ModuleManifest, type PaidLookup, type Pool, type RequestContext } from "@erp/core";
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
import { erpTiles } from "../../examples/tiles";

/** Every module the demo runs, in the order they are listed. Cashflow has its own app and UI, so it is shown but not mounted. */
export const manifests: ModuleManifest[] = [core, access, auth, logs, auditLog, settings, dashboard, customers, vendors, catalog, leads, enquiries, quotations, salesOrders, invoicing, payments, purchasing, expenses, inventory, manufacturing, indents, projects, notifications, attachments, importExport, employees, approvals, accounting, warehouse, compliance, payroll, billing, tenancy, crm, helpdesk, timesheets];

/*
 * The demo's sessions only need to last as long as its in-memory database, so without AUTH_SECRET
 * each server instance makes its own. A real app must set AUTH_SECRET.
 */
const secret = process.env.AUTH_SECRET ?? randomBytes(32).toString("hex");

/** Builds the services and their route groups on a pool. Nothing touches the database until a service is called. */
export function wire(pool: Pool) {
  const db = pool;
  const company = () => ({ state: "Tamil Nadu" });

  const logService = createLogs({ db, echo: "warn" });
  const accessService = createAccess({ db });
  // The demo sends no email, so "forgot password" only answers politely; an admin issues reset links instead.
  const authService = createAuth({ db, secret });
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
  const purchasingService = createPurchasing({ db, vendors: vendorService.directory(), categories: catalogService.categoryDirectory(), paid, stock: inventoryService.stockPort(), company });
  const expenseService = createExpenses({ db, vendors: vendorService.directory(), categories: catalogService.categoryDirectory(), purchaseOrders: purchasingService.poLookup(), paid });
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
  const manufacturingService = createManufacturing({ db, stock: inventoryService.stockPort(), items: catalogService.directory(), targets: { "sales-order": orderService.productionTarget() } });
  const indentService = createIndents({ db, stock: inventoryService.stockPort(), approvalChain: ["manager"] });
  // Timesheets log time to projects, and projects count approved hours as labour cost.
  let projectService!: ReturnType<typeof createProjects>;
  const timesheetService = createTimesheets({
    db,
    projects: {
      async get(_q, workspaceId, id) {
        const p = await projectService.get({ workspaceId, actor: null }, id).catch(() => null);
        return p && { id: p.id, name: `${p.code} ${p.name}`, open: p.status === "planning" || p.status === "active" };
      },
    },
  });
  projectService = createProjects({ db, customers: customerService.directory(), costSources: [purchasingService.projectCosts(), expenseService.projectCosts(), timesheetService.projectCosts()] });
  const notificationService = createNotifications({ db });
  const billingService = createBilling({ db, customers: customerService.directory() });
  const crmService = createCrm({ db, customers: customerService.directory() });
  const helpdeskService = createHelpdesk({ db, customers: customerService.directory() });
  // Each demo workspace is its own installation, so visitors only see the organizations they made.
  const tenancyService = createTenancy({ db, realmOf: (ctx) => ctx.workspaceId });
  const attachmentService = createAttachments({ db });
  const employeeService = createEmployees({ db });
  const people = employeeService.directory();
  const approvalService = createApprovals({
    db,
    // "Manager" steps go to the requester's manager in the employees module, matched by email.
    managerOf: async (q, ws, who) => {
      const list = await people.list(q, ws);
      const me = list.find((e) => e.email?.toLowerCase() === who);
      return list.find((e) => e.id === me?.managerId)?.email ?? null;
    },
    notify: async (ctx, to, r) => {
      if (to.person) await notificationService.send(ctx, { to: [to.person], kind: "approval", title: `${r.ref} needs your approval`, body: r.title, link: "/app/approvals" });
    },
  });
  const accountingService = createAccounting({ db });
  const warehouseService = createWarehouse({ db });
  const complianceService = createCompliance({ db });
  const payrollService = createPayroll({ db, people, poster: accountingService.poster() });
  const targets: Target[] = [
    {
      key: "customers",
      label: "Customers",
      permission: "customers.manage",
      fields: [
        { key: "name", label: "Name", required: true, example: "Meera Interiors" },
        { key: "contactPerson", label: "Contact person", example: "Meera" },
        { key: "mobile", label: "Mobile", example: "98400 12345" },
        { key: "email", label: "Email", type: "email", example: "meera@example.com" },
        { key: "taxId", label: "GSTIN" },
        { key: "state", label: "State", example: "Tamil Nadu" },
        { key: "paymentTermsDays", label: "Days to pay", type: "int", example: "30" },
      ],
      create: (q, c, row) => customerService.withTx(q).create(c, row as never),
      rows: async (c) => (await customerService.list(c, { limit: 500 })).map((x) => ({ ...x })),
    },
    {
      key: "vendors",
      label: "Vendors",
      permission: "vendors.manage",
      fields: [
        { key: "name", label: "Name", required: true, example: "Sri Balaji Traders" },
        { key: "contactPerson", label: "Contact person" },
        { key: "mobile", label: "Mobile", example: "98410 54321" },
        { key: "email", label: "Email", type: "email" },
        { key: "taxId", label: "GSTIN" },
        { key: "state", label: "State", example: "Tamil Nadu" },
      ],
      create: (q, c, row) => vendorService.withTx(q).create(c, row as never),
      rows: async (c) => (await vendorService.list(c, { limit: 500 })).map((x) => ({ ...x })),
    },
    {
      key: "items",
      label: "Items",
      permission: "catalog.manage",
      fields: [
        { key: "sku", label: "SKU", required: true, example: "CB-1KG" },
        { key: "name", label: "Name", required: true, example: "Coffee beans 1kg" },
        { key: "kind", label: "Kind", options: ["product", "material", "service"], example: "product" },
        { key: "uom", label: "Unit", example: "nos" },
        { key: "salePrice", label: "Sale price", type: "number", example: "650" },
        { key: "purchasePrice", label: "Purchase price", type: "number", example: "480" },
      ],
      create: (q, c, row) => catalogService.withTx(q).items.create(c, row as never),
      rows: async (c) => (await catalogService.items.list(c, { limit: 500 })).map((x) => ({ ...x })),
    },
    {
      key: "employees",
      label: "Employees",
      permission: "employees.manage",
      fields: [
        { key: "name", label: "Name", required: true, example: "Asha Raman" },
        { key: "email", label: "Email", type: "email", example: "asha@example.com" },
        { key: "phone", label: "Phone", example: "98400 11111" },
        { key: "location", label: "Location", example: "Chennai" },
        { key: "joinDate", label: "Joined on", type: "date", example: "2025-04-01" },
      ],
      create: (q, c, row) => employeeService.withTx(q).create(c, row as never),
      rows: async (c) => (await employeeService.list(c, { limit: 500 })).map((x) => ({ ...x })),
    },
  ];
  const importExportService = createImportExport({ db, targets });
  const dashboardService = createDashboard({
    db,
    tiles: erpTiles({ leads: leadService, enquiries: enquiryService, orders: orderService, invoicing: invoiceService, purchasing: purchasingService, expenses: expenseService, inventory: inventoryService }),
    onTileError: (key, error) => logService.logger("dashboard").error(`Tile ${key} failed`, error),
  });

  const services = {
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
    notifications: notificationService,
    attachments: attachmentService,
    importExport: importExportService,
    employees: employeeService,
    approvals: approvalService,
    accounting: accountingService,
    warehouse: warehouseService,
    compliance: complianceService,
    payroll: payrollService,
    billing: billingService,
    tenancy: tenancyService,
    crm: crmService,
    helpdesk: helpdeskService,
    timesheets: timesheetService,
  };
  const groups = [
    coreRoutes(pool),
    accessRoutes(accessService),
    authRoutes(authService),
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
    notificationRoutes(notificationService),
    attachmentRoutes(attachmentService),
    importExportRoutes(importExportService),
    employeeRoutes(employeeService),
    approvalRoutes(approvalService),
    accountingRoutes(accountingService),
    warehouseRoutes(warehouseService),
    complianceRoutes(complianceService),
    payrollRoutes(payrollService),
    billingRoutes(billingService),
    tenancyRoutes(tenancyService),
    crmRoutes(crmService),
    helpdeskRoutes(helpdeskService),
    timesheetRoutes(timesheetService),
  ];
  return { services, groups };
}

/** Everyone using the demo acts as this admin, in the shared "demo" workspace unless they ask for their own. */
export const demoCtx: RequestContext = { workspaceId: "demo", actor: "visitor@demo", permissions: "*", roles: ["admin"], timeZone: "Asia/Kolkata" };

/** The header the test bench sends so each browser works on its own data. */
export const WORKSPACE_HEADER = "x-erp-workspace";

/** Lets the test bench act as someone else (a manager approving), still as an admin. */
export const ACTOR_HEADER = "x-erp-actor";

/** The demo context for a request: its own workspace and person if it names valid ones. */
export function contextFor(request: Request): RequestContext {
  const ws = request.headers.get(WORKSPACE_HEADER)?.trim().toLowerCase();
  const actor = request.headers.get(ACTOR_HEADER)?.trim().toLowerCase();
  return {
    ...demoCtx,
    workspaceId: ws && /^[a-z0-9-]{3,40}$/.test(ws) ? ws : demoCtx.workspaceId,
    actor: actor && /^[a-z0-9._-]{1,40}@demo$/.test(actor) ? actor : demoCtx.actor,
  };
}

/** The demo's HTTP handler. Every change, refusal and failure is logged, so the logs module has something to show. */
export function handlerFor(wired: ReturnType<typeof wire>) {
  const api = createHandler({ basePath: "/api/erp", getContext: contextFor, groups: wired.groups, onError: wired.services.logs.errorReporter() });
  return logRequests(api, { logs: wired.services.logs, who: contextFor, record: "writes" });
}

export type Erp = ReturnType<typeof wire> & { handler: (request: Request) => Promise<Response>; startedAt: string };

let ready: Promise<Erp> | null = null;

/**
 * The live demo: an in-memory Postgres (PGlite) inside the server, with every module's tables.
 * Its data lasts as long as the server instance, and resets when it restarts.
 */
export function erp(): Promise<Erp> {
  ready ??= (async () => {
    const { PGlite } = await import("@electric-sql/pglite");
    const pg = new PGlite();
    // PGlite runs one query at a time; a connection is the same database.
    const query = (text: string, params?: unknown[]) => pg.query(text, params as any[]) as Promise<{ rows: any[] }>;
    const pool: Pool = { query, connect: async () => ({ query, release() {} }) };
    await migrate(pool, manifests);
    const wired = wire(pool);
    const handler = handlerFor(wired);
    return { ...wired, handler, startedAt: new Date().toISOString() };
  })().catch((error) => {
    ready = null;
    throw error;
  });
  return ready;
}

let queue: Promise<unknown> = Promise.resolve();

/** Runs one request at a time: PGlite has a single session, so concurrent transactions would mix. */
export function serial<T>(run: () => Promise<T>): Promise<T> {
  const next = queue.then(run, run);
  queue = next.catch(() => undefined);
  return next;
}
