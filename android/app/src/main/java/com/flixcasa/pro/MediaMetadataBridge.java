package com.flixcasa.pro;

import android.app.Activity;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;

import org.json.JSONArray;
import org.json.JSONObject;
import org.json.JSONTokener;

import java.io.BufferedReader;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public final class MediaMetadataBridge {
    private static final String TMDB_BASE = "https://api.themoviedb.org/3";
    private static final String IMAGE_BASE = "https://image.tmdb.org/t/p/";
    private static final ExecutorService EXECUTOR = Executors.newFixedThreadPool(3);

    private final Activity activity;
    private final WebView webView;

    public MediaMetadataBridge(Activity activity, WebView webView) {
        this.activity = activity;
        this.webView = webView;
    }

    @JavascriptInterface
    public void getCatalog(String category, String query, String callbackId) {
        dispatch(callbackId, () -> {
            if ("search".equals(category)) {
                return new JSONObject().put("results", mapResults(tmdb("/search/movie", params("query", query, "include_adult", "false")), "movie", false));
            }
            if ("kids".equals(category)) {
                return new JSONObject().put("results", mapResults(tmdb("/discover/movie", params(
                    "certification_country", "US",
                    "certification", "G",
                    "with_genres", "16,10751",
                    "include_adult", "false",
                    "sort_by", "popularity.desc"
                )), "movie", true));
            }
            JSONObject result = new JSONObject();
            result.put("trending", mapResults(tmdb("/trending/movie/week", params("region", "IN")), "movie", false));
            result.put("global", mapResults(tmdb("/movie/popular", params("region", "IN")), "movie", false));
            result.put("upcoming", mapResults(tmdb("/movie/upcoming", params("region", "IN")), "movie", false));
            result.put("tv", new JSONArray());
            result.put("genres", new JSONArray());
            return result;
        });
    }

    @JavascriptInterface
    public void getMovieDetails(String id, String mediaType, String callbackId) {
        dispatch(callbackId, () -> {
            validateMediaIdentity(id, mediaType);
            JSONObject details = tmdb("/" + mediaType + "/" + id, params("append_to_response", "release_dates,content_ratings"));
            JSONObject item = mapMovie(details, mediaType);
            if (details.has("runtime")) item.put("runtime", details.optInt("runtime"));
            JSONArray runtimes = details.optJSONArray("episode_run_time");
            if (!item.has("runtime") && runtimes != null && runtimes.length() > 0) item.put("runtime", runtimes.optInt(0));
            return item;
        });
    }

    @JavascriptInterface
    public void getOfficialTrailer(String id, String mediaType, String callbackId) {
        dispatch(callbackId, () -> {
            validateMediaIdentity(id, mediaType);
            if (BuildConfig.YOUTUBE_API_KEY.isEmpty()) return new JSONObject().put("trailerKey", JSONObject.NULL);
            JSONObject response = tmdb("/" + mediaType + "/" + id + "/videos", params("language", "en-US"));
            JSONArray videos = response.optJSONArray("results");
            if (videos == null) return new JSONObject().put("trailerKey", JSONObject.NULL);
            String trailerKey = null;
            for (int i = 0; i < videos.length(); i++) {
                JSONObject video = videos.optJSONObject(i);
                if (video != null
                    && "YouTube".equals(video.optString("site"))
                    && "Trailer".equals(video.optString("type"))
                    && video.optBoolean("official", false)
                    && !video.optString("key").isEmpty()) {
                    trailerKey = video.optString("key");
                    break;
                }
            }
            if (trailerKey == null) return new JSONObject().put("trailerKey", JSONObject.NULL);
            JSONObject verified = youtube("/videos", params("part", "id", "id", trailerKey));
            JSONArray verifiedItems = verified.optJSONArray("items");
            boolean exactVideoExists = verifiedItems != null
                && verifiedItems.length() > 0
                && trailerKey.equals(verifiedItems.optJSONObject(0).optString("id"));
            return new JSONObject().put("trailerKey", exactVideoExists ? trailerKey : JSONObject.NULL);
        });
    }

    @JavascriptInterface
    public void getAvailability(String id, String mediaType, String region, String callbackId) {
        dispatch(callbackId, () -> {
            validateMediaIdentity(id, mediaType);
            JSONObject result = new JSONObject();
            result.put("tmdbId", id);
            result.put("mediaType", mediaType);
            result.put("region", region.matches("[A-Z]{2}") ? region : "IN");
            JSONArray providers = new JSONArray();
            result.put("providers", providers);
            if (BuildConfig.WATCHMODE_API_KEY.isEmpty()) {
                result.put("available", false);
                return result;
            }

            JSONObject search = watchmode("/v1/search/", params(
                "search_field", "tmdb_id",
                "search_value", id
            ));
            JSONArray matches = search.optJSONArray("title_results");
            String watchmodeId = null;
            if (matches != null) {
                for (int i = 0; i < matches.length(); i++) {
                    JSONObject candidate = matches.optJSONObject(i);
                    if (candidate == null) continue;
                    String matchedTmdbId = candidate.optString("tmdb_id");
                    String matchedType = candidate.optString("type").toLowerCase(java.util.Locale.ROOT);
                    boolean matchingMediaType = "movie".equals(mediaType)
                        ? "movie".equals(matchedType)
                        : "tv".equals(matchedType) || matchedType.startsWith("tv_");
                    if (id.equals(matchedTmdbId) && matchingMediaType) {
                        watchmodeId = candidate.optString("id");
                        break;
                    }
                }
            }
            if (watchmodeId == null || watchmodeId.isEmpty()) {
                result.put("available", false);
                return result;
            }

            JSONObject sourceData = watchmode("/v1/title/" + encode(watchmodeId) + "/sources/", params(
                "regions", result.getString("region")
            ));
            JSONArray sources = sourceData.optJSONArray("sources");
            if (sources != null) {
                for (int i = 0; i < sources.length(); i++) {
                    JSONObject source = sources.optJSONObject(i);
                    if (source == null) continue;
                    JSONObject provider = new JSONObject();
                    provider.put("name", source.optString("name", "Official provider"));
                    provider.put("type", source.optString("type", "availability"));
                    provider.put("region", result.getString("region"));
                    String link = source.optString("web_url");
                    if (link.startsWith("https://")) provider.put("url", link);
                    providers.put(provider);
                }
            }
            result.put("available", providers.length() > 0);
            return result;
        });
    }

    private interface JsonOperation {
        JSONObject run() throws Exception;
    }

    private void dispatch(String callbackId, JsonOperation operation) {
        if (callbackId == null || !callbackId.matches("[A-Za-z0-9_-]{1,80}")) return;
        EXECUTOR.execute(() -> {
            JSONObject response;
            try {
                response = operation.run();
            } catch (Exception exception) {
                response = new JSONObject();
                try {
                    response.put("error", exception.getMessage() == null ? "Metadata service unavailable." : exception.getMessage());
                } catch (Exception ignored) {
                    // JSON serialization for this fixed response should not fail.
                }
            }
            String callback = "window.__flixCasaNativeResponse&&window.__flixCasaNativeResponse("
                + JSONObject.quote(callbackId) + "," + JSONObject.quote(response.toString()) + ")";
            String script = callback;
            activity.runOnUiThread(() -> webView.evaluateJavascript(script, null));
        });
    }

    private JSONObject tmdb(String path, JSONObject query) throws Exception {
        if (BuildConfig.TMDB_API_KEY.isEmpty()) throw new IllegalStateException("TMDB_API_KEY is not configured in the Android build.");
        query.put("api_key", BuildConfig.TMDB_API_KEY);
        return requestJson(TMDB_BASE + path + queryString(query));
    }

    private JSONObject youtube(String path, JSONObject query) throws Exception {
        query.put("key", BuildConfig.YOUTUBE_API_KEY);
        return requestJson("https://www.googleapis.com/youtube/v3" + path + queryString(query));
    }

    private JSONObject watchmode(String path, JSONObject query) throws Exception {
        query.put("apiKey", BuildConfig.WATCHMODE_API_KEY);
        return requestJson("https://api.watchmode.com" + path + queryString(query));
    }

    private JSONObject requestJson(String address) throws Exception {
        HttpURLConnection connection = (HttpURLConnection) new URL(address).openConnection();
        connection.setRequestMethod("GET");
        connection.setConnectTimeout(6000);
        connection.setReadTimeout(8000);
        connection.setRequestProperty("Accept", "application/json");
        try {
            int status = connection.getResponseCode();
            InputStream stream = status >= 200 && status < 300 ? connection.getInputStream() : connection.getErrorStream();
            if (stream == null) throw new IllegalStateException("Metadata service returned HTTP " + status + ".");
            StringBuilder body = new StringBuilder();
            try (BufferedReader reader = new BufferedReader(new InputStreamReader(stream, StandardCharsets.UTF_8))) {
                String line;
                while ((line = reader.readLine()) != null) body.append(line);
            }
            if (status < 200 || status >= 300) throw new IllegalStateException("Metadata service returned HTTP " + status + ".");
            Object parsed = new JSONTokener(body.toString()).nextValue();
            if (parsed instanceof JSONObject) return (JSONObject) parsed;
            if (parsed instanceof JSONArray) return new JSONObject().put("sources", parsed);
            throw new IllegalStateException("Metadata service returned an invalid response.");
        } finally {
            connection.disconnect();
        }
    }

    private JSONArray mapResults(JSONObject response, String mediaType, boolean strictKids) throws Exception {
        JSONArray source = response.optJSONArray("results");
        JSONArray mapped = new JSONArray();
        if (source == null) return mapped;
        for (int i = 0; i < source.length(); i++) {
            JSONObject item = source.optJSONObject(i);
            if (item == null) continue;
            if (strictKids && (item.optBoolean("adult", true) || !hasGenre(item, 16) || !hasGenre(item, 10751))) continue;
            JSONObject movie = mapMovie(item, mediaType);
            if (strictKids) movie.put("contentRating", "G");
            mapped.put(movie);
        }
        return mapped;
    }

    private JSONObject mapMovie(JSONObject item, String mediaType) throws Exception {
        String title = item.optString("title", item.optString("name", ""));
        JSONObject mapped = new JSONObject();
        mapped.put("id", item.optLong("id"));
        mapped.put("title", title);
        mapped.put("overview", item.optString("overview", ""));
        mapped.put("posterPath", image(item.optString("poster_path"), "w500"));
        mapped.put("backdropPath", image(item.optString("backdrop_path"), "w1280"));
        mapped.put("releaseDate", item.optString("release_date", item.optString("first_air_date", "")));
        mapped.put("voteAverage", item.optDouble("vote_average", 0));
        mapped.put("genreIds", item.optJSONArray("genre_ids") == null ? new JSONArray() : item.optJSONArray("genre_ids"));
        mapped.put("mediaType", mediaType);
        mapped.put("adult", item.optBoolean("adult", false));
        mapped.put("originalLanguage", item.optString("original_language", ""));
        return mapped;
    }

    private boolean hasGenre(JSONObject item, int genreId) {
        JSONArray genres = item.optJSONArray("genre_ids");
        if (genres == null) return false;
        for (int index = 0; index < genres.length(); index++) {
            if (genres.optInt(index) == genreId) return true;
        }
        return false;
    }

    private Object image(String path, String size) {
        return path.isEmpty() || "null".equals(path) ? JSONObject.NULL : IMAGE_BASE + size + path;
    }

    private void validateMediaIdentity(String id, String mediaType) {
        if (id == null || !id.matches("[0-9]{1,12}") || !("movie".equals(mediaType) || "tv".equals(mediaType))) {
            throw new IllegalArgumentException("A valid movie ID and media type are required.");
        }
    }

    private JSONObject params(String... pairs) throws Exception {
        JSONObject result = new JSONObject();
        for (int index = 0; index + 1 < pairs.length; index += 2) result.put(pairs[index], pairs[index + 1]);
        return result;
    }

    private String queryString(JSONObject query) throws Exception {
        StringBuilder builder = new StringBuilder("?");
        java.util.Iterator<String> keys = query.keys();
        while (keys.hasNext()) {
            String key = keys.next();
            if (builder.length() > 1) builder.append("&");
            builder.append(encode(key)).append("=").append(encode(query.getString(key)));
        }
        return builder.toString();
    }

    private String encode(String value) throws Exception {
        return URLEncoder.encode(value, "UTF-8");
    }
}
