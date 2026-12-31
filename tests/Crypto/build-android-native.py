#!/usr/bin/env python3
"""Build both JNI ABIs first, verify ELF/provenance, then back up and replace both.

Does not download NDK, install targets, or accept licenses. Supply a separately
approved NDK whose archive has already been verified against a trusted published
SHA-256; the receipt must contain archive_url, archive_path,
checksum_source_url, published_sha256, actual_sha256.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
from datetime import datetime, timezone


def digest(path):
    h = hashlib.sha256()
    with path.open('rb') as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b''):
            h.update(chunk)
    return h.hexdigest()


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
    args = parser.parse_args()
    root = Path(__file__).resolve().parents[2]
    crypto = root / 'src/Crypto'
    work = args.work.resolve()
    ndk = args.ndk.resolve()
    receipt = json.loads(args.ndk_receipt.read_text())
    expected = receipt.get('published_sha256', '')
    if len(expected) != 64 or any(c not in '0123456789abcdef' for c in expected.lower()):
        raise ValueError('NDK receipt needs a trusted published SHA-256; SHA-1 alone is not sufficient')
    if expected.lower() != receipt.get('actual_sha256', '').lower() or not receipt.get('archive_url'):
        raise ValueError('NDK archive verification receipt does not match')
    if not receipt.get('checksum_source_url') or digest(Path(receipt.get('archive_path', ''))) != expected.lower():
        raise ValueError('NDK archive must exist and match the trusted published SHA-256 receipt')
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
              'ndk': str(ndk), 'ndk_properties': (ndk / 'source.properties').read_text(),
              'ndk_archive_verification': receipt, 'api': args.api,
              'rustc': run([str(args.rustc), '--version', '--verbose'], capture_output=True),
              'cargo': run([str(args.cargo), '--version'], capture_output=True),
              'source_sha256': source_hashes, 'outputs': {},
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
    print(f'Both JNI ABIs built and replaced; provenance/backups: {work}')


if __name__ == '__main__':
    main()
