package main

import (
	"bytes"
	"context"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"os"
	"strconv"
	"strings"

	"github.com/aurimasniekis/go-orbit/internal/store"
	"github.com/aurimasniekis/go-orbit/migrations"
	"github.com/aurimasniekis/go-x/auditchain"
)

const adminAuditUsage = `Usage: orbit admin audit verify [--head SEQ:HASH]

Checks the hash chain of the audit log and prints the number of entries and the
head, the newest entry as SEQ:HASH. Exits with an error when an entry was
edited, deleted or reordered.

The chain alone cannot show that its newest entries were removed, or that
someone rewrote all of it. Keep the head somewhere the database's writers
cannot reach, and pass it as --head later: the check then also fails unless
that entry is still there with that hash.
`

// auditHead is an entry recorded by an earlier verify.
type auditHead struct {
	seq  int64
	hash []byte
}

func parseAuditHead(s string) (*auditHead, error) {
	seq, hash, _ := strings.Cut(s, ":")
	n, err := strconv.ParseInt(seq, 10, 64)
	b, herr := hex.DecodeString(hash)
	if err != nil || herr != nil || n < 1 || len(b) != 32 {
		return nil, fmt.Errorf("invalid --head %q: want SEQ:HASH as audit verify prints it", s)
	}
	return &auditHead{seq: n, hash: b}, nil
}

func cmdAdminAudit(args []string, stdout, stderr io.Writer) error {
	if len(args) > 0 && isHelp(args[0]) {
		fmt.Fprint(stdout, adminAuditUsage)
		return nil
	}
	if len(args) == 0 || args[0] != "verify" {
		return errors.New("admin audit: expected verify")
	}
	c := newCommon("admin audit verify", stderr)
	headFlag := c.fs.String("head", "", "an earlier head (SEQ:HASH) that must still be in the chain")
	if err := c.fs.Parse(args[1:]); err != nil {
		return err
	}
	var want *auditHead
	if *headFlag != "" {
		var err error
		if want, err = parseAuditHead(*headFlag); err != nil {
			return err
		}
	}
	l, err := c.load(io.Discard)
	if err != nil {
		return err
	}
	// Only the database is opened: checking needs no secrets and writes nothing.
	// A missing file is an error, not a new database with an empty, intact chain.
	if _, err := os.Stat(l.cfg.Database.Path); err != nil {
		return err
	}
	ctx := context.Background()
	db, err := store.Open(ctx, store.Options{Path: l.cfg.Database.Path, Migrations: migrations.Main(), NoUpgrade: true})
	if err != nil {
		return err
	}
	defer db.Close()
	return verifyAudit(ctx, db.AuditChain(), want, stdout)
}

func verifyAudit(ctx context.Context, chain *auditchain.Store, want *auditHead, stdout io.Writer) error {
	if chain == nil {
		return errors.New("the database has no audit log")
	}
	res, err := chain.Verify(ctx)
	if err != nil {
		return err
	}
	if !res.OK {
		return fmt.Errorf("audit chain broken at entry %d: %s", res.BrokenAt, res.Problem)
	}
	if want != nil {
		recs, err := chain.Query(ctx, auditchain.Filter{AfterSeq: want.seq - 1, Limit: 1})
		if err != nil {
			return err
		}
		if len(recs) == 0 || recs[0].Seq != want.seq {
			return fmt.Errorf("audit chain does not match --head: entry %d is missing, the newest is %d (entries were removed, "+
				"or this is an older copy of the database)", want.seq, res.HeadSeq)
		}
		if !bytes.Equal(recs[0].Hash, want.hash) {
			return fmt.Errorf("audit chain does not match --head: entry %d has another hash (the chain was rewritten, "+
				"or it continued differently after a restore)", want.seq)
		}
	}
	head := "none"
	if res.HeadSeq > 0 {
		head = fmt.Sprintf("%d:%x", res.HeadSeq, res.HeadHash)
	}
	fmt.Fprintf(stdout, "audit chain: ok\nentries: %d\nhead: %s\n", res.Events, head)
	return nil
}
