"""Receipt policy unit tests only: no NDK download, license acceptance, or build."""
import importlib.util
from pathlib import Path
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location('android_builder', Path(__file__).with_name('build-android-native.py'))
builder = importlib.util.module_from_spec(spec)
spec.loader.exec_module(builder)


class ReceiptPolicyTests(unittest.TestCase):
    def receipt(self):
        return {'archive_url': 'https://dl.google.com/android/repository/android-ndk-r29-darwin.zip',
                'archive_path': '/unused/mock-archive.zip',
                'checksum_source_url': 'https://dl.google.com/android/repository/repository2-3.xml',
                'published_sha1': '03d29fbb57e3c05a7d53597dd011d856c1456a4f',
                'actual_sha1': '03d29fbb57e3c05a7d53597dd011d856c1456a4f',
                'pinned_sha256': 'a' * 64, 'sha256_origin': 'locally-measured'}

    def test_no_https_downgrade(self):
        receipt = self.receipt()
        receipt['archive_url'] = receipt['archive_url'].replace('https:', 'http:')
        with self.assertRaises(ValueError):
            builder.verify_ndk_archive(receipt)

    def test_no_arbitrary_ndk_upgrade(self):
        receipt = self.receipt()
        receipt['archive_url'] = receipt['archive_url'].replace('r29', 'r30')
        with self.assertRaises(ValueError):
            builder.verify_ndk_archive(receipt)

    def test_published_sha1_is_pinned(self):
        receipt = self.receipt()
        receipt['published_sha1'] = '0' * 40
        with self.assertRaises(ValueError):
            builder.verify_ndk_archive(receipt)

    def test_archive_sha1_mismatch_is_rejected(self):
        with patch.object(builder, 'digest', return_value='0' * 40), self.assertRaises(ValueError):
            builder.verify_ndk_archive(self.receipt())

    def test_bootstrap_and_local_pin_are_distinguished(self):
        receipt = self.receipt()
        with patch.object(builder, 'digest', side_effect=[receipt['actual_sha1'], receipt['pinned_sha256']]):
            result = builder.verify_ndk_archive(receipt)
        self.assertEqual(result['locally_measured_sha256'], receipt['pinned_sha256'])
        self.assertIn('not an official published checksum', result['warning'])

    def test_cannot_label_local_sha256_official(self):
        receipt = self.receipt()
        receipt['sha256_origin'] = 'official'
        with patch.object(builder, 'digest', side_effect=[receipt['actual_sha1'], receipt['pinned_sha256']]), self.assertRaises(ValueError):
            builder.verify_ndk_archive(receipt)

    def test_local_sha256_pin_mismatch_is_rejected(self):
        receipt = self.receipt()
        with patch.object(builder, 'digest', side_effect=[receipt['actual_sha1'], 'b' * 64]), self.assertRaises(ValueError):
            builder.verify_ndk_archive(receipt)


if __name__ == '__main__':
    unittest.main()
