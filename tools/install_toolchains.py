# -*- coding: utf-8 -*-
"""安装桌面与移动端构建所需的工具链。"""
import os, subprocess, sys, time, zipfile, urllib.request

for _s in (sys.stdout, sys.stderr):
    try:
        _s.reconfigure(encoding='utf-8', errors='replace')
    except Exception:
        pass

# 代理从环境变量拿，不写死在仓库里：INK_PROXY 优先，其次标准的 HTTPS_PROXY。
PROXY = os.environ.get('INK_PROXY') or os.environ.get('HTTPS_PROXY') or ''
TOOLS = os.path.abspath('data/raw/toolchains')
os.makedirs(TOOLS, exist_ok=True)
if PROXY:
    os.environ['HTTP_PROXY'] = PROXY
    os.environ['HTTPS_PROXY'] = PROXY


def log(msg):
    print(msg, flush=True)


FASTDL = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'fastdl.py')


def fetch(url, dest, timeout=1800):
    if os.path.exists(dest) and os.path.getsize(dest) > 1024:
        log(f'  已存在 {os.path.basename(dest)}')
        return dest
    log(f'  下载 {url}')
    proc = subprocess.run(
        [sys.executable, FASTDL, url, dest, '--workers', '16', '--chunk-mb', '4', '--proxy', PROXY],
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, encoding='utf-8', errors='replace')
    for line in (proc.stdout or '').splitlines()[-3:]:
        log('    ' + line)
    log(f'  完成 {os.path.getsize(dest)/1e6:.1f} MB')
    return dest


def step_rust():
    log('=== Rust ===')
    exe = os.path.join(TOOLS, 'rustup-init.exe')
    fetch('https://win.rustup.rs/x86_64', exe)
    subprocess.run([exe, '-y', '--default-toolchain', 'stable', '--profile', 'minimal',
                    '--no-modify-path'], check=False)
    cargo = os.path.expandvars(r'%USERPROFILE%\.cargo\bin\cargo.exe')
    if os.path.exists(cargo):
        v = subprocess.run([cargo, '--version'], capture_output=True, text=True)
        log('  ' + v.stdout.strip())
    else:
        log('  cargo 未就绪')


def step_vs():
    log('=== Visual Studio Build Tools (C++) ===')
    exe = os.path.join(TOOLS, 'vs_BuildTools.exe')
    fetch('https://aka.ms/vs/17/release/vs_BuildTools.exe', exe)
    log('  开始安装（较慢，可能 20-40 分钟）')
    subprocess.run([exe, '--quiet', '--wait', '--norestart', '--nocache',
                    '--add', 'Microsoft.VisualStudio.Workload.VCTools',
                    '--includeRecommended'], check=False)
    log('  安装结束')


def step_jdk():
    log('=== JDK 17 ===')
    z = os.path.join(TOOLS, 'jdk17.zip')
    fetch('https://api.adoptium.net/v3/binary/latest/17/ga/windows/x64/jdk/hotspot/normal/eclipse', z)
    dest = os.path.join(TOOLS, 'jdk')
    if not os.path.exists(dest):
        os.makedirs(dest, exist_ok=True)
        with zipfile.ZipFile(z) as zf:
            zf.extractall(dest)
    for root_dir, dirs, _ in os.walk(dest):
        if os.path.exists(os.path.join(root_dir, 'bin', 'java.exe')):
            log('  JDK: ' + root_dir)
            return root_dir
    return None


def step_android(jdk_dir):
    log('=== Android SDK ===')
    z = os.path.join(TOOLS, 'cmdline-tools.zip')
    fetch('https://dl.google.com/android/repository/commandlinetools-win-11076708_latest.zip', z)
    sdk = os.path.abspath('data/raw/android-sdk')
    tools_dir = os.path.join(sdk, 'cmdline-tools')
    if not os.path.exists(os.path.join(tools_dir, 'latest', 'bin', 'sdkmanager.bat')):
        os.makedirs(tools_dir, exist_ok=True)
        with zipfile.ZipFile(z) as zf:
            zf.extractall(tools_dir)
        inner = os.path.join(tools_dir, 'cmdline-tools')
        if os.path.exists(inner):
            for name in os.listdir(inner):
                os.rename(os.path.join(inner, name), os.path.join(tools_dir, 'latest'))
            os.rmdir(inner)
    env = dict(os.environ)
    env['JAVA_HOME'] = jdk_dir or ''
    env['ANDROID_HOME'] = sdk
    sdkmanager = os.path.join(tools_dir, 'latest', 'bin', 'sdkmanager.bat')
    log('  接受许可并安装 platform-tools / platform 34 / build-tools')
    subprocess.run([sdkmanager, '--sdk_root=' + sdk, '--licenses'], input='y\n' * 40,
                   text=True, env=env, check=False)
    subprocess.run([sdkmanager, '--sdk_root=' + sdk, 'platform-tools',
                    'platforms;android-34', 'build-tools;34.0.0'], env=env, check=False)
    log('  Android SDK 目录: ' + sdk)


if __name__ == '__main__':
    which = sys.argv[1] if len(sys.argv) > 1 else 'all'
    if which in ('all', 'rust'):
        step_rust()
    if which in ('all', 'vs'):
        step_vs()
    if which in ('all', 'jdk'):
        jdk = step_jdk()
    if which in ('all', 'android'):
        step_android(jdk if 'jdk' in locals() else None)
    log('工具链安装流程结束')
