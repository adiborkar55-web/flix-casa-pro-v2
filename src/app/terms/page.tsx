import Link from "next/link";

export default function TermsPage() {
  return (
    <main className="min-h-screen bg-[#0b0c10] px-4 py-10 text-white sm:px-8">
      <article className="mx-auto max-w-3xl space-y-6 rounded-2xl border border-white/10 bg-white/[0.04] p-6 backdrop-blur-xl sm:p-10">
        <Link href="/" className="text-sm text-cyan-300 hover:underline">Back to FlixCasa</Link>
        <h1 className="text-3xl font-bold">Terms of Use</h1>
        <p className="text-sm text-zinc-400">FlixCasa provides movie discovery, official trailer previews, watchlists, and provider availability information.</p>

        <section className="space-y-2">
          <h2 className="text-lg font-semibold">Discovery and third-party content</h2>
          <p className="text-sm leading-6 text-zinc-300">FlixCasa does not provide movie streams or downloads. Metadata, trailer embeds, and availability listings are supplied by third parties and may be incomplete, delayed, or unavailable in your region. Use the linked official services for current viewing options.</p>
        </section>
        <section className="space-y-2">
          <h2 className="text-lg font-semibold">Accounts and acceptable use</h2>
          <p className="text-sm leading-6 text-zinc-300">Keep your account credentials secure and use the service only as permitted by applicable law and the terms of connected services. You are responsible for activity performed through your account.</p>
        </section>
        <section className="space-y-2">
          <h2 className="text-lg font-semibold">Availability and changes</h2>
          <p className="text-sm leading-6 text-zinc-300">Catalog metadata and provider availability can change without notice. FlixCasa is provided subject to the applicable service operator’s terms and may be changed or discontinued.</p>
        </section>
        <p className="border-t border-white/10 pt-4 text-xs text-amber-200">Release checklist: have the service operator review and complete these terms for the distribution region before publishing.</p>
        <Link href="/privacy" className="text-sm text-cyan-300 hover:underline">Privacy Policy</Link>
      </article>
    </main>
  );
}
