import Link from "next/link";

export default function PrivacyPolicyPage() {
  return (
    <main className="min-h-screen bg-[#0b0c10] px-4 py-10 text-white sm:px-8">
      <article className="mx-auto max-w-3xl space-y-6 rounded-2xl border border-white/10 bg-white/[0.04] p-6 backdrop-blur-xl sm:p-10">
        <Link href="/" className="text-sm text-cyan-300 hover:underline">Back to FlixCasa</Link>
        <h1 className="text-3xl font-bold">Privacy Policy</h1>
        <p className="text-sm text-zinc-400">FlixCasa is a movie-discovery app. It does not host, stream, or download movies.</p>

        <section className="space-y-2">
          <h2 className="text-lg font-semibold">Information used by FlixCasa</h2>
          <p className="text-sm leading-6 text-zinc-300">When you sign in, the FlixCasa service processes account and session information. Your profile, watchlist, watch history, and preferences may be associated with your account to support account features and sync.</p>
        </section>
        <section className="space-y-2">
          <h2 className="text-lg font-semibold">Movie metadata and external services</h2>
          <p className="text-sm leading-6 text-zinc-300">Movie identifiers and search terms may be sent to The Movie Database (TMDB) for catalog details, Watchmode for regional availability, and YouTube for official trailer verification and playback. YouTube embeds and links to availability providers are subject to those providers’ privacy policies.</p>
        </section>
        <section className="space-y-2">
          <h2 className="text-lg font-semibold">Kids Mode</h2>
          <p className="text-sm leading-6 text-zinc-300">Kids Mode limits the displayed catalog to titles meeting the app’s family and animation filters and its selected rating criteria. It is a content filter, not an age-verification service or substitute for adult supervision.</p>
        </section>
        <section className="space-y-2">
          <h2 className="text-lg font-semibold">Data controls and contact</h2>
          <p className="text-sm leading-6 text-zinc-300">Account-data retention and deletion depend on the FlixCasa service configuration. Before public distribution, the operator must add a monitored privacy contact and publish the applicable retention and deletion process.</p>
        </section>
        <p className="border-t border-white/10 pt-4 text-xs text-amber-200">Release checklist: replace this notice with the operator’s reviewed privacy policy and contact details before publishing.</p>
        <Link href="/terms" className="text-sm text-cyan-300 hover:underline">Terms of Use</Link>
      </article>
    </main>
  );
}
