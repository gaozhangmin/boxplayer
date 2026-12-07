import json
import sqlite3
import sys
from pathlib import Path


def seed(root, origin, count, layouts):
    database_path = root / "library.sqlite3"
    with database_path.open("xb"):
        pass
    with sqlite3.connect(database_path) as database:
        database.execute(
            "CREATE TABLE sources "
            "(id TEXT PRIMARY KEY,name TEXT NOT NULL,path TEXT NOT NULL UNIQUE)"
        )
        database.execute(
            "CREATE TABLE video_catalog "
            "(id INTEGER PRIMARY KEY CHECK(id=1),revision INTEGER NOT NULL,body TEXT NOT NULL)"
        )
        items = []
        for layout in layouts:
            source = f"qa-directory-{layout}"
            folder = root / source
            folder.mkdir()
            child = folder / "zz-Child"
            child.mkdir()
            (child / "Child.txt").write_text("Directory QA fixture", encoding="utf-8")
            database.execute(
                "INSERT INTO sources VALUES(?,?,?)",
                (source, f"QA Directory {layout}", str(folder)),
            )
            for index in range(count):
                name = f"Fixture {index:04}.txt"
                (folder / name).touch()
                if index % 4 == 3:
                    continue
                items.append({
                    "id": json.dumps([source, name], separators=(",", ":")),
                    "sourceId": source,
                    "fileId": name,
                    "fileName": name,
                    "name": name,
                    "type": "unmatched",
                    "local": True,
                    "addedAt": "2026-01-01",
                    "genres": [],
                    "size": 0,
                    "poster": f"{origin}/{layout}/{index}.png",
                })
        payload = {"schemaVersion": 1, "revision": 1, "items": items, "playlists": {}, "series": {}}
        database.execute("INSERT INTO video_catalog VALUES(1,1,?)", (json.dumps(payload),))


if __name__ == "__main__":
    seed(Path(sys.argv[1]).resolve(), sys.argv[2], int(sys.argv[3]), sys.argv[4:])
