"use client";
import { useState } from "react";
import { Inbox, Star } from "lucide-react";
import { useDB } from "@/lib/store";
import { Empty, PageHeader, Panel, Segmented } from "@/components/ui";
import { FeedbackItem, RequestCard } from "@/components/portal";

export default function RequestsPage() {
  const db = useDB();
  const [t, setT] = useState<"new" | "accepted" | "closed" | "feedback">("new");
  const by = {
    new: db.requests.filter((r) => r.status === "PENDING"),
    accepted: db.requests.filter((r) => r.status === "ACCEPTED"),
    closed: db.requests.filter((r) => r.status === "DECLINED" || r.status === "CANCELLED"),
  };
  const avg = db.feedback.length ? db.feedback.reduce((s, f) => s + f.rating, 0) / db.feedback.length : 0;
  return (
    <div>
      <PageHeader
        kicker="Customer portal"
        title="Customer requests"
        sub="Orders customers placed online. Accept to turn one into an order (everything is filled in for you), or decline with a reason the customer will see."
      />
      <Segmented
        className="mb-6"
        value={t}
        onChange={setT}
        options={[
          { value: "new", label: "To review", count: by.new.length },
          { value: "accepted", label: "Accepted", count: by.accepted.length },
          { value: "closed", label: "Declined / cancelled", count: by.closed.length },
          { value: "feedback", label: avg ? `Feedback · ${avg.toFixed(1)}★` : "Feedback", count: db.feedback.length },
        ]}
      />
      {t === "feedback" ? (
        db.feedback.length ? (
          <div className="grid gap-3 md:grid-cols-2">
            {db.feedback.map((f) => (
              <FeedbackItem key={f.id} f={f} showOrder />
            ))}
          </div>
        ) : (
          <Panel>
            <Empty icon={<Star className="size-7" />} title="No feedback yet" sub="Switch on feedback for a customer on their page (Customer portal)." />
          </Panel>
        )
      ) : by[t].length ? (
        <div className="space-y-4">
          {by[t].map((r) => (
            <RequestCard key={r.id} r={r} />
          ))}
        </div>
      ) : (
        <Panel>
          <Empty
            icon={<Inbox className="size-7" />}
            title={t === "new" ? "No new requests" : "Nothing here"}
            sub={t === "new" ? "Orders placed by customers in the portal appear here." : undefined}
          />
        </Panel>
      )}
    </div>
  );
}
