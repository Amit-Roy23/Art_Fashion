"use client";
import { useMemo, useState, type ReactNode } from "react";
import {
  AlertTriangle,
  BadgeCheck,
  Camera,
  CheckCircle2,
  Download,
  Tag,
  Wine,
  ArrowUp,
  Umbrella,
  Hand,
  FileText,
  Hammer,
  MessageSquareText,
  PackageCheck,
  RefreshCcw,
  ScrollText,
  Send,
  Share2,
  Sparkles,
  Truck,
  Undo2,
  UserPlus,
  Workflow,
  Pencil,
  Plus,
  Lock,
  ArrowLeftRight,
} from "lucide-react";
import { toast } from "sonner";
import { barRuns, code128 } from "@/lib/barcode";
import { isValidGstin, PRINT_NAME, SHIPPER } from "@/lib/shipping";
import * as ops from "@/lib/ops";
import { act, run, useDB } from "@/lib/store";
import type { Artisan, Customer, Piece, Vendor } from "@/lib/types";
import { activeJW, activeWO, artisanLoad, artisanOf, customerOf, orderOf, pieceOf, piecesOf, stageOf, vendorOf } from "@/lib/queries";
import { cn, date, diff, fromInputDate, g, inputDate, inr, toMg } from "@/lib/format";
import { downloadLabels, downloadPdf, sharePdf, type DocKind } from "@/lib/pdf-client";
import { Avatar, Button, Field, Input, Modal, Select, Textarea } from "./ui";
import { PhotoGrid, PhotoInput, type DraftPhoto } from "./photos";

// ─────────────────────────────────────────────── shared fields
const CHIPS = ["Checked and verified", "As per customer instruction", "Handle with care", "Urgent — priority work", "Weighed in front of karigar"];

export function RemarksField({
  value,
  onChange,
  label = "Remarks",
  chips = CHIPS,
  placeholder = "Mandatory — what happened, why, any instructions…",
}: {
  value: string;
  onChange: (v: string) => void;
  label?: string;
  chips?: string[];
  placeholder?: string;
}) {
  const ok = value.trim().length >= 3;
  return (
    <div>
      <Field
        label={label}
        required
        hint={<span className={cn(ok ? "text-ok" : "")}>{ok ? "✓ Remarks added" : "Remarks are mandatory for every update (min 3 characters)"}</span>}
      >
        <Textarea value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} rows={3} />
      </Field>
      <div className="no-scrollbar -mt-0.5 mt-2 flex gap-1.5 overflow-x-auto">
        {chips.map((c) => (
          <button
            key={c}
            type="button"
            onClick={() => onChange(value ? `${value.trim()} ${c}.` : `${c}.`)}
            className="shrink-0 rounded-full border border-line bg-panel px-2.5 py-1 text-[11px] text-muted hover:border-gold/40 hover:text-text"
          >
            + {c}
          </button>
        ))}
      </div>
    </div>
  );
}

export function WeightField({
  label,
  value,
  onChange,
  baseMg,
  baseLabel,
  required = true,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  baseMg?: number;
  baseLabel?: string;
  required?: boolean;
}) {
  const db = useDB();
  const d = diff(baseMg, toMg(value));
  const bad = d && Math.abs(d.pct) > db.settings.weightTolerancePct;
  return (
    <Field
      label={label}
      required={required}
      hint={
        d ? (
          <span className={cn("tabular font-semibold", bad ? "text-danger" : d.mg < 0 ? "text-warn" : "text-ok")}>
            {bad && <AlertTriangle className="mr-1 inline size-3" />}
            {d.label} ({d.pct.toFixed(2)}%) vs {baseLabel} {g(baseMg)}
            {bad && ` — above ${db.settings.weightTolerancePct}% tolerance`}
          </span>
        ) : baseMg ? (
          `${baseLabel}: ${g(baseMg)}`
        ) : undefined
      }
    >
      <div className="relative">
        <Input
          type="number"
          inputMode="decimal"
          step="0.001"
          min="0"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder="0.000"
          className="tabular pr-10 text-lg font-semibold"
        />
        <span className="absolute top-1/2 right-3.5 -translate-y-1/2 text-sm text-faint">g</span>
      </div>
    </Field>
  );
}

function PieceHeader({ piece }: { piece: Piece }) {
  const db = useDB();
  const order = orderOf(db, piece.orderId);
  const cover = [...piece.photos].reverse()[0];
  return (
    <div className="mb-5 flex items-center gap-3 rounded-2xl border border-line bg-panel p-2.5">
      {cover && <img src={cover.url} alt="" className="size-14 rounded-xl object-cover" />}
      <div className="min-w-0 flex-1">
        <div className="text-[11px] font-bold tracking-wider text-gold">{piece.code}</div>
        <div className="truncate font-semibold">{piece.name}</div>
        <div className="truncate text-xs text-muted">
          {order?.title} · {piece.purity} · est. {g(piece.estWeightMg)}
        </div>
      </div>
    </div>
  );
}

/** Success state shown after creating a document, with PDF + WhatsApp actions. */
function DocDone({
  kind,
  id,
  title,
  sub,
  phone,
  shareText,
  onClose,
}: {
  kind: DocKind;
  id: string;
  title: string;
  sub: string;
  phone?: string;
  shareText: string;
  onClose: () => void;
}) {
  return (
    <div className="pop py-4 text-center">
      <div className="gold-fill mx-auto grid size-16 place-items-center rounded-full">
        <CheckCircle2 className="size-8" />
      </div>
      <div className="font-display mt-4 text-2xl font-semibold">{title}</div>
      <p className="mt-1 text-sm text-muted">{sub}</p>
      <div className="mt-6 grid gap-2 sm:grid-cols-2">
        <Button variant="soft" size="lg" icon={<Download className="size-4" />} onClick={() => downloadPdf(kind, id)}>
          Download PDF
        </Button>
        <Button variant="soft" size="lg" icon={<Share2 className="size-4" />} onClick={() => sharePdf(kind, id, phone, shareText)}>
          Share on WhatsApp
        </Button>
      </div>
      <Button variant="ghost" className="mt-3" onClick={onClose}>
        Done
      </Button>
    </div>
  );
}

/** Mounts a dialog's body only while open, so its form state starts fresh every time. */
function gate<P extends { open: boolean }>(Body: (p: P) => ReactNode) {
  const Gated = (p: P) => (p.open ? <Body {...p} /> : null);
  Gated.displayName = `Gated(${Body.name})`;
  return Gated;
}

const plusDays = (n: number) => new Date(Date.now() + n * 864e5).toISOString();
const asPhotos = (ps: DraftPhoto[]) => ps.map((p) => ({ url: p.url, caption: p.caption }));

// ─────────────────────────────────────────────── issue work order (assign karigar)
function IssueWorkBody({
  open,
  onClose,
  pieceId: fixedPiece,
  artisanId: fixedArtisan,
}: {
  open: boolean;
  onClose: () => void;
  pieceId?: string;
  artisanId?: string;
}) {
  const db = useDB();
  const eligible = db.pieces.filter((p) => p.location === "OFFICE");
  const [pieceId, setPieceId] = useState(fixedPiece ?? "");
  const piece = pieceOf(db, pieceId);
  const initial = pieceOf(db, fixedPiece ?? "");
  const artisanStages = db.settings.stages.filter((s) => s.handledBy === "ARTISAN");
  const defaultStage = (p?: Piece) => {
    if (!p) return artisanStages[0]?.id ?? "";
    const st = stageOf(db, p.stageId);
    if (st?.handledBy === "ARTISAN") return st.id;
    const idx = db.settings.stages.findIndex((s) => s.id === p.stageId);
    return db.settings.stages.slice(idx).find((s) => s.handledBy === "ARTISAN")?.id ?? artisanStages[0]?.id ?? "";
  };
  const [f, setF] = useState(() => ({
    artisanId: fixedArtisan ?? "",
    stageId: defaultStage(initial),
    due: inputDate(plusDays(4)),
    weight: initial ? ((initial.currentWeightMg ?? Math.round(initial.estWeightMg * 1.06)) / 1000).toFixed(3) : "",
    instructions: initial ? `${initial.specs}${initial.stones ? `. Stones: ${initial.stones}` : ""}` : "",
    remarks: "",
  }));
  const [done, setDone] = useState<string | null>(null);

  const pickPiece = (id: string) => {
    setPieceId(id);
    const p = pieceOf(db, id);
    if (p)
      setF((x) => ({
        ...x,
        stageId: defaultStage(p),
        weight: ((p.currentWeightMg ?? Math.round(p.estWeightMg * 1.06)) / 1000).toFixed(3),
        instructions: `${p.specs}${p.stones ? `. Stones: ${p.stones}` : ""}`,
      }));
  };

  const submit = () => {
    const id = act(
      (d, ctx) =>
        ops.issueWorkOrder(
          d,
          {
            pieceId,
            artisanId: f.artisanId,
            stageId: f.stageId,
            dueDate: fromInputDate(f.due),
            issuedWeightMg: toMg(f.weight),
            instructions: f.instructions,
            remarks: f.remarks,
          },
          ctx,
        ),
      "Work order issued",
    );
    if (id) setDone(id);
  };
  const wo = done ? db.workOrders.find((w) => w.id === done) : undefined;
  const art = artisanOf(db, f.artisanId);

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={done ? "Work order ready" : "Assign to karigar"}
      sub={done ? undefined : "Issue a work order with weighed metal. The karigar sees it instantly on their phone."}
      icon={<Hammer className="size-5" />}
      footer={
        !done && (
          <>
            <Button variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button variant="gold" icon={<FileText className="size-4" />} onClick={submit} disabled={!pieceId || !f.artisanId}>
              Issue work order
            </Button>
          </>
        )
      }
    >
      {done && wo ? (
        <DocDone
          kind="work-order"
          id={wo.id}
          title={wo.number}
          sub={`Issued to ${art?.name} · ${g(wo.issuedWeightMg)}`}
          phone={art?.phone}
          shareText={`Work order ${wo.number} for ${piece?.name} (${piece?.code}). Issued weight ${g(wo.issuedWeightMg)}. Please check the attached PDF.`}
          onClose={onClose}
        />
      ) : (
        <div className="space-y-4">
          {fixedPiece && piece ? (
            <PieceHeader piece={piece} />
          ) : (
            <Field label="Piece" required>
              <Select value={pieceId} onChange={(e) => pickPiece(e.target.value)}>
                <option value="">Select a piece in office…</option>
                {eligible.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.code} · {p.name} ({stageOf(db, p.stageId)?.name})
                  </option>
                ))}
              </Select>
            </Field>
          )}
          <div>
            <div className="mb-1.5 text-[11px] font-bold uppercase tracking-[.14em] text-muted">
              Karigar <span className="text-gold">*</span>
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {db.artisans
                .filter((a) => a.active)
                .map((a) => {
                  const load = artisanLoad(db, a.id);
                  return (
                    <button
                      key={a.id}
                      type="button"
                      onClick={() => setF({ ...f, artisanId: a.id })}
                      className={cn(
                        "flex items-center gap-2.5 rounded-xl border p-2.5 text-left transition",
                        f.artisanId === a.id ? "border-gold bg-gold/10" : "border-line bg-panel hover:border-line-2",
                      )}
                    >
                      <Avatar name={a.name} hue={a.hue} size={34} />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-semibold">{a.name}</span>
                        <span className="block truncate text-[11px] text-muted">{a.speciality}</span>
                      </span>
                      <span
                        className={cn(
                          "tabular rounded-full px-2 py-0.5 text-[10px] font-bold",
                          load.open.length >= 4 ? "bg-danger/15 text-danger" : "bg-panel-2 text-muted",
                        )}
                      >
                        {load.open.length} open
                      </span>
                    </button>
                  );
                })}
            </div>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Production stage" required>
              <Select value={f.stageId} onChange={(e) => setF({ ...f, stageId: e.target.value })}>
                {db.settings.stages.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Due date" required>
              <Input type="date" value={f.due} onChange={(e) => setF({ ...f, due: e.target.value })} />
            </Field>
          </div>
          <WeightField
            label="Issued weight (metal handed over)"
            value={f.weight}
            onChange={(v) => setF({ ...f, weight: v })}
            baseMg={piece?.currentWeightMg ?? piece?.estWeightMg}
            baseLabel={piece?.currentWeightMg ? "current" : "estimate"}
          />
          <Field label="Instructions for karigar">
            <Textarea value={f.instructions} onChange={(e) => setF({ ...f, instructions: e.target.value })} rows={2} />
          </Field>
          <RemarksField value={f.remarks} onChange={(v) => setF({ ...f, remarks: v })} />
        </div>
      )}
    </Modal>
  );
}

// ─────────────────────────────────────────────── switch karigar
function SwitchKarigarBody({ open, onClose, woId }: { open: boolean; onClose: () => void; woId: string }) {
  const db = useDB();
  const old = db.workOrders.find((w) => w.id === woId);
  const piece = old && pieceOf(db, old.pieceId);
  const from = old && artisanOf(db, old.artisanId);
  const startWeight = old ? (old.issuedWeightMg / 1000).toFixed(3) : "";
  const [f, setF] = useState(() => ({
    artisanId: "",
    stageId: old?.stageId ?? "",
    due: inputDate(old && new Date(old.dueDate) > new Date() ? old.dueDate : plusDays(4)),
    returned: startWeight,
    issued: startWeight,
    issuedEdited: false,
    instructions: old?.instructions ?? "",
    remarks: "",
  }));
  const [done, setDone] = useState<string | null>(null);
  if (!old || !piece || !from) return null;
  const submit = () => {
    const id = act(
      (d, ctx) =>
        ops.switchKarigar(
          d,
          old.id,
          {
            artisanId: f.artisanId,
            stageId: f.stageId,
            dueDate: fromInputDate(f.due),
            returnedWeightMg: toMg(f.returned),
            issuedWeightMg: toMg(f.issued),
            instructions: f.instructions,
            remarks: f.remarks,
          },
          ctx,
        ),
      "Karigar switched",
    );
    if (id) setDone(id);
  };
  const wo = done ? db.workOrders.find((w) => w.id === done) : undefined;
  const to = artisanOf(db, f.artisanId);
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={done ? "New work order ready" : "Switch karigar"}
      sub={done ? undefined : `Take ${piece.code} back from ${from.name} and give it to another karigar. ${old.number} is closed with the weight handed back.`}
      icon={<ArrowLeftRight className="size-5" />}
      footer={
        !done && (
          <>
            <Button variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button variant="gold" icon={<ArrowLeftRight className="size-4" />} onClick={submit} disabled={!f.artisanId}>
              Switch karigar
            </Button>
          </>
        )
      }
    >
      {done && wo ? (
        <DocDone
          kind="work-order"
          id={wo.id}
          title={wo.number}
          sub={`Issued to ${to?.name} · ${g(wo.issuedWeightMg)} · replaces ${old.number}`}
          phone={to?.phone}
          shareText={`Work order ${wo.number} for ${piece.name} (${piece.code}). Issued weight ${g(wo.issuedWeightMg)}. Please check the attached PDF.`}
          onClose={onClose}
        />
      ) : (
        <div className="space-y-4">
          <PieceHeader piece={piece} />
          <div className="flex items-center gap-3 rounded-2xl border border-line bg-panel p-3">
            <Avatar name={from.name} hue={from.hue} size={34} />
            <div className="min-w-0 flex-1">
              <div className="text-[10px] font-bold uppercase tracking-widest text-faint">Now with</div>
              <div className="truncate text-sm font-semibold">
                {from.name} · {old.number}
              </div>
            </div>
            <div className="text-right text-xs text-muted">
              Issued <b className="tabular text-text">{g(old.issuedWeightMg)}</b>
              <div>{date(old.issuedAt)}</div>
            </div>
          </div>
          <WeightField
            label={`Weight received back from ${from.name}`}
            value={f.returned}
            onChange={(v) => setF({ ...f, returned: v, issued: f.issuedEdited ? f.issued : v })}
            baseMg={old.issuedWeightMg}
            baseLabel="issued"
          />
          <div>
            <div className="mb-1.5 text-[11px] font-bold uppercase tracking-[.14em] text-muted">
              New karigar <span className="text-gold">*</span>
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {db.artisans
                .filter((a) => a.active && a.id !== from.id)
                .map((a) => {
                  const load = artisanLoad(db, a.id);
                  return (
                    <button
                      key={a.id}
                      type="button"
                      onClick={() => setF({ ...f, artisanId: a.id })}
                      className={cn(
                        "flex items-center gap-2.5 rounded-xl border p-2.5 text-left transition",
                        f.artisanId === a.id ? "border-gold bg-gold/10" : "border-line bg-panel hover:border-line-2",
                      )}
                    >
                      <Avatar name={a.name} hue={a.hue} size={34} />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-semibold">{a.name}</span>
                        <span className="block truncate text-[11px] text-muted">{a.speciality}</span>
                      </span>
                      <span
                        className={cn(
                          "tabular rounded-full px-2 py-0.5 text-[10px] font-bold",
                          load.open.length >= 4 ? "bg-danger/15 text-danger" : "bg-panel-2 text-muted",
                        )}
                      >
                        {load.open.length} open
                      </span>
                    </button>
                  );
                })}
            </div>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Production stage" required>
              <Select value={f.stageId} onChange={(e) => setF({ ...f, stageId: e.target.value })}>
                {db.settings.stages.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Due date" required>
              <Input type="date" value={f.due} onChange={(e) => setF({ ...f, due: e.target.value })} />
            </Field>
          </div>
          <WeightField
            label="Issued weight to the new karigar"
            value={f.issued}
            onChange={(v) => setF({ ...f, issued: v, issuedEdited: true })}
            baseMg={toMg(f.returned) || undefined}
            baseLabel="received back"
          />
          <Field label="Instructions for the new karigar">
            <Textarea value={f.instructions} onChange={(e) => setF({ ...f, instructions: e.target.value })} rows={2} />
          </Field>
          <RemarksField
            label="Reason for switching"
            value={f.remarks}
            onChange={(v) => setF({ ...f, remarks: v })}
            chips={["Karigar on leave", "Karigar overloaded", "Needs a specialist", "Quality issue", "Delay in work"]}
          />
        </div>
      )}
    </Modal>
  );
}

// ─────────────────────────────────────────────── review karigar submission
function ReviewBody({ open, onClose, woId }: { open: boolean; onClose: () => void; woId: string }) {
  const db = useDB();
  const wo = db.workOrders.find((w) => w.id === woId);
  const piece = wo && pieceOf(db, wo.pieceId);
  const nextIdx = wo ? db.settings.stages.findIndex((s) => s.id === wo.stageId) + 1 : 0;
  const [next, setNext] = useState(db.settings.stages[Math.min(nextIdx, db.settings.stages.length - 1)]?.id ?? "");
  const [note, setNote] = useState("");
  if (!wo || !piece) return null;
  const a = artisanOf(db, wo.artisanId);
  const d = diff(wo.issuedWeightMg, wo.submittedWeightMg);
  const bad = d && Math.abs(d.pct) > db.settings.weightTolerancePct;
  const decide = (approve: boolean) =>
    run(
      (x, ctx) => ops.reviewWork(x, wo.id, { approve, note, nextStageId: approve ? next : undefined }, ctx),
      approve ? "Approved — piece back in office" : "Sent back for rework",
    ) && onClose();
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Review submission"
      sub={`${wo.number} · ${a?.name} · ${stageOf(db, wo.stageId)?.name}`}
      icon={<BadgeCheck className="size-5" />}
      wide
      footer={
        <>
          <Button variant="danger" icon={<Undo2 className="size-4" />} onClick={() => decide(false)}>
            Send for rework
          </Button>
          <Button variant="gold" icon={<BadgeCheck className="size-4" />} onClick={() => decide(true)}>
            Approve & receive
          </Button>
        </>
      }
    >
      <PieceHeader piece={piece} />
      <div className="grid gap-5 md:grid-cols-[1.1fr_1fr]">
        <div>
          <div className="mb-2 text-[11px] font-bold uppercase tracking-[.14em] text-muted">Karigar&apos;s photos</div>
          <PhotoGrid photos={wo.submissionPhotos} className="grid-cols-2 sm:grid-cols-3" />
          {wo.submissionNote && (
            <div className="mt-3 rounded-xl border-l-2 border-gold/50 bg-panel px-3 py-2 text-sm text-muted italic">“{wo.submissionNote}”</div>
          )}
        </div>
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-2">
            <div className="rounded-xl border border-line bg-panel p-3">
              <div className="text-[10px] font-bold uppercase tracking-wider text-faint">Issued</div>
              <div className="font-display tabular text-2xl font-semibold">{g(wo.issuedWeightMg)}</div>
            </div>
            <div className={cn("rounded-xl border p-3", bad ? "border-danger/40 bg-danger/10" : "border-line bg-panel")}>
              <div className="text-[10px] font-bold uppercase tracking-wider text-faint">Submitted</div>
              <div className="font-display tabular text-2xl font-semibold">{g(wo.submittedWeightMg)}</div>
            </div>
          </div>
          {d && (
            <div className={cn("flex items-center gap-2 rounded-xl px-3 py-2 text-sm font-semibold", bad ? "bg-danger/10 text-danger" : "bg-ok/10 text-ok")}>
              {bad ? <AlertTriangle className="size-4" /> : <CheckCircle2 className="size-4" />}
              {d.label} ({d.pct.toFixed(2)}%) {bad ? `exceeds ${db.settings.weightTolerancePct}% tolerance` : "within tolerance"}
            </div>
          )}
          <Field label="If approved, move piece to">
            <Select value={next} onChange={(e) => setNext(e.target.value)}>
              {db.settings.stages.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </Select>
          </Field>
          <RemarksField value={note} onChange={setNote} chips={["Finish OK", "Weight verified", "Stones secure", "Redo the joint", "Return the filings"]} />
        </div>
      </div>
    </Modal>
  );
}

// ─────────────────────────────────────────────── generic status change (custom options)
/** One place to move a running order forward: choose the pieces and the production stage. */
function OrderStageBody({ open, onClose, orderId }: { open: boolean; onClose: () => void; orderId: string }) {
  const db = useDB();
  const order = orderOf(db, orderId);
  const pieces = order ? piecesOf(db, order.id).filter((p) => p.location !== "DELIVERED") : [];
  const [picked, setPicked] = useState<string[]>(() => pieces.map((p) => p.id));
  const [stageId, setStageId] = useState(() => pieces[0]?.stageId ?? db.settings.stages[0]?.id ?? "");
  const [remarks, setRemarks] = useState("");
  if (!order) return null;
  const save = () => run((d, ctx) => ops.moveOrderStage(d, order.id, picked, stageId, remarks, ctx), "Stage updated") && onClose();
  const toggle = (id: string) => setPicked(picked.includes(id) ? picked.filter((x) => x !== id) : [...picked, id]);
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Update stage"
      sub={`${order.number} · ${order.title}`}
      icon={<Workflow className="size-5" />}
      footer={
        <Button variant="gold" onClick={save} disabled={!picked.length}>
          Move {picked.length} piece{picked.length === 1 ? "" : "s"}
        </Button>
      }
    >
      <div className="space-y-4">
        {pieces.length > 1 && (
          <div>
            <div className="mb-1.5 text-[11px] font-bold uppercase tracking-[.14em] text-muted">Pieces</div>
            <div className="space-y-1.5">
              {pieces.map((p) => (
                <label key={p.id} className="flex cursor-pointer items-center gap-2.5 rounded-xl border border-line bg-panel px-3 py-2 text-sm">
                  <input type="checkbox" className="size-4 accent-[var(--gold)]" checked={picked.includes(p.id)} onChange={() => toggle(p.id)} />
                  <span className="min-w-0 flex-1 truncate">
                    {p.code} · {p.name}
                  </span>
                  <span className="text-xs text-muted">{stageOf(db, p.stageId)?.name}</span>
                </label>
              ))}
            </div>
          </div>
        )}
        <div>
          <div className="mb-1.5 text-[11px] font-bold uppercase tracking-[.14em] text-muted">Move to stage</div>
          <div className="flex flex-wrap gap-2">
            {db.settings.stages.map((s, i) => (
              <button
                key={s.id}
                type="button"
                onClick={() => setStageId(s.id)}
                className={cn(
                  "rounded-full border px-3 py-1.5 text-xs font-semibold transition",
                  stageId === s.id ? "border-transparent text-black" : "border-line text-muted",
                )}
                style={stageId === s.id ? { background: s.color } : undefined}
              >
                {i + 1}. {s.name}
              </button>
            ))}
          </div>
        </div>
        <RemarksField value={remarks} onChange={setRemarks} />
      </div>
    </Modal>
  );
}

function CancelOrderBody({ open, onClose, orderId }: { open: boolean; onClose: () => void; orderId: string }) {
  const db = useDB();
  const order = orderOf(db, orderId);
  const [remarks, setRemarks] = useState("");
  if (!order) return null;
  const cancelled = ops.orderCategory(db, order) === "CANCELLED";
  const save = () =>
    run(
      (d, ctx) => (cancelled ? ops.reopenOrder(d, order.id, remarks, ctx) : ops.cancelOrder(d, order.id, remarks, ctx)),
      cancelled ? "Order reopened" : "Order cancelled",
    ) && onClose();
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={cancelled ? `Reopen ${order.number}?` : `Cancel ${order.number}?`}
      sub={cancelled ? "The order goes back into production at its current stage." : "Only possible while no piece is with a karigar, at job work or delivered."}
      icon={<Workflow className="size-5" />}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Back
          </Button>
          <Button variant={cancelled ? "gold" : "danger"} onClick={save}>
            {cancelled ? "Reopen order" : "Cancel order"}
          </Button>
        </>
      }
    >
      <RemarksField label="Reason" value={remarks} onChange={setRemarks} chips={cancelled ? ["Customer confirmed again"] : ["Customer cancelled", "Duplicate order", "Design not possible"]} />
    </Modal>
  );
}

// ─────────────────────────────────────────────── progress update (karigar or office)
function ProgressBody({ open, onClose, woId }: { open: boolean; onClose: () => void; woId: string }) {
  const db = useDB();
  const wo = db.workOrders.find((w) => w.id === woId);
  const last = wo?.updates.at(-1)?.percent ?? 0;
  const [pct, setPct] = useState(Math.min(90, last + 20));
  const [note, setNote] = useState("");
  const [photos, setPhotos] = useState<DraftPhoto[]>([]);
  if (!wo) return null;
  const save = () => run((d, ctx) => ops.addWorkUpdate(d, wo.id, { percent: pct, note, photos: asPhotos(photos) }, ctx), "Progress posted") && onClose();
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Post progress"
      sub={wo.number}
      icon={<Camera className="size-5" />}
      footer={
        <Button variant="gold" size="lg" className="w-full sm:w-auto" onClick={save}>
          Post update
        </Button>
      }
    >
      <div className="space-y-5">
        <div>
          <div className="mb-2 flex items-baseline justify-between">
            <span className="text-[11px] font-bold uppercase tracking-[.14em] text-muted">Work done</span>
            <span className="font-display gold-text text-4xl font-semibold">{pct}%</span>
          </div>
          <input type="range" min={0} max={100} step={5} value={pct} onChange={(e) => setPct(+e.target.value)} className="w-full accent-[var(--gold)]" />
        </div>
        <PhotoInput value={photos} onChange={setPhotos} label="Work photos" look="raw" />
        <RemarksField
          label="Progress note"
          value={note}
          onChange={setNote}
          chips={["Casting done", "Filing in progress", "Half the stones set", "Waiting for stones", "Almost finished"]}
        />
      </div>
    </Modal>
  );
}

// ─────────────────────────────────────────────── karigar submits finished work
function SubmitWorkBody({ open, onClose, woId }: { open: boolean; onClose: () => void; woId: string }) {
  const db = useDB();
  const wo = db.workOrders.find((w) => w.id === woId);
  const [weight, setWeight] = useState("");
  const [note, setNote] = useState("");
  const [photos, setPhotos] = useState<DraftPhoto[]>([]);
  if (!wo) return null;
  const save = () =>
    run((d, ctx) => ops.submitWork(d, wo.id, { weightMg: toMg(weight), note, photos: asPhotos(photos) }, ctx), "Submitted for review") && onClose();
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Submit finished work"
      sub={`${wo.number} · weigh the piece and take a clear photo`}
      icon={<Send className="size-5" />}
      footer={
        <Button variant="gold" size="lg" className="w-full sm:w-auto" icon={<Send className="size-4" />} onClick={save}>
          Submit to office
        </Button>
      }
    >
      <div className="space-y-5">
        <PhotoInput value={photos} onChange={setPhotos} label="Photos of finished work" required look="raw" />
        <WeightField label="Submitted weight" value={weight} onChange={setWeight} baseMg={wo.issuedWeightMg} baseLabel="issued" />
        <RemarksField
          label="Submission remarks"
          value={note}
          onChange={setNote}
          chips={["Work complete", "Filings returned", "All stones set", "Ready for polish"]}
        />
      </div>
    </Modal>
  );
}

// ─────────────────────────────────────────────── outside job work
function SendJobBody({ open, onClose, pieceId: fixedPiece, vendorId }: { open: boolean; onClose: () => void; pieceId?: string; vendorId?: string }) {
  const db = useDB();
  const eligible = db.pieces.filter((p) => p.location === "OFFICE");
  const jobStages = db.settings.stages.filter((s) => s.handledBy === "JOBWORK");
  const [f, setF] = useState(() => {
    const p = pieceOf(db, fixedPiece ?? "");
    const v = db.settings.vendors.find((x) => x.id === vendorId) ?? db.settings.vendors[0];
    return {
      pieceId: fixedPiece ?? "",
      vendorId: v?.id ?? "",
      process: v?.processes[0] ?? "",
      dispatch: inputDate(),
      expected: inputDate(plusDays(3)),
      weight: p ? ((p.currentWeightMg ?? p.estWeightMg) / 1000).toFixed(3) : "",
      remarks: "",
      stageId: jobStages[0]?.id ?? p?.stageId ?? "",
    };
  });
  const [photos, setPhotos] = useState<DraftPhoto[]>([]);
  const [done, setDone] = useState<string | null>(null);
  const piece = pieceOf(db, f.pieceId);
  const vendor = vendorOf(db, f.vendorId);
  const submit = () => {
    const id = act(
      (d, ctx) =>
        ops.sendJobWork(
          d,
          {
            pieceId: f.pieceId,
            vendorId: f.vendorId,
            process: f.process,
            dispatchDate: fromInputDate(f.dispatch),
            expectedDate: fromInputDate(f.expected),
            sentWeightMg: toMg(f.weight),
            remarks: f.remarks,
            photos: asPhotos(photos),
            stageId: f.stageId || undefined,
          },
          ctx,
        ),
      "Sent for job work",
    );
    if (id) setDone(id);
  };
  const jw = done ? db.jobWorks.find((j) => j.id === done) : undefined;
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={done ? "Challan ready" : "Send for outside job work"}
      sub={done ? undefined : "Polishing, plating, meenakari, hallmarking — tracked with weight and photos."}
      icon={<Sparkles className="size-5" />}
      footer={
        !done && (
          <>
            <Button variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button variant="gold" icon={<Send className="size-4" />} onClick={submit} disabled={!f.pieceId}>
              Dispatch with challan
            </Button>
          </>
        )
      }
    >
      {done && jw ? (
        <DocDone
          kind="job-challan"
          id={jw.id}
          title={jw.number}
          sub={`${piece?.name} → ${vendor?.name} · ${g(jw.sentWeightMg)}`}
          phone={vendor?.phone}
          shareText={`Job work challan ${jw.number}: ${piece?.name} (${piece?.code}) for ${jw.process}. Sent weight ${g(jw.sentWeightMg)}.`}
          onClose={onClose}
        />
      ) : (
        <div className="space-y-4">
          {fixedPiece && piece ? (
            <PieceHeader piece={piece} />
          ) : (
            <Field label="Piece" required>
              <Select
                value={f.pieceId}
                onChange={(e) => {
                  const p = pieceOf(db, e.target.value);
                  setF({ ...f, pieceId: e.target.value, weight: p ? ((p.currentWeightMg ?? p.estWeightMg) / 1000).toFixed(3) : "" });
                }}
              >
                <option value="">Select a piece in office…</option>
                {eligible.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.code} · {p.name} ({stageOf(db, p.stageId)?.name})
                  </option>
                ))}
              </Select>
            </Field>
          )}
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Job worker / vendor" required>
              <Select
                value={f.vendorId}
                onChange={(e) => setF({ ...f, vendorId: e.target.value, process: vendorOf(db, e.target.value)?.processes[0] ?? f.process })}
              >
                {db.settings.vendors.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Process" required>
              <Select value={f.process} onChange={(e) => setF({ ...f, process: e.target.value })}>
                {db.settings.processes.map((p) => (
                  <option key={p}>{p}</option>
                ))}
              </Select>
            </Field>
            <Field label="Dispatch date" required>
              <Input type="date" value={f.dispatch} onChange={(e) => setF({ ...f, dispatch: e.target.value })} />
            </Field>
            <Field label="Expected return" required>
              <Input type="date" value={f.expected} onChange={(e) => setF({ ...f, expected: e.target.value })} />
            </Field>
          </div>
          <Field label="Production stage while out">
            <Select value={f.stageId} onChange={(e) => setF({ ...f, stageId: e.target.value })}>
              {db.settings.stages.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </Select>
          </Field>
          <WeightField
            label="Sent weight"
            value={f.weight}
            onChange={(v) => setF({ ...f, weight: v })}
            baseMg={piece?.currentWeightMg}
            baseLabel="last recorded"
          />
          <PhotoInput value={photos} onChange={setPhotos} label="Photos before dispatch" look="raw" />
          <RemarksField value={f.remarks} onChange={(v) => setF({ ...f, remarks: v })} />
        </div>
      )}
    </Modal>
  );
}

function ReceiveJobBody({ open, onClose, jwId }: { open: boolean; onClose: () => void; jwId: string }) {
  const db = useDB();
  const jw = db.jobWorks.find((j) => j.id === jwId);
  const [weight, setWeight] = useState("");
  const [charges, setCharges] = useState("");
  const [remarks, setRemarks] = useState("");
  const [photos, setPhotos] = useState<DraftPhoto[]>([]);
  if (!jw) return null;
  const piece = pieceOf(db, jw.pieceId)!;
  const save = () =>
    run(
      (d, ctx) =>
        ops.receiveJobWork(d, jw.id, { returnedWeightMg: toMg(weight), charges: charges ? +charges : undefined, remarks, photos: asPhotos(photos) }, ctx),
      "Received back in office",
    ) && onClose();
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Receive from job work"
      sub={`${jw.number} · ${vendorOf(db, jw.vendorId)?.name} · ${jw.process}`}
      icon={<RefreshCcw className="size-5" />}
      footer={
        <Button variant="gold" icon={<PackageCheck className="size-4" />} onClick={save}>
          Receive in office
        </Button>
      }
    >
      <PieceHeader piece={piece} />
      <div className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <WeightField label="Returned weight" value={weight} onChange={setWeight} baseMg={jw.sentWeightMg} baseLabel="sent" />
          <Field label="Job charges (₹)">
            <Input type="number" inputMode="numeric" value={charges} onChange={(e) => setCharges(e.target.value)} placeholder="0" />
          </Field>
        </div>
        <PhotoInput value={photos} onChange={setPhotos} label="Photos after process" look="final" />
        <RemarksField
          value={remarks}
          onChange={setRemarks}
          chips={["Finish checked under loupe", "Weight verified", "Minor scratches — accepted", "Plating uniform"]}
        />
      </div>
    </Modal>
  );
}

// ─────────────────────────────────────────────── QC → ready
function ReadyBody({ open, onClose, pieceId }: { open: boolean; onClose: () => void; pieceId: string }) {
  const db = useDB();
  const piece = pieceOf(db, pieceId);
  const [weight, setWeight] = useState(piece ? ((piece.currentWeightMg ?? piece.estWeightMg) / 1000).toFixed(3) : "");
  const [remarks, setRemarks] = useState("");
  const [photos, setPhotos] = useState<DraftPhoto[]>([]);
  if (!piece) return null;
  const save = () =>
    run((d, ctx) => ops.markReady(d, piece.id, { finalWeightMg: toMg(weight), remarks, photos: asPhotos(photos) }, ctx), "Ready for delivery ✨") && onClose();
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Quality check & ready"
      sub="Record the final weight and the studio photo."
      icon={<PackageCheck className="size-5" />}
      footer={
        <Button variant="gold" icon={<PackageCheck className="size-4" />} onClick={save}>
          Mark ready for delivery
        </Button>
      }
    >
      <PieceHeader piece={piece} />
      <div className="space-y-4">
        <WeightField label="Final weight" value={weight} onChange={setWeight} baseMg={piece.estWeightMg} baseLabel="estimate" />
        <PhotoInput value={photos} onChange={setPhotos} label="Final photograph" required look="final" />
        <RemarksField value={remarks} onChange={setRemarks} chips={["QC passed", "Hallmark done (HUID recorded)", "Packed in box", "Certificate attached"]} />
      </div>
    </Modal>
  );
}

// ─────────────────────────────────────────────── delivery
function DeliveryBody({ open, onClose, orderId: fixedOrder }: { open: boolean; onClose: () => void; orderId?: string }) {
  const db = useDB();
  const ordersWithReady = db.orders.filter((o) => piecesOf(db, o.id).some((p) => p.location === "READY"));
  const fixed = orderOf(db, fixedOrder ?? "");
  const [orderId, setOrderId] = useState(fixedOrder ?? "");
  const [sel, setSel] = useState<string[]>(() =>
    fixed
      ? piecesOf(db, fixed.id)
          .filter((p) => p.location === "READY")
          .map((p) => p.id)
      : [],
  );
  const [f, setF] = useState({
    date: inputDate(),
    mode: "Hand delivery" as "Hand delivery" | "Courier" | "Showroom pickup",
    receivedBy: fixed ? (customerOf(db, fixed.customerId)?.name ?? "") : "",
    remarks: "",
  });
  const [photos, setPhotos] = useState<DraftPhoto[]>([]);
  const [done, setDone] = useState<string | null>(null);
  const order = orderOf(db, orderId);
  const customer = order && customerOf(db, order.customerId);
  const ready = useMemo(() => (order ? piecesOf(db, order.id).filter((p) => p.location === "READY") : []), [db, order]);
  const pick = (id: string) => {
    setOrderId(id);
    const o = orderOf(db, id);
    setSel(
      o
        ? piecesOf(db, id)
            .filter((p) => p.location === "READY")
            .map((p) => p.id)
        : [],
    );
    setF((x) => ({ ...x, receivedBy: o ? (customerOf(db, o.customerId)?.name ?? "") : "" }));
  };
  const submit = () => {
    const id = act(
      (d, ctx) =>
        ops.createDelivery(
          d,
          { orderId, pieceIds: sel, date: fromInputDate(f.date), mode: f.mode, receivedBy: f.receivedBy, remarks: f.remarks, photos: asPhotos(photos) },
          ctx,
        ),
      "Delivery recorded",
    );
    if (id) setDone(id);
  };
  const del = done ? db.deliveries.find((x) => x.id === done) : undefined;
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={done ? "Delivered 🎉" : "Deliver to customer"}
      sub={done ? undefined : "Full or partial delivery — select the ready pieces handed over."}
      icon={<Truck className="size-5" />}
      wide
      footer={
        !done && (
          <>
            <Button variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button variant="gold" icon={<Truck className="size-4" />} onClick={submit} disabled={!sel.length}>
              Record delivery ({sel.length})
            </Button>
          </>
        )
      }
    >
      {done && del ? (
        <DocDone
          kind="delivery-note"
          id={del.id}
          title={del.number}
          sub={`${del.items.length} piece(s) · ${g(del.items.reduce((s, i) => s + i.weightMg, 0))} · ${del.receivedBy}`}
          phone={customer?.phone}
          shareText={`Dear ${customer?.name}, your order ${order?.number} has been delivered (${del.number}). Thank you for choosing ${PRINT_NAME}!`}
          onClose={onClose}
        />
      ) : (
        <div className="space-y-4">
          {!fixedOrder && (
            <Field label="Order" required>
              <Select value={orderId} onChange={(e) => pick(e.target.value)}>
                <option value="">Select an order with ready pieces…</option>
                {ordersWithReady.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.number} · {o.title} — {customerOf(db, o.customerId)?.name}
                  </option>
                ))}
              </Select>
            </Field>
          )}
          {order && (
            <div>
              <div className="mb-2 text-[11px] font-bold uppercase tracking-[.14em] text-muted">Ready pieces</div>
              {ready.length ? (
                <div className="grid gap-2 sm:grid-cols-2">
                  {ready.map((p) => {
                    const on = sel.includes(p.id);
                    const cover = [...p.photos].reverse().find((x) => x.kind === "final") ?? p.photos.at(-1);
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => setSel(on ? sel.filter((x) => x !== p.id) : [...sel, p.id])}
                        className={cn(
                          "flex items-center gap-3 rounded-xl border p-2 text-left transition",
                          on ? "border-gold bg-gold/10" : "border-line bg-panel",
                        )}
                      >
                        {cover && <img src={cover.url} alt="" className="size-12 rounded-lg object-cover" />}
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-semibold">{p.name}</span>
                          <span className="tabular block text-[11px] text-muted">
                            {p.code} · {g(p.finalWeightMg)}
                          </span>
                        </span>
                        <span className={cn("grid size-5 place-items-center rounded-md border", on ? "gold-fill border-transparent" : "border-line-2")}>
                          {on && <CheckCircle2 className="size-3.5" />}
                        </span>
                      </button>
                    );
                  })}
                </div>
              ) : (
                <div className="rounded-xl border border-dashed border-line-2 p-4 text-center text-sm text-faint">No pieces of this order are ready yet.</div>
              )}
            </div>
          )}
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="Delivery date" required>
              <Input type="date" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} />
            </Field>
            <Field label="Mode" required>
              <Select value={f.mode} onChange={(e) => setF({ ...f, mode: e.target.value as typeof f.mode })}>
                <option>Hand delivery</option>
                <option>Showroom pickup</option>
                <option>Courier</option>
              </Select>
            </Field>
            <Field label="Received by" required>
              <Input value={f.receivedBy} onChange={(e) => setF({ ...f, receivedBy: e.target.value })} />
            </Field>
          </div>
          <PhotoInput value={photos} onChange={setPhotos} label="Handover photo" look="final" />
          <RemarksField
            value={f.remarks}
            onChange={(v) => setF({ ...f, remarks: v })}
            chips={["Delivered with bill", "Hallmark certificate given", "Customer satisfied", "Balance payment received"]}
          />
        </div>
      )}
    </Modal>
  );
}

// ─────────────────────────────────────────────── stage move / photos / note
function MoveStageBody({ open, onClose, pieceId, stageId: target }: { open: boolean; onClose: () => void; pieceId: string; stageId?: string }) {
  const db = useDB();
  const piece = pieceOf(db, pieceId);
  const [stageId, setStageId] = useState(target ?? piece?.stageId ?? "");
  const [remarks, setRemarks] = useState("");
  if (!piece) return null;
  const save = () => run((d, ctx) => ops.moveStage(d, piece.id, stageId, remarks, ctx), "Stage updated") && onClose();
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Move production stage"
      icon={<Workflow className="size-5" />}
      footer={
        <Button variant="gold" onClick={save}>
          Move piece
        </Button>
      }
    >
      <PieceHeader piece={piece} />
      <div className="space-y-4">
        <div className="flex flex-wrap gap-2">
          {db.settings.stages.map((s) => (
            <button
              key={s.id}
              type="button"
              onClick={() => setStageId(s.id)}
              className={cn(
                "rounded-full border px-3 py-1.5 text-xs font-semibold transition",
                stageId === s.id ? "border-transparent text-black" : "border-line text-muted",
              )}
              style={stageId === s.id ? { background: s.color } : undefined}
            >
              {s.name}
            </button>
          ))}
        </div>
        <RemarksField value={remarks} onChange={setRemarks} />
      </div>
    </Modal>
  );
}

function AddPhotosBody({ open, onClose, target }: { open: boolean; onClose: () => void; target: { orderId?: string; pieceId?: string } }) {
  const [photos, setPhotos] = useState<DraftPhoto[]>([]);
  const [caption, setCaption] = useState("");
  const save = () => run((d, ctx) => ops.addPhotos(d, target, asPhotos(photos), caption, ctx), "Photos added") && onClose();
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Add photographs"
      icon={<Camera className="size-5" />}
      footer={
        <Button variant="gold" onClick={save} disabled={!photos.length}>
          Save photos
        </Button>
      }
    >
      <div className="space-y-4">
        <PhotoInput value={photos} onChange={setPhotos} required />
        <Field label="Caption">
          <Input value={caption} onChange={(e) => setCaption(e.target.value)} placeholder="e.g. Customer's old jewellery reference" />
        </Field>
      </div>
    </Modal>
  );
}

function NoteBody({ open, onClose, target }: { open: boolean; onClose: () => void; target: { orderId?: string; pieceId?: string } }) {
  const [note, setNote] = useState("");
  const save = () => run((d, ctx) => ops.addNote(d, target, note, ctx), "Note saved") && onClose();
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Follow-up note"
      icon={<MessageSquareText className="size-5" />}
      footer={
        <Button variant="gold" onClick={save}>
          Save note
        </Button>
      }
    >
      <RemarksField
        label="Note"
        value={note}
        onChange={setNote}
        chips={["Called customer", "Customer asked for update", "Payment reminder sent", "Design change requested"]}
      />
    </Modal>
  );
}

// ─────────────────────────────────────────────── edit order
interface PieceDraft {
  id?: string;
  locked?: boolean;
  name: string;
  category: string;
  purity: string;
  size: string;
  qty: string;
  est: string;
  value: string;
  stones: string;
  specs: string;
  photos: DraftPhoto[];
}

function EditOrderBody({ open, onClose, orderId }: { open: boolean; onClose: () => void; orderId: string }) {
  const db = useDB();
  const o = orderOf(db, orderId)!;
  const metals = db.settings.metals;
  const puritiesOf = (m: string) => metals.find((x) => x.name === m)?.purities ?? [];
  const [f, setF] = useState({
    title: o.title,
    orderDate: inputDate(o.orderDate),
    dueDate: inputDate(o.dueDate),
    priority: o.priority,
    metal: o.metal,
  });
  const [pieces, setPieces] = useState<PieceDraft[]>(() =>
    piecesOf(db, o.id).map((p) => ({
      id: p.id,
      locked: p.location === "DELIVERED",
      name: p.name,
      category: p.category,
      purity: p.purity,
      size: p.size ?? "",
      qty: String(p.qty),
      est: (p.estWeightMg / 1000).toFixed(3),
      value: p.valueRs ? String(p.valueRs) : "",
      stones: p.stones ?? "",
      specs: p.specs,
      photos: [],
    })),
  );
  const [why, setWhy] = useState("");
  const upd = (i: number, patch: Partial<PieceDraft>) => setPieces(pieces.map((p, j) => (j === i ? { ...p, ...patch } : p)));
  const pickMetal = (metal: string) => {
    setF({ ...f, metal });
    const list = puritiesOf(metal);
    setPieces(pieces.map((p) => (p.locked || list.includes(p.purity) ? p : { ...p, purity: list.find((x) => x.startsWith("22K")) ?? list[0] ?? "" })));
  };
  const addPiece = () =>
    setPieces([
      ...pieces,
      {
        name: "",
        category: db.settings.categories[0],
        purity: puritiesOf(f.metal).find((x) => x.startsWith("22K")) ?? puritiesOf(f.metal)[0] ?? "",
        size: "",
        qty: "1",
        est: "",
        value: "",
        stones: "",
        specs: "",
        photos: [],
      },
    ]);
  const toPiece = (p: PieceDraft) => ({
    name: p.name,
    category: p.category,
    purity: p.purity,
    size: p.size,
    qty: +p.qty || 1,
    specs: p.specs,
    stones: p.stones,
    estWeightMg: toMg(p.est),
    valueRs: p.value ? Math.round(+p.value) : undefined,
  });
  const save = () =>
    run(
      (d, ctx) =>
        ops.editOrder(
          d,
          o.id,
          {
            ...f,
            orderDate: f.orderDate === inputDate(o.orderDate) ? o.orderDate : fromInputDate(f.orderDate),
            dueDate: f.dueDate === inputDate(o.dueDate) ? o.dueDate : fromInputDate(f.dueDate),
            pieces: pieces.filter((p) => p.id && !p.locked).map((p) => ({ id: p.id!, ...toPiece(p) })),
            addPieces: pieces.filter((p) => !p.id).map((p) => ({ ...toPiece(p), remarks: why, photos: p.photos.map((x) => ({ ...x, kind: "design" as const })) })),
          },
          why,
          ctx,
        ),
      "Order updated",
    ) && onClose();

  return (
    <Modal
      open={open}
      onClose={onClose}
      wide
      title={`Edit order ${o.number}`}
      sub="For changes the customer asks for during production. Every change is recorded in the order history with the reason."
      icon={<Pencil className="size-5" />}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="gold" onClick={save}>
            Save changes
          </Button>
        </>
      }
    >
      <div className="space-y-5">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Order title" required className="sm:col-span-2">
            <Input value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} />
          </Field>
          <Field label="Order date">
            <Input type="date" value={f.orderDate} onChange={(e) => setF({ ...f, orderDate: e.target.value })} />
          </Field>
          <Field label="Delivery due">
            <Input type="date" value={f.dueDate} onChange={(e) => setF({ ...f, dueDate: e.target.value })} />
          </Field>
          <Field label="Priority">
            <Select value={f.priority} onChange={(e) => setF({ ...f, priority: e.target.value as typeof f.priority })}>
              <option>Normal</option>
              <option>Urgent</option>
              <option>VIP</option>
            </Select>
          </Field>
          <Field label="Metal">
            <Select value={f.metal} onChange={(e) => pickMetal(e.target.value)}>
              {metals.map((m) => (
                <option key={m.name}>{m.name}</option>
              ))}
            </Select>
          </Field>
        </div>

        {pieces.map((p, i) => {
          const letter = String.fromCharCode(65 + i);
          const purities = puritiesOf(f.metal);
          return (
            <div key={p.id ?? `new-${i}`} className="rounded-2xl border border-line bg-panel p-4">
              <div className="mb-3 flex items-center gap-2">
                <span className="font-display text-lg font-semibold">
                  <span className="text-gold">{letter}.</span> {p.name || "New piece"}
                </span>
                {!p.id && <span className="rounded-full bg-gold/15 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-gold">New</span>}
                {p.locked && (
                  <span className="ml-auto inline-flex items-center gap-1 text-xs text-faint">
                    <Lock className="size-3.5" /> Delivered — can&apos;t be changed
                  </span>
                )}
                {!p.id && (
                  <Button size="sm" variant="ghost" className="ml-auto" onClick={() => setPieces(pieces.filter((_, j) => j !== i))}>
                    Remove
                  </Button>
                )}
              </div>
              <fieldset disabled={p.locked} className="grid gap-3 disabled:opacity-60 sm:grid-cols-4">
                <Field label="Piece name" required className="sm:col-span-2">
                  <Input value={p.name} onChange={(e) => upd(i, { name: e.target.value })} />
                </Field>
                <Field label="Category">
                  <Select value={p.category} onChange={(e) => upd(i, { category: e.target.value })}>
                    {[...new Set([...db.settings.categories, p.category])].map((c) => (
                      <option key={c}>{c}</option>
                    ))}
                  </Select>
                </Field>
                <Field label={`Purity (${f.metal})`}>
                  <Select value={p.purity} onChange={(e) => upd(i, { purity: e.target.value })}>
                    {[...new Set([...purities, ...(purities.includes(p.purity) || !p.purity ? [] : [p.purity])])].map((c) => (
                      <option key={c}>{c}</option>
                    ))}
                  </Select>
                </Field>
                <Field label="Est. weight (g)" required>
                  <Input type="number" step="0.001" inputMode="decimal" value={p.est} onChange={(e) => upd(i, { est: e.target.value })} className="tabular" />
                </Field>
                <Field label="Est. value (₹)">
                  <Input type="number" min="0" inputMode="numeric" value={p.value} onChange={(e) => upd(i, { value: e.target.value })} className="tabular" />
                </Field>
                <Field label="Qty">
                  <Input type="number" min="1" value={p.qty} onChange={(e) => upd(i, { qty: e.target.value })} />
                </Field>
                <Field label="Size">
                  <Input value={p.size} onChange={(e) => upd(i, { size: e.target.value })} />
                </Field>
                <Field label="Stones" className="sm:col-span-2">
                  <Input value={p.stones} onChange={(e) => upd(i, { stones: e.target.value })} />
                </Field>
                <Field label="Specifications" className="sm:col-span-2">
                  <Textarea value={p.specs} onChange={(e) => upd(i, { specs: e.target.value })} rows={2} />
                </Field>
              </fieldset>
              {!p.id && (
                <div className="mt-3">
                  <PhotoInput value={p.photos} onChange={(v) => upd(i, { photos: v })} label="Design photos / sketch" look="sketch" />
                </div>
              )}
            </div>
          );
        })}
        {o.type === "PROJECT" && (
          <button
            type="button"
            onClick={addPiece}
            className="flex w-full items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-gold/40 py-3 text-sm font-semibold text-gold transition hover:bg-gold/5"
          >
            <Plus className="size-4" /> Add another piece
          </button>
        )}
        <p className="text-xs text-faint">To add photos to existing pieces, use the Photos button on the order or piece page.</p>
        <RemarksField
          label="Reason for the change"
          value={why}
          onChange={setWhy}
          chips={["Customer asked for a change", "Size changed by customer", "Due date extended", "Design change requested", "Weight revised"]}
        />
      </div>
    </Modal>
  );
}

// ─────────────────────────────────────────────── masters
function CustomerBody({ open, onClose, customer, onSaved }: { open: boolean; onClose: () => void; customer?: Customer; onSaved?: (id: string) => void }) {
  const [f, setF] = useState(
    customer
      ? {
          name: customer.name,
          phone: customer.phone,
          address: customer.address ?? "",
          city: customer.city,
          state: customer.state ?? "",
          pincode: customer.pincode ?? "",
          gstin: customer.gstin ?? "",
          email: customer.email ?? "",
          type: customer.type,
          notes: customer.notes ?? "",
        }
      : { name: "", phone: "", address: "", city: "", state: "", pincode: "", gstin: "", email: "", type: "Retail" as Customer["type"], notes: "" },
  );
  const save = () => {
    const id = customer
      ? run((d) => ops.updateCustomer(d, customer.id, f), "Customer updated") && customer.id
      : act((d, ctx) => ops.createCustomer(d, f, ctx), "Customer added");
    if (id) {
      onSaved?.(id);
      onClose();
    }
  };
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={customer ? "Edit customer" : "New customer"}
      icon={<UserPlus className="size-5" />}
      footer={
        <Button variant="gold" onClick={save}>
          Save customer
        </Button>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Name" required className="sm:col-span-2">
          <Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} autoFocus />
        </Field>
        <Field label="Phone" required>
          <Input inputMode="tel" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} placeholder="10-digit mobile" />
        </Field>
        <Field label="Address" className="sm:col-span-2" hint="Printed on address labels">
          <Input value={f.address} onChange={(e) => setF({ ...f, address: e.target.value })} placeholder="Building, street, area" />
        </Field>
        <Field label="City / area">
          <Input value={f.city} onChange={(e) => setF({ ...f, city: e.target.value })} />
        </Field>
        <div className="grid grid-cols-2 gap-4">
          <Field label="State">
            <Input value={f.state} onChange={(e) => setF({ ...f, state: e.target.value })} />
          </Field>
          <Field label="PIN code">
            <Input inputMode="numeric" maxLength={6} value={f.pincode} onChange={(e) => setF({ ...f, pincode: e.target.value.replace(/\D/g, "") })} />
          </Field>
        </div>
        <Field label="GSTIN" hint="Required on address labels">
          <Input
            value={f.gstin}
            maxLength={15}
            onChange={(e) => setF({ ...f, gstin: e.target.value.toUpperCase().replace(/[^0-9A-Z]/g, "") })}
            placeholder="15 characters"
          />
        </Field>
        <Field label="Type">
          <Select value={f.type} onChange={(e) => setF({ ...f, type: e.target.value as Customer["type"] })}>
            <option>Retail</option>
            <option>Showroom</option>
            <option>Wholesale</option>
          </Select>
        </Field>
        <Field label="Email">
          <Input type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} />
        </Field>
        <Field label="Notes" className="sm:col-span-2">
          <Textarea value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} rows={2} />
        </Field>
      </div>
    </Modal>
  );
}

function ArtisanBody({ open, onClose, artisan }: { open: boolean; onClose: () => void; artisan?: Artisan }) {
  const [f, setF] = useState(
    artisan
      ? { name: artisan.name, phone: artisan.phone, speciality: artisan.speciality, city: artisan.city, active: artisan.active }
      : { name: "", phone: "", speciality: "", city: "", active: true },
  );
  const save = () =>
    run((d, ctx) => ops.saveArtisan(d, { ...f, id: artisan?.id }, ctx), artisan ? "Karigar updated" : "Karigar added — they can log in from the demo screen") &&
    onClose();
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={artisan ? "Edit karigar" : "Add karigar"}
      icon={<Hammer className="size-5" />}
      footer={
        <Button variant="gold" onClick={save}>
          Save karigar
        </Button>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Name" required className="sm:col-span-2">
          <Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} autoFocus />
        </Field>
        <Field label="Phone">
          <Input inputMode="tel" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} />
        </Field>
        <Field label="Area">
          <Input value={f.city} onChange={(e) => setF({ ...f, city: e.target.value })} />
        </Field>
        <Field label="Speciality" className="sm:col-span-2">
          <Input value={f.speciality} onChange={(e) => setF({ ...f, speciality: e.target.value })} placeholder="e.g. Casting & Ghat, Stone setting" />
        </Field>
        <label className="flex items-center gap-2 text-sm sm:col-span-2">
          <input type="checkbox" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} className="accent-[var(--gold)]" /> Active (can
          receive work)
        </label>
      </div>
    </Modal>
  );
}

// ─────────────────────────────────────────────── delivery / road challan
function ChallanBody({ onClose, orderId: fixedOrder }: { open: boolean; onClose: () => void; orderId?: string }) {
  const db = useDB();
  const openOrders = db.orders.filter((o) => piecesOf(db, o.id).some((p) => p.location !== "DELIVERED"));
  const defaultsFor = (orderId: string) => {
    const ps = piecesOf(db, orderId);
    const ready = ps.filter((p) => p.location === "READY");
    const pick = ready.length ? ready : ps.filter((p) => p.location !== "DELIVERED");
    return Object.fromEntries(
      ps.map((p) => [
        p.id,
        { on: pick.includes(p), weight: ((p.finalWeightMg ?? p.currentWeightMg ?? p.estWeightMg) / 1000).toFixed(3), value: String(p.valueRs ?? "") },
      ]),
    ) as Record<string, { on: boolean; weight: string; value: string }>;
  };
  const toPlaceOf = (orderId: string) => {
    const o = orderOf(db, orderId);
    return o ? (customerOf(db, o.customerId)?.city ?? "") : "";
  };
  const [orderId, setOrderId] = useState(fixedOrder ?? "");
  const [items, setItems] = useState(() => (fixedOrder ? defaultsFor(fixedOrder) : {}));
  const [f, setF] = useState(() => ({
    date: inputDate(),
    mode: "Road transport" as "By hand" | "Road transport" | "Courier",
    vehicleNo: "",
    transporter: "",
    fromPlace: db.settings.company.address.split(",").slice(-2).join(",").trim(),
    toPlace: fixedOrder ? toPlaceOf(fixedOrder) : "",
    remarks: "",
  }));
  const [done, setDone] = useState<string | null>(null);
  const order = orderOf(db, orderId);
  const customer = order && customerOf(db, order.customerId);
  const pieces = order ? piecesOf(db, order.id) : [];
  const chosen = pieces.filter((p) => items[p.id]?.on);
  const totalMg = chosen.reduce((s, p) => s + toMg(items[p.id].weight), 0);
  const totalRs = chosen.reduce((s, p) => s + (+items[p.id].value || 0), 0);
  const pick = (id: string) => {
    setOrderId(id);
    setItems(id ? defaultsFor(id) : {});
    setF((x) => ({ ...x, toPlace: toPlaceOf(id) }));
  };
  const setItem = (id: string, patch: Partial<{ on: boolean; weight: string; value: string }>) => setItems({ ...items, [id]: { ...items[id], ...patch } });
  const submit = () => {
    const id = act(
      (d, ctx) =>
        ops.createChallan(
          d,
          {
            orderId,
            date: fromInputDate(f.date),
            items: chosen.map((p) => ({ pieceId: p.id, weightMg: toMg(items[p.id].weight), valueRs: +items[p.id].value || 0 })),
            mode: f.mode,
            vehicleNo: f.vehicleNo || undefined,
            transporter: f.transporter || undefined,
            fromPlace: f.fromPlace,
            toPlace: f.toPlace,
            remarks: f.remarks,
          },
          ctx,
        ),
      "Challan created",
    );
    if (id) setDone(id);
  };
  const ch = done ? db.challans.find((x) => x.id === done) : undefined;
  return (
    <Modal
      open
      onClose={onClose}
      title={done ? "Challan ready" : "Delivery / road challan"}
      sub={done ? undefined : "Goods leaving the premises — items with weight and value, plus transport details."}
      icon={<ScrollText className="size-5" />}
      wide
      footer={
        !done && (
          <>
            <span className="mr-auto text-sm text-muted">
              {chosen.length} item{chosen.length === 1 ? "" : "s"} · <b className="tabular text-text">{g(totalMg)}</b> ·{" "}
              <b className="tabular text-text">{inr(totalRs)}</b>
            </span>
            <Button variant="gold" icon={<ScrollText className="size-4" />} onClick={submit} disabled={!chosen.length}>
              Create challan
            </Button>
          </>
        )
      }
    >
      {done && ch ? (
        <DocDone
          kind="delivery-challan"
          id={ch.id}
          title={ch.number}
          sub={`${ch.items.length} item(s) · ${g(ch.items.reduce((s, i) => s + i.weightMg, 0))} · ${inr(ch.items.reduce((s, i) => s + i.valueRs, 0))}`}
          phone={customer?.phone}
          shareText={`Delivery challan ${ch.number} for order ${order?.number} from ${PRINT_NAME}.`}
          onClose={onClose}
        />
      ) : (
        <div className="space-y-4">
          {!fixedOrder && (
            <Field label="Order" required>
              <Select value={orderId} onChange={(e) => pick(e.target.value)}>
                <option value="">Select an order…</option>
                {openOrders.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.number} · {o.title} — {customerOf(db, o.customerId)?.name}
                  </option>
                ))}
              </Select>
            </Field>
          )}
          {order && (
            <div>
              <div className="mb-2 text-[11px] font-bold uppercase tracking-[.14em] text-muted">Items, weight & value</div>
              <div className="space-y-2">
                {pieces.map((p) => {
                  const it = items[p.id];
                  const cover = [...p.photos].reverse().find((x) => x.kind === "final") ?? p.photos.at(-1);
                  return (
                    <div
                      key={p.id}
                      className={cn("flex flex-wrap items-center gap-3 rounded-xl border p-2", it?.on ? "border-gold/60 bg-gold/5" : "border-line bg-panel")}
                    >
                      <label className="flex min-w-0 flex-1 basis-56 cursor-pointer items-center gap-3">
                        <input
                          type="checkbox"
                          checked={!!it?.on}
                          onChange={(e) => setItem(p.id, { on: e.target.checked })}
                          className="size-4 accent-[var(--gold)]"
                        />
                        {cover && <img src={cover.url} alt="" className="size-11 rounded-lg object-cover" />}
                        <span className="min-w-0">
                          <span className="block truncate text-sm font-semibold">{p.name}</span>
                          <span className="block truncate text-[11px] text-muted">
                            {p.code} · {p.purity} · {p.location === "READY" ? "Ready" : p.location === "DELIVERED" ? "Delivered" : "In production"}
                          </span>
                        </span>
                      </label>
                      {it?.on && (
                        <div className="grid w-full grid-cols-2 gap-2 sm:w-64">
                          <div className="relative">
                            <Input
                              type="number"
                              step="0.001"
                              inputMode="decimal"
                              value={it.weight}
                              onChange={(e) => setItem(p.id, { weight: e.target.value })}
                              className="tabular pr-7"
                              aria-label="Weight in grams"
                            />
                            <span className="absolute top-1/2 right-3 -translate-y-1/2 text-xs text-faint">g</span>
                          </div>
                          <div className="relative">
                            <span className="absolute top-1/2 left-3 -translate-y-1/2 text-xs text-faint">₹</span>
                            <Input
                              type="number"
                              min="0"
                              inputMode="numeric"
                              value={it.value}
                              onChange={(e) => setItem(p.id, { value: e.target.value })}
                              className="tabular pl-6"
                              aria-label="Value in rupees"
                              placeholder="Value"
                            />
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="Challan date" required>
              <Input type="date" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} />
            </Field>
            <Field label="Mode" required>
              <Select value={f.mode} onChange={(e) => setF({ ...f, mode: e.target.value as typeof f.mode })}>
                <option>Road transport</option>
                <option>By hand</option>
                <option>Courier</option>
              </Select>
            </Field>
            <Field label="Vehicle no." required={f.mode === "Road transport"}>
              <Input value={f.vehicleNo} onChange={(e) => setF({ ...f, vehicleNo: e.target.value.toUpperCase() })} placeholder="WB 02 AB 1234" />
            </Field>
            <Field label={f.mode === "Courier" ? "Courier / AWB" : "Transporter / carried by"}>
              <Input value={f.transporter} onChange={(e) => setF({ ...f, transporter: e.target.value })} />
            </Field>
            <Field label="From" required>
              <Input value={f.fromPlace} onChange={(e) => setF({ ...f, fromPlace: e.target.value })} />
            </Field>
            <Field label="To" required>
              <Input value={f.toPlace} onChange={(e) => setF({ ...f, toPlace: e.target.value })} />
            </Field>
          </div>
          <RemarksField
            value={f.remarks}
            onChange={(v) => setF({ ...f, remarks: v })}
            chips={["Sealed parcel", "Insured transit", "Hand over against signature", "Goods not for sale"]}
          />
        </div>
      )}
    </Modal>
  );
}

// ─────────────────────────────────────────────── vendor (outside job worker)
function VendorBody({ onClose, vendor }: { open: boolean; onClose: () => void; vendor?: Vendor }) {
  const db = useDB();
  const [f, setF] = useState(
    vendor
      ? { name: vendor.name, phone: vendor.phone, city: vendor.city, processes: vendor.processes }
      : { name: "", phone: "", city: "", processes: [] as string[] },
  );
  const save = () => run((d) => void ops.saveVendor(d, { ...f, id: vendor?.id }), vendor ? "Vendor updated" : "Vendor added") && onClose();
  return (
    <Modal
      open
      onClose={onClose}
      title={vendor ? "Edit vendor" : "Add vendor"}
      sub="Outside job worker for polishing, plating, hallmarking…"
      icon={<Truck className="size-5" />}
      footer={
        <Button variant="gold" onClick={save}>
          Save vendor
        </Button>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Name" required className="sm:col-span-2">
          <Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} autoFocus />
        </Field>
        <Field label="Phone">
          <Input inputMode="tel" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} />
        </Field>
        <Field label="Area / city">
          <Input value={f.city} onChange={(e) => setF({ ...f, city: e.target.value })} />
        </Field>
        <div className="sm:col-span-2">
          <div className="mb-1.5 text-[11px] font-bold uppercase tracking-[.14em] text-muted">
            Processes <span className="text-gold">*</span>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {db.settings.processes.map((p) => {
              const on = f.processes.includes(p);
              return (
                <button
                  key={p}
                  type="button"
                  onClick={() => setF({ ...f, processes: on ? f.processes.filter((x) => x !== p) : [...f.processes, p] })}
                  className={cn("rounded-full border px-3 py-1.5 text-xs font-semibold", on ? "gold-fill border-transparent" : "border-line text-muted")}
                >
                  {p}
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </Modal>
  );
}

// ─────────────────────────────────────────────── address / shipping label (4 × 6 in)
type Mark = "fragile" | "up" | "dry" | "care";
const MARK_LABEL: Record<Mark, string> = { fragile: "Fragile", up: "This side up", dry: "Keep dry", care: "Handle with care" };

function LabelBody({
  onClose,
  orderId: fixedOrder,
  challanId,
  customerId: fixedCustomer,
}: {
  open: boolean;
  onClose: () => void;
  orderId?: string;
  challanId?: string;
  customerId?: string;
}) {
  const db = useDB();
  const challan = challanId ? db.challans.find((c) => c.id === challanId) : undefined;
  const initialOrder = orderOf(db, challan?.orderId ?? fixedOrder ?? "");
  const [customerId, setCustomerId] = useState(challan?.customerId ?? initialOrder?.customerId ?? fixedCustomer ?? "");
  const [orderId, setOrderId] = useState(initialOrder?.id ?? "");
  const order = orderOf(db, orderId);
  const customer = customerOf(db, customerId);
  const goodsMg = challan
    ? challan.items.reduce((s, i) => s + i.weightMg, 0)
    : order
      ? piecesOf(db, order.id)
          .filter((p) => p.location !== "DELIVERED")
          .reduce((s, p) => s + (p.finalWeightMg ?? p.currentWeightMg ?? p.estWeightMg), 0)
      : 0;
  const goodsRs = challan ? challan.items.reduce((s, i) => s + i.valueRs, 0) : order ? piecesOf(db, order.id).reduce((s, p) => s + (p.valueRs ?? 0), 0) : 0;
  const toFor = (c?: Customer) => ({
    name: c?.name ?? "",
    address: c?.address ?? "",
    city: c?.city ?? "",
    state: c?.state ?? "",
    pincode: c?.pincode ?? "",
    phone: c?.phone ?? "",
    gstin: c?.gstin ?? "",
  });
  const [to, setTo] = useState(() => toFor(customer));
  const [ship, setShip] = useState(() => ({
    service: (challan?.mode === "By hand" ? "By hand" : challan?.mode === "Road transport" ? "Road transport" : "Courier") as
      | "Courier"
      | "Road transport"
      | "By hand",
    carrier: challan?.transporter ?? "",
    awb: challan?.vehicleNo && challan.mode === "Courier" ? challan.vehicleNo : "",
    priority: initialOrder && initialOrder.priority !== "Normal" ? "PRIORITY" : "STANDARD",
    packages: "1",
    weightG: goodsMg ? ((goodsMg + 150000) / 1000).toFixed(0) : "250",
    dims: "15 × 10 × 6",
    date: inputDate(),
    valueRs: goodsRs ? String(goodsRs) : "",
    mobile: db.settings.shipperMobile ?? "",
  }));
  const [marks, setMarks] = useState<Mark[]>(["fragile", "up", "dry", "care"]);
  const [saveAddr, setSaveAddr] = useState(() => !customer?.address || !customer?.gstin);

  const pickCustomer = (id: string) => {
    setCustomerId(id);
    setTo(toFor(customerOf(db, id)));
    setSaveAddr(!customerOf(db, id)?.address || !customerOf(db, id)?.gstin);
    if (order && order.customerId !== id) setOrderId("");
  };
  const ref = challan?.number ?? order?.number ?? customer?.code ?? "";
  const tracking = (ship.awb.trim() || ref).toUpperCase();
  const n = Math.max(1, Math.min(20, +ship.packages || 1));
  const missing = !to.name.trim()
    ? "Receiver name is required"
    : !to.address.trim()
      ? "Receiver address is required"
      : !/^\d{6}$/.test(to.pincode)
        ? "Enter the 6-digit PIN code"
        : !isValidGstin(to.gstin)
          ? "Enter the receiver's valid 15-character GSTIN"
          : !tracking
            ? "Choose an order or enter an AWB number"
            : "";

  const print = async () => {
    if (missing) return toast.error(missing);
    if (saveAddr && customer)
      run(
        (d) => ops.updateCustomer(d, customer.id, { address: to.address, city: to.city, state: to.state, pincode: to.pincode, gstin: to.gstin }),
        "Address & GSTIN saved to customer",
      );
    if ((db.settings.shipperMobile ?? "") !== ship.mobile) run((d) => void (d.settings.shipperMobile = ship.mobile));
    const toLines = [to.address, [to.city, to.state].filter(Boolean).join(", "), `PIN ${to.pincode}`].filter(Boolean);
    const day = new Date(fromInputDate(ship.date)).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
    const labels = Array.from({ length: n }, (_, i) => ({
      to: { name: to.name.toUpperCase(), lines: toLines, gstin: to.gstin.toUpperCase(), phone: to.phone, phoneLabel: "Ph" },
      from: { name: SHIPPER.name, lines: SHIPPER.lines, gstin: SHIPPER.gstin, phone: ship.mobile, phoneLabel: "MOB" },
      priority: ship.priority === "STANDARD" ? undefined : ship.priority,
      tracking,
      qr: [
        `REF ${ref}`,
        order ? `ORDER ${order.number}` : "",
        `TO ${to.name}`,
        `PIN ${to.pincode}`,
        to.phone ? `PH ${to.phone}` : "",
        `PKG ${i + 1}/${n}`,
        `WT ${ship.weightG} g`,
      ]
        .filter(Boolean)
        .join("\n"),
      info: [
        { label: "ORDER NO.", value: order?.number ?? "—" },
        { label: "WEIGHT", value: `${(+ship.weightG / 1000).toFixed(3)} kg` },
        { label: "VALUATION", value: +ship.valueRs > 0 ? `Rs. ${(+ship.valueRs).toLocaleString("en-IN")}` : "—" },
        { label: "DIMENSIONS", value: `${ship.dims} cm` },
      ],
      marks,
      footer: [day, `REF: ${ref}`, `PKG ${i + 1} of ${n}`] as [string, string, string],
      note: ship.service + (ship.carrier ? ` · ${ship.carrier}` : ""),
    }));
    await downloadLabels(labels, `Label-${ref || tracking}`);
  };

  return (
    <Modal
      open
      onClose={onClose}
      title="Address label"
      sub="4 × 6 inch shipping label — one per package, for the label printer or A6 paper."
      icon={<Tag className="size-5" />}
      wide
      footer={
        <>
          {missing && <span className="mr-auto text-xs text-warn">{missing}</span>}
          <Button variant="gold" icon={<Download className="size-4" />} onClick={print}>
            Print {n > 1 ? `${n} labels` : "label"}
          </Button>
        </>
      }
    >
      <div className="grid gap-6 md:grid-cols-[1fr_250px]">
        <div className="space-y-4">
          {!challan && (
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Customer" required>
                <Select value={customerId} onChange={(e) => pickCustomer(e.target.value)}>
                  <option value="">Select…</option>
                  {db.customers.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} · {c.city}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Order">
                <Select value={orderId} onChange={(e) => setOrderId(e.target.value)}>
                  <option value="">No order</option>
                  {db.orders
                    .filter((o) => !customerId || o.customerId === customerId)
                    .map((o) => (
                      <option key={o.id} value={o.id}>
                        {o.number} · {o.title}
                      </option>
                    ))}
                </Select>
              </Field>
            </div>
          )}
          <div className="text-[11px] font-bold uppercase tracking-[.14em] text-gold">Ship to</div>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Name" required>
              <Input value={to.name} onChange={(e) => setTo({ ...to, name: e.target.value })} />
            </Field>
            <Field label="Phone">
              <Input inputMode="tel" value={to.phone} onChange={(e) => setTo({ ...to, phone: e.target.value })} />
            </Field>
            <Field label="Address" required className="sm:col-span-2">
              <Input value={to.address} onChange={(e) => setTo({ ...to, address: e.target.value })} placeholder="Building, street, area" />
            </Field>
            <Field label="City">
              <Input value={to.city} onChange={(e) => setTo({ ...to, city: e.target.value })} />
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="State">
                <Input value={to.state} onChange={(e) => setTo({ ...to, state: e.target.value })} />
              </Field>
              <Field label="PIN" required>
                <Input inputMode="numeric" maxLength={6} value={to.pincode} onChange={(e) => setTo({ ...to, pincode: e.target.value.replace(/\D/g, "") })} />
              </Field>
            </div>
            <Field
              label="Receiver GSTIN"
              required
              className="sm:col-span-2"
              hint={to.gstin && !isValidGstin(to.gstin) ? <span className="text-danger">Not a valid GSTIN (format or check character)</span> : undefined}
            >
              <Input
                value={to.gstin}
                maxLength={15}
                onChange={(e) => setTo({ ...to, gstin: e.target.value.toUpperCase().replace(/[^0-9A-Z]/g, "") })}
                placeholder="15-character GSTIN"
                className="tabular tracking-wider"
              />
            </Field>
          </div>
          {customer && (
            <label className="flex items-center gap-2 text-xs text-muted">
              <input type="checkbox" checked={saveAddr} onChange={(e) => setSaveAddr(e.target.checked)} className="accent-[var(--gold)]" /> Save this address &
              GSTIN to {customer.name}
            </label>
          )}
          <div className="text-[11px] font-bold uppercase tracking-[.14em] text-gold">Shipment</div>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            <Field label="Service">
              <Select value={ship.service} onChange={(e) => setShip({ ...ship, service: e.target.value as typeof ship.service })}>
                <option>Courier</option>
                <option>Road transport</option>
                <option>By hand</option>
              </Select>
            </Field>
            <Field label="Carrier / courier">
              <Input value={ship.carrier} onChange={(e) => setShip({ ...ship, carrier: e.target.value })} placeholder="e.g. BlueDart" />
            </Field>
            <Field label="AWB / tracking no." hint={`Barcode: ${tracking || "—"}`}>
              <Input
                value={ship.awb}
                onChange={(e) => setShip({ ...ship, awb: e.target.value.replace(/[^\x20-\x7e]/g, "") })}
                placeholder={ref || "Optional"}
              />
            </Field>
            <Field label="Priority">
              <Select value={ship.priority} onChange={(e) => setShip({ ...ship, priority: e.target.value })}>
                <option>STANDARD</option>
                <option>PRIORITY</option>
                <option>EXPRESS</option>
              </Select>
            </Field>
            <Field label="Packages">
              <Input type="number" min="1" max="20" value={ship.packages} onChange={(e) => setShip({ ...ship, packages: e.target.value })} />
            </Field>
            <Field label="Weight / pkg (g)" hint={goodsMg ? `Goods ${g(goodsMg)} + packing` : undefined}>
              <Input type="number" min="1" value={ship.weightG} onChange={(e) => setShip({ ...ship, weightG: e.target.value })} />
            </Field>
            <Field label="Valuation (₹)" hint={goodsRs ? `Goods value ${inr(goodsRs)}` : "Value of the parcel contents"}>
              <Input
                type="number"
                min="0"
                inputMode="numeric"
                value={ship.valueRs}
                onChange={(e) => setShip({ ...ship, valueRs: e.target.value })}
                placeholder="0"
              />
            </Field>
            <Field label="Dimensions (cm)">
              <Input value={ship.dims} onChange={(e) => setShip({ ...ship, dims: e.target.value })} />
            </Field>
            <Field label="Date">
              <Input type="date" value={ship.date} onChange={(e) => setShip({ ...ship, date: e.target.value })} />
            </Field>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {(Object.keys(MARK_LABEL) as Mark[]).map((m) => {
              const on = marks.includes(m);
              return (
                <button
                  key={m}
                  type="button"
                  onClick={() =>
                    setMarks(on ? marks.filter((x) => x !== m) : [...(Object.keys(MARK_LABEL) as Mark[]).filter((x) => x === m || marks.includes(x))])
                  }
                  className={cn("rounded-full border px-3 py-1.5 text-xs font-semibold", on ? "gold-fill border-transparent" : "border-line text-muted")}
                >
                  {on ? "✓ " : ""}
                  {MARK_LABEL[m]}
                </button>
              );
            })}
          </div>
          <div className="rounded-xl border border-line bg-panel p-3">
            <div className="text-[11px] font-bold uppercase tracking-[.14em] text-gold">From (always printed)</div>
            <div className="mt-1 text-sm font-semibold">{SHIPPER.name}</div>
            <div className="text-xs text-muted">{SHIPPER.lines.join(" ")}</div>
            <div className="tabular text-xs font-semibold">GSTIN: {SHIPPER.gstin}</div>
            <Field label="Sender mobile (MOB)" className="mt-2" hint="Saved for future labels">
              <Input inputMode="tel" value={ship.mobile} onChange={(e) => setShip({ ...ship, mobile: e.target.value })} placeholder="e.g. 98450 12345" />
            </Field>
          </div>
        </div>
        {/* compact preview */}
        <div className="md:sticky md:top-0">
          <div className="mb-2 text-[11px] font-bold uppercase tracking-[.14em] text-muted">Preview</div>
          <div className="aspect-[2/3] rounded-xl bg-white p-2 text-black shadow-lg">
            <div className="flex h-full flex-col rounded-lg border-[1.5px] border-black p-2 text-[7px] leading-tight">
              <div className="flex items-center justify-between">
                <img src="/brand/arts-fashion-logo.png" alt="" className="h-6 w-auto" />
                {ship.priority !== "STANDARD" && <span className="rounded-full border border-black px-1.5 py-0.5 text-[6px] font-bold">{ship.priority}</span>}
              </div>
              <div className="my-1.5 border-b border-black" />
              <div className="flex gap-1.5">
                <div className="min-w-0 flex-[1.15]">
                  <div className="text-[6px] font-bold">TO</div>
                  <div className="truncate text-[8px] font-bold">{to.name.toUpperCase() || "—"}</div>
                  <div className="line-clamp-2">{to.address}</div>
                  <div className="truncate">
                    {[to.city, to.state].filter(Boolean).join(", ")} {to.pincode && `· ${to.pincode}`}
                  </div>
                  {to.phone && <div className="font-bold">Ph: {to.phone}</div>}
                  <div className="truncate font-bold">GSTIN: {to.gstin || "—"}</div>
                </div>
                <div className="min-w-0 flex-1 border-l border-black pl-1.5 text-[6px]">
                  <div className="font-bold">FROM</div>
                  <div className="truncate font-bold">{SHIPPER.name}</div>
                  <div>{SHIPPER.lines.join(" ")}</div>
                  <div className="font-bold">GSTIN: {SHIPPER.gstin}</div>
                  <div>MOB: {ship.mobile}</div>
                </div>
              </div>
              <div className="my-1.5 border-b border-black" />
              <div className="text-center text-[7px] font-bold tracking-wider">{tracking}</div>
              {(() => {
                const pat = code128(tracking || "-");
                return (
                  <svg viewBox={`0 0 ${pat.length} 10`} preserveAspectRatio="none" className="mx-auto mt-0.5 h-7 w-4/5" shapeRendering="crispEdges" aria-hidden>
                    {barRuns(pat).map(([x, w], i) => (
                      <rect key={i} x={x} y={0} width={w} height={10} fill="#000" />
                    ))}
                  </svg>
                );
              })()}
              <div className="mt-1.5 grid grid-cols-4 rounded border border-black py-1 text-center text-[5px]">
                <div>
                  ORDER NO.<div className="text-[6.5px] font-bold">{order?.number ?? "—"}</div>
                </div>
                <div className="border-l border-black">
                  WEIGHT<div className="text-[6.5px] font-bold">{(+ship.weightG / 1000).toFixed(3)} kg</div>
                </div>
                <div className="border-l border-black">
                  VALUATION<div className="text-[6.5px] font-bold">{+ship.valueRs > 0 ? `Rs. ${(+ship.valueRs).toLocaleString("en-IN")}` : "—"}</div>
                </div>
                <div className="border-l border-black">
                  DIMENSIONS<div className="text-[6.5px] font-bold">{ship.dims}</div>
                </div>
              </div>
              <div className="mt-1.5 flex justify-around text-[5px] font-bold">
                {marks.map((m) => {
                  const I = { fragile: Wine, up: ArrowUp, dry: Umbrella, care: Hand }[m];
                  return (
                    <span key={m} className="grid size-5 place-items-center rounded-sm border border-black">
                      <I className="size-3" strokeWidth={2.2} />
                    </span>
                  );
                })}
              </div>
              <div className="mt-auto flex justify-between border-t border-black pt-1 text-[6px] font-bold">
                <span>{ship.date}</span>
                <span>REF: {ref}</span>
                <span>PKG 1/{n}</span>
              </div>
            </div>
          </div>
          <p className="mt-2 text-[11px] text-faint">Print at 100% on 4 × 6 in (101.6 × 152.4 mm) labels.</p>
        </div>
      </div>
    </Modal>
  );
}

// ─────────────────────────────────────────────── piece "next step" helper
/** Returns the primary actions available for a piece in its current state. */
export function usePieceActions(piece: Piece) {
  const db = useDB();
  const wo = activeWO(db, piece);
  const jw = activeJW(db, piece);
  const woCat = wo ? db.settings.workStatuses.find((s) => s.id === wo.statusId)?.category : undefined;
  return { wo, jw, woCat };
}

export function ActionTile({ icon, title, sub, onClick, primary }: { icon: ReactNode; title: string; sub: string; onClick: () => void; primary?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "group flex w-full items-center gap-3 rounded-2xl border p-3.5 text-left transition hover:-translate-y-0.5",
        primary ? "border-gold/50 bg-gradient-to-r from-gold/15 to-transparent" : "border-line bg-panel hover:border-line-2",
      )}
    >
      <span className={cn("grid size-11 shrink-0 place-items-center rounded-xl", primary ? "gold-fill" : "border border-line-2 bg-panel-2 text-gold")}>
        {icon}
      </span>
      <span className="min-w-0">
        <span className="block text-sm font-semibold">{title}</span>
        <span className="block text-xs text-muted">{sub}</span>
      </span>
    </button>
  );
}
export const IssueWorkDialog = gate(IssueWorkBody);
export const SwitchKarigarDialog = gate(SwitchKarigarBody);
export const ReviewDialog = gate(ReviewBody);
export const OrderStageDialog = gate(OrderStageBody);
export const CancelOrderDialog = gate(CancelOrderBody);
export const ProgressDialog = gate(ProgressBody);
export const SubmitWorkDialog = gate(SubmitWorkBody);
export const SendJobDialog = gate(SendJobBody);
export const ReceiveJobDialog = gate(ReceiveJobBody);
export const ReadyDialog = gate(ReadyBody);
export const DeliveryDialog = gate(DeliveryBody);
export const MoveStageDialog = gate(MoveStageBody);
export const AddPhotosDialog = gate(AddPhotosBody);
export const NoteDialog = gate(NoteBody);
export const EditOrderDialog = gate(EditOrderBody);
export const CustomerDialog = gate(CustomerBody);
export const ArtisanDialog = gate(ArtisanBody);
export const ChallanDialog = gate(ChallanBody);
export const VendorDialog = gate(VendorBody);
export const AddressLabelDialog = gate(LabelBody);
