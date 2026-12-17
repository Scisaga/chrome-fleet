#!/usr/bin/python3
"""Deliver a single predefined XTest action to the still-focused X11 window."""
import ctypes as c
import sys

x = c.CDLL("libX11.so.6")
test = c.CDLL("libXtst.so.6")
x.XOpenDisplay.restype = c.c_void_p
display = c.c_void_p(x.XOpenDisplay(None))
if not display:
    sys.exit(1)

def focus():
    window, revert = c.c_ulong(), c.c_int()
    x.XGetInputFocus(display, c.byref(window), c.byref(revert))
    return window.value

def key(symbol, pressed):
    code = x.XKeysymToKeycode(display, symbol)
    if not code or not test.XTestFakeKeyEvent(display, code, int(pressed), 0):
        raise RuntimeError()

def button(number):
    for pressed in (1, 0):
        if not test.XTestFakeButtonEvent(display, number, pressed, 0):
            raise RuntimeError()

target, action, *args = sys.argv[1:]
x.XGrabServer(display)
try:
    if focus() != int(target):
        sys.exit(2)
    if action in ("scroll", "click"):
        a, b = map(int, args[:2])
        if not test.XTestFakeMotionEvent(display, 0, a, b, 0):
            sys.exit(1)
        if action == "click":
            button(1)
        else:
            delta = int(args[2])
            for _ in range(min(10, abs(delta))):
                button(5 if delta > 0 else 4)
    elif action == "key":
        symbol = {"Escape": 0xff1b, "Tab": 0xff09, "ArrowLeft": 0xff51,
                  "ArrowUp": 0xff52, "ArrowRight": 0xff53, "ArrowDown": 0xff54}[args[0]]
        key(symbol, True)
        key(symbol, False)
    elif action == "input":
        key(0xffe3, True)
        try:
            key(ord('v'), True)
            key(ord('v'), False)
        finally:
            key(0xffe3, False)
    else:
        sys.exit(1)
finally:
    x.XUngrabServer(display)
    x.XSync(display, 0)
    x.XCloseDisplay(display)
