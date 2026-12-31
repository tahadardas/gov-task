#!/usr/bin/env python3
"""Build both JNI ABIs and verify ELF/provenance; copy only with --copy-jni.

Does not download NDK, install targets, or accept licenses. Supply a separately
approved NDK r29 using Google's HTTPS + published SHA-1 bootstrap. Pin the
locally measured SHA-256 for subsequent builds, never label it official.
Receipt: archive_url, archive_path, checksum_source_url, published_sha1,
actual_sha1, pinned_sha256, sha256_origin="locally-measured".
"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
from urllib.parse import urlparse
from datetime import datetime, timezone


def digest(path, algorithm='sha256'):
    h = hashlib.new(algorithm)
    with path.open('rb') as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b''):
            h.update(chunk)
    return h.hexdigest()


def verify_ndk_archive(receipt):
    # Pin r29, the original project tool version, rather than upgrading to r30.
    official_url = 'https://dl.google.com/android/repository/android-ndk-r29-darwin.zip'
    official_metadata = 'https://dl.google.com/android/repository/repository2-3.xml'
    official_sha1 = '03d29fbb57e3c05a7d53597dd011d856c1456a4f'
    if receipt.get('archive_url') != official_url or receipt.get('checksum_source_url') != official_metadata:
        raise ValueError('Receipt must name the canonical HTTPS Google r29 archive and metadata')
    for field in ['archive_url', 'checksum_source_url']:
        parsed = urlparse(receipt[field])
        if parsed.scheme != 'https' or parsed.hostname != 'dl.google.com':
            raise ValueError('NDK bootstrap requires authenticated Google HTTPS; no TLS downgrade')
    if receipt.get('published_sha1', '').lower() != official_sha1:
        raise ValueError('NDK r29 published SHA-1 does not match inspected official metadata')
    archive = Path(receipt.get('archive_path', ''))
    actual_sha1 = digest(archive, 'sha1')
    if actual_sha1 != official_sha1 or receipt.get('actual_sha1', '').lower() != actual_sha1:
        raise ValueError('NDK archive failed published SHA-1 bootstrap verification')
    actual_sha256 = digest(archive)
    if receipt.get('sha256_origin') != 'locally-measured' or receipt.get('pinned_sha256', '').lower() != actual_sha256:
        raise ValueError('Local SHA-256 provenance pin does not match the NDK archive')
    return {'source': 'Google HTTPS and published SHA-1 bootstrap; local SHA-256 pin',
            'published_sha1': official_sha1, 'locally_measured_sha256': actual_sha256,
            'warning': 'SHA-1 is not collision-resistant; local SHA-256 is not an official published checksum'}


def run(command, **kwargs):
    result = subprocess.run(command, check=True, text=True, **kwargs)
    return result.stdout if kwargs.get('capture_output') else None


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--ndk', required=True, type=Path)
    parser.add_argument('--rustc', required=True, type=Path)
    parser.add_argument('--cargo', default='/opt/homebrew/bin/cargo', type=Path)
    parser.add_argument('--ndk-receipt', required=True, type=Path)
    parser.add_argument('--work', required=True, type=Path)
    parser.add_argument('--api', type=int, default=26)
    parser.add_argument('--copy-jni', action='store_true', help='Explicitly copy only after both builds pass; otherwise build/report only')
    args = parser.parse_args()
    root = Path(__file__).resolve().parents[2]
    crypto = root / 'src/Crypto'
    work = args.work.resolve()
    ndk = args.ndk.resolve()
    receipt = json.loads(args.ndk_receipt.read_text())
    verified_archive = verify_ndk_archive(receipt)
    if args.api < 26:
        raise ValueError('API must be at least 26')
    bin_dir = ndk / 'toolchains/llvm/prebuilt/darwin-x86_64/bin'
    pairs = [('aarch64-linux-android', 'arm64-v8a', 'AArch64'),
             ('x86_64-linux-android', 'x86_64', 'Advanced Micro Devices X86-64')]
    for tool in [args.rustc, args.cargo, bin_dir / 'llvm-readelf', ndk / 'source.properties']:
        if not tool.is_file():
            raise FileNotFoundError(tool)
    for target, _, _ in pairs:
        if not (bin_dir / f'{target}{args.api}-clang').is_file():
            raise FileNotFoundError(f'NDK linker absent: {target}{args.api}-clang')
    properties = (ndk / 'source.properties').read_text()
    if not any(line.strip() == 'Pkg.Revision = 29.0.14206865' for line in properties.splitlines()):
        raise ValueError('Standalone NDK revision must match original project r29 (29.0.14206865)')
    work.mkdir(parents=True, exist_ok=True)
    provenance = work / 'provenance.json'
    if provenance.exists():
        raise FileExistsError('Use a fresh work directory; do not overwrite a previous provenance record')
    inputs = sorted([crypto / 'Cargo.toml', crypto / 'Cargo.lock', crypto / 'tm-crypto/Cargo.toml',
                     *list((crypto / 'tm-crypto/src').rglob('*.rs'))])
    source_hashes = {str(p.relative_to(root)): digest(p) for p in inputs}
    env = dict(os.environ)
    env['RUSTC'] = str(args.rustc.resolve())
    # Prevent caller flags from overriding target defaults or the page alignment.
    env.pop('RUSTFLAGS', None)
    env.pop('CARGO_ENCODED_RUSTFLAGS', None)
    env['CARGO_INCREMENTAL'] = '0'
    record = {'created_utc': datetime.now(timezone.utc).isoformat(),
              'ndk': str(ndk), 'ndk_properties': properties,
              'ndk_archive_verification': receipt, 'api': args.api,
              'verification_source': verified_archive, 'jni_status': 'not copied',
              'rustc': run([str(args.rustc), '--version', '--verbose'], capture_output=True),
              'cargo': run([str(args.cargo), '--version'], capture_output=True),
              'source_sha256': source_hashes, 'outputs': {},
              'ndk_tool_sha256': {name: digest(bin_dir / name) for name in ['clang', 'llvm-readelf']},
              'runtime_status': 'NOT TESTED: requires real Android instrumentation; ELF build is not runtime proof'}
    target_dir = work / 'target'
    for target, abi, machine in pairs:
        variable = target.upper().replace('-', '_')
        env[f'CARGO_TARGET_{variable}_LINKER'] = str(bin_dir / f'{target}{args.api}-clang')
        env[f'CARGO_TARGET_{variable}_RUSTFLAGS'] = '-C link-arg=-Wl,-z,max-page-size=16384'
        command = [str(args.cargo), 'build', '--release', '--locked', '-p', 'tm-crypto',
                   '--target', target, '--target-dir', str(target_dir)]
        with (work / f'{abi}-build.log').open('w') as log:
            run(command, cwd=crypto, env=env, stdout=log, stderr=subprocess.STDOUT)
        library = target_dir / target / 'release/libtm_crypto.so'
        details = run([str(bin_dir / 'llvm-readelf'), '--wide', '-h', '-l', '-d', '--dyn-syms', str(library)], capture_output=True)
        (work / f'{abi}-elf.txt').write_text(details)
        if machine not in details:
            raise ValueError(f'Wrong ELF machine for {abi}')
        loads = [line for line in details.splitlines() if line.strip().startswith('LOAD ')]
        if not loads or any(int(line.split()[-1], 16) < 16384 for line in loads):
            raise ValueError(f'ELF LOAD page alignment is below 16 KiB: {abi}')
        for symbol in ['tm_call', 'tm_free', 'tm_attachment_seal', 'tm_attachment_open']:
            if not any(line.split()[-1] == symbol for line in details.splitlines() if line.split()):
                raise ValueError(f'Missing exported ABI symbol: {symbol}')
        record['outputs'][abi] = {'build_command': command, 'linker': env[f'CARGO_TARGET_{variable}_LINKER'],
                                 'rustflags': env[f'CARGO_TARGET_{variable}_RUSTFLAGS'],
                                 'artifact': str(library), 'sha256': digest(library), 'elf_load_alignment': loads}
    if source_hashes != {str(p.relative_to(root)): digest(p) for p in inputs}:
        raise RuntimeError('Crypto source/lock changed during builds; neither JNI file will be replaced')
    provenance.write_text(json.dumps(record, indent=2))
    if not args.copy_jni:
        print(f'Both JNI ABIs built and verified; NO JNI COPY. Artifacts/provenance: {work}')
        return
    # Both builds and validations succeeded. Preserve both old files before touching either.
    backup = work / 'previous-jni'
    for _, abi, _ in pairs:
        destination = root / f'src/Android/app/src/main/jniLibs/{abi}/libtm_crypto.so'
        previous = backup / abi / 'libtm_crypto.so'
        previous.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(destination, previous)
        record['outputs'][abi]['previous_sha256'] = digest(previous)
    staged = []
    for target, abi, _ in pairs:
        destination = root / f'src/Android/app/src/main/jniLibs/{abi}/libtm_crypto.so'
        with tempfile.NamedTemporaryFile(dir=destination.parent, prefix='.tm-crypto-', delete=False) as temporary:
            temporary_path = Path(temporary.name)
        shutil.copy2(target_dir / target / 'release/libtm_crypto.so', temporary_path)
        if digest(temporary_path) != record['outputs'][abi]['sha256']:
            raise RuntimeError('Staged JNI copy failed hash verification')
        staged.append((temporary_path, destination, abi))
    # A filesystem cannot atomically replace two paths; retain backups/provenance for recovery.
    provenance.write_text(json.dumps(record, indent=2))
    for temporary_path, destination, abi in staged:
        os.replace(temporary_path, destination)
        if digest(destination) != record['outputs'][abi]['sha256']:
            raise RuntimeError('Installed JNI copy failed hash verification; previous files retained in work directory')
    record['jni_status'] = 'both copied and hash-verified; prior binaries backed up'
    provenance.write_text(json.dumps(record, indent=2))
    print(f'Both JNI ABIs built and replaced; provenance/backups: {work}')


if __name__ == '__main__':
    main()
