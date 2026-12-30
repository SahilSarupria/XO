package dev.xo.app;

import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * For an application that plugs into XO (ADR 0093, 0094, C9): its {@code xo.application/1} manifest checked as XO checks it.
 *
 * <p>{@link #check} says, before XO does, what XO would refuse: each operation names one of XO's capability contracts or one the
 * manifest defines itself ({@code "capability": "own:<name>"}), a read is a GET and a change is not, every required input is sent,
 * money has its limits, and the application's own contracts keep XO's rules (a change says how XO checks it happened, never moves
 * money, and names only contracts that exist). XO checks the same again when the application is attached; nothing here is trusted.
 *
 * <p>The contracts checked against are XO's own, bundled as {@code xo/app/catalogue.json} (generated from XO's capability
 * registry; a test in XO fails when it differs). The same checks and cases exist in the TypeScript, Python and Go SDKs.
 */
public final class Manifests {
  private Manifests() {}

  public static final String MANIFEST_PATH = "/.well-known/xo-application.json";
  public static final String MANIFEST_FORMAT = "xo.application/1";
  public static final int MAX_OWN_CONTRACTS = 20;

  private static final Pattern NAME = Pattern.compile("^[A-Za-z0-9][A-Za-z0-9 ._-]{0,59}$");
  private static final Pattern VERSION = Pattern.compile("^\\d+\\.\\d+\\.\\d+(?:[-+][0-9A-Za-z.-]{1,30})?$");
  private static final Pattern OP_ID = Pattern.compile("^[a-z][a-z0-9_.-]{0,59}$");
  private static final Pattern EVENT = Pattern.compile("^[a-z][a-z0-9_.-]{0,79}$");
  private static final Pattern OWN_NAME = Pattern.compile("^[a-z][a-z0-9_]{0,39}$");
  private static final Pattern WORD = Pattern.compile("^[a-z][a-z_]{0,29}$");
  private static final Pattern TEMPLATE = Pattern.compile("\\{([^{}]{1,60})\\}");
  private static final Pattern BAD_PATH = Pattern.compile("[?#\\s\\\\]|\\.\\.");
  private static final List<String> XO_OWN =
      List.of("workspace.read", "workspace.write", "workspace.author", "model.use", "workspace.review");

  private static volatile Map<String, Object> catalogue;

  /** XO's capability contracts as this SDK checks against them (families, roles, types and each contract's shape). */
  public static Map<String, Object> catalogue() {
    Map<String, Object> c = catalogue;
    if (c != null) return c;
    synchronized (Manifests.class) {
      if (catalogue == null) {
        try (InputStream in = Manifests.class.getResourceAsStream("/xo/app/catalogue.json")) {
          if (in == null) throw new IllegalStateException("xo/app/catalogue.json is not on the class path");
          catalogue = obj(Json.parse(new String(in.readAllBytes(), StandardCharsets.UTF_8)));
        } catch (IOException e) {
          throw new IllegalStateException("xo/app/catalogue.json could not be read", e);
        }
      }
      return catalogue;
    }
  }

  /** The application's name as its own contracts' ids carry it: lower-case letters and underscores. */
  public static String applicationSlug(String name) {
    String s = (name == null ? "" : name.toLowerCase(java.util.Locale.ROOT)).replaceAll("[^a-z]+", "_").replaceAll("^_+|_+$", "");
    if (s.length() > 30) s = s.substring(0, 30);
    s = s.replaceAll("_+$", "");
    return s.isEmpty() ? "app" : s;
  }

  /** The id XO gives an application's own contract: {@code <family>.<application>_<object>.<verb>}. */
  public static String ownContractId(String slug, String family, String object, String verb) {
    return family + "." + slug + "_" + object + "." + verb;
  }

  /** What XO would refuse in a manifest given as JSON, each in words; empty when XO would accept it. */
  public static List<String> checkJson(String json) {
    Object m = Json.parse(json);
    if (!(m instanceof Map)) return List.of("the manifest is not a JSON object");
    return check(obj(m));
  }

  // ---- reading the generic JSON view, so a malformed manifest is said, never thrown

  @SuppressWarnings("unchecked")
  static Map<String, Object> obj(Object v) {
    return v instanceof Map ? (Map<String, Object>) v : Collections.emptyMap();
  }

  @SuppressWarnings("unchecked")
  static List<Object> list(Object v) {
    return v instanceof List ? (List<Object>) v : null;
  }

  static String str(Object v) {
    return v instanceof String s ? s : null;
  }

  static String show(Object v) {
    if (v == null) return "undefined";
    if (v instanceof String s) return s;
    return Json.write(v);
  }

  private static boolean matches(Pattern p, Object v) {
    return v instanceof String s && p.matcher(s).matches();
  }

  private static boolean wordsOk(Object v) {
    List<Object> l = list(v);
    if (l == null || l.isEmpty() || l.size() > 12) return false;
    for (Object w : l) if (!(w instanceof String s) || s.isBlank() || s.codePointCount(0, s.length()) > 40) return false;
    return true;
  }

  private static List<String> names(String t) {
    List<String> out = new ArrayList<>();
    Matcher m = TEMPLATE.matcher(t);
    while (m.find()) {
      String inner = m.group(1);
      int i = inner.lastIndexOf('|');
      out.add(i < 0 ? inner : inner.substring(0, i));
    }
    return out;
  }

  private static Map<String, Object> xoContract(String id) {
    for (Object c : list(catalogue().get("contracts"))) if (id.equals(obj(c).get("id"))) return obj(c);
    return null;
  }

  @SuppressWarnings("unchecked")
  private static List<String> strings(String key) {
    return (List<String>) (List<?>) list(catalogue().get(key));
  }

  /** A field of a contract as the checks need it. */
  private record Field(String name, boolean required, String role, boolean says) {}

  /** What an operation's checks need of its contract, XO's or the application's own. */
  private record Shape(
      String id,
      String family,
      String permission,
      String sideEffect,
      String moneyInput,
      String receipt,
      List<Field> inputs,
      Set<String> outputs) {}

  private static final class Built {
    String id, title, family, permission, sideEffect, vKind, vField, vUsing, vReceipt, undo;
    List<Field> inputs, outputs;
    List<String> compare = new ArrayList<>();
  }

  private static Map<String, Built> ownContracts(String appName, List<Map<String, Object>> decls, List<String> problems) {
    List<String> families = strings("families");
    List<String> roles = strings("roles");
    List<String> types = strings("types");
    String slug = applicationSlug(appName);
    java.util.function.BiConsumer<String, String> say =
        (name, p) -> problems.add(name.isEmpty() ? p : "contract “" + name + "”: " + p);
    if (decls.size() > MAX_OWN_CONTRACTS) {
      say.accept("", "an application defines at most " + MAX_OWN_CONTRACTS + " contracts of its own");
      decls = decls.subList(0, MAX_OWN_CONTRACTS);
    }
    Map<String, Map<String, Object>> byName = new LinkedHashMap<>();
    for (Map<String, Object> d : decls) {
      Object n = d.get("name");
      if (!matches(OWN_NAME, n)) say.accept(show(n), "its name uses lower-case letters, digits and underscores");
      else if (byName.containsKey((String) n)) say.accept((String) n, "it is defined twice");
      else byName.put((String) n, d);
    }
    java.util.function.Function<Map<String, Object>, Boolean> wellNamed =
        d -> matches(WORD, d.get("object")) && matches(WORD, d.get("verb")) && families.contains(d.get("family"));
    java.util.function.Function<String, String> idOf =
        ref -> {
          if (!ref.startsWith("own:")) return xoContract(ref) != null ? ref : null;
          Map<String, Object> d = byName.get(ref.substring(4));
          return d != null && wellNamed.apply(d)
              ? ownContractId(slug, (String) d.get("family"), (String) d.get("object"), (String) d.get("verb"))
              : null;
        };
    Map<String, Built> built = new LinkedHashMap<>();
    for (Map.Entry<String, Map<String, Object>> entry : byName.entrySet()) {
      String name = entry.getKey();
      Map<String, Object> d = entry.getValue();
      List<String> own = new ArrayList<>();
      Object fam = d.get("family");
      if (!families.contains(fam) || "data".equals(fam) || "orchestration".equals(fam))
        own.add("“" + show(fam) + "” is not a family an application's contract belongs to");
      if (!matches(WORD, d.get("object"))) own.add("its object is one lower-case word (letters and underscores)");
      if (!matches(WORD, d.get("verb"))) own.add("its verb is one lower-case word (letters and underscores)");
      String title = str(d.get("title"));
      if (title == null || title.isBlank() || title.codePointCount(0, title.length()) > 120)
        own.add("its title is text of up to 120 characters");
      if (!wordsOk(d.get("verbs"))) own.add("it names 1 to 12 verbs a goal would use");
      if (!wordsOk(d.get("objects"))) own.add("it names 1 to 12 objects a goal would use");
      Object ch = d.get("changes");
      String changes =
          Boolean.FALSE.equals(ch) ? "none" : "write".equals(ch) || "irreversible".equals(ch) ? (String) ch : null;
      if (changes == null) own.add("\"changes\" is false, \"write\" or \"irreversible\"");
      List<Map<String, Object>> inputs = fields(d.get("inputs"), "inputs", own, types, roles);
      List<Map<String, Object>> outputs = fields(d.get("outputs"), "outputs", own, types, roles);
      Object v = d.get("verification");
      Object undoRaw = d.get("undo");
      boolean change = changes != null && !"none".equals(changes);
      if (change && inputs != null && inputs.stream().anyMatch(i -> "money".equals(i.get("role"))))
        own.add(
            "an application's own contract does not move money: map a payment onto XO's payment contracts, which have limits");
      if ("none".equals(changes) && (v != null || undoRaw != null)) own.add("a read is not verified or undone");
      if (change && v == null) own.add("a change says how XO checks it happened (a receipt, or reading it back)");
      if ("irreversible".equals(changes) && undoRaw != null) own.add("what cannot be taken back has no undo");
      Map<String, Object> vo = obj(v);
      String vKind = str(vo.get("kind"));
      if (v != null && (!(v instanceof Map) || !("receipt".equals(vKind) || "read_back".equals(vKind))))
        own.add("its verification is { \"kind\": \"receipt\", \"field\" } or { \"kind\": \"read_back\", \"using\", \"compare\" }");
      List<String> compare = new ArrayList<>();
      String using = null;
      if ("read_back".equals(vKind)) {
        List<Object> l = list(vo.get("compare"));
        if (l == null || l.stream().anyMatch(k -> !(k instanceof String))) own.add("a read-back says which inputs it compares");
        else for (Object k : l) compare.add((String) k);
        using = idOf.apply(show(vo.get("using")));
        if (using == null)
          own.add(
              "it is read back with “"
                  + show(vo.get("using"))
                  + "”, which is neither one of its own contracts nor one of XO's");
      }
      String undo = null;
      if (undoRaw != null) {
        undo = idOf.apply(show(undoRaw));
        if (undo == null)
          own.add("it is undone with “" + show(undoRaw) + "”, which is neither one of its own contracts nor one of XO's");
      }
      if (!own.isEmpty() || inputs == null || outputs == null) {
        for (String p : own) say.accept(name, p);
        continue;
      }
      Built b = new Built();
      b.id = ownContractId(slug, (String) fam, (String) d.get("object"), (String) d.get("verb"));
      b.title = title.strip();
      b.family = (String) fam;
      b.sideEffect = changes;
      b.permission = fam + ("none".equals(changes) ? ".read" : ".write");
      b.inputs = toFields(inputs, true);
      b.outputs = toFields(outputs, false);
      b.undo = undo;
      if ("none".equals(changes)) b.vKind = "none";
      else {
        b.vKind = vKind;
        b.vField = str(vo.get("field"));
        b.vUsing = using;
        b.compare = compare;
        b.vReceipt = str(vo.get("receipt"));
      }
      built.put(name, b);
    }
    java.util.function.Function<String, String> sideEffect =
        id -> {
          for (Built b : built.values()) if (b.id.equals(id)) return b.sideEffect;
          Map<String, Object> x = xoContract(id);
          return x != null ? (String) x.get("sideEffect") : null;
        };
    Map<String, Built> ok = new LinkedHashMap<>();
    for (Map.Entry<String, Built> e : built.entrySet()) {
      Built b = e.getValue();
      List<String> found = new ArrayList<>();
      List<Field> all = new ArrayList<>(b.inputs);
      all.addAll(b.outputs);
      for (Field f : all)
        if (f.says() && !"flag".equals(f.role())) found.add("“" + f.name() + "” has yes/no words but is not a flag");
      Set<String> inputs = new LinkedHashSet<>();
      for (Field f : b.inputs) {
        if (!inputs.add(f.name())) found.add("the input “" + f.name() + "” is declared twice");
      }
      Set<String> outputs = new LinkedHashSet<>();
      for (Field f : b.outputs) outputs.add(f.name());
      if ("read_back".equals(b.vKind)) {
        String se = sideEffect.apply(b.vUsing);
        if (se != null && !"none".equals(se)) found.add("a read-back must itself be a read");
        for (String k : b.compare) if (!inputs.contains(k)) found.add("the read-back compares “" + k + "”, which is not an input");
        if (b.vReceipt != null && !outputs.contains(b.vReceipt)) found.add("its receipt “" + b.vReceipt + "” is not an output");
      }
      if ("receipt".equals(b.vKind) && !outputs.contains(b.vField))
        found.add("its receipt “" + show(b.vField) + "” is not an output");
      if (b.undo != null && "none".equals(sideEffect.apply(b.undo)))
        found.add("it is undone by “" + b.undo + "”, which changes nothing");
      if (xoContract(b.id) != null) found.add("its id is one of XO’s own contracts");
      for (String p : found) say.accept(e.getKey(), p);
      if (found.isEmpty()) ok.put(e.getKey(), b);
    }
    return ok;
  }

  private static List<Map<String, Object>> fields(Object v, String what, List<String> own, List<String> types, List<String> roles) {
    List<Object> l = list(v);
    if (l == null || l.size() > 30) {
      own.add("its " + what + " are a list of at most 30");
      return null;
    }
    List<Map<String, Object>> out = new ArrayList<>();
    for (Object x : l) {
      Map<String, Object> f = obj(x);
      out.add(f);
      String n = str(f.get("name"));
      if (n == null || n.isBlank() || n.codePointCount(0, n.length()) > 60) own.add("a field of its " + what + " has no name");
      if (!types.contains(f.get("type"))) own.add("“" + show(f.get("name")) + "” has no type XO knows");
      if (f.get("role") != null && !roles.contains(f.get("role")))
        own.add("“" + show(f.get("name")) + "” has the unknown role “" + show(f.get("role")) + "”");
      String desc = str(f.get("description"));
      if (desc == null || desc.codePointCount(0, desc.length()) > 200) own.add("“" + show(f.get("name")) + "” needs a description");
    }
    return out;
  }

  private static List<Field> toFields(List<Map<String, Object>> fs, boolean input) {
    List<Field> out = new ArrayList<>();
    for (Map<String, Object> f : fs) {
      Object req = f.get("required");
      out.add(
          new Field(
              ((String) f.get("name")).strip(),
              req instanceof Boolean b ? b : input,
              str(f.get("role")),
              f.get("says") != null));
    }
    return out;
  }

  private static Shape shapeOf(Map<String, Object> c) {
    List<Field> inputs = new ArrayList<>();
    for (Object i : list(c.get("inputs")))
      inputs.add(new Field((String) obj(i).get("name"), Boolean.TRUE.equals(obj(i).get("required")), null, false));
    Set<String> outputs = new LinkedHashSet<>();
    for (Object o : list(c.get("outputs"))) outputs.add((String) obj(o).get("name"));
    Map<String, Object> v = obj(c.get("verification"));
    return new Shape(
        (String) c.get("id"),
        (String) c.get("family"),
        (String) c.get("permission"),
        (String) c.get("sideEffect"),
        str(c.get("moneyInput")),
        "receipt".equals(v.get("kind")) ? str(v.get("field")) : null,
        inputs,
        outputs);
  }

  private static Shape shapeOf(Built b) {
    Set<String> outputs = new LinkedHashSet<>();
    for (Field f : b.outputs) outputs.add(f.name());
    return new Shape(
        b.id, b.family, b.permission, b.sideEffect, null, "receipt".equals(b.vKind) ? b.vField : null, b.inputs, outputs);
  }

  /**
   * What XO would refuse in a manifest, each in words; empty when XO would accept it. It checks the shape, the application's own
   * contracts, and each operation against its contract; it cannot tell whether the application's API really answers as declared
   * (a manager checks that, operation by operation).
   */
  public static List<String> check(Map<String, Object> m) {
    List<String> out = new ArrayList<>();
    if (!MANIFEST_FORMAT.equals(m.get("format"))) out.add("\"format\" is \"" + MANIFEST_FORMAT + "\"");
    String name = str(m.get("name")) == null ? "" : str(m.get("name"));
    if (!NAME.matcher(name).matches()) out.add("\"name\" uses letters, digits, spaces, dots, dashes and underscores");
    if (!matches(VERSION, m.get("version"))) out.add("\"version\" is a semantic version (2.1.0)");
    List<Map<String, Object>> decls = new ArrayList<>();
    Set<String> declared = new LinkedHashSet<>();
    Object rawContracts = m.get("contracts");
    if (rawContracts != null) {
      List<Object> l = list(rawContracts);
      if (l == null || l.size() > MAX_OWN_CONTRACTS) out.add("\"contracts\" is a list of at most " + MAX_OWN_CONTRACTS);
      if (l != null)
        for (Object d : l) {
          decls.add(obj(d));
          if (str(obj(d).get("name")) != null) declared.add(str(obj(d).get("name")));
        }
    }
    Map<String, Built> own = ownContracts(name, decls, out);
    int nXo = list(catalogue().get("contracts")).size();
    Set<String> ids = new LinkedHashSet<>();
    List<Object> ops = list(m.get("operations"));
    for (Object x : ops == null ? List.of() : ops) {
      Map<String, Object> o = obj(x);
      String at = "operation “" + show(o.get("id")) + "”";
      if (!matches(OP_ID, o.get("id"))) out.add(at + ": its id uses lower-case letters, digits, dots, dashes and underscores");
      if (!ids.add(show(o.get("id")))) out.add(at + " is declared twice");
      String capability = str(o.get("capability")) == null ? "" : str(o.get("capability"));
      Shape c;
      if (capability.startsWith("own:")) {
        String ownName = capability.substring(4);
        Built b = own.get(ownName);
        if (b == null) {
          out.add(
              declared.contains(ownName)
                  ? at + ": its contract “" + ownName + "” has problems (above)"
                  : at + ": “" + capability + "” is not one of the manifest's \"contracts\"");
          continue;
        }
        c = shapeOf(b);
      } else {
        Map<String, Object> xo = xoContract(capability);
        if (xo == null) {
          out.add(at + ": “" + capability + "” is not one of XO's capability contracts (" + nXo + " exist)");
          continue;
        }
        c = shapeOf(xo);
      }
      if ("orchestration".equals(c.family()) || XO_OWN.contains(c.permission()))
        out.add(at + ": “" + capability + "” is something XO does itself");
      Object method = o.get("method");
      if ("none".equals(c.sideEffect()) && !"GET".equals(method)) out.add(at + ": a read is a GET");
      if (!"none".equals(c.sideEffect()) && "GET".equals(method)) out.add(at + ": a change is not a GET");
      String path = str(o.get("path")) == null ? "" : str(o.get("path"));
      List<String> templates = new ArrayList<>(List.of(path));
      for (String k : List.of("query", "body"))
        for (Object v : obj(o.get(k)).values()) if (v instanceof String s) templates.add(s);
      Set<String> sent = new TreeSet<>();
      for (String t : templates) sent.addAll(names(t));
      Set<String> inputs = new LinkedHashSet<>();
      for (Field i : c.inputs()) {
        inputs.add(i.name());
        if (i.required() && !sent.contains(i.name()))
          out.add(at + ": it never sends “" + i.name() + "”, which " + c.id() + " needs");
      }
      for (String k : sent) if (!inputs.contains(k)) out.add(at + ": “{" + k + "}” is not an input of " + c.id());
      Map<String, Object> outs = obj(o.get("outputs"));
      for (String k : new TreeSet<>(outs.keySet()))
        if (!c.outputs().contains(k)) out.add(at + ": “" + k + "” is not an output of " + c.id());
      if (c.moneyInput() != null && (o.get("maxAmount") == null || o.get("maxRunTotal") == null))
        out.add(at + ": it moves money, so it needs \"maxAmount\" and \"maxRunTotal\"");
      if (c.receipt() != null && !outs.containsKey(c.receipt()))
        out.add(at + ": say where “" + c.receipt() + "” is in the answer: XO checks it to know the change happened");
      if (!path.startsWith("/")) out.add(at + ": its path starts with /");
      else if (BAD_PATH.matcher(path).find()) out.add(at + ": its path holds no query, spaces or ..");
    }
    Set<Object> entities = new LinkedHashSet<>();
    List<Object> ents = list(m.get("entities"));
    for (Object e : ents == null ? List.of() : ents) entities.add(obj(e).get("name"));
    Set<String> events = new LinkedHashSet<>();
    List<Object> evs = list(m.get("events"));
    for (Object x : evs == null ? List.of() : evs) {
      Map<String, Object> e = obj(x);
      String en = show(e.get("name"));
      if (!matches(EVENT, e.get("name")))
        out.add("event “" + en + "”: its name uses lower-case letters, digits, dots, dashes and underscores");
      if (!events.add(en)) out.add("event “" + en + "” is declared twice");
      if (e.get("entity") != null && !entities.contains(e.get("entity")))
        out.add("event “" + en + "”: no entity is named “" + show(e.get("entity")) + "”");
    }
    return out;
  }
}
