/**
 * The welcome email sent when someone is added to a Release Steward team. Pure: same input, same email.
 * Inline styles and tables only, so it renders in Outlook, Gmail and phone mail apps.
 */

export const ROLE_DUTIES: Record<string, string> = {
  "Engineering lead": "Confirm the scope and engineering quality of a change before it ships.",
  Security: "Review changes that touch authentication, secrets, permissions or dependencies with known vulnerabilities.",
  "Database owner / DBA": "Approve database migrations and schema changes, and confirm they can be rolled back.",
  "Data owner": "Approve changes that affect how customer or regulated data is stored, used or shared.",
  "Finance operations": "Approve changes to payments, ledgers, pricing or anything that moves money.",
  "Platform / SRE": "Approve infrastructure and configuration changes, and confirm monitoring and rollback are ready.",
  "API owner": "Approve changes to APIs and integration contracts that partners, apps or other services rely on.",
  "Change Advisory Board": "Make the final call on high-risk releases, with the full risk assessment and evidence in front of you.",
};

export interface WelcomeInput {
  name: string | null;
  email: string;
  roles: string[];
  admin: boolean;
  workspace: string; // organisation / workspace owner's name
  addedBy: string;
  signInUrl: string;
  appUrl: string;
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const list = (xs: string[]) => (xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}`);

export function roleSummary(roles: string[], admin: boolean): string {
  const r = roles.length ? list(roles) : "team member";
  return admin ? `${r} (workspace admin)` : r;
}

export function welcomeEmail(i: WelcomeInput): { subject: string; html: string; text: string } {
  const first = (i.name ?? "").trim().split(/\s+/)[0] || "there";
  const roleLine = roleSummary(i.roles, i.admin);
  const subject = `You've been added to Release Steward as ${roleLine}`;
  const duties = i.roles.map((r) => ({ role: r, duty: ROLE_DUTIES[r] ?? "Review and approve changes in your area." }));
  const adminLine = i.admin ? "As a workspace admin you can also connect repositories, change release policies and manage the team." : "";
  const noRoles = !i.roles.length ? "You don't hold an approval role yet, so you can see every release, its risk and its evidence; an admin can give you a role later." : "";

  const text = [
    `Hi ${first},`,
    "",
    `${i.addedBy} added you to ${i.workspace} on Release Steward. Your role: ${roleLine}.`,
    "",
    ...duties.map((d) => `- ${d.role}: ${d.duty}`),
    ...(noRoles ? [noRoles] : []),
    ...(adminLine ? ["", adminLine] : []),
    "",
    "What is Release Steward?",
    "Release Steward scores the risk of every pull request and release before it reaches production, explains each score in plain English, checks it against your organisation's release policies, collects the approvals it needs and keeps an audit-ready record of every decision.",
    "",
    `Sign in with your Microsoft work account (${i.email}): ${i.signInUrl}`,
    "",
    "When a change needs your approval, it appears under Approvals and in the notification bell.",
  ].join("\n");

  const row = (d: { role: string; duty: string }) =>
    `<tr><td style="padding:10px 14px;border-top:1px solid #e2e8f0;vertical-align:top;width:34%;font:600 14px/1.4 Segoe UI,Arial,sans-serif;color:#0f172a">${esc(d.role)}</td><td style="padding:10px 14px;border-top:1px solid #e2e8f0;font:14px/1.5 Segoe UI,Arial,sans-serif;color:#334155">${esc(d.duty)}</td></tr>`;

  const html = `<!doctype html><html><body style="margin:0;background:#f1f5f9;padding:24px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#ffffff;border-radius:10px;overflow:hidden;border:1px solid #e2e8f0">
<tr><td style="background:#0b1f3a;padding:18px 24px;font:600 18px Segoe UI,Arial,sans-serif;color:#ffffff">Release Steward <span style="font-weight:400;color:#8ae5dc;font-size:13px">&nbsp;Know the risk before you release</span></td></tr>
<tr><td style="padding:24px 24px 8px;font:15px/1.6 Segoe UI,Arial,sans-serif;color:#0f172a">
<p style="margin:0 0 12px">Hi ${esc(first)},</p>
<p style="margin:0 0 12px"><strong>${esc(i.addedBy)}</strong> added you to <strong>${esc(i.workspace)}</strong> on Release Steward.</p>
<p style="margin:0 0 4px;font-size:13px;color:#64748b;text-transform:uppercase;letter-spacing:.04em">Your role</p>
<p style="margin:0 0 12px;font-size:18px;font-weight:600;color:#0060c7">${esc(roleLine)}</p>
</td></tr>
${duties.length ? `<tr><td style="padding:0 24px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:1px solid #e2e8f0;border-radius:8px;border-collapse:separate">${duties.map(row).join("").replace("border-top:1px solid #e2e8f0;", "").replace("border-top:1px solid #e2e8f0;", "")}</table></td></tr>` : ""}
<tr><td style="padding:12px 24px 0;font:14px/1.6 Segoe UI,Arial,sans-serif;color:#334155">${noRoles ? `<p style="margin:0 0 10px">${esc(noRoles)}</p>` : ""}${adminLine ? `<p style="margin:0 0 10px">${esc(adminLine)}</p>` : ""}</td></tr>
<tr><td style="padding:12px 24px 0;font:14px/1.6 Segoe UI,Arial,sans-serif;color:#334155">
<p style="margin:0 0 6px;font-weight:600;color:#0f172a">What is Release Steward?</p>
<p style="margin:0 0 10px">Release Steward scores the risk of every pull request and release before it reaches production, explains each score in plain English, checks it against your organisation's release policies, collects the approvals it needs and keeps an audit-ready record of every decision.</p>
<p style="margin:0 0 10px">When a change needs your approval, it appears under <strong>Approvals</strong> and in the notification bell.</p>
</td></tr>
<tr><td style="padding:12px 24px 24px">
<a href="${esc(i.signInUrl)}" style="display:inline-block;background:#0060c7;color:#ffffff;text-decoration:none;font:600 14px Segoe UI,Arial,sans-serif;padding:11px 18px;border-radius:6px">Sign in with Microsoft</a>
<p style="margin:12px 0 0;font:12px/1.5 Segoe UI,Arial,sans-serif;color:#64748b">Use your work account, ${esc(i.email)}. Release Steward checks it against your organisation's Microsoft Entra directory.<br>${esc(i.appUrl)}</p>
</td></tr>
</table>
<p style="font:11px/1.5 Segoe UI,Arial,sans-serif;color:#94a3b8;margin:12px 0 0">You received this because an administrator added you to a Release Steward workspace. If you weren't expecting it, contact ${esc(i.addedBy)}.</p>
</td></tr></table></body></html>`;
  return { subject, html, text };
}
