package store

import (
	"context"
	"errors"
	"fmt"
	"sync/atomic"

	"github.com/aurimasniekis/go-x/audit"
	"github.com/aurimasniekis/go-x/auditchain"
)

// appender is the chain store AppendAudit writes with. Append works only
// through the transaction it is given, so the store made for the first
// database opened serves every database.
var appender atomic.Pointer[auditchain.Store]

// openAuditChain makes the chain store of a migrated database. It never creates
// the audit tables: the migrations do.
func (db *DB) openAuditChain(ctx context.Context) error {
	err := auditchain.Verify(ctx, db.R)
	if errors.Is(err, auditchain.ErrTableMissing) {
		return nil // other migrations than Orbit's (tests)
	}
	if err != nil {
		return err
	}
	// WithUseNumber keeps whole numbers in the details of the listing exact above 2^53.
	if db.audit, err = auditchain.New(ctx, db.db, auditchain.WithUseNumber()); err != nil {
		return err
	}
	appender.CompareAndSwap(nil, db.audit)
	return nil
}

// AuditChain reads and verifies the audit log. It is nil for a database that
// has none.
func (db *DB) AuditChain() *auditchain.Store { return db.audit }

// AppendAudit adds e to the audit chain in tx. It takes a transaction, not an
// Execer: two appends outside one read the same head, and one of them is lost.
func AppendAudit(ctx context.Context, tx *Tx, e audit.Event) error {
	s := appender.Load()
	if s == nil {
		return errors.New("audit: no database with an audit log is open")
	}
	if _, err := s.Append(ctx, tx, e); err != nil {
		return fmt.Errorf("audit: %w", err)
	}
	return nil
}
