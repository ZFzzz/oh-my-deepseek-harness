"""Render the two pets from their separate photographic cutouts at the player's native framing."""

import argparse
from concurrent.futures import ProcessPoolExecutor
from functools import lru_cache
import json
from math import ceil, cos, floor, radians, sin
from pathlib import Path
import subprocess
import tempfile

import numpy as np
from PIL import Image
from acting import pose
from props import draw as draw_props

ROOT = Path(__file__).resolve().parent
CATALOG = json.loads((ROOT / "catalog.json").read_text())
CLIPS = CATALOG["clips"]
FPS = 24
SIZE = (960, 540)
GROUND = (256, 476)
CANVAS_OFFSET = (224, 34)


def transform(pivot=(0, 0), angle=0, scale=(1, 1), shift=(0, 0)):
    """Map a point in the source image into its parent's coordinates."""
    px, py = pivot
    sx, sy = scale
    a = radians(angle)
    xx, xy = sx * cos(a), -sy * sin(a)
    yx, yy = sx * sin(a), sy * cos(a)
    return np.array([[xx, xy, px + shift[0] - xx * px - xy * py],
                     [yx, yy, py + shift[1] - yx * px - yy * py],
                     [0, 0, 1]], dtype=float)


def point(matrix, xy):
    return tuple((matrix @ (*xy, 1))[:2])


class Layer:
    def __init__(self, image):
        self.box = image.getbbox()
        self.image = image.crop(self.box)
        x0, y0, x1, y1 = self.box
        self.corners = np.array([[x0, x0, x1, x1], [y0, y1, y0, y1], [1, 1, 1, 1]])

    def paint(self, dst, mat, image=None):
        image = self.image if image is None else image
        corners = mat @ self.corners
        x, y = (floor(v) - 1 for v in corners[:2].min(axis=1))
        right, bottom = (ceil(v) + 1 for v in corners[:2].max(axis=1))
        back = np.linalg.inv(mat)
        back[:2, 2] += back[:2, :2] @ (x, y) - np.array(self.box[:2])
        patch = image.transform((right-x, bottom-y), Image.Transform.AFFINE, back[:2].ravel(),
                                Image.Resampling.BICUBIC)
        dst.alpha_composite(patch, (x, y))


class Feature:
    """Move only the visible feature inside a small feathered patch of the original face."""
    def __init__(self, face, region):
        cx, cy, rx, ry = region
        self.left, self.top = floor(cx-rx-5), floor(cy-ry-5)
        box = (self.left, self.top, ceil(cx+rx+6), ceil(cy+ry+6))
        original = face.crop(box)
        pixels = np.asarray(original)
        h, w = pixels.shape[:2]
        yy, xx = np.mgrid[:h, :w]
        dist = np.sqrt(((xx+self.left-cx)/(rx+2))**2 + ((yy+self.top-cy)/(ry+2))**2)
        weight = np.clip((1.15-dist)/.17, 0, 1)
        mask = Image.fromarray((255 * weight).astype('uint8'))
        self.patch = original.copy()
        self.patch.putalpha(mask)
        # Interpolate between the undisturbed cheeks at each edge of the patch.
        mix = np.linspace(0, 1, w)[None, :, None]
        skin = np.rint(pixels[:, :1] * (1-mix) + pixels[:, -1:] * mix).astype('uint8')
        self.clean = Image.fromarray(skin)
        self.mask = mask
        self.size = original.size

    def clear(self, image, opacity=1):
        mask = self.mask if opacity == 1 else self.mask.point(lambda a: round(a * opacity))
        image.paste(self.clean, (self.left, self.top), mask)

    def eye(self, image, closed, dx, dy):
        w, h = self.size
        height = max(2, round(h * (1 - .95 * closed)))
        dx, dy = round(dx), round(dy)
        if height == h and dx == 0 and dy == 0:
            return
        self.clear(image)
        patch = self.patch.resize((w, height), Image.Resampling.LANCZOS)
        image.alpha_composite(patch, (self.left + dx, self.top + (h-height)//2 + dy))


class Pet:
    def __init__(self, name):
        self.name = name
        directory = ROOT / name
        self.rig = json.loads((directory / 'rig.json').read_text())
        self.layers = {p.stem: Layer(Image.open(p).convert('RGBA')) for p in directory.glob('*.png')}
        head = self.layers['head']
        left, top = head.box[:2]
        def local(region):
            x, y, rx, ry = region
            return x-left, y-top, rx, ry
        self.eyes = [Feature(head.image, local(eye)) for eye in self.rig['eyes']]
        self.mouth = Feature(head.image, local(self.rig['mouth']))
        # The reference pose of Lumei's left arm already bends up to her collar.
        self.hands = {'lulu': ((143, 395), (379, 375)),
                      'lumei': ((169, 319), (362, 392))}[name]

    def face(self, p):
        face = self.layers['head'].image.copy()
        for side, eye in zip('LR', self.eyes):
            eye.eye(face, max(p['blink'], p.get('wink'+side, 0)),
                    p.get('gazeX', 0) * 2, p.get('gazeY', 0) * 1.6)
        smile = p.get('smile', 0)
        if smile > .005:
            self.mouth.clear(face, smile)
            lip = self.layers['smile']
            x, y = self.layers['head'].box[:2]
            opacity = lip.image.getchannel('A').point(lambda a: round(a*smile))
            colored = lip.image.copy()
            colored.putalpha(opacity)
            face.alpha_composite(colored, (lip.box[0]-x, lip.box[1]-y))
        return face

    def frame(self, clip, t, seconds):
        phase = t/seconds
        pose_data = pose(clip, t, seconds, self.name)
        at = lambda key: pose_data.get(key, 0)
        rig = self.rig
        lean = at('roll')
        compression = at('squash') - .115 * at('crouch')
        offset = (CANVAS_OFFSET[0] + at('x'), CANVAS_OFFSET[1] + at('y'))
        base = transform(GROUND, lean, (1 - .37*compression, 1 + compression), offset)
        if clip in ('sleep-in', 'sleep-loop', 'sleep-out', 'nap'):
            rest = at('crouch') / .91
            direction = -1 if self.name == 'lumei' else 1
            # Recline around the hips so the cheek and body settle close to the feet.
            base = base @ transform((256, 399), direction*60*rest, shift=(-direction*74*rest, -49*rest))

        canvas = Image.new('RGBA', SIZE)
        mats = {}
        arm_extension = 0
        arm_extra = None
        for side in 'LR':
            arm, foot = 'arm'+side, 'foot'+side
            mats[foot] = base @ transform(rig[foot], at(foot), shift=(0, at(foot+'y')))
            arm_angle = at(arm)
            shoulder = rig[arm]
            arm_mat = base @ transform(shoulder, arm_angle)
            if self.name == 'lumei' and side == 'L':
                # Her photographed left fist is already at the shoulder. Unfold the
                # matching sleeve beneath the original fist as she reaches out.
                arm_extension = min(1, abs(arm_angle)/76)
                mirrored = transform(rig['armR'], scale=(-1, 1),
                                     shift=(shoulder[0]-rig['armR'][0], shoulder[1]-rig['armR'][1]))
                arm_extra = arm_mat @ transform(shoulder, scale=(.88, max(.025, .88*arm_extension))) @ mirrored
                arm_mat = arm_mat @ transform(shift=(-13*arm_extension, 63*arm_extension))
            mats[arm] = arm_mat
            self.layers[foot].paint(canvas, mats[foot])

        def paint_arm(arm):
            if arm == 'armL' and arm_extra is not None and arm_extension > .02:
                self.layers['armR'].paint(canvas, arm_extra)
            self.layers[arm].paint(canvas, mats[arm])
        yaw, nod = at('headYaw'), at('headNod')
        head = base @ transform(rig['head'], at('headTilt'), (1-.00011*yaw*yaw, 1-.00011*nod*nod),
                                (yaw*.62, nod*.52))
        front, middle = [], []
        for side in 'LR':
            arm = 'arm'+side
            if pose_data.get(arm+'front', False):
                front.append(arm)
            elif side == 'L' and self.name == 'lumei':
                middle.append(arm)
            else:
                paint_arm(arm)
        self.layers['body'].paint(canvas, base)
        for arm in middle:
            paint_arm(arm)
        if 'bag' in self.layers:
            self.layers['bag'].paint(canvas, base)
        self.layers['head'].paint(canvas, head, self.face(pose_data))
        for arm in front:
            paint_arm(arm)
        anchors = {
            'mouth': point(head, rig['mouth'][:2]), 'head': point(head, rig['head']),
            'top': point(head, (256, self.layers['head'].box[1])),
            'center': point(base, (255, 367)), 'ground': point(base, GROUND),
            'handL': point(mats['armL'], self.hands[0]), 'handR': point(mats['armR'], self.hands[1]),
        }
        draw_props(canvas, clip, phase, anchors, self.name)
        return canvas


@lru_cache(maxsize=2)
def pet(name):
    return Pet(name)


def render(job):
    name, clip, out = job
    localized, seconds = CLIPS[clip]
    dest = out / f'{name}-animation' / (localized+'.webm')
    dest.parent.mkdir(parents=True, exist_ok=True)
    count = round(seconds*FPS)
    with tempfile.TemporaryDirectory(dir=dest.parent) as tmp:
        video = Path(tmp) / 'clip.webm'
        # Transparent padding is constant. Send the smaller active area through the pipe.
        cmd = ['ffmpeg', '-v', 'error', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', '720x540',
               '-r', str(FPS), '-i', '-', '-filter_threads', '1', '-vf', 'pad=960:540:120:0:color=black@0',
               '-c:v', 'libvpx-vp9', '-pix_fmt', 'yuva420p', '-crf', '27', '-b:v', '0',
               '-auto-alt-ref', '0', '-cpu-used', '6', '-threads', '2', '-an', str(video)]
        with subprocess.Popen(cmd, stdin=subprocess.PIPE) as encoder:
            try:
                for i in range(count):
                    frame = pet(name).frame(clip, seconds*i/(count-1), seconds)
                    bbox = frame.getbbox()
                    if bbox is None or bbox[0] <= 120 or bbox[2] >= 840 or bbox[1] <= 0 or bbox[3] >= 540:
                        raise ValueError(f'{name} {clip} frame {i} exceeds the active area: {bbox}')
                    encoder.stdin.write(frame.crop((120, 0, 840, 540)).tobytes())
                encoder.stdin.close()
            except BaseException:
                encoder.kill()
                raise
            if encoder.wait():
                raise RuntimeError(f'VP9 encoding failed for {dest}')
        video.replace(dest)
    print(name, clip, count, flush=True)


def static_art(name, out):
    character = pet(name)
    neutral = Image.open(ROOT / name / 'neutral.png').convert('RGBA')
    neutral.crop(neutral.getbbox()).save(out / f'{name}-character.png')
    x0, y0, x1, y1 = character.layers['head'].box
    size = max(x1-x0, y1-y0) + 22
    left, top = round((x0+x1-size)/2), y0-10
    neutral.crop((left, top, left+size, top+size)).resize((320,320), Image.Resampling.LANCZOS).save(out / f'{name}-avatar.png')
    directory = out / f'{name}-memes'
    directory.mkdir(exist_ok=True)
    for label, clip in CATALOG['memes'].items():
        seconds = CLIPS[clip][1]
        frame = character.frame(clip, seconds * (.41 if clip == 'work-success' else .52), seconds)
        frame.crop(frame.getbbox()).save(directory / (label+'.png'))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('output', type=Path)
    parser.add_argument('clips', nargs='*')
    parser.add_argument('--pet', choices=('lulu','lumei'), action='append')
    parser.add_argument('--jobs', type=int, default=3)
    args = parser.parse_args()
    selected = args.clips or list(CLIPS)
    if invalid := set(selected) - CLIPS.keys():
        parser.error('Unknown clips: ' + ', '.join(sorted(invalid)))
    args.output.mkdir(parents=True, exist_ok=True)
    names = args.pet or ('lulu','lumei')
    for name in names:
        static_art(name, args.output)
    with ProcessPoolExecutor(max_workers=args.jobs) as pool:
        list(pool.map(render, ((s, c, args.output) for c in selected for s in names)))


if __name__ == '__main__':
    main()
