"use client";
// Customer portal pieces used on the office side: request cards, decline dialog, feedback, and the
// per-customer portal switch on the customer page.
import { useEffect, useState } from "react";
import Link from "next/link";
import { CheckCircle2, Clock3, ExternalLink, Globe, KeyRound, Star, XCircle } from "lucide-react";
import * as ops from "@/lib/ops";
import { run, useCan, useDB, useStore, useUser } from "@/lib/store";
import { loginList } from "@/lib/live";
import { ago, cn, date, g } from "@/lib/format";
import type { Customer, Feedback, OrderRequest, RequestStatus, User } from "@/lib/types";
import { Button, Modal, Panel, SectionTitle } from "./ui";
import { PhotoGrid } from "./photos";
import { RemarksField } from "./actions";
import { SecretDialog } from "./live";

export function Stars({ value, onChange, size = 18 }: { value: number; onChange?: (v: number) => void; size?: number }) {
  return (
    <span className="inline-flex items-center gap-0.5" aria-label={`${value} out of 5 stars`}>
      {[1, 2, 3, 4, 5].map((n) => {
        const icon = <Star style={{ width: size, height: size }} className={n <= value ? "fill-gold text-gold" : "text-line-2"} />;
        return onChange ? (
          <button key={n} type="button" aria-label={`${n} star${n > 1 ? "s" : ""}`} onClick={() => onChange(n)} className="p-0.5 transition active:scale-90">
            {icon}
          </button>
        ) : (
          <span key={n}>{icon}</span>
        );
      })}
    </span>
  );
}

const REQUEST_LOOK: Record<RequestStatus, { label: string; cls: string; icon: typeof Clock3 }> = {
  PENDING: { label: "Waiting for confirmation", cls: "bg-warn/15 text-warn", icon: Clock3 },
  ACCEPTED: { label: "Confirmed", cls: "bg-ok/15 text-ok", icon: CheckCircle2 },
  DECLINED: { label: "Not accepted", cls: "bg-danger/15 text-danger", icon: XCircle },
  CANCELLED: { label: "Cancelled", cls: "bg-panel-2 text-faint", icon: XCircle },
};

export function RequestStatusPill({ status, office }: { status: RequestStatus; office?: boolean }) {
  const l = REQUEST_LOOK[status];
  const label = office && status === "PENDING" ? "New — to review" : office && status === "CANCELLED" ? "Cancelled by customer" : l.label;
  return (
    <span className={cn("inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold whitespace-nowrap", l.cls)}>
      <l.icon className="size-3.5" />
      {label}
    </span>
  );
}

/** Items, photos and notes of a request (both sides use it). */
export function RequestBody({ r }: { r: OrderRequest }) {
  const photos = [...r.photos, ...r.items.flatMap((i) => i.photos)];
  return (
    <div className="space-y-3">
      <div className="divide-y divide-line rounded-2xl border border-line">
        {r.items.map((it, i) => (
          <div key={i} className="p-3 text-sm">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <span className="font-semibold">
                <span className="text-gold">{String.fromCharCode(65 + i)}.</span> {it.name} <span className="font-normal text-muted">× {it.qty}</span>
              </span>
              {it.estWeightMg ? <span className="tabular text-xs text-muted">approx. {g(it.estWeightMg)}</span> : null}
            </div>
            <div className="mt-0.5 text-xs text-muted">
              {[it.category, it.purity, it.size && `Size ${it.size}`, it.stones && `Stones: ${it.stones}`].filter(Boolean).join(" · ")}
            </div>
            {it.specs && <div className="mt-1 text-xs">{it.specs}</div>}
          </div>
        ))}
      </div>
      {r.remarks && <div className="rounded-xl border-l-2 border-gold/50 bg-panel px-3 py-2 text-sm text-muted italic">“{r.remarks}”</div>}
      {photos.length > 0 && <PhotoGrid photos={photos} className="grid-cols-4 sm:grid-cols-6" />}
    </div>
  );
}

/** Office view of one customer request, with Accept / Decline. */
export function RequestCard({ r }: { r: OrderRequest }) {
  const db = useDB();
  const canCreate = useCan("orders.create");
  const [decline, setDecline] = useState(false);
  const c = db.customers.find((x) => x.id === r.customerId);
  const order = r.orderId ? db.orders.find((o) => o.id === r.orderId) : undefined;
  return (
    <Panel className="p-4 sm:p-5">
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="font-bold tracking-wider text-gold">{r.number}</span>
            <RequestStatusPill status={r.status} office />
            <span className="text-faint">{ago(r.createdAt)}</span>
          </div>
          <div className="font-display mt-1 text-2xl font-semibold">{r.title}</div>
          <div className="text-sm text-muted">
            {c ? (
              <Link href={`/customers/${c.id}`} className="font-semibold text-text hover:text-gold">
                {c.name}
              </Link>
            ) : (
              "Customer"
            )}{" "}
            · {c?.phone} · {r.metal} · {r.items.length} item{r.items.length > 1 ? "s" : ""}
            {r.neededBy && ` · wanted by ${date(r.neededBy)}`}
          </div>
        </div>
        {r.status === "PENDING" && canCreate && (
          <div className="flex gap-2">
            <Button variant="ghost" onClick={() => setDecline(true)}>
              Decline
            </Button>
            <Button variant="gold" icon={<CheckCircle2 className="size-4" />} href={`/orders/new?request=${r.id}`}>
              Accept & create order
            </Button>
          </div>
        )}
        {order && (
          <Button variant="soft" icon={<ExternalLink className="size-4" />} href={`/orders/${order.id}`}>
            {order.number}
          </Button>
        )}
      </div>
      <div className="mt-4">
        <RequestBody r={r} />
      </div>
      {r.status === "DECLINED" && r.reason && (
        <p className="mt-3 rounded-xl bg-danger/10 px-3 py-2 text-sm text-danger">
          Declined by {r.decidedBy}: {r.reason}
        </p>
      )}
      {decline && <DeclineDialog r={r} onClose={() => setDecline(false)} />}
    </Panel>
  );
}

function DeclineDialog({ r, onClose }: { r: OrderRequest; onClose: () => void }) {
  const [reason, setReason] = useState("");
  return (
    <Modal
      open
      onClose={onClose}
      title={`Decline ${r.number}?`}
      sub="The customer sees this reason in their portal."
      icon={<XCircle className="size-5" />}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="danger" onClick={() => run((d, ctx) => ops.declineRequest(d, r.id, reason, ctx), "Request declined") && onClose()}>
            Decline request
          </Button>
        </>
      }
    >
      <RemarksField
        label="Reason"
        value={reason}
        onChange={setReason}
        chips={["Design not possible", "Please call us to discuss", "Weight / budget to be confirmed", "Duplicate request"]}
      />
    </Modal>
  );
}

export function FeedbackItem({ f, showOrder }: { f: Feedback; showOrder?: boolean }) {
  const db = useDB();
  const o = db.orders.find((x) => x.id === f.orderId);
  const c = db.customers.find((x) => x.id === f.customerId);
  return (
    <div className="rounded-2xl border border-line bg-panel p-3">
      <div className="flex flex-wrap items-center gap-2">
        <Stars value={f.rating} size={16} />
        <span className="text-xs text-faint">{date(f.at)}</span>
        {showOrder && (
          <span className="text-xs text-muted">
            ·{" "}
            {c && (
              <Link href={`/customers/${c.id}`} className="font-semibold text-text hover:text-gold">
                {c.name}
              </Link>
            )}{" "}
            on{" "}
            {o ? (
              <Link href={`/orders/${o.id}`} className="font-semibold text-gold">
                {o.number}
              </Link>
            ) : (
              "an order"
            )}
          </span>
        )}
      </div>
      {f.comment && <p className="mt-1.5 text-sm">{f.comment}</p>}
    </div>
  );
}

/** Customer page: switch the portal on/off and choose what the customer may see. */
export function CustomerPortalPanel({ c }: { c: Customer }) {
  const db = useDB();
  const me = useUser();
  const live = useStore((s) => s.mode === "live");
  const owner = me?.role === "OWNER";
  const login = db.users.find((u) => u.role === "CUSTOMER" && u.customerId === c.id);
  const enabled = !!login && login.active !== false;
  const portal = c.portal ?? { showStatus: false, feedback: false };
  const [hasPin, setHasPin] = useState<boolean | null>(null);
  const [pinFor, setPinFor] = useState<User | null>(null);
  const refresh = () => {
    if (live && owner && login) loginList().then((l) => setHasPin(l.some((x) => x.id === login.id)), () => setHasPin(null));
  };
  useEffect(refresh, [live, owner, login?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const save = (patch: Partial<{ enabled: boolean; showStatus: boolean; feedback: boolean }>, msg: string) =>
    run((d, ctx) => ops.setCustomerPortal(d, c.id, { enabled, ...portal, ...patch }, ctx), msg);
  const requests = db.requests.filter((r) => r.customerId === c.id);

  const toggle = (label: string, sub: string, on: boolean, onClick: () => void, disabled?: boolean) => (
    <div className="flex items-center gap-3 border-t border-line py-3">
      <div className="min-w-0 flex-1">
        <div className="text-sm font-semibold">{label}</div>
        <div className="text-xs text-muted">{sub}</div>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={on}
        aria-label={label}
        disabled={disabled || !owner}
        onClick={onClick}
        className={cn("relative inline-flex h-6 w-11 shrink-0 rounded-full transition disabled:opacity-50", on ? "gold-fill" : "bg-line-2")}
      >
        <span className={cn("absolute top-1 size-4 rounded-full bg-white shadow transition-all", on ? "left-6" : "left-1")} />
      </button>
    </div>
  );

  return (
    <Panel className="p-5">
      <SectionTitle
        kicker="Online ordering"
        title={
          <span className="flex items-center gap-2">
            <Globe className="size-5 text-gold" />
            Customer portal
          </span>
        }
      />
      <p className="mb-1 text-sm text-muted">
        The customer signs in on their phone with mobile <b className="text-text">{c.phone || "—"}</b> to place orders. Orders arrive under Customer requests for
        you to accept.
      </p>
      {toggle("Portal login", enabled ? "Switched on" : "Switched off", enabled, () => save({ enabled: !enabled }, enabled ? "Portal switched off" : "Portal switched on"))}
      {toggle(
        "Show order status",
        "Stage, progress, due date, ready & delivered — never karigars, prices or internal notes",
        portal.showStatus,
        () => save({ showStatus: !portal.showStatus }, "Updated"),
        !enabled,
      )}
      {toggle("Allow feedback", "Star rating and comments on their orders", portal.feedback, () => save({ feedback: !portal.feedback }, "Updated"), !enabled)}
      {!owner && <p className="mt-2 text-xs text-faint">Only the owner can change these.</p>}
      {live && owner && enabled && login && (
        <div className="mt-2 flex flex-wrap items-center gap-2 border-t border-line pt-3">
          <span className={cn("rounded-full px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider", hasPin ? "bg-ok/10 text-ok" : "bg-warn/15 text-warn")}>
            {hasPin === null ? "…" : hasPin ? "Can sign in" : "No PIN yet"}
          </span>
          <Button size="sm" variant="soft" icon={<KeyRound className="size-3.5" />} onClick={() => setPinFor(login)}>
            {hasPin ? "Change PIN" : "Set PIN"}
          </Button>
          <span className="text-xs text-muted">Then send them the website link and their PIN.</span>
        </div>
      )}
      {!live && enabled && <p className="mt-2 text-xs text-faint">Demo: open the customer portal from the start page (Switch role → this customer).</p>}
      {requests.length > 0 && (
        <Link href="/requests" className="mt-3 inline-block text-sm font-semibold text-gold">
          {requests.length} order request{requests.length > 1 ? "s" : ""} from this customer →
        </Link>
      )}
      {pinFor && (
        <SecretDialog
          user={pinFor}
          onClose={() => setPinFor(null)}
          onDone={() => {
            setPinFor(null);
            refresh();
          }}
        />
      )}
    </Panel>
  );
}
