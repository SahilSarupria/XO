package xoapp

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"regexp"
	"testing"
)

type conformance struct {
	Cases []struct {
		Name     string          `json:"name"`
		Manifest json.RawMessage `json:"manifest"`
		Problems []string        `json:"problems"`
	} `json:"cases"`
}

func TestConformance(t *testing.T) {
	raw, err := os.ReadFile("../conformance/cases.json")
	if err != nil {
		t.Fatal(err)
	}
	var doc conformance
	if err := json.Unmarshal(raw, &doc); err != nil {
		t.Fatal(err)
	}
	if len(doc.Cases) < 20 {
		t.Fatalf("only %d cases", len(doc.Cases))
	}
	for _, c := range doc.Cases {
		got, err := CheckManifestJSON(c.Manifest)
		if err != nil {
			t.Fatalf("%s: %v", c.Name, err)
		}
		if len(c.Problems) == 0 && len(got) != 0 {
			t.Errorf("%s: want none, got %q", c.Name, got)
		}
		for _, p := range c.Problems {
			re := regexp.MustCompile(p)
			found := false
			for _, g := range got {
				if re.MatchString(g) {
					found = true
					break
				}
			}
			if !found {
				t.Errorf("%s: /%s/ not in %q", c.Name, p, got)
			}
		}
	}
}

func TestTypedManifest(t *testing.T) {
	yes := true
	m := Manifest{
		Format: ManifestFormat, Name: "Loyalty Hub", Version: "1.0.0", System: "crm",
		Contracts: []OwnContract{{
			Name: "find_award", Family: "records", Object: "points", Verb: "find", Title: "Find an award", Verbs: []string{"find"},
			Objects: []string{"award"}, Changes: Reads,
			Inputs:  []ContractField{{Name: "Award", Type: "string", Role: "identifier", Required: &yes, Description: "the award"}},
			Outputs: []ContractField{{Name: "Points", Type: "number", Role: "quantity", Description: "how many"}},
		}},
		Operations: []Operation{{ID: "find", Capability: "own:find_award", Label: "Find an award", Method: "GET", Path: "/awards/{Award}", Outputs: map[string]string{"Points": "/points"}}},
	}
	if got := CheckManifest(m); len(got) != 0 {
		t.Fatalf("want none, got %q", got)
	}
	m.Operations[0].Method = "POST"
	if got := CheckManifest(m); len(got) != 1 || got[0] != "operation “find”: a read is a GET" {
		t.Fatalf("got %q", got)
	}
	if ApplicationSlug("Loyalty Hub 2") != "loyalty_hub" || ApplicationSlug("---") != "app" {
		t.Fatal("slug")
	}
	if OwnContractID("loyalty_hub", "records", "points", "award") != "records.loyalty_hub_points.award" {
		t.Fatal("id")
	}
	var c Changes
	if err := json.Unmarshal([]byte(`true`), &c); err == nil {
		t.Fatal("true is not what a contract does")
	}
}

func TestClient(t *testing.T) {
	var seen []string
	xo := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		seen = append(seen, r.Method+" "+r.URL.Path+" "+r.Header.Get("authorization"))
		b, _ := io.ReadAll(r.Body)
		w.Header().Set("content-type", "application/json")
		switch r.URL.Path {
		case "/apps/v1/me":
			_, _ = w.Write([]byte(`{"application":{"name":"Loyalty Hub","contracts":[{"name":"award_points","review":"accepted"}],"syncEveryMinutes":60},"decisions":[]}`))
		case "/apps/v1/events":
			w.WriteHeader(400)
			_, _ = w.Write([]byte(`{"error":{"code":"XO_INVALID_ARGUMENT","message":"not declared"}}`))
		case "/apps/v1/outcomes":
			var body struct{ Outcomes []Outcome }
			_ = json.Unmarshal(b, &body)
			_, _ = w.Write([]byte(`{"recorded":` + map[bool]string{true: "1", false: "0"}[len(body.Outcomes) == 1] + `,"unknown":[]}`))
		default:
			_, _ = w.Write([]byte(`{"decision":"d","decided":true,"answer":{"Eligible":"yes"},"decisionId":"xa.1"}`))
		}
	}))
	defer xo.Close()
	if _, err := NewClient(xo.URL, "xo_person_key"); err == nil {
		t.Fatal("a person's key is not an application's")
	}
	c, err := NewClient(xo.URL+"/", "xoapp.ws.app_000000000000000000000000.k")
	if err != nil {
		t.Fatal(err)
	}
	ctx := context.Background()
	me, err := c.Me(ctx)
	if err != nil || me.Application.Contracts[0].Review != "accepted" || me.Application.SyncEveryMinutes != 60 {
		t.Fatalf("%v %+v", err, me)
	}
	d, err := c.Decide(ctx, "d", map[string]any{"days": 3})
	if err != nil || !d.Decided || d.Answer["Eligible"] != "yes" || d.DecisionID != "xa.1" {
		t.Fatalf("%v %+v", err, d)
	}
	o, err := c.Outcomes(ctx, []Outcome{{DecisionID: "xa.1", Outcome: "confirmed"}})
	if err != nil || o.Recorded != 1 {
		t.Fatalf("%v %+v", err, o)
	}
	_, err = c.Event(ctx, "member.changed", "evt-1", map[string]any{"member_no": "M-1"})
	var xe *Error
	if !errors.As(err, &xe) || xe.Status != 400 || xe.Code != "XO_INVALID_ARGUMENT" || xe.Message != "not declared" {
		t.Fatalf("%v", err)
	}
	for _, s := range seen {
		if !regexp.MustCompile(`Bearer xoapp\.ws\.app_0+\.k$`).MatchString(s) {
			t.Fatalf("not the application's key: %s", s)
		}
	}
}
