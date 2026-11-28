"use server";

import { redirect } from "next/navigation";
import { cancellationMail } from "@/lib/email/booking-mail";
import { sendCancellationToGuest, sendCancellationToHost } from "@/lib/email/send";
import { deleteEventForBooking } from "@/lib/google/calendar";
import { convexAnonymous } from "@/lib/convex/server";
import { api } from "@/convex/_generated/api";
import type { Booking } from "@/lib/types";

/**
 * Guest cancellation, from the confirmation screen or an emailed link.
 *
 * A POST, never a GET: mail clients and link previewers fetch every URL in an
 * email, and a GET here would cancel meetings nobody meant to cancel.
 */
export async function cancelAsGuest(formData: FormData): Promise<void> {
  const reference = String(formData.get("reference") ?? "");
  if (!reference) redirect("/");

  let wasOpen = false;
  let booking: Booking | null = null;
  try {
    const r = await convexAnonymous().mutation(api.publicBooking.cancelByReference, { reference });
    wasOpen = r.was_open;
    booking = r.booking as unknown as Booking;
  } catch {
    redirect("/");
  }

  /* Already cancelled: show the same screen rather than an error. Cancelling
     twice is not a failure from the guest's side, only the first time should
     send mail or touch Google. A booking with a Google event has it deleted
     (Google tells the guest, and the host's calendar loses it); otherwise, or
     when Google refuses, each email carries the calendar cancellation. A
     Google failure is logged and the cancellation still stands: the guest is
     not made to try again. */
  if (wasOpen && booking) {
    const [removed, host] = await Promise.all([
      booking.google_event_id
        ? deleteEventForBooking(booking.reference)
        : Promise.resolve({ outcome: "ok" as const, guestNotified: false, skipped: true }),
      convexAnonymous().query(api.publicBooking.hostForCancellationMail, { reference }),
    ]);
    if (removed.outcome !== "ok") console.error("calendar delete failed", removed.outcome);
    const google =
      booking.google_event_id && removed.outcome === "ok" ? { host: true, guests: removed.guestNotified } : undefined;
    if (host) {
      const mail = { ...cancellationMail(booking, host, "guest"), google };
      await Promise.allSettled([sendCancellationToHost(mail, host), sendCancellationToGuest(mail)]);
    }
  }

  redirect(`/booking/${reference}/cancelled`);
}
