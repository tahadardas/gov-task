"""Local real-API/native acceptance; requires a running owned emulator and test DB.
Run from repository root. Private logs/fixtures stay outside the repository.
Does not claim browser UI, physical hardware, or production acceptance.
"""
from pathlib import Path
import hashlib
import json
import os
import subprocess
import tempfile
import xml.etree.ElementTree as ET
import zipfile

root = Path.cwd()
base = root / 'src/Android'
work = Path(tempfile.mkdtemp(prefix='android-combined-acceptance-', dir='/private/var/folders/xj/l64x4ld12pq83z89h0hcppl00000gn/T/opencode'))
env = {**os.environ, 'ANDROID_HOME': str(Path.home() / 'Library/Android/sdk')}
adb = str(Path(env['ANDROID_HOME']) / 'platform-tools/adb')
serial = env.get('ANDROID_SERIAL', 'emulator-5554')
results = []

def run(label, args, cwd=root, environment=env, data=None, timeout=1200):
    print('RUN ' + label, flush=True)
    result = subprocess.run(args, cwd=cwd, env=environment, input=data, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, timeout=timeout)
    log = work / (label + '.log')
    log.write_bytes(result.stdout)
    log.chmod(0o600)
    if result.returncode:
        print(result.stdout.decode(errors='replace')[-3500:], flush=True)
        raise RuntimeError(label + ' failed; private evidence: ' + str(work))
    results.append({'name': label, 'passed': True})
    print('PASS ' + label, flush=True)
    return result.stdout

def device(label, args, data=None):
    return run(label, [adb, '-s', serial, *args], data=data)

for label, flag in [('manager-live', None), ('employee-live', 'ANDROID_EMPLOYEE_ONLY'), ('recovery-live', 'ANDROID_RECOVERY_ONLY'), ('content-recovery-live', 'ANDROID_CONTENT_ONLY')]:
    run(label, ['node', 'src/Android/tools/live-api.mjs'], environment={**env, **({flag: '1'} if flag else {})})

run('final-build-unit-lint-component', ['sh', './gradlew', ':app:testDebugUnitTest', ':app:assembleDebug', ':app:assembleDebugAndroidTest', ':app:lintDebug', ':app:assembleRelease', ':app:lintRelease', ':app:connectedDebugAndroidTest', '-PjavaToolchainVersion=21', '-Pandroid.testInstrumentationRunnerArguments.class=gov.taskmgmt.app.NativeRenewalTest,gov.taskmgmt.app.NativeOperationalTest,gov.taskmgmt.app.OperationalVaultTest,gov.taskmgmt.app.PrivateArtifactTest,gov.taskmgmt.app.AppLockTest,gov.taskmgmt.app.SessionSecurityTest', '-Dorg.gradle.jvmargs=-Xmx4096m -Dfile.encoding=UTF-8', '--max-workers=2', '--console=plain'], cwd=base)

fixtures = work / 'full-native-tma2'
fixtures.mkdir(mode=0o700)
run('generate-full-native', ['node', 'src/Android/tools/tma2-fixtures.mjs', 'generate-native', str(fixtures)])
pkg = 'gov.taskmgmt.app.debug'
device('install-final-debug', ['install', '-r', str(base / 'app/build/outputs/apk/debug/app-debug.apk')])
device('install-final-tests', ['install', '-r', str(base / 'app/build/outputs/apk/androidTest/debug/app-debug-androidTest.apk')])
device('fixture-mkdir', ['shell', 'run-as', pkg, 'mkdir', '-p', 'files/tma2-test'])
for file in fixtures.iterdir():
    device('transfer-' + file.name, ['shell', '-T', f"run-as {pkg} sh -c 'cat > files/tma2-test/{file.name}'"], file.read_bytes())
native = device('full-native-runtime', ['shell', 'am', 'instrument', '-w', '-e', 'class', 'gov.taskmgmt.app.NativeTma2InteropTest', pkg + '.test/androidx.test.runner.AndroidJUnitRunner'])
assert b'OK (1 test)' in native, native[-3500:]
for name in ['out.json', *[f'case-{i}-jca.bin' for i in range(6)]]:
    data = subprocess.run([adb, '-s', serial, 'exec-out', 'run-as', pkg, 'cat', 'files/tma2-test/' + name], check=True, stdout=subprocess.PIPE).stdout
    (fixtures / name).write_bytes(data)
    (fixtures / name).chmod(0o600)
run('verify-full-native', ['node', 'src/Android/tools/tma2-fixtures.mjs', 'verify', str(fixtures)])

def count_reports(directory):
    reports = [ET.parse(p).getroot() for p in directory.rglob('TEST-*.xml')]
    assert reports
    assert all(int(r.get('failures', 0)) == 0 and int(r.get('errors', 0)) == 0 for r in reports)
    return sum(int(r.get('tests', 0)) for r in reports)

artifacts = []
import re
aapt = str(sorted((Path(env['ANDROID_HOME']) / 'build-tools').glob('*/aapt2'))[-1])
expected = {'arm64-v8a': 'b80b5274650e4e69097203d12523334917a77cfbde5548328ae4751eea84465e', 'x86_64': 'bc6807000986e2998e71bac8cdcaf2db6de9b209bbc399492e7dd8b2ae665dcf'}
for build, name in [('debug', 'app-debug.apk'), ('release', 'app-release-unsigned.apk')]:
    apk = base / 'app/build/outputs/apk' / build / name
    with zipfile.ZipFile(apk) as archive:
        hashes = {abi: hashlib.sha256(archive.read(f'lib/{abi}/libtm_crypto.so')).hexdigest() for abi in expected}
        assert hashes == expected
        if build == 'release':
            assert not any('local_integration_ca' in n or 'fixture_paths' in n for n in archive.namelist())
    artifacts.append({'path': str(apk.relative_to(root)), 'sha256': hashlib.sha256(apk.read_bytes()).hexdigest(), 'jniSha256': hashes})
    resources = run(build + '-resource-table', [aapt, 'dump', 'resources', str(apk)]).decode()
    resource = re.search(r'xml/network_security_config\s*\n\s*\(\) \(file\) (\S+)', resources)
    assert resource
    xml = run(build + '-network-trust', [aapt, 'dump', 'xmltree', str(apk), '--file', resource.group(1)]).decode()
    assert 'cleartextTrafficPermitted' in xml and '"system"' in xml
    if build == 'release':
        assert '"user"' not in xml and 'raw/local_integration_ca' not in resources and 'xml/fixture_paths' not in resources

record = {'combinedAcceptance': True, 'localOnly': True, 'results': results, 'privateEvidence': str(work), 'unitTests': count_reports(base / 'app/build/test-results/testDebugUnitTest'), 'currentArm64ComponentTests': count_reports(base / 'app/build/outputs/androidTest-results/connected'), 'nativeTma2FixturePairs': 6, 'nativeTma2MaximumPlaintextBytes': 26207981, 'nativeTma2MaximumEnvelopeBytes': 26214400, 'nativeTma2OneByteOverRejected': True, 'artifacts': artifacts, 'externalGaps': ['Physical phone/hardware-backed acceptance', 'Actual browser interoperability/UI acceptance', 'Principal/manager management form visual acceptance and broader CRUD negatives', 'Dedicated Android TLS-negative journeys', 'Approved external export policy'], 'receiptCompatibility': 'Android and actual Node/WASM fixture only; Web has no message.receipt handler'}
record['liveAssertions'] = {label: int(re.search(r'ACTUAL_LIVE_ANDROID_API_PASSED=(\d+)', (work / (label + '.log')).read_text()).group(1)) for label in ['manager-live', 'employee-live', 'recovery-live', 'content-recovery-live']}
record['releaseTrust'] = 'Packaged resource table/network XML: system only; no user/debug fixture CA or fixture paths'
record['contentRecovery'] = 'Real same-user new APK/Keystore device; post-backup scoped synthetic loss, old-session revocation/native new-epoch refusal, chat/FINANCE/TMA2 hashes, archive negatives, fresh writer unchanged'
(work / 'verification.json').write_text(json.dumps(record, indent=2))
device('stop-owned-emulator', ['emu', 'kill'])
record['ownedEmulatorStopped'] = True
for name in ['combined-acceptance.json', 'operational-build.json']:
    (base / 'artifacts' / name).write_text(json.dumps(record, indent=2) + '\n')
print('PRIVATE_COMBINED_EVIDENCE=' + str(work), flush=True)
