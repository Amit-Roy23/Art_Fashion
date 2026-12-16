// Pure business operations on the DB. They mutate the draft they are given:
// the client store wraps them in immer, and the backend seed replays them on a
// plain object to build a realistic history. No React / browser APIs here.
import { isValidGstin } from "./shipping";
import type { Activity, Artisan, Challan, Customer, DB, Feedback, JobCategory, Order, OrderCategory, OrderRequest, Photo, Piece, Vendor, WorkCategory } from "./types";

export interface Ctx {
  now: string;
  by: string;
}

export class OpError extends Error {}

let idSeq = 0;
// Id tape: the live store re-runs an operation when someone else saved first; replaying the
// ids generated the first time keeps links (e.g. "open the new order") pointing at the same record.
let tape: { ids: string[]; pos: number; replay: boolean } | null = null;
export function withIdTape<R>(ids: string[], replay: boolean, fn: () => R): R {
  const prev = tape;
  tape = { ids, pos: 0, replay };
  try {
    return fn();
  } finally {
    tape = prev;
  }
}
export function uid(prefix = "") {
  if (tape?.replay && tape.pos < tape.ids.length) return tape.ids[tape.pos++];
  idSeq = (idSeq + 1) % 1e6;
  const id = `${prefix}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}${idSeq.toString(36)}`;
  if (tape) {
    tape.ids.push(id);
    tape.pos++;
  }
  return id;
}

function nextNumber(db: DB, key: string, prefix: string, at: string) {
  db.counters[key] = (db.counters[key] ?? 0) + 1;
  const yy = at.slice(2, 4);
  return `${prefix}-${yy}-${String(db.counters[key]).padStart(4, "0")}`;
}

function requireRemarks(remarks: string | undefined, what = "Remarks") {
  if (!remarks || remarks.trim().length < 3) throw new OpError(`${what} are mandatory (min 3 characters).`);
  return remarks.trim();
}

function log(db: DB, ctx: Ctx, a: Omit<Activity, "id" | "at" | "by">) {
  db.activity.unshift({ id: uid("a"), at: ctx.now, by: ctx.by, ...a });
}

// Internal states (new / in production / submitted / returned …) are set automatically by the
// workflow and are not edited by people. "sys:<CATEGORY>" ids work even if a matching option was
// ever removed from the settings, so the logic can never lose track of a state.
const SYS = "sys:";
export function statusByCategory<C extends string>(list: { id: string; category: C }[], cat: C) {
  return list.find((s) => s.category === cat)?.id ?? SYS + cat;
}
function categoryOf<C extends string>(list: { id: string; category: C }[], id: string, fallback: C): C {
  return list.find((s) => s.id === id)?.category ?? (id?.startsWith(SYS) ? (id.slice(SYS.length) as C) : fallback);
}

export function orderCategory(db: DB, o: Order): OrderCategory {
  return categoryOf(db.settings.orderStatuses, o.statusId, "NEW");
}
export function workCategory(db: DB, statusId: string): WorkCategory {
  return categoryOf(db.settings.workStatuses, statusId, "ISSUED");
}
export function jobCategory(db: DB, statusId: string): JobCategory {
  return categoryOf(db.settings.jobStatuses, statusId, "SENT");
}

function get<T extends { id: string }>(list: T[], id: string, what: string): T {
  const x = list.find((i) => i.id === id);
  if (!x) throw new OpError(`${what} not found`);
  return x;
}

function stamp(photos: Partial<Photo>[] | undefined, kind: Photo["kind"], ctx: Ctx): Photo[] {
  return (photos ?? []).map((p) => ({
    id: p.id ?? uid("p"),
    url: p.url!,
    caption: p.caption,
    kind: p.kind ?? kind,
    by: p.by ?? ctx.by,
    at: p.at ?? ctx.now,
  }));
}

function nextStageId(db: DB, stageId: string) {
  const st = db.settings.stages;
  const i = st.findIndex((s) => s.id === stageId);
  return st[Math.min(st.length - 1, i + 1)]?.id ?? stageId;
}

/** Re-derives the order status from its pieces after a production event (manual HOLD/CANCELLED wins). */
/**
 * The order's internal state follows its pieces automatically (no one sets it by hand):
 * all delivered → done, some delivered → partial, all ready → ready, any started → in production,
 * otherwise new. Only a cancelled order stays as it is.
 */
// eslint-disable-next-line @typescript-eslint/no-unused-vars
function syncOrder(db: DB, orderId: string, ctx: Ctx) {
  const o = db.orders.find((x) => x.id === orderId);
  if (!o) return;
  if (orderCategory(db, o) === "CANCELLED") return;
  const ps = db.pieces.filter((p) => p.orderId === orderId);
  const delivered = ps.filter((p) => p.location === "DELIVERED").length;
  const ready = ps.filter((p) => p.location === "READY").length;
  const target: OrderCategory =
    ps.length && delivered === ps.length
      ? "DONE"
      : delivered > 0
        ? "PARTIAL"
        : ps.length && ready === ps.length
          ? "READY"
          : ps.some((p) => p.location !== "OFFICE" || p.stageId !== db.settings.stages[0]?.id)
            ? "ACTIVE"
            : "NEW";
  if (orderCategory(db, o) !== target) o.statusId = statusByCategory(db.settings.orderStatuses, target);
}

// ---------------------------------------------------------------- customers
export function createCustomer(db: DB, input: Omit<Customer, "id" | "code" | "createdAt">, ctx: Ctx) {
  if (!input.name.trim()) throw new OpError("Customer name is required");
  if (!/^\d{10}$/.test(input.phone.replace(/\D/g, "").slice(-10))) throw new OpError("Enter a valid 10-digit phone number");
  checkPincode(input.pincode);
  checkGstin(input.gstin);
  const c: Customer = {
    ...input,
    gstin: input.gstin?.trim().toUpperCase() || undefined,
    id: uid("c"),
    code: nextNumber(db, "customer", "CUS", ctx.now),
    createdAt: ctx.now,
  };
  db.customers.unshift(c);
  return c.id;
}

const checkPincode = (pin?: string) => {
  if (pin && !/^\d{6}$/.test(pin)) throw new OpError("PIN code must be 6 digits");
};
const checkGstin = (gstin?: string) => {
  if (gstin && !isValidGstin(gstin)) throw new OpError("GSTIN is not valid — check the 15 characters");
};

export function updateCustomer(db: DB, id: string, patch: Partial<Customer>) {
  checkPincode(patch.pincode);
  checkGstin(patch.gstin);
  if (patch.gstin !== undefined) patch = { ...patch, gstin: patch.gstin.trim().toUpperCase() || undefined };
  const c = get(db.customers, id, "Customer");
  Object.assign(c, patch);
  // the customer signs in to the portal with this phone number, so keep their login in step
  const u = db.users.find((x) => x.role === "CUSTOMER" && x.customerId === c.id);
  if (u) Object.assign(u, { name: c.name, phone: c.phone });
}

// ---------------------------------------------------------------- customer portal
const samePhone = (a: string, b: string) => a.replace(/\D/g, "").slice(-10) === b.replace(/\D/g, "").slice(-10);

/** Turns a customer's portal login on/off and sets what they may see. */
export function setCustomerPortal(db: DB, customerId: string, input: { enabled: boolean; showStatus: boolean; feedback: boolean }, ctx: Ctx) {
  const c = get(db.customers, customerId, "Customer");
  c.portal = { showStatus: input.showStatus, feedback: input.feedback };
  let u = db.users.find((x) => x.role === "CUSTOMER" && x.customerId === c.id);
  if (input.enabled) {
    if (c.phone.replace(/\D/g, "").length < 10) throw new OpError("Add the customer's 10-digit mobile number first — they sign in with it");
    const clash = db.users.find((x) => x.id !== u?.id && x.active !== false && samePhone(x.phone, c.phone));
    if (clash) throw new OpError(`Mobile ${c.phone} is already used by ${clash.name}'s login`);
    if (!u) {
      u = { id: uid("u"), name: c.name, role: "CUSTOMER", title: "Customer", phone: c.phone, customerId: c.id, active: true };
      db.users.push(u);
    }
    Object.assign(u, { name: c.name, phone: c.phone, active: true });
  } else if (u) u.active = false;
  log(db, ctx, { icon: "note", text: `Customer portal for ${c.name} ${input.enabled ? "switched on" : "switched off"}` });
}

export interface NewRequest {
  type: "PROJECT" | "PIECE";
  title: string;
  metal: string;
  neededBy?: string;
  remarks: string;
  photos: Partial<Photo>[];
  items: (Omit<OrderRequest["items"][number], "photos"> & { photos: Partial<Photo>[] })[];
}

/** A customer places an order from the portal. It waits for the office to accept or decline it. */
export function createRequest(db: DB, customerId: string, input: NewRequest, ctx: Ctx) {
  const c = get(db.customers, customerId, "Customer");
  if (!input.title.trim()) throw new OpError("Give your order a title, e.g. “Bridal necklace set”");
  if (!db.settings.metals.some((m) => m.name === input.metal)) throw new OpError("Choose the metal");
  if (!input.items.length) throw new OpError("Add at least one item");
  input.items.forEach((it, i) => {
    if (!it.name.trim()) throw new OpError(`Item ${i + 1}: name is required`);
    if (!(it.qty >= 1)) throw new OpError(`Item ${i + 1}: quantity must be at least 1`);
  });
  const code = uid("").replace(/[^a-z0-9]/gi, "").slice(-4).toUpperCase();
  const r: OrderRequest = {
    id: uid("rq"),
    number: `REQ-${ctx.now.slice(2, 4)}${ctx.now.slice(5, 7)}${ctx.now.slice(8, 10)}-${code}`,
    customerId: c.id,
    type: input.items.length > 1 ? "PROJECT" : input.type,
    title: input.title.trim(),
    metal: input.metal,
    neededBy: input.neededBy || undefined,
    items: input.items.map((it) => ({
      name: it.name.trim(),
      category: it.category,
      purity: it.purity,
      qty: Math.round(it.qty),
      size: it.size?.trim() || undefined,
      stones: it.stones?.trim() || undefined,
      estWeightMg: it.estWeightMg && it.estWeightMg > 0 ? Math.round(it.estWeightMg) : undefined,
      specs: it.specs.trim(),
      photos: stamp(it.photos, "reference", ctx),
    })),
    remarks: input.remarks.trim(),
    photos: stamp(input.photos, "reference", ctx),
    status: "PENDING",
    createdAt: ctx.now,
    by: ctx.by,
  };
  db.requests.unshift(r);
  log(db, ctx, { icon: "order", text: `New order request ${r.number} from ${c.name} · ${r.items.length} item${r.items.length > 1 ? "s" : ""} — “${r.title}”` });
  return r.id;
}

/** The customer withdraws a request the office hasn't handled yet. */
export function cancelRequest(db: DB, requestId: string, ctx: Ctx) {
  const r = get(db.requests, requestId, "Request");
  if (r.status !== "PENDING") throw new OpError("This request has already been handled by the office");
  r.status = "CANCELLED";
  r.decidedAt = ctx.now;
  r.decidedBy = ctx.by;
  log(db, ctx, { icon: "note", text: `Order request ${r.number} cancelled by the customer` });
}

export function declineRequest(db: DB, requestId: string, reason: string, ctx: Ctx) {
  const r = get(db.requests, requestId, "Request");
  if (r.status !== "PENDING") throw new OpError("This request has already been handled");
  r.status = "DECLINED";
  r.reason = requireRemarks(reason, "Reason (the customer will see it)");
  r.decidedAt = ctx.now;
  r.decidedBy = ctx.by;
  log(db, ctx, { icon: "note", text: `Order request ${r.number} declined`, remarks: r.reason });
}

/** Customer feedback on one of their orders. */
export function addFeedback(db: DB, customerId: string, input: { orderId: string; rating: number; comment: string }, ctx: Ctx) {
  const c = get(db.customers, customerId, "Customer");
  const o = get(db.orders, input.orderId, "Order");
  if (o.customerId !== c.id) throw new OpError("Order not found");
  if (!c.portal?.feedback) throw new OpError("Feedback is not switched on for your account");
  const rating = Math.round(input.rating);
  if (!(rating >= 1 && rating <= 5)) throw new OpError("Choose 1 to 5 stars");
  const f: Feedback = { id: uid("fb"), customerId: c.id, orderId: o.id, rating, comment: input.comment.trim(), at: ctx.now, by: ctx.by };
  db.feedback.unshift(f);
  log(db, ctx, { icon: "note", text: `Feedback on ${o.number}: ${"★".repeat(rating)}${"☆".repeat(5 - rating)}`, remarks: f.comment || undefined, orderId: o.id });
  return f.id;
}

// ---------------------------------------------------------------- orders
export interface NewPiece {
  name: string;
  category: string;
  purity: string;
  size?: string;
  qty: number;
  specs: string;
  stones?: string;
  estWeightMg: number;
  valueRs?: number;
  remarks: string;
  photos: Partial<Photo>[];
}

export interface NewOrder {
  customerId: string;
  type: "PROJECT" | "PIECE";
  title: string;
  orderDate: string;
  dueDate: string;
  priority: Order["priority"];
  metal: string;
  remarks: string;
  photos: Partial<Photo>[];
  pieces: NewPiece[];
  /** set when the order is made from a customer's portal request */
  requestId?: string;
}

export function createOrder(db: DB, input: NewOrder, ctx: Ctx) {
  get(db.customers, input.customerId, "Customer");
  const request = input.requestId ? get(db.requests, input.requestId, "Customer request") : undefined;
  if (request && request.status !== "PENDING") throw new OpError(`Request ${request.number} was already handled`);
  if (request && request.customerId !== input.customerId) throw new OpError("The order must be for the customer who sent the request");
  if (!input.title.trim()) throw new OpError("Order title is required");
  requireRemarks(input.remarks, "Order remarks");
  if (!input.pieces.length) throw new OpError("Add at least one piece");
  if (input.type === "PIECE" && input.pieces.length !== 1) throw new OpError("A piece-wise order has exactly one piece");
  if (!db.settings.metals.some((m) => m.name === input.metal)) throw new OpError("Choose the metal for this order");
  input.pieces.forEach((p, i) => {
    if (!p.name.trim()) throw new OpError(`Piece ${i + 1}: name is required`);
    if (!(p.estWeightMg > 0)) throw new OpError(`Piece ${i + 1}: estimated weight is required`);
    requireRemarks(p.remarks, `Piece ${i + 1} remarks`);
  });
  const number = nextNumber(db, "order", "ORD", ctx.now);
  const order: Order = {
    id: uid("o"),
    number,
    type: input.type,
    title: input.title.trim(),
    customerId: input.customerId,
    orderDate: input.orderDate,
    dueDate: input.dueDate,
    priority: input.priority,
    metal: input.metal,
    statusId: statusByCategory(db.settings.orderStatuses, "NEW"),
    remarks: input.remarks.trim(),
    photos: stamp(input.photos, "reference", ctx),
    createdBy: ctx.by,
    createdAt: ctx.now,
  };
  db.orders.unshift(order);
  input.pieces.forEach((p, i) => {
    const piece: Piece = {
      id: uid("pc"),
      code: `${number}-${String.fromCharCode(65 + i)}`,
      orderId: order.id,
      name: p.name.trim(),
      category: p.category,
      purity: p.purity,
      size: p.size,
      qty: p.qty || 1,
      specs: p.specs,
      stones: p.stones,
      estWeightMg: Math.round(p.estWeightMg),
      valueRs: p.valueRs && p.valueRs > 0 ? Math.round(p.valueRs) : undefined,
      stageId: db.settings.stages[0]?.id ?? "",
      location: "OFFICE",
      photos: stamp(p.photos, "reference", ctx),
      remarks: p.remarks.trim(),
      receivedAt: input.orderDate,
    };
    db.pieces.push(piece);
  });
  const c = db.customers.find((x) => x.id === input.customerId);
  log(db, ctx, {
    icon: "order",
    text: `${input.type === "PROJECT" ? "Project" : "Piece"} order ${number} received from ${c?.name} · ${input.pieces.length} piece${input.pieces.length > 1 ? "s" : ""}`,
    remarks: order.remarks,
    orderId: order.id,
    photos: order.photos.slice(0, 3),
  });
  if (request) Object.assign(request, { status: "ACCEPTED", orderId: order.id, decidedAt: ctx.now, decidedBy: ctx.by });
  return order.id;
}

export interface OrderEdit {
  title: string;
  orderDate: string;
  dueDate: string;
  priority: Order["priority"];
  metal: string;
  /** changes to existing pieces (delivered pieces are left as they are) */
  pieces: (Pick<Piece, "id" | "name" | "category" | "purity" | "size" | "qty" | "specs" | "stones" | "estWeightMg" | "valueRs">)[];
  /** new pieces (project orders only) */
  addPieces: NewPiece[];
}

/** Customer asked for a change while the order is in progress. Logs exactly what changed, with the reason. */
export function editOrder(db: DB, orderId: string, input: OrderEdit, remarks: string, ctx: Ctx) {
  const o = get(db.orders, orderId, "Order");
  const why = requireRemarks(remarks, "Remarks (reason for the change)");
  if (!input.title.trim()) throw new OpError("Order title is required");
  const metal = db.settings.metals.find((m) => m.name === input.metal);
  if (!metal) throw new OpError("Choose the metal for this order");
  if (input.addPieces.length && o.type !== "PROJECT") throw new OpError("Only project / set orders can have more pieces");
  const wt = (mg?: number) => (mg ? `${(mg / 1000).toFixed(3)} g` : "—");
  const day = (iso: string) => iso.slice(0, 10).split("-").reverse().join("/");
  const changes: string[] = [];
  const note = (label: string, a: unknown, b: unknown) => {
    const x = a === undefined || a === "" ? "—" : String(a);
    const y = b === undefined || b === "" ? "—" : String(b);
    if (x !== y) changes.push(`${label}: ${x} → ${y}`);
  };

  note("Title", o.title, input.title.trim());
  note("Order date", day(o.orderDate), day(input.orderDate));
  note("Due", day(o.dueDate), day(input.dueDate));
  note("Priority", o.priority, input.priority);
  note("Metal", o.metal, input.metal);
  const metalChanged = o.metal !== input.metal;
  Object.assign(o, { title: input.title.trim(), orderDate: input.orderDate, dueDate: input.dueDate, priority: input.priority, metal: input.metal });

  for (const e of input.pieces) {
    const p = get(db.pieces, e.id, "Piece");
    if (p.orderId !== o.id || p.location === "DELIVERED") continue;
    const tag = p.code.split("-").pop();
    if (!e.name.trim()) throw new OpError(`Piece ${tag}: name is required`);
    if (!(e.estWeightMg > 0)) throw new OpError(`Piece ${tag}: estimated weight is required`);
    // a purity removed from the masters later stays valid on old pieces, unless the metal changes
    if (!metal.purities.includes(e.purity) && (metalChanged || e.purity !== p.purity)) throw new OpError(`Piece ${tag}: choose a ${metal.name} purity`);
    const next = {
      name: e.name.trim(),
      category: e.category,
      purity: e.purity,
      size: e.size?.trim() || undefined,
      qty: Math.max(1, Math.round(e.qty) || 1),
      specs: e.specs.trim(),
      stones: e.stones?.trim() || undefined,
      estWeightMg: Math.round(e.estWeightMg),
      valueRs: e.valueRs && e.valueRs > 0 ? Math.round(e.valueRs) : undefined,
    };
    note(`${tag} name`, p.name, next.name);
    note(`${tag} category`, p.category, next.category);
    note(`${tag} purity`, p.purity, next.purity);
    note(`${tag} size`, p.size, next.size);
    note(`${tag} qty`, p.qty, next.qty);
    note(`${tag} stones`, p.stones, next.stones);
    note(`${tag} est. weight`, wt(p.estWeightMg), wt(next.estWeightMg));
    note(`${tag} value`, p.valueRs ? `₹${p.valueRs}` : "", next.valueRs ? `₹${next.valueRs}` : "");
    if (p.specs.trim() !== next.specs) changes.push(`${tag} specifications updated`);
    Object.assign(p, next);
  }

  const existing = db.pieces.filter((p) => p.orderId === o.id);
  input.addPieces.forEach((np, i) => {
    if (!np.name.trim()) throw new OpError(`New piece ${i + 1}: name is required`);
    if (!(np.estWeightMg > 0)) throw new OpError(`New piece ${i + 1}: estimated weight is required`);
    if (!metal.purities.includes(np.purity)) throw new OpError(`New piece ${i + 1}: choose a ${metal.name} purity`);
    const letter = String.fromCharCode(65 + existing.length + i);
    db.pieces.push({
      id: uid("pc"),
      code: `${o.number}-${letter}`,
      orderId: o.id,
      name: np.name.trim(),
      category: np.category,
      purity: np.purity,
      size: np.size?.trim() || undefined,
      qty: np.qty || 1,
      specs: np.specs,
      stones: np.stones?.trim() || undefined,
      estWeightMg: Math.round(np.estWeightMg),
      valueRs: np.valueRs && np.valueRs > 0 ? Math.round(np.valueRs) : undefined,
      stageId: db.settings.stages[0]?.id ?? "",
      location: "OFFICE",
      photos: stamp(np.photos, "reference", ctx),
      remarks: why,
      receivedAt: ctx.now,
    });
    changes.push(`Piece ${letter} added: ${np.name.trim()} · ${wt(np.estWeightMg)}`);
  });

  if (!changes.length) throw new OpError("Nothing was changed");
  log(db, ctx, {
    icon: "note",
    text: `Order ${o.number} edited · ${changes.join(" · ")}`,
    remarks: why,
    orderId: o.id,
  });
  syncOrder(db, o.id, ctx);
}

export function updateOrderStatus(db: DB, orderId: string, statusId: string, remarks: string, ctx: Ctx) {
  const o = get(db.orders, orderId, "Order");
  const r = requireRemarks(remarks);
  const st = get(db.settings.orderStatuses, statusId, "Status");
  o.statusId = statusId;
  log(db, ctx, { icon: "status", text: `Order ${o.number} status → ${st.label}`, remarks: r, orderId });
}

export function addPhotos(db: DB, target: { orderId?: string; pieceId?: string }, photos: Partial<Photo>[], caption: string, ctx: Ctx) {
  const ps = stamp(photos, "progress", ctx).map((p) => ({ ...p, caption: p.caption ?? caption }));
  if (!ps.length) throw new OpError("Choose at least one photo");
  if (target.pieceId) {
    const p = get(db.pieces, target.pieceId, "Piece");
    p.photos.push(...ps);
    log(db, ctx, {
      icon: "photo",
      text: `${ps.length} photo${ps.length > 1 ? "s" : ""} added to ${p.code}`,
      remarks: caption,
      pieceId: p.id,
      orderId: p.orderId,
      photos: ps,
    });
  } else if (target.orderId) {
    const o = get(db.orders, target.orderId, "Order");
    o.photos.push(...ps);
    log(db, ctx, { icon: "photo", text: `${ps.length} photo${ps.length > 1 ? "s" : ""} added to ${o.number}`, remarks: caption, orderId: o.id, photos: ps });
  }
}

export function addNote(db: DB, target: { orderId?: string; pieceId?: string }, remarks: string, ctx: Ctx) {
  const r = requireRemarks(remarks, "Note");
  const piece = target.pieceId ? get(db.pieces, target.pieceId, "Piece") : undefined;
  const orderId = piece?.orderId ?? target.orderId;
  const order = orderId ? get(db.orders, orderId, "Order") : undefined;
  log(db, ctx, { icon: "note", text: `Follow-up note on ${piece?.code ?? order?.number}`, remarks: r, pieceId: piece?.id, orderId });
}

// ---------------------------------------------------------------- artisans
export function issueWorkOrder(
  db: DB,
  input: { pieceId: string; artisanId: string; stageId: string; dueDate: string; issuedWeightMg: number; instructions: string; remarks: string },
  ctx: Ctx,
) {
  const p = get(db.pieces, input.pieceId, "Piece");
  const a = get(db.artisans, input.artisanId, "Karigar");
  if (p.location === "ARTISAN" || p.location === "JOBWORK")
    throw new OpError(`${p.code} is already out (${p.location === "ARTISAN" ? "with a karigar" : "at job work"})`);
  if (p.location === "DELIVERED") throw new OpError(`${p.code} is already delivered`);
  if (!(input.issuedWeightMg > 0)) throw new OpError("Issued weight is required");
  const r = requireRemarks(input.remarks);
  const wo = {
    id: uid("w"),
    number: nextNumber(db, "wo", "WO", ctx.now),
    pieceId: p.id,
    artisanId: a.id,
    stageId: input.stageId,
    statusId: statusByCategory(db.settings.workStatuses, "ISSUED"),
    issuedAt: ctx.now,
    dueDate: input.dueDate,
    issuedWeightMg: Math.round(input.issuedWeightMg),
    instructions: input.instructions,
    remarks: r,
    updates: [],
    submissionPhotos: [],
  };
  db.workOrders.unshift(wo);
  p.location = "ARTISAN";
  p.artisanId = a.id;
  p.stageId = input.stageId;
  p.currentWeightMg = wo.issuedWeightMg;
  const stage = db.settings.stages.find((s) => s.id === input.stageId)?.name;
  log(db, ctx, {
    icon: "assign",
    text: `${p.code} issued to ${a.name} for ${stage} · ${wo.number}`,
    remarks: r,
    pieceId: p.id,
    orderId: p.orderId,
    artisanId: a.id,
    weightMg: wo.issuedWeightMg,
  });
  syncOrder(db, p.orderId, ctx);
  return wo.id;
}

/**
 * Takes work back from one karigar and gives it to another. The old work order is closed with the
 * weight the karigar handed back (so their metal account balances); a new work order is issued.
 */
export function switchKarigar(
  db: DB,
  woId: string,
  input: { artisanId: string; stageId: string; dueDate: string; returnedWeightMg: number; issuedWeightMg: number; instructions: string; remarks: string },
  ctx: Ctx,
) {
  const old = get(db.workOrders, woId, "Work order");
  const cat = workCategory(db, old.statusId);
  if (cat === "DONE") throw new OpError(`${old.number} is already closed`);
  if (cat === "SUBMITTED") throw new OpError(`${old.number} is submitted — review it first (send it back for rework to switch karigar)`);
  const p = get(db.pieces, old.pieceId, "Piece");
  const from = get(db.artisans, old.artisanId, "Karigar");
  const to = get(db.artisans, input.artisanId, "New karigar");
  if (to.id === from.id) throw new OpError("Choose a different karigar");
  if (!to.active) throw new OpError(`${to.name} is not active`);
  if (!(input.returnedWeightMg > 0)) throw new OpError(`Weight received back from ${from.name} is required`);
  const r = requireRemarks(input.remarks, "Reason for switching");

  old.statusId = statusByCategory(db.settings.workStatuses, "DONE");
  old.submittedAt = ctx.now;
  old.submittedWeightMg = Math.round(input.returnedWeightMg);
  old.reviewedAt = ctx.now;
  old.reviewNote = `Switched to ${to.name}: ${r}`;
  const d = old.submittedWeightMg - old.issuedWeightMg;
  log(db, ctx, {
    icon: "assign",
    text: `${p.code} taken back from ${from.name} · ${old.number} closed · received ${(old.submittedWeightMg / 1000).toFixed(3)} g (${d >= 0 ? "+" : ""}${(d / 1000).toFixed(3)} g)`,
    remarks: r,
    pieceId: p.id,
    orderId: p.orderId,
    artisanId: from.id,
    weightMg: old.submittedWeightMg,
  });

  // back in the office for a moment, then issued to the new karigar
  p.location = "OFFICE";
  p.artisanId = undefined;
  p.currentWeightMg = old.submittedWeightMg;
  const id = issueWorkOrder(
    db,
    {
      pieceId: p.id,
      artisanId: to.id,
      stageId: input.stageId,
      dueDate: input.dueDate,
      issuedWeightMg: input.issuedWeightMg,
      instructions: input.instructions,
      remarks: `Switched from ${from.name} (${old.number}): ${r}`,
    },
    ctx,
  );
  old.transfer = { toArtisanId: to.id, toWoId: id, at: ctx.now, reason: r };
  return id;
}

export function updateWorkStatus(db: DB, woId: string, statusId: string, remarks: string, ctx: Ctx) {
  const wo = get(db.workOrders, woId, "Work order");
  const r = requireRemarks(remarks);
  const st = get(db.settings.workStatuses, statusId, "Status");
  if (st.category === "SUBMITTED" || st.category === "DONE") throw new OpError("Use “Submit work” / “Review submission” for this step");
  if (["SUBMITTED", "DONE"].includes(workCategory(db, wo.statusId))) throw new OpError("This work order is already submitted");
  wo.statusId = statusId;
  const p = db.pieces.find((x) => x.id === wo.pieceId);
  log(db, ctx, {
    icon: "status",
    text: `${wo.number} (${p?.code}) → ${st.label}`,
    remarks: r,
    pieceId: wo.pieceId,
    orderId: p?.orderId,
    artisanId: wo.artisanId,
  });
}

export function addWorkUpdate(db: DB, woId: string, input: { percent: number; note: string; photos: Partial<Photo>[] }, ctx: Ctx) {
  const wo = get(db.workOrders, woId, "Work order");
  const note = requireRemarks(input.note, "Progress note");
  const photos = stamp(input.photos, "progress", ctx);
  wo.updates.push({ id: uid("u"), at: ctx.now, by: ctx.by, percent: input.percent, note, photos });
  if (["ISSUED", "REWORK"].includes(workCategory(db, wo.statusId))) wo.statusId = statusByCategory(db.settings.workStatuses, "ACTIVE");
  const p = get(db.pieces, wo.pieceId, "Piece");
  p.photos.push(...photos);
  log(db, ctx, {
    icon: "photo",
    text: `${ctx.by} posted progress on ${p.code} · ${input.percent}%`,
    remarks: note,
    pieceId: p.id,
    orderId: p.orderId,
    artisanId: wo.artisanId,
    photos,
  });
}

export function submitWork(db: DB, woId: string, input: { weightMg: number; note: string; photos: Partial<Photo>[] }, ctx: Ctx) {
  const wo = get(db.workOrders, woId, "Work order");
  if (!(input.weightMg > 0)) throw new OpError("Submitted weight is required");
  const note = requireRemarks(input.note, "Submission remarks");
  const photos = stamp(input.photos, "submission", ctx);
  if (!photos.length) throw new OpError("Attach at least one photo of the finished work");
  wo.statusId = statusByCategory(db.settings.workStatuses, "SUBMITTED");
  wo.submittedAt = ctx.now;
  wo.submittedWeightMg = Math.round(input.weightMg);
  wo.submissionNote = note;
  wo.submissionPhotos = photos;
  const p = get(db.pieces, wo.pieceId, "Piece");
  p.photos.push(...photos);
  p.currentWeightMg = wo.submittedWeightMg;
  const diff = wo.submittedWeightMg - wo.issuedWeightMg;
  log(db, ctx, {
    icon: "submit",
    text: `${p.code} submitted by karigar · ${(wo.submittedWeightMg / 1000).toFixed(3)} g (${diff >= 0 ? "+" : ""}${(diff / 1000).toFixed(3)} g)`,
    remarks: note,
    pieceId: p.id,
    orderId: p.orderId,
    artisanId: wo.artisanId,
    weightMg: wo.submittedWeightMg,
    photos,
  });
}

export function reviewWork(db: DB, woId: string, input: { approve: boolean; note: string; nextStageId?: string }, ctx: Ctx) {
  const wo = get(db.workOrders, woId, "Work order");
  const note = requireRemarks(input.note);
  const p = get(db.pieces, wo.pieceId, "Piece");
  wo.reviewedAt = ctx.now;
  wo.reviewNote = note;
  if (input.approve) {
    wo.statusId = statusByCategory(db.settings.workStatuses, "DONE");
    p.location = "OFFICE";
    p.artisanId = undefined;
    p.stageId = input.nextStageId ?? nextStageId(db, wo.stageId);
    const stage = db.settings.stages.find((s) => s.id === p.stageId)?.name;
    log(db, ctx, {
      icon: "approve",
      text: `${wo.number} approved · ${p.code} moves to ${stage}`,
      remarks: note,
      pieceId: p.id,
      orderId: p.orderId,
      artisanId: wo.artisanId,
    });
  } else {
    wo.statusId = statusByCategory(db.settings.workStatuses, "REWORK");
    log(db, ctx, { icon: "rework", text: `${wo.number} sent back for rework`, remarks: note, pieceId: p.id, orderId: p.orderId, artisanId: wo.artisanId });
  }
  syncOrder(db, p.orderId, ctx);
}

export function saveArtisan(db: DB, input: Omit<Artisan, "id" | "code" | "joinedAt" | "hue"> & { id?: string }, ctx: Ctx) {
  if (!input.name.trim()) throw new OpError("Name is required");
  if (input.id) {
    const a = get(db.artisans, input.id, "Karigar");
    Object.assign(a, input);
    // the karigar signs in with this phone number, so keep their login in step
    const u = db.users.find((x) => x.artisanId === a.id);
    if (u) Object.assign(u, { name: a.name, phone: a.phone, title: a.speciality });
    return input.id;
  }
  const a: Artisan = { ...input, id: uid("k"), code: nextNumber(db, "artisan", "KAR", ctx.now), joinedAt: ctx.now, hue: Math.floor(Math.random() * 360) };
  db.artisans.push(a);
  db.users.push({ id: uid("u"), name: a.name, role: "KARIGAR", title: a.speciality, phone: a.phone, artisanId: a.id });
  return a.id;
}

// ---------------------------------------------------------------- job work
export function sendJobWork(
  db: DB,
  input: {
    pieceId: string;
    vendorId: string;
    process: string;
    dispatchDate: string;
    expectedDate: string;
    sentWeightMg: number;
    remarks: string;
    photos: Partial<Photo>[];
    stageId?: string;
  },
  ctx: Ctx,
) {
  const p = get(db.pieces, input.pieceId, "Piece");
  const v = get(db.settings.vendors, input.vendorId, "Vendor");
  if (p.location === "ARTISAN" || p.location === "JOBWORK") throw new OpError(`${p.code} is not in the office right now`);
  if (p.location === "DELIVERED") throw new OpError(`${p.code} is already delivered`);
  if (!(input.sentWeightMg > 0)) throw new OpError("Sent weight is required");
  const r = requireRemarks(input.remarks);
  const photos = stamp(input.photos, "jobwork", ctx);
  const jw = {
    id: uid("j"),
    number: nextNumber(db, "jw", "JW", ctx.now),
    pieceId: p.id,
    vendorId: v.id,
    process: input.process,
    statusId: statusByCategory(db.settings.jobStatuses, "SENT"),
    dispatchDate: input.dispatchDate,
    sentAt: ctx.now,
    expectedDate: input.expectedDate,
    sentWeightMg: Math.round(input.sentWeightMg),
    remarks: r,
    photos,
  };
  db.jobWorks.unshift(jw);
  p.location = "JOBWORK";
  p.currentWeightMg = jw.sentWeightMg;
  p.stageId = input.stageId ?? db.settings.stages.find((s) => s.handledBy === "JOBWORK")?.id ?? p.stageId;
  p.photos.push(...photos);
  log(db, ctx, {
    icon: "jobout",
    text: `${p.code} sent to ${v.name} for ${input.process} · challan ${jw.number}`,
    remarks: r,
    pieceId: p.id,
    orderId: p.orderId,
    weightMg: jw.sentWeightMg,
    photos,
  });
  syncOrder(db, p.orderId, ctx);
  return jw.id;
}

export function updateJobStatus(db: DB, jwId: string, statusId: string, remarks: string, ctx: Ctx) {
  const jw = get(db.jobWorks, jwId, "Job work");
  const r = requireRemarks(remarks);
  const st = get(db.settings.jobStatuses, statusId, "Status");
  if (st.category === "RETURNED") throw new OpError("Use “Receive back” to record the return with weight");
  jw.statusId = statusId;
  const p = db.pieces.find((x) => x.id === jw.pieceId);
  log(db, ctx, { icon: "status", text: `${jw.number} (${p?.code}) → ${st.label}`, remarks: r, pieceId: jw.pieceId, orderId: p?.orderId });
}

export function receiveJobWork(
  db: DB,
  jwId: string,
  input: { returnedWeightMg: number; charges?: number; remarks: string; photos: Partial<Photo>[] },
  ctx: Ctx,
) {
  const jw = get(db.jobWorks, jwId, "Job work");
  if (jw.returnedAt) throw new OpError("Already received");
  if (!(input.returnedWeightMg > 0)) throw new OpError("Returned weight is required");
  const r = requireRemarks(input.remarks);
  const photos = stamp(input.photos, "jobwork", ctx);
  jw.returnedAt = ctx.now;
  jw.returnedWeightMg = Math.round(input.returnedWeightMg);
  jw.charges = input.charges;
  jw.returnRemarks = r;
  jw.photos.push(...photos);
  jw.statusId = statusByCategory(db.settings.jobStatuses, "RETURNED");
  const p = get(db.pieces, jw.pieceId, "Piece");
  p.location = "OFFICE";
  p.currentWeightMg = jw.returnedWeightMg;
  p.stageId = nextStageId(db, p.stageId);
  p.photos.push(...photos);
  const v = db.settings.vendors.find((x) => x.id === jw.vendorId);
  const diff = jw.returnedWeightMg - jw.sentWeightMg;
  log(db, ctx, {
    icon: "jobin",
    text: `${p.code} received back from ${v?.name} · ${(jw.returnedWeightMg / 1000).toFixed(3)} g (${diff >= 0 ? "+" : ""}${(diff / 1000).toFixed(3)} g)`,
    remarks: r,
    pieceId: p.id,
    orderId: p.orderId,
    weightMg: jw.returnedWeightMg,
    photos,
  });
  syncOrder(db, p.orderId, ctx);
}

// ---------------------------------------------------------------- production flow
/** Moves several pieces of an order to one production stage (the one channel for progress). */
export function moveOrderStage(db: DB, orderId: string, pieceIds: string[], stageId: string, remarks: string, ctx: Ctx) {
  const o = get(db.orders, orderId, "Order");
  const r = requireRemarks(remarks);
  const to = get(db.settings.stages, stageId, "Stage");
  const ps = db.pieces.filter((p) => p.orderId === o.id && pieceIds.includes(p.id) && p.location !== "DELIVERED" && p.stageId !== stageId);
  if (!ps.length) throw new OpError("Choose at least one piece that is not already in this stage");
  ps.forEach((p) => (p.stageId = stageId));
  log(db, ctx, { icon: "stage", text: `${ps.map((p) => p.code).join(", ")} moved to ${to.name}`, remarks: r, orderId: o.id, pieceIds: ps.map((p) => p.id) });
  syncOrder(db, o.id, ctx);
}

export function cancelOrder(db: DB, orderId: string, remarks: string, ctx: Ctx) {
  const o = get(db.orders, orderId, "Order");
  const r = requireRemarks(remarks, "Reason for cancelling");
  if (orderCategory(db, o) === "CANCELLED") throw new OpError("Order is already cancelled");
  const ps = db.pieces.filter((p) => p.orderId === o.id);
  if (ps.some((p) => p.location === "DELIVERED")) throw new OpError("Some pieces are already delivered — this order can't be cancelled");
  if (ps.some((p) => p.location === "ARTISAN" || p.location === "JOBWORK"))
    throw new OpError("Some pieces are still with a karigar or at job work — receive them back first");
  o.statusId = statusByCategory(db.settings.orderStatuses, "CANCELLED");
  log(db, ctx, { icon: "status", text: `Order ${o.number} cancelled`, remarks: r, orderId: o.id });
}

export function reopenOrder(db: DB, orderId: string, remarks: string, ctx: Ctx) {
  const o = get(db.orders, orderId, "Order");
  const r = requireRemarks(remarks);
  if (orderCategory(db, o) !== "CANCELLED") throw new OpError("Only cancelled orders can be reopened");
  o.statusId = statusByCategory(db.settings.orderStatuses, "NEW");
  log(db, ctx, { icon: "status", text: `Order ${o.number} reopened`, remarks: r, orderId: o.id });
  syncOrder(db, o.id, ctx);
}

export function moveStage(db: DB, pieceId: string, stageId: string, remarks: string, ctx: Ctx) {
  const p = get(db.pieces, pieceId, "Piece");
  const r = requireRemarks(remarks);
  if (p.location === "DELIVERED") throw new OpError("Delivered pieces cannot move");
  const from = db.settings.stages.find((s) => s.id === p.stageId)?.name;
  const to = get(db.settings.stages, stageId, "Stage").name;
  p.stageId = stageId;
  log(db, ctx, { icon: "stage", text: `${p.code} moved ${from} → ${to}`, remarks: r, pieceId: p.id, orderId: p.orderId });
  syncOrder(db, p.orderId, ctx);
}

export function markReady(db: DB, pieceId: string, input: { finalWeightMg: number; remarks: string; photos: Partial<Photo>[] }, ctx: Ctx) {
  const p = get(db.pieces, pieceId, "Piece");
  if (p.location !== "OFFICE") throw new OpError(`${p.code} must be in the office (not with a karigar / vendor)`);
  if (!(input.finalWeightMg > 0)) throw new OpError("Final weight is required");
  const r = requireRemarks(input.remarks);
  const photos = stamp(input.photos, "final", ctx);
  if (!photos.length && !p.photos.some((x) => x.kind === "final")) throw new OpError("Attach a final photograph of the piece");
  p.location = "READY";
  p.finalWeightMg = Math.round(input.finalWeightMg);
  p.currentWeightMg = p.finalWeightMg;
  p.readyAt = ctx.now;
  p.stageId = db.settings.stages[db.settings.stages.length - 1]?.id ?? p.stageId;
  p.photos.push(...photos);
  log(db, ctx, {
    icon: "ready",
    text: `${p.code} passed QC · ready for delivery at ${(p.finalWeightMg / 1000).toFixed(3)} g`,
    remarks: r,
    pieceId: p.id,
    orderId: p.orderId,
    weightMg: p.finalWeightMg,
    photos,
  });
  syncOrder(db, p.orderId, ctx);
}

export function createDelivery(
  db: DB,
  input: {
    orderId: string;
    pieceIds: string[];
    date: string;
    mode: "Hand delivery" | "Courier" | "Showroom pickup";
    receivedBy: string;
    remarks: string;
    photos: Partial<Photo>[];
  },
  ctx: Ctx,
) {
  const o = get(db.orders, input.orderId, "Order");
  if (!input.pieceIds.length) throw new OpError("Select at least one piece to deliver");
  if (!input.receivedBy.trim()) throw new OpError("Receiver name is required");
  const r = requireRemarks(input.remarks);
  const pieces = input.pieceIds.map((id) => get(db.pieces, id, "Piece"));
  const notReady = pieces.find((p) => p.location !== "READY");
  if (notReady) throw new OpError(`${notReady.code} is not ready for delivery`);
  const photos = stamp(input.photos, "delivery", ctx);
  const d = {
    id: uid("d"),
    number: nextNumber(db, "del", "DEL", ctx.now),
    orderId: o.id,
    customerId: o.customerId,
    items: pieces.map((p) => ({ pieceId: p.id, weightMg: p.finalWeightMg ?? p.currentWeightMg ?? p.estWeightMg })),
    date: input.date,
    mode: input.mode,
    receivedBy: input.receivedBy.trim(),
    remarks: r,
    photos,
  };
  db.deliveries.unshift(d);
  pieces.forEach((p) => {
    p.location = "DELIVERED";
    p.deliveredAt = input.date;
    p.photos.push(...photos);
  });
  log(db, ctx, {
    icon: "deliver",
    text: `${d.number}: ${pieces.length} piece${pieces.length > 1 ? "s" : ""} of ${o.number} delivered to ${d.receivedBy} (${d.mode})`,
    remarks: r,
    orderId: o.id,
    pieceIds: pieces.map((p) => p.id),
    weightMg: d.items.reduce((s, i) => s + i.weightMg, 0),
    photos,
  });
  syncOrder(db, o.id, ctx);
  return d.id;
}

// ---------------------------------------------------------------- delivery / road challan
export function createChallan(db: DB, input: Omit<Challan, "id" | "number" | "customerId" | "createdBy">, ctx: Ctx) {
  const o = get(db.orders, input.orderId, "Order");
  if (!input.items.length) throw new OpError("Select at least one piece for the challan");
  if (!input.toPlace.trim()) throw new OpError("Destination is required");
  if (input.mode === "Road transport" && !input.vehicleNo?.trim()) throw new OpError("Vehicle number is required for road transport");
  const r = requireRemarks(input.remarks);
  input.items.forEach((i) => {
    const p = get(db.pieces, i.pieceId, "Piece");
    if (p.orderId !== o.id) throw new OpError(`${p.code} is not part of ${o.number}`);
    if (!(i.weightMg > 0)) throw new OpError(`${p.code}: weight is required`);
    if (!(i.valueRs >= 0)) throw new OpError(`${p.code}: value is required`);
  });
  const c: Challan = {
    ...input,
    id: uid("dc"),
    number: nextNumber(db, "challan", "DC", ctx.now),
    customerId: o.customerId,
    items: input.items.map((i) => ({ pieceId: i.pieceId, weightMg: Math.round(i.weightMg), valueRs: Math.round(i.valueRs) })),
    remarks: r,
    createdBy: ctx.by,
  };
  db.challans.unshift(c);
  const total = c.items.reduce((s, i) => s + i.valueRs, 0);
  log(db, ctx, {
    icon: "challan",
    text: `${c.mode === "Road transport" ? "Road" : "Delivery"} challan ${c.number} for ${o.number} · ${c.items.length} piece${c.items.length > 1 ? "s" : ""} · ₹${total.toLocaleString("en-IN")}`,
    remarks: r,
    orderId: o.id,
    pieceIds: c.items.map((i) => i.pieceId),
    weightMg: c.items.reduce((s, i) => s + i.weightMg, 0),
  });
  return c.id;
}

// ---------------------------------------------------------------- vendors (outside job workers)
export function saveVendor(db: DB, input: Omit<Vendor, "id"> & { id?: string }) {
  if (!input.name.trim()) throw new OpError("Vendor name is required");
  if (!input.processes.length) throw new OpError("Select at least one process this vendor does");
  if (input.id) {
    Object.assign(get(db.settings.vendors, input.id, "Vendor"), input);
    return input.id;
  }
  const v: Vendor = { ...input, name: input.name.trim(), id: uid("v") };
  db.settings.vendors.push(v);
  return v.id;
}

export function deleteVendor(db: DB, id: string) {
  if (db.jobWorks.some((j) => j.vendorId === id)) throw new OpError("This vendor has job work history — it cannot be deleted");
  db.settings.vendors = db.settings.vendors.filter((v) => v.id !== id);
}
