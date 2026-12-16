/**
 * Security headers sent with every response (next.config.ts). Pure, so tests can check them.
 *
 * The content security policy only allows this site, GitHub avatars and Stripe.js (the payment
 * form on the Organisation page: js.stripe.com for the script and its frames, hooks.stripe.com for
 * 3D Secure, api.stripe.com for its calls; see https://docs.stripe.com/security/guide). Scripts still allow
 * 'unsafe-inline' because Next.js inlines its bootstrap scripts; moving to per-request nonces
 * would remove that, at the cost of rendering every page dynamically.
 */
export function contentSecurityPolicy(dev: boolean): string {
  return [
    "default-src 'self'",
    `script-src 'self' 'unsafe-inline'${dev ? " 'unsafe-eval'" : ""} https://js.stripe.com https://*.js.stripe.com`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https://avatars.githubusercontent.com https://*.stripe.com",
    "font-src 'self' data:",
    `connect-src 'self'${dev ? " ws: wss:" : ""} https://api.stripe.com`,
    "frame-src https://js.stripe.com https://*.js.stripe.com https://hooks.stripe.com",
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "object-src 'none'",
    "form-action 'self' https://github.com https://login.microsoftonline.com",
  ].join("; ");
}

export function securityHeaders(dev: boolean): { key: string; value: string }[] {
  return [
    { key: "Content-Security-Policy", value: contentSecurityPolicy(dev) },
    // Browsers only honour this over HTTPS (the public URL), so it is harmless on localhost.
    { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
    { key: "X-Content-Type-Options", value: "nosniff" },
    { key: "X-Frame-Options", value: "DENY" },
    { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
    { key: "Permissions-Policy", value: 'camera=(), microphone=(), geolocation=(), payment=(self "https://js.stripe.com"), usb=(), interest-cohort=()' },
    { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  ];
}
