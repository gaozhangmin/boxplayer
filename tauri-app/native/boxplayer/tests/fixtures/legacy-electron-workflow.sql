-- Synthetic pre-switch workflow database. Generated from the previous Electron-vendored schema; no user data.
PRAGMA foreign_keys=OFF;
CREATE TABLE account_settings (
    account_id text NOT NULL,
    key text NOT NULL,
    value text NOT NULL,
    PRIMARY KEY (account_id, key)
  );
CREATE TABLE accounts (
    id text PRIMARY KEY,
    username text UNIQUE NOT NULL,
    password_hash text NOT NULL DEFAULT '',
    group_id text,
    is_owner integer NOT NULL DEFAULT 0,
    created_at text NOT NULL
  );
CREATE TABLE agent_decisions (
    workflow_run_id text NOT NULL,
    ordinal integer NOT NULL,
    snapshot_id text NOT NULL,
    payload text NOT NULL,
    PRIMARY KEY (workflow_run_id, ordinal)
  );
CREATE TABLE agent_steps (
    workflow_run_id text NOT NULL,
    ordinal integer NOT NULL,
    payload text NOT NULL,
    PRIMARY KEY (workflow_run_id, ordinal)
  );
CREATE TABLE app_settings (
    key text PRIMARY KEY,
    value text NOT NULL
  );
CREATE TABLE connected_storages (
    id text PRIMARY KEY,
    account_id text NOT NULL,
    provider text NOT NULL,
    provider_uid text NOT NULL,
    label text,
    payload text NOT NULL,
    root_cid text,
    movies_cid text,
    tv_cid text,
    anime_cid text,
    status text NOT NULL DEFAULT 'active',
    frozen_reason text,
    frozen_at text,
    created_at text NOT NULL,
    UNIQUE (provider, provider_uid)
  );
CREATE TABLE dead_links (
    key text PRIMARY KEY,
    kind text NOT NULL,
    reason text NOT NULL,
    permanent integer NOT NULL DEFAULT 1,
    expires_at text,
    recorded_at text NOT NULL
  );
CREATE TABLE episode_states (
    tracked_season_id text NOT NULL,
    connected_storage_id text NOT NULL,
    episode_code text NOT NULL,
    payload text NOT NULL,
    PRIMARY KEY (tracked_season_id, connected_storage_id, episode_code)
  );
CREATE TABLE media_titles (
    id text PRIMARY KEY,
    payload text NOT NULL
  );
CREATE TABLE notifications (
    id text PRIMARY KEY,
    workflow_run_id text NOT NULL,
    ordinal integer NOT NULL,
    payload text NOT NULL
  );
CREATE TABLE resource_snapshots (
    id text PRIMARY KEY,
    workflow_run_id text NOT NULL,
    ordinal integer NOT NULL,
    payload text NOT NULL
  );
CREATE TABLE sessions (
    id text PRIMARY KEY,
    account_id text NOT NULL,
    expires_at text NOT NULL,
    created_at text NOT NULL
  );
CREATE TABLE tracked_seasons (
    id text NOT NULL,
    media_title_id text NOT NULL,
    account_id text NOT NULL DEFAULT 'acct_default',
    connected_storage_id text NOT NULL,
    payload text NOT NULL,
    PRIMARY KEY (id, connected_storage_id)
  );
CREATE TABLE transfer_attempts (
    id text PRIMARY KEY,
    workflow_run_id text NOT NULL,
    ordinal integer NOT NULL,
    candidate_id text NOT NULL,
    payload text NOT NULL
  );
CREATE TABLE workflow_runs (
    id text PRIMARY KEY,
    tracked_season_id text NOT NULL,
    account_id text NOT NULL DEFAULT 'acct_default',
    connected_storage_id text NOT NULL,
    payload text NOT NULL
  );
INSERT INTO "accounts"("id","username","password_hash","group_id","is_owner","created_at") VALUES('acct_default','default','',NULL,1,'1970-01-01T00:00:00.000Z');
INSERT INTO "app_settings"("key","value") VALUES('boxplayer_drive_target:bp_e6cd1c8bb426e732bf5f','{"platform":"quark","userId":"legacy-fixture-account","driveId":"legacy-drive","folderId":"legacy-folder","accountIdentity":"synthetic-generation","id":"bp_e6cd1c8bb426e732bf5f","createdAt":1794673472338}');
INSERT INTO "episode_states"("tracked_season_id","connected_storage_id","episode_code","payload") VALUES('legacy-season','bp_e6cd1c8bb426e732bf5f','S01E01','{"trackedSeasonId":"legacy-season","episodeCode":"S01E01","airDate":null,"title":"Episode 1","airStatus":"aired","obtained":false,"metadataStatus":"confirmed","verifiedFileIds":[]}');
INSERT INTO "episode_states"("tracked_season_id","connected_storage_id","episode_code","payload") VALUES('legacy-season','bp_e6cd1c8bb426e732bf5f','S01E02','{"trackedSeasonId":"legacy-season","episodeCode":"S01E02","airDate":null,"title":"Episode 2","airStatus":"unaired","obtained":false,"metadataStatus":"confirmed","verifiedFileIds":[]}');
INSERT INTO "media_titles"("id","payload") VALUES('legacy-title','{"id":"legacy-title","tmdbId":42,"type":"tv","title":"Legacy fixture","originalTitle":"Legacy fixture","aliases":[],"year":2026}');
INSERT INTO "tracked_seasons"("id","media_title_id","account_id","connected_storage_id","payload") VALUES('legacy-season','legacy-title','acct_default','bp_e6cd1c8bb426e732bf5f','{"id":"legacy-season","mediaTitleId":"legacy-title","seasonNumber":1,"status":"active","qualityPreference":"4K","storageDirectoryId":"legacy-season-folder","totalEpisodes":2,"latestAiredEpisode":1,"latestAiredSource":"metadata"}');
INSERT INTO "workflow_runs"("id","tracked_season_id","account_id","connected_storage_id","payload") VALUES('legacy-run','legacy-season','acct_default','bp_e6cd1c8bb426e732bf5f','{"id":"legacy-run","kind":"type2_init","status":"queued","trackedSeasonId":"legacy-season","startedAt":"2026-11-14T16:24:32.339Z","finishedAt":null,"auditEvents":[{"type":"workflow_reserved","message":"Reserved tracking initialization workflow legacy-run"},{"type":"tracking_request_queued","message":"Queued tracking initialization workflow legacy-run","data":{"keyword":"Legacy fixture"}}]}');
