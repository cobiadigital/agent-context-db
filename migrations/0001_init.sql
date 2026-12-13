-- Page Library schema: topics, pages, and an FTS5 index over pages.

CREATE TABLE topics (
  id         INTEGER PRIMARY KEY,
  name       TEXT NOT NULL UNIQUE COLLATE NOCASE,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE pages (
  id          INTEGER PRIMARY KEY,
  topic_id    INTEGER NOT NULL REFERENCES topics(id),
  url         TEXT NOT NULL,
  title       TEXT NOT NULL DEFAULT '',
  markdown    TEXT NOT NULL,
  captured_at TEXT NOT NULL,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (topic_id, url)
);

CREATE INDEX pages_topic_captured ON pages (topic_id, captured_at DESC);
CREATE INDEX topics_updated ON topics (updated_at DESC);

CREATE VIRTUAL TABLE pages_fts USING fts5(
  title,
  markdown,
  content = 'pages',
  content_rowid = 'id',
  tokenize = 'porter unicode61'
);

CREATE TRIGGER pages_ai AFTER INSERT ON pages BEGIN
  INSERT INTO pages_fts (rowid, title, markdown) VALUES (new.id, new.title, new.markdown);
END;

CREATE TRIGGER pages_ad AFTER DELETE ON pages BEGIN
  INSERT INTO pages_fts (pages_fts, rowid, title, markdown) VALUES ('delete', old.id, old.title, old.markdown);
END;

CREATE TRIGGER pages_au AFTER UPDATE ON pages BEGIN
  INSERT INTO pages_fts (pages_fts, rowid, title, markdown) VALUES ('delete', old.id, old.title, old.markdown);
  INSERT INTO pages_fts (rowid, title, markdown) VALUES (new.id, new.title, new.markdown);
END;
