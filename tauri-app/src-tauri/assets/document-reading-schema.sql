CREATE TABLE IF NOT EXISTS document_reading_jobs (
        id TEXT PRIMARY KEY, source_id TEXT NOT NULL, source_file TEXT NOT NULL, total_pages INTEGER NOT NULL,
        status TEXT NOT NULL, summary TEXT, error_message TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, completed_at INTEGER
      );
      CREATE TABLE IF NOT EXISTS document_reading_units (
        id TEXT PRIMARY KEY, job_id TEXT NOT NULL, unit_index INTEGER NOT NULL, start_page INTEGER NOT NULL, end_page INTEGER NOT NULL,
        status TEXT NOT NULL, summary TEXT, key_points_json TEXT, citations_json TEXT, skip_reason TEXT, error_message TEXT, updated_at INTEGER NOT NULL,
        UNIQUE(job_id, unit_index)
      );
      CREATE INDEX IF NOT EXISTS document_reading_jobs_source ON document_reading_jobs(source_id, updated_at DESC);
      CREATE INDEX IF NOT EXISTS document_reading_units_job ON document_reading_units(job_id, unit_index);
