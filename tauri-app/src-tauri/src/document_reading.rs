//! Port of Electron DocumentReadingDb; each update commits a complete job view.
use crate::{settings::AppError, storage::Library};
use rusqlite::{params, Connection, OptionalExtension};
use serde_json::{json, Value};
fn err() -> AppError {
    AppError::new(
        "DOCUMENT_READING",
        "文档阅读任务无效或无法保存，原数据已保留",
        false,
    )
}
fn now() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as i64
}
fn text<'a>(value: &'a Value, key: &str) -> Result<&'a str, AppError> {
    value
        .get(key)
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty() && s.len() <= 4096)
        .ok_or_else(err)
}
fn arg(args: &[Value], index: usize) -> Result<&str, AppError> {
    args.get(index)
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty() && s.len() <= 4096)
        .ok_or_else(err)
}
fn prepare(db: &Connection) -> Result<(), AppError> {
    db.execute_batch(include_str!("../assets/document-reading-schema.sql"))
        .map_err(|_| err())
}
pub fn recover(lib: &Library) -> Result<(), AppError> {
    let mut db = lib.connect()?;
    let tx = db.transaction().map_err(|_| err())?;
    prepare(&tx)?;
    tx.execute(
        "UPDATE document_reading_jobs SET status='paused',updated_at=?1 WHERE status='running'",
        [now()],
    )
    .map_err(|_| err())?;
    tx.execute(
        "UPDATE document_reading_units SET status='pending',updated_at=?1 WHERE status='running'",
        [now()],
    )
    .map_err(|_| err())?;
    tx.commit().map_err(|_| err())
}
fn get(db: &Connection, id: &str) -> Result<Value, AppError> {
    let job=db.query_row("SELECT id,source_id,source_file,total_pages,status,summary,error_message,created_at,updated_at,completed_at FROM document_reading_jobs WHERE id=?1",[id],|r|Ok(json!({"id":r.get::<_,String>(0)?,"sourceId":r.get::<_,String>(1)?,"sourceFile":r.get::<_,String>(2)?,"totalPages":r.get::<_,i64>(3)?,"status":r.get::<_,String>(4)?,"summary":r.get::<_,Option<String>>(5)?,"errorMessage":r.get::<_,Option<String>>(6)?,"createdAt":r.get::<_,i64>(7)?,"updatedAt":r.get::<_,i64>(8)?,"completedAt":r.get::<_,Option<i64>>(9)?}))).optional().map_err(|_|err())?;
    let Some(mut job) = job else {
        return Ok(Value::Null);
    };
    let mut query=db.prepare("SELECT id,job_id,unit_index,start_page,end_page,status,summary,key_points_json,citations_json,skip_reason,error_message,updated_at FROM document_reading_units WHERE job_id=?1 ORDER BY unit_index").map_err(|_|err())?;
    let units=query.query_map([id],|r|Ok(json!({"id":r.get::<_,String>(0)?,"jobId":r.get::<_,String>(1)?,"index":r.get::<_,i64>(2)?,"startPage":r.get::<_,i64>(3)?,"endPage":r.get::<_,i64>(4)?,"status":r.get::<_,String>(5)?,"summary":r.get::<_,Option<String>>(6)?,"keyPoints":r.get::<_,Option<String>>(7)?,"citationLocations":r.get::<_,Option<String>>(8)?,"skipReason":r.get::<_,Option<String>>(9)?,"errorMessage":r.get::<_,Option<String>>(10)?,"updatedAt":r.get::<_,i64>(11)?}))).map_err(|_|err())?.collect::<Result<Vec<_>,_>>().map_err(|_|err())?;
    let mut parsed = Vec::new();
    for mut unit in units {
        for key in ["keyPoints", "citationLocations"] {
            unit[key] = match unit[key].as_str() {
                Some(body) => serde_json::from_str(body).map_err(|_| err())?,
                None => json!([]),
            }
        }
        parsed.push(unit)
    }
    job["units"] = json!(parsed);
    Ok(job)
}
pub fn request(lib: &Library, channel: &str, args: &[Value]) -> Result<Value, AppError> {
    let mut db = lib.connect()?;
    let tx = db.transaction().map_err(|_| err())?;
    prepare(&tx)?;
    let result = match channel {
        "documentReading:create" => {
            let input = args.first().ok_or_else(err)?;
            let source = text(input, "sourceId")?;
            let file = text(input, "sourceFile")?;
            let total = input["totalPages"]
                .as_i64()
                .filter(|n| *n > 0 && *n <= 100_000)
                .ok_or_else(err)?;
            let units = input["units"]
                .as_array()
                .filter(|v| !v.is_empty() && v.len() <= 5000)
                .ok_or_else(err)?;
            let id = uuid::Uuid::new_v4().to_string();
            let time = now();
            tx.execute("INSERT INTO document_reading_jobs(id,source_id,source_file,total_pages,status,created_at,updated_at) VALUES(?1,?2,?3,?4,'paused',?5,?5)",params![id,source,file,total,time]).map_err(|_|err())?;
            let mut previous = 0;
            for (index, unit) in units.iter().enumerate() {
                let start = unit["startPage"].as_i64().ok_or_else(err)?;
                let end = unit["endPage"].as_i64().ok_or_else(err)?;
                if unit["index"].as_u64() != Some(index as u64)
                    || start != previous + 1
                    || end < start
                    || end > total
                    || end - start >= 20
                {
                    return Err(err());
                }
                previous = end;
                let skip = unit["skipReason"].as_str().filter(|s| !s.is_empty());
                if skip.is_some_and(|s| s.len() > 4096) {
                    return Err(err());
                }
                tx.execute("INSERT INTO document_reading_units(id,job_id,unit_index,start_page,end_page,status,skip_reason,updated_at) VALUES(?1,?2,?3,?4,?5,?6,?7,?8)",params![uuid::Uuid::new_v4().to_string(),id,index as i64,start,end,if skip.is_some(){"skipped"}else{"pending"},skip,time]).map_err(|_|err())?;
            }
            if previous != total {
                return Err(err());
            }
            get(&tx, &id)?
        }
        "documentReading:get" => get(&tx, arg(args, 0)?)?,
        "documentReading:listForSource" => {
            let mut query=tx.prepare("SELECT id FROM document_reading_jobs WHERE source_id=?1 ORDER BY updated_at DESC").map_err(|_|err())?;
            let ids = query
                .query_map([arg(args, 0)?], |r| r.get::<_, String>(0))
                .map_err(|_| err())?
                .collect::<Result<Vec<_>, _>>()
                .map_err(|_| err())?;
            json!(ids
                .iter()
                .map(|id| get(&tx, id))
                .collect::<Result<Vec<_>, _>>()?)
        }
        "documentReading:setStatus" => {
            let id = arg(args, 0)?;
            let status = arg(args, 1)?;
            if ![
                "running",
                "paused",
                "completed",
                "failed",
                "cancelled",
                "stale",
            ]
            .contains(&status)
            {
                return Err(err());
            }
            if status == "completed" {
                let pending:i64=tx.query_row("SELECT count(*) FROM document_reading_units WHERE job_id=?1 AND status NOT IN ('completed','skipped')",[id],|r|r.get(0)).map_err(|_|err())?;
                if pending > 0 {
                    return Err(err());
                }
            }
            let message = args.get(2).and_then(Value::as_str);
            if message.is_some_and(|s| s.len() > 8192) {
                return Err(err());
            }
            let done = ["completed", "failed", "cancelled", "stale"]
                .contains(&status)
                .then(now);
            if tx.execute("UPDATE document_reading_jobs SET status=?1,error_message=?2,updated_at=?3,completed_at=?4 WHERE id=?5",params![status,message,now(),done,id]).map_err(|_|err())?!=1{return Err(err())}
            get(&tx, id)?
        }
        "documentReading:completeUnit" => {
            let input = args.first().ok_or_else(err)?;
            let id = text(input, "jobId")?;
            let index = input["index"].as_u64().ok_or_else(err)?;
            let summary = input["summary"]
                .as_str()
                .filter(|s| !s.trim().is_empty() && s.len() <= 128 * 1024)
                .ok_or_else(err)?;
            for key in ["keyPoints", "citationLocations"] {
                let values = input[key]
                    .as_array()
                    .filter(|v| v.len() <= 1000)
                    .ok_or_else(err)?;
                if values
                    .iter()
                    .any(|v| v.as_str().is_none_or(|s| s.len() > 8192))
                {
                    return Err(err());
                }
            }
            let job = get(&tx, id)?;
            if job["status"] != "running" {
                return Err(err());
            }
            let unit = job["units"]
                .as_array()
                .and_then(|units| units.get(index as usize))
                .ok_or_else(err)?;
            if ["completed", "skipped"].contains(&unit["status"].as_str().unwrap_or("")) {
                return Err(err());
            }
            for location in input["citationLocations"].as_array().unwrap() {
                let page = location
                    .as_str()
                    .and_then(|s| s.strip_prefix("page:"))
                    .and_then(|s| s.parse::<i64>().ok())
                    .ok_or_else(err)?;
                if page < unit["startPage"].as_i64().ok_or_else(err)?
                    || page > unit["endPage"].as_i64().ok_or_else(err)?
                {
                    return Err(err());
                }
            }
            if tx.execute("UPDATE document_reading_units SET status='completed',summary=?1,key_points_json=?2,citations_json=?3,error_message=NULL,updated_at=?4 WHERE job_id=?5 AND unit_index=?6",params![summary,input["keyPoints"].to_string(),input["citationLocations"].to_string(),now(),id,index]).map_err(|_|err())?!=1{return Err(err())}
            tx.execute(
                "UPDATE document_reading_jobs SET updated_at=?1 WHERE id=?2",
                params![now(), id],
            )
            .map_err(|_| err())?;
            get(&tx, id)?
        }
        "documentReading:failUnit" => {
            let id = arg(args, 0)?;
            let index = args.get(1).and_then(Value::as_u64).ok_or_else(err)?;
            let message = arg(args, 2)?;
            if tx.execute("UPDATE document_reading_units SET status='failed',error_message=?1,updated_at=?2 WHERE job_id=?3 AND unit_index=?4 AND status NOT IN ('completed','skipped')",params![message,now(),id,index]).map_err(|_|err())?!=1{return Err(err())}
            get(&tx, id)?
        }
        _ => return Err(err()),
    };
    tx.commit().map_err(|_| err())?;
    Ok(result)
}
#[cfg(test)]
mod tests {
    use super::*;
    fn create(lib: &Library) -> Value {
        request(lib,"documentReading:create",&[json!({"sourceId":"fixture","sourceFile":"fixture.pdf","totalPages":21,"units":[{"index":0,"startPage":1,"endPage":20},{"index":1,"startPage":21,"endPage":21,"skipReason":"References"}]})]).unwrap()
    }
    #[test]
    fn recovers_interrupted_jobs_and_keeps_completed_units_and_citations() {
        let dir = tempfile::tempdir().unwrap();
        let lib = Library::open(dir.path()).unwrap();
        recover(&lib).unwrap();
        let job = create(&lib);
        let id = job["id"].as_str().unwrap();
        assert_eq!(job["status"], "paused");
        assert_eq!(job["units"][1]["status"], "skipped");
        assert!(request(
            &lib,
            "documentReading:setStatus",
            &[json!(id), json!("completed")]
        )
        .is_err());
        request(
            &lib,
            "documentReading:setStatus",
            &[json!(id), json!("running")],
        )
        .unwrap();
        let input = json!({"jobId":id,"index":0,"summary":"Fixture note","keyPoints":["Fixture point"],"citationLocations":["page:1","page:20"]});
        let mut bad = input.clone();
        bad["citationLocations"] = json!(["page:21"]);
        assert!(request(&lib, "documentReading:completeUnit", &[bad]).is_err());
        let completed = request(&lib, "documentReading:completeUnit", &[input.clone()]).unwrap();
        assert_eq!(completed["units"][0]["status"], "completed");
        assert!(request(&lib, "documentReading:completeUnit", &[input]).is_err());
        let reopened = Library::open(dir.path()).unwrap();
        recover(&reopened).unwrap();
        let recovered = request(&reopened, "documentReading:get", &[json!(id)]).unwrap();
        assert_eq!(recovered["status"], "paused");
        assert_eq!(recovered["units"][0]["summary"], "Fixture note");
        assert_eq!(
            recovered["units"][0]["citationLocations"],
            json!(["page:1", "page:20"])
        );
        assert_eq!(
            request(&lib, "documentReading:listForSource", &[json!("other")]).unwrap(),
            json!([])
        );
        request(
            &lib,
            "documentReading:setStatus",
            &[json!(id), json!("completed")],
        )
        .unwrap();
        assert_eq!(
            request(&lib, "documentReading:listForSource", &[json!("fixture")]).unwrap()[0]
                ["status"],
            "completed"
        );
    }
    #[test]
    fn invalid_units_roll_back_the_entire_job_and_late_results_cannot_resume_cancelled_jobs() {
        let dir = tempfile::tempdir().unwrap();
        let lib = Library::open(dir.path()).unwrap();
        recover(&lib).unwrap();
        assert!(request(&lib,"documentReading:create",&[json!({"sourceId":"fixture","sourceFile":"fixture.pdf","totalPages":21,"units":[{"index":0,"startPage":1,"endPage":20},{"index":1,"startPage":22,"endPage":22}]})]).is_err());
        assert_eq!(
            request(&lib, "documentReading:listForSource", &[json!("fixture")]).unwrap(),
            json!([])
        );
        let job = create(&lib);
        let id = job["id"].as_str().unwrap();
        request(
            &lib,
            "documentReading:setStatus",
            &[json!(id), json!("cancelled")],
        )
        .unwrap();
        assert!(request(
            &lib,
            "documentReading:completeUnit",
            &[json!({"jobId":id,"index":0,"summary":"Late","keyPoints":[],"citationLocations":[]})]
        )
        .is_err());
        assert_eq!(
            request(&lib, "documentReading:get", &[json!(id)]).unwrap()["units"][0]["status"],
            "pending"
        );
    }
}
