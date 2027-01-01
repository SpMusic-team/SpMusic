BEGIN IMMEDIATE;
CREATE TABLE meta(id INTEGER PRIMARY KEY CHECK(id=1),enabled INTEGER NOT NULL,epoch INTEGER NOT NULL);
INSERT INTO meta VALUES(1,1,0);
CREATE TABLE tracks(id INTEGER PRIMARY KEY,path TEXT NOT NULL UNIQUE);
CREATE TABLE tags(
    id INTEGER PRIMARY KEY,track INTEGER NOT NULL REFERENCES tracks,
    title TEXT NOT NULL,artist TEXT NOT NULL,album TEXT NOT NULL,genre TEXT NOT NULL,
    UNIQUE(track,title,artist,album,genre)
);
CREATE TABLE rounds(
    id INTEGER PRIMARY KEY AUTOINCREMENT,token TEXT NOT NULL UNIQUE,revision INTEGER NOT NULL,
    track INTEGER NOT NULL REFERENCES tracks,tag INTEGER NOT NULL REFERENCES tags,
    threshold INTEGER NOT NULL,qualified_at INTEGER,qualified_day TEXT
);
CREATE INDEX rounds_day ON rounds(qualified_day,track);
CREATE INDEX rounds_track ON rounds(track,id);
CREATE INDEX rounds_tag ON rounds(tag);
CREATE TABLE parts(
    round_id INTEGER NOT NULL REFERENCES rounds(id) ON DELETE CASCADE,seq INTEGER NOT NULL,
    day TEXT NOT NULL,hour INTEGER NOT NULL,offset INTEGER NOT NULL,
    start INTEGER NOT NULL,end INTEGER NOT NULL,ms INTEGER NOT NULL,
    PRIMARY KEY(round_id,seq)
) WITHOUT ROWID;
CREATE INDEX parts_day ON parts(day,hour,round_id);
PRAGMA user_version=1;
COMMIT;
