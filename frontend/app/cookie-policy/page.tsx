import Link from "next/link";
import { Header } from "@/components/layout/header";
import { pageMetadata } from "@/lib/seo";

export const metadata = pageMetadata({
  title: "Cookie Policy",
  description: "Understand Ancient Trails cookie categories, how your consent preferences are stored, and how to manage optional analytics and marketing cookies.",
  path: "/cookie-policy",
});

export default function CookiePolicyPage() {
  return (
    <div className="min-h-screen bg-white">
      <div className="mx-auto w-full max-w-325 px-5 py-4 sm:px-6 lg:px-0"><Header /></div>
      <main id="main-content" tabIndex={-1} className="border-t border-primary/10">
        <div className="mx-auto w-full max-w-275 px-5 py-12 sm:px-8 lg:py-16">
          <h1 className="font-heading text-[32px] font-bold text-secondary sm:text-[46px]">Cookie Policy</h1>
          <div className="mt-10 space-y-8 text-sm leading-[1.8] text-secondary/80 sm:text-[15px]">
            <p>Cookies are small pieces of data stored by your browser. Similar browser storage helps websites remember choices. Ancient Trails lets you choose whether optional cookies and tracking may be used.</p>
            <section className="space-y-3">
              <h2 className="font-heading text-2xl font-bold text-secondary">Cookie categories</h2>
              <p><strong>Essential:</strong> Support security, sign-in and booking functionality. These remain enabled so the website can provide the services you request.</p>
              <p><strong>Analytics:</strong> Optional technologies that help understand website usage. Analytics integrations may run only after you enable this category.</p>
              <p><strong>Marketing:</strong> Optional technologies for personalised promotions and campaign measurement. Marketing integrations may run only after you enable this category.</p>
            </section>
            <section className="space-y-3">
              <h2 className="font-heading text-2xl font-bold text-secondary">Your choice and browser storage</h2>
              <p>Optional categories are off by default. You can accept all cookies, reject optional cookies, or save your own selection. We store your cookie preferences in your browser so your choice is remembered across visits.</p>
              <p>Your selection remains until you change it or clear your browser storage. If storage is unavailable, your choice applies to the current visit and may need to be made again on your next visit.</p>
            </section>
            <section className="space-y-3">
              <h2 className="font-heading text-2xl font-bold text-secondary">Change your preferences</h2>
              <p>Use Cookie Preferences in the footer at any time to review or change your selection. Saving a new selection updates permission for future optional tracking. It does not remove information already sent or cookies already stored by third parties; you can remove those using your browser settings.</p>
              <p>For more information about how we handle personal information, read our <Link href="/privacy-policy" className="text-brand-text underline underline-offset-4">Privacy Policy</Link>.</p>
            </section>
          </div>
        </div>
      </main>
    </div>
  );
}
