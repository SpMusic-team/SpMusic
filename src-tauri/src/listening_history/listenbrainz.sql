BEGIN IMMEDIATE;
CREATE TABLE lb_settings(enabled INTEGER NOT NULL);
INSERT INTO lb_settings VALUES(0);
CREATE TABLE lb_batches(id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT NOT NULL);
CREATE TABLE lb_songs(id INTEGER PRIMARY KEY, identity TEXT UNIQUE NOT NULL,
    title TEXT NOT NULL, artist TEXT NOT NULL, album TEXT NOT NULL,
    local_track INTEGER REFERENCES tracks ON DELETE SET NULL);
CREATE TABLE lb_events(id INTEGER PRIMARY KEY, account INTEGER NOT NULL, stamp INTEGER NOT NULL,
    song INTEGER NOT NULL REFERENCES lb_songs, day TEXT NOT NULL, UNIQUE(account,stamp,song));
CREATE INDEX lb_day ON lb_events(day,song);
CREATE INDEX lb_song ON lb_events(song);
CREATE TABLE lb_members(batch INTEGER REFERENCES lb_batches ON DELETE CASCADE,
    event INTEGER REFERENCES lb_events ON DELETE CASCADE, PRIMARY KEY(batch,event)) WITHOUT ROWID;
CREATE INDEX lb_event ON lb_members(event);
-- Negative IDs are reserved for imported metadata, never local file IDs.
CREATE VIEW recap_rounds AS
    SELECT id,qualified_day,track,tag FROM rounds
    UNION ALL
    SELECT -e.id,e.day,coalesce(s.local_track,-s.id),-s.id
    FROM lb_events e JOIN lb_songs s ON s.id=e.song
    WHERE (SELECT enabled FROM lb_settings);
CREATE VIEW recap_tags AS
    SELECT g.id,0 AS external,t.path,g.title,g.artist,g.album,g.genre FROM tags g JOIN tracks t ON t.id=g.track
    UNION ALL
    SELECT s.id,1,coalesce(t.path,'listenbrainz:'||s.id),s.title,s.artist,s.album,''
    FROM lb_songs s LEFT JOIN tracks t ON t.id=s.local_track;
PRAGMA user_version=3;
COMMIT;
