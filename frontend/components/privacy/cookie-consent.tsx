"use client";

import { createContext, useContext, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import Link from "next/link";
import { Cookie, LockKeyhole, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { parseCookieConsent, readCookieConsent, saveCookieConsent, subscribeCookieConsent, type CookieConsent, type CookiePreferences } from "@/lib/cookie-consent";

const ConsentContext = createContext<{
  consent: CookieConsent | null;
  openPreferences: () => void;
} | null>(null);

export function useCookieConsent() {
  const context = useContext(ConsentContext);
  if (!context) throw new Error("useCookieConsent requires CookieConsentProvider");
  return context;
}

/** Optional integrations must initialize here and return a cleanup that stops tracking on revocation. */
export function useOptionalTracking(category: "analytics" | "marketing", initialize: () => () => void) {
  const { consent } = useCookieConsent();
  const allowed = consent?.[category] === true;
  useEffect(() => {
    if (allowed) return initialize();
  }, [allowed, initialize]);
}

const serverSnapshot = () => undefined;

export function CookieConsentProvider({ children }: { children: ReactNode }) {
  const stored = useSyncExternalStore<string | null | undefined>(subscribeCookieConsent, readCookieConsent, serverSnapshot);
  const consent = parseCookieConsent(stored);
  const [reopened, setReopened] = useState(false);
  const returnFocus = useRef<HTMLElement | null>(null);

  function openPreferences() {
    returnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setReopened(true);
  }

  function closePreferences() {
    setReopened(false);
    returnFocus.current?.focus();
    returnFocus.current = null;
  }

  return (
    <ConsentContext.Provider value={{ consent, openPreferences }}>
      {children}
      {stored !== undefined && (reopened || !consent) && (
        <CookieConsentPanel consent={consent} reopened={reopened} onClose={closePreferences} />
      )}
    </ConsentContext.Provider>
  );
}

function CookieConsentPanel({ consent, reopened, onClose }: {
  consent: CookieConsent | null;
  reopened: boolean;
  onClose: () => void;
}) {
  const [managing, setManaging] = useState(reopened);
  const [preferences, setPreferences] = useState<CookiePreferences>(consent ?? { essential: true, analytics: false, marketing: false });
  const heading = useRef<HTMLHeadingElement>(null);
  const manageButton = useRef<HTMLButtonElement>(null);
  const essential = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (reopened) heading.current?.focus();
  }, [reopened]);

  useEffect(() => {
    if (managing && !reopened) essential.current?.focus();
  }, [managing, reopened]);

  function choose(analytics: boolean, marketing: boolean) {
    saveCookieConsent({ essential: true, analytics, marketing });
    onClose();
  }

  return (
    <section
      aria-labelledby="cookie-consent-heading"
      aria-describedby="cookie-consent-description"
      role="dialog"
      aria-modal="false"
      className="cookie-consent-panel fixed z-[120] w-[calc(100%_-_2rem)] max-w-[390px] overflow-y-auto rounded-2xl border border-primary/25 bg-[#fff9f0] p-5 font-sans text-secondary shadow-[0_12px_48px_rgba(63,39,19,0.18)] sm:p-6"
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        if (reopened && consent) onClose();
        else if (managing) { setManaging(false); manageButton.current?.focus(); }
      }}
    >
      <p role="status" className="sr-only">Cookie preferences are available. Your privacy matters.</p>
      <div className="flex items-start gap-3">
        <span className="grid size-10 shrink-0 place-items-center rounded-full bg-primary/10 text-brand-text">
          <Cookie aria-hidden="true" className="size-5" strokeWidth={1.6} />
        </span>
        <div className="min-w-0 flex-1">
          <h2 id="cookie-consent-heading" ref={heading} tabIndex={-1} className="font-heading text-[22px] font-bold leading-tight focus-visible:outline-2 focus-visible:outline-primary">Your Privacy Matters</h2>
          <p id="cookie-consent-description" className="mt-2 text-xs leading-relaxed text-secondary/80">
            We use essential cookies to keep your journey running smoothly. With your permission, optional cookies help us understand visits and personalise marketing. You choose what to share.
          </p>
        </div>
        {reopened && consent && <button type="button" onClick={onClose} aria-label="Close cookie preferences" className="-mr-2 -mt-2 grid size-11 shrink-0 place-items-center rounded-full text-secondary focus-visible:outline-2 focus-visible:outline-primary"><X aria-hidden="true" className="size-4" /></button>}
      </div>

      {managing && (
        <fieldset id="cookie-preference-categories" className="mt-4 space-y-3 border-y border-primary/20 py-4">
          <legend className="sr-only">Cookie categories</legend>
          {([
            { key: "essential", title: "Essential", description: "Required for security, sign-in and bookings. Always enabled." },
            { key: "analytics", title: "Analytics", description: "Help us understand how visitors use our website." },
            { key: "marketing", title: "Marketing", description: "Allow personalised promotions and campaign measurement." },
          ] as const).map(({ key, title, description }) => (
            <label key={key} className="flex min-h-11 cursor-pointer items-center justify-between gap-4 text-xs">
              <span><span className="flex items-center gap-1.5 font-semibold">{title}{key === "essential" && <LockKeyhole aria-hidden="true" className="size-3" />}</span><span id={`cookie-${key}-description`} className="mt-1 block leading-relaxed text-secondary/75">{description}</span></span>
              <input ref={key === "essential" ? essential : undefined} type="checkbox" role="switch" aria-describedby={`cookie-${key}-description`} aria-label={`${title} cookies`} checked={preferences[key]} aria-disabled={key === "essential"} onChange={(event) => {
                const checked = event.target.checked;
                if (key !== "essential") setPreferences(current => ({ ...current, [key]: checked }));
              }} className="size-5 shrink-0 cursor-pointer accent-primary focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-primary aria-disabled:cursor-default" />
            </label>
          ))}
        </fieldset>
      )}

      <div className="mt-4 flex flex-col items-stretch gap-2">
        <Button onClick={() => choose(true, true)} className="cookie-consent-action">Accept All Cookies</Button>
        <Button variant="outline" onClick={() => choose(false, false)} className="cookie-consent-action">Reject Optional Cookies</Button>
        {managing ? (
          <Button variant="outline" onClick={() => choose(preferences.analytics, preferences.marketing)} className="cookie-consent-action">Save Preferences</Button>
        ) : (
          <Button ref={manageButton} variant="ghost" aria-expanded={managing} aria-controls="cookie-preference-categories" onClick={() => setManaging(true)} className="cookie-consent-action">Manage Preferences</Button>
        )}
      </div>
      <p className="mt-3 text-center text-[11px] leading-relaxed text-secondary/75">
        <Link href="/privacy-policy" className="inline-block py-2 underline underline-offset-4 hover:text-brand-text">Privacy Policy</Link>
        <span aria-hidden="true" className="mx-2">·</span>
        <Link href="/cookie-policy" className="inline-block py-2 underline underline-offset-4 hover:text-brand-text">Cookie Policy</Link>
      </p>
    </section>
  );
}
