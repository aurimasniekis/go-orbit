package store

import (
	"database/sql/driver"
	"strings"

	"modernc.org/sqlite"
)

// FoldFunc is the SQL function orbit_fold(text): the text lower-cased with
// Unicode rules. SQLite's own lower() and LIKE fold ASCII only, so
// case-insensitive matching compares orbit_fold(column) with a pattern
// lower-cased the same way in Go (strings.ToLower).
const FoldFunc = "orbit_fold"

func init() {
	if err := sqlite.RegisterDeterministicScalarFunction(FoldFunc, 1, func(_ *sqlite.FunctionContext, args []driver.Value) (driver.Value, error) {
		switch v := args[0].(type) {
		case string:
			return strings.ToLower(v), nil
		case []byte:
			return strings.ToLower(string(v)), nil
		}
		return args[0], nil
	}); err != nil {
		panic("store: register " + FoldFunc + ": " + err.Error())
	}
}
