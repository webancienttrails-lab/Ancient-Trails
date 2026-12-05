"use client";

import { createContext, useContext, type ReactNode } from "react";
import { cn } from "@/lib/utils";

export type BookingStage = 0 | 1 | 2 | 3 | 4;
export type BookingFieldIssue = {
  id: string;
  message: string;
  selector: string;
  travellerId?: string;
  stage?: BookingStage;
};
export function bookingFieldId(travellerId: string, field: string) {
  return `booking-${travellerId}-${field.replace(/\s+/g, "-")}`;
}
export const bookingStages = [
  { stage: 0, label: "Sign in" },
  { stage: 1, label: "Date & travellers" },
  { stage: 2, label: "Occupancy & details" },
  { stage: 4, label: "Review & pay" },
] as const;
type BookingFlow = {
  stage: BookingStage;
  onStageChange: (stage: BookingStage) => void;
  onContinue: () => void;
  onAuthReadyChange: (ready: boolean) => void;
  onExit: () => void;
  errors: BookingFieldIssue[];
  validationAttempt: number;
  onIssueFocus: (issue: BookingFieldIssue) => void;
};
const BookingFlowContext = createContext<BookingFlow | null>(null);

export function BookingFlowProvider({ children, ...value }: BookingFlow & { children: ReactNode }) {
  return <BookingFlowContext.Provider value={value}>{children}</BookingFlowContext.Provider>;
}

export function useBookingFlow() {
  const flow = useContext(BookingFlowContext);
  if (!flow) throw new Error("Booking controls require BookingFlowProvider.");
  return flow;
}

export function useBookingFieldProps() {
  const { errors } = useBookingFlow();
  return (id: string, validationId = id) => {
    const issue = errors.find(error => error.id === id || error.id === validationId);
    return { id, "aria-invalid": Boolean(issue), "aria-describedby": issue ? issue.id + "-error" : undefined };
  };
}

export function BookingErrorSummary() {
  const { errors, validationAttempt, onIssueFocus } = useBookingFlow();
  if (!errors.length) return null;
  return (
    <div key={validationAttempt} id="booking-form-errors" role="alert" aria-live="polite" aria-atomic="true" aria-labelledby="booking-errors-title" tabIndex={-1}
      className="mb-4 rounded-[8px] border border-destructive/30 bg-destructive/5 p-4 font-sans text-[14px] text-destructive outline-none focus:ring-2 focus:ring-destructive/30">
      <h2 id="booking-errors-title" className="font-semibold">Please check the following before continuing</h2>
      <ul className="mt-2 list-disc space-y-1 pl-5">
        {errors.map(issue => <li id={issue.id + "-error"} key={issue.id}>
          <a className="underline underline-offset-2" href={"#" + issue.id} onClick={event => { event.preventDefault(); onIssueFocus(issue); }}>{issue.message}</a>
        </li>)}
      </ul>
    </div>
  );
}

export function BookingProgress() {
  const { stage, onStageChange, onExit } = useBookingFlow();
  const activeIndex = bookingStages.findIndex(item => item.stage === (stage === 3 ? 2 : stage));
  return (
    <nav aria-label="Booking steps">
      <ol className="mb-3 grid grid-cols-4 gap-1">
        {bookingStages.map(({ label, stage: targetStage }, index) => (
          <li key={label}>
            <button
              type="button"
              data-booking-progress-stage={targetStage}
              aria-current={activeIndex === index ? "step" : undefined}
              disabled={index > activeIndex}
              onClick={() => onStageChange(targetStage)}
              className={cn("h-full w-full rounded-[6px] border px-1 py-2 font-sans text-[10px] font-semibold leading-tight disabled:opacity-45 sm:text-[12px]", activeIndex === index ? "border-primary bg-primary/5 text-brand-text" : "border-border text-secondary")}
            >
              <span className="sr-only">{index + 1}</span>{label}
            </button>
          </li>
        ))}
      </ol>
      <div className="mb-3 flex items-center justify-between gap-3 font-sans text-[13px]">
        <span role="status" aria-live="polite">Step {activeIndex + 1} of 4: {bookingStages[activeIndex]?.label}</span>
        {stage > 0
          ? <button type="button" onClick={() => onStageChange(bookingStages[Math.max(0, activeIndex - 1)].stage)} className="font-semibold text-button-outline underline underline-offset-4">Back</button>
          : <button type="button" onClick={onExit} className="font-semibold text-button-outline underline underline-offset-4">View tour</button>}
      </div>
    </nav>
  );
}
