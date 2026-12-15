"""Guard host gating, local config/images delegation and sanitized status output."""
import importlib.util
import json
from pathlib import Path
import subprocess
import tempfile
import unittest
from contextlib import redirect_stdout
from io import StringIO
from unittest.mock import patch

spec=importlib.util.spec_from_file_location('shared_release',Path(__file__).resolve().parents[1]/'shared82-release.py')
r=importlib.util.module_from_spec(spec);spec.loader.exec_module(r)
HOST='vps-e29d0240'

class EntryPointTests(unittest.TestCase):
    def test_other_project_cannot_be_selected(self):
        with tempfile.TemporaryDirectory() as directory:
            central=Path(directory)/'release.py';central.touch()
            for args in [['plan','--project','gold'],['plan','--project=gold']]:
                with patch.object(r,'CENTRAL',central),patch.object(r.socket,'gethostname',return_value=HOST),patch.object(r.sys,'argv',['entry',*args]),patch.object(r.os,'execv') as execute:
                    with self.assertRaises(SystemExit):r.main()
                    execute.assert_not_called()

    def test_wrong_host_cannot_run_status_or_controller(self):
        with tempfile.TemporaryDirectory() as directory:
            central=Path(directory)/'release.py';central.touch()
            for host in ('operator-mac','vps-ee74ce1d','vps169'):
                with self.subTest(host=host):
                    with patch.object(r,'HELPER',Path('/missing/shared82.py')),patch.object(r,'CENTRAL',central),patch.object(r.socket,'gethostname',return_value=host),patch.object(r.sys,'argv',['entry','status']),patch.object(r.subprocess,'run') as execute:
                        with self.assertRaises(SystemExit):r.main()
                        execute.assert_not_called()
                    with patch.object(r,'CENTRAL',central),patch.object(r.socket,'gethostname',return_value=host),patch.object(r.sys,'argv',['entry','plan']),patch.object(r.os,'execv') as execute:
                        with self.assertRaises(SystemExit):r.main()
                        execute.assert_not_called()

    def test_missing_installed_controller_never_mutates(self):
        with patch.object(r,'CENTRAL',Path('/missing-normal-release-controller')),patch.object(r.socket,'gethostname',return_value=HOST),patch.object(r.sys,'argv',['entry','up']),patch.object(r.os,'execv') as execute:
            with self.assertRaises(SystemExit):r.main()
            execute.assert_not_called()

    def test_controller_executes_only_on_vps8(self):
        with tempfile.TemporaryDirectory() as directory:
            central=Path(directory)/'release.py';central.touch()
            with patch.object(r,'CENTRAL',central),patch.object(r.socket,'gethostname',return_value=HOST),patch.object(r.sys,'argv',['entry','plan','--flag']),patch.object(r.os,'execv') as execute:
                r.main()
                execute.assert_called_once_with(r.sys.executable,[r.sys.executable,str(central),'plan','--flag','--project','xauusd'])

    def test_local_config_and_images_delegate_only_to_original_authority(self):
        for action in ('config','images'):
            with self.subTest(action=action):
                with patch.object(r.sys,'argv',['entry',action]),patch.object(r.socket,'gethostname',return_value='operator-mac'),patch.object(r.os,'execv',side_effect=SystemExit) as execute:
                    with self.assertRaises(SystemExit):r.main()
                    self.assertEqual(Path(execute.call_args[0][1][1]).name,'shared82.py')
                    self.assertEqual(execute.call_args[0][1][2],action)

    def test_status_on_vps8_uses_filtered_docker_ps_without_product_helper(self):
        rows=[{'Name':'xauusd-public-api-1','State':'running','Status':'Up 2 hours (healthy)','Image':'example/app@sha256:abc','Labels':'secret=hidden'},
              {'Name':'xauusd-notification-api-1','State':'exited','Status':'Exited (0) 1 minute ago','Image':'example/app@sha256:abc','Health':'unexpected'}]
        result=subprocess.CompletedProcess([],0,'\n'.join(json.dumps(row) for row in rows),'')
        with patch.object(r,'HELPER',Path('/missing/shared82.py')),patch.object(r.socket,'gethostname',return_value=HOST),patch.object(r.sys,'argv',['entry','status']),patch.object(r.subprocess,'run',return_value=result) as run,redirect_stdout(StringIO()) as stdout:
            r.main()
        command=run.call_args[0][0]
        self.assertEqual(command[:5],['docker','--context','default','ps','--all'])
        self.assertIn('label=com.docker.compose.project=xauusd-shared82',command)
        self.assertNotIn('DOCKER_HOST',run.call_args[1]['env'])
        self.assertEqual(json.loads(stdout.getvalue()),[
            {'Name':'xauusd-public-api-1','State':'running','Health':'healthy','Image':'example/app@sha256:abc'},
            {'Name':'xauusd-notification-api-1','State':'exited','Health':None,'Image':'example/app@sha256:abc'},
        ])

    def test_status_failure_suppresses_private_output(self):
        result=subprocess.CompletedProcess([],1,'private-secret','private-secret')
        with patch.object(r.socket,'gethostname',return_value=HOST),patch.object(r.sys,'argv',['entry','status']),patch.object(r.subprocess,'run',return_value=result):
            with self.assertRaises(SystemExit) as error:r.main()
        self.assertNotIn('private-secret',str(error.exception))

if __name__=='__main__':unittest.main()
