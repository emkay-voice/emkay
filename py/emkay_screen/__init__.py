"""The screen in Emkay: how it looks – the face, speech bubbles, screensavers
and when it sleeps at night – as a control panel page (controlpanel.json).

The settings belong to the screen, ovos-gui-web, which runs in the page and
keeps them in the browser on the device. So the page answers: it tells the
worker how things stand (emkay_mobile/screen_page.py keeps it for the
panel), and a change from the panel goes to the page.

Full screen, keeping the screen on and installing as an app are the browser
device's (ovos-phal-plugin-browser's page, "Screen"). When ovos-gui-web can
hear the bus itself, this page moves to ovos-gui-web, so every OVOS with that
screen gets it.

Bus (``ovos.emkay.screen.``): ``get`` -> ``.get.response`` {face, faces,
speech, savers, sleep, sleep_from, sleep_to}; ``set`` {the same} -> the page,
answered with the settings as they now are.
"""

PREFIX = "ovos.emkay.screen."
