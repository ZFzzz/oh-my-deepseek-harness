"""Copy the two standalone desktop pets' frames into installable NousQuest skins."""
import argparse
from concurrent.futures import ThreadPoolExecutor
import gzip
import io
import json
from pathlib import Path
import struct
import subprocess
from zipfile import ZIP_DEFLATED, ZipFile

from PIL import Image, ImageChops

SKINS = ('lulu', 'lumei')
CLIPS = {
    'idle': '待机呼吸', 'click-wave': '挥手问好', 'work-think': '工作-思考',
    'work-type': '工作-忙碌', 'work-wait': '工作-等待批准', 'work-success': '工作-庆祝',
    'work-error': '工作-冒汗', 'sleep-loop': '睡觉-呼呼', 'drag': '悬空蹬腿',
    'stretch': '伸懒腰', 'dance': '跟着节拍摇', 'move-run': '小步快跑',
    'click-hop': '开心跳一下', 'click-laugh': '咯咯笑', 'click-shy': '害羞歪头',
    'peek': '探头看看', 'yawn': '打哈欠', 'snack': '啃饭团', 'drink': '喝一口',
    'bubble': '吹泡泡', 'spin': '摇摆转身', 'nap': '眯一会儿',
}
NATIVE_SIZE = (238, 242)
STAGE_SIZE = (432, 243)
REACTIONS = [CLIPS[name] for name in ('click-wave', 'click-hop', 'click-laugh', 'click-shy')]
UNPREMULTIPLY = [
    [min(255, (value * 255 + alpha // 2) // alpha) if alpha else 0 for value in range(256)]
    for alpha in range(256)
]


def read_frames(source):
    """Decode NQP1 delta frames and restore straight alpha for WebM."""
    with source.open('rb') as f:
        magic, width, height, fps, count = struct.unpack('<4sHHHH', f.read(12))
        if magic != b'NQP1' or (width, height) != NATIVE_SIZE or fps != 16 or not 1 <= count <= 120:
            raise ValueError(f'Unexpected standalone clip header in {source}')
        previous = Image.new('RGBA', NATIVE_SIZE)
        with gzip.GzipFile(fileobj=f) as payload:
            for _ in range(count):
                delta = Image.frombytes('RGBA', NATIVE_SIZE, payload.read(width * height * 4))
                previous = ImageChops.add_modulo(previous, delta)
                rgba = bytearray(width * height * 4)
                for i, (b, g, r, a) in enumerate(previous.getdata()):
                    q = UNPREMULTIPLY[a]
                    rgba[4*i:4*i+4] = bytes((q[r], q[g], q[b], a))
                stage = Image.new('RGBA', STAGE_SIZE)
                stage.paste(Image.frombytes('RGBA', NATIVE_SIZE, bytes(rgba)), (97, 0))
                yield stage.tobytes()
            if payload.read(1):
                raise ValueError(f'Trailing frame data in {source}')


def encode(source, target, repeats):
    frames = list(read_frames(source))
    subprocess.run([
        'ffmpeg', '-hide_banner', '-loglevel', 'error', '-y', '-f', 'rawvideo',
        '-pixel_format', 'rgba', '-video_size', '432x243', '-framerate', '16', '-i', '-',
        '-an', '-c:v', 'libvpx-vp9', '-pix_fmt', 'yuva420p', '-auto-alt-ref', '0',
        '-crf', '19', '-b:v', '0', '-deadline', 'good', '-cpu-used', '4',
        '-threads', '2', '-filter_threads', '1', str(target),
    ], input=b''.join(frames * repeats), check=True)


def export_skin(source_root, output, skin, pool):
    base = source_root / skin / 'pack' / 'pet'
    native_assets = source_root / 'windows-desktop-pets' / 'assets'
    pet = output / 'pet'
    animation = pet / f'{skin}-animation'
    animation.mkdir(parents=True, exist_ok=True)
    jobs = [
        pool.submit(encode, native_assets / f'{skin}-{clip}.pets', animation / f'{name}.webm',
                    3 if clip == 'move-run' else 1)
        for clip, name in CLIPS.items()
    ]
    config_path = base / f'{skin}-config.json'
    config = json.loads(config_path.read_text())
    config['animations']['clicks'] = REACTIONS
    for move in config['animations']['moves']['actions']:
        if move['name'] == CLIPS['move-run']:
            move['params'].update(leadSec=0, tailSec=0, minDist=150, maxDist=245)
    files = {p.relative_to(base): p for p in base.glob(f'{skin}-*') if p.is_file()}
    for folder, extension in (('animation', 'webm'), ('memes', 'png')):
        for path in (base / f'{skin}-{folder}').glob(f'*.{extension}'):
            files[path.relative_to(base)] = path
    for relative in files:
        source = files[relative]
        if relative.name == config_path.name:
            (pet / relative).write_text(json.dumps(config, ensure_ascii=False, indent=2) + '\n')
        elif relative.parent.name != animation.name or relative.stem not in CLIPS.values():
            (pet / relative).parent.mkdir(parents=True, exist_ok=True)
            (pet / relative).write_bytes(source.read_bytes())
    for job in jobs:
        job.result()
    bundle = output / f'nousquest-{skin}-pet-standalone-1.2.0.zip'
    with ZipFile(bundle, 'w', ZIP_DEFLATED) as archive:
        for relative in sorted(files | {
            Path(animation.name) / f'{name}.webm': None for name in CLIPS.values()
        }):
            archive.write(pet / relative, Path('pet') / relative)
        archive.writestr('安装说明.md', """# 念启桌宠皮肤

退出念启，将 ZIP 中的 pet 文件夹合并到念启配置目录的 dsh-pet 文件夹。
macOS 默认是 ~/.dsh/dsh-pet，Windows 默认是 %USERPROFILE%\\.dsh\\dsh-pet。
若系统提示已有同名文件，覆盖这套皮肤的文件即可。
重新打开念启，在设置的桌宠配置里选用对应皮肤。
""")
    print(f'{bundle} ({bundle.stat().st_size:,} bytes)', flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('pet_skins', type=Path, help='Directory containing the standalone and original skin sources')
    parser.add_argument('output', type=Path)
    args = parser.parse_args()
    with ThreadPoolExecutor(max_workers=6) as pool:
        for skin in SKINS:
            export_skin(args.pet_skins, args.output, skin, pool)


if __name__ == '__main__':
    main()
