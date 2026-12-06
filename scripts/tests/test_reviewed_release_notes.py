"""Offline checks for source-pinned release-note records."""
import importlib.util
import json
from pathlib import Path
import unittest
from unittest.mock import Mock, patch


SCRIPT = Path(__file__).resolve().parents[1] / "tauri-release-notes.py"
spec = importlib.util.spec_from_file_location("tauri_release_notes", SCRIPT)
notes = importlib.util.module_from_spec(spec)
spec.loader.exec_module(notes)


class ReviewedNotesTests(unittest.TestCase):
    record = {
        "tag": "v9.1.1", "base_tag": "v9.1.0", "base_commit": "fixture-base",
        "diff_sha256": "fixture-digest",
        "notes": {"zh-Hans": "简体", "zh-Hant": "繁體", "en-US": "Notes"},
    }

    def render(self, record, *, base_for_tag="fixture-base"):
        fixture = Mock()
        fixture.read_bytes.return_value = json.dumps(record).encode()
        with (patch.object(notes, "commit", return_value=base_for_tag),
              patch.object(notes, "fingerprint", return_value="fixture-digest")):
            return notes.render("fixture-base", "fixture-build", "v9.1.1", "v9.1.0", fixture)

    def test_rejects_non_object_payload(self):
        for value in (None, [], True, "status"):
            with self.subTest(value=value), self.assertRaisesRegex(ValueError, "JSON object"):
                self.render(value)

    def test_requires_nonblank_translation_for_exact_locale_set(self):
        payloads = [None, [], False, {"en-US": "Only one"},
                    {**self.record["notes"], "extra": "Unexpected"},
                    {**self.record["notes"], "en-US": "  "},
                    {**self.record["notes"], "en-US": 7}]
        missing_notes = {key: value for key, value in self.record.items() if key != "notes"}
        for record in [missing_notes, *({**self.record, "notes": value} for value in payloads)]:
            with self.subTest(record=record), self.assertRaisesRegex(ValueError, "complete zh-Hans"):
                self.render(record)

    def test_baseline_and_build_must_match_reviewed_record(self):
        with self.assertRaisesRegex(ValueError, "baseline"):
            self.render(self.record, base_for_tag="different-source")
        with self.assertRaisesRegex(ValueError, "build source"):
            self.render({**self.record, "diff_sha256": "different-diff"})

    def test_valid_record_renders_same_unicode_markdown(self):
        self.assertEqual(
            self.render(self.record),
            "<!-- tauri-release-notes: base=v9.1.0 source=fixture-build -->\n\n"
            "## 简体中文\n\n简体\n\n## 繁體中文\n\n繁體\n\n## English\n\nNotes",
        )


if __name__ == "__main__":
    unittest.main()
