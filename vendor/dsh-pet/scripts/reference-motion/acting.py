"""Choreography for the original Lulu and Lumei illustrations at a 512-pixel stage height."""

from math import cos, sin, tau


def _ease(value: float) -> float:
    value = max(0.0, min(1.0, value))
    return value * value * (3 - 2 * value)


def _key(phase, *keys):
    """Interpolate authored keyframes with a still tangent at each endpoint."""
    previous_time, previous_value = keys[0]
    for time, value in keys[1:]:
        if phase <= time:
            return previous_value + (value - previous_value) * _ease((phase - previous_time) / (time - previous_time))
        previous_time, previous_value = time, value
    return previous_value


def _hold(phase, start, peak, release, end):
    return _key(phase, (start, 0), (peak, 1), (release, 1), (end, 0))


def _sleep(amount, breath, girl):
    side = -1 if girl else 1
    return dict(crouch=.91 * amount, squash=-.06 * amount + .015 * breath,
                headTilt=side * 15 * amount, headNod=14 * amount - 2 * breath,
                headYaw=side * 9 * amount, roll=side * 4 * amount,
                blink=amount, gazeY=.65 * amount, x=side * 6 * amount,
                armL=18 * amount, armR=-23 * amount, armLfront=True, armRfront=True)


def _gait(clip, u, seconds, girl):
    """Feet contact the ground at the start and end of the runtime's walk interval."""
    run = clip in ('move-run', 'feed-run', 'feed-chase')
    tiptoe = clip == 'move-tiptoe'
    lead, tail = {'move-run': (.42, .39), 'move-tiptoe': (.45, .42),
                  'move-walk': (.48, .48)}.get(clip, (0, 0))
    stride_phase = max(0, min(1, (u * seconds - lead) / (seconds - lead - tail)))
    cycles = (5 if girl else 4) if run else (3 if tiptoe else 4)
    stride = sin(tau * cycles * stride_phase)
    moving = _hold(stride_phase, 0, .08, .92, 1)
    ready = _hold(u, 0, .08, .11, .20) if lead else 0
    stride_angle = 37 if run else 19 if tiptoe else 25
    arm_swing = (43 if girl else 54) if run else 29 if tiptoe else 23
    look = _hold(u, 0, .12, .84, 1)
    wobble = abs(stride)
    return dict(y=-(12 if run else 7 if tiptoe else 4) * wobble,
                roll=-(7 if run else 2) * moving - 2 * stride,
                headYaw=-15 * look + 4 * stride, headNod=(4 if run else 2) * wobble,
                headTilt=3 * stride, gazeX=-.92 * look, gazeY=(-.29 if tiptoe else .20) * look,
                crouch=.33 * ready + (.23 if run else .12) * moving * (1 - wobble),
                squash=.042 * wobble - .023 * ready, smile=(.78 if girl and run else .31) * moving,
                armL=(20 if run else 8) * moving + arm_swing * stride,
                armR=-(20 if run else 8) * moving + arm_swing * stride,
                footL=stride_angle * stride, footR=-stride_angle * stride,
                footLy=-(17 if run else 11) * max(0, stride),
                footRy=-(17 if run else 11) * max(0, -stride))


def pose(clip: str, t: float, seconds: float, skin: str) -> dict:
    """Return local pose offsets for one frame. Angles are in degrees and positive Y faces down."""
    u = max(0, min(1, t / seconds))
    girl = skin == 'lumei'
    side = -1 if girl else 1
    active = _hold(u, .025, .18, .82, .975)
    # Use seconds for eyelids so they still close and reopen naturally in short reactions.
    blink = max(_hold(t, at - .082, at, at + .022, at + .14) for at in (seconds * .30, seconds * .82))
    p = dict(blink=blink)

    if clip == 'idle':
        notice = _hold(u, .10, .23, .34, .49)
        follow = _hold(u, .16, .32, .45, .57)
        listen = _hold(u, .48, .64, .78, .92)
        p.update(gazeX=side * (.96 * notice - .62 * listen), gazeY=-.40 * notice + .21 * listen,
                 headYaw=side * (16 * follow - 8 * listen), headTilt=side * (5 * follow - 9 * listen),
                 headNod=-4 * follow + 5 * listen, roll=-side * 2.7 * follow,
                 x=side * (5.8 * follow - 3 * listen), squash=.017 * (1 - cos(tau * u * 2)) / 2,
                 armL=(23 * listen if girl else 6 * follow), armR=(-7 * follow if girl else -19 * listen),
                 footL=0 if girl else -8 * listen, footRy=-4 * listen if girl else 0,
                 smile=.49 * listen)
    elif clip == 'turn':
        check = _key(u, (0, 0), (.18, -.46), (.42, 1), (.65, .92), (.83, .31), (1, 0))
        pivot = _hold(u, .24, .49, .72, .96)
        p.update(gazeX=side * check, headYaw=side * 22 * check, headTilt=-side * 8 * pivot,
                 roll=side * 6 * pivot, x=side * 12 * pivot, armL=27 * pivot, armR=-17 * pivot,
                 footL=-side * 18 * pivot, footR=side * 17 * pivot,
                 footLy=-10 * _hold(u, .24, .38, .42, .54), crouch=.22 * pivot)
    elif clip in ('move-walk', 'move-run', 'move-tiptoe', 'feed-run', 'feed-chase'):
        p.update(_gait(clip, u, seconds, girl))
    elif clip == 'drag':
        swing, kick = sin(tau * u), sin(tau * u * (3 if girl else 2))
        p.update(x=side * 7 * swing, y=-10 - 2 * (1 - cos(tau * u * 2)),
                 roll=side * 12 * swing, headTilt=-side * 9 * swing, headYaw=-side * 12 * swing,
                 headNod=-8 + 3 * cos(tau * u * 2), gazeY=-.82, gazeX=-side * .77 * swing,
                 armL=67 + 23 * kick, armR=-68 + 21 * kick,
                 footL=35 * kick, footR=-31 * kick, footLy=-7 - 4 * kick, footRy=-7 + 4 * kick)
    elif clip in ('click-hop', 'work-success'):
        gather = _hold(u, .02, .16, .22, .31)
        flight = max(0, min(1, (u - .23) / .35))
        arc = 4 * flight * (1 - flight)
        landing = _hold(u, .54, .60, .66, .77)
        finish = _hold(u, .68, .78, .88, .99)
        p.update(x=side * (13 * arc + 4 * landing), y=-(39 if clip == 'work-success' else 31) * arc,
                 crouch=.78 * gather + .73 * landing, squash=-.082 * gather + .047 * arc - .058 * landing,
                 headNod=9 * gather - 10 * arc + 7 * landing, headTilt=side * (7 * arc - 5 * finish),
                 headYaw=side * 9 * finish, gazeY=.80 * gather - .87 * arc, roll=-side * 4.8 * arc,
                 armL=(121 if girl else 87) * arc + (33 if girl else 59) * finish,
                 armR=-(81 if girl else 122) * arc - (59 if girl else 26) * finish,
                 footL=side * 25 * arc, footR=-side * 30 * arc,
                 footLy=-(15 if girl else 6) * arc, footRy=-(7 if girl else 17) * arc,
                 smile=.94 * arc + .70 * finish)
    elif clip in ('click-wave', 'chat-hello'):
        notice = _hold(u, .02, .12, .17, .30)
        raised = _hold(u, .14, .34, .77, .91)
        wave = _hold(u, .30, .39, .71, .79) * sin(tau * (u - .32) * (6 if girl else 4.5))
        nod = _hold(u, .72, .83, .86, .97)
        height = 109 if clip == 'click-wave' else 86
        p.update(gazeX=side * (.62 * notice - .34 * raised), headYaw=side * (11 * notice - 9 * raised),
                 x=side * 6 * raised, crouch=.27 * notice + .28 * nod, roll=-side * 6 * raised,
                 headNod=-6 * raised + 12 * nod, headTilt=side * (10 * raised + 2 * wave),
                 footLy=-6 * raised if girl else 0, footRy=0 if girl else -4 * raised,
                 armL=height * raised + 26 * wave if girl else 16 * raised,
                 armR=-15 * raised if girl else -height * raised - 27 * wave,
                 armLfront=girl, armRfront=not girl, smile=max(.90 * raised, .45 * nod))
        if girl:
            p['winkR'] = .9 * _hold(u, .47, .52, .58, .64)
    elif clip == 'click-shy':
        recoil = _hold(u, .02, .11, .17, .31)
        cover = _hold(u, .15, .30, .68, .88)
        peek = _hold(u, .48, .63, .75, .92)
        p.update(x=side * (13 * recoil + 8 * cover), roll=-side * (7 * recoil + 5 * cover),
                 crouch=.69 * cover, headYaw=side * (20 * cover - 19 * peek), headTilt=side * 15 * cover,
                 headNod=-7 * recoil + 11 * cover - 6 * peek,
                 gazeX=side * (.84 * recoil - .90 * peek), gazeY=.69 * cover - .81 * peek,
                 armL=(128 if girl else 51) * cover - 19 * peek,
                 armR=-(58 if girl else 127) * cover + 19 * peek,
                 armLfront=True, armRfront=True, blink=max(blink, .96 * cover * (1 - peek)),
                 winkL=.96 * peek if girl else 0, winkR=0 if girl else .96 * peek,
                 smile=.68 * peek)
    elif clip == 'click-pout':
        fold = _hold(u, .08, .27, .77, .93)
        lift = _hold(u, .34, .45, .49, .56)
        stamp = _hold(u, .50, .58, .61, .72)
        p.update(gazeX=side * .90 * fold, gazeY=.44 * stamp, headYaw=side * 21 * fold,
                 headTilt=-side * 8 * fold, headNod=-6 * fold + 13 * stamp, roll=side * 5 * lift,
                 squash=-.075 * stamp, crouch=.44 * stamp, armL=-15 * fold, armR=17 * fold,
                 armLfront=True, armRfront=True, footL=-18 * lift if girl else 0,
                 footR=0 if girl else 17 * lift, footLy=-19 * lift if girl else 0,
                 footRy=0 if girl else -19 * lift, blink=max(blink, .51 * fold))
    elif clip == 'click-laugh':
        inhale = _hold(u, .01, .14, .21, .32)
        laugh = _hold(u, .23, .34, .70, .81)
        beat = laugh * (.5 - .5 * cos(tau * (u - .23) * (5.7 if girl else 4.5)))
        recover = _hold(u, .72, .82, .87, .98)
        p.update(headNod=-11 * inhale + 5 * laugh + 11 * beat, headTilt=side * (10 * inhale - 8 * recover),
                 roll=side * (4 * inhale - 5 * laugh), crouch=.18 * laugh + .49 * beat,
                 squash=.028 * inhale - .048 * beat, gazeX=-side * .67 * recover,
                 armL=(89 if girl else 24) * laugh + 14 * beat,
                 armR=-(21 if girl else 64) * laugh - 9 * beat, armLfront=True, armRfront=True,
                 blink=max(blink, .98 * laugh), smile=min(1, laugh + .50 * recover))
    elif clip in ('dance', 'hum'):
        dance = clip == 'dance'
        sway = sin(tau * u * (2 if dance else 1.5)) * active
        backbeat = sin(tau * u * (4 if dance else 3)) * active
        solo = _hold(u, .64, .75, .85, .96)
        p.update(x=side * (14 if dance else 5) * sway, roll=side * (9 if dance else 4) * sway,
                 headTilt=-side * (13 if dance else 8) * sway, headYaw=side * 15 * sway,
                 headNod=(7 if dance else 4) * backbeat, gazeX=side * .8 * sway,
                 crouch=(.30 if dance else .14) * abs(backbeat),
                 armL=(62 if dance else 21) * active + (39 if dance else 12) * sway + (26 if girl else 0) * solo,
                 armR=-(56 if dance else 15) * active + (43 if dance else 10) * sway - (0 if girl else 33) * solo,
                 footL=19 * sway, footR=-21 * sway,
                 footLy=-(15 if dance else 5) * max(sway, 0), footRy=-(14 if dance else 5) * max(-sway, 0),
                 smile=.8 * active)
        if girl:
            p['winkL'] = .95 * solo
    elif clip in ('stretch', 'yawn'):
        lift = _hold(u, .09, .38, .65, .89)
        shake = _hold(u, .62, .69, .77, .87) * sin(tau * u * 5)
        stretch = clip == 'stretch'
        p.update(y=-6 * lift, headNod=-15 * lift, headTilt=side * (8 * lift + 3 * shake),
                 squash=.070 * lift, crouch=.39 * _hold(u, .01, .09, .12, .23),
                 armL=(139 if stretch or girl else 27) * lift + 6 * shake,
                 armR=-(131 if stretch or not girl else 19) * lift + 6 * shake,
                 armLfront=not stretch, armRfront=not stretch, gazeY=-.74 * lift,
                 blink=max(blink, .96 * lift), smile=(.41 if stretch else .17) * lift)
    elif clip in ('nap', 'sleep-in', 'sleep-loop', 'sleep-out'):
        if clip == 'sleep-in':
            amount = _ease((u - .05) / .75)
        elif clip == 'sleep-out':
            amount = 1 - _ease((u - .10) / .63)
        elif clip == 'nap':
            amount = _hold(u, .03, .30, .70, .99)
        else:
            amount = 1
        breath = .5 * (1 - cos(tau * u)) * amount
        p.update(_sleep(amount, breath, girl))
        if clip == 'sleep-out':
            stretch = _hold(u, .57, .73, .84, .99)
            p.update(armL=p['armL'] + 97 * stretch, armR=p['armR'] - 89 * stretch,
                     headNod=p['headNod'] - 8 * stretch, smile=.55 * stretch)
    elif clip in ('peek', 'spin'):
        pivot = _key(u, (0, 0), (.11, -.27), (.31, 1), (.51, 1), (.72, -.71), (.82, -.64), (1, 0))
        spin = clip == 'spin'
        p.update(x=side * (10 if spin else 21) * pivot, headYaw=side * 22 * pivot,
                 headTilt=-side * (8 if spin else 14) * pivot, roll=side * (9 if spin else 6) * pivot,
                 gazeX=side * pivot, gazeY=-.48 * abs(pivot), crouch=.50 * active * (1 - abs(pivot)),
                 armL=(51 if spin else 31) * abs(pivot), armR=-(56 if spin else 21) * abs(pivot),
                 footL=side * 22 * pivot, footR=-side * 21 * pivot,
                 footLy=-13 * max(0, pivot), footRy=-12 * max(0, -pivot), smile=.49 * active)
    elif clip == 'toss':
        # The prop crosses at .22/.42/.62/.80. Each wrist scoops before its release.
        ball = _key(u, (0, 0), (.18, -1), (.22, -1), (.42, 1), (.62, -1), (.80, 1), (1, 0))
        high = max(_hold(u, *interval) for interval in ((.22,.29,.34,.42),(.42,.49,.54,.62),(.62,.68,.73,.80)))
        left = max(_hold(u,.10,.19,.24,.32), _hold(u,.53,.60,.64,.72))
        right = max(_hold(u,.34,.41,.45,.53), _hold(u,.71,.80,.84,.94))
        p.update(x=9 * ball, gazeX=ball, gazeY=.55 * active - 1.48 * high, headYaw=16 * ball,
                 headNod=6 * active - 15 * high, headTilt=-5 * ball, roll=4 * ball,
                 armL=22 * active + 68 * left, armR=-22 * active - 67 * right,
                 armLfront=True, armRfront=True, crouch=.37 * max(left, right), smile=.58 * high)
    elif clip in ('bubble', 'flower', 'gift', 'festival', 'sweep'):
        reach = _hold(u, .13, .31, .72, .91)
        present = _hold(u, .30, .45, .70, .83)
        if clip == 'sweep':
            sweep = sin(tau * 2 * max(0, min(1, (u - .22) / .60))) * reach
            p.update(x=12 * sweep, roll=8 * sweep, headYaw=14 * sweep, headNod=12 * reach,
                     gazeX=.86 * sweep, gazeY=.86 * reach, crouch=.33 * reach + .18 * abs(sweep),
                     armL=44 * reach + 31 * sweep, armR=-38 * reach + 28 * sweep,
                     armLfront=True, armRfront=True, footL=12 * sweep, footR=-9 * sweep)
        elif clip == 'flower':
            p.update(x=8 * present, roll=5 * present, headYaw=16 * present,
                     headTilt=-8 * present, gazeX=.84 * present, gazeY=-.32 * present,
                     armR=-91 * present - 22 * reach, armL=17 * reach, armRfront=True,
                     footLy=-7 * present, smile=.91 * present)
        elif clip == 'bubble':
            release = _hold(u, .41, .54, .69, .86)
            p.update(armL=78 * reach, armLfront=True, headYaw=-12 * reach + 20 * release,
                     headNod=-9 * release, gazeY=-.95 * release, gazeX=-.4 * reach + .89 * release,
                     crouch=.22 * reach, armR=-49 * release, smile=.60 * release)
        else:
            show = present if clip == 'gift' else _hold(u, .38, .52, .70, .83)
            p.update(armL=41 * reach + 19 * show, armR=-43 * reach - 19 * show,
                     armRfront=True, armLfront=True, gazeY=.78 * reach - .82 * show,
                     headNod=10 * reach - 13 * show, headTilt=side * 8 * show,
                     crouch=.29 * reach * (1 - show), y=-3 * show, smile=.86 * show)
    elif clip in ('snack', 'drink', 'feed-bowl', 'feed-ball', 'feed-wait'):
        serve = _hold(u, .09, .29, .70, .89)
        bite = _hold(u, .30, .42, .64, .75)
        chew = sin(tau * u * 5) * bite
        if clip == 'feed-wait':
            lean = sin(tau * u * 1.5) * active
            p.update(gazeX=.92 * lean, gazeY=.48 * active, headYaw=19 * lean,
                     headTilt=-7 * lean, x=6 * lean, armL=36 * active, armR=-37 * active,
                     y=-3 * abs(lean), smile=.56 * active)
        else:
            drink = clip == 'drink'
            p.update(headNod=9 * serve + (-19 * bite if drink else 5 * chew),
                     headTilt=side * (7 if drink else 3) * bite, gazeY=.78 * serve - .88 * bite,
                     armL=(39 if drink else 50) * serve + 16 * bite, armR=-65 * serve - 24 * bite,
                     armLfront=True, armRfront=True, crouch=.23 * serve,
                     blink=max(blink, .78 * bite), smile=.68 * _hold(u,.65,.74,.86,.95))
    elif clip in ('autumn', 'snow'):
        drift = sin(tau * (u * 1.45 - .12)) * active
        catch = _hold(u,.45,.60,.72,.87)
        p.update(gazeX=.98 * drift, gazeY=-.87 * active + .92 * catch,
                 headYaw=19 * drift, headNod=-13 * active + 17 * catch, headTilt=-7 * drift,
                 x=8 * drift, armL=32 * active + 33 * catch, armR=-39 * active - 48 * catch,
                 footLy=-7 * catch, smile=(.63 if clip == 'snow' else .40) * catch)
    elif clip.startswith('balance-'):
        rank = ('balance-full', 'balance-rich', 'balance-good', 'balance-count', 'balance-low', 'balance-empty').index(clip)
        count = _hold(u,.20,.32,.68,.83)
        tap = .5 * (1 - cos(tau * (u - .20) * (4 if rank < 3 else 5))) * count
        worry = max(0, rank - 2) / 3
        p.update(gazeY=.85 * count, gazeX=side * .64 * tap, headYaw=side * 8 * tap,
                 headNod=(5 + worry * 9) * count + 4 * tap, headTilt=side * (3 + 9 * worry) * count,
                 armL=(46 - 9 * worry) * active + 19 * tap, armR=-(58 - 13 * worry) * active,
                 armLfront=True, armRfront=True, crouch=(.16 + .41 * worry) * count,
                 smile=(1 - rank / 5) * .79 * count)
    elif clip in ('work-think', 'chat-think'):
        search = _hold(u,.03,.17,.36,.49)
        think = _hold(u,.19,.36,.74,.91)
        idea = _hold(u,.63,.73,.82,.95)
        p.update(headYaw=side * (15 * search - 8 * idea), headTilt=side * 12 * think,
                 headNod=-8 * search + 8 * think - 7 * idea, gazeX=side * (.91 * search - .68 * idea),
                 gazeY=-.87 * search + .43 * think, armL=(84 if girl else 18) * think,
                 armR=-(21 if girl else 82) * think, armLfront=girl, armRfront=not girl,
                 crouch=.20 * think, smile=.45 * idea)
    elif clip in ('work-type', 'work-result'):
        type_in = clip == 'work-type'
        typing = sin(tau * u * (7 if type_in else 3)) * active
        glance = _hold(u,.53,.64,.75,.87)
        p.update(armL=49 * active + 17 * typing, armR=-49 * active + 18 * typing,
                 armLfront=True, armRfront=True, gazeY=.87 * active - .91 * glance,
                 gazeX=.38 * typing if type_in else .58 * glance, headNod=12 * active - 13 * glance,
                 headYaw=side * 9 * glance, crouch=.27 * active, headTilt=side * 4 * glance,
                 smile=(.30 if type_in else .78) * glance)
    elif clip == 'work-wait':
        wait = _key(u,(0,0),(.15,-1),(.35,-.86),(.52,0),(.68,1),(.82,.88),(1,0))
        p.update(gazeX=wait, headYaw=19 * wait, headTilt=-8 * wait, x=15 * wait,
                 roll=3.5 * wait, armL=24 * active + 13 * wait, armR=-24 * active + 13 * wait,
                 footL=18 * wait, footR=-19 * wait, footLy=-7 * max(0,wait), footRy=-7 * max(0,-wait))
    elif clip == 'work-error':
        jolt = _hold(u,.03,.11,.15,.29)
        sink = _hold(u,.21,.41,.73,.92)
        p.update(y=-7 * jolt, crouch=.81 * sink, headNod=-11 * jolt + 18 * sink,
                 headYaw=-side * 13 * sink, headTilt=side * 9 * sink,
                 gazeX=-side * .65 * jolt, gazeY=.98 * sink, armL=51 * jolt + 11 * sink,
                 armR=-58 * jolt - 10 * sink, squash=-.061 * sink, blink=max(blink, .81 * sink))
    elif clip == 'chat-belly':
        rub = sin(tau * u * 3) * active
        p.update(gazeY=.69 * active, headNod=11 * active, headTilt=side * 7 * active,
                 armL=24 * active + 12 * rub, armR=-33 * active + 11 * rub,
                 armLfront=True, armRfront=True, crouch=.25 * active, smile=.62 * active)
    else:
        raise ValueError(f'Unknown pet animation: {clip}')
    # These gestures bring the hand across the chest or up to the mouth.
    if clip in ('snack', 'drink', 'feed-bowl', 'feed-ball', 'gift', 'festival',
                'work-type', 'work-result', 'chat-belly') or clip.startswith('balance-'):
        p['armL'] *= -1.18
        p['armR'] *= -1.22
    elif clip in ('click-shy', 'click-laugh', 'work-think', 'chat-think', 'yawn'):
        arm = 'armL' if girl else 'armR'
        p[arm] *= -1
    return p
