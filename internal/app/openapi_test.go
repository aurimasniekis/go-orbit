package app

import (
	"bytes"
	"os"
	"testing"

	"gopkg.in/yaml.v3"
)

// TestOpenAPIIsCurrent keeps the committed api/openapi.yaml identical to the
// document the server publishes. Regenerate with `make gen-api`.
func TestOpenAPIIsCurrent(t *testing.T) {
	got, err := OpenAPI("v1")
	if err != nil {
		t.Fatal(err)
	}
	want, err := os.ReadFile("../../api/openapi.yaml")
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(got, want) {
		t.Fatal("api/openapi.yaml is out of date; run make gen-api")
	}
}

// TestEveryOperationDeclaresPermission checks the x-permission contract.
func TestEveryOperationDeclaresPermission(t *testing.T) {
	b, err := OpenAPI("v1")
	if err != nil {
		t.Fatal(err)
	}
	var doc struct {
		Paths map[string]map[string]map[string]any `yaml:"paths"`
	}
	if err := yaml.Unmarshal(b, &doc); err != nil {
		t.Fatal(err)
	}
	n := 0
	for path, ops := range doc.Paths {
		for method, op := range ops {
			n++
			if _, ok := op["x-permission"]; !ok {
				t.Errorf("%s %s has no x-permission", method, path)
			}
		}
	}
	if n == 0 {
		t.Fatal("no operations")
	}
}
