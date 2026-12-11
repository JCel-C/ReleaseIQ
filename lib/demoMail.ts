import { BRAND } from "./brand";
import { contactConfig } from "./contact";
import type { DemoRequest } from "./demoRequests";
import { isWorkEmail } from "./demoRequests";
import { platformMailConfig, sendPlatformMail, type PlatformMailConfig } from "./platformMail";

/**
 * Emails for "Request a demo": a notification to the team (CONTACT_EMAIL, hello@…, with Reply-To set
 * to the person so answering is one click) and a short confirmation to the person who asked.
 * The two renderers are pure. The confirmation only repeats the person's first name: nothing else
 * they typed is sent back, so the form can't be used to mail arbitrary text to someone else.
 */

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const FONT = "font-family:Segoe UI,Arial,sans-serif";

const frame = (inner: string, footer: string) => `<!doctype html><html><body style="margin:0;background:#f1f5f9;padding:24px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#ffffff;border-radius:10px;overflow:hidden;border:1px solid #e2e8f0">
<tr><td style="background:#0b1f3a;padding:18px 24px;${FONT};font-weight:600;font-size:18px;color:#ffffff">${esc(BRAND.name)} <span style="font-weight:400;color:#8ae5dc;font-size:13px">&nbsp;${esc(BRAND.tagline)}</span></td></tr>
${inner}
</table>
<p style="${FONT};font-size:11px;line-height:1.5;color:#94a3b8;margin:12px 0 0">${footer}</p>
</td></tr></table></body></html>`;

/** First word of the name, letters only (no links or text smuggled into the confirmation). */
export function firstName(name: string): string {
  const w = name.trim().split(/\s+/)[0] ?? "";
  const clean = w.replace(/[^\p{L}\p{M}'-]/gu, "").slice(0, 40);
  return clean || "there";
}

export function demoNotificationEmail(r: DemoRequest, o: { consoleUrl: string | null }): { subject: string; html: string } {
  const subject = `Demo request: ${r.company.slice(0, 80)} (${r.name.slice(0, 60)})`;
  const row = (label: string, value: string | null | undefined) =>
    value ? `<tr><td style="padding:7px 0;width:32%;vertical-align:top;${FONT};font-size:13px;color:#64748b">${esc(label)}</td><td style="padding:7px 0;${FONT};font-size:14px;color:#0f172a">${value}</td></tr>` : "";
  const email = `<a href="mailto:${esc(r.email)}" style="color:#0060c7">${esc(r.email)}</a>${isWorkEmail(r.email) ? "" : ` <span style="color:#b45309">(personal address)</span>`}`;
  const inner = `<tr><td style="padding:22px 24px 6px;${FONT};font-size:15px;line-height:1.6;color:#0f172a">
<p style="margin:0 0 12px"><strong>${esc(r.name)}</strong> from <strong>${esc(r.company)}</strong> asked for a demo. Reply to this email to answer them directly.</p>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0">
${row("Email", email)}
${row("Role", r.role ? esc(r.role) : null)}
${row("Team size", r.teamSize ? esc(r.teamSize) : null)}
${row("Interested in", r.interests.length ? esc(r.interests.join(", ")) : null)}
${row("Message", r.message ? esc(r.message).replace(/\r?\n/g, "<br>") : null)}
${row("Came from", r.source ? esc(r.source) : null)}
${row("Received", esc(new Date(r.createdAt).toUTCString()))}
</table></td></tr>
${o.consoleUrl ? `<tr><td style="padding:12px 24px 24px"><a href="${esc(o.consoleUrl)}" style="display:inline-block;background:#0060c7;color:#ffffff;text-decoration:none;${FONT};font-weight:600;font-size:14px;padding:11px 18px;border-radius:6px">Open the platform console</a></td></tr>` : ""}`;
  return { subject, html: frame(inner, `Sent by ${esc(BRAND.name)} for request #${r.id}. Mark it contacted or closed in the platform console.`) };
}

export function demoConfirmationEmail(r: Pick<DemoRequest, "name" | "email">, o: { replyTo: string | null; siteUrl: string | null }): { subject: string; html: string } {
  const subject = `Thanks for your interest in ${BRAND.name}`;
  const name = firstName(r.name);
  const inner = `<tr><td style="padding:22px 24px 8px;${FONT};font-size:15px;line-height:1.6;color:#0f172a">
<p style="margin:0 0 12px">Hi ${esc(name)},</p>
<p style="margin:0 0 12px">Thanks for asking for a demo of ${esc(BRAND.name)}. We'll be in touch within one business day to find a time that suits you.</p>
<p style="margin:0 0 12px">In the 30-minute walkthrough we'll show how ${esc(BRAND.name)} scores the risk of every pull request and release, explains each score in plain English, checks it against your release policies, collects the right approvals and keeps an audit-ready record of every decision.</p>
<p style="margin:0 0 12px">${o.replyTo ? `Anything you'd like us to cover? Just reply to this email.` : "We look forward to speaking with you."}</p>
<p style="margin:0">The ${esc(BRAND.name)} team</p>
</td></tr>
${o.siteUrl ? `<tr><td style="padding:12px 24px 24px"><a href="${esc(o.siteUrl)}/demo" style="display:inline-block;background:#0060c7;color:#ffffff;text-decoration:none;${FONT};font-weight:600;font-size:14px;padding:11px 18px;border-radius:6px">Explore the live demo</a></td></tr>` : ""}`;
  return { subject, html: frame(inner, `You received this because ${esc(r.email)} was entered in the Request a demo form on ${esc(BRAND.name)}. If that wasn't you, you can ignore this email.`) };
}

export interface DemoMailResult {
  notified: boolean;
  confirmed: boolean;
  errors: string[];
}

/** Send both emails. Never throws: the request is already saved and shows in the console either way. */
export async function sendDemoRequestEmails(
  r: DemoRequest,
  o: { appUrl: string | null; cfg?: PlatformMailConfig | null; env?: Record<string, string | undefined>; now?: number } = { appUrl: null },
): Promise<DemoMailResult> {
  const env = o.env ?? process.env;
  const cfg = o.cfg === undefined ? platformMailConfig(env) : o.cfg;
  const out: DemoMailResult = { notified: false, confirmed: false, errors: [] };
  if (!cfg) return out;
  const team = contactConfig(env).hello ?? cfg.sender;
  const base = o.appUrl ? o.appUrl.replace(/\/+$/, "") : null;
  try {
    await sendPlatformMail({ to: team, replyTo: r.email, ...demoNotificationEmail(r, { consoleUrl: base ? `${base}/platform` : null }) }, { cfg, now: o.now });
    out.notified = true;
  } catch (e) {
    out.errors.push(`notification: ${e instanceof Error ? e.message : String(e)}`);
  }
  try {
    await sendPlatformMail({ to: r.email, replyTo: team, ...demoConfirmationEmail(r, { replyTo: team, siteUrl: base }) }, { cfg, now: o.now });
    out.confirmed = true;
  } catch (e) {
    out.errors.push(`confirmation: ${e instanceof Error ? e.message : String(e)}`);
  }
  return out;
}
