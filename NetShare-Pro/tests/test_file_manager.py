import tempfile
import unittest
from pathlib import Path

from core.config_manager import ConfigManager
from modules.file_manager import FileManager


class TestFileManager(unittest.TestCase):
    def test_file_lifecycle_confined(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            cfg = ConfigManager(tmp_path / "config.json")
            shared = tmp_path / "shared"
            cfg.update({"shared_dir": str(shared), "allow_uploads": True, "max_upload_mb": 10})
            fm = FileManager(cfg)

            fm.create_folder("", "photos")
            saved = fm.save_upload("photos", "note.txt", b"hello netshare")
            self.assertEqual(saved["name"], "note.txt")

            listed = fm.list_dir("photos")
            self.assertEqual(len(listed), 1)

            renamed = fm.rename("photos/note.txt", "renamed.txt")
            self.assertEqual(renamed["name"], "renamed.txt")

            fm.delete("photos/renamed.txt")
            self.assertEqual(fm.list_dir("photos"), [])

    def test_media_classification_and_filter(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            cfg = ConfigManager(tmp_path / "config.json")
            shared = tmp_path / "shared"
            cfg.update({"shared_dir": str(shared), "allow_uploads": True})
            fm = FileManager(cfg)

            fm.save_upload("DCIM", "holiday.jpg", b"jpgbytes")
            fm.save_upload("Movies", "clip.mp4", b"mp4bytes")
            fm.save_upload("Docs", "notes.pdf", b"pdfbytes")

            photos = fm.list_dir("", media_filter="photo")
            self.assertEqual([p["name"] for p in photos], ["holiday.jpg"])
            videos = fm.list_dir("", media_filter="video")
            self.assertEqual([v["name"] for v in videos], ["clip.mp4"])

            diag = fm.get_storage_diagnostics()
            self.assertTrue(diag["exists"])
            self.assertFalse(diag["is_empty"])


if __name__ == "__main__":
    unittest.main()
