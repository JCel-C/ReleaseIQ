import type { LegalConfig } from "@/lib/legal";

/**
 * The legal documents, written once and filled in from LegalConfig (lib/legal.ts).
 * Body blocks: a paragraph, or a list ("- " items). Inline **bold** and [links](/path) are rendered
 * by components/legal/LegalDoc.tsx. Keep the wording plain; have counsel review before relying on it.
 */
export type Block = string | string[];
export interface Section {
  id: string;
  heading: string;
  body: Block[];
}
export interface LegalDocument {
  slug: "terms" | "privacy" | "dpa" | "subprocessors" | "security";
  title: string;
  summary: string;
  sections: Section[];
}

const contact = (c: LegalConfig) => (c.email ? `[${c.email}](mailto:${c.email})` : "the **Request a demo** form on our home page");
const law = (c: LegalConfig) => c.governingLaw ?? `the country in which ${c.company} is registered`;
const who = (c: LegalConfig) => `${c.company}${c.details ? ` (${c.details})` : ""}`;

export interface SubProcessor {
  name: string;
  purpose: string;
  data: string;
  location: string;
}

export function subProcessors(c: LegalConfig): SubProcessor[] {
  return [
    { name: "Cloudflare, Inc.", purpose: "Secure network edge: TLS encryption in transit, the tunnel to our servers, protection against attacks", data: "All traffic to and from Release Steward passes through it encrypted; nothing is stored", location: "Global network" },
    { name: "Stripe, Inc. (and Stripe Payments Europe)", purpose: "Subscription billing and payment processing", data: "Billing contact name and email, organisation name, payment details (held by Stripe; Release Steward never sees card numbers)", location: "United States, European Union" },
    { name: "Anthropic, PBC", purpose: "AI analysis (only for organisations that turn it on): Claude writes release briefs and answers questions about a change", data: "The record of the change asked about: titles and descriptions of pull requests, work items and pipeline runs, risk factors, policy results, approvals and usernames; no source code. Not used to train models", location: "United States" },
    { name: "Hosting", purpose: "Runs the Release Steward application and stores its database and encrypted backups", data: "All customer data", location: c.hosting },
  ];
}

export function legalDocuments(c: LegalConfig): LegalDocument[] {
  return [
    {
      slug: "terms",
      title: "Terms of Service",
      summary: `The agreement between your organisation and ${c.company} for using Release Steward.`,
      sections: [
        { id: "agreement", heading: "1. The agreement", body: [
          `These Terms of Service ("Terms") are an agreement between ${who(c)} ("Release Steward", "we") and the organisation that signs up for Release Steward ("you", "the Customer"). The person who creates the organisation confirms they are authorised to accept these Terms on its behalf.`,
          "The [Privacy Policy](/legal/privacy) and the [Data Processing Agreement](/legal/dpa) form part of these Terms. If you have a separately signed agreement with us, that agreement takes precedence where it differs.",
        ] },
        { id: "service", heading: "2. The service", body: [
          "Release Steward assesses the risk of software changes and releases, checks them against your policies, collects approvals and produces audit documents. It connects to tools you choose, such as GitHub, Microsoft Entra ID, Jira, Azure DevOps and CI/CD systems, using credentials you provide.",
          "We may improve and change the service. We won't remove a core capability you pay for without telling you at least 30 days before.",
        ] },
        { id: "accounts", heading: "3. Accounts and security", body: [
          "Everyone signs in with GitHub or Microsoft and confirms each login with multi-factor authentication. You are responsible for who you add to your organisation, for the roles you give them, and for what they do in Release Steward.",
          `Tell us straight away at ${contact(c)} if you suspect unauthorised access to your organisation.`,
        ] },
        { id: "plans", heading: "4. Trials, plans and payment", body: [
          "New organisations get a free 14-day trial. When it ends, your organisation becomes read-only until you choose a plan: you can still see everything, and your data is kept.",
          [
            "Paid plans are billed in advance, monthly or yearly, through our payment provider Stripe, and renew automatically until cancelled.",
            "You can cancel at any time from the Organisation page. Cancellation takes effect at the end of the period you've paid for; we don't refund part periods unless the law requires it.",
            "Prices exclude taxes such as VAT, which are added where they apply.",
            "If a payment fails we'll tell you and retry. If it still hasn't been paid 14 days later, we may make your organisation read-only until it is.",
            "We'll give you at least 30 days' notice of a price change, which applies from your next renewal.",
          ],
        ] },
        { id: "data", heading: "5. Your data", body: [
          "You own your data: what Release Steward imports from your tools and what your people enter. You give us the right to process it only to provide, secure and support the service for you, as described in the [Data Processing Agreement](/legal/dpa). We don't sell your data, and we don't use it to train AI models.",
          "Release Steward reads pull requests, commits, releases, work items and pipeline runs. It doesn't store your source code, apart from dependency manifest files (such as package.json) and your .releasesteward.yml, which it uses for the dependency map.",
        ] },
        { id: "acceptable-use", heading: "6. Acceptable use", body: [
          "Don't use Release Steward to break the law or anyone's rights; to attack, probe or overload the service or other customers; to get around plan limits or security controls; or to resell it without our written agreement. We may suspend access that puts the service or other customers at risk, and will tell you why.",
        ] },
        { id: "decision-support", heading: "7. Release Steward supports your decisions; it doesn't make them", body: [
          "Risk scores, recommendations, policy results and generated documents help your people decide. They depend on the data your tools provide and can be incomplete or wrong. You remain responsible for your release decisions, your change management and your regulatory obligations.",
        ] },
        { id: "third-parties", heading: "8. Your connected tools", body: [
          "Connected tools are provided by their own vendors under their own terms. We aren't responsible for their availability or for what they do with your data. You can disconnect them at any time.",
        ] },
        { id: "availability", heading: "9. Availability and support", body: [
          "We work to keep Release Steward available and to fix problems quickly, with monitoring, alerts and daily encrypted backups. Unless a signed agreement includes a service level, the service is provided without a guaranteed uptime. Support is by email, during business days.",
        ] },
        { id: "confidentiality", heading: "10. Confidentiality", body: [
          "Each of us keeps the other's confidential information confidential, uses it only for this agreement, and protects it at least as well as our own. This doesn't cover information that is public, already known, independently developed or that the law requires us to disclose (after notifying the other party where we're allowed to).",
        ] },
        { id: "ip", heading: "11. Intellectual property", body: [
          "Release Steward, including its software, scoring methods and documents, belongs to us. You may use it for your internal business purposes while your subscription is active. If you send us feedback, we may use it without obligation to you.",
        ] },
        { id: "warranties", heading: "12. Warranties", body: [
          "We'll provide the service with reasonable skill and care. Beyond that, and to the extent the law allows, the service is provided \"as is\", without other warranties, including fitness for a particular purpose.",
        ] },
        { id: "liability", heading: "13. Limitation of liability", body: [
          "To the extent the law allows, neither of us is liable for indirect or consequential loss, or for lost profits, revenue or data that could have been restored from backups. Each party's total liability under these Terms is limited to the fees you paid in the 12 months before the claim. These limits don't apply to liability that can't be limited by law, to fraud, or to your payment obligations.",
        ] },
        { id: "termination", heading: "14. Ending the agreement", body: [
          "You can stop using Release Steward and cancel at any time. We may end the agreement with 30 days' notice, or straight away if the other party materially breaches it and doesn't fix that within 14 days of notice.",
          "Admins can download all of your organisation's data at any time from the Organisation page, and the owner can delete the organisation there: it becomes read-only and is deleted 14 days later unless an admin cancels. After the agreement ends you can ask for an export of your data within 30 days. We then delete your organisation's data; copies in encrypted backups roll off within the backup retention period (at most 40 days).",
        ] },
        { id: "changes", heading: "15. Changes to these Terms", body: [
          "We'll tell you at least 30 days before a material change takes effect, and your organisation's owner will be asked to accept the new version in the app. If you don't agree, you can cancel before it takes effect.",
        ] },
        { id: "law", heading: "16. Governing law", body: [
          `These Terms are governed by the laws of ${law(c)}, and its courts have jurisdiction, unless the law of your country gives you rights that can't be excluded.`,
        ] },
        { id: "contact", heading: "17. Contact", body: [`Questions about these Terms: ${contact(c)}.`] },
      ],
    },
    {
      slug: "privacy",
      title: "Privacy Policy",
      summary: "What personal information Release Steward collects, why, how long we keep it, and your rights.",
      sections: [
        { id: "who", heading: "Who we are", body: [
          `Release Steward is provided by ${who(c)}. For information about our customers' people that we process for them (from their repositories and tools), the customer is in charge (the "controller" or "responsible party") and we act on their instructions under our [Data Processing Agreement](/legal/dpa). For our own website, sign-up, billing and support, we are in charge.`,
          "We follow applicable data protection laws, including the EU and UK GDPR and South Africa's Protection of Personal Information Act (POPIA).",
        ] },
        { id: "collect", heading: "What we collect", body: [
          [
            "**Account details:** name, username, email address and profile picture from GitHub or Microsoft when you sign in, and your role in your organisation.",
            "**Security details:** your authenticator app's secret (encrypted), one-time recovery codes (stored only as hashes), session records, and the time and method of each login.",
            "**Activity:** a tamper-evident audit log of actions such as approvals, policy changes and logins, as part of the service's purpose.",
            "**Data from your organisation's tools:** pull request and commit titles, descriptions and messages, author names, usernames and email addresses, release notes, work item titles with their sprints and fix versions, pipeline runs, and test results your pipelines upload (counts, coverage and the names of failing tests).",
            "**Demo requests:** the name, work email, company, role and message you send us.",
            "**Billing:** billing contact and subscription details. Card details go straight to Stripe and never reach us.",
            "**Technical data:** your IP address, held briefly in memory to protect logins from abuse; error reports, with tokens and email addresses removed before they are stored.",
          ],
        ] },
        { id: "use", heading: "How we use it, and why we're allowed to", body: [
          [
            "**To provide the service** you or your organisation signed up for (performance of a contract).",
            "**To keep it secure:** multi-factor authentication, rate limits, audit logs and monitoring (our legitimate interest in security, and your organisation's).",
            "**To bill** and keep financial records (contract and legal obligation).",
            "**For AI analysis, if your organisation turns it on:** the record of the release or pull request someone asks about is sent to Anthropic, whose Claude models write the brief or answer (performance of a contract, on your organisation's instructions). Release Steward keeps the result with your organisation's data.",
            "**To answer demo requests** and support questions (legitimate interest, or your request).",
            "**To meet legal obligations** and defend legal claims.",
          ],
          "We don't sell personal information, we don't use it for advertising, and we don't use customer data to train AI models.",
        ] },
        { id: "sharing", heading: "Who we share it with", body: [
          "We share it only with the service providers that help us run Release Steward (listed on our [sub-processors](/legal/subprocessors) page, under contracts that protect it), with the tools your organisation connects (on its instructions), and with authorities when the law requires it.",
          "Demo requests and the emails we exchange with you are handled in our Microsoft 365 email.",
        ] },
        { id: "transfers", heading: "International transfers", body: [
          "Some providers process data in other countries. Where the law requires it, we use recognised safeguards such as the EU Standard Contractual Clauses, or rely on adequacy decisions or the protections POPIA requires.",
        ] },
        { id: "retention", heading: "How long we keep it", body: [
          [
            "Account and organisation data: while the organisation is active, then deleted within 30 days of it ending, or 14 days after the owner deletes the organisation in the app.",
            "Audit log: for the life of the organisation. It is tamper-evident by design, so entries are never edited.",
            "Encrypted backups: the newest 14 on the server (two weeks with daily backups); an encrypted off-site copy in the same country for 30 days, then deleted (at most 40 days in all, including a short recovery window).",
            "Error reports: deleted 90 days after the error was last seen.",
            "Billing records: as long as tax law requires (typically 5 to 7 years).",
            "Demo requests: until they've been followed up and are no longer needed.",
          ],
        ] },
        { id: "security", heading: "How we protect it", body: [
          "Encryption in transit and for stored credentials and backups, multi-factor authentication for everyone, organisation-level data separation, and more. See our [Security](/legal/security) page.",
        ] },
        { id: "rights", heading: "Your rights", body: [
          `You can ask to access, correct or delete your personal information, to object to or restrict how we use it, and for a copy to take elsewhere. If your organisation's data includes you (for example, as a commit author), we'll pass your request to the organisation and help them answer it. Contact ${contact(c)}; we answer within 30 days.`,
          "You can also complain to a data protection authority, such as the Information Regulator in South Africa, the ICO in the UK, or the supervisory authority in your EU country.",
        ] },
        { id: "cookies", heading: "Cookies", body: [
          "Release Steward only uses cookies it needs to work, so there is no cookie banner:",
          [
            "**riq_session:** keeps you logged in. It ends when you close the browser, and after 30 minutes without activity.",
            "**riq_oauth_state, riq_ms_state:** protect sign-in with GitHub or Microsoft (10 minutes).",
            "**riq_gh_install:** protects adding the Release Steward GitHub App to your GitHub organisation (10 minutes).",
            "**riq_repos:** remembers which repositories you chose to view.",
          ],
          "There are no analytics, advertising or third-party tracking cookies.",
        ] },
        { id: "children", heading: "Children", body: ["Release Steward is a business service and isn't meant for children."] },
        { id: "changes", heading: "Changes", body: ["We'll update this policy when our practices change and show the date at the top. If a change matters, we'll tell organisation owners in the app."] },
        { id: "contact", heading: "Contact", body: [`Privacy questions and requests: ${contact(c)}.`] },
      ],
    },
    {
      slug: "dpa",
      title: "Data Processing Agreement",
      summary: "How Release Steward processes personal information on your organisation's behalf (GDPR Article 28, POPIA section 21).",
      sections: [
        { id: "parties", heading: "1. Parties and roles", body: [
          `This Data Processing Agreement ("DPA") forms part of the [Terms of Service](/legal/terms) between the Customer (controller / responsible party) and ${who(c)} (processor / operator). It applies when we process personal information for the Customer while providing Release Steward.`,
        ] },
        { id: "processing", heading: "2. Details of the processing", body: [
          [
            "**Subject matter and purpose:** providing Release Steward: assessing changes and releases, policy checks, approvals, audit trails and documents.",
            "**Duration:** for the term of the Terms, then until deletion as set out in section 10.",
            "**Nature:** collecting from connected tools the Customer authorises, storing, analysing, displaying, and deleting.",
            "**Data subjects:** the Customer's employees and contractors who use Release Steward, and people who contribute to the Customer's repositories and tools.",
            "**Personal information:** names, usernames, email addresses and profile pictures; content of pull requests, commits, releases and work items as the tools provide it; approval and audit records; login and security records.",
            "**Special categories:** none expected. The Customer shouldn't send them.",
          ],
        ] },
        { id: "instructions", heading: "3. Processing on instructions", body: [
          "We process personal information only on the Customer's documented instructions (these Terms, this DPA and the Customer's use and settings of the service), unless the law requires otherwise, in which case we tell the Customer first where allowed. We tell the Customer if we believe an instruction breaks data protection law.",
        ] },
        { id: "confidentiality", heading: "4. Confidentiality", body: ["Everyone authorised to process the personal information is bound by confidentiality."] },
        { id: "security", heading: "5. Security", body: ["We maintain the technical and organisational measures in Annex 2 and on our [Security](/legal/security) page, and improve them over time without lowering overall protection."] },
        { id: "subprocessors", heading: "6. Sub-processors", body: [
          "The Customer authorises the sub-processors on our [sub-processors](/legal/subprocessors) page. We tell the Customer at least 30 days before adding or replacing one; the Customer may object on reasonable data protection grounds, and if we can't address the objection, may end the affected service. We impose data protection terms on each sub-processor that are no less protective than this DPA, and remain responsible for them.",
        ] },
        { id: "assistance", heading: "7. Helping the Customer", body: [
          "Taking into account the nature of the processing, we help the Customer respond to data subjects' requests, and with security, breach notifications, data protection impact assessments and consultations with regulators.",
        ] },
        { id: "breach", heading: "8. Personal information breaches", body: [
          "We notify the Customer without undue delay, and in any case within 48 hours of becoming aware of a breach affecting the Customer's personal information. We say what happened, what data and people are affected, and what we're doing about it, and keep the Customer updated.",
        ] },
        { id: "transfers", heading: "9. International transfers", body: [
          "Where personal information is transferred to a country without an adequacy decision, we rely on appropriate safeguards, such as the EU Standard Contractual Clauses (and the UK Addendum), or the conditions of POPIA section 72.",
        ] },
        { id: "deletion", heading: "10. Return and deletion", body: [
          "The Customer can export all its data at any time (Organisation page) and its owner can delete the organisation, which happens 14 days later unless cancelled. When the Terms end, the Customer can export its data for 30 days. We then delete it, unless the law requires us to keep it. Encrypted backups are deleted within the backup retention period (at most 40 days).",
        ] },
        { id: "audits", heading: "11. Audits", body: [
          "We make available the information needed to show we comply with this DPA, including security documentation and answers to reasonable security questionnaires. The Customer (or an independent auditor bound by confidentiality) may audit our compliance once a year with 30 days' notice, at its own cost, in a way that doesn't disrupt the service or other customers.",
        ] },
        { id: "liability", heading: "12. Liability and precedence", body: ["The liability terms in the Terms of Service apply. Where this DPA and the Terms differ on data protection, this DPA takes precedence."] },
        { id: "annex-2", heading: "Annex 2: Technical and organisational measures", body: [
          [
            "Encryption in transit (TLS through Cloudflare); stored credentials encrypted with AES-256-GCM; backups encrypted with AES-256-GCM.",
            "Multi-factor authentication for every user; sessions end after 30 minutes idle and 12 hours at most; accounts pause after repeated wrong codes; per-IP rate limits on sign-in.",
            "Role-based access within each organisation; organisations' data separated in every query.",
            "Tamper-evident, hash-chained audit log of significant actions, which is never edited. When an organisation is deleted, its entries are removed and only their hash links are kept (sealed), so the log still verifies.",
            "Daily encrypted backups, checked before they are kept, and a tested restore procedure.",
            "Monitoring of availability, backups, integrations and errors, with alerts; error reports scrubbed of credentials and email addresses.",
            "Security headers (content security policy, HSTS, no framing) and least-privilege access to connected tools.",
            "Secure development: every change reviewed through pull requests with automated tests, secret scanning, dependency audits and static security analysis; dependencies updated automatically; vulnerabilities fixed within set targets.",
            "Access to production limited to named people with multi-factor authentication, reviewed quarterly and removed the same day someone leaves; a written incident response plan.",
          ],
        ] },
      ],
    },
    {
      slug: "subprocessors",
      title: "Sub-processors",
      summary: "The service providers that process customer data for Release Steward.",
      sections: [
        { id: "intro", heading: "About this list", body: [
          `${c.company} uses the sub-processors below to provide Release Steward. Each is bound by data protection terms at least as protective as our [Data Processing Agreement](/legal/dpa). We give customers at least 30 days' notice before adding or replacing one.`,
        ] },
        { id: "tools", heading: "Tools you connect are not sub-processors", body: [
          "GitHub, Microsoft Entra ID and Microsoft 365, Jira, Azure DevOps, CI/CD systems and alert channels are connected by your organisation, with your credentials, and process data under your own agreements with those vendors. Release Steward's welcome emails are sent through your own Microsoft 365 tenant.",
        ] },
      ],
    },
    {
      slug: "security",
      title: "Security",
      summary: "How Release Steward protects your organisation's data, and how to report a vulnerability.",
      sections: [
        { id: "identity", heading: "Identity and access", body: [[
          "Sign-in with GitHub or Microsoft Entra ID; no Release Steward passwords to steal.",
          "Multi-factor authentication for everyone on every login (Microsoft MFA or an authenticator app), with one-time recovery codes stored only as hashes.",
          "Sessions end when the browser closes, after 30 minutes idle and after 12 hours at most.",
          "Five wrong codes end a login attempt; ten in 15 minutes pause the account. Per-IP rate limits protect sign-in and public forms.",
          "Roles per organisation; only admins can change repositories, policies and the team.",
        ]] },
        { id: "data", heading: "Data protection", body: [[
          "Each organisation's data is separated in every query.",
          "TLS encryption in transit; tokens and secrets for connected tools encrypted at rest with AES-256-GCM and never shown again.",
          "Least-privilege access to your tools. On GitHub, your organisation installs the Release Steward GitHub App on the repositories it chooses, with read-only permissions and tokens that expire after an hour; you can remove it from GitHub at any time. The one thing it can do on GitHub is answer a deployment that waits for Release Steward (approve or reject it), and only where you add Release Steward to an environment's protection rules and turn deployment protection on. Release Steward doesn't store your source code, apart from dependency manifests and .releasesteward.yml.",
          "No analytics or advertising trackers; error reports are scrubbed of credentials and email addresses.",
          "CI upload tokens can only send test results; they can't read anything, are stored only as a hash, and can be revoked at any time.",
          "AI analysis is off until an admin turns it on. It sends only the record of the change being asked about (no source code) to Anthropic, which doesn't train on it; every request is in the audit log, and AI never changes a risk score, decision or approval.",
        ]] },
        { id: "integrity", heading: "Audit and integrity", body: [[
          "Every significant action (approvals, policy changes, logins, team changes) is written to a hash-chained audit log that shows any tampering.",
          "Approvals are bound to the exact assessment (by its input hash), so a changed release needs a new approval.",
          "Evidence packs include a SHA-256 manifest.",
        ]] },
        { id: "resilience", heading: "Resilience", body: [[
          "Daily encrypted backups, each checked for integrity and audit-chain consistency before it's kept, with a tested restore procedure.",
          "Continuous monitoring of availability, backups, integrations and error rates, with alerts to the operations team and an external heartbeat.",
        ]] },
        { id: "appsec", heading: "Application security", body: [[
          "Strict security headers: content security policy, HSTS, no framing, nosniff.",
          "Signed GitHub webhooks; unsigned requests are rejected.",
          "Every change by pull request with automated type checking, tests, builds, secret scanning, dependency audits and static security analysis (CodeQL), and Release Steward's own risk review on its own pull requests.",
          "Dependencies, build actions and the container image kept up to date automatically; known vulnerabilities fixed within set targets (critical within 2 days).",
          "A written incident response plan; we tell affected customers within 48 hours of a breach affecting their personal information.",
        ]] },
        { id: "disclosure", heading: "Report a vulnerability", body: [
          c.securityEmail
            ? `Email [${c.securityEmail}](mailto:${c.securityEmail}) with the details and how to reproduce it. We acknowledge reports within 2 business days, keep you updated, and won't take action against good-faith research that avoids privacy violations, data destruction and service disruption. Our [security.txt](/.well-known/security.txt) has the same details.`
            : "Please report vulnerabilities through the **Request a demo** form on our home page, marked \"Security\". We acknowledge reports within 2 business days.",
        ] },
      ],
    },
  ];
}

export function legalDocument(c: LegalConfig, slug: string): LegalDocument | undefined {
  return legalDocuments(c).find((d) => d.slug === slug);
}
