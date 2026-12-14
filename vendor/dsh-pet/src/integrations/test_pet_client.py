"""Discovery chooses an explicit standalone runtime without mixing app homes."""
import json
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from pet_client import PetClient


class StandaloneDiscovery(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.home = Path(self.temp.name)
        self.source = self.home / '.dsh/dsh-pet/standalone-runtime.json'
        self.installed = self.home / 'Library/Application Support/NousQuest Pets/runtime/dsh-pet/standalone-runtime.json'

    def write_runtime(self, path, port):
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps({'port': port, 'token': 'test-token'}))

    def test_installer_discovery_and_ambiguous_homes(self):
        self.write_runtime(self.installed, 12345)
        with patch.dict(os.environ, {}, clear=True), patch('pathlib.Path.home', return_value=self.home), patch('pet_client.sys.platform', 'darwin'):
            self.assertIn(':12345/', PetClient.from_standalone().base_url)
            self.write_runtime(self.source, 12346)
            with self.assertRaisesRegex(ValueError, 'Multiple standalone'):
                PetClient.from_standalone()
            self.assertIn(':12346/', PetClient.from_standalone(self.source).base_url)
            with patch.dict(os.environ, {'DSH_HOME': str(self.home / '.dsh')}):
                self.assertIn(':12346/', PetClient.from_standalone().base_url)
                self.assertIn(':12345/', PetClient.from_standalone(self.installed).base_url)

    def test_configured_home_does_not_silently_fall_back(self):
        self.write_runtime(self.installed, 12345)
        with patch.dict(os.environ, {'DSH_HOME': str(self.home / 'missing')}, clear=True), patch('pathlib.Path.home', return_value=self.home), patch('pet_client.sys.platform', 'darwin'):
            with self.assertRaises(FileNotFoundError):
                PetClient.from_standalone()


if __name__ == '__main__':
    unittest.main()
