package dev.xo.app;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * The JSON this SDK reads and writes, with no library: objects are {@code Map<String, Object>} (in their order), arrays
 * {@code List<Object>}, strings, numbers ({@code Double}, or {@code Long} for a whole number), booleans and {@code null}.
 */
public final class Json {
  private Json() {}

  /** Thrown for text that is not JSON, with where. */
  public static final class ParseException extends RuntimeException {
    private static final long serialVersionUID = 1L;

    ParseException(String message, int at) {
      super(message + " at character " + at);
    }
  }

  public static Object parse(String text) {
    Parser p = new Parser(text);
    p.space();
    Object v = p.value(0);
    p.space();
    if (p.i != text.length()) throw new ParseException("more after the JSON value", p.i);
    return v;
  }

  public static String write(Object v) {
    StringBuilder b = new StringBuilder();
    write(v, b);
    return b.toString();
  }

  @SuppressWarnings("unchecked")
  private static void write(Object v, StringBuilder b) {
    if (v == null) b.append("null");
    else if (v instanceof String s) string(s, b);
    else if (v instanceof Boolean x) b.append(x ? "true" : "false");
    else if (v instanceof Double d) {
      if (d.isNaN() || d.isInfinite()) throw new IllegalArgumentException("JSON has no " + d);
      if (d == Math.rint(d) && Math.abs(d) < 1e15) b.append(d.longValue());
      else b.append(d);
    } else if (v instanceof Float f) write(f.doubleValue(), b);
    else if (v instanceof Number n) b.append(n.toString());
    else if (v instanceof Map<?, ?> m) {
      b.append('{');
      boolean first = true;
      for (Map.Entry<?, ?> e : m.entrySet()) {
        if (!first) b.append(',');
        first = false;
        string(String.valueOf(e.getKey()), b);
        b.append(':');
        write(e.getValue(), b);
      }
      b.append('}');
    } else if (v instanceof Iterable<?> l) {
      b.append('[');
      boolean first = true;
      for (Object x : l) {
        if (!first) b.append(',');
        first = false;
        write(x, b);
      }
      b.append(']');
    } else throw new IllegalArgumentException("not something JSON holds: " + v.getClass().getName());
  }

  private static void string(String s, StringBuilder b) {
    b.append('"');
    for (int i = 0; i < s.length(); i++) {
      char c = s.charAt(i);
      switch (c) {
        case '"' -> b.append("\\\"");
        case '\\' -> b.append("\\\\");
        case '\n' -> b.append("\\n");
        case '\r' -> b.append("\\r");
        case '\t' -> b.append("\\t");
        case '\b' -> b.append("\\b");
        case '\f' -> b.append("\\f");
        default -> {
          if (c < 0x20) b.append(String.format("\\u%04x", (int) c));
          else b.append(c);
        }
      }
    }
    b.append('"');
  }

  private static final class Parser {
    final String s;
    int i;

    Parser(String s) {
      this.s = s;
    }

    void space() {
      while (i < s.length() && " \t\r\n".indexOf(s.charAt(i)) >= 0) i++;
    }

    Object value(int depth) {
      if (depth > 200) throw new ParseException("too deep", i);
      if (i >= s.length()) throw new ParseException("a value was expected", i);
      char c = s.charAt(i);
      switch (c) {
        case '{':
          return object(depth);
        case '[':
          return array(depth);
        case '"':
          return string();
        case 't':
          return word("true", Boolean.TRUE);
        case 'f':
          return word("false", Boolean.FALSE);
        case 'n':
          return word("null", null);
        default:
          if (c == '-' || (c >= '0' && c <= '9')) return number();
          throw new ParseException("unexpected '" + c + "'", i);
      }
    }

    Object word(String w, Object v) {
      if (!s.startsWith(w, i)) throw new ParseException("unexpected text", i);
      i += w.length();
      return v;
    }

    Map<String, Object> object(int depth) {
      Map<String, Object> m = new LinkedHashMap<>();
      i++;
      space();
      if (i < s.length() && s.charAt(i) == '}') {
        i++;
        return m;
      }
      while (true) {
        space();
        if (i >= s.length() || s.charAt(i) != '"') throw new ParseException("a key was expected", i);
        String k = string();
        space();
        if (i >= s.length() || s.charAt(i) != ':') throw new ParseException("':' was expected", i);
        i++;
        space();
        m.put(k, value(depth + 1));
        space();
        if (i < s.length() && s.charAt(i) == ',') {
          i++;
          continue;
        }
        if (i < s.length() && s.charAt(i) == '}') {
          i++;
          return m;
        }
        throw new ParseException("',' or '}' was expected", i);
      }
    }

    List<Object> array(int depth) {
      List<Object> l = new ArrayList<>();
      i++;
      space();
      if (i < s.length() && s.charAt(i) == ']') {
        i++;
        return l;
      }
      while (true) {
        space();
        l.add(value(depth + 1));
        space();
        if (i < s.length() && s.charAt(i) == ',') {
          i++;
          continue;
        }
        if (i < s.length() && s.charAt(i) == ']') {
          i++;
          return l;
        }
        throw new ParseException("',' or ']' was expected", i);
      }
    }

    String string() {
      StringBuilder b = new StringBuilder();
      i++;
      while (true) {
        if (i >= s.length()) throw new ParseException("the text never ends", i);
        char c = s.charAt(i++);
        if (c == '"') return b.toString();
        if (c != '\\') {
          if (c < 0x20) throw new ParseException("a control character in text", i - 1);
          b.append(c);
          continue;
        }
        if (i >= s.length()) throw new ParseException("the text never ends", i);
        char e = s.charAt(i++);
        switch (e) {
          case '"' -> b.append('"');
          case '\\' -> b.append('\\');
          case '/' -> b.append('/');
          case 'b' -> b.append('\b');
          case 'f' -> b.append('\f');
          case 'n' -> b.append('\n');
          case 'r' -> b.append('\r');
          case 't' -> b.append('\t');
          case 'u' -> {
            if (i + 4 > s.length()) throw new ParseException("a short \\u escape", i);
            try {
              b.append((char) Integer.parseInt(s.substring(i, i + 4), 16));
            } catch (NumberFormatException x) {
              throw new ParseException("a bad \\u escape", i);
            }
            i += 4;
          }
          default -> throw new ParseException("an unknown escape", i - 1);
        }
      }
    }

    Object number() {
      int start = i;
      if (s.charAt(i) == '-') i++;
      while (i < s.length() && "0123456789.eE+-".indexOf(s.charAt(i)) >= 0) i++;
      String t = s.substring(start, i);
      try {
        if (t.matches("-?(0|[1-9][0-9]{0,17})")) return Long.parseLong(t);
        if (!t.matches("-?(0|[1-9][0-9]*)(\\.[0-9]+)?([eE][+-]?[0-9]+)?")) throw new NumberFormatException();
        return Double.parseDouble(t);
      } catch (NumberFormatException x) {
        throw new ParseException("not a number", start);
      }
    }
  }
}
