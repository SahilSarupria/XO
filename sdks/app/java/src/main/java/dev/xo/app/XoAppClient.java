package dev.xo.app;

import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * XO's app-facing API ({@code /apps/v1}), with the application's own key ({@code xoapp.…}, shown once when a manager attached the
 * application; a manager can give it a new one). Answers are XO's JSON as {@link Json} reads it.
 */
public final class XoAppClient {
  private final String base;
  private final String key;
  private final HttpClient http;
  private final Duration timeout;

  /** XO refused a request: its HTTP status, its error code and its message. */
  public static final class XoAppException extends RuntimeException {
    private static final long serialVersionUID = 1L;

    private final int status;
    private final String code;

    public XoAppException(int status, String code, String message) {
      super(message);
      this.status = status;
      this.code = code;
    }

    public int status() {
      return status;
    }

    public String code() {
      return code;
    }
  }

  public XoAppClient(String baseUrl, String key) {
    this(baseUrl, key, HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(10)).build(), Duration.ofSeconds(30));
  }

  public XoAppClient(String baseUrl, String key, HttpClient http, Duration timeout) {
    if (key == null || !key.startsWith("xoapp."))
      throw new IllegalArgumentException("that is not a key XO gives an application (it starts with \"xoapp.\")");
    this.base = baseUrl.replaceAll("/+$", "");
    this.key = key;
    this.http = http;
    this.timeout = timeout;
  }

  private Map<String, Object> call(String method, String path, Object body) {
    HttpRequest.Builder b =
        HttpRequest.newBuilder(URI.create(base + path))
            .timeout(timeout)
            .header("authorization", "Bearer " + key)
            .header("accept", "application/json");
    if (body != null) {
      b.header("content-type", "application/json");
      b.method(method, HttpRequest.BodyPublishers.ofString(Json.write(body), StandardCharsets.UTF_8));
    } else b.method(method, HttpRequest.BodyPublishers.noBody());
    HttpResponse<String> r;
    try {
      r = http.send(b.build(), HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
    } catch (IOException e) {
      throw new XoAppException(0, "XO_UNREACHABLE", "XO could not be reached: " + e.getMessage());
    } catch (InterruptedException e) {
      Thread.currentThread().interrupt();
      throw new XoAppException(0, "XO_INTERRUPTED", "the request to XO was interrupted");
    }
    Object parsed;
    try {
      parsed = r.body().isEmpty() ? new LinkedHashMap<String, Object>() : Json.parse(r.body());
    } catch (Json.ParseException e) {
      throw new XoAppException(r.statusCode(), "XO_BAD_RESPONSE", "XO answered with something that is not JSON");
    }
    if (r.statusCode() < 200 || r.statusCode() >= 300) {
      Map<String, Object> err = Manifests.obj(Manifests.obj(parsed).get("error"));
      String code = Manifests.str(err.get("code"));
      String message = Manifests.str(err.get("message"));
      throw new XoAppException(
          r.statusCode(), code != null ? code : "XO_ERROR", message != null ? message : "XO answered " + r.statusCode());
    }
    return Manifests.obj(parsed);
  }

  /** What XO knows of this application (with each own contract's review), and the decisions it may ask for. */
  public Map<String, Object> me() {
    return call("GET", "/apps/v1/me", null);
  }

  /** One decision over the facts given, under the organisation's rules and the deciding XO's safety rules. */
  public Map<String, Object> decide(String decision, Map<String, ?> facts) {
    return call("POST", "/apps/v1/decide", Map.of("decision", decision, "facts", facts));
  }

  /** Several decisions over the same facts, and where their yes/no answers agree (a disagreement is reported, never settled). */
  public Map<String, Object> decideAll(List<String> decisions, Map<String, ?> facts) {
    return call("POST", "/apps/v1/decide", Map.of("decisions", decisions, "facts", facts));
  }

  /** How decisions XO gave turned out: each {@code {decisionId, outcome}} with outcome "confirmed" or "corrected". */
  public Map<String, Object> outcomes(List<Map<String, String>> outcomes) {
    return call("POST", "/apps/v1/outcomes", Map.of("outcomes", outcomes));
  }

  /**
   * An event the manifest declares. {@code id} (or null) makes a retry safe; {@code data} (or null) carrying the event's entity key
   * focuses the run on that record.
   */
  public Map<String, Object> event(String event, String id, Map<String, ?> data) {
    Map<String, Object> body = new LinkedHashMap<>();
    body.put("event", event);
    if (id != null) body.put("id", id);
    if (data != null) body.put("data", data);
    return call("POST", "/apps/v1/events", body);
  }

  /** Tell XO the manifest changed; XO fetches it and proposes any change to a manager. */
  public Map<String, Object> changed() {
    return call("POST", "/apps/v1/changed", null);
  }
}
