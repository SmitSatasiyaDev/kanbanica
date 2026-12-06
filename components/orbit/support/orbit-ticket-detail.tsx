"use client";

import { ArrowLeftIcon } from "@phosphor-icons/react";
import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";
import useSWR from "swr";
import { orbitFetcher } from "@/components/orbit/orbit-fetcher";
import { OrbitLoadError } from "@/components/orbit/orbit-load-error";
import { OrbitPageHeader } from "@/components/orbit/orbit-page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { errorMessage, sendJson } from "./send-json";
import {
  subjectNeedsFullText,
  TICKET_STATUSES,
  ticketApiUrl,
  type TicketMessageTone,
  ticketMessageTone,
  ticketStatusLabel,
} from "./ticket-status";

interface Ticket {
  category: string;
  id: string;
  status: string;
  subject: string;
  ticketNumber: string;
  userEmail: string | null;
  userId: string;
}

interface TicketMessage {
  authorId: string;
  authorName: string | null;
  body: string;
  createdAt: string;
  id: string;
  isAdmin: boolean;
  isInternalNote: boolean;
}

interface TicketResponse {
  messages: TicketMessage[];
  ticket: Ticket;
}

const TONE_CLASSES: Record<TicketMessageTone, string> = {
  note: "bg-warning/10 border-warning/30",
  admin: "bg-info/10 border-info/30 ml-3 sm:ml-8",
  user: "bg-base-200/30 border-base-300 mr-3 sm:mr-8",
};

export function OrbitTicketDetail({ id }: { id: string }) {
  const { data, error, mutate } = useSWR<TicketResponse>(
    ticketApiUrl(id),
    orbitFetcher
  );
  const [reply, setReply] = useState("");
  const [isInternalNote, setIsInternalNote] = useState(false);
  const [sending, setSending] = useState(false);
  const [changingStatus, setChangingStatus] = useState(false);

  async function handleReply() {
    if (!reply.trim() || sending) {
      return;
    }
    setSending(true);
    try {
      await sendJson(
        ticketApiUrl(id, "/messages"),
        "POST",
        { body: reply, isInternalNote },
        "Couldn't send this message."
      );
      toast.success(isInternalNote ? "Note added." : "Reply sent.");
      setReply("");
      await mutate();
    } catch (err) {
      toast.error(errorMessage(err, "Couldn't send this message."));
    } finally {
      setSending(false);
    }
  }

  async function handleStatusChange(status: string) {
    setChangingStatus(true);
    try {
      await sendJson(
        ticketApiUrl(id, "/status"),
        "PATCH",
        { status },
        "Couldn't change the status."
      );
      toast.success(`Status changed to ${ticketStatusLabel(status)}.`);
      await mutate();
    } catch (err) {
      toast.error(errorMessage(err, "Couldn't change the status."));
    } finally {
      setChangingStatus(false);
    }
  }

  if (error) {
    // A header keeps the page's h1 and its place when the ticket is gone.
    return (
      <div>
        <OrbitPageHeader eyebrow="Admin" title="Ticket" />
        <OrbitLoadError
          backHref="/orbit/tickets"
          backLabel="Back to tickets"
          error={error}
        />
      </div>
    );
  }

  if (!data) {
    return (
      <div aria-busy="true" className="space-y-4">
        <Skeleton className="h-20 w-full rounded-xl" />
        <Skeleton className="h-32 w-full rounded-xl" />
      </div>
    );
  }

  const { ticket, messages } = data;

  return (
    <div>
      <OrbitPageHeader
        description={`${ticket.category} · Submitted by ${ticket.userEmail ?? ticket.userId}`}
        eyebrow={ticket.ticketNumber}
        title={ticket.subject}
      />

      {/* The header clamps a long title to two lines. Show the whole subject
          here, as text, so touch and keyboard users can read it too. */}
      {subjectNeedsFullText(ticket.subject) && (
        <div className="-mt-4 mb-6 rounded-xl border border-base-300 bg-base-200/30 p-4">
          <p className="mb-1 text-base-content/60 text-xs">Full subject</p>
          <p className="whitespace-pre-wrap break-words text-sm">
            {ticket.subject}
          </p>
        </div>
      )}

      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <Button asChild size="sm" variant="ghost">
          <Link href="/orbit/tickets">
            <ArrowLeftIcon data-icon="inline-start" />
            Back to tickets
          </Link>
        </Button>
        <div className="flex items-center gap-2">
          <Label htmlFor="ticket-status">Status</Label>
          <Select
            disabled={changingStatus}
            onValueChange={handleStatusChange}
            value={ticket.status}
          >
            <SelectTrigger className="w-44" id="ticket-status">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {TICKET_STATUSES.map((s) => (
                <SelectItem key={s} value={s}>
                  {ticketStatusLabel(s)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      <div className="space-y-3">
        {messages.map((msg) => (
          <div
            className={cn(
              "rounded-xl border p-4",
              TONE_CLASSES[ticketMessageTone(msg)]
            )}
            key={msg.id}
          >
            <div className="mb-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium text-sm">
                  {msg.authorName ?? msg.authorId}
                </span>
                {msg.isAdmin && <Badge variant="secondary">Admin</Badge>}
                {msg.isInternalNote && (
                  <Badge className="border-warning" variant="outline">
                    Internal note
                  </Badge>
                )}
              </div>
              <span className="text-base-content/60 text-xs">
                {new Date(msg.createdAt).toLocaleString()}
              </span>
            </div>
            <p className="whitespace-pre-wrap text-sm">{msg.body}</p>
          </div>
        ))}
        {messages.length === 0 && (
          <p className="py-6 text-center text-base-content/60">
            No messages yet
          </p>
        )}
      </div>

      <div className="mt-6 space-y-3 rounded-xl border border-base-300 bg-elevated p-4">
        <Textarea
          aria-label="Reply"
          className="min-h-28"
          onChange={(e) => setReply(e.target.value)}
          placeholder="Write a reply…"
          rows={4}
          value={reply}
        />
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Checkbox
              checked={isInternalNote}
              id="ticket-internal-note"
              onCheckedChange={(checked) => setIsInternalNote(checked === true)}
            />
            <Label htmlFor="ticket-internal-note">
              Internal note (not visible to the user)
            </Label>
          </div>
          <Button disabled={!reply.trim() || sending} onClick={handleReply}>
            {sending ? "Sending…" : isInternalNote ? "Add note" : "Reply"}
          </Button>
        </div>
      </div>
    </div>
  );
}
