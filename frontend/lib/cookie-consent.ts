export const COOKIE_CONSENT_KEY = "ancient-trails:cookie-consent";
export const COOKIE_CONSENT_EVENT = "ancient-trails:cookie-consent-change";

export type CookiePreferences = {
  essential: true;
  analytics: boolean;
  marketing: boolean;
};

export type CookieConsent = CookiePreferences & { version: 1 };

export function parseCookieConsent(value: string | null | undefined): CookieConsent | null {
  if (!value) return null;
  try {
    const consent = JSON.parse(value);
    if (consent?.version !== 1 || consent.essential !== true ||
      typeof consent.analytics !== "boolean" || typeof consent.marketing !== "boolean") return null;
    return { version: 1, essential: true, analytics: consent.analytics, marketing: consent.marketing };
  } catch {
    return null;
  }
}

// Retain the choice for this visit if browser storage is unavailable.
let sessionConsent: string | null = null;

export function readCookieConsent(): string | null {
  try {
    return sessionConsent ?? window.localStorage.getItem(COOKIE_CONSENT_KEY);
  } catch {
    return sessionConsent;
  }
}

export function saveCookieConsent(preferences: CookiePreferences) {
  sessionConsent = JSON.stringify({
    version: 1, essential: true, analytics: preferences.analytics, marketing: preferences.marketing,
  });
  try {
    window.localStorage.setItem(COOKIE_CONSENT_KEY, sessionConsent);
  } catch { /* The current visit still respects the user's choice. */ }
  window.dispatchEvent(new Event(COOKIE_CONSENT_EVENT));
}

export function subscribeCookieConsent(onChange: () => void) {
  const onStorage = (event: StorageEvent) => {
    if (event.key === COOKIE_CONSENT_KEY || event.key === null) {
      sessionConsent = null;
      onChange();
    }
  };
  window.addEventListener("storage", onStorage);
  window.addEventListener(COOKIE_CONSENT_EVENT, onChange);
  return () => {
    window.removeEventListener("storage", onStorage);
    window.removeEventListener(COOKIE_CONSENT_EVENT, onChange);
  };
}
