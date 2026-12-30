package xoapp

import (
	"encoding/json"
	"fmt"
)

// Manifest is an xo.application/1 manifest, as an application publishes it at ManifestPath.
type Manifest struct {
	Format      string        `json:"format"`
	Name        string        `json:"name"`
	Version     string        `json:"version"`
	System      string        `json:"system"`
	Description string        `json:"description,omitempty"`
	Entities    []Entity      `json:"entities,omitempty"`
	Contracts   []OwnContract `json:"contracts,omitempty"`
	Operations  []Operation   `json:"operations"`
	Events      []Event       `json:"events,omitempty"`
}

// Entity is something the application keeps, with each field's role; XO maps it onto the business's own list.
type Entity struct {
	Name   string        `json:"name"`
	Plural string        `json:"plural,omitempty"`
	Key    string        `json:"key,omitempty"`
	Fields []EntityField `json:"fields"`
}

type EntityField struct {
	Name string `json:"name"`
	Role string `json:"role"`
}

// Operation is one thing the application's API does, mapped to one of XO's contracts ("records.record.create") or to one of the
// manifest's own ("own:award_points"), with its exact request. Paths are relative to the API address.
type Operation struct {
	ID          string            `json:"id"`
	Capability  string            `json:"capability"`
	Label       string            `json:"label"`
	Method      string            `json:"method"`
	Path        string            `json:"path"`
	Query       map[string]string `json:"query,omitempty"`
	Body        map[string]string `json:"body,omitempty"`
	BodyFormat  string            `json:"bodyFormat,omitempty"`
	Outputs     map[string]string `json:"outputs"`
	MaxAmount   *float64          `json:"maxAmount,omitempty"`
	MaxRunTotal *float64          `json:"maxRunTotal,omitempty"`
}

// Event is something the application tells XO; a workflow a manager subscribes to it starts when the application sends it.
type Event struct {
	Name        string `json:"name"`
	Entity      string `json:"entity,omitempty"`
	Description string `json:"description,omitempty"`
}

// Changes says what an application's own contract does: Reads, Writes (can be changed again) or Irreversible.
type Changes string

const (
	Reads        Changes = "none"
	Writes       Changes = "write"
	Irreversible Changes = "irreversible"
)

// MarshalJSON writes a read as false, as the manifest says it.
func (c Changes) MarshalJSON() ([]byte, error) {
	switch c {
	case Reads, "":
		return []byte("false"), nil
	case Writes, Irreversible:
		return json.Marshal(string(c))
	}
	return nil, fmt.Errorf("xoapp: %q is not what a contract does (Reads, Writes or Irreversible)", string(c))
}

func (c *Changes) UnmarshalJSON(b []byte) error {
	var v any
	if err := json.Unmarshal(b, &v); err != nil {
		return err
	}
	switch x := v.(type) {
	case bool:
		if !x {
			*c = Reads
			return nil
		}
	case string:
		if x == "write" || x == "irreversible" {
			*c = Changes(x)
			return nil
		}
	}
	return fmt.Errorf(`xoapp: "changes" is false, "write" or "irreversible"`)
}

// ContractField is one input or output of an application's own contract.
type ContractField struct {
	Name        string `json:"name"`
	Type        string `json:"type"`
	Role        string `json:"role,omitempty"`
	Required    *bool  `json:"required,omitempty"`
	Description string `json:"description"`
	Says        *struct {
		Yes []string `json:"yes"`
		No  []string `json:"no"`
	} `json:"says,omitempty"`
}

// Verification is how XO checks a change happened: a receipt in the answer, or reading it back with a read.
type Verification struct {
	Kind    string   `json:"kind"`
	Field   string   `json:"field,omitempty"`
	Using   string   `json:"using,omitempty"`
	Compare []string `json:"compare,omitempty"`
	Receipt string   `json:"receipt,omitempty"`
}

// OwnContract is a contract the application defines itself, for what none of XO's contracts says. XO builds it with its own rules
// under an id carrying the application's name, and a manager reviews it before anything uses it.
type OwnContract struct {
	Name          string          `json:"name"`
	Family        string          `json:"family"`
	Object        string          `json:"object"`
	Verb          string          `json:"verb"`
	Title         string          `json:"title"`
	Verbs         []string        `json:"verbs"`
	Objects       []string        `json:"objects"`
	Changes       Changes         `json:"changes"`
	Inputs        []ContractField `json:"inputs"`
	Outputs       []ContractField `json:"outputs"`
	Verification  *Verification   `json:"verification,omitempty"`
	Undo          string          `json:"undo,omitempty"`
	Postcondition string          `json:"postcondition,omitempty"`
}
