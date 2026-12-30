package dev.xo.app;

import com.sun.net.httpserver.HttpServer;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.regex.Pattern;

/** The Java SDK's checks against the cases every XO SDK agrees on (sdks/app/conformance), and its client against a fake XO. */
public final class SdkTest {
  private static int failures = 0;
  private static int passed = 0;

  private static void check(boolean ok, String what) {
    if (ok) passed++;
    else {
      failures++;
      System.err.println("FAIL: " + what);
    }
  }

  public static void main(String[] args) throws Exception {
    conformance(Path.of(args.length > 0 ? args[0] : "../conformance/cases.json"));
    names();
    json();
    client();
    System.out.println(passed + " passed, " + failures + " failed");
    if (failures > 0) System.exit(1);
  }

  static void conformance(Path cases) throws Exception {
    Map<String, Object> doc = Manifests.obj(Json.parse(Files.readString(cases, StandardCharsets.UTF_8)));
    List<Object> all = Manifests.list(doc.get("cases"));
    check(all.size() >= 20, "at least 20 cases");
    for (Object x : all) {
      Map<String, Object> c = Manifests.obj(x);
      String name = (String) c.get("name");
      List<String> got = Manifests.check(Manifests.obj(c.get("manifest")));
      List<Object> want = Manifests.list(c.get("problems"));
      if (want.isEmpty()) check(got.isEmpty(), name + ": want none, got " + got);
      for (Object p : want) {
        Pattern re = Pattern.compile((String) p);
        check(got.stream().anyMatch(g -> re.matcher(g).find()), name + ": /" + p + "/ in " + got);
      }
    }
  }

  static void names() {
    check(Manifests.applicationSlug("Loyalty Hub 2").equals("loyalty_hub"), "slug");
    check(Manifests.applicationSlug("---").equals("app"), "an empty slug");
    check(
        Manifests.ownContractId("loyalty_hub", "records", "points", "award").equals("records.loyalty_hub_points.award"),
        "own contract id");
    check(Manifests.checkJson("[1]").equals(List.of("the manifest is not a JSON object")), "not an object");
  }

  static void json() {
    Object v = Json.parse("{\"a\":[1,2.5,true,null,\"x\\n\\u00e9\"],\"b\":{}}");
    check(Json.write(v).equals("{\"a\":[1,2.5,true,null,\"x\\né\"],\"b\":{}}"), "JSON round trip: " + Json.write(v));
    boolean refused = false;
    try {
      Json.parse("{\"a\":}");
    } catch (Json.ParseException e) {
      refused = true;
    }
    check(refused, "not JSON is refused");
  }

  static void client() throws Exception {
    List<String> seen = new ArrayList<>();
    HttpServer xo = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
    xo.createContext(
        "/",
        ex -> {
          String body = new String(ex.getRequestBody().readAllBytes(), StandardCharsets.UTF_8);
          seen.add(ex.getRequestMethod() + " " + ex.getRequestURI().getPath() + " " + ex.getRequestHeaders().getFirst("authorization") + " " + body);
          String path = ex.getRequestURI().getPath();
          int status = 200;
          String answer;
          if (path.equals("/apps/v1/me"))
            answer = "{\"application\":{\"name\":\"Loyalty Hub\",\"contracts\":[{\"name\":\"award_points\",\"review\":\"accepted\"}]}}";
          else if (path.equals("/apps/v1/events")) {
            status = 400;
            answer = "{\"error\":{\"code\":\"XO_INVALID_ARGUMENT\",\"message\":\"not declared\"}}";
          } else answer = "{\"ok\":true}";
          byte[] b = answer.getBytes(StandardCharsets.UTF_8);
          ex.getResponseHeaders().add("content-type", "application/json");
          ex.sendResponseHeaders(status, b.length);
          ex.getResponseBody().write(b);
          ex.close();
        });
    xo.start();
    try {
      boolean refused = false;
      try {
        new XoAppClient("http://127.0.0.1:1", "xo_person_key");
      } catch (IllegalArgumentException e) {
        refused = true;
      }
      check(refused, "a person's key is not an application's");
      XoAppClient c =
          new XoAppClient(
              "http://127.0.0.1:" + xo.getAddress().getPort() + "/",
              "xoapp.ws.app_000000000000000000000000.k",
              java.net.http.HttpClient.newBuilder().proxy(java.net.ProxySelector.of(null)).build(),
              java.time.Duration.ofSeconds(10));
      Map<String, Object> me = c.me();
      Map<String, Object> app = Manifests.obj(me.get("application"));
      check(
          "accepted".equals(Manifests.obj(Manifests.list(app.get("contracts")).get(0)).get("review")), "me shows the review");
      check(Boolean.TRUE.equals(c.decide("d", Map.of("days", 3)).get("ok")), "decide");
      check(Boolean.TRUE.equals(c.outcomes(List.of(Map.of("decisionId", "xa.1", "outcome", "confirmed"))).get("ok")), "outcomes");
      check(Boolean.TRUE.equals(c.changed().get("ok")), "changed");
      XoAppClient.XoAppException err = null;
      try {
        c.event("member.changed", "evt-1", Map.of("member_no", "M-1"));
      } catch (XoAppClient.XoAppException e) {
        err = e;
      }
      check(err != null && err.status() == 400 && err.code().equals("XO_INVALID_ARGUMENT") && err.getMessage().equals("not declared"), "XO's error");
      check(seen.stream().allMatch(s -> s.contains(" Bearer xoapp.ws.app_000000000000000000000000.k ")), "the application's key: " + seen);
      check(seen.get(1).endsWith("{\"decision\":\"d\",\"facts\":{\"days\":3}}") || seen.get(1).endsWith("{\"facts\":{\"days\":3},\"decision\":\"d\"}"), "decide's body: " + seen.get(1));
      check(seen.get(seen.size() - 1).contains("\"id\":\"evt-1\""), "the event's id");
    } finally {
      xo.stop(0);
    }
  }
}
