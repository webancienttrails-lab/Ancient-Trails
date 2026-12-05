import Image from "next/image";

import { RevealOnView } from "./reveal-on-view";

export function AssociatedWithSection() {
  return (
    <section
      aria-labelledby="associated-with-heading"
      className="relative isolate overflow-hidden bg-[#fbf0e8] py-6 sm:py-8"
    >
      <div className="home-wide-frame relative mx-auto flex w-full flex-col items-center justify-center gap-8 px-5 sm:px-8 md:flex-row md:gap-16 lg:gap-24 [@media(min-width:1300px)]:px-12">
        <RevealOnView className="shrink-0 text-center motion-reduce:transform-none motion-reduce:transition-none md:text-left">
          <h2 id="associated-with-heading" className="font-heading text-title font-bold leading-none text-secondary">
            Associated With
          </h2>
        </RevealOnView>

        <RevealOnView delay={140} className="grid w-full min-w-0 max-w-[400px] grid-cols-[minmax(0,240px)_auto_minmax(0,96px)] items-center gap-5 mix-blend-multiply motion-reduce:transform-none motion-reduce:transition-none sm:gap-8">
          <Image
            src="/home assets/goindigo-in-brandmark.svg"
            alt="IndiGo"
            width={113}
            height={23}
            sizes="(min-width: 640px) 180px, 25vw"
            className="h-auto w-full"
          />
          <span aria-hidden="true" className="h-14 w-px bg-primary/20 sm:h-20" />
          <Image
            src="/home assets/TAAP-5_logo.webp"
            alt="TAAP — Travel Agencies Association Pune"
            width={1191}
            height={1684}
            sizes="75px"
            className="mx-auto h-auto w-full max-w-[96px] mix-blend-multiply"
          />
        </RevealOnView>
      </div>
    </section>
  );
}
