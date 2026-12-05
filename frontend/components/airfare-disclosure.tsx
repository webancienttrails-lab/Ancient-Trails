import { AIRFARE_NOTE } from "@/lib/airfare";
export function AirfareDisclosure({ excluded, amount = 0, addedAt, includedInTotal = false }: { excluded?: boolean; amount?: number; addedAt?: string | null; includedInTotal?: boolean }) {
  if (!excluded && !amount) return null;
  const pending = !addedAt && amount === 0;
  return <div className="my-3 rounded-md border border-primary/20 p-3 text-sm">
    <p className="font-semibold">{includedInTotal ? "Flight / Train Charges (Included in Total)" : "+ Flight / Train Charges (Additional)"}</p>
    <p>{pending ? "Flight / Train Charges: To Be Added" : "Flight / Train Charges: " + new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" }).format(amount)}</p>
    {includedInTotal && !pending ? <p className="mt-2 text-xs leading-relaxed">This Flight / Train Charges is already included in the booking total and is not added again.</p> : null}
    {pending ? <p className="mt-2 text-xs leading-relaxed">{AIRFARE_NOTE}</p> : null}
  </div>;
}
