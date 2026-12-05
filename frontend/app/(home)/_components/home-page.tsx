import { HomeHeroImage } from "@/components/layout/home-hero-image";
import type { PublicBlogPreview } from "@/lib/blogs";
import { RecentBlogPosts } from "./recent-blog-posts";

import { Header } from "@/components/layout/header";
import { PlanTripLauncher } from "@/components/plan-trip-launcher";
import type {
  HomeCustomisedTourCard,
  HomeDestinationCard,
  HomeExperienceCard,
  HomeTourCard,
} from "@/lib/home-travel";
import { AboutSection } from "./about-section";
import { AssociatedWithSection } from "./associated-with-section";
import { CustomisedToursSection } from "./customised-tours-section";
import { EgyptExperiencesSection } from "./egypt-experiences-section";
import { FaqSection } from "./faq-section";
import { TextReveal } from "./reveal-on-view";
import { SpecialisedToursSection } from "./specialised-tours-section";
import { TopDestinationsSection } from "./top-destinations-section";
import { UpcomingToursSection } from "./upcoming-tours-section";
import { WhyChooseUsSection } from "./why-choose-us-section";
import { EventsSection, type HomeEventCard } from "./events-section";

export function HomePage({
  recentPosts = [],
  upcomingTours,
  customisedTourDestinations,
  homeExperiences,
  topDestinations,
  tourCategories,
  eventsEnabled,
  events,
}: {
  recentPosts?: PublicBlogPreview[];
  upcomingTours?: HomeTourCard[];
  customisedTourDestinations?: HomeCustomisedTourCard[];
  homeExperiences?: HomeExperienceCard[];
  topDestinations?: HomeDestinationCard[];
  tourCategories?: string[];
  eventsEnabled?: boolean;
  events?: HomeEventCard[];
}) {
  return (
    <main id="main-content" tabIndex={-1} className="min-h-screen bg-background text-foreground">
      <section className="relative h-[100svh] min-h-[560px] overflow-hidden lg:h-[80vh] lg:min-h-0">
        <HomeHeroImage />

        <div className="home-wide-frame relative z-20 mx-auto flex h-full w-full flex-col px-5 py-[clamp(1rem,4vh,2.25rem)] sm:px-0 [@media(min-width:1300px)]:px-12">
          <Header />

          <div className="flex min-h-0 flex-1 items-start px-0 py-[clamp(0.5rem,3vh,4rem)] pt-[clamp(1.5rem,8vh,4rem)] sm:items-center sm:px-6 sm:pt-[clamp(0.5rem,3vh,4rem)] lg:px-10 [@media(min-width:1300px)]:px-4">
            <div className="max-w-[430px] text-accent max-md:w-full max-md:max-w-none">
              <TextReveal trigger="load" delay={120}>
                <p className="mb-[clamp(0.5rem,1.5vh,0.75rem)] text-eyebrow font-medium uppercase tracking-normal text-button-outline max-sm:!text-[12px]">
                  Learn. Explore. Remember.
                </p>
              </TextReveal>

              <TextReveal trigger="load" delay={280}>
                <div className="flex items-end">
                  <h1 className="font-heading text-title font-bold leading-none tracking-normal text-secondary max-sm:!text-[28px]">
                    <span className="block">Travel Deeper</span>
                    <span className="flex items-center gap-3">
                      Into Places
                      <span className="mt-5 hidden h-px w-[80px] shrink-0 bg-accent sm:block" />
                    </span>
                  </h1>
                </div>
              </TextReveal>

              <TextReveal trigger="load" delay={460}>
                <p className="mt-[clamp(0.75rem,3vh,1.75rem)] max-w-[380px] text-description text-accent max-sm:!text-[14px]">
                  Ancient-Trails curates heritage-based travel experiences across
                  India and the world with an expert blend of history, leisure and
                  culture.
                </p>
              </TextReveal>

              <PlanTripLauncher />
            </div>
          </div>
        </div>
      </section>

      <UpcomingToursSection initialTours={upcomingTours} />

      <EventsSection enabled={eventsEnabled ?? false} events={events ?? []} />

      <AboutSection />

      <TopDestinationsSection
        destinations={topDestinations}
        tourCategories={tourCategories}
      />

      <WhyChooseUsSection />

      <EgyptExperiencesSection experiences={homeExperiences} />

      <CustomisedToursSection destinations={customisedTourDestinations} />

      <SpecialisedToursSection />

      <FaqSection />
      <AssociatedWithSection />
      <RecentBlogPosts posts={recentPosts} />
    </main>
  );
}
