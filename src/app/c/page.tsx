"use client";
// Customer portal: place an order (it goes to the office as a request), follow requests, and —
// when the office allows it — see order status and give feedback.
import { useState } from "react";
import { CheckCircle2, ClipboardList, Gem, Inbox, MessageSquareHeart, PackageCheck, Plus, Send, Trash2, Truck } from "lucide-react";
import * as ops from "@/lib/ops";
import { act, run, useDB, useUser } from "@/lib/store";
import { coverPhoto, orderProgress, piecesOf, stageOf } from "@/lib/queries";
import { cn, date, fromInputDate, inputDate, toMg } from "@/lib/format";
import type { Order, OrderRequest } from "@/lib/types";
import { Bar, Button, Empty, Field, Input, Modal, Panel, Segmented, Select, Textarea } from "@/components/ui";
import { MetalSwatch } from "@/components/domain";
import { PhotoInput, type DraftPhoto } from "@/components/photos";
import { FeedbackItem, RequestBody, RequestStatusPill, Stars } from "@/components/portal";

type Tab = "order" | "requests" | "orders";

export default function CustomerHome() {
  const db = useDB();
  const user = useUser()!;
  const c = db.customers.find((x) => x.id === user.customerId);
  const portal = c?.portal ?? { showStatus: false, feedback: false };
  const myRequests = db.requests.filter((r) => r.customerId === user.customerId);
  const myOrders = db.orders.filter((o) => o.customerId === user.customerId);
  const showOrders = portal.showStatus || portal.feedback;
  const [tab, setTab] = useState<Tab>("order");
  if (!c)
    return (
      <Panel>
        <Empty icon={<Inbox className="size-7" />} title="Account not found" sub="Please contact the office." />
      </Panel>
    );
  const pending = myRequests.filter((r) => r.status === "PENDING").length;
  return (
    <div>
      <div className="rise">
        <div className="text-[11px] font-bold uppercase tracking-[.24em] text-gold">Welcome</div>
        <h1 className="font-display text-4xl font-semibold">{c.name}</h1>
        <p className="text-sm text-muted">Place your orders here. We confirm each one before work starts.</p>
      </div>
      <Segmented
        className="mt-5 w-full"
        value={tab}
        onChange={setTab}
        options={[
          { value: "order", label: "Place order" },
          { value: "requests", label: "My requests", count: pending || undefined },
          ...(showOrders ? [{ value: "orders" as const, label: "My orders", count: myOrders.length || undefined }] : []),
        ]}
      />
      <div className="mt-5">
        {tab === "order" && <PlaceOrder customerId={c.id} onSent={() => setTab("requests")} />}
        {tab === "requests" && <MyRequests list={myRequests} showStatus={portal.showStatus} onNew={() => setTab("order")} />}
        {tab === "orders" && showOrders && <MyOrders list={myOrders} showStatus={portal.showStatus} feedback={portal.feedback} />}
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────── place an order
interface DraftItem {
  name: string;
  category: string;
  purity: string;
  qty: string;
  size: string;
  stones: string;
  weight: string;
  specs: string;
  photos: DraftPhoto[];
}

function PlaceOrder({ customerId, onSent }: { customerId: string; onSent: () => void }) {
  const db = useDB();
  const metals = db.settings.metals;
  const puritiesOf = (m: string) => metals.find((x) => x.name === m)?.purities ?? [];
  const defaultPurity = (m: string) => puritiesOf(m).find((x) => x.startsWith("22K")) ?? puritiesOf(m)[0] ?? "";
  const blank = (metal: string): DraftItem => ({
    name: "",
    category: db.settings.categories[0] ?? "",
    purity: defaultPurity(metal),
    qty: "1",
    size: "",
    stones: "",
    weight: "",
    specs: "",
    photos: [],
  });
  const [f, setF] = useState(() => ({ title: "", metal: metals[0]?.name ?? "", neededBy: "", remarks: "" }));
  const [items, setItems] = useState<DraftItem[]>(() => [blank(metals[0]?.name ?? "")]);
  const [photos, setPhotos] = useState<DraftPhoto[]>([]);
  const [sent, setSent] = useState<OrderRequest | null>(null);
  const upd = (i: number, patch: Partial<DraftItem>) => setItems(items.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  const pickMetal = (metal: string) => {
    setF({ ...f, metal });
    setItems(items.map((x) => (puritiesOf(metal).includes(x.purity) ? x : { ...x, purity: defaultPurity(metal) })));
  };

  const submit = () => {
    const id = act(
      (d, ctx) =>
        ops.createRequest(
          d,
          customerId,
          {
            type: items.length > 1 ? "PROJECT" : "PIECE",
            title: f.title,
            metal: f.metal,
            neededBy: f.neededBy ? fromInputDate(f.neededBy) : undefined,
            remarks: f.remarks,
            photos,
            items: items.map((x) => ({
              name: x.name,
              category: x.category,
              purity: x.purity,
              qty: +x.qty || 0,
              size: x.size,
              stones: x.stones,
              estWeightMg: x.weight ? toMg(x.weight) : undefined,
              specs: x.specs,
              photos: x.photos,
            })),
          },
          ctx,
        ),
      "Order sent ✨",
    );
    if (id) setSent(db.requests.find((r) => r.id === id) ?? ({ number: "", title: f.title } as OrderRequest));
  };

  if (sent)
    return (
      <Panel lux className="p-6 text-center">
        <CheckCircle2 className="mx-auto size-12 text-ok" />
        <div className="font-display mt-3 text-3xl font-semibold">Order sent</div>
        <p className="mt-1 text-sm text-muted">
          Your request has reached us. We will check it and confirm it soon — you can follow it under <b className="text-text">My requests</b>.
        </p>
        <div className="mt-5 flex flex-wrap justify-center gap-2">
          <Button variant="soft" onClick={onSent}>
            See my requests
          </Button>
          <Button
            variant="gold"
            icon={<Plus className="size-4" />}
            onClick={() => {
              setSent(null);
              setF({ title: "", metal: f.metal, neededBy: "", remarks: "" });
              setItems([blank(f.metal)]);
              setPhotos([]);
            }}
          >
            Place another order
          </Button>
        </div>
      </Panel>
    );

  const missing = !f.title.trim() ? "Give your order a title" : items.some((x) => !x.name.trim()) ? "Every item needs a name" : null;
  return (
    <div className="space-y-4">
      <Panel className="space-y-4 p-4 sm:p-5">
        <Field label="What would you like?" required>
          <Input value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} placeholder="e.g. Bridal necklace set, 4 gold rings" />
        </Field>
        <div>
          <div className="mb-1.5 text-[11px] font-bold uppercase tracking-[.14em] text-muted">
            Metal <span className="text-gold">*</span>
          </div>
          <div className="grid grid-cols-3 gap-2">
            {metals.map((m) => (
              <button
                key={m.name}
                type="button"
                onClick={() => pickMetal(m.name)}
                className={cn(
                  "flex items-center gap-2 rounded-2xl border p-2.5 text-left text-sm font-semibold transition",
                  f.metal === m.name ? "border-gold bg-gold/10" : "border-line bg-panel",
                )}
              >
                <MetalSwatch metal={m.name} size={22} />
                {m.name}
              </button>
            ))}
          </div>
        </div>
        <Field label="Needed by" hint="Optional — we confirm the final date.">
          <Input type="date" min={inputDate()} value={f.neededBy} onChange={(e) => setF({ ...f, neededBy: e.target.value })} />
        </Field>
      </Panel>

      {items.map((x, i) => (
        <Panel key={i} className="p-4 sm:p-5">
          <div className="mb-3 flex items-center justify-between">
            <div className="font-display text-xl font-semibold">
              <span className="text-gold">{String.fromCharCode(65 + i)}.</span> {x.name || "Item"}
            </div>
            {items.length > 1 && (
              <Button size="sm" variant="ghost" icon={<Trash2 className="size-3.5" />} onClick={() => setItems(items.filter((_, j) => j !== i))}>
                Remove
              </Button>
            )}
          </div>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Field label="Item" required className="col-span-2">
              <Input value={x.name} onChange={(e) => upd(i, { name: e.target.value })} placeholder="e.g. Finger ring" />
            </Field>
            <Field label="Type">
              <Select value={x.category} onChange={(e) => upd(i, { category: e.target.value })}>
                {db.settings.categories.map((cat) => (
                  <option key={cat}>{cat}</option>
                ))}
              </Select>
            </Field>
            <Field label="Purity">
              <Select value={x.purity} onChange={(e) => upd(i, { purity: e.target.value })}>
                {puritiesOf(f.metal).map((p) => (
                  <option key={p}>{p}</option>
                ))}
              </Select>
            </Field>
            <Field label="Quantity">
              <Input type="number" min="1" inputMode="numeric" value={x.qty} onChange={(e) => upd(i, { qty: e.target.value })} />
            </Field>
            <Field label="Size">
              <Input value={x.size} onChange={(e) => upd(i, { size: e.target.value })} placeholder="16, 18 inch…" />
            </Field>
            <Field label="Approx. weight (g)">
              <Input type="number" step="0.001" inputMode="decimal" value={x.weight} onChange={(e) => upd(i, { weight: e.target.value })} placeholder="optional" />
            </Field>
            <Field label="Stones">
              <Input value={x.stones} onChange={(e) => upd(i, { stones: e.target.value })} placeholder="optional" />
            </Field>
            <Field label="Design details" className="col-span-2 sm:col-span-4">
              <Textarea value={x.specs} onChange={(e) => upd(i, { specs: e.target.value })} rows={2} placeholder="Design, finish, length, anything we should know" />
            </Field>
          </div>
          <div className="mt-3">
            <PhotoInput value={x.photos} onChange={(v) => upd(i, { photos: v })} label="Photos of this design" look="sketch" />
          </div>
        </Panel>
      ))}
      <button
        type="button"
        onClick={() => setItems([...items, blank(f.metal)])}
        className="flex w-full items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-gold/40 py-3.5 text-sm font-semibold text-gold transition hover:bg-gold/5"
      >
        <Plus className="size-4" /> Add another item
      </button>

      <Panel className="space-y-4 p-4 sm:p-5">
        <PhotoInput value={photos} onChange={setPhotos} label="Reference photos" hint="Catalogue, old jewellery, WhatsApp images" look="sketch" />
        <Field label="Notes for us">
          <Textarea value={f.remarks} onChange={(e) => setF({ ...f, remarks: e.target.value })} rows={3} placeholder="Anything else — budget, occasion, delivery" />
        </Field>
      </Panel>

      <div className="sticky bottom-3 z-10 flex items-center justify-end gap-3 rounded-full border border-line bg-bg/85 p-2 pl-4 backdrop-blur-xl">
        {missing && <span className="mr-auto text-xs text-warn">{missing}</span>}
        <Button variant="gold" size="lg" icon={<Send className="size-4" />} disabled={!!missing} onClick={submit}>
          Send order
        </Button>
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────── requests
function MyRequests({ list, showStatus, onNew }: { list: OrderRequest[]; showStatus: boolean; onNew: () => void }) {
  const db = useDB();
  const [open, setOpen] = useState<string | null>(null);
  if (!list.length)
    return (
      <Panel>
        <Empty
          icon={<Inbox className="size-7" />}
          title="No orders sent yet"
          action={
            <Button variant="gold" onClick={onNew}>
              Place an order
            </Button>
          }
        />
      </Panel>
    );
  return (
    <div className="space-y-3">
      {list.map((r) => {
        const order = r.orderId ? db.orders.find((o) => o.id === r.orderId) : undefined;
        return (
          <Panel key={r.id} className="p-4">
            <button type="button" className="w-full text-left" onClick={() => setOpen(open === r.id ? null : r.id)}>
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="font-bold tracking-wider text-gold">{r.number}</span>
                <RequestStatusPill status={r.status} />
                <span className="text-faint">sent {date(r.createdAt)}</span>
              </div>
              <div className="mt-1 text-[17px] font-semibold">{r.title}</div>
              <div className="text-xs text-muted">
                {r.metal} · {r.items.length} item{r.items.length > 1 ? "s" : ""}
                {r.neededBy && ` · needed by ${date(r.neededBy)}`}
              </div>
            </button>
            {r.status === "ACCEPTED" && (
              <p className="mt-2 rounded-xl bg-ok/10 px-3 py-2 text-sm text-ok">
                Confirmed {r.decidedAt && `on ${date(r.decidedAt)}`}
                {order ? ` as order ${order.number}` : ""}.{showStatus ? " Follow it under My orders." : " We will keep you informed."}
              </p>
            )}
            {r.status === "DECLINED" && <p className="mt-2 rounded-xl bg-danger/10 px-3 py-2 text-sm text-danger">Not accepted: {r.reason}</p>}
            {open === r.id && (
              <div className="mt-3">
                <RequestBody r={r} />
              </div>
            )}
            {r.status === "PENDING" && (
              <div className="mt-3 flex justify-end">
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => confirm(`Cancel ${r.number}?`) && run((d, ctx) => ops.cancelRequest(d, r.id, ctx), "Request cancelled")}
                >
                  Cancel request
                </Button>
              </div>
            )}
          </Panel>
        );
      })}
    </div>
  );
}

// ─────────────────────────────────────────────── orders (status / feedback)
function MyOrders({ list, showStatus, feedback }: { list: Order[]; showStatus: boolean; feedback: boolean }) {
  const db = useDB();
  const [rate, setRate] = useState<Order | null>(null);
  if (!list.length)
    return (
      <Panel>
        <Empty icon={<ClipboardList className="size-7" />} title="No orders yet" sub="Confirmed orders appear here." />
      </Panel>
    );
  return (
    <div className="space-y-3">
      {list.map((o) => {
        const ps = piecesOf(db, o.id);
        const st = db.settings.orderStatuses.find((s) => s.id === o.statusId);
        const done = st?.category === "DONE";
        const fb = db.feedback.filter((f) => f.orderId === o.id);
        const cover = ps.map(coverPhoto).find(Boolean);
        return (
          <Panel key={o.id} className="p-4">
            <div className="flex gap-3">
              {showStatus && (cover ? <img src={cover.url} alt="" className="size-20 shrink-0 rounded-2xl object-cover" /> : null)}
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="font-bold tracking-wider text-gold">{o.number}</span>
                  {showStatus && st && (
                    <span className="rounded-full px-2.5 py-1 text-[11px] font-semibold" style={{ background: `${st.color}22`, color: st.color }}>
                      {st.label}
                    </span>
                  )}
                </div>
                <div className="mt-1 text-[17px] font-semibold">{o.title}</div>
                <div className="text-xs text-muted">
                  Ordered {date(o.orderDate)}
                  {showStatus && !done && ` · expected ${date(o.dueDate)}`}
                </div>
                {showStatus && <Bar value={orderProgress(db, o)} className="mt-2" />}
              </div>
            </div>
            {showStatus && ps.length > 0 && (
              <div className="mt-3 divide-y divide-line rounded-2xl border border-line">
                {ps.map((p) => (
                  <div key={p.id} className="flex items-center gap-2 p-2.5 text-sm">
                    <Gem className="size-4 shrink-0 text-gold" />
                    <span className="min-w-0 flex-1 truncate">{p.name}</span>
                    <span className="flex items-center gap-1 text-xs text-muted">
                      {p.location === "DELIVERED" ? (
                        <>
                          <Truck className="size-3.5 text-ok" /> Delivered {date(p.deliveredAt)}
                        </>
                      ) : p.location === "READY" ? (
                        <>
                          <PackageCheck className="size-3.5 text-ok" /> Ready
                        </>
                      ) : (
                        stageOf(db, p.stageId)?.name
                      )}
                    </span>
                  </div>
                ))}
              </div>
            )}
            {feedback && (
              <div className="mt-3 space-y-2">
                {fb.map((f) => (
                  <FeedbackItem key={f.id} f={f} />
                ))}
                <Button size="sm" variant="soft" icon={<MessageSquareHeart className="size-4" />} onClick={() => setRate(o)}>
                  {fb.length ? "Add more feedback" : "Give feedback"}
                </Button>
              </div>
            )}
          </Panel>
        );
      })}
      {rate && <FeedbackDialog order={rate} onClose={() => setRate(null)} />}
    </div>
  );
}

function FeedbackDialog({ order, onClose }: { order: Order; onClose: () => void }) {
  const user = useUser()!;
  const [rating, setRating] = useState(0);
  const [comment, setComment] = useState("");
  return (
    <Modal
      open
      onClose={onClose}
      title="Your feedback"
      sub={`${order.number} · ${order.title}`}
      icon={<MessageSquareHeart className="size-5" />}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="gold"
            disabled={!rating}
            onClick={() =>
              run((d, ctx) => void ops.addFeedback(d, user.customerId!, { orderId: order.id, rating, comment }, ctx), "Thank you for your feedback!") && onClose()
            }
          >
            Send feedback
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="flex justify-center">
          <Stars value={rating} onChange={setRating} size={34} />
        </div>
        <Field label="Comments" hint="Optional">
          <Textarea value={comment} onChange={(e) => setComment(e.target.value)} rows={3} placeholder="Finish, design, delivery…" />
        </Field>
      </div>
    </Modal>
  );
}
