# FlixCasa Android Movie Discovery

FlixCasa helps users discover movies, browse official YouTube trailers, save a watchlist, and check regional availability from listed providers. It does not host, proxy, stream, or download movies.

## App structure

- `src/app/browse/` — Home, movie-only search, watchlist, and strict Kids catalog.
- `src/components/movie-modal.tsx` — Movie details, delayed official trailer preview, and exact-title availability.
- `src/app/privacy/` and `src/app/terms/` — Privacy and Terms screens; replace the marked release-review notices with operator-approved final text before publishing.
- `src/lib/mobile-media.ts` — Typed client wrapper for native Android metadata requests.
- `android/app/src/main/java/com/flixcasa/pro/MediaMetadataBridge.java` — TMDB catalog/details, exact-title official trailer verification, and Watchmode provider lookup.
- `.github/workflows/build-apk.yml` — Debug APK build and artifact upload.

## API key configuration

Add these GitHub Actions repository or environment secrets. Do not commit key values:

- `TMDB_API_KEY`
- `YOUTUBE_API_KEY`
- `WATCHMODE_API_KEY`

The workflow passes them to Gradle, which places them in Android `BuildConfig` fields. **Keys compiled into an APK are extractable; GitHub Secrets only protect them in source control and CI.** Use provider-approved restrictions and quotas. A server-side proxy is needed if a key must remain confidential.

## Build APKs

Push to `main`/`master`, or run **Build FlixCasa Debug APKs** with `workflow_dispatch`. The workflow builds the `standard`, `pro`, and `tv` debug variants and uploads each APK as a downloadable Actions artifact. Locally, run:

```powershell
npm ci
npm run build:android
npx cap sync android
cd android
.\gradlew assembleStandardDebug assembleProDebug assembleTvDebug
```

These are debug APKs, not store-signed releases. Configure a protected Android signing keystore and signing secrets in a separate release workflow before publishing.

## Verification checklist

- Home catalog loads movie titles and shows no streaming servers or TV rows.
- Search results contain movies only.
- Watchlist stays scoped to the signed-in account.
- Focus/hover a title for about 1.5 seconds: only that title’s verified official YouTube trailer may preview; absent trailers remain hidden.
- Where to Watch shows providers returned for the exact TMDB movie/show ID and region, or an unavailable message.
- Kids Mode returns only non-adult G-certified animation/family movies; failures return no Kids results.
- Privacy Policy and Terms screens open from Settings.

Availability and metadata depend on third-party API access and may be empty. The app does not infer a provider when the availability API has no matching title.
