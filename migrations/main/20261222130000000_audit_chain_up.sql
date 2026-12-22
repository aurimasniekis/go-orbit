-- The audit log becomes a hash chain (go-x auditchain). The chain starts
-- empty: the old entries are not carried over, and the copy of the database
-- made before the upgrade keeps them.
-- The statements are auditchain.Schema.
CREATE TABLE IF NOT EXISTS audit_events (
	seq INTEGER PRIMARY KEY,
	id TEXT NOT NULL UNIQUE,
	at INTEGER NOT NULL,
	action TEXT NOT NULL,
	outcome TEXT NOT NULL,
	reason TEXT NOT NULL,
	actor_kind TEXT NOT NULL,
	actor_id TEXT NOT NULL,
	actor_name TEXT NOT NULL,
	actor_via TEXT NOT NULL,
	actor_run TEXT NOT NULL,
	actor_channel TEXT NOT NULL,
	target_kind TEXT NOT NULL,
	target_id TEXT NOT NULL,
	target_name TEXT NOT NULL,
	request_id TEXT NOT NULL,
	correlation_id TEXT NOT NULL,
	ip TEXT NOT NULL,
	user_agent TEXT NOT NULL,
	via TEXT NOT NULL,
	details TEXT NOT NULL,
	sealed BLOB NOT NULL,
	prev_hash BLOB NOT NULL,
	hash BLOB NOT NULL
) STRICT;
CREATE TABLE IF NOT EXISTS audit_prune (
	id INTEGER PRIMARY KEY CHECK (id = 1),
	through_seq INTEGER NOT NULL,
	through_hash BLOB NOT NULL,
	through_at INTEGER NOT NULL,
	pruned INTEGER NOT NULL
) STRICT;
CREATE INDEX IF NOT EXISTS audit_events_at ON audit_events (at);
CREATE INDEX IF NOT EXISTS audit_events_action ON audit_events (action, seq);
CREATE INDEX IF NOT EXISTS audit_events_actor ON audit_events (actor_id, seq);
CREATE INDEX IF NOT EXISTS audit_events_target ON audit_events (target_kind, target_id, seq);

DROP TABLE audit_log;
