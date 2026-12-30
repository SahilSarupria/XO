package xoapp

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"
)

// Error is XO refusing a request: its HTTP status, its error code and its message.
type Error struct {
	Status  int
	Code    string
	Message string
}

func (e *Error) Error() string { return fmt.Sprintf("XO %d %s: %s", e.Status, e.Code, e.Message) }

// Client calls XO's app-facing API with the application's own key (xoapp.…, shown once when a manager attached the
// application; a manager can give it a new one). BaseURL is XO's API address.
type Client struct {
	base string
	key  string
	HTTP *http.Client
}

// NewClient refuses a key that is not one XO gives an application.
func NewClient(baseURL, key string) (*Client, error) {
	if !strings.HasPrefix(key, "xoapp.") {
		return nil, errors.New(`xoapp: that is not a key XO gives an application (it starts with "xoapp.")`)
	}
	return &Client{base: strings.TrimRight(baseURL, "/"), key: key, HTTP: &http.Client{Timeout: 30 * time.Second}}, nil
}

func (c *Client) call(ctx context.Context, method, path string, body any, out any) error {
	var r io.Reader
	if body != nil {
		b, err := json.Marshal(body)
		if err != nil {
			return err
		}
		r = bytes.NewReader(b)
	}
	req, err := http.NewRequestWithContext(ctx, method, c.base+path, r)
	if err != nil {
		return err
	}
	req.Header.Set("authorization", "Bearer "+c.key)
	req.Header.Set("accept", "application/json")
	if body != nil {
		req.Header.Set("content-type", "application/json")
	}
	res, err := c.HTTP.Do(req)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	raw, err := io.ReadAll(io.LimitReader(res.Body, 16<<20))
	if err != nil {
		return err
	}
	if res.StatusCode < 200 || res.StatusCode >= 300 {
		var e struct {
			Error struct {
				Code    string `json:"code"`
				Message string `json:"message"`
			} `json:"error"`
		}
		_ = json.Unmarshal(raw, &e)
		if e.Error.Code == "" {
			e.Error.Code = "XO_ERROR"
		}
		if e.Error.Message == "" {
			e.Error.Message = fmt.Sprintf("XO answered %d", res.StatusCode)
		}
		return &Error{Status: res.StatusCode, Code: e.Error.Code, Message: e.Error.Message}
	}
	if out == nil || len(raw) == 0 {
		return nil
	}
	if err := json.Unmarshal(raw, out); err != nil {
		return &Error{Status: res.StatusCode, Code: "XO_BAD_RESPONSE", Message: "XO answered with something that is not JSON"}
	}
	return nil
}

// ContractReview is one of the application's own contracts as XO keeps it, and whether a manager accepted it.
type ContractReview struct {
	Name       string `json:"name"`
	Capability string `json:"capability"`
	Title      string `json:"title"`
	Digest     string `json:"digest"`
	Review     string `json:"review"`
	ReviewedAt string `json:"reviewedAt,omitempty"`
}

// Me is what XO knows of the application, and the decisions it may ask for.
type Me struct {
	Application struct {
		Name             string           `json:"name"`
		Version          string           `json:"version"`
		Events           []Event          `json:"events"`
		Contracts        []ContractReview `json:"contracts"`
		SyncEveryMinutes int              `json:"syncEveryMinutes"`
	} `json:"application"`
	Decisions []struct {
		Decision string `json:"decision"`
		Package  string `json:"package"`
		Version  string `json:"version"`
		Title    string `json:"title"`
		Facts    []struct {
			Name string `json:"name"`
			Type string `json:"type"`
		} `json:"facts"`
	} `json:"decisions"`
}

// Decision is one decision's result: its answers by name, and "Decided by" (the rules that applied, or why there is none).
type Decision struct {
	Decision string            `json:"decision"`
	Package  string            `json:"package"`
	Version  string            `json:"version"`
	Decided  bool              `json:"decided"`
	Answer   map[string]string `json:"answer"`
	Withheld string            `json:"withheld,omitempty"`
}

// Agreement is where several decisions' yes/no answers agree (a disagreement is reported, never settled).
type Agreement struct {
	Answer string            `json:"answer"`
	Values map[string]string `json:"values"`
	Agree  bool              `json:"agree"`
}

func (c *Client) Me(ctx context.Context) (*Me, error) {
	var out Me
	return &out, c.call(ctx, http.MethodGet, "/apps/v1/me", nil, &out)
}

// Decide asks for one decision over the facts given, under the organisation's rules and the deciding XO's safety rules.
func (c *Client) Decide(ctx context.Context, decision string, facts map[string]any) (*struct {
	Decision
	DecisionID string      `json:"decisionId"`
	Agreement  []Agreement `json:"agreement"`
}, error) {
	var out struct {
		Decision
		DecisionID string      `json:"decisionId"`
		Agreement  []Agreement `json:"agreement"`
	}
	return &out, c.call(ctx, http.MethodPost, "/apps/v1/decide", map[string]any{"decision": decision, "facts": facts}, &out)
}

// DecideAll asks for several decisions over the same facts.
func (c *Client) DecideAll(ctx context.Context, decisions []string, facts map[string]any) (*struct {
	Results   []Decision  `json:"results"`
	Agreement []Agreement `json:"agreement"`
}, error) {
	var out struct {
		Results   []Decision  `json:"results"`
		Agreement []Agreement `json:"agreement"`
	}
	return &out, c.call(ctx, http.MethodPost, "/apps/v1/decide", map[string]any{"decisions": decisions, "facts": facts}, &out)
}

// Outcome is how a decision XO gave turned out: "confirmed" or "corrected".
type Outcome struct {
	DecisionID string `json:"decisionId"`
	Outcome    string `json:"outcome"`
}

func (c *Client) Outcomes(ctx context.Context, outcomes []Outcome) (*struct {
	Recorded int      `json:"recorded"`
	Unknown  []string `json:"unknown"`
}, error) {
	var out struct {
		Recorded int      `json:"recorded"`
		Unknown  []string `json:"unknown"`
	}
	return &out, c.call(ctx, http.MethodPost, "/apps/v1/outcomes", map[string]any{"outcomes": outcomes}, &out)
}

// EventResult is what an event started: runs, the workflows it skipped and why.
type EventResult struct {
	Accepted  bool `json:"accepted"`
	Duplicate bool `json:"duplicate,omitempty"`
	Started   []struct {
		WorkflowID string `json:"workflowId"`
		RunID      string `json:"runId"`
		State      string `json:"state"`
	} `json:"started"`
	Skipped []struct {
		WorkflowID string `json:"workflowId"`
		Why        string `json:"why"`
	} `json:"skipped"`
	Focus string `json:"focus,omitempty"`
}

// Event sends an event the manifest declares. id makes a retry safe (the same id twice starts nothing more); data carrying the
// event's entity key focuses the run on that record. Either may be empty.
func (c *Client) Event(ctx context.Context, event, id string, data map[string]any) (*EventResult, error) {
	body := map[string]any{"event": event}
	if id != "" {
		body["id"] = id
	}
	if data != nil {
		body["data"] = data
	}
	var out EventResult
	return &out, c.call(ctx, http.MethodPost, "/apps/v1/events", body, &out)
}

// Changed tells XO the manifest changed; XO fetches it and proposes any change to a manager.
func (c *Client) Changed(ctx context.Context) (*struct {
	Changed bool   `json:"changed"`
	Note    string `json:"note"`
}, error) {
	var out struct {
		Changed bool   `json:"changed"`
		Note    string `json:"note"`
	}
	return &out, c.call(ctx, http.MethodPost, "/apps/v1/changed", nil, &out)
}
