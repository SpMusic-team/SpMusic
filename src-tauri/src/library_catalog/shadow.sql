PRAGMA user_version=1;
CREATE TABLE songs(
    song_id TEXT PRIMARY KEY NOT NULL DEFAULT ('song-' || lower(hex(randomblob(16)))),
    path TEXT NOT NULL UNIQUE,
    legacy_id TEXT
);
CREATE INDEX legacy_lookup ON songs(legacy_id);
CREATE TABLE candidates(
    legacy_id TEXT NOT NULL,
    path TEXT NOT NULL REFERENCES songs(path),
    PRIMARY KEY(legacy_id,path)
);
CREATE TABLE records(
    domain TEXT NOT NULL, ordinal INTEGER NOT NULL,
    payload TEXT NOT NULL, path TEXT, legacy_id TEXT,
    plays INTEGER, played_at REAL, song_id TEXT REFERENCES songs,
    PRIMARY KEY(domain,ordinal)
);
-- Mirror readMostPlayed: latest timestamp wins, then largest count. Never sum history rounds.
CREATE VIEW baseline AS
SELECT song_id,plays,played_at FROM (
    SELECT *,row_number() OVER (PARTITION BY path ORDER BY played_at DESC,plays DESC,ordinal) AS rank
    FROM records WHERE domain='most-played'
) WHERE rank=1;
