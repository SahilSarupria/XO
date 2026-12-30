// Package xoapp is for an application that plugs into XO (ADR 0093, 0094, C9), with Go's standard library only.
//
// 1. Describe the application: publish an xo.application/1 manifest at <your API address>/.well-known/xo-application.json.
// CheckManifest says, before XO does, what XO would refuse: each operation names one of XO's capability contracts or one the
// manifest defines itself ("capability": "own:<name>"), a read is a GET and a change is not, every required input is sent, money
// has its limits, and the application's own contracts keep XO's rules (a change says how XO checks it happened, never moves money,
// and names only contracts that exist). XO checks the same again when the application is attached; nothing here is trusted.
//
// 2. Use XO: Client calls XO's app-facing API (/apps/v1) with the key XO gave the application when a manager attached it.
//
// The contracts checked against are XO's own, embedded from catalogue.json (generated from XO's capability registry; a test in XO
// fails when it differs). The same checks and cases exist in the TypeScript, Python and Java SDKs.
package xoapp

import (
	_ "embed"
	"encoding/json"
	"fmt"
	"regexp"
	"sort"
	"strings"
	"sync"
)

const (
	ManifestPath    = "/.well-known/xo-application.json"
	ManifestFormat  = "xo.application/1"
	MaxOwnContracts = 20
)

//go:embed catalogue.json
var catalogueJSON []byte

// Field is one input or output of a contract.
type Field struct {
	Name     string `json:"name"`
	Required *bool  `json:"required,omitempty"`
	Role     string `json:"role,omitempty"`
	Type     string `json:"type,omitempty"`
}

// Contract is one of XO's capability contracts, as an SDK checks against it.
type Contract struct {
	ID           string          `json:"id"`
	Family       string          `json:"family"`
	Title        string          `json:"title"`
	Permission   string          `json:"permission"`
	SideEffect   string          `json:"sideEffect"`
	Inputs       []Field         `json:"inputs"`
	Outputs      []Field         `json:"outputs"`
	MoneyInput   string          `json:"moneyInput,omitempty"`
	Verification json.RawMessage `json:"verification"`
}

// Catalogue is XO's contracts, with the families, roles and value types a contract may use.
type Catalogue struct {
	Format    string     `json:"format"`
	Families  []string   `json:"families"`
	Roles     []string   `json:"roles"`
	Types     []string   `json:"types"`
	Contracts []Contract `json:"contracts"`
}

var (
	catOnce sync.Once
	cat     Catalogue
)

// XoCatalogue is the embedded catalogue of XO's contracts.
func XoCatalogue() Catalogue {
	catOnce.Do(func() {
		if err := json.Unmarshal(catalogueJSON, &cat); err != nil {
			panic("xoapp: the embedded catalogue is not JSON: " + err.Error())
		}
	})
	return cat
}

var (
	reName    = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9 ._-]{0,59}$`)
	reVersion = regexp.MustCompile(`^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]{1,30})?$`)
	reOpID    = regexp.MustCompile(`^[a-z][a-z0-9_.-]{0,59}$`)
	reEvent   = regexp.MustCompile(`^[a-z][a-z0-9_.-]{0,79}$`)
	reOwnName = regexp.MustCompile(`^[a-z][a-z0-9_]{0,39}$`)
	reWord    = regexp.MustCompile(`^[a-z][a-z_]{0,29}$`)
	reTmpl    = regexp.MustCompile(`\{([^{}]{1,60})\}`)
	reBadPath = regexp.MustCompile(`[?#\s\\]|\.\.`)
	reNonLow  = regexp.MustCompile(`[^a-z]+`)
	xoOwn     = []string{"workspace.read", "workspace.write", "workspace.author", "model.use", "workspace.review"}
)

// ApplicationSlug is the application's name as its own contracts' ids carry it: lower-case letters and underscores.
func ApplicationSlug(name string) string {
	s := strings.Trim(reNonLow.ReplaceAllString(strings.ToLower(name), "_"), "_")
	if len(s) > 30 {
		s = s[:30]
	}
	s = strings.TrimRight(s, "_")
	if s == "" {
		return "app"
	}
	return s
}

// OwnContractID is the id XO gives an application's own contract: <family>.<application>_<object>.<verb>.
func OwnContractID(slug, family, object, verb string) string {
	return fmt.Sprintf("%s.%s_%s.%s", family, slug, object, verb)
}

func xoContract(id string) *Contract {
	c := XoCatalogue()
	for i := range c.Contracts {
		if c.Contracts[i].ID == id {
			return &c.Contracts[i]
		}
	}
	return nil
}

// ---- the generic JSON view the checks read (so a malformed manifest is said, never a panic)

type obj = map[string]any

func str(v any) (string, bool) { s, ok := v.(string); return s, ok }
func list(v any) ([]any, bool) { l, ok := v.([]any); return l, ok }
func asObj(v any) obj {
	if o, ok := v.(obj); ok {
		return o
	}
	return obj{}
}
func has(xs []string, x string) bool {
	for _, y := range xs {
		if y == x {
			return true
		}
	}
	return false
}
func show(v any) string {
	if v == nil {
		return "undefined"
	}
	if s, ok := v.(string); ok {
		return s
	}
	b, _ := json.Marshal(v)
	return string(b)
}
func wordsOK(v any) bool {
	l, ok := list(v)
	if !ok || len(l) == 0 || len(l) > 12 {
		return false
	}
	for _, w := range l {
		s, ok := str(w)
		if !ok || strings.TrimSpace(s) == "" || len([]rune(s)) > 40 {
			return false
		}
	}
	return true
}
func names(t string) []string {
	var out []string
	for _, m := range reTmpl.FindAllStringSubmatch(t, -1) {
		inner := m[1]
		if i := strings.LastIndex(inner, "|"); i >= 0 {
			inner = inner[:i]
		}
		out = append(out, inner)
	}
	return out
}

type builtField struct {
	name     string
	required bool
	role     string
	says     bool
}
type built struct {
	id, title, family, permission, sideEffect string
	inputs, outputs                           []builtField
	vKind, vField, vUsing, vReceipt           string
	hasReceipt                                bool
	compare                                   []string
	undo                                      string
	moneyInput                                string
}

func ownContracts(appName string, decls []obj) (map[string]*built, []string) {
	c := XoCatalogue()
	slug := ApplicationSlug(appName)
	var problems []string
	say := func(name, p string) {
		if name != "" {
			problems = append(problems, fmt.Sprintf("contract “%s”: %s", name, p))
		} else {
			problems = append(problems, p)
		}
	}
	if len(decls) > MaxOwnContracts {
		say("", fmt.Sprintf("an application defines at most %d contracts of its own", MaxOwnContracts))
		decls = decls[:MaxOwnContracts]
	}
	byName := map[string]obj{}
	var order []string
	for _, d := range decls {
		n, ok := str(d["name"])
		switch {
		case !ok || !reOwnName.MatchString(n):
			say(show(d["name"]), "its name uses lower-case letters, digits and underscores")
		case byName[n] != nil:
			say(n, "it is defined twice")
		default:
			byName[n] = d
			order = append(order, n)
		}
	}
	wellNamed := func(d obj) bool {
		o, ok1 := str(d["object"])
		v, ok2 := str(d["verb"])
		f, _ := str(d["family"])
		return ok1 && ok2 && reWord.MatchString(o) && reWord.MatchString(v) && has(c.Families, f)
	}
	idOf := func(ref string) string {
		if !strings.HasPrefix(ref, "own:") {
			if xoContract(ref) != nil {
				return ref
			}
			return ""
		}
		d := byName[ref[4:]]
		if d == nil || !wellNamed(d) {
			return ""
		}
		f, _ := str(d["family"])
		o, _ := str(d["object"])
		v, _ := str(d["verb"])
		return OwnContractID(slug, f, o, v)
	}
	builtBy := map[string]*built{}
	var builtOrder []string
	for _, name := range order {
		d := byName[name]
		var own []string
		fam, _ := str(d["family"])
		if !has(c.Families, fam) || fam == "data" || fam == "orchestration" {
			own = append(own, fmt.Sprintf("“%s” is not a family an application's contract belongs to", show(d["family"])))
		}
		if o, ok := str(d["object"]); !ok || !reWord.MatchString(o) {
			own = append(own, "its object is one lower-case word (letters and underscores)")
		}
		if v, ok := str(d["verb"]); !ok || !reWord.MatchString(v) {
			own = append(own, "its verb is one lower-case word (letters and underscores)")
		}
		title, ok := str(d["title"])
		if !ok || strings.TrimSpace(title) == "" || len([]rune(title)) > 120 {
			own = append(own, "its title is text of up to 120 characters")
		}
		if !wordsOK(d["verbs"]) {
			own = append(own, "it names 1 to 12 verbs a goal would use")
		}
		if !wordsOK(d["objects"]) {
			own = append(own, "it names 1 to 12 objects a goal would use")
		}
		changes := ""
		switch ch := d["changes"].(type) {
		case bool:
			if !ch {
				changes = "none"
			}
		case string:
			if ch == "write" || ch == "irreversible" {
				changes = ch
			}
		}
		if changes == "" {
			own = append(own, `"changes" is false, "write" or "irreversible"`)
		}
		fieldsOK := func(v any, what string) ([]obj, bool) {
			l, ok := list(v)
			if !ok || len(l) > 30 {
				own = append(own, fmt.Sprintf("its %s are a list of at most 30", what))
				return nil, false
			}
			var fs []obj
			for _, x := range l {
				f := asObj(x)
				fs = append(fs, f)
				fname, ok := str(f["name"])
				if !ok || strings.TrimSpace(fname) == "" || len([]rune(fname)) > 60 {
					own = append(own, fmt.Sprintf("a field of its %s has no name", what))
				}
				if t, _ := str(f["type"]); !has(c.Types, t) {
					own = append(own, fmt.Sprintf("“%s” has no type XO knows", show(f["name"])))
				}
				if r, present := f["role"]; present && r != nil {
					if rs, _ := str(r); !has(c.Roles, rs) {
						own = append(own, fmt.Sprintf("“%s” has the unknown role “%s”", show(f["name"]), show(r)))
					}
				}
				if desc, ok := str(f["description"]); !ok || len([]rune(desc)) > 200 {
					own = append(own, fmt.Sprintf("“%s” needs a description", show(f["name"])))
				}
			}
			return fs, true
		}
		inputs, inputsOK := fieldsOK(d["inputs"], "inputs")
		outputs, outputsOK := fieldsOK(d["outputs"], "outputs")
		v, hasV := d["verification"]
		if v == nil {
			hasV = false
		}
		undoRaw, hasUndo := d["undo"]
		if undoRaw == nil {
			hasUndo = false
		}
		if changes != "none" && changes != "" && inputsOK {
			for _, i := range inputs {
				if r, _ := str(i["role"]); r == "money" {
					own = append(own, "an application's own contract does not move money: map a payment onto XO's payment contracts, which have limits")
					break
				}
			}
		}
		if changes == "none" && (hasV || hasUndo) {
			own = append(own, "a read is not verified or undone")
		}
		if changes != "none" && changes != "" && !hasV {
			own = append(own, "a change says how XO checks it happened (a receipt, or reading it back)")
		}
		if changes == "irreversible" && hasUndo {
			own = append(own, "what cannot be taken back has no undo")
		}
		vo, vIsObj := v.(obj)
		vKind, _ := str(vo["kind"])
		if hasV && (!vIsObj || (vKind != "receipt" && vKind != "read_back")) {
			own = append(own, `its verification is { "kind": "receipt", "field" } or { "kind": "read_back", "using", "compare" }`)
		}
		var compare []string
		if vKind == "read_back" {
			l, ok := list(vo["compare"])
			if !ok {
				own = append(own, "a read-back says which inputs it compares")
			}
			for _, k := range l {
				if s, ok := str(k); ok {
					compare = append(compare, s)
				} else {
					own = append(own, "a read-back says which inputs it compares")
					break
				}
			}
		}
		using := ""
		if vKind == "read_back" {
			using = idOf(show(vo["using"]))
			if using == "" {
				own = append(own, fmt.Sprintf("it is read back with “%s”, which is neither one of its own contracts nor one of XO's", show(vo["using"])))
			}
		}
		undo := ""
		if hasUndo {
			undo = idOf(show(undoRaw))
			if undo == "" {
				own = append(own, fmt.Sprintf("it is undone with “%s”, which is neither one of its own contracts nor one of XO's", show(undoRaw)))
			}
		}
		if len(own) > 0 || !inputsOK || !outputsOK {
			for _, p := range own {
				say(name, p)
			}
			continue
		}
		toFields := func(fs []obj, input bool) []builtField {
			var out []builtField
			for _, f := range fs {
				n, _ := str(f["name"])
				r, _ := str(f["role"])
				req := input
				if b, ok := f["required"].(bool); ok {
					req = b
				}
				_, says := f["says"]
				out = append(out, builtField{name: strings.TrimSpace(n), required: req, role: r, says: says && f["says"] != nil})
			}
			return out
		}
		object, _ := str(d["object"])
		verb, _ := str(d["verb"])
		b := &built{
			id:         OwnContractID(slug, fam, object, verb),
			title:      strings.TrimSpace(title),
			family:     fam,
			sideEffect: changes,
			inputs:     toFields(inputs, true),
			outputs:    toFields(outputs, false),
			undo:       undo,
		}
		if changes == "none" {
			b.permission = fam + ".read"
			b.vKind = "none"
		} else {
			b.permission = fam + ".write"
			b.vKind = vKind
			b.vField, _ = str(vo["field"])
			b.vUsing = using
			b.compare = compare
			if r, ok := str(vo["receipt"]); ok {
				b.vReceipt, b.hasReceipt = r, true
			}
		}
		builtBy[name] = b
		builtOrder = append(builtOrder, name)
	}
	sideEffect := func(id string) string {
		for _, b := range builtBy {
			if b.id == id {
				return b.sideEffect
			}
		}
		if x := xoContract(id); x != nil {
			return x.SideEffect
		}
		return ""
	}
	ok := map[string]*built{}
	for _, name := range builtOrder {
		b := builtBy[name]
		var found []string
		for _, f := range append(append([]builtField{}, b.inputs...), b.outputs...) {
			if f.says && f.role != "flag" {
				found = append(found, fmt.Sprintf("“%s” has yes/no words but is not a flag", f.name))
			}
		}
		seen := map[string]bool{}
		inputs := map[string]bool{}
		for _, f := range b.inputs {
			if seen[f.name] {
				found = append(found, fmt.Sprintf("the input “%s” is declared twice", f.name))
			}
			seen[f.name] = true
			inputs[f.name] = true
		}
		outputs := map[string]bool{}
		for _, f := range b.outputs {
			outputs[f.name] = true
		}
		if b.vKind == "read_back" {
			if se := sideEffect(b.vUsing); se != "" && se != "none" {
				found = append(found, "a read-back must itself be a read")
			}
			for _, k := range b.compare {
				if !inputs[k] {
					found = append(found, fmt.Sprintf("the read-back compares “%s”, which is not an input", k))
				}
			}
			if b.hasReceipt && !outputs[b.vReceipt] {
				found = append(found, fmt.Sprintf("its receipt “%s” is not an output", b.vReceipt))
			}
		}
		if b.vKind == "receipt" && !outputs[b.vField] {
			found = append(found, fmt.Sprintf("its receipt “%s” is not an output", b.vField))
		}
		if b.undo != "" && sideEffect(b.undo) == "none" {
			found = append(found, fmt.Sprintf("it is undone by “%s”, which changes nothing", b.undo))
		}
		if xoContract(b.id) != nil {
			found = append(found, "its id is one of XO’s own contracts")
		}
		for _, p := range found {
			say(name, p)
		}
		if len(found) == 0 {
			ok[name] = b
		}
	}
	return ok, problems
}

// shape is what an operation's checks need of its contract, XO's or the application's own.
type shape struct {
	id, family, permission, sideEffect, moneyInput, receipt string
	inputs                                                  []builtField
	outputs                                                 map[string]bool
}

func shapeOfXo(c *Contract) shape {
	s := shape{id: c.ID, family: c.Family, permission: c.Permission, sideEffect: c.SideEffect, moneyInput: c.MoneyInput, outputs: map[string]bool{}}
	for _, i := range c.Inputs {
		s.inputs = append(s.inputs, builtField{name: i.Name, required: i.Required != nil && *i.Required})
	}
	for _, o := range c.Outputs {
		s.outputs[o.Name] = true
	}
	var v struct {
		Kind  string `json:"kind"`
		Field string `json:"field"`
	}
	if json.Unmarshal(c.Verification, &v) == nil && v.Kind == "receipt" {
		s.receipt = v.Field
	}
	return s
}

func shapeOfOwn(b *built) shape {
	s := shape{id: b.id, family: b.family, permission: b.permission, sideEffect: b.sideEffect, inputs: b.inputs, outputs: map[string]bool{}}
	for _, o := range b.outputs {
		s.outputs[o.name] = true
	}
	if b.vKind == "receipt" {
		s.receipt = b.vField
	}
	return s
}

// CheckManifestJSON says what XO would refuse in a manifest given as JSON, each in words; none when XO would accept it.
func CheckManifestJSON(raw []byte) ([]string, error) {
	var m any
	if err := json.Unmarshal(raw, &m); err != nil {
		return nil, err
	}
	o, ok := m.(obj)
	if !ok {
		return []string{"the manifest is not a JSON object"}, nil
	}
	return checkManifest(o), nil
}

// CheckManifest says what XO would refuse in a manifest, each in words; none when XO would accept it. It checks the shape, the
// application's own contracts, and each operation against its contract; it cannot tell whether the application's API really
// answers as declared (a manager checks that, operation by operation).
func CheckManifest(m Manifest) []string {
	raw, err := json.Marshal(m)
	if err != nil {
		return []string{"the manifest cannot be written as JSON: " + err.Error()}
	}
	out, err := CheckManifestJSON(raw)
	if err != nil {
		return []string{err.Error()}
	}
	return out
}

func checkManifest(m obj) []string {
	var out []string
	if f, _ := str(m["format"]); f != ManifestFormat {
		out = append(out, fmt.Sprintf(`"format" is "%s"`, ManifestFormat))
	}
	name, _ := str(m["name"])
	if !reName.MatchString(name) {
		out = append(out, `"name" uses letters, digits, spaces, dots, dashes and underscores`)
	}
	if v, ok := str(m["version"]); !ok || !reVersion.MatchString(v) {
		out = append(out, `"version" is a semantic version (2.1.0)`)
	}
	var decls []obj
	declared := map[string]bool{}
	if raw, present := m["contracts"]; present && raw != nil {
		l, ok := list(raw)
		if !ok || len(l) > MaxOwnContracts {
			out = append(out, fmt.Sprintf(`"contracts" is a list of at most %d`, MaxOwnContracts))
		}
		for _, d := range l {
			o := asObj(d)
			decls = append(decls, o)
			if n, ok := str(o["name"]); ok {
				declared[n] = true
			}
		}
	}
	own, problems := ownContracts(name, decls)
	out = append(out, problems...)
	nXo := len(XoCatalogue().Contracts)
	ids := map[string]bool{}
	ops, _ := list(m["operations"])
	for _, x := range ops {
		o := asObj(x)
		oid, _ := str(o["id"])
		at := fmt.Sprintf("operation “%s”", show(o["id"]))
		if !reOpID.MatchString(oid) {
			out = append(out, at+": its id uses lower-case letters, digits, dots, dashes and underscores")
		}
		if ids[oid] {
			out = append(out, at+" is declared twice")
		}
		ids[oid] = true
		capability, _ := str(o["capability"])
		var c *shape
		if strings.HasPrefix(capability, "own:") {
			ownName := capability[4:]
			if b := own[ownName]; b != nil {
				s := shapeOfOwn(b)
				c = &s
			} else if declared[ownName] {
				out = append(out, fmt.Sprintf("%s: its contract “%s” has problems (above)", at, ownName))
				continue
			} else {
				out = append(out, fmt.Sprintf(`%s: “%s” is not one of the manifest's "contracts"`, at, capability))
				continue
			}
		} else if x := xoContract(capability); x != nil {
			s := shapeOfXo(x)
			c = &s
		} else {
			out = append(out, fmt.Sprintf("%s: “%s” is not one of XO's capability contracts (%d exist)", at, capability, nXo))
			continue
		}
		if c.family == "orchestration" || has(xoOwn, c.permission) {
			out = append(out, fmt.Sprintf("%s: “%s” is something XO does itself", at, capability))
		}
		method, _ := str(o["method"])
		if c.sideEffect == "none" && method != "GET" {
			out = append(out, at+": a read is a GET")
		}
		if c.sideEffect != "none" && method == "GET" {
			out = append(out, at+": a change is not a GET")
		}
		path, _ := str(o["path"])
		templates := []string{path}
		for _, k := range []string{"query", "body"} {
			for _, v := range asObj(o[k]) {
				if s, ok := str(v); ok {
					templates = append(templates, s)
				}
			}
		}
		sent := map[string]bool{}
		for _, t := range templates {
			for _, n := range names(t) {
				sent[n] = true
			}
		}
		inputs := map[string]bool{}
		for _, i := range c.inputs {
			inputs[i.name] = true
			if i.required && !sent[i.name] {
				out = append(out, fmt.Sprintf("%s: it never sends “%s”, which %s needs", at, i.name, c.id))
			}
		}
		var sentNames []string
		for k := range sent {
			sentNames = append(sentNames, k)
		}
		sort.Strings(sentNames)
		for _, k := range sentNames {
			if !inputs[k] {
				out = append(out, fmt.Sprintf("%s: “{%s}” is not an input of %s", at, k, c.id))
			}
		}
		outs := asObj(o["outputs"])
		var outNames []string
		for k := range outs {
			outNames = append(outNames, k)
		}
		sort.Strings(outNames)
		for _, k := range outNames {
			if !c.outputs[k] {
				out = append(out, fmt.Sprintf("%s: “%s” is not an output of %s", at, k, c.id))
			}
		}
		if c.moneyInput != "" && (o["maxAmount"] == nil || o["maxRunTotal"] == nil) {
			out = append(out, at+`: it moves money, so it needs "maxAmount" and "maxRunTotal"`)
		}
		if c.receipt != "" {
			if _, ok := outs[c.receipt]; !ok {
				out = append(out, fmt.Sprintf("%s: say where “%s” is in the answer: XO checks it to know the change happened", at, c.receipt))
			}
		}
		if !strings.HasPrefix(path, "/") {
			out = append(out, at+": its path starts with /")
		} else if reBadPath.MatchString(path) {
			out = append(out, at+": its path holds no query, spaces or ..")
		}
	}
	entities := map[string]bool{}
	ents, _ := list(m["entities"])
	for _, e := range ents {
		if n, ok := str(asObj(e)["name"]); ok {
			entities[n] = true
		}
	}
	events := map[string]bool{}
	evs, _ := list(m["events"])
	for _, x := range evs {
		e := asObj(x)
		en, _ := str(e["name"])
		if !reEvent.MatchString(en) {
			out = append(out, fmt.Sprintf("event “%s”: its name uses lower-case letters, digits, dots, dashes and underscores", show(e["name"])))
		}
		if events[en] {
			out = append(out, fmt.Sprintf("event “%s” is declared twice", en))
		}
		events[en] = true
		if ent, present := e["entity"]; present && ent != nil {
			if s, _ := str(ent); !entities[s] {
				out = append(out, fmt.Sprintf("event “%s”: no entity is named “%s”", en, show(ent)))
			}
		}
	}
	return out
}
