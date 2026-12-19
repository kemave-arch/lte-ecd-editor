#!/usr/bin/env python3
"""
Generates stencils/lte/control.xml: LTE ECD Editor's own IEC 60617-style symbols for control panels
(contactors, motor protection breakers, overload relays, E-stop, VFD, PSU, SSR, PLC I/O, terminals ...).

Symbols are drawn vertically (power flows top to bottom) as in IEC panel schematics. Every terminal is a named
connection point. Run from the repository root:

    python3 tools/make_control_stencils.py

The palette shows them in the order below. Shape names become style names: "Contactor 3P" is
shape=mxgraph.lte.control.contactor_3p.
"""
import os

OUT = os.path.join(os.path.dirname(__file__), '..', 'stencils', 'lte', 'control.xml')


class Shape:
    def __init__(self, name, w, h):
        self.name, self.w, self.h = name, w, h
        self.cons = []      # (name, x, y) in shape units
        self.fg = []        # drawing instructions (XML strings)

    # --- connection points
    def con(self, name, x, y):
        self.cons.append((name, x, y))

    # --- drawing helpers (each ends with its own stroke/fill)
    def path(self, *segments, dashed=False, fill=False):
        """segments: lists of points; each list is one move + lines."""
        out = []
        if dashed:
            out.append('<dashed dashed="1"/><dashpattern pattern="3 3"/>')
        out.append('<path>')
        for seg in segments:
            (x0, y0), rest = seg[0], seg[1:]
            out.append('<move x="%g" y="%g"/>' % (x0, y0))
            for (x, y) in rest:
                out.append('<line x="%g" y="%g"/>' % (x, y))
        if fill:
            out.append('<close/>')
        out.append('</path>')
        out.append('<fillstroke/>' if fill else '<stroke/>')
        if dashed:
            out.append('<dashed dashed="0"/>')
        self.fg.append(''.join(out))

    def arc(self, x0, y0, x1, y1, r, sweep, fill=False):
        self.fg.append('<path><move x="%g" y="%g"/><arc rx="%g" ry="%g" x-axis-rotation="0" large-arc-flag="0" '
                       'sweep-flag="%d" x="%g" y="%g"/>%s</path>%s'
                       % (x0, y0, r, r, sweep, x1, y1, '<close/>' if fill else '', '<fillstroke/>' if fill else '<stroke/>'))

    def rect(self, x, y, w, h, fill=False):
        self.fg.append('<rect x="%g" y="%g" w="%g" h="%g"/>%s' % (x, y, w, h, '<fillstroke/>' if fill else '<stroke/>'))

    def circle(self, cx, cy, r, fill=False):
        self.fg.append('<ellipse x="%g" y="%g" w="%g" h="%g"/>%s' % (cx - r, cy - r, 2 * r, 2 * r,
                                                                     '<fillstroke/>' if fill else '<stroke/>'))

    def text(self, s, x, y, size=10, align='center'):
        s = s.replace('&', '&amp;').replace('<', '&lt;').replace('>', '&gt;').replace('"', '&quot;')
        self.fg.append('<fontsize size="%g"/><text str="%s" x="%g" y="%g" align="%s" valign="middle"/>' % (size, s, x, y, align))

    def xml(self):
        cons = ''.join('<constraint name="%s" perimeter="0" x="%.4f" y="%.4f"/>' % (n, x / self.w, y / self.h)
                       for (n, x, y) in self.cons)
        return ('<shape aspect="variable" h="%g" name="%s" strokewidth="inherit" w="%g">'
                '<connections>%s</connections><foreground>%s</foreground></shape>'
                % (self.h, self.name, self.w, cons, ''.join(self.fg)))


# ---------------------------------------------------------------- pole primitives (one pole at x, 60 units high)
TOP, FIX, PIV, BOT = 0, 20, 40, 60   # top terminal, fixed contact, blade pivot, bottom terminal


def leads(s, x, top=TOP, fix=FIX, piv=PIV, bot=BOT):
    s.path([(x, top), (x, fix)], [(x, piv), (x, bot)])


def make_blade(s, x):
    """Open make (NO) contact: blade from the pivot, tilted left, stopping short of the fixed contact."""
    s.path([(x, PIV), (x - 10, FIX + 2)])


def break_blade(s, x):
    """Break (NC) contact: blade resting across a stub that sticks out right from the fixed contact."""
    s.path([(x, FIX), (x + 9, FIX)], [(x, PIV), (x + 11, FIX - 2)])


def contactor_mark(s, x):
    s.arc(x - 4, FIX, x + 4, FIX, 4, 1)          # semicircle on the fixed contact


def breaker_mark(s, x):
    s.path([(x - 3.5, FIX - 3.5), (x + 3.5, FIX + 3.5)], [(x + 3.5, FIX - 3.5), (x - 3.5, FIX + 3.5)])


def disconnector_mark(s, x):
    s.path([(x - 5, FIX), (x + 5, FIX)])


def thermal(s, x, y0, y1):
    """Thermal (bimetal) element: box with a stepped line through it."""
    m = (y0 + y1) / 2.0
    s.rect(x - 7, y0, 14, y1 - y0)
    s.path([(x, y0 - 6), (x, y0 + 3), (x - 4, y0 + 3), (x - 4, y1 - 3), (x, y1 - 3), (x, y1 + 6)])


def poles(s, xs, prefix_in=('1', '3', '5'), prefix_out=('2', '4', '6')):
    for i, x in enumerate(xs):
        s.con(prefix_in[i], x, 0)
        s.con(prefix_out[i], x, s.h)


def link(s, xs, y, start=None):
    """Dashed mechanical link joining the blades of several poles."""
    x0 = start if start is not None else xs[0] - 5
    s.path([(x0, y), (xs[-1] - 5, y)], dashed=True)


shapes = []


def add(s):
    shapes.append(s)
    return s


# ---------------------------------------------------------------- supplies and sources
s = add(Shape('AC Source', 40, 60))
s.circle(20, 30, 14)
s.arc(12, 30, 20, 30, 4.5, 1); s.arc(20, 30, 28, 30, 4.5, 0)       # sine wave ~
s.path([(20, 0), (20, 16)], [(20, 44), (20, 60)])
s.con('1', 20, 0); s.con('2', 20, 60)

s = add(Shape('DC Source', 40, 60))
s.circle(20, 30, 14)
s.path([(13, 27), (27, 27)], [(13, 33), (15.5, 33)], [(18.75, 33), (21.25, 33)], [(24.5, 33), (27, 33)])
s.path([(20, 0), (20, 16)], [(20, 44), (20, 60)])
s.text('+', 30, 10, 8); s.text('-', 30, 52, 8)
s.con('+', 20, 0); s.con('-', 20, 60)

s = add(Shape('AC Symbol', 30, 16))
s.arc(3, 8, 15, 8, 6.2, 1); s.arc(15, 8, 27, 8, 6.2, 0)
s.con('W', 0, 8); s.con('E', 30, 8)

s = add(Shape('DC Symbol', 30, 16))
s.path([(2, 5), (28, 5)], [(2, 11), (8, 11)], [(12, 11), (18, 11)], [(22, 11), (28, 11)])
s.con('W', 0, 8); s.con('E', 30, 8)

s = add(Shape('Supply 3 Phase N PE', 100, 40))
for i, n in enumerate(['L1', 'L2', 'L3', 'N', 'PE']):
    x = 10 + 20 * i
    s.path([(x, 14), (x, 40)])
    s.circle(x, 14, 2.5, fill=True)
    s.text(n, x, 5, 8)
    s.con(n, x, 40)

s = add(Shape('Supply 1 Phase N PE', 60, 40))
for i, n in enumerate(['L', 'N', 'PE']):
    x = 10 + 20 * i
    s.path([(x, 14), (x, 40)])
    s.circle(x, 14, 2.5, fill=True)
    s.text(n, x, 5, 8)
    s.con(n, x, 40)



def supply_terminals(name, labels):
    """Main supply terminal block: incoming cables on top, outgoing at the bottom, each terminal named."""
    w = 20 * len(labels) + 10
    s = Shape(name, w, 60)
    s.rect(2, 14, w - 4, 32)
    for i, n in enumerate(labels):
        x = 15 + 20 * i
        if i > 0:
            s.path([(x - 10, 14), (x - 10, 46)])
        s.circle(x, 36, 3.5)
        s.text(n, x, 23, 8)
        s.path([(x, 0), (x, 14)], [(x, 39.5), (x, 60)])
        s.con(n + ' in', x, 0)
        s.con(n, x, 60)
    return add(s)


supply_terminals('Main Terminals 3PH N PE', ['L1', 'L2', 'L3', 'N', 'PE'])
supply_terminals('Main Terminals 3PH PE', ['L1', 'L2', 'L3', 'PE'])
supply_terminals('Main Terminals 1PH N PE', ['L', 'N', 'PE'])
supply_terminals('Terminals 24VDC', ['+24V', '0V'])

s = add(Shape('Transformer 1 Phase', 40, 80))
s.circle(20, 30, 13); s.circle(20, 50, 13)
s.path([(20, 0), (20, 17)], [(20, 63), (20, 80)])
s.con('1U', 20, 0); s.con('2U', 20, 80)

s = add(Shape('Protective Earth', 30, 36))
s.circle(15, 26, 9.5)
s.path([(15, 0), (15, 22)], [(7, 22), (23, 22)], [(10, 26), (20, 26)], [(13, 30), (17, 30)])
s.con('PE', 15, 0)

# ---------------------------------------------------------------- switching devices, 3-pole
P3 = [25, 45, 65]

s = add(Shape('Contactor 3P', 75, 60))
for x in P3:
    leads(s, x); make_blade(s, x); contactor_mark(s, x)
link(s, P3, 31, start=5)
poles(s, P3)

s = add(Shape('Circuit Breaker 3P', 75, 60))
for x in P3:
    leads(s, x); make_blade(s, x); breaker_mark(s, x)
link(s, P3, 31, start=5)
poles(s, P3)

s = add(Shape('Motor Protection Breaker 3P', 95, 60))
P = [45, 65, 85]
for x in P:
    leads(s, x); make_blade(s, x); breaker_mark(s, x)
link(s, P, 31, start=24)
s.rect(0, 18, 24, 26)                       # trip unit: thermal + magnetic
s.path([(6, 22), (6, 26), (10, 26), (10, 33), (6, 33), (6, 37)])
s.text('I>', 17, 31, 8)
poles(s, P)

s = add(Shape('Thermal Overload Relay 3P', 75, 60))
for x in P3:
    thermal(s, x, 22, 38)
    s.path([(x, 0), (x, 16)], [(x, 44), (x, 60)])
s.path([(5, 30), (18, 30)], dashed=True)
poles(s, P3)

s = add(Shape('Switch Disconnector Fuse 3P', 75, 60))
for x in P3:
    leads(s, x)
    disconnector_mark(s, x)
    s.path([(x, PIV), (x - 10, FIX + 2)])
    # fuse body along the blade
    s.path([(x - 1.9, 36), (x - 8.6, 24.3), (x - 3.4, 21.3), (x + 3.3, 33), (x - 1.9, 36)])
link(s, P3, 31, start=5)
poles(s, P3)

s = add(Shape('Disconnector 3P', 75, 60))
for x in P3:
    leads(s, x); make_blade(s, x); disconnector_mark(s, x)
link(s, P3, 31, start=5)
poles(s, P3)

# ---------------------------------------------------------------- single pole
s = add(Shape('Circuit Breaker 1P', 35, 60))
leads(s, 25); make_blade(s, 25); breaker_mark(s, 25)
s.con('1', 25, 0); s.con('2', 25, 60)

s = add(Shape('Contactor NO', 35, 60))
leads(s, 25); make_blade(s, 25); contactor_mark(s, 25)
s.con('1', 25, 0); s.con('2', 25, 60)

s = add(Shape('NO Contact', 35, 60))
leads(s, 20); make_blade(s, 20)
s.con('13', 20, 0); s.con('14', 20, 60)

s = add(Shape('NC Contact', 35, 60))
leads(s, 15); break_blade(s, 15)
s.con('11', 15, 0); s.con('12', 15, 60)

s = add(Shape('Changeover Contact', 40, 60))
s.path([(15, 40), (15, 60)], [(15, 40), (26, 18)])       # common + blade (resting on NC side)
s.path([(8, 0), (8, 20), (15, 20)])                        # NO fixed (left)
s.path([(30, 0), (30, 20), (22, 20)])                      # NC fixed (right)
s.con('14', 8, 0); s.con('12', 30, 0); s.con('11', 15, 60)

s = add(Shape('Fuse', 20, 60))
s.rect(4, 14, 12, 32)
s.path([(10, 0), (10, 60)])
s.con('1', 10, 0); s.con('2', 10, 60)

# ---------------------------------------------------------------- actuated contacts
s = add(Shape('Pushbutton NO', 50, 60))
leads(s, 35); make_blade(s, 35)
s.path([(8, 31), (30, 31)], dashed=True)
s.path([(11, 24), (8, 24), (8, 38), (11, 38)])
s.con('13', 35, 0); s.con('14', 35, 60)

s = add(Shape('Pushbutton NC', 50, 60))
leads(s, 30); break_blade(s, 30)
s.path([(8, 30), (35, 30)], dashed=True)
s.path([(11, 23), (8, 23), (8, 37), (11, 37)])
s.con('11', 30, 0); s.con('12', 30, 60)

s = add(Shape('Emergency Stop', 55, 60))
leads(s, 35); break_blade(s, 35)
s.path([(13, 30), (40, 30)], dashed=True)
s.arc(13, 21, 13, 39, 9, 0, fill=True)                    # mushroom head
s.path([(22, 26), (25, 30), (22, 34)])                    # latch (stays pressed)
s.con('11', 35, 0); s.con('12', 35, 60)

s = add(Shape('Selector Switch NO', 50, 60))
leads(s, 35); make_blade(s, 35)
s.path([(10, 31), (30, 31)], dashed=True)
s.path([(4, 25), (8, 25), (12, 37), (16, 37)])            # rotary actuator
s.con('13', 35, 0); s.con('14', 35, 60)

# ---------------------------------------------------------------- coils, lamps, loads
s = add(Shape('Coil', 30, 60))
s.rect(3, 20, 24, 20)
s.path([(15, 0), (15, 20)], [(15, 40), (15, 60)])
s.con('A1', 15, 0); s.con('A2', 15, 60)

# Timer relay coils (IEC 60617): on-delay has a box with a cross beside the coil, off-delay a filled box.
for name, filled in (('Timer Coil On Delay', False), ('Timer Coil Off Delay', True)):
    s = add(Shape(name, 44, 60))
    s.rect(3, 20, 24, 20)
    s.rect(27, 20, 14, 20, fill=filled)
    if not filled:
        s.path([(27, 20), (41, 40)], [(41, 20), (27, 40)])
    s.path([(15, 0), (15, 20)], [(15, 40), (15, 60)])
    s.con('A1', 15, 0); s.con('A2', 15, 60)

s = add(Shape('Indicator Lamp', 30, 60))
s.circle(15, 30, 10)
s.path([(7.93, 22.93), (22.07, 37.07)], [(22.07, 22.93), (7.93, 37.07)])
s.path([(15, 0), (15, 20)], [(15, 40), (15, 60)])
s.con('X1', 15, 0); s.con('X2', 15, 60)

s = add(Shape('Heater', 30, 60))
s.rect(7, 14, 16, 32)
s.path([(7, 22), (15, 14)], [(7, 32), (23, 16)], [(7, 42), (23, 26)], [(11, 46), (23, 36)], [(21, 46), (23, 44)])
s.path([(15, 0), (15, 14)], [(15, 46), (15, 60)])
s.con('1', 15, 0); s.con('2', 15, 60)

s = add(Shape('Motor 3 Phase', 66, 62))
s.circle(42, 40, 22)
s.text('M', 42, 34, 14)
s.text('3~', 42, 50, 9)
s.path([(27, 0), (27, 23.9)], [(42, 0), (42, 18)], [(57, 0), (57, 23.9)])
s.path([(0, 40), (20, 40)])
s.text('PE', 8, 34, 7)
s.con('U1', 27, 0); s.con('V1', 42, 0); s.con('W1', 57, 0); s.con('PE', 0, 40)

s = add(Shape('Terminal', 10, 30))
s.circle(5, 15, 3.5)
s.path([(5, 0), (5, 11.5)], [(5, 18.5), (5, 30)])
s.con('in', 5, 0); s.con('out', 5, 30)

s = add(Shape('Terminal Strip 6', 95, 30))
for i in range(6):
    x = 10 + 15 * i
    s.circle(x, 15, 3.5)
    s.path([(x, 0), (x, 11.5)], [(x, 18.5), (x, 30)])
    s.con('%d in' % (i + 1), x, 0); s.con('%d out' % (i + 1), x, 30)
s.path([(0, 6), (0, 24)], [(95, 6), (95, 24)])

# Cable: drawn across the wires it carries (the cable list finds them). No connection points.
s = add(Shape('Cable', 80, 16))
s.fg.append('<ellipse x="1" y="1" w="78" h="14"/><stroke/>')

# Off-sheet connector (interruption point): the wire continues at the connector with the same name on another sheet.
s = add(Shape('Off Sheet Connector', 24, 30))
s.path([(12, 0), (12, 10)])
s.path([(2, 10), (22, 10), (22, 21), (12, 30), (2, 21)], fill=True)
s.con('1', 12, 0)

# ---------------------------------------------------------------- devices drawn as blocks
s = add(Shape('Variable Frequency Drive', 60, 84))
s.rect(0, 12, 60, 60)
s.path([(0, 72), (60, 12)])
s.text('~', 14, 26, 14); s.text('~', 46, 58, 14)
s.text('f', 50, 66, 8)
for i, (a, b) in enumerate([('L1', 'U'), ('L2', 'V'), ('L3', 'W')]):
    x = 15 + 15 * i
    s.path([(x, 0), (x, 12)], [(x, 72), (x, 84)])
    s.con(a, x, 0); s.con(b, x, 84)

s = add(Shape('Power Supply AC DC', 50, 60))
s.rect(0, 10, 50, 40)
s.path([(0, 50), (50, 10)])
s.text('~', 12, 21, 13); s.text('=', 38, 40, 13)
s.path([(15, 0), (15, 10)], [(35, 0), (35, 10)], [(15, 50), (15, 60)], [(35, 50), (35, 60)])
s.con('L', 15, 0); s.con('N', 35, 0); s.con('+', 15, 60); s.con('-', 35, 60)
s.text('L', 10, 4, 7); s.text('N', 40, 4, 7); s.text('+', 10, 56, 8); s.text('-', 40, 56, 8)

s = add(Shape('Solid State Relay', 55, 60))
s.rect(12, 10, 43, 40)
s.text('SSR', 34, 22, 9)
s.path([(34, 0), (34, 10)], [(34, 50), (34, 60)])
s.path([(0, 30), (12, 30)], [(0, 42), (12, 42)])
s.path([(34, 46), (34, 41), (29, 33)], [(34, 31), (34, 29)])  # small NO contact symbol inside
s.text('+', 4, 25, 8); s.text('-', 4, 37, 8)
s.con('1', 34, 0); s.con('2', 34, 60); s.con('A1+', 0, 30); s.con('A2-', 0, 42)

s = add(Shape('Phase Monitoring Relay', 60, 64))
s.rect(0, 12, 60, 40)
s.text('3~', 18, 26, 10); s.text('U<>', 40, 26, 10)
s.path([(30, 34), (30, 48)], dashed=False)
s.path([(25, 44), (35, 38)])
for i, n in enumerate(['L1', 'L2', 'L3']):
    x = 15 + 15 * i
    s.path([(x, 0), (x, 12)]); s.con(n, x, 0)
for i, n in enumerate(['11', '12', '14']):
    x = 15 + 15 * i
    s.path([(x, 52), (x, 64)]); s.con(n, x, 64)

s = add(Shape('Surge Protective Device', 40, 60))
s.rect(8, 12, 24, 30)
s.path([(20, 0), (20, 12)], [(20, 42), (20, 52)], [(12, 52), (28, 52)], [(15, 56), (25, 56)], [(18, 60), (22, 60)])
s.path([(20, 17), (20, 35)], [(16, 30), (20, 36), (24, 30)])
s.con('L', 20, 0); s.con('PE', 20, 52)


def io_module(name, title, labels, inputs_on_top):
    n = len(labels)
    w = 20 * n + 10
    s = Shape(name, w, 60)
    if inputs_on_top:
        s.rect(0, 15, w, 45)
    else:
        s.rect(0, 0, w, 45)
    for i, lab in enumerate(labels):
        x = 15 + 20 * i
        if inputs_on_top:
            s.path([(x, 0), (x, 15)]); s.text(lab, x, 22, 7); s.con(lab, x, 0)
        else:
            s.path([(x, 45), (x, 60)]); s.text(lab, x, 38, 7); s.con(lab, x, 60)
    s.text(title, w / 2.0, 43 if inputs_on_top else 18, 9)
    return add(s)


io_module('PLC Digital Input 8', 'DI 8 x 24 V DC', ['I0', 'I1', 'I2', 'I3', 'I4', 'I5', 'I6', 'I7'], True)
io_module('PLC Digital Output 8', 'DO 8 x 24 V DC', ['Q0', 'Q1', 'Q2', 'Q3', 'Q4', 'Q5', 'Q6', 'Q7'], False)
io_module('PLC Analog Input 4', 'AI 4', ['AI0+', 'AI0-', 'AI1+', 'AI1-', 'AI2+', 'AI2-', 'AI3+', 'AI3-'], True)
io_module('PLC Analog Output 4', 'AO 4', ['AO0', 'M0', 'AO1', 'M1', 'AO2', 'M2', 'AO3', 'M3'], False)

s = add(Shape('PLC CPU', 90, 60))
s.rect(0, 0, 90, 45)
s.text('CPU', 45, 16, 12)
s.text('PROFINET', 45, 30, 7); s.text('P1', 30, 40, 7); s.text('P2', 60, 40, 7)
s.path([(30, 45), (30, 60)], [(60, 45), (60, 60)])
s.con('X1 P1', 30, 60); s.con('X1 P2', 60, 60)

s = add(Shape('Ethernet Switch 5 Port', 110, 50))
s.rect(0, 0, 110, 35)
s.text('ETHERNET SWITCH', 55, 12, 8)
for i in range(5):
    x = 15 + 20 * i
    s.rect(x - 5, 22, 10, 9)
    s.path([(x, 35), (x, 50)])
    s.con('P%d' % (i + 1), x, 50)

# ---------------------------------------------------------------- write
os.makedirs(os.path.dirname(OUT), exist_ok=True)
with open(OUT, 'w', encoding='utf-8') as f:
    f.write('<shapes name="mxgraph.lte.control">\n')
    for s in shapes:
        f.write(s.xml() + '\n')
    f.write('</shapes>\n')

print('%d symbols -> %s' % (len(shapes), os.path.normpath(OUT)))
