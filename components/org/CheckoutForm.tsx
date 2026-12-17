"use client";

import { useEffect, useRef, useState } from "react";
import { Button, Card, CardHeader } from "../ui/primitives";

/**
 * Stripe's embedded payment form (Checkout Studio, ui_mode "form"). Stripe.js is loaded from
 * js.stripe.com, never bundled (PCI), and the card details stay inside Stripe's frame. When the
 * payment goes through, Stripe sends the browser to the session's return_url
 * (/organisation?billing=success); the plan itself changes from the webhook.
 */

const STRIPE_JS = "https://js.stripe.com/dahlia/stripe.js";

/** Set up in Checkout Studio. */
const APPEARANCE = {
  theme: "stripe",
  labels: "auto",
  inputs: "spaced",
  variables: {
    borderRadius: "4px",
    colorBackground: "#ffffff",
    colorDanger: "#df1b41",
    colorPrimary: "#0570de",
    colorSuccess: "#00c853",
    colorText: "#30313d",
    fontFamily: "default",
    fontSizeBase: "16px",
    spacingUnit: "4px",
  },
};

/* The parts of Stripe.js used here (it has no types without the npm package). */
interface StripeForm {
  mount(selector: string | HTMLElement): void;
  unmount?(): void;
  destroy?(): void;
  on(event: "confirm", handler: (event: unknown) => void): void;
}
interface StripeCheckout {
  createForm(options: { layout: "expanded" }): StripeForm;
  loadActions(): Promise<{ type: "success"; actions: { confirm(o: { formConfirmEvent: unknown }): Promise<{ type: string; error?: { message?: string } }> } } | { type: "error"; error?: { message?: string } }>;
}
interface StripeJs {
  initCheckoutFormSdk(o: { clientSecret: Promise<string> | string; appearance: unknown }): StripeCheckout;
}
declare global {
  interface Window {
    Stripe?: (publishableKey: string) => StripeJs;
  }
}

let loading: Promise<void> | null = null;
function loadStripeJs(): Promise<void> {
  if (window.Stripe) return Promise.resolve();
  loading ??= new Promise<void>((resolve, reject) => {
    const s = document.createElement("script");
    s.src = STRIPE_JS;
    s.async = true;
    s.onload = () => resolve();
    s.onerror = () => {
      loading = null;
      reject(new Error("Stripe.js didn't load"));
    };
    document.head.appendChild(s);
  });
  return loading;
}

export function CheckoutForm({ clientSecret, publishableKey, planName, onClose }: { clientSecret: string; publishableKey: string; planName: string; onClose: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let cancelled = false;
    let form: StripeForm | null = null;
    (async () => {
      try {
        await loadStripeJs();
        if (cancelled || !box.current || !window.Stripe) return;
        const checkout = window.Stripe(publishableKey).initCheckoutFormSdk({ clientSecret: Promise.resolve(clientSecret), appearance: APPEARANCE });
        form = checkout.createForm({ layout: "expanded" });
        form.mount(box.current);
        const loaded = await checkout.loadActions();
        if (cancelled) return;
        if (loaded.type !== "success") return setError(loaded.error?.message ?? "The payment form couldn't load. Try again in a moment.");
        setReady(true);
        form.on("confirm", async (event) => {
          setError(null);
          try {
            const r = await loaded.actions.confirm({ formConfirmEvent: event });
            if (r?.type === "error") setError(r.error?.message ?? "The payment didn't go through.");
          } catch (e) {
            console.error("Payment confirmation error:", e);
            setError("The payment didn't go through. Try again in a moment.");
          }
        });
      } catch {
        if (!cancelled) setError("The payment form couldn't load. Check your connection and try again.");
      }
    })();
    return () => {
      cancelled = true;
      form?.destroy?.() ?? form?.unmount?.();
    };
  }, [clientSecret, publishableKey]);

  return (
    <Card>
      <CardHeader icon="shield" title={`Pay for ${planName}`} description="Card details go straight to Stripe; Release Steward never sees them. Your plan changes as soon as the payment goes through." action={<Button variant="secondary" onClick={onClose}>Cancel</Button>} />
      <div className="px-5 pb-5">
        {!ready && !error && <p className="text-[12.5px] text-slate-500">Loading the payment form…</p>}
        <div ref={box} id="checkout-form" />
        {error && <p role="alert" className="mt-3 text-[12.5px] text-rose-700">{error}</p>}
      </div>
    </Card>
  );
}
